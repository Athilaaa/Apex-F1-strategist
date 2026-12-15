# APEX: AI race strategist (data pipeline)

Stage 1 of APEX: a clean, leak-free lap table for every F1 Race and Sprint from 2023 onward,
plus a replay mode that streams a past race lap by lap as if it were live.

## Quick start

```bash
pip install -r requirements.txt
python scripts/build_dataset.py --session 11326   # one race (2026 British GP), ~15 s
python scripts/build_dataset.py                   # all of 2023-2026, ~30 min the first time
python -m pytest -q
```

Raw API responses are cached in `data/raw/`, so re-runs only fetch new races.

## Outputs (`data/processed/`)

| File | What |
|---|---|
| `laps.parquet` | One row per driver per lap |
| `sessions.parquet` | One row per Race / Sprint |
| `pit_stops.parquet` | Every pit stop (pit-lane time and stationary time) |
| `data_report.csv` | Quality checks per session, including OpenF1 vs Jolpica pit-stop counts |

### `laps.parquet` columns

| Group | Columns | Source |
|---|---|---|
| Timing | `lap_duration`, `duration_sector_1..3`, `i1_speed`, `i2_speed`, `st_speed`, `date_start`, `lap_end_time` | OpenF1 `/laps` |
| Tyres | `compound`, `stint_number`, `tyre_age` | OpenF1 `/stints` |
| Pits | `pit_in` (lap the car entered the pits), `is_pit_out_lap`, `pit_lane_s`, `pit_stop_s` | OpenF1 `/pit` |
| Track status | `track_status` (GREEN / VSC / SC / RED), `sc_any` | OpenF1 `/race_control`, matched by time |
| Race order | `position`, `gap_to_leader_s`, `interval_s` (gap to car ahead), `laps_down` | OpenF1 `/position`, `/intervals` at lap end |
| Weather | `air_temp`, `track_temp`, `humidity`, `rainfall`, `wind_speed` | OpenF1 `/weather` at lap start |
| Context | `driver`, `team`, `year`, `session_name`, `circuit`, `country`, `race_laps` | OpenF1 `/drivers`, `/sessions` |

## Replay mode

```python
import pandas as pd
from apex.replay import RaceReplay

laps = pd.read_parquet("data/processed/laps.parquet")
race = RaceReplay(laps, session_key=11326)
for lap, state in race:          # state = one row per driver, latest completed lap
    ...                          # the strategist decides here
```

At lap N the replay shows only laps that had finished when the leader completed lap N.
A slower car's lap stays hidden until that car crosses the line. Tests check this.

## Design decisions

- **OpenF1 instead of FastF1.** F1's live-timing feed, which FastF1 reads, now requires an
  F1 account login. OpenF1 has the same timing, tyre, pit, race-control and weather data
  for 2023 onward, free and without a login. FastF1 can still be used for car telemetry by
  setting `F1_USERNAME` and `F1_PASSWORD` on your own machine.
- **No future leaks.** Stint end laps are never copied onto lap rows, because they reveal
  when a driver will pit. Known small leak: `race_laps` is the laps completed, which equals the
  scheduled distance except in races shortened by a red flag.
- **Track status by time, not lap number.** Race-control messages are timed, so a lapped car
  gets the SC flag on the lap it was actually driving when the SC came out. A lap that overlaps
  a period at all is labelled with it.
- **Metadata fixes** live in `apex/build.py: SESSION_FIXES` (e.g. Kuala Lumpur 2026 listed as Bahrain).

## Dataset status (built 2026-12-15)

- **117 sessions** (93 Grands Prix + 24 sprints), **113,516 lap rows**, 2023 Bahrain to 2026 Abu Dhabi.
- Missing: lap time 0.37%, compound 0.26%, position 0.39% (mostly lap 1 and retirements).
- Pit stops: OpenF1 matches Jolpica exactly in 84 of 92 Grands Prix that Jolpica covers.
  - OpenF1 has no `/pit` data for six early-2023 races. There, `pit_in` is inferred from tyre
    stints (`pit_source = "stints"`): exact for Bahrain, Saudi Arabia, Azerbaijan and Miami;
    short for Australia (57 vs 65) and Monaco (34 vs 37), because tyre changes under red flags
    don't start a new stint. No pit-lane or stationary times for these races.
  - 2026 Australia (26 vs 32) and 2026 Mexico (67 vs 58) disagree between sources; check before
    using them for pit-loss models.
- Red flags detected in 8 sessions (e.g. 2023 Australia, 2024 Monaco).

## Stage 2: simulator and web app

```bash
python scripts/export_web.py          # fits the models, writes web/data.js (2026 season)
# then open web/index.html in a browser
```

**Models** (`apex/model.py`), fitted per race from **earlier sessions only** (past years at the
same track plus that weekend's sprint; recent races when the track is new):

| Parameter | How |
|---|---|
| Tyre wear per compound | Slope of fuel-corrected lap time vs tyre age, per stint (6+ clean green laps) |
| Compound pace gap | Stint intercepts, shrunk toward defaults and kept in order soft < medium < hard |
| Typical stint length | 80th percentile of stints that ended in a stop |
| Pit loss | In-lap + out-lap minus two normal laps (agrees with measured pit-lane times) |
| SC / VSC chance per lap | Deployments / racing laps |
| Overtaking difficulty | On-track passes per lap, turned into the pace gain needed to pass |
| Fuel effect | Fixed 0.055 s/lap (cannot be separated from tyre wear inside one stint) |

**Simulator** (`web/sim.js`, runs in the browser and in Node): from the replay state at lap N it
runs 1,000 race finishes for each option (stay out, box for soft / medium / hard). Each car's pace
comes from its own clean laps so far. Rivals pit with a simple policy (stint length, the two-compound
rule, cheap stops under SC/VSC). Cars within 1 s need a pace edge to pass. All options share the same
random Safety Cars and lap noise, so the comparison reflects the decision, not luck.

**Backtest** (`node scripts/backtest.js`, writes `web/backtest.js`), 19 dry 2026 Grands Prix:

| Check | Result |
|---|---|
| Real green-flag pit stops where APEX also said box | 63% of 362 |
| Laps the team stayed out where APEX agreed | 73% of 353 |
| Shared box calls with the same tyre | 31% |
| Finish error at 20 / 40 / 60 / 80% distance (places) | 2.07 / 1.86 / 1.66 / 1.19 |
| Same, "everyone holds position" | 2.26 / 2.18 / 1.51 / 1.01 |

APEX beats the simple guess in the first half of a race and loses to it late on. Tyre choice is the weakest part.

**Web app** (`web/index.html`): a project page with sections for the project, how it works, the pit-wall console, backtest results and data & tech. The console has a race picker, lap-by-lap replay (future laps are hidden), timing
tower, the APEX call with finish-position odds per option, a spoken pit-wall radio message, a lap-time
chart, and a "reveal" that shows what the real team did and whether APEX agreed.

## Next stage

- Grade every real pit call of 2026 against APEX (agreement rate, positions gained or lost).
- LLM race engineer on top of the simulator: answers free-form questions ("what if Russell pits?").
- Fresh-tyre restart advantage after Safety Cars; tyre cliffs per circuit.
