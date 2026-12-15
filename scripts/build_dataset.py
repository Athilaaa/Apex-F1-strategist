"""Download every Race and Sprint from OpenF1 (2023 onward) and build the APEX lap table.

    python scripts/build_dataset.py                    # 2023-2026, everything
    python scripts/build_dataset.py --years 2026       # one season
    python scripts/build_dataset.py --session 11326    # one race (quick test)

Outputs (in data/processed/):
    laps.parquet        one row per driver per lap, with tyres, pits, SC/VSC, gaps, weather
    sessions.parquet    one row per race/sprint
    pit_stops.parquet   every stop from OpenF1, with Jolpica cross-check counts in the report
    data_report.csv     per-session quality checks
Raw API responses are cached in data/raw/, so re-running resumes where it stopped.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from apex.build import ENDPOINTS, SESSION_FIXES, build_session  # noqa: E402
from apex.openf1 import Client  # noqa: E402


def race_sessions(client: Client, years: list[int]) -> pd.DataFrame:
    rows = []
    for y in years:
        for s in client.sessions(y):
            if s.get("session_type") == "Race" and not s.get("is_cancelled", False):
                s.update(SESSION_FIXES.get(s["session_key"], {}))
                rows.append(s)
    df = pd.DataFrame(rows)
    df["date_start"] = pd.to_datetime(df["date_start"], utc=True, format="ISO8601")
    # Only races that have already happened.
    return df[df["date_start"] < pd.Timestamp.now(tz="UTC")].sort_values("date_start")


def jolpica_pit_counts(client: Client, years: list[int]) -> dict:
    """{(year, race date) -> number of pit stops} from Jolpica, for Grands Prix only."""
    counts = {}
    for y in years:
        races = [r for page in client.jolpica(f"{y}", f"{y}_races.json") for r in page["RaceTable"]["Races"]]
        for r in races:
            pages = client.jolpica(f"{y}/{r['round']}/pitstops", f"{y}/{r['round']}_pitstops.json")
            stops = [p for page in pages for race in page["RaceTable"]["Races"] for p in race.get("PitStops", [])]
            if stops:
                counts[(y, r["date"])] = len(stops)
    return counts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=[2023, 2024, 2025, 2026])
    ap.add_argument("--session", type=int, help="build a single session_key")
    ap.add_argument("--data", default="data")
    ap.add_argument("--no-jolpica", action="store_true")
    a = ap.parse_args()

    client = Client(Path(a.data) / "raw")
    sessions = race_sessions(client, a.years)
    if a.session:
        sessions = sessions[sessions["session_key"] == a.session]
    print(f"{len(sessions)} race/sprint sessions to process")

    jol = {} if a.no_jolpica else jolpica_pit_counts(client, sorted(sessions["year"].unique()))

    all_laps, all_pits, report = [], [], []
    for i, s in enumerate(sessions.to_dict("records"), 1):
        key, year = s["session_key"], s["year"]
        label = f"{year} {s['country_name']} {s['session_name']} ({key})"
        try:
            tables = {e: client.session_table(key, e, year) for e in ENDPOINTS}
            laps = build_session(tables, s)
        except Exception as exc:  # keep going; the report records the failure
            print(f"[{i}/{len(sessions)}] FAILED {label}: {exc}")
            report.append({"session_key": key, "label": label, "error": str(exc)})
            continue
        all_laps.append(laps)
        pits = pd.DataFrame(tables["pit"]).assign(session_key=key, year=year)
        all_pits.append(pits)

        jkey = (year, s["date_start"].strftime("%Y-%m-%d"))
        report.append({
            "session_key": key, "label": label,
            "drivers": laps["driver_number"].nunique(),
            "laps": len(laps),
            "race_laps": int(laps["lap_number"].max()) if len(laps) else 0,
            "pct_missing_laptime": round(laps["lap_duration"].isna().mean() * 100, 1),
            "pct_missing_compound": round(laps["compound"].isna().mean() * 100, 1),
            "pct_missing_position": round(laps["position"].isna().mean() * 100, 1) if "position" in laps else 100,
            "sc_laps": int(laps.loc[laps.track_status == "SC", "lap_number"].nunique()),
            "vsc_laps": int(laps.loc[laps.track_status == "VSC", "lap_number"].nunique()),
            "red_flag": bool((laps.track_status == "RED").any()),
            "pit_stops_openf1": len(pits),
            "pit_in_laps": int(laps["pit_in"].sum()),
            "pit_source": laps["pit_source"].iloc[0],
            "pit_stops_jolpica": jol.get(jkey) if s["session_name"] == "Race" else None,
        })
        print(f"[{i}/{len(sessions)}] {label}: {len(laps)} laps")

    out = Path(a.data) / "processed"
    out.mkdir(parents=True, exist_ok=True)
    laps = pd.concat(all_laps, ignore_index=True)
    laps.to_parquet(out / "laps.parquet", index=False)
    pd.concat(all_pits, ignore_index=True).to_parquet(out / "pit_stops.parquet", index=False)
    sessions.to_parquet(out / "sessions.parquet", index=False)
    pd.DataFrame(report).to_csv(out / "data_report.csv", index=False)
    print(f"\nWrote {len(laps):,} lap rows from {len(all_laps)} sessions to {out}/")


if __name__ == "__main__":
    main()
