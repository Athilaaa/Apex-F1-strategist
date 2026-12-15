"""Replay a past race lap by lap, as if it were live.

At lap N the strategist only sees laps that had *finished* by the time the leader
completed lap N. Anything later stays hidden, so tests against real team calls are fair.
"""
from __future__ import annotations

import pandas as pd

# Columns that describe the future and must never reach the strategist.
FUTURE_COLUMNS = {"race_laps_completed", "final_position", "stint_lap_end"}


class RaceReplay:
    def __init__(self, laps: pd.DataFrame, session_key: int):
        df = laps[laps["session_key"] == session_key].copy()
        if df.empty:
            raise ValueError(f"No laps for session {session_key}")
        self.laps = df.drop(columns=[c for c in FUTURE_COLUMNS if c in df])
        # Leader's lap-end time for each lap number.
        self._leader_end = (self.laps.dropna(subset=["lap_end_time"])
                            .groupby("lap_number")["lap_end_time"].min())
        self.n_laps = int(self.laps["lap_number"].max())

    def cutoff(self, lap: int):
        return self._leader_end.get(lap, pd.NaT)

    def at_lap(self, lap: int) -> pd.DataFrame:
        """Everything known when the leader crosses the line to finish `lap`."""
        t = self.cutoff(lap)
        if pd.isna(t):
            return self.laps[self.laps["lap_number"] <= lap].copy()
        known = self.laps["lap_end_time"].notna() & (self.laps["lap_end_time"] <= t)
        return self.laps[known].copy()

    def state(self, lap: int) -> pd.DataFrame:
        """One row per driver: their latest completed lap at the cutoff."""
        seen = self.at_lap(lap)
        return (seen.sort_values("lap_number").groupby("driver_number").tail(1)
                .sort_values("position").reset_index(drop=True))

    def __iter__(self):
        for lap in range(1, self.n_laps + 1):
            yield lap, self.state(lap)
