"""APEX evaluation suite.

    python -m apex evaluate          # everything below -> reports/eval.json, reports/figures/, web/eval.js

1. Decision audit   every real green-flag pit call of 2026 (plus a sample of stay-outs), graded
                    against the best option APEX could see at that moment:
                      regret = E[finish | team's call] - E[finish | best call]   (decision quality)
                      luck   = real finish - E[finish | team's call]             (what fortune added)
2. Reproduction     feed the simulator every team's REAL future stops; does it reproduce the result?
3. Calibration      Brier score of P(podium), P(points) vs a position-only baseline; reliability bins
4. Ablations        switch off Safety Cars, traffic, tyre wear, driver pace, rival stops one at a time
5. Rule change      models fitted on 2023-25 only, tested on 2026; and 2025 (old rules) vs 2026
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

from apex import sim
from apex.model import all_session_stats, params_for
from apex.races import load, race_records

CHECKPOINTS = (0.25, 0.5, 0.75)
EVENTS = {"podium": 3, "points": 10}


def dry_gps(records):
    return [r for r in records if r["type"] == "Race" and not r["wet"]]


def final_positions(race):
    """{driver: final classified position or None if not finished}."""
    out = {}
    for d in race["drivers"]:
        last = d["laps"][-1]
        out[d["n"]] = last[3] if last[0] >= race["laps"] - 1 and last[3] else None
    return out


def real_future_stops(race, lap):
    """{driver: {pit lap: compound fitted}} for stops after `lap` (validation only: uses the future)."""
    out = {}
    for d in race["drivers"]:
        by = {r[0]: r for r in d["laps"]}
        stops = {r[0]: by[r[0] + 1][4] for r in d["laps"] if r[0] > lap and r[6] and r[0] + 1 in by}
        out[d["n"]] = {l: c for l, c in stops.items() if c <= 4}
    return out


# --------------------------------------------------------------------------- 1. decision audit
def audit(records, n_sims=1000, seed=11):
    rng = np.random.default_rng(seed)
    rows = []
    for r in dry_gps(records):
        fin = final_positions(r)
        for d in r["drivers"]:
            # real stops on green-flag laps, decided on the lap before
            for x in d["laps"]:
                if not (x[6] and x[7] == 0 and 4 <= x[0] <= r["laps"] - 3):
                    continue
                nxt = next((y for y in d["laps"] if y[0] == x[0] + 1), None)
                if not nxt or nxt[4] > 2:
                    continue
                rows.append(_grade(r, d, x[0] - 1, ("BOX", nxt[4]), fin, n_sims))
            # one random calm lap where the team stayed out
            calm = [x[0] for x in d["laps"] if 4 <= x[0] <= r["laps"] - 3 and x[7] == 0
                    and not any(y[6] and abs(y[0] - x[0]) <= 3 for y in d["laps"])]
            if calm:
                rows.append(_grade(r, d, int(rng.choice(calm)) - 1, ("STAY", None), fin, n_sims))
    return [x for x in rows if x]


def _grade(r, d, lap, team_call, fin, n_sims):
    snap = sim.snapshot(r, lap)
    if snap["status"] != 0 or not any(c["n"] == d["n"] for c in snap["cars"]):
        return None
    res = sim.evaluate(r, snap, d["n"], n_sims=n_sims, seed=r["key"] + lap)
    if not res:
        return None
    team = next(x for x in res if (x["id"], x["comp"]) == team_call)
    b = sim.best(res)
    car = next(c for c in snap["cars"] if c["n"] == d["n"])
    actual = fin.get(d["n"])
    return dict(race=r["country"], circuit=r["circuit"], key=r["key"], lap=lap + 1, driver=d["code"],
                team=d["team"], colour=d["colour"], pos=car["rank"], tyre=sim.C[car["comp"]], age=car["age"],
                call=team_call[0], call_comp=team_call[1], apex=b["id"], apex_comp=b["comp"],
                e_team=round(team["mean"], 3), e_best=round(b["mean"], 3), e_stay=round(res[0]["mean"], 3),
                regret=round(team["mean"] - b["mean"], 3), actual=actual,
                luck=None if actual is None else round(actual - team["mean"], 3))


def summarize_audit(rows):
    a = pd.DataFrame(rows)
    a["agree"] = a.call == a.apex
    a["verdict"] = pd.cut(a.regret, [-1, 0.1, 0.5, 99], labels=["optimal", "fine", "costly"])
    teams = (a.groupby("team").agg(colour=("colour", "first"), calls=("regret", "size"),
                                    regret=("regret", "mean"), lost=("regret", "sum"),
                                    optimal=("verdict", lambda v: (v == "optimal").mean()),
                                    luck=("luck", "mean"))
             .sort_values("regret").reset_index())
    stops = a[a.call == "BOX"]
    worst = a.sort_values("regret", ascending=False).head(6)
    lucky = a.dropna(subset=["luck"]).sort_values("luck").head(4)
    unlucky = a.dropna(subset=["luck"]).sort_values("luck", ascending=False).head(4)
    return {
        "n": len(a), "n_stops": int(len(stops)), "n_stays": int((a.call == "STAY").sum()),
        "agree_box": round(float(stops.agree.mean()), 3),
        "agree_stay": round(float(a[a.call == "STAY"].agree.mean()), 3),
        "same_tyre": round(float((stops.apex_comp[stops.agree] == stops.call_comp[stops.agree]).mean()), 3),
        "verdicts": a.verdict.value_counts(normalize=True).round(3).to_dict(),
        "mean_regret": round(float(a.regret.mean()), 3),
        "luck_sd": round(float(a.luck.std()), 3),
        "teams": json.loads(teams.round(3).to_json(orient="records")),
        "worst": json.loads(worst.to_json(orient="records")),
        "lucky": json.loads(lucky.to_json(orient="records")),
        "unlucky": json.loads(unlucky.to_json(orient="records")),
        "scatter": [[round(x.regret, 2), round(x.luck, 2), x.team, x.colour, f"{x.driver} {x.race} L{x.lap}"]
                    for x in a.dropna(subset=["luck"]).itertuples()],
    }


# --------------------------------------------------------------------------- 2-4. prediction experiments
def position_baseline(train_records):
    """P(event | current position, checkpoint) from training seasons: the bar APEX must beat."""
    tab = {}
    for r in dry_gps(train_records):
        fin = final_positions(r)
        for f in CHECKPOINTS:
            snap = sim.snapshot(r, max(3, round(r["laps"] * f)))
            for c in snap["cars"]:
                if fin.get(c["n"]):
                    for ev, cut in EVENTS.items():
                        tab.setdefault((f, c["rank"], ev), []).append(fin[c["n"]] <= cut)
    return {k: (sum(v) + 0.5) / (len(v) + 1) for k, v in tab.items()}


def predictions(records, baseline, n_sims=500, ablate=frozenset(), scripted=True):
    """One row per (race, checkpoint, finisher): predicted probs/median vs outcome."""
    out = []
    for r in dry_gps(records):
        fin = final_positions(r)
        for f in CHECKPOINTS:
            lap = max(3, round(r["laps"] * f))
            snap = sim.snapshot(r, lap)
            res = sim.simulate(r, snap, [sim.Plan()], n_sims, seed=r["key"] + lap, ablate=ablate)
            if scripted:   # replay real stops and real Safety Cars: can the engine reproduce the race?
                res += sim.simulate(r, snap, [sim.Plan(script=real_future_stops(r, lap))], n_sims,
                                    seed=r["key"] + lap, ablate=ablate, real_track=True)
            for i, c in enumerate(snap["cars"]):
                y = fin.get(c["n"])
                if not y:
                    continue
                p = res[0][:, i]
                row = dict(key=r["key"], f=f, rank=c["rank"], y=y, med=float(np.median(p)), mean=float(p.mean()))
                for ev, cut in EVENTS.items():
                    row[f"p_{ev}"] = float((p <= cut).mean())
                    row[f"b_{ev}"] = baseline.get((f, c["rank"], ev), 0.0)
                    row[f"y_{ev}"] = int(y <= cut)
                if scripted:
                    row["med_script"] = float(np.median(res[1][:, i]))
                out.append(row)
    return pd.DataFrame(out)


def metrics(df):
    m = {"mae": round(float((df.med - df.y).abs().mean()), 3),
         "mae_hold": round(float((df["rank"] - df.y).abs().mean()), 3)}
    for ev in EVENTS:
        bs = float(((df[f"p_{ev}"] - df[f"y_{ev}"]) ** 2).mean())
        bb = float(((df[f"b_{ev}"] - df[f"y_{ev}"]) ** 2).mean())
        m[f"brier_{ev}"], m[f"brier_base_{ev}"] = round(bs, 4), round(bb, 4)
        m[f"skill_{ev}"] = round(1 - bs / bb, 3)
    if "med_script" in df:
        m["mae_script"] = round(float((df.med_script - df.y).abs().mean()), 3)
        rho = [spearmanr(g.med_script, g.y).statistic for _, g in df.groupby(["key", "f"]) if len(g) > 4]
        m["spearman_script"] = round(float(np.nanmean(rho)), 3)
    m["by_checkpoint"] = {str(int(f * 100)): {"mae": round(float((g.med - g.y).abs().mean()), 3),
                                              "mae_hold": round(float((g["rank"] - g.y).abs().mean()), 3),
                                              **({"mae_script": round(float((g.med_script - g.y).abs().mean()), 3)}
                                                 if "med_script" in g else {})}
                          for f, g in df.groupby("f")}
    return m


def reliability(df, ev="podium", bins=10):
    p, y = df[f"p_{ev}"].values, df[f"y_{ev}"].values
    edges = np.linspace(0, 1, bins + 1)
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p >= lo) & ((p < hi) if hi < 1 else (p <= hi))
        if m.sum() >= 5:
            out.append([round(float(p[m].mean()), 3), round(float(y[m].mean()), 3), int(m.sum())])
    return out


def frozen_params(stats):
    """The 'old rules' model: only sessions before 2026 may be used."""
    old = stats[stats.year < 2026]
    def fn(_, key):
        me = stats.set_index("session_key").loc[key]
        tmp = pd.concat([old, stats[stats.session_key == key]])
        tmp = tmp[(tmp.year < 2026) | (tmp.session_key == key)]
        tmp.loc[tmp.session_key == key, "date"] = me.date
        return params_for(tmp, key)
    return fn


def deg_by_year(stats):
    out = {}
    for y, g in stats[stats.session_name == "Race"].groupby("year"):
        out[str(y)] = {c: round(float(np.median([d[c] for d in g.deg if c in d])), 4) for c in ("SOFT", "MEDIUM", "HARD")}
    return out


# --------------------------------------------------------------------------- run everything
def run(data="data", out_dir="reports", web="web/eval.js", n_audit=1000, n_pred=500, log=print):
    t0 = time.time()
    laps, sessions = load(data)
    stats = all_session_stats(laps, sessions)
    log("fitting race records…")
    rec = race_records(laps, sessions, [2023, 2024, 2025, 2026], data, stats)
    train = [r for r in rec if r["year"] <= 2024]
    r25 = [r for r in rec if r["year"] == 2025]
    r26 = [r for r in rec if r["year"] == 2026]
    r26_frozen = race_records(laps, sessions, [2026], data, stats, params_fn=frozen_params(stats))
    base = position_baseline(train)

    log("predictions 2026 (full model)…")
    p26 = predictions(r26, base, n_pred)
    m26 = metrics(p26)
    log("predictions 2025 (old rules)…")
    m25 = metrics(predictions(r25, base, n_pred))
    log("predictions 2026 with model frozen on 2023-25…")
    m26f = metrics(predictions(r26_frozen, base, n_pred))

    abl = {"full model": m26}
    for a in sim.ABLATIONS:
        log(f"ablation: no {a}…")
        abl[a] = metrics(predictions(r26, base, n_pred, ablate=frozenset({a})))

    log("decision audit (every 2026 pit call)…")
    rows = audit(r26, n_audit)
    aud = summarize_audit(rows)

    report = {
        "generated": time.strftime("%Y-%m-%d"), "seconds": round(time.time() - t0),
        "races_2026": len(dry_gps(r26)), "races_2025": len(dry_gps(r25)),
        "metrics_2026": m26, "metrics_2025": m25, "metrics_2026_frozen": m26f,
        "reliability": {ev: reliability(p26, ev) for ev in EVENTS},
        "ablations": {k: {kk: v[kk] for kk in ("mae", "skill_podium", "skill_points", "mae_script", "spearman_script")}
                      for k, v in abl.items()},
        "deg_by_year": deg_by_year(stats),
        "audit": aud,
    }
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    Path(out_dir, "eval.json").write_text(json.dumps(report, indent=1))
    pd.DataFrame(rows).to_csv(Path(out_dir, "decision_audit.csv"), index=False)
    Path(web).write_text("window.APEX_EVAL=" + json.dumps(report, separators=(",", ":")) + ";")
    from apex.figures import draw_all
    draw_all(report, Path(out_dir, "figures"))
    log(f"done in {report['seconds']} s -> {out_dir}/eval.json, {web}")
    return report
