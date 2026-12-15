"""APEX race engine (NumPy): Monte Carlo race finishes from any replay lap.

Same model as web/sim.js, but every simulated race runs at once as arrays
(sims x cars), so a full-season audit takes minutes, not hours.

    snap = snapshot(race, lap)                       # what the pit wall knows at `lap`
    res  = evaluate(race, snap, driver_number, OPTIONS)  # odds for stay out / box S, M, H
    pos  = simulate(race, snap, [Plan()])[0]         # (sims, cars) finishing positions, all cars

Ablation switches (for the evaluation): "sc" no Safety Cars/VSC, "traffic" free passing,
"tyres" no tyre wear or compound gaps, "pace" every car the same speed, "rivals" rivals never stop.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

C = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET", "UNKNOWN"]
GREEN, VSC, SC, RED = 0, 1, 2, 3
OPTIONS = [("STAY", None), ("BOX", 0), ("BOX", 1), ("BOX", 2)]
ABLATIONS = ("sc", "traffic", "tyres", "pace", "rivals")
# Uncertainty in each car's true pace (s/lap): (5+ clean laps measured, fewer). Tuned on 2025 only.
PACE_SD = [0.40, 0.55]


# --------------------------------------------------------------------------- snapshot
def snapshot(race: dict, lap: int) -> dict:
    """Everything known when the leader finishes `lap`. Mirrors web/sim.js snapshot()."""
    P = race["params"]
    cutoff = min((r[1] for d in race["drivers"] for r in d["laps"] if r[0] == lap and r[1] is not None), default=np.inf)
    cars, clean_all = [], []
    for d in race["drivers"]:
        seen = [r for r in d["laps"] if (r[1] <= cutoff + 1e-6 if r[1] is not None else r[0] <= lap)]
        if not seen:
            continue
        last = seen[-1]
        last_pit = max((r[0] for r in seen if r[6]), default=-99)
        for prev, r in zip(seen, seen[1:]):
            if r[7] == 0 and not r[6] and not prev[6] and r[0] > 1 and r[2] is not None and r[5] is not None:
                clean_all.append(r[2])
        cars.append(dict(n=d["n"], code=d["code"], team=d["team"], colour=d["colour"], seen=seen,
                         L=last[0], T=last[1] if last[1] is not None else np.nan, pos=last[3], comp=last[4],
                         age=last[5] or 0, used={r[4] for r in seen if r[4] <= 2},
                         stops=sum(r[6] for r in seen), last_pit=last_pit, gap=last[8]))
    field_med = float(np.median(clean_all)) if clean_all else 90.0
    active = []
    for c in cars:
        if not (c["T"] >= cutoff - 160):
            continue  # stopped reporting -> retired
        ests = []
        for prev, r in zip(c["seen"], c["seen"][1:]):
            if r[7] != 0 or r[6] or prev[6] or r[0] <= 1 or r[2] is None or r[2] > 1.07 * field_med or r[5] is None:
                continue
            cn = C[r[4]]
            ests.append(r[2] + P["fuel"] * r[0] - P["deg"].get(cn, 0.06) * r[5] - P["offset"].get(cn, 0.0))
        c["base"] = float(np.median(ests[-8:])) if ests else np.nan
        c["n_est"] = len(ests)
        active.append(c)
    leader_end = {}
    for d in race["drivers"]:
        for r in d["laps"]:
            if r[1] is not None:
                leader_end[r[0]] = min(leader_end.get(r[0], np.inf), r[1])
    for c in active:
        k = max((l for l, t in leader_end.items() if t <= c["T"] + 1e-6), default=0)
        c["laps_down"] = max(0, k - c["L"])
    bases = [c["base"] for c in active if not np.isnan(c["base"])]
    fb = float(np.median(bases)) if bases else field_med
    for c in active:
        if np.isnan(c["base"]):
            c["base"] = fb + 0.08 * ((c["pos"] or 10) - 1)
    active.sort(key=lambda c: (-c["L"], c["T"]))
    for i, c in enumerate(active):
        c["rank"] = i + 1
    status = next((r[7] for d in race["drivers"] for r in d["laps"] if r[0] == lap and r[1] == cutoff), 0)
    return dict(lap=lap, cutoff=cutoff, cars=active, status=status, field_med=field_med)


# --------------------------------------------------------------------------- plans
@dataclass
class Plan:
    """What is forced. target+box: that car pits on its next lap (or explicitly stays out).
    script: {driver_number: {lap: compound}} replays real stops; scripted cars ignore the policy."""
    target: int | None = None
    box: int | None = None          # compound index, or None = stay out
    script: dict = field(default_factory=dict)


def _choose(P, remaining, cur, need_stop, wet):
    if wet:
        return cur.copy()
    ls, lm = P["stint_len"]["SOFT"], P["stint_len"]["MEDIUM"]
    o0 = np.where(remaining <= ls * 1.05, 0, np.where(remaining <= lm * 1.05, 1, 2))
    o1 = np.where(remaining <= ls * 1.05, 1, np.where(remaining <= lm * 1.05, 2, 1))
    return np.where(need_stop & (o0 == cur), o1, o0)


def _road_order(L, T, R):
    return np.argsort((R + 2 - L) * 1e6 + np.nan_to_num(T, nan=9e5), axis=1, kind="stable")


# --------------------------------------------------------------------------- engine
def simulate(race: dict, snap: dict, plans: list[Plan], n_sims: int = 1000, seed: int = 1,
             ablate: frozenset | set = frozenset(), real_track: bool = False) -> list[np.ndarray]:
    """Run `n_sims` race finishes per plan on shared randomness. Returns (sims, cars) positions per plan.
    real_track=True replays the race's real SC/VSC laps instead of random ones (validation only)."""
    P = dict(race["params"])
    cars = snap["cars"]
    n, S, R = len(cars), n_sims, race["laps"]
    Lmin = min(c["L"] for c in cars)
    nl = R - Lmin
    if nl <= 0:
        return [np.tile(np.arange(1, n + 1), (S, 1)) for _ in plans]
    wet, sprint = race["wet"], race["type"] == "Sprint"
    p_sc, p_vsc = (0.0, 0.0) if "sc" in ablate else (P["p_sc"], P["p_vsc"])
    rng = np.random.default_rng(seed)

    # ---- shared randomness: Safety Cars, pace offsets, lap noise, policy and pass dice
    sc = np.zeros((S, nl), np.int8)
    first = cars[0]["L"] - Lmin
    dur = np.zeros(S, int); typ = np.zeros(S, np.int8)
    for k in range(first, nl):
        free = dur == 0
        u = rng.random(S)
        if k > first:
            new_sc = free & (u < p_sc)
            new_vsc = free & ~new_sc & (u < p_sc + p_vsc)
            typ[new_sc], dur[new_sc] = SC, 3 + rng.integers(0, 3, new_sc.sum())
            typ[new_vsc], dur[new_vsc] = VSC, 2
        on = dur > 0
        sc[on, k] = typ[on]
        dur[on] -= 1
    if real_track:
        real = np.array([race["status"][l - 1] if l - 1 < len(race["status"]) else 0 for l in range(Lmin + 1, R + 1)])
        sc[:] = np.where(np.isin(real, (SC, VSC)), real, 0)[None, :]
    elif snap["status"] in (SC, VSC):
        sc[:, : min(first + (1 if snap["status"] == SC else 0), nl - 1) + 1] = snap["status"]
    n_est = np.array([c["n_est"] for c in cars])
    pace_off = rng.standard_normal((S, n)) * np.where(n_est >= 5, PACE_SD[0], PACE_SD[1])
    tgt = 0.85 + 0.3 * rng.random((S, n))
    noise = rng.standard_normal((S, n, nl)) * 0.35
    pol_u = rng.random((S, n, nl))
    pass_u = rng.random((S, n, nl))

    base = np.array([c["base"] for c in cars])
    if "pace" in ablate:
        base[:] = np.median(base)
    deg = np.array([0.0 if "tyres" in ablate else P["deg"].get(c, 0.06) for c in C])
    off = np.array([0.0 if "tyres" in ablate else P["offset"].get(c, 0.0) for c in C])
    slen = np.array([P["stint_len"].get(c, 25.0) or 25.0 for c in C])
    goal = np.array([R - c["laps_down"] for c in cars])
    lapped = np.array([c["laps_down"] > 0 for c in cars])
    fm, thr = snap["field_med"], P["pass_threshold"]
    idx = {c["n"]: i for i, c in enumerate(cars)}
    rows = np.arange(S)

    out = []
    for plan in plans:
        T = np.tile(np.array([c["T"] for c in cars], float), (S, 1))
        L = np.tile(np.array([c["L"] for c in cars]), (S, 1))
        comp = np.tile(np.array([c["comp"] for c in cars]), (S, 1))
        age = np.tile(np.array([c["age"] for c in cars], float), (S, 1))
        used = np.tile(np.array([sum(1 << u for u in c["used"]) for c in cars]), (S, 1))
        last_pit = np.tile(np.array([c["last_pit"] for c in cars]), (S, 1))
        scripted = np.zeros(n, bool)
        script = {}
        for num, stops in plan.script.items():
            if num in idx:
                scripted[idx[num]] = True
                script[idx[num]] = stops
        ti = idx.get(plan.target)
        order = _road_order(L, T, R)

        for l in range(Lmin + 1, R + 1):
            k = l - Lmin - 1
            status = sc[:, k]
            moving = (L == l - 1) & (l <= goal)[None, :]
            remaining = R - L
            dry_used = ((used & 1) > 0).astype(int) + ((used & 2) > 0) + ((used & 4) > 0)
            need = (not wet and not sprint) & (dry_used < 2)
            pit = np.zeros((S, n), bool)
            new_comp = comp.copy()

            # policy for everyone not forced this lap
            free = ~scripted[None, :].repeat(S, 0)
            if ti is not None and l == cars[ti]["L"] + 1:
                free[:, ti] = False
                if plan.box is not None:
                    pit[:, ti] = True
                    new_comp[:, ti] = comp[:, ti] if wet else plan.box
            if "rivals" in ablate:
                free[:] = False
            ln = slen[comp]; target = ln * tgt; u = pol_u[:, :, k]
            elig = free & (l - last_pit >= 4) & (remaining > 1)
            c1 = need & (remaining <= 2)
            c2 = (age >= target) & np.where(need, remaining > 3, (remaining > np.maximum(7, 0.4 * ln)) | (age > 1.8 * ln))
            st = status[:, None]
            c3 = (st == SC) & (remaining > 6) & (age >= 0.4 * target) & (need | (age >= 0.7 * target)) & (u < 0.75)
            c4 = (st == VSC) & (remaining > 6) & (age >= 0.5 * target) & (need | (age >= 0.75 * target)) & (u < 0.5)
            pol = elig & (c1 | c2 | c3 | c4)
            if pol.any():
                ch = _choose(P, remaining, comp, need, wet)
                new_comp = np.where(pol, ch, new_comp)
                pit |= pol
            for i, stops in script.items():   # real stops, replayed
                if l in stops:
                    pit[:, i] = True
                    new_comp[:, i] = stops[l]
            pit &= moving

            # lap time
            cn = comp
            lim = 1.4 * slen[cn]
            cliff = np.where((age > lim) & ("tyres" not in ablate), 0.015 * (age - lim) ** 2, 0.0)
            t = base[None, :] + pace_off - P["fuel"] * l + off[cn] + deg[cn] * age + cliff + noise[:, :, k]
            t = np.where(st == SC, fm * 1.45 + noise[:, :, k] * 0.3, t)
            t = np.where(st == VSC, np.maximum(t, fm * 1.3), t)
            mult = np.where(st == SC, 0.5, np.where(st == VSC, 0.65, 1.0))
            t = np.where(pit, t + P["pit_loss"] * mult + np.abs(noise[:, :, (k + 1) % nl]) * 2, t)
            comp = np.where(pit, new_comp, comp)
            age = np.where(pit, 0, np.where(moving, age + 1, age))
            used = np.where(pit, used | (1 << new_comp), used)
            last_pit = np.where(pit, l, last_pit)
            T = np.where(moving, T + t, T)
            L = np.where(moving, l, L)

            # traffic: a car needs a pace edge to pass the one ahead (in last lap's road order)
            if "traffic" not in ablate:
                prev = np.full(S, -1)
                for j in range(n):
                    i = order[:, j]
                    Ti, valid = T[rows, i], L[rows, i] >= l
                    has = prev >= 0
                    pv = np.where(has, prev, 0)
                    Tp = T[rows, pv]
                    cond = valid & has & moving[rows, i] & ~pit[rows, i] & ~pit[rows, pv] & (Ti < Tp + 0.25)
                    if cond.any():
                        lt_i, lt_p = t[rows, i], np.where(moving[rows, pv], t[rows, pv], t[rows, i] + 0.3)
                        p_pass = np.where(status != GREEN, 0.0, 1 / (1 + np.exp(-((lt_p - lt_i) - thr) / 0.15)))
                        pu = pass_u[rows, i, k]
                        block = cond & (pu >= p_pass)
                        T[rows, i] = np.where(block, Tp + 0.25 + 0.1 * pu, Ti)
                    upd = valid & (~has | (T[rows, i] >= Tp))
                    prev = np.where(upd, i, prev)

            # Safety Car ending: lead-lap cars bunch up
            ending = (status == SC) & ((k == nl - 1) | (sc[:, min(k + 1, nl - 1)] != SC))
            if np.any(ending):
                lead = (L == l) & ~lapped[None, :]
                Tm = np.where(lead, T, np.inf)
                o = np.argsort(Tm, axis=1)
                rk = np.empty_like(o); rk[rows[:, None], o] = np.arange(n)[None, :]
                Tl = Tm.min(axis=1, keepdims=True)
                T = np.where(lead & ending[:, None], np.minimum(T, Tl + 0.8 * rk), T)
            order = _road_order(L, T, R)

        fin = _road_order(L, T, R)
        pos = np.empty((S, n), np.int16)
        pos[rows[:, None], fin] = np.arange(1, n + 1)[None, :]
        out.append(pos)
    return out


def evaluate(race: dict, snap: dict, target: int, options=OPTIONS, n_sims: int = 1000, seed: int = 1,
             ablate=frozenset()) -> list[dict] | None:
    """Finishing-position odds for `target` under each option (same randomness for all)."""
    idx = {c["n"]: i for i, c in enumerate(snap["cars"])}
    if target not in idx:
        return None
    ti, car = idx[target], snap["cars"][idx[target]]
    if car["L"] >= race["laps"] - car["laps_down"]:
        return None
    if race["wet"] and car["comp"] >= 3:
        options = [("STAY", None), ("BOX", car["comp"])]
    plans = [Plan(target=target, box=b if kind == "BOX" else None) for kind, b in options]
    sims = simulate(race, snap, plans, n_sims, seed, ablate)
    cut = 8 if race["type"] == "Sprint" else 10
    res = []
    for (kind, b), pos in zip(options, sims):
        p = pos[:, ti]
        hist = np.bincount(p, minlength=len(idx) + 1)[1:] / n_sims
        res.append(dict(id=kind, comp=b, mean=float(p.mean()), median=float(np.median(p)), hist=hist,
                        p_podium=float((p <= 3).mean()), p_points=float((p <= cut).mean()),
                        p_gain=float((p < car["rank"]).mean())))
    return res


def best(res: list[dict]) -> dict:
    return min(res, key=lambda r: (r["mean"], -r["p_podium"]))
