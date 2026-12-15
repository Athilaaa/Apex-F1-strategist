# APEX: AI F1 Race Strategist

**Box, or stay out?** APEX replays real Formula 1 races lap by lap and makes the pit-stop call a race
engineer has to make in seconds. It simulates the rest of the race thousands of times for every option,
picks the best one, and is then graded against the call the real team made.

**Live site:** the replay console, live track map, decision audit and evaluation run in the browser
(GitHub Pages, from `web/`).

![Strategy ranking](reports/figures/team_ranking.png)

## Headline results (2026 season, 19 dry Grands Prix)

| Question | Answer |
|---|---|
| Can it reproduce a real race, given the real stops and Safety Cars? | Rank correlation **ρ = 0.89** with the real finishing order |
| Does it beat "nobody changes position"? | **1.58 vs 1.74** places of error; better at 25%, 50% and 75% race distance |
| Are its odds honest? | Podium Brier score **12% better** than a position-only baseline |
| Did the 2026 rule change break it? | No. Frozen on 2023–25 data it scores **1.58** on 2026 (1.78 in 2025) |
| How good were the teams' calls? | 774 calls audited; **60%** matched APEX's best option; average **0.26** places lost per call |
| Strategy or luck? | Luck swung finishes by **±2.3 places** (SD), about 9× the cost of strategy calls |

The full report is `reports/eval.json` and every graded call is in `reports/decision_audit.csv`.

## Architecture

```
OpenF1 API ──► scripts/build_dataset.py ──► data/processed/laps.parquet   (113,516 laps, 2023–2026)
                  apex/build.py                one row per driver per lap: tyres, pits, SC/VSC/red,
                  (cleaning, track status,     gaps, positions, weather. No future leaks.
                   cross-check vs Jolpica)
                                   │
                    apex/model.py  ▼  per-race parameters fitted ONLY from earlier sessions
                                   │  (tyre wear, compound gaps, stint length, pit loss, SC odds, overtaking)
                                   │
         ┌─────────────────────────┴──────────────────────────┐
         ▼                                                    ▼
  apex/sim.py  NumPy engine                             web/sim.js  browser engine
  all simulated races at once                           same model, runs on the visitor's device
  (sims × cars arrays), ablation switches,              ◄── tested to agree (tests/test_sim.py)
  scripted real-strategy mode
         │
         ▼
  apex/evaluate.py  decision audit · reproduction · calibration · ablations · rule change
         │
         ├──► reports/eval.json, decision_audit.csv, figures/*.png
         └──► web/eval.js  ──►  web/index.html  (pit wall, track map, audit, evidence)
```

## Quick start

```bash
pip install -r requirements.txt
python -m apex build                       # download + clean every race since 2023 (OpenF1), ~30 min first time
python scripts/fetch_tracks.py             # circuit outlines from real car-position data
python -m apex export                      # fit models, write web/data.js
python -m apex evaluate                    # audit + evaluation (~7 min) -> reports/, web/eval.js
python -m apex call 11326 47 NOR           # one pit-wall call from the terminal
python -m pytest -q                        # tests (also run on GitHub Actions)
```

Then open `web/index.html`, or push and let `.github/workflows/pages.yml` publish it.

```
$ python -m apex call 11326 47 NOR
2026 United Kingdom lap 47/52: NOR P4 on medium (13 laps)
  STAY OUT         avg P4.00  podium 0%  points 100%
  BOX -> SOFT      avg P5.29  podium 0%  points 100%
  ...
CALL: STAY OUT
```

## 1. Data pipeline

Every Race and Sprint since 2023 from OpenF1: laps, stints, pit stops, race control, positions, gaps and
weather, joined into one row per driver per lap. Raw responses are cached in `data/raw/` so re-runs only
fetch new races.

- **No future leaks.** Stint end laps are never copied onto lap rows, since they reveal when a car will pit.
- **Track status by time.** Race-control messages are matched to laps by timestamp, so a lapped car gets
  the Safety Car flag on the lap it was actually driving.
- **Safety Car detection is checked against lap times.** The race-control feed sometimes misses the "in
  this lap" or restart message, usually around a red flag. A Safety Car period now ends when the leader
  laps at racing pace for two laps, and a leader lap over 2.5× normal is marked as a stoppage. This fixed
  four 2026 races (Australia, Italy, Monaco, Mexico). In one of them, a "MEDICAL CAR DEPLOYED" message
  had been read as a Safety Car for the whole race.
- **Cross-checked.** Pit-stop counts match Jolpica in 84 of 92 Grands Prix. For six early-2023 races with
  no OpenF1 pit data, pit laps are inferred from tyre stints.

## 2. Race models (`apex/model.py`)

Fitted per race from **earlier sessions only**: past years at the same track plus that weekend's sprint,
or recent races when the track is new.

| Parameter | How |
|---|---|
| Tyre wear per compound | Slope of fuel-corrected lap time vs tyre age, per stint |
| Compound pace gap | Stint intercepts, shrunk toward defaults, kept in order soft < medium < hard |
| Typical stint length | 80th percentile of stints that ended in a stop |
| Pit loss | In-lap + out-lap minus two normal laps (matches measured pit-lane times) |
| SC / VSC chance per lap | Deployments / racing laps |
| Overtaking difficulty | On-track passes per lap → pace edge needed to pass |
| Pace uncertainty | 0.40 s/lap, **tuned on 2025 only** (lowest Brier), then frozen |

## 3. The engine (`apex/sim.py`, `web/sim.js`)

From the replay state at any lap, it races every car to the flag:
- each car's pace comes from its own clean laps so far in that race;
- tyre wear, compound gaps and a tyre "cliff" after long stints;
- rivals pit by a policy (stint length, the two-compound rule, cheap stops under SC/VSC);
- a car within a second needs a pace edge to pass;
- random Safety Cars and VSCs bunch the field.

Every option runs on the **same random Safety Cars and lap noise** (common random numbers), so a
difference between options reflects the decision itself. The NumPy engine runs all simulated races as
arrays and evaluates 4,000 races per option in 1–3 seconds. Ablation switches: `sc`, `traffic`, `tyres`,
`pace`, `rivals`. A scripted mode replays the teams' real stops.

## 4. Evaluation (`apex/evaluate.py`)

| Test | Result (2026) |
|---|---|
| **Reproduction**: real stops + real Safety Cars → finishing order | ρ = 0.89, 1.63 places error |
| **Finish prediction** at 25 / 50 / 75% distance | 1.91 / 1.72 / 1.12 vs 2.30 / 1.78 / 1.13 hold-position |
| **Calibration**: Brier, podium | 0.068 vs 0.077 baseline (skill +12%) |
| **Calibration**: Brier, points | 0.089 vs 0.091 baseline (skill +2%) |
| **Rule change**: model frozen on 2023–25 | 1.58 places on 2026 (same as rolling); 1.78 on 2025 |

![Reliability](reports/figures/reliability.png)

**Ablations** (finish error, places; full model 1.58):

| Switched off | Error | Reading |
|---|---|---|
| Rival pit stops | **2.24** | By far the most important part |
| Driver pace | 1.73 | Per-driver pace matters |
| Tyre wear | 1.68 | Matters for prediction, but the reproduction test is *better* without it (1.50): the wear model is the next thing to improve |
| Traffic | 1.59 | Small effect |
| Safety Cars | 1.58 | No effect on these averages; it matters for individual calls under SC |

![Ablations](reports/figures/ablations.png)

**Rule change.** Tyre wear went up in 2026 (soft 0.042 → 0.064 s/lap of age vs 2025), yet a model
frozen on old-rules data works just as well, because each driver's pace is measured live inside the race.

![Rule change](reports/figures/rule_change.png)

## 5. Decision audit

Every green-flag pit stop of the 2026 dry Grands Prix (376), plus one random lap per driver where the team
stayed out (398), replayed from the lap the call was made:

- **Regret** = E[finish | team's call] − E[finish | APEX's best call]: decision quality.
- **Luck** = real finish − E[finish | team's call]: what fortune added.

APEX agreed with 63% of real stops and 79% of stay-outs, and picked the same tyre in 32% of shared box
calls. The tyre choice is its weakest part.

![Decision vs luck](reports/figures/audit_scatter.png)

**Caveat:** teams are graded against APEX's own model, not the truth. They also know things public data
doesn't show (tyre temperatures, fuel, damage, punctures), which explains some "costly" calls, such as a
late Monaco stop on 6-lap-old tyres.

## Repository

```
apex/        build.py  openf1.py  model.py  races.py  sim.py  evaluate.py  figures.py  replay.py  __main__.py
scripts/     build_dataset.py  export_web.py  fetch_tracks.py  backtest.js
tests/       test_pipeline.py (pipeline rules, SC detection)  test_sim.py (engine, Python ⇄ JS agreement)
web/         index.html  app.js  sim.js  evidence.js  hero3d.js  data.js  eval.js
reports/     eval.json  decision_audit.csv  figures/
data/        processed/ (committed)  tracks.json  raw/ (cache, git-ignored)
```

## Next steps

- Better tyre model (the ablation shows it hurts reproduction): per-team wear, non-linear cliffs.
- Fresh-tyre advantage at Safety Car restarts.
- Hidden battery state for 2026 (energy deployment) estimated from speed traces.
- An LLM race engineer that answers free-form questions by calling the engine as a tool.

Data: [OpenF1](https://openf1.org) and [Jolpica](https://github.com/jolpica/jolpica-f1).
Not affiliated with Formula 1 or any team.
