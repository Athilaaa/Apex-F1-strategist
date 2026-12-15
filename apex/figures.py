"""Charts for the README and report, in the APEX look (crimson on paper)."""
from __future__ import annotations

from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

CRIMSON, INK, MUTE, PAPER, GREY = "#9b2b2e", "#141414", "#6b6560", "#f6f3ee", "#b9b2a7"
plt.rcParams.update({"figure.facecolor": PAPER, "axes.facecolor": PAPER, "savefig.facecolor": PAPER,
                     "axes.edgecolor": INK, "axes.labelcolor": INK, "xtick.color": INK, "ytick.color": INK,
                     "axes.spines.top": False, "axes.spines.right": False, "font.size": 11,
                     "axes.titleweight": "bold", "axes.titlesize": 13, "axes.titlelocation": "left"})


def _save(fig, path):
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def draw_all(rep: dict, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    a = rep["audit"]

    # 1. decision quality vs luck
    fig, ax = plt.subplots(figsize=(8, 5.2))
    for reg, luck, _, col, _ in a["scatter"]:
        ax.scatter(reg, luck, s=16, color=col, alpha=0.75, edgecolors="none")
    ax.axhline(0, color=INK, lw=0.8); ax.axvline(0.1, color=CRIMSON, lw=1, ls="--")
    ax.set_xlabel("Regret: places lost vs APEX's best call (decision quality)")
    ax.set_ylabel("Luck: real finish − expected finish")
    ax.set_title("Every 2026 strategy call: decision quality vs luck")
    ax.text(0.98, 0.04, "lucky ↓   unlucky ↑", transform=ax.transAxes, ha="right", color=MUTE)
    _save(fig, out / "audit_scatter.png")

    # 2. team ranking
    t = sorted(a["teams"], key=lambda x: x["regret"], reverse=True)
    fig, ax = plt.subplots(figsize=(8, 5))
    ax.barh([x["team"] for x in t], [x["regret"] for x in t], color=[x["colour"] for x in t], edgecolor=INK, lw=0.6)
    for i, x in enumerate(t):
        ax.text(x["regret"] + 0.005, i, f'{x["regret"]:.2f}  ·  {x["optimal"]*100:.0f}% optimal', va="center", fontsize=9)
    ax.set_xlabel("Average places lost per strategy call (lower is better)")
    ax.set_title("2026 strategy ranking by team")
    _save(fig, out / "team_ranking.png")

    # 3. reliability
    fig, axs = plt.subplots(1, 2, figsize=(9, 4.4))
    for ax, ev in zip(axs, ("podium", "points")):
        pts = rep["reliability"][ev]
        ax.plot([0, 1], [0, 1], color=GREY, ls="--", lw=1)
        ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", color=CRIMSON, lw=2)
        for p in pts:
            ax.annotate(str(p[2]), (p[0], p[1]), textcoords="offset points", xytext=(4, -10), fontsize=7, color=MUTE)
        m = rep["metrics_2026"]
        ax.set_title(f"P({ev})  ·  Brier {m['brier_'+ev]:.3f} vs {m['brier_base_'+ev]:.3f} baseline")
        ax.set_xlabel("Predicted probability"); ax.set_ylabel("Observed frequency")
        ax.set_xlim(0, 1); ax.set_ylim(0, 1)
    _save(fig, out / "reliability.png")

    # 4. ablations
    ab = rep["ablations"]
    names = list(ab)
    fig, axs = plt.subplots(1, 2, figsize=(10, 4.2))
    axs[0].bar(names, [ab[k]["mae"] for k in names], color=[CRIMSON if k == "full model" else GREY for k in names], edgecolor=INK, lw=0.6)
    axs[0].set_title("Finish error (places), lower is better")
    axs[1].bar(names, [ab[k]["skill_podium"] for k in names], color=[CRIMSON if k == "full model" else GREY for k in names], edgecolor=INK, lw=0.6)
    axs[1].set_title("Podium skill vs baseline, higher is better")
    for ax in axs:
        ax.tick_params(axis="x", rotation=30)
    _save(fig, out / "ablations.png")

    # 5. rule change
    sets = [("2025\nold rules", rep["metrics_2025"]), ("2026\nrolling model", rep["metrics_2026"]),
            ("2026\nfrozen on 2023-25", rep["metrics_2026_frozen"])]
    fig, axs = plt.subplots(1, 2, figsize=(10, 4.2))
    axs[0].bar([s for s, _ in sets], [m["mae"] for _, m in sets], color=[GREY, CRIMSON, INK])
    axs[0].bar([s for s, _ in sets], [m["mae_hold"] for _, m in sets], fill=False, edgecolor=MUTE, ls="--", lw=1.2, label="hold-position baseline")
    axs[0].set_title("Finish error (places)"); axs[0].legend(frameon=False, fontsize=9)
    deg = rep["deg_by_year"]
    yrs = list(deg)
    for c, col in zip(("SOFT", "MEDIUM", "HARD"), ("#e8002d", "#e0b000", INK)):
        axs[1].plot(yrs, [deg[y][c] for y in yrs], "o-", color=col, lw=2, label=c.lower())
    axs[1].set_title("Median tyre wear (s lost per lap of age)"); axs[1].legend(frameon=False)
    _save(fig, out / "rule_change.png")
