"""Export races + fitted simulator parameters for the web app.

    python scripts/export_web.py                 # 2026 season -> web/data.js
    python scripts/export_web.py --years 2025 2026

Then open web/index.html (or publish it). Parameters for each race come only from
sessions that started before it (see apex/model.py).
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from apex.model import all_session_stats, params_for  # noqa: E402

warnings.filterwarnings("ignore")
COMPOUNDS = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET", "UNKNOWN"]
STATUS = ["GREEN", "VSC", "SC", "RED"]


def r(x, nd=3):
    return None if pd.isna(x) else round(float(x), nd)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=[2026])
    ap.add_argument("--data", default="data")
    ap.add_argument("--out", default="web/data.js")
    a = ap.parse_args()

    proc = Path(a.data) / "processed"
    laps = pd.read_parquet(proc / "laps.parquet")
    sessions = pd.read_parquet(proc / "sessions.parquet")
    stats = all_session_stats(laps, sessions)

    races = []
    chosen = sessions[sessions.year.isin(a.years)].sort_values("date_start")
    for s in chosen.itertuples():
        L = laps[laps.session_key == s.session_key].copy()
        if L.empty:
            continue
        t0 = L.loc[L.lap_number == 1, "date_start"].min()
        if pd.isna(t0):
            t0 = L.date_start.min()
        L["t"] = (L.lap_end_time - t0).dt.total_seconds()

        raw = Path(a.data) / "raw" / "openf1" / str(s.year) / str(s.session_key) / "drivers.json"
        colours = {d["driver_number"]: d.get("team_colour") or "888888"
                   for d in json.loads(raw.read_text())} if raw.exists() else {}

        drivers = []
        for num, d in L.sort_values("lap_number").groupby("driver_number"):
            rows = [[int(x.lap_number), r(x.t, 2), r(x.lap_duration), None if pd.isna(x.position) else int(x.position),
                     COMPOUNDS.index(x.compound) if x.compound in COMPOUNDS else 5,
                     None if pd.isna(x.tyre_age) else int(x.tyre_age), int(bool(x.pit_in)),
                     STATUS.index(x.track_status), r(x.gap_to_leader_s, 2)]
                    for x in d.itertuples()]
            drivers.append({"n": int(num), "code": d.driver.dropna().iloc[0] if d.driver.notna().any() else str(num),
                            "team": d.team.dropna().iloc[0] if d.team.notna().any() else "",
                            "colour": "#" + colours.get(int(num), "888888"), "laps": rows})
        lead = L.groupby("lap_number").track_status.agg(lambda x: x.value_counts().idxmax())
        races.append({
            "key": int(s.session_key), "year": int(s.year), "type": s.session_name,
            "circuit": s.circuit_short_name, "country": s.country_name,
            "date": s.date_start.strftime("%Y-%m-%d"), "laps": int(L.lap_number.max()),
            "wet": bool((L.rainfall.fillna(0) > 0).any() or L.compound.isin(["INTERMEDIATE", "WET"]).any()),
            "status": [STATUS.index(lead.get(i, "GREEN")) for i in range(1, int(L.lap_number.max()) + 1)],
            "params": params_for(stats, s.session_key), "drivers": drivers,
        })
        print(f"{s.year} {s.country_name} {s.session_name}: {len(drivers)} drivers")

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("window.APEX_DATA=" + json.dumps({"compounds": COMPOUNDS, "status": STATUS,
                                                     "races": races}, separators=(",", ":")) + ";")
    print(f"Wrote {len(races)} sessions to {out} ({out.stat().st_size/1e6:.1f} MB)")


if __name__ == "__main__":
    main()
