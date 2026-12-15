"""APEX command line.

    python -m apex build       [--years 2023 2024 2025 2026]   download + clean every race (OpenF1)
    python -m apex export      [--years 2026]                  fit models, write web/data.js for the site
    python -m apex evaluate                                    audit + calibration + ablations + rule change
    python -m apex call RACE_KEY LAP DRIVER                    one pit-wall call from the terminal
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    ap = argparse.ArgumentParser(prog="apex", description="APEX: AI race strategist")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build"); b.add_argument("--years", type=int, nargs="+")
    e = sub.add_parser("export"); e.add_argument("--years", type=int, nargs="+")
    v = sub.add_parser("evaluate"); v.add_argument("--sims", type=int, default=1000)
    c = sub.add_parser("call"); c.add_argument("race", type=int); c.add_argument("lap", type=int); c.add_argument("driver")
    a = ap.parse_args()

    if a.cmd in ("build", "export"):
        script = ROOT / "scripts" / ("build_dataset.py" if a.cmd == "build" else "export_web.py")
        args = [sys.executable, str(script)] + (["--years", *map(str, a.years)] if a.years else [])
        sys.exit(subprocess.call(args))
    if a.cmd == "evaluate":
        from apex.evaluate import run
        run(n_audit=a.sims)
    if a.cmd == "call":
        from apex import sim
        from apex.races import load, race_records
        laps, sessions = load()
        year = int(sessions.set_index("session_key").loc[a.race].year)
        race = next(r for r in race_records(laps, sessions, [year]) if r["key"] == a.race)
        snap = sim.snapshot(race, a.lap)
        car = next(c for c in snap["cars"] if c["code"] == a.driver.upper() or str(c["n"]) == a.driver)
        res = sim.evaluate(race, snap, car["n"], n_sims=2000)
        print(f"{race['year']} {race['country']} lap {a.lap}/{race['laps']}: {car['code']} P{car['rank']} "
              f"on {sim.C[car['comp']].lower()} ({car['age']} laps)")
        for r in res:
            name = "STAY OUT" if r["id"] == "STAY" else f"BOX -> {sim.C[r['comp']]}"
            print(f"  {name:<16} avg P{r['mean']:.2f}  podium {r['p_podium']:.0%}  points {r['p_points']:.0%}")
        b_ = sim.best(res)
        print("CALL:", "STAY OUT" if b_["id"] == "STAY" else f"BOX BOX, {sim.C[b_['comp']]}")


if __name__ == "__main__":
    main()
