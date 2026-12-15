"""Fit the race-simulator parameters from laps.parquet.

Leak rule: the parameters for a race use **only sessions that started before it**
(earlier years at the same circuit, plus that weekend's sprint). That is what a team
would actually know on race day.

Per circuit the simulator gets:
  deg[compound]        s/lap lost per lap of tyre age (fuel-corrected)
  offset[compound]     s/lap pace difference vs MEDIUM on fresh tyres
  stint_len[compound]  typical stint length (75th percentile)
  pit_loss             s lost by a green-flag stop (in-lap + out-lap vs normal laps)
  p_sc, p_vsc          chance per racing lap of a Safety Car / VSC being deployed
  pass_threshold       pace advantage (s/lap) needed to pass a car within 1 s
"""
from __future__ import annotations

import numpy as np
import pandas as pd

FUEL_S_PER_LAP = 0.055   # lap time gained per lap as fuel burns (assumed, see README)
DRY = ["SOFT", "MEDIUM", "HARD"]
DEFAULTS = {
    "deg": {"SOFT": 0.09, "MEDIUM": 0.06, "HARD": 0.04, "INTERMEDIATE": 0.08, "WET": 0.08},
    "offset": {"SOFT": -0.5, "MEDIUM": 0.0, "HARD": 0.35, "INTERMEDIATE": 4.0, "WET": 7.0},
    "stint_len": {"SOFT": 18, "MEDIUM": 26, "HARD": 34, "INTERMEDIATE": 25, "WET": 20},
    "pit_loss": 22.0, "p_sc": 0.012, "p_vsc": 0.008, "pass_threshold": 0.6,
}


def _clean_green(df: pd.DataFrame) -> pd.DataFrame:
    g = df[(df.track_status == "GREEN") & ~df.pit_in & ~df.is_pit_out_lap.fillna(False)
           & (df.lap_number > 1) & df.lap_duration.notna()]
    med = g.lap_duration.median()
    return g[g.lap_duration < 1.07 * med]


def session_stats(s: pd.DataFrame) -> dict:
    """Raw statistics for one session; aggregated across past sessions later."""
    g = _clean_green(s).copy()
    g["y"] = g.lap_duration + FUEL_S_PER_LAP * g.lap_number
    slopes, inters = {}, []
    for (drv, stint), st in g.groupby(["driver_number", "stint_number"]):
        comp = st.compound.iloc[0]
        if len(st) < 6 or st.tyre_age.nunique() < 4 or comp not in DEFAULTS["deg"]:
            continue
        b, a = np.polyfit(st.tyre_age, st.y, 1)
        slopes.setdefault(comp, []).append(b)
        inters.append((drv, comp, a))
    deg = {c: float(np.clip(np.median(v), 0.0, 0.35)) for c, v in slopes.items() if len(v) >= 3}

    off = {}
    it = pd.DataFrame(inters, columns=["drv", "comp", "a"])
    if not it.empty:
        it["rel"] = it.a - it.groupby("drv").a.transform("mean")
        multi = it[it.groupby("drv").comp.transform("nunique") >= 2]
        rel = multi.groupby("comp").rel.median()
        if "MEDIUM" in rel and len(multi) >= 6:
            off = {c: float(np.clip(v - rel["MEDIUM"], -2.5, 2.5)) for c, v in rel.items()}

    # pit loss: in-lap + out-lap minus two normal laps of the same driver
    ref = g.groupby("driver_number").lap_duration.median()
    losses = []
    by = s.set_index(["driver_number", "lap_number"]).sort_index()
    for r in s[s.pit_in & (s.track_status == "GREEN")].itertuples():
        nxt = (r.driver_number, r.lap_number + 1)
        if nxt in by.index and r.driver_number in ref.index and pd.notna(r.lap_duration):
            out = by.loc[nxt, "lap_duration"]
            if pd.notna(out) and by.loc[nxt, "track_status"] == "GREEN":
                losses.append(r.lap_duration + out - 2 * ref[r.driver_number])
    losses = [x for x in losses if 8 < x < 45]

    # stint lengths (dry, completed stints only)
    # Only stints that ended in a stop (not cut short by the flag) and lasted 5+ laps.
    st = s.groupby(["driver_number", "stint_number"]).agg(comp=("compound", "first"),
                                                          n=("lap_number", "size")).reset_index()
    st = st[st.stint_number < st.groupby("driver_number").stint_number.transform("max")]
    st = st[st.n >= 5]
    stint_len = {c: float(v.n.quantile(0.8)) for c, v in st.groupby("comp") if len(v) >= 3}

    # SC/VSC deployments = starts of runs of SC/VSC laps on the leader's timeline
    lead = s.sort_values("lap_number").groupby("lap_number").track_status.agg(
        lambda x: x.value_counts().idxmax())
    starts = lead[lead != lead.shift()]
    racing_laps = int(s.lap_number.max())

    # on-track passes: position gains on green laps without pit activity
    s2 = s.sort_values(["driver_number", "lap_number"]).copy()
    s2["dpos"] = s2.groupby("driver_number").position.diff()
    on_track = s2[(s2.track_status == "GREEN") & ~s2.pit_in & ~s2.is_pit_out_lap.fillna(False)
                  & (s2.lap_number > 2)]
    passes = float((on_track.dpos < 0).sum())

    return {"deg": deg, "offset": off, "pit_losses": losses, "stint_len": stint_len,
            "n_sc": int((starts == "SC").sum()), "n_vsc": int((starts == "VSC").sum()),
            "laps": racing_laps, "pass_rate": passes / max(len(on_track), 1)}


def all_session_stats(laps: pd.DataFrame, sessions: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for key, s in laps.groupby("session_key"):
        meta = sessions.set_index("session_key").loc[key]
        st = session_stats(s)
        rows.append({"session_key": key, "circuit": meta.circuit_short_name,
                     "date": meta.date_start, "year": meta.year,
                     "session_name": meta.session_name, **st})
    return pd.DataFrame(rows).sort_values("date").reset_index(drop=True)


def _wavg(values, weights, default):
    pairs = [(v, w) for v, w in zip(values, weights) if v is not None and not np.isnan(v)]
    if not pairs:
        return default
    v, w = zip(*pairs)
    return float(np.average(v, weights=w))


def params_for(stats: pd.DataFrame, session_key: int) -> dict:
    """Parameters for one race from strictly earlier sessions."""
    me = stats.set_index("session_key").loc[session_key]
    past = stats[stats.date < me.date]
    here = past[past.circuit == me.circuit]
    # Recent data counts more; this weekend's sprint counts most.
    def weights(df):
        yrs = (me.date - df.date).dt.days / 365.0
        return (0.5 ** yrs).values * np.where(yrs < 0.02, 3.0, 1.0)

    pool = here if len(here) else past.tail(12)
    src = "circuit" if len(here) else ("recent-global" if len(past) else "defaults")
    w = weights(pool) if len(pool) else []

    p = {"source": src, "history_sessions": int(len(here)), "fuel": FUEL_S_PER_LAP}
    for k in ["deg", "offset", "stint_len"]:
        p[k] = {}
        for c, dflt in DEFAULTS[k].items():
            vals = [d.get(c, np.nan) for d in pool[k]] if len(pool) else []
            # blend toward the default when history is thin
            v = _wavg(vals, w, dflt)
            n = sum(1 for x in vals if not np.isnan(x))
            p[k][c] = round((v * n + dflt) / (n + 1), 4) if k != "stint_len" else round((v * n + dflt * 2) / (n + 2), 1)
    # Compound offsets from stint intercepts are noisy (track evolution, traffic), so shrink
    # them hard toward the defaults and keep the physical order SOFT <= MEDIUM <= HARD.
    for c in ["SOFT", "HARD"]:
        n = sum(1 for d in pool["offset"] if c in d) if len(pool) else 0
        p["offset"][c] = round((p["offset"][c] * n + DEFAULTS["offset"][c] * 6) / (n + 6), 3)
    p["offset"]["SOFT"] = min(p["offset"]["SOFT"], -0.15)
    p["offset"]["HARD"] = max(p["offset"]["HARD"], 0.15)
    losses = [(x, wi) for ls, wi in zip(pool.pit_losses, w) for x in ls] if len(pool) else []
    p["pit_loss"] = round(float(np.median([x for x, _ in losses])), 2) if len(losses) >= 5 else DEFAULTS["pit_loss"]
    racing = pool.laps.sum() if len(pool) else 0
    p["p_sc"] = round((pool.n_sc.sum() + 0.6) / (racing + 50), 4) if racing else DEFAULTS["p_sc"]
    p["p_vsc"] = round((pool.n_vsc.sum() + 0.4) / (racing + 50), 4) if racing else DEFAULTS["p_vsc"]
    pr = _wavg(list(pool.pass_rate), w, 0.03) if len(pool) else 0.03
    # Few passes -> a bigger pace advantage is needed to get by (Monaco ~1.5 s, Monza ~0.3 s)
    p["pass_threshold"] = round(float(np.clip(0.045 / max(pr, 0.005), 0.25, 1.8)), 2)
    return p
