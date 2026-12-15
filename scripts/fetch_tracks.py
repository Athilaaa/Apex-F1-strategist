"""Circuit outlines from real car positions (OpenF1 /location, ~3.7 Hz).

For every circuit raced in the chosen years, take one clean green-flag lap by the race winner,
download that car's x/y trace for exactly that lap, and keep it as the track outline.
The trace starts at the finish line, so 'fraction of the lap done' maps straight onto it.

    python scripts/fetch_tracks.py --years 2026      -> data/tracks.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from apex.openf1 import Client  # noqa: E402


def outline(xy: np.ndarray, n: int = 260) -> dict:
    """Resample to n points evenly spaced along the lap and scale into a 1000-wide box."""
    seg = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
    keep = np.r_[True, np.diff(seg) > 0]
    xy, seg = xy[keep], seg[keep]
    s = np.linspace(0, seg[-1], n)
    pts = np.c_[np.interp(s, seg, xy[:, 0]), np.interp(s, seg, xy[:, 1])]
    pts[:, 1] *= -1                                   # screen y points down
    pts -= pts.min(axis=0)
    scale = 1000 / pts.max()
    pts = np.round(pts * scale).astype(int)
    return {"w": int(pts[:, 0].max()), "h": int(pts[:, 1].max()), "pts": pts.ravel().tolist(),
            "length_m": round(float(seg[-1]) / 10, 0)}  # OpenF1 x/y are in decimetres


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=[2026])
    ap.add_argument("--data", default="data")
    a = ap.parse_args()
    laps = pd.read_parquet(Path(a.data) / "processed" / "laps.parquet")
    sessions = pd.read_parquet(Path(a.data) / "processed" / "sessions.parquet")
    client = Client(Path(a.data) / "raw")
    out_path = Path(a.data) / "tracks.json"
    tracks = json.loads(out_path.read_text()) if out_path.exists() else {}

    races = sessions[sessions.year.isin(a.years) & (sessions.session_name == "Race")].sort_values("date_start")
    for s in races.itertuples():
        if s.circuit_short_name in tracks:
            continue
        L = laps[laps.session_key == s.session_key]
        order = L[L.lap_number == L.lap_number.max()].sort_values("position").driver_number.tolist()
        xy, lap, winner = np.empty((0, 2)), None, None
        for winner in order[:5]:   # winner first; fall back if that car's trace is missing
            g = L[(L.driver_number == winner) & (L.track_status == "GREEN") & ~L.pit_in
                  & ~L.is_pit_out_lap.fillna(False) & (L.lap_number > 3) & L.lap_duration.notna()]
            for _, lap in g.sort_values("lap_duration").iloc[len(g) // 2::7].head(3).iterrows():
                a0 = lap.date_start.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                a1 = lap.lap_end_time.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
                rows = client._get(f"https://api.openf1.org/v1/location?session_key={s.session_key}"
                                   f"&driver_number={winner}&date>={a0}&date<={a1}")
                xy = np.array([[r["x"], r["y"]] for r in rows if r.get("x") is not None], float)
                if len(xy) >= 50:
                    break
            if len(xy) >= 50:
                break
        if len(xy) < 50:
            print(f"skip {s.circuit_short_name}: no position trace found")
            continue
        tracks[s.circuit_short_name] = outline(xy)
        print(f"{s.circuit_short_name}: {len(xy)} points, lap {int(lap.lap_number)} by #{winner}")
        out_path.write_text(json.dumps(tracks))
    print(f"{len(tracks)} circuits -> {out_path}")


if __name__ == "__main__":
    main()
