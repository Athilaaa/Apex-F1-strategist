/* APEX site: pit-wall console (replay, timing, call, radio, reveal, chart) + results section. */
{
  const D = window.APEX_DATA, Sim = window.APEXSim;
  const CN = D.compounds, LETTER = ["S", "M", "H", "I", "W", "U"], STAT = ["GREEN", "VSC", "SAFETY CAR", "RED FLAG"];
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const st = { race: null, lap: 10, sel: null, snap: null, timer: null, simTimer: null, token: 0, best: null, lastCall: "" };
  const races = D.races;
  // ---- race flags
  const FLAG = { green: ["f-green", ""], yellow: ["f-yellow", ""], sc: ["f-sc", "SC"], vsc: ["f-vsc", "VSC"], red: ["f-red", ""], blue: ["f-blue", ""], chequer: ["f-chequer", ""] };
  const flag = (k, s = 1, still = false) => `<span class="flag${still ? " still" : ""}" style="--s:${s}"><span class="pole"></span><span class="cloth ${FLAG[k][0]}">${FLAG[k][1]}</span></span>`;
  const STATUS_FLAG = ["green", "vsc", "sc", "red"];
  const FLAG_NAME = ["GREEN FLAG", "VIRTUAL SAFETY CAR", "SAFETY CAR", "RED FLAG"];
  $("heroflag").innerHTML = flag("chequer", 0.8);
  $("footflag").innerHTML = flag("chequer", 0.8);
  $("flagkey").innerHTML = [["green", "Green", "racing"], ["sc", "Safety Car", "cheap stop"], ["vsc", "VSC", "slow, no passing"], ["red", "Red", "race stopped"], ["blue", "Blue", "let leader by"], ["chequer", "Chequered", "finish"]]
    .map(([k, t, s]) => `<div>${flag(k, 0.8)}<span><b>${t.toUpperCase()}</b>${s}</span></div>`).join("");
  $("nraces").textContent = races.length;

  races.forEach((r, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `${r.year} ${r.country} ${r.type === "Sprint" ? "Sprint" : "Grand Prix"} · ${r.circuit}`;
    $("race").appendChild(o);
  });
  const fmtT = (s) => { if (s == null || isNaN(s)) return "—"; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`; };
  const tyre = (c, cls = "") => `<span class="tyre ${LETTER[c] ?? "U"} ${cls}">${LETTER[c] ?? "?"}</span>`;
  const pct = (x) => Math.round(x * 100) + "%";

  function setRace(i, lap, sel) {
    st.race = races[i];
    $("race").value = i;
    const r = st.race, p = r.params;
    $("rinfo").textContent = `${r.laps} laps · ${r.date}${r.wet ? " · wet" : ""}`;
    const src = p.source === "circuit" ? `learned from ${p.history_sessions} earlier sessions here` : p.source === "recent-global" ? "new track: learned from recent races" : "default model";
    $("pinfo").textContent = src;
    $("tinfo").textContent = `pit loss ${p.pit_loss.toFixed(1)}s · SC ${(p.p_sc * 100).toFixed(1)}%/lap`;
    $("lap").max = r.laps - 1; $("lapt").textContent = r.laps;
    setupMap(); tau = 0;
    st.sel = sel ?? null;
    setLap(lap ?? Math.max(2, Math.round(r.laps * 0.35)));
  }

  function setLap(l) {
    const r = st.race;
    st.lap = Math.min(Math.max(2, l), r.laps - 1);
    $("lap").value = st.lap; $("lapn").textContent = st.lap;
    st.snap = Sim.snapshot(r, st.lap);
    if (!st.sel || !st.snap.cars.some((c) => c.n === st.sel)) st.sel = st.snap.cars[0]?.n;
    closeReveal(); renderStrip(); renderTower(); renderDriver(); renderChart(); scheduleSim();
    animateTo(st.snap.cutoff);
  }

  // ---------- live track map: cars placed by their real timing, never the future
  const SVGNS = "http://www.w3.org/2000/svg";
  let trk = null, anim = null, tau = 0;
  function setupMap() {
    const t = (D.tracks || {})[st.race.circuit];
    $("trkname").textContent = st.race.circuit.toUpperCase();
    $("trklen").textContent = t ? `${(t.length_m / 1000).toFixed(2)} KM` : "";
    const svg = $("map");
    if (!t) { svg.innerHTML = ""; trk = null; return; }
    const pts = []; for (let i = 0; i < t.pts.length; i += 2) pts.push([t.pts[i], t.pts[i + 1]]);
    const pad = 40;
    svg.setAttribute("viewBox", `${-pad} ${-pad} ${t.w + 2 * pad} ${t.h + 2 * pad}`);
    svg.dataset.full = `${-pad} ${-pad} ${t.w + 2 * pad} ${t.h + 2 * pad}`; vb = null;
    const d = "M" + pts.map((p) => p.join(" ")).join("L") + "Z";
    const [x0, y0] = pts[0], [x1, y1] = pts[3];
    const ang = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
    svg.innerHTML = `<defs><filter id="glow"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        <pattern id="chq" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#fff"/><rect width="4" height="4" fill="#111"/><rect x="4" y="4" width="4" height="4" fill="#111"/></pattern></defs>
      <path d="${d}" fill="none" stroke="#000" stroke-width="34" stroke-linejoin="round" opacity=".55" transform="translate(6 10)"/>
      <path d="${d}" fill="none" stroke="#26262c" stroke-width="28" stroke-linejoin="round"/>
      <path d="${d}" fill="none" stroke="#3b3b44" stroke-width="20" stroke-linejoin="round"/>
      <path id="trkglow" d="${d}" fill="none" stroke="#ff3b47" stroke-width="3" filter="url(#glow)"/>
      <path class="flow" d="${d}" fill="none" stroke="#fff" stroke-width="2" opacity=".55"/>
      <rect x="-5" y="-17" width="10" height="34" fill="url(#chq)" transform="translate(${x0} ${y0}) rotate(${ang})"/>
      <g id="cars"></g>`;
    trk = { pts, n: pts.length };
  }
  function trackPoint(f) {
    const x = ((f % 1) + 1) % 1 * trk.n, i = Math.floor(x), j = (i + 1) % trk.n, u = x - i;
    return [trk.pts[i][0] * (1 - u) + trk.pts[j][0] * u, trk.pts[i][1] * (1 - u) + trk.pts[j][1] * u];
  }
  let vb = null;   // current map camera (viewBox), eased toward its target
  function drawCars(time) {
    if (!trk) return;
    const cars = st.snap.cars, g = $("cars");
    const glow = ["#ff3b47", "#ff8a00", "#ffcc00", "#ff3b47"][st.snap.status];
    $("trkglow").setAttribute("stroke", glow);
    const placed = cars.map((c) => {
      const rows = st.race.drivers.find((x) => x.n === c.n).laps.filter((r) => r[1] != null && r[1] <= time + 1e-6);
      const last = rows[rows.length - 1];
      const lapT = (last && last[2]) || c.base || 90;
      const f = last ? Math.min(0.995, Math.max(0, (time - last[1]) / lapT)) : 0;
      return { c, f, p: trackPoint(f) };
    }).reverse();   // leader drawn last, on top
    // comet trails: the last ~2.5% of a lap behind each car
    const trails = placed.map(({ c, f }) => {
      const pts = []; for (let k = 8; k >= 0; k--) pts.push(trackPoint(f - k * 0.003));
      return `<polyline points="${pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ")}" fill="none" stroke="${esc(c.colour)}" stroke-width="${c.n === st.sel ? 9 : 6}" stroke-linecap="round" opacity="${c.n === st.sel ? 0.75 : 0.45}"/>`;
    }).join("");
    g.innerHTML = `<g filter="url(#glow)">${trails}</g>` + placed.map(({ c, p }) => {
      const sel = c.n === st.sel, r = sel ? 15 : 11, show = sel || c.rank <= 3;
      return `<g class="car${sel ? " sel" : ""}" data-n="${c.n}" transform="translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})">
        ${sel ? `<circle class="ring" r="${r}" fill="none" stroke="#fff" stroke-width="3"/>` : ""}
        <circle r="${r}" fill="${esc(c.colour)}" stroke="${sel ? "#fff" : "#000"}" stroke-width="${sel ? 4 : 3}"/>
        ${show ? `<text x="${r + 6}" y="7">${c.rank}·${esc(c.code)}</text>` : ""}<title>P${c.rank} ${esc(c.code)}</title></g>`;
    }).join("");
    // follow cam: zoom the map onto the selected car
    const svg = $("map"), full = svg.dataset.full.split(" ").map(Number);
    let target = full;
    const me = placed.find((x) => x.c.n === st.sel);
    if ($("mapwrap").classList.contains("follow") && me) {
      const w = full[2] / 3.2, hh = full[3] / 3.2;
      target = [me.p[0] - w / 2, me.p[1] - hh / 2, w, hh];
    }
    vb = vb ? vb.map((v, i) => v + (target[i] - v) * 0.18) : target;
    svg.setAttribute("viewBox", vb.map((v) => v.toFixed(1)).join(" "));
    if (Math.abs(vb[2] - target[2]) > 1 || Math.abs(vb[0] - target[0]) > 1) { cancelAnimationFrame(camRaf); camRaf = requestAnimationFrame(() => drawCars(time)); }

    const lead = cars[0], s = selCar();
    $("hudl").innerHTML = `LEADER <b>${esc(lead.code)}</b><br>LAP <b>${st.lap}/${st.race.laps}</b><br><span style="color:${glow}">■</span> ${["GREEN", "VSC", "SAFETY CAR", "RED FLAG"][st.snap.status]}`;
    $("hudr").innerHTML = s ? `FOCUS <b>${esc(s.code)}</b> P${s.rank}<br>${CN[s.comp]} · ${s.age} LAPS<br>${s.stops} STOP${s.stops === 1 ? "" : "S"}` : "";
    if (s) {
      const ahead = cars.find((x) => x.rank === s.rank - 1), behind = cars.find((x) => x.rank === s.rank + 1);
      const gap = (a, b) => (a && b && a.gap != null && b.gap != null && !a.lapsDown && !b.lapsDown ? Math.abs(a.gap - b.gap).toFixed(1) + "s" : "—");
      $("hudb").innerHTML = `<div class="battle"><span class="bt">BATTLE · ${esc(s.code)}</span>
        ${ahead ? `<span class="sw" style="background:${esc(ahead.colour)}"></span><b>▲ ${esc(ahead.code)}</b><span>${gap(s, ahead)}</span>` : `<span></span><b>▲ —</b><span>leading</span>`}
        ${behind ? `<span class="sw" style="background:${esc(behind.colour)}"></span><b>▼ ${esc(behind.code)}</b><span>${gap(behind, s)}</span>` : `<span></span><b>▼ —</b><span>last</span>`}</div>`;
    }
  }
  let camRaf = 0;
  $("map").addEventListener("click", (e) => {
    const g = e.target.closest && e.target.closest(".car");
    if (!g) return;
    st.sel = +g.dataset.n; closeReveal(); renderTower(); renderDriver(); renderChart(); drawCars(tau); scheduleSim();
  });
  $("follow").addEventListener("click", () => {
    const on = $("mapwrap").classList.toggle("follow");
    $("follow").setAttribute("aria-pressed", on); drawCars(tau);
  });
  $("tilt").addEventListener("click", () => {
    const on = $("mapwrap").classList.toggle("tilt");
    $("tilt").setAttribute("aria-pressed", on); $("tilt").textContent = on ? "3D VIEW" : "2D VIEW";
  });
  $("mapwrap").classList.add("tilt");
  // move cars smoothly from the previous cutoff to the new one (only data up to the new lap)
  function animateTo(newTau) {
    cancelAnimationFrame(anim);
    const from = tau && newTau > tau && newTau - tau < 400 ? tau : newTau, t0 = performance.now(), dur = st.timer ? 1300 : 600;
    const step = (now) => {
      const u = Math.min(1, (now - t0) / dur);
      tau = from + (newTau - from) * u;
      drawCars(tau);
      if (u < 1) anim = requestAnimationFrame(step);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { tau = newTau; drawCars(tau); } else anim = requestAnimationFrame(step);
  }

  function renderStrip() {
    const r = st.race;
    $("strip").innerHTML = r.status.map((s, i) => {
      const l = i + 1;
      const cls = l > st.lap ? "fut" : l === st.lap ? "now" : ["g", "vsc", "sc", "red"][s];
      return `<div class="${cls}" title="Lap ${l}${l > st.lap ? " (not raced yet)" : ": " + STAT[l === st.lap ? st.snap.status : s]}"></div>`;
    }).join("");
    const s = st.snap.status;
    $("tstat").textContent = STAT[s];
    const fk = st.lap >= r.laps - 1 && s === 0 ? "chequer" : STATUS_FLAG[s];
    if ($("flagbig").dataset.k !== fk) { $("flagbig").innerHTML = flag(fk, 1.1); $("towerflag").innerHTML = flag(fk, 0.55); $("flagbig").dataset.k = fk; }
    $("flagtxt").textContent = fk === "chequer" ? "FINAL LAP NEXT" : FLAG_NAME[s];
    $("flagtxt").style.color = ["#4be08a", "var(--vsc)", "var(--sc)", "#ff6b6b"][s];
    $("tstat").style.color = ["var(--ok)", "var(--vsc)", "var(--sc)", "var(--glow)"][s];
  }

  function renderTower() {
    const cars = st.snap.cars, lead = cars[0];
    const rows = cars.map((c) => {
      let gap = "LEADER";
      if (c !== lead) gap = c.lapsDown > 0 ? `+${c.lapsDown} LAP${c.lapsDown > 1 ? "S" : ""}` : c.gap != null ? "+" + c.gap.toFixed(1) : "—";
      return `<div class="row${c.n === st.sel ? " sel" : ""}" data-n="${c.n}" tabindex="0" role="button" aria-label="${esc(c.code)} P${c.rank}">
        <span class="p">${c.rank}</span><span class="tc" style="background:${esc(c.colour)}"></span>
        <span class="cd">${esc(c.code)}</span><span class="gp">${gap}</span>${tyre(c.comp)}<span class="ag">${c.age}L</span></div>`;
    }).join("");
    const out = st.race.drivers.length - cars.length;
    $("tower").innerHTML = rows + (out > 0 ? `<div class="ret">${out} car${out > 1 ? "s" : ""} out of the race</div>` : "");
    $("tower").querySelectorAll(".row").forEach((el) => {
      const pick = () => { st.sel = +el.dataset.n; closeReveal(); renderTower(); renderDriver(); renderChart(); drawCars(tau); scheduleSim(); };
      el.addEventListener("click", pick);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") pick(); });
    });
  }

  const selCar = () => st.snap.cars.find((c) => c.n === st.sel);

  function renderDriver() {
    const c = selCar(); if (!c) return;
    const P = st.race.params, cn = CN[c.comp];
    const life = Math.min(1, c.age / (P.stint_len[cn] || 25));
    const ahead = st.snap.cars.find((x) => x.rank === c.rank - 1);
    const gapAhead = ahead && c.gap != null && ahead.gap != null && !c.lapsDown ? (c.gap - ahead.gap).toFixed(1) + "s" : c.rank === 1 ? "—" : "n/a";
    $("driver").innerHTML = `<div class="bar" style="background:${esc(c.colour)}"></div>
      <div class="code">${esc(c.code)}</div>
      <div class="meta">${esc(c.team)}<br><b>P${c.rank}</b> · <b>${cn}</b> · ${c.age} laps old · ${c.stops} stop${c.stops === 1 ? "" : "s"} so far</div>
      ${tyre(c.comp, "big-t")}`;
    $("gauges").innerHTML = `
      <div class="gauge"><span>BASE PACE</span><b>${fmtT(c.base)}</b></div>
      <div class="gauge"><span>GAP AHEAD</span><b>${gapAhead}</b></div>
      <div class="gauge"><span>TYRE LIFE USED</span><b>${Math.round(life * 100)}%</b><div class="wear"><div style="width:${life * 100}%"></div></div></div>`;
  }

  function optionsFor(c) {
    if (st.race.wet && c.comp >= 3) return [{ id: "STAY" }, { id: "BOX", comp: c.comp }];
    return [{ id: "STAY" }, { id: "BOX", comp: 0 }, { id: "BOX", comp: 1 }, { id: "BOX", comp: 2 }];
  }
  const optName = (o) => (o.id === "STAY" ? "Stay out" : `Box → ${CN[o.comp].toLowerCase()}`);

  function scheduleSim() {
    clearTimeout(st.simTimer);
    $("verdictBox").classList.add("busy");
    $("why").textContent = "Simulating 1,000 race finishes for each option…";
    const token = ++st.token;
    st.simTimer = setTimeout(() => runSim(token), st.timer ? 40 : 200);
  }

  function runSim(token) {
    const c = selCar(); if (!c) return;
    const res = Sim.evaluate(st.race, st.snap, c.n, optionsFor(c), st.timer ? 400 : 1000, st.race.key + st.lap);
    if (token !== st.token) return;
    $("verdictBox").classList.remove("busy");
    if (!res) { $("verdict").textContent = "CHEQUERED FLAG"; $("why").textContent = "No race left to decide for this car."; $("opts").innerHTML = ""; return; }
    renderCall(c, res);
  }

  function renderCall(c, res) {
    const stay = res[0];
    const best = res.reduce((a, b) => (b.mean < a.mean - 1e-9 || (Math.abs(b.mean - a.mean) < 1e-9 && b.pPodium > a.pPodium) ? b : a));
    const boxes = res.filter((r) => r.id === "BOX");
    const bestBox = boxes.reduce((a, b) => (b.mean < a.mean ? b : a), boxes[0]);
    const margin = best.id === "STAY" ? bestBox.mean - stay.mean : stay.mean - best.mean;
    const tight = margin < 0.15;
    st.best = best;
    const plural = (k) => CN[k] + (CN[k].endsWith("S") ? "" : "S");
    const call = best.id === "STAY" ? "STAY OUT" : `BOX BOX · ${plural(best.comp)}`;
    const v = $("verdict");
    if (call !== st.lastCall) { v.classList.remove("flash"); void v.offsetWidth; v.classList.add("flash"); }
    const pb = $("pitboard");
    pb.innerHTML = `<div>${esc(c.code)}</div><div>P${c.rank}</div><div>L${st.lap}/${st.race.laps}</div><div>${best.id === "STAY" ? "STAY" : "BOX"}</div>`;
    if (call !== st.lastCall) { pb.classList.remove("swing"); void pb.offsetWidth; pb.classList.add("swing"); }
    st.lastCall = call; v.textContent = call;
    $("why").innerHTML = best.id === "STAY"
      ? `Staying out averages <b>P${stay.mean.toFixed(1)}</b>. The best stop (${CN[bestBox.comp].toLowerCase()}) averages P${bestBox.mean.toFixed(1)}.${tight ? " Too close to call with confidence." : ""}`
      : `Boxing for ${CN[best.comp].toLowerCase()} averages <b>P${best.mean.toFixed(1)}</b> against P${stay.mean.toFixed(1)} staying out. Podium chance ${pct(best.pPodium)} vs ${pct(stay.pPodium)}.${tight ? " A close call." : ""}`;

    const n = st.snap.cars.length;
    $("opts").innerHTML = `<div class="hd"><span>OPTIONS · FINISHING POSITION ODDS</span><span class="mono">P1 → P${n}</span></div>` + res.map((r) => {
      const mx = Math.max(...r.hist.slice(1), 0.01);
      const cells = r.hist.slice(1).map((h, i) => `<div class="${i + 1 === c.rank ? "cur" : ""}" style="opacity:${h ? 0.12 + 0.88 * (h / mx) : 0.05}" title="P${i + 1}: ${(h * 100).toFixed(1)}%"></div>`).join("");
      return `<div class="lane${r === best ? " best" : ""}">
        <div class="nm">${r.id === "BOX" ? tyre(r.comp) : "⟳"} ${optName(r)}</div>
        <div class="avg">P${r.mean.toFixed(1)}<small>AVG FINISH</small></div>
        <div class="heatwrap"><div class="heat">${cells}</div><div class="heatax"><span>P1</span><span>now P${c.rank}</span><span>P${n}</span></div></div>
        <div class="st"><span>Podium</span><b>${pct(r.pPodium)}</b><span>Points</span><b>${pct(r.pPoints)}</b><span>Gain a place</span><b>${pct(r.pGain)}</b></div></div>`;
    }).join("");

    const name = c.code.charAt(0) + c.code.slice(1).toLowerCase();
    let line;
    if (best.id === "STAY") line = tight ? `Okay ${name}, it's marginal. We stay out, stay out. Look after the tyres.` : `${name}, stay out, stay out. Boxing now costs us about ${(bestBox.mean - stay.mean).toFixed(1)} places. Keep pushing.`;
    else line = `Box, box. Box this lap for ${CN[best.comp].toLowerCase()}${CN[best.comp].endsWith("S") ? "" : "s"}. ` + (tight ? "It's tight, but the numbers like it." : `We expect to gain ${(stay.mean - best.mean).toFixed(1)} places.`);
    if (st.snap.status === 2) line = "Safety car, safety car. " + line;
    if (st.snap.status === 1) line = "VSC deployed. " + line;
    $("radiotxt").textContent = `“${line}”`;
    st.radio = line;
  }

  // radio voice with beeps
  let audio;
  function beep(t0, f, d) {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = "square"; o.frequency.value = f; g.gain.value = 0.05;
    o.connect(g).connect(audio.destination); o.start(audio.currentTime + t0); o.stop(audio.currentTime + t0 + d);
  }
  $("speak").addEventListener("click", () => {
    if (!st.radio) return;
    try { beep(0, 1350, 0.07); beep(0.1, 1750, 0.07); } catch (e) {}
    if (!("speechSynthesis" in window)) { $("radiotxt").textContent += " (voice not supported in this browser)"; return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(st.radio);
    const vs = speechSynthesis.getVoices();
    const v = vs.find((x) => /en-GB/i.test(x.lang)) || vs.find((x) => /^en/i.test(x.lang));
    if (v) u.voice = v;
    u.rate = 1.08; u.pitch = 0.9;
    u.onstart = () => $("radio").classList.add("on");
    u.onend = u.onerror = () => { $("radio").classList.remove("on"); try { beep(0, 1750, 0.06); } catch (e) {} };
    setTimeout(() => speechSynthesis.speak(u), 220);
  });

  // reveal the future, only when asked
  function closeReveal() { $("reveal").classList.remove("open"); $("rvbtn").textContent = "Reveal what the real team did"; }
  $("rvbtn").addEventListener("click", () => {
    const open = $("reveal").classList.toggle("open");
    $("rvbtn").textContent = open ? "Hide" : "Reveal what the real team did";
    if (!open) return;
    const c = selCar(), re = Sim.reality(st.race, c.n, st.lap);
    const boxedNow = re.pits.length && re.pits[0].lap <= st.lap + 1;
    const team = boxedNow ? { id: "BOX", comp: re.pits[0].comp } : { id: "STAY" };
    let html = re.pits.length
      ? `Next stop on <b>lap ${re.pits[0].lap}</b> for <b>${(CN[re.pits[0].comp] ?? "?").toLowerCase()}</b>${re.pits.length > 1 ? `, then ${re.pits.slice(1).map((p) => `lap ${p.lap} (${(CN[p.comp] ?? "?").toLowerCase()})`).join(", ")}` : ""}.`
      : "No more stops.";
    html += re.finished ? ` Finished <b>P${re.finalPos}</b>.` : ` Retired on lap ${re.finalLap}.`;
    if (st.best) {
      const same = st.best.id === team.id && (team.id === "STAY" || st.best.comp === team.comp);
      const sameBox = st.best.id === "BOX" && team.id === "BOX";
      html += `<br>This lap, team: <b>${optName(team)}</b> · APEX: <b>${optName(st.best)}</b><br>
        <span class="tag ${same || sameBox ? "agree" : "disagree"}">${same ? "SAME CALL" : sameBox ? "SAME CALL, DIFFERENT TYRE" : "DIFFERENT CALL"}</span>`;
    }
    $("rv").innerHTML = html;
  });

  // lap-time chart, drawn at its real width
  const COL = ["#ff2a4f", "#ffd12e", "#e9e9e4", "#39b54a", "#3d8ff0", "#777"];
  function renderChart() {
    const c = selCar(); if (!c) return;
    $("charth").textContent = `${c.code} · LAP TIMES TO LAP ${st.lap}`;
    $("chartkey").innerHTML = `<span style="color:${COL[0]}">■</span> SOFT <span style="color:${COL[1]}">■</span> MEDIUM <span style="color:${COL[2]}">■</span> HARD`;
    const svg = $("chart"), rows = c.seen.filter((r) => r[2] != null);
    const W = Math.max(320, svg.clientWidth || 1000), H = 220, pad = 44;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    if (rows.length < 2) { svg.innerHTML = ""; return; }
    const clean = rows.filter((r) => r[7] === 0 && !r[6]).map((r) => r[2]);
    const lo = Math.min(...clean) - 0.6, hi = Math.min(Math.max(...clean) + 0.6, Math.min(...clean) * 1.08);
    const x = (l) => pad + ((l - 1) / (st.race.laps - 1)) * (W - pad - 12);
    const y = (t) => H - 24 - ((Math.min(t, hi) - lo) / (hi - lo)) * (H - 50);
    let g = "";
    for (let k = 0; k <= 4; k++) { const t = lo + ((hi - lo) * k) / 4; g += `<line x1="${pad}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#ffffff12"/><text x="4" y="${y(t) + 4}" font-size="11" font-family="JetBrains Mono" fill="#777">${t.toFixed(1)}</text>`; }
    rows.forEach((r) => {
      if (r[7] > 0) g += `<rect x="${x(r[0]) - 4}" y="6" width="8" height="${H - 30}" fill="${r[7] === 2 ? "#ffcc0040" : r[7] === 1 ? "#ff8a0035" : "#ff3b4740"}"/>`;
      if (r[6]) g += `<line x1="${x(r[0])}" x2="${x(r[0])}" y1="6" y2="${H - 24}" stroke="#fff" stroke-dasharray="3 3" opacity=".6"/><text x="${x(r[0]) + 4}" y="17" font-size="11" font-family="Titillium Web" font-weight="900" fill="#fff">PIT</text>`;
    });
    let path = "";
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (b[0] !== a[0] + 1) continue;
      path += `<line x1="${x(a[0])}" y1="${y(a[2])}" x2="${x(b[0])}" y2="${y(b[2])}" stroke="${COL[b[4]]}" stroke-width="2.5"/>`;
    }
    g += `<g filter="url(#gl)">${path}</g>`;
    rows.forEach((r) => { g += `<circle cx="${x(r[0])}" cy="${y(r[2])}" r="2.6" fill="${COL[r[4]]}"><title>Lap ${r[0]}: ${fmtT(r[2])}</title></circle>`; });
    g += `<rect x="${x(st.lap) + 2}" y="0" width="${Math.max(0, W - x(st.lap))}" height="${H - 22}" fill="url(#hz)"/>`;
    g += `<line x1="${x(st.lap)}" x2="${x(st.lap)}" y1="0" y2="${H - 22}" stroke="#ff3b47" stroke-width="2"/>`;
    g += `<text x="${pad}" y="${H - 6}" font-size="11" font-family="JetBrains Mono" fill="#777">LAP 1</text><text x="${W - 60}" y="${H - 6}" font-size="11" font-family="JetBrains Mono" fill="#777">LAP ${st.race.laps}</text>`;
    svg.innerHTML = `<defs><pattern id="hz" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="8" fill="#ffffff08"/></pattern>
      <filter id="gl"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>` + g;
  }
  const ro = new ResizeObserver(() => st.snap && renderChart());
  ro.observe($("chart"));

  // controls
  $("race").addEventListener("change", (e) => { stop(); setRace(+e.target.value); });
  $("lap").addEventListener("input", (e) => setLap(+e.target.value));
  $("prev").addEventListener("click", () => setLap(st.lap - 1));
  $("next").addEventListener("click", () => setLap(st.lap + 1));
  function stop() { clearInterval(st.timer); st.timer = null; $("play").textContent = "▶ PLAY"; }
  $("play").addEventListener("click", () => {
    if (st.timer) { stop(); scheduleSim(); return; }
    $("play").textContent = "❚❚ PAUSE";
    st.timer = setInterval(() => { if (st.lap >= st.race.laps - 1) { stop(); scheduleSim(); } else setLap(st.lap + 1); }, 1400);
  });
  document.addEventListener("keydown", (e) => {
    if (["SELECT", "INPUT", "BUTTON"].includes(e.target.tagName) && e.key === " ") return;
    if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;
    const pw = $("pitwall").getBoundingClientRect();
    if (pw.bottom < 0 || pw.top > innerHeight) return; // only while the pit wall is on screen
    if (e.key === "ArrowRight") setLap(st.lap + 1);
    else if (e.key === "ArrowLeft") setLap(st.lap - 1);
    else if (e.key === " ") { e.preventDefault(); $("play").click(); }
  });

  // ---- 3D: sections rise in as they scroll into view; cards tilt toward the pointer
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ioRise = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); ioRise.unobserve(e.target); } }), { threshold: 0.15 });
  document.querySelectorAll(".rise").forEach((el, i) => { el.style.transitionDelay = (i % 5) * 0.08 + "s"; reduce ? el.classList.add("in") : ioRise.observe(el); });
  if (!reduce) document.addEventListener("pointermove", (e) => {
    const t = e.target.closest && e.target.closest(".tilt");
    document.querySelectorAll(".tilt.tilting").forEach((el) => { if (el !== t) { el.classList.remove("tilting"); el.style.transform = ""; } });
    if (!t || !t.classList.contains("in") && t.classList.contains("rise")) return;
    const b = t.getBoundingClientRect(), dx = (e.clientX - b.left) / b.width - 0.5, dy = (e.clientY - b.top) / b.height - 0.5;
    t.classList.add("tilting");
    t.style.transform = `perspective(700px) rotateX(${-dy * 8}deg) rotateY(${dx * 10}deg) translateZ(6px)`;
  });

  // Start: 2026 British GP, lap 47. Norris P4 on old mediums, Safety Car one lap away.
  const start = races.findIndex((r) => r.key === 11326);
  const nor = start >= 0 ? races[start].drivers.find((d) => d.code === "NOR") : null;
  setRace(start >= 0 ? start : races.length - 1, start >= 0 ? 47 : undefined, nor ? nor.n : undefined);
}
