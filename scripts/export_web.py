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
from apex.races import COMPOUNDS, STATUS, load, race_records  # noqa: E402

warnings.filterwarnings("ignore")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=[2026])
    ap.add_argument("--data", default="data")
    ap.add_argument("--out", default="web/data.js")
    a = ap.parse_args()

    laps, sessions = load(a.data)
    races = race_records(laps, sessions, a.years, a.data)
    for r in races:
        print(f"{r['year']} {r['country']} {r['type']}: {len(r['drivers'])} drivers")

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tp = Path(a.data) / "tracks.json"   # circuit outlines from scripts/fetch_tracks.py
    tracks = json.loads(tp.read_text()) if tp.exists() else {}
    tracks = {k: v for k, v in tracks.items() if any(r["circuit"] == k for r in races)}
    out.write_text("window.APEX_DATA=" + json.dumps({"compounds": COMPOUNDS, "status": STATUS, "tracks": tracks,
                                                     "races": races}, separators=(",", ":")) + ";")
    print(f"Wrote {len(races)} sessions to {out} ({out.stat().st_size/1e6:.1f} MB)")


if __name__ == "__main__":
    main()
