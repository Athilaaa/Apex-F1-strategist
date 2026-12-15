"""Turn laps.parquet into compact per-race records, used by both the Python engine and the web app.

A race record holds, per driver, one row per lap:
    [lap, t_end (s from race start), lap_time, position, compound, tyre_age, pit_in, status, gap_to_leader]
plus the simulator parameters fitted from earlier sessions only (apex.model.params_for).
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from apex.model import all_session_stats, params_for

COMPOUNDS = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET", "UNKNOWN"]
STATUS = ["GREEN", "VSC", "SC", "RED"]


def _r(x, nd=3):
    return None if pd.isna(x) else round(float(x), nd)


def load(data: str | Path = "data"):
    proc = Path(data) / "processed"
    laps = pd.read_parquet(proc / "laps.parquet")
    sessions = pd.read_parquet(proc / "sessions.parquet")
    return laps, sessions


def race_records(laps: pd.DataFrame, sessions: pd.DataFrame, years: list[int],
                 data: str | Path = "data", stats: pd.DataFrame | None = None,
                 params_fn=None) -> list[dict]:
    """One record per Race/Sprint in `years`, oldest first.

    params_fn(stats, session_key) -> params lets experiments swap the fitting rule
    (e.g. freeze the model on 2023-2025 only).
    """
    stats = all_session_stats(laps, sessions) if stats is None else stats
    params_fn = params_fn or params_for
    out = []
    for s in sessions[sessions.year.isin(years)].sort_values("date_start").itertuples():
        L = laps[laps.session_key == s.session_key].copy()
        if L.empty:
            continue
        t0 = L.loc[L.lap_number == 1, "date_start"].min()
        if pd.isna(t0):
            t0 = L.date_start.min()
        L["t"] = (L.lap_end_time - t0).dt.total_seconds()
        raw = Path(data) / "raw" / "openf1" / str(s.year) / str(s.session_key) / "drivers.json"
        colours = {d["driver_number"]: d.get("team_colour") or "888888"
                   for d in json.loads(raw.read_text())} if raw.exists() else {}
        drivers = []
        for num, d in L.sort_values("lap_number").groupby("driver_number"):
            rows = [[int(x.lap_number), _r(x.t, 2), _r(x.lap_duration),
                     None if pd.isna(x.position) else int(x.position),
                     COMPOUNDS.index(x.compound) if x.compound in COMPOUNDS else 5,
                     None if pd.isna(x.tyre_age) else int(x.tyre_age), int(bool(x.pit_in)),
                     STATUS.index(x.track_status), _r(x.gap_to_leader_s, 2)] for x in d.itertuples()]
            drivers.append({"n": int(num),
                            "code": d.driver.dropna().iloc[0] if d.driver.notna().any() else str(num),
                            "team": d.team.dropna().iloc[0] if d.team.notna().any() else "",
                            "colour": "#" + (colours.get(int(num)) or "888888"), "laps": rows})
        lead = L.groupby("lap_number").track_status.agg(lambda x: x.value_counts().idxmax())
        n_laps = int(L.lap_number.max())
        out.append({
            "key": int(s.session_key), "year": int(s.year), "type": s.session_name,
            "circuit": s.circuit_short_name, "country": s.country_name,
            "date": s.date_start.strftime("%Y-%m-%d"), "laps": n_laps,
            "wet": bool((L.rainfall.fillna(0) > 0).any() or L.compound.isin(["INTERMEDIATE", "WET"]).any()),
            "status": [STATUS.index(lead.get(i, "GREEN")) for i in range(1, n_laps + 1)],
            "params": params_fn(stats, s.session_key), "drivers": drivers,
        })
    return out
