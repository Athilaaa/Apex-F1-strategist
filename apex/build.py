"""Turn raw OpenF1 tables into one tidy, model-ready table: one row per driver per lap.

Columns added on top of OpenF1 /laps:
  compound, stint_number, tyre_age            from /stints
  pit_in, pit_lane_s, pit_stop_s              from /pit (the lap the driver entered the pits)
  track_status (GREEN/VSC/SC/RED), sc_any     from /race_control, by time overlap
  position, gap_to_leader_s, interval_s,
  laps_down                                   from /position and /intervals at lap end
  air_temp, track_temp, humidity, rainfall    from /weather at lap start
  driver acronym, team                        from /drivers

Leak note: stint lap_end is never copied onto a lap row, because it would tell a
model when a driver is going to pit.
"""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

# Known OpenF1 metadata errors, fixed on load (see DATA_CHECK.md).
SESSION_FIXES = {
    11731: {"country_name": "Malaysia"},  # Kuala Lumpur listed as Bahrain
}

ENDPOINTS = ["laps", "stints", "pit", "race_control", "weather",
             "position", "intervals", "drivers"]


def _ts(s: pd.Series) -> pd.Series:
    return pd.to_datetime(s, utc=True, format="ISO8601").astype("datetime64[ns, UTC]")


def _gap(v):
    """OpenF1 gaps are floats, or strings like '+1 LAP' for lapped cars."""
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return np.nan, 0
    if isinstance(v, (int, float)):
        return float(v), 0
    m = re.search(r"(\d+)\s*LAP", str(v).upper())
    if m:
        return np.nan, int(m.group(1))
    try:
        return float(str(v).lstrip("+")), 0
    except ValueError:
        return np.nan, 0


# ------------------------------------------------------------------ track status
def track_status_periods(rc: pd.DataFrame, laps: pd.DataFrame) -> pd.DataFrame:
    """Return [start, end, status] intervals for SC, VSC and RED periods."""
    if rc.empty:
        return pd.DataFrame(columns=["start", "end", "status"])
    rc = rc.assign(date=_ts(rc["date"])).sort_values("date")
    msg = rc["message"].fillna("").str.upper()

    # Leader's lap-end time for lap N = earliest start of lap N+1 by anyone.
    lap_end = laps.groupby("lap_number")["date_start"].min().shift(-1)
    session_end = (laps["date_start"] + pd.to_timedelta(laps["lap_duration"].fillna(0), "s")).max()

    race_start = laps["date_start"].min()
    periods, open_ = [], {}
    for (_, row), m in zip(rc.iterrows(), msg):
        t = row["date"]
        vsc = "VSC" in m or "VIRTUAL" in m
        if t < race_start:
            continue  # formation lap / pre-race messages
        if "DEPLOYED" in m and (vsc or "SAFETY CAR" in m):   # not "MEDICAL CAR / RECOVERY VEHICLE DEPLOYED"
            kind = "VSC" if vsc else "SC"
            open_.setdefault(kind, t)
        elif vsc and "ENDING" in m and "VSC" in open_:
            periods.append((open_.pop("VSC"), t, "VSC"))
        elif not vsc and ("IN THIS LAP" in m or "ENDING" in m) and "SC" in open_:
            ln = row.get("lap_number")
            end = lap_end.get(ln, pd.NaT) if pd.notna(ln) else pd.NaT
            if pd.isna(end) or end < t:
                end = t
            periods.append((open_.pop("SC"), end, "SC"))
        elif row.get("flag") == "RED":
            open_.setdefault("RED", t)
        elif row.get("flag") == "GREEN" and "RED" in open_:
            periods.append((open_.pop("RED"), t, "RED"))
    for kind, t in open_.items():  # never closed -> runs to the end of the session (trimmed below)
        periods.append((t, session_end, kind))
    return _check_with_timing(pd.DataFrame(periods, columns=["start", "end", "status"]), laps)


def _check_with_timing(periods: pd.DataFrame, laps: pd.DataFrame) -> pd.DataFrame:
    """Race-control feeds sometimes miss the 'in this lap' / restart message (often around a red
    flag). Back the messages up with the leader's lap times:
      - a Safety Car ends once the leader laps at racing pace for two laps in a row;
      - a leader lap over 2.5x normal means the race was stopped -> RED for that lap."""
    starts = laps.groupby("lap_number")["date_start"].min().dropna().sort_index()
    lead = pd.DataFrame({"start": starts, "end": starts.shift(-1)}).dropna()
    lead["dur"] = (lead.end - lead.start).dt.total_seconds()
    if len(lead) < 5:
        return periods
    med = lead.dur[lead.index > 1].median()
    fast = lead.dur < 1.12 * med
    out = []
    for p in periods.itertuples():
        end = p.end
        if p.status == "SC":
            after = lead[lead.start > p.start + pd.Timedelta(seconds=60)]
            for i in range(len(after) - 1):
                if fast.loc[after.index[i]] and fast.loc[after.index[i + 1]]:
                    end = min(end, after.start.iloc[i])
                    break
        out.append((p.start, end, p.status))
    for lap, r in lead[lead.dur > 2.5 * med].iterrows():
        if lap > 1:
            out.append((r.start, r.end, "RED"))
    return pd.DataFrame(out, columns=["start", "end", "status"])


def label_laps(laps: pd.DataFrame, periods: pd.DataFrame) -> pd.Series:
    rank = {"GREEN": 0, "VSC": 1, "SC": 2, "RED": 3}
    status = pd.Series("GREEN", index=laps.index)
    if periods.empty:
        return status
    start = laps["date_start"]
    end = start + pd.to_timedelta(laps["lap_duration"].fillna(120), "s")
    for p in periods.itertuples():
        hit = (start < p.end) & (end > p.start)
        upgrade = hit & (status.map(rank) < rank[p.status])
        status[upgrade] = p.status
    return status


# ------------------------------------------------------------------ main builder
def build_session(tables: dict[str, list], session: dict) -> pd.DataFrame:
    laps = pd.DataFrame(tables["laps"])
    if laps.empty:
        return laps
    laps = laps.drop(columns=[c for c in laps.columns if c.startswith("segments_")])
    laps["date_start"] = _ts(laps["date_start"])
    # Lap 1 has no date_start in some sessions; keep the row, just no time joins.
    laps = laps.sort_values(["driver_number", "lap_number"]).reset_index(drop=True)

    # tyres
    stints = pd.DataFrame(tables["stints"])
    laps["compound"], laps["stint_number"], laps["tyre_age"] = None, np.nan, np.nan
    for s in stints.itertuples():
        lap_end = s.lap_end if pd.notna(s.lap_end) else 10_000
        m = (laps.driver_number == s.driver_number) & laps.lap_number.between(s.lap_start, lap_end)
        laps.loc[m, "compound"] = s.compound
        laps.loc[m, "stint_number"] = s.stint_number
        age0 = s.tyre_age_at_start if pd.notna(s.tyre_age_at_start) else 0
        laps.loc[m, "tyre_age"] = age0 + laps.loc[m, "lap_number"] - s.lap_start

    # pit stops
    pit = pd.DataFrame(tables["pit"])
    laps["pit_in"] = False
    laps["pit_lane_s"] = np.nan
    laps["pit_stop_s"] = np.nan
    if not pit.empty:
        lane_col = "lane_duration" if "lane_duration" in pit else "pit_duration"
        for p in pit.itertuples():
            m = (laps.driver_number == p.driver_number) & (laps.lap_number == p.lap_number)
            laps.loc[m, "pit_in"] = True
            laps.loc[m, "pit_lane_s"] = getattr(p, lane_col, np.nan)
            laps.loc[m, "pit_stop_s"] = getattr(p, "stop_duration", np.nan)
    elif not stints.empty:
        # OpenF1 has no /pit data for a few early-2023 races: infer the in-lap
        # as the last lap of every stint that is followed by another stint.
        nxt = stints.groupby("driver_number")["stint_number"].transform("max")
        for s in stints[stints["stint_number"] < nxt].itertuples():
            m = (laps.driver_number == s.driver_number) & (laps.lap_number == s.lap_end)
            laps.loc[m, "pit_in"] = True
    laps["pit_source"] = "openf1" if not pit.empty else "stints"

    # track status
    rc = pd.DataFrame(tables["race_control"])
    periods = track_status_periods(rc, laps)
    laps["track_status"] = label_laps(laps, periods)
    laps["sc_any"] = laps["track_status"].isin(["SC", "VSC", "RED"])

    # position / gaps at lap end (as-of join, per driver)
    laps["lap_end_time"] = (laps["date_start"] + pd.to_timedelta(laps["lap_duration"], "s")
                            ).astype("datetime64[ns, UTC]")
    timed = laps[laps["lap_end_time"].notna()].copy()
    rest = laps[laps["lap_end_time"].isna()].copy()

    def asof(left, right, cols):
        right = right.dropna(subset=["date"]).sort_values("date")
        left = left.sort_values("lap_end_time")
        return pd.merge_asof(left, right[["date", "driver_number", *cols]],
                             left_on="lap_end_time", right_on="date",
                             by="driver_number", direction="backward").drop(columns="date")

    pos = pd.DataFrame(tables["position"])
    if not pos.empty:
        pos["date"] = _ts(pos["date"])
        timed = asof(timed, pos, ["position"])
    iv = pd.DataFrame(tables["intervals"])
    if not iv.empty:
        iv["date"] = _ts(iv["date"])
        g = iv["gap_to_leader"].map(_gap)
        iv["gap_to_leader_s"] = [x[0] for x in g]
        iv["laps_down"] = [x[1] for x in g]
        iv["interval_s"] = iv["interval"].map(lambda v: _gap(v)[0])
        timed = asof(timed, iv, ["gap_to_leader_s", "interval_s", "laps_down"])

    # weather at lap start
    w = pd.DataFrame(tables["weather"])
    if not w.empty:
        w["date"] = _ts(w["date"])
        w = w.sort_values("date").rename(columns={"air_temperature": "air_temp",
                                                  "track_temperature": "track_temp"})
        cols = [c for c in ["air_temp", "track_temp", "humidity", "rainfall", "wind_speed"] if c in w]
        timed = timed.sort_values("date_start")
        timed = pd.merge_asof(timed, w[["date", *cols]], left_on="date_start",
                              right_on="date", direction="nearest").drop(columns="date")

    laps = pd.concat([timed, rest], ignore_index=True)

    # drivers
    drv = pd.DataFrame(tables["drivers"])
    if not drv.empty:
        drv = drv.drop_duplicates("driver_number")[["driver_number", "name_acronym", "team_name"]]
        laps = laps.merge(drv.rename(columns={"name_acronym": "driver", "team_name": "team"}),
                          on="driver_number", how="left")

    # session metadata
    meta = {**session, **SESSION_FIXES.get(session["session_key"], {})}
    laps["year"] = meta["year"]
    laps["session_name"] = meta["session_name"]  # "Race" or "Sprint"
    laps["circuit"] = meta["circuit_short_name"]
    laps["country"] = meta["country_name"]
    laps["race_laps"] = laps["lap_number"].max()

    laps = laps.drop(columns=[c for c in ["meeting_key"] if c in laps])
    return laps.sort_values(["driver_number", "lap_number"]).reset_index(drop=True)
