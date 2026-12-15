/* The Audit + Does it work?: drawn from reports/eval.json (web/eval.js, made by `python -m apex evaluate`). */
{
  const E = window.APEX_EVAL, $ = (id) => document.getElementById(id);
  const CN = ["SOFT", "MEDIUM", "HARD", "INTER", "WET"];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (x) => Math.round(x * 100) + "%";
  const call = (kind, comp) => (kind === "STAY" ? "Stay out" : `Box → ${(CN[comp] || "?").toLowerCase()}`);

  if (E) {
    const A = E.audit, M = E.metrics_2026;

    // ---------- the audit
    $("a-n").textContent = A.n.toLocaleString();
    $("astats").innerHTML = [
      [A.n.toLocaleString(), `calls audited (${A.n_stops} stops, ${A.n_stays} stay-outs)`],
      [pct(A.verdicts.optimal || 0), "were the best call APEX could find"],
      [A.mean_regret.toFixed(2), "places lost per call, on average"],
      [`±${A.luck_sd.toFixed(1)}`, "places: the typical swing from luck, far bigger than strategy"],
    ].map(([b, s]) => `<div class="tilt"><b>${b}</b><span>${s}</span></div>`).join("");

    const mx = Math.max(...A.teams.map((t) => t.regret));
    $("teams").innerHTML = A.teams.map((t, i) => `<div class="tm"><span class="nm">${i + 1}. ${esc(t.team)}</span>
      <div class="bar" style="width:${Math.max(4, (t.regret / mx) * 100)}%;background:${esc(t.colour)};animation-delay:${i * 0.05}s"></div>
      <span class="v">${t.regret.toFixed(2)}<small>${pct(t.optimal)} optimal</small></span></div>`).join("");

    const W = $("worst");
    W.innerHTML = A.worst.slice(0, 5).map((w) => `<div class="wc"><span class="c" style="background:${esc(w.colour)}"></span>
      <span><b>${esc(w.driver)}</b><br><span style="color:#666">${esc(w.race)} · lap ${w.lap}</span></span>
      <span class="who">Team: <b>${call(w.call, w.call_comp)}</b> from P${w.pos} on ${w.age}-lap ${String(w.tyre).toLowerCase()}s<br>APEX: <b>${call(w.apex, w.apex_comp)}</b>${w.actual ? ` · finished P${w.actual}` : ""}</span>
      <span class="lost">−${w.regret.toFixed(1)}<small>PLACES (EXPECTED)</small></span></div>`).join("");

    // scatter: regret (x) vs luck (y)
    const sv = $("scatter");
    const drawScatter = () => {
      const w = Math.max(300, sv.clientWidth), h = 330, p = { l: 44, r: 12, t: 14, b: 38 };
      const xs = A.scatter.map((d) => d[0]), ys = A.scatter.map((d) => d[1]);
      const x1 = Math.max(1.5, Math.min(5, Math.max(...xs))), y0 = Math.max(-10, Math.min(...ys)), y1 = Math.min(10, Math.max(...ys));
      const X = (v) => p.l + (Math.min(v, x1) / x1) * (w - p.l - p.r), Y = (v) => p.t + ((y1 - Math.max(y0, Math.min(y1, v))) / (y1 - y0)) * (h - p.t - p.b);
      let g = `<rect x="${p.l}" y="${Y(y1)}" width="${X(0.1) - p.l}" height="${Y(0) - Y(y1)}" fill="#ff3b4712"/><rect x="${p.l}" y="${Y(0)}" width="${X(0.1) - p.l}" height="${Y(y0) - Y(0)}" fill="#2fd27a14"/>`;
      g += `<line x1="${p.l}" x2="${w - p.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="#141414"/><line x1="${X(0.1)}" x2="${X(0.1)}" y1="${p.t}" y2="${h - p.b}" stroke="#9b2b2e" stroke-dasharray="4 4"/>`;
      for (let v = Math.ceil(y0 / 2) * 2; v <= y1; v += 2) g += `<text x="${p.l - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" font-family="JetBrains Mono" fill="#888">${v > 0 ? "+" : ""}${v}</text>`;
      for (let v = 0; v <= x1; v += 1) g += `<text x="${X(v)}" y="${h - p.b + 16}" text-anchor="middle" font-size="11" font-family="JetBrains Mono" fill="#888">${v}</text>`;
      g += `<text x="${(p.l + w) / 2}" y="${h - 4}" text-anchor="middle" font-size="12" fill="#555">regret: places lost by the call →</text>`;
      g += `<text transform="translate(12 ${(p.t + h - p.b) / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="#555">luck: worse than expected ↑</text>`;
      g += `<text x="${p.l + 6}" y="${p.t + 14}" font-size="11" font-weight="700" fill="#9b2b2e">GOOD CALL, BAD LUCK</text><text x="${p.l + 6}" y="${h - p.b - 8}" font-size="11" font-weight="700" fill="#1f8f52">GOOD CALL, GOOD LUCK</text>`;
      g += A.scatter.map((d) => `<circle cx="${X(d[0]).toFixed(1)}" cy="${Y(d[1]).toFixed(1)}" r="4" fill="${esc(d[3])}" opacity=".8" stroke="#000" stroke-width=".5"><title>${esc(d[4])} · ${esc(d[2])}: regret ${d[0]}, luck ${d[1] > 0 ? "+" : ""}${d[1]}</title></circle>`).join("");
      sv.setAttribute("viewBox", `0 0 ${w} ${h}`); sv.innerHTML = g;
    };
    const roS = new ResizeObserver(drawScatter); roS.observe(sv);

    // ---------- does it work?
    $("headline").textContent = `Across ${E.races_2026} dry Grands Prix, APEX predicts finishes better than the obvious guess (narrowly late in a race), gives podium odds ${Math.round(M.skill_podium * 100)}% more accurate than a strong baseline, reproduces real results when given the real stops, and still works after the 2026 rule change.`;
    $("e-repro").innerHTML = `<div class="bignum">ρ = ${M.spearman_script.toFixed(2)}</div><div class="enote">Rank correlation between simulated and real finishing order (1.0 = identical). Average error <b>${M.mae_script.toFixed(2)} places</b>.</div>`;

    const bars = (rows, mxv) => rows.map(([l, v, cls]) => `<div class="hb"><span>${l}</span><div class="b ${cls || ""}" style="width:${(v / mxv) * 100}%"></div><span>${v.toFixed(2)}</span></div>`).join("");
    const bc = M.by_checkpoint, mxe = Math.max(...Object.values(bc).flatMap((v) => [v.mae, v.mae_hold]));
    $("e-mae").innerHTML = Object.entries(bc).map(([k, v]) => bars([[`${k}% · APEX`, v.mae], [`${k}% · hold`, v.mae_hold, "g"]], mxe)).join('<div style="height:6px"></div>')
      + `<div class="enote">Places off the real result. <b>APEX ${M.mae.toFixed(2)}</b> vs ${M.mae_hold.toFixed(2)} overall.</div>`;

    const rel = $("e-rel");
    const drawRel = () => {
      const w = Math.max(260, rel.clientWidth), h = 260, p = 36, s = Math.min(w - 2 * p, h - 2 * p);
      const X = (v) => p + v * s, Y = (v) => h - p - v * s;
      let g = `<rect x="${p}" y="${Y(1)}" width="${s}" height="${s}" fill="none" stroke="#ddd"/><line x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}" stroke="#b9b2a7" stroke-dasharray="4 4"/>`;
      [["podium", "#9b2b2e"], ["points", "#141414"]].forEach(([ev, col]) => {
        const pts = E.reliability[ev];
        g += `<polyline points="${pts.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ")}" fill="none" stroke="${col}" stroke-width="2.5"/>`;
        g += pts.map((q) => `<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="${3 + Math.min(5, Math.sqrt(q[2]) / 3)}" fill="${col}"><title>${ev}: predicted ${pct(q[0])}, happened ${pct(q[1])} (${q[2]} cases)</title></circle>`).join("");
      });
      g += `<text x="${X(0.5)}" y="${h - 6}" text-anchor="middle" font-size="11" fill="#666">predicted probability</text><text transform="translate(12 ${Y(0.5)}) rotate(-90)" text-anchor="middle" font-size="11" fill="#666">how often it happened</text>`;
      g += `<text x="${X(0.04)}" y="${Y(0.92)}" font-size="11" font-weight="700" fill="#9b2b2e">● podium</text><text x="${X(0.04)}" y="${Y(0.84)}" font-size="11" font-weight="700" fill="#141414">● points</text>`;
      rel.setAttribute("viewBox", `0 0 ${w} ${h}`); rel.innerHTML = g;
    };
    const roR = new ResizeObserver(drawRel); roR.observe(rel);
    $("e-brier").innerHTML = `Brier score (lower is better): podium <b>${M.brier_podium.toFixed(3)}</b> vs ${M.brier_base_podium.toFixed(3)} for a position-only baseline; points <b>${M.brier_points.toFixed(3)}</b> vs ${M.brier_base_points.toFixed(3)}.`;

    const ab = E.ablations, names = { "full model": "Full model", sc: "No Safety Cars", traffic: "No traffic", tyres: "No tyre wear", pace: "Equal pace", rivals: "No rival stops" };
    const mxa = Math.max(...Object.values(ab).map((v) => v.mae));
    $("e-abl").innerHTML = bars(Object.entries(ab).map(([k, v]) => [names[k] || k, v.mae, k === "full model" ? "" : "g"]), mxa)
      + `<div class="enote">Finish error in places. Rivals' pit stops matter most: without them the error jumps to <b>${ab.rivals.mae.toFixed(2)}</b>.</div>`;

    const S = [["2025 · old rules", E.metrics_2025.mae, "g"], ["2026 · rolling", M.mae, ""], ["2026 · frozen 23–25", E.metrics_2026_frozen.mae, "k"]];
    $("e-shift").innerHTML = bars(S, Math.max(...S.map((x) => x[1])) * 1.05)
      + `<div class="enote">Finish error in places. Frozen on old-rules data, APEX scores <b>${E.metrics_2026_frozen.mae.toFixed(2)}</b> on 2026, against ${E.metrics_2025.mae.toFixed(2)} in 2025. It holds up because each driver's pace is measured live, inside the race.</div>`;
    const dg = $("e-deg");
    const drawDeg = () => {
      const w = Math.max(260, dg.clientWidth), h = 220, p = { l: 40, r: 64, t: 16, b: 28 };
      const yrs = Object.keys(E.deg_by_year), all = yrs.flatMap((y) => Object.values(E.deg_by_year[y])), y1 = Math.max(...all) * 1.15;
      const X = (i) => p.l + (i / (yrs.length - 1)) * (w - p.l - p.r), Y = (v) => h - p.b - (v / y1) * (h - p.t - p.b);
      let g = `<text x="${p.l}" y="11" font-size="11" font-weight="700" fill="#141414">TYRE WEAR (s lost per lap of tyre age)</text>`;
      yrs.forEach((y, i) => { g += `<text x="${X(i)}" y="${h - 8}" text-anchor="middle" font-size="11" font-family="JetBrains Mono" fill="#888">${y}</text>`; });
      const lab = [["SOFT", "#e8002d"], ["MEDIUM", "#d9a400"], ["HARD", "#141414"]].map(([c, col]) => ({ c, col, y: Y(E.deg_by_year[yrs[yrs.length - 1]][c]) + 4 }));
      lab.sort((a, b) => a.y - b.y).forEach((l, i, arr) => { if (i && l.y - arr[i - 1].y < 13) l.y = arr[i - 1].y + 13; });
      const labY = Object.fromEntries(lab.map((l) => [l.c, l.y]));
      [["SOFT", "#e8002d"], ["MEDIUM", "#d9a400"], ["HARD", "#141414"]].forEach(([c, col]) => {
        const v = yrs.map((y) => E.deg_by_year[y][c]);
        g += `<polyline points="${v.map((q, i) => `${X(i)},${Y(q)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="2.5"/>` + v.map((q, i) => `<circle cx="${X(i)}" cy="${Y(q)}" r="3.5" fill="${col}"><title>${c} ${yrs[i]}: ${q.toFixed(3)} s/lap</title></circle>`).join("");
        g += `<text x="${X(yrs.length - 1) + 8}" y="${labY[c]}" font-size="11" font-weight="700" fill="${col}">${c.toLowerCase()}</text>`;
      });
      dg.setAttribute("viewBox", `0 0 ${w} ${h}`); dg.innerHTML = g;
    };
    const roD = new ResizeObserver(drawDeg); roD.observe(dg);
  }
}
