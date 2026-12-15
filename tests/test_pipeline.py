"""Run with:  python -m pytest -q"""
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from apex.build import _gap, label_laps, track_status_periods  # noqa: E402
from apex.replay import RaceReplay  # noqa: E402

T0 = pd.Timestamp("2026-07-05T14:00:00Z")


def toy_laps():
    """Two drivers, 5 laps. Car 2 is 3 s slower per lap than car 1."""
    rows = []
    for drv, pace in [(1, 90.0), (2, 93.0)]:
        for lap in range(1, 6):
            start = T0 + pd.Timedelta(seconds=pace * (lap - 1))
            rows.append({"session_key": 1, "driver_number": drv, "lap_number": lap,
                         "date_start": start, "lap_duration": pace,
                         "lap_end_time": start + pd.Timedelta(seconds=pace),
                         "position": drv})
    return pd.DataFrame(rows)


def test_replay_never_shows_future_laps():
    rep = RaceReplay(toy_laps(), 1)
    for lap in range(1, 6):
        seen = rep.at_lap(lap)
        assert (seen["lap_end_time"] <= rep.cutoff(lap)).all()
        assert seen["lap_number"].max() == lap


def test_slower_car_lap_hidden_until_finished():
    rep = RaceReplay(toy_laps(), 1)
    # When the leader finishes lap 3 (270 s), car 2 has only finished lap 2 (186 s).
    state = rep.state(3).set_index("driver_number")
    assert state.loc[1, "lap_number"] == 3
    assert state.loc[2, "lap_number"] == 2


def test_gap_parsing():
    assert _gap(1.5) == (1.5, 0)
    assert _gap("+1 LAP")[1] == 1
    assert _gap("+2 LAPS")[1] == 2


def test_vsc_and_sc_labels():
    laps = toy_laps()
    rc = pd.DataFrame([
        {"date": "2026-07-05T14:01:40Z", "message": "VSC DEPLOYED", "flag": None, "lap_number": 2},
        {"date": "2026-07-05T14:02:00Z", "message": "VSC ENDING", "flag": None, "lap_number": 2},
        {"date": "2026-07-05T14:05:00Z", "message": "SAFETY CAR DEPLOYED", "flag": None, "lap_number": 4},
        {"date": "2026-07-05T14:05:10Z", "message": "SAFETY CAR IN THIS LAP", "flag": None, "lap_number": 4},
    ])
    status = label_laps(laps, track_status_periods(rc, laps))
    car1 = dict(zip(laps.loc[laps.driver_number == 1, "lap_number"], status[laps.driver_number == 1]))
    assert car1[1] == "GREEN"
    assert car1[2] == "VSC"
    assert car1[4] == "SC"


def test_medical_car_is_not_a_safety_car():
    laps = toy_laps()
    rc = pd.DataFrame([{"date": "2026-07-05T14:02:00Z", "message": "MEDICAL CAR DEPLOYED", "flag": None, "lap_number": 2}])
    assert track_status_periods(rc, laps).empty or "SC" not in set(track_status_periods(rc, laps).status)


def test_safety_car_without_end_message_is_closed_by_lap_times():
    """Feed misses 'SAFETY CAR IN THIS LAP': the period must end when racing pace returns."""
    rows = []
    for lap in range(1, 13):
        slow = 4 <= lap <= 6                      # SC laps
        dur = 130.0 if slow else 90.0
        start = T0 + pd.Timedelta(seconds=sum(130.0 if 4 <= x <= 6 else 90.0 for x in range(1, lap)))
        rows.append({"session_key": 1, "driver_number": 1, "lap_number": lap, "date_start": start,
                     "lap_duration": dur, "lap_end_time": start + pd.Timedelta(seconds=dur), "position": 1})
    laps = pd.DataFrame(rows)
    sc_time = laps.loc[laps.lap_number == 4, "date_start"].iloc[0] + pd.Timedelta(seconds=5)
    rc = pd.DataFrame([{"date": sc_time.isoformat(), "message": "SAFETY CAR DEPLOYED", "flag": None, "lap_number": 4}])
    status = label_laps(laps, track_status_periods(rc, laps))
    by_lap = dict(zip(laps.lap_number, status))
    assert by_lap[5] == "SC"
    assert by_lap[10] == "GREEN" and by_lap[12] == "GREEN"
