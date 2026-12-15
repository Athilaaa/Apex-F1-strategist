# APEX data check (2026-12-14)

Test race: 2026 British GP (OpenF1 session_key 11326, Jolpica 2026 round 9)

| Need | Source | Result |
|---|---|---|
| Lap times + sectors | OpenF1 /laps | 52 laps for car #1, no missing lap times, pit-out flag, speed trap |
| Tyre stints | OpenF1 /stints | 73 stints, 22 drivers, compound + tyre age, no nulls |
| Pit stops | OpenF1 /pit | 51 stops: pit-lane time + stationary time (stop_duration null in 5) |
| Pit cross-check | Jolpica /pitstops | 51 stops, same laps and times (small rounding differences) |
| Safety car / VSC | OpenF1 /race_control | VSC laps 22 and 39, Safety Car laps 48-51 |
| Weather | OpenF1 /weather | 1 per minute, track 37.5-43.8 C, dry |
| Team radio | OpenF1 /team_radio | 20 clips (9 drivers), mp3 links |
| Bulk 2026 laps | TracingInsights 2026 repo | compound, stint, tyre life, position, track status per lap |

2026 season in OpenF1: 23 Grands Prix + sprints. Bahrain and Saudi Arabia cancelled.
Data-cleaning flag: session 11731 (Kuala Lumpur) is listed with country Bahrain.

Not checked: FastF1 itself (shell network access is off on this account).
Turn it on in claude.ai Settings > Capabilities to run the pipeline locally.
