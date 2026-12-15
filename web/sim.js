/* APEX race simulator: Monte Carlo race finishes from any replay lap.
 *
 * snapshot(race, lap)       -> what the pit wall knows when the leader finishes `lap`
 * evaluate(race, snap, drv) -> finish-position odds for Stay out / Box for S, M, H
 *
 * Every option is run on the same random Safety Cars, lap noise and rival choices
 * ("common random numbers"), so differences between options are the decision, not luck.
 * Works in the browser and in Node (module.exports).
 */
(function (root) {
  const C = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET", "UNKNOWN"];
  const S = { GREEN: 0, VSC: 1, SC: 2, RED: 3 };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  // row = [lap, t_end, lap_time, pos, compound, tyre_age, pit_in, status, gap]
  function snapshot(race, lap) {
    let cutoff = Infinity;
    for (const d of race.drivers) for (const r of d.laps) if (r[0] === lap && r[1] != null) cutoff = Math.min(cutoff, r[1]);
    const P = race.params, cars = [];
    const all = [];
    for (const d of race.drivers) {
      const seen = d.laps.filter((r) => (r[1] != null ? r[1] <= cutoff + 1e-6 : r[0] <= lap));
      if (!seen.length) continue;
      const last = seen[seen.length - 1];
      const used = new Set(seen.map((r) => r[4]).filter((c) => c <= 2));
      const stops = seen.reduce((n, r) => n + r[6], 0);
      let lastPit = -99;
      seen.forEach((r) => { if (r[6]) lastPit = r[0]; });
      for (let i = 1; i < seen.length; i++) {
        const r = seen[i], prev = seen[i - 1];
        if (r[7] === 0 && !r[6] && !prev[6] && r[0] > 1 && r[2] != null && r[5] != null) all.push(r[2]);
      }
      cars.push({ d, seen, n: d.n, code: d.code, team: d.team, colour: d.colour,
        L: last[0], T: last[1] != null ? last[1] : NaN, pos: last[3], comp: last[4],
        age: last[5] == null ? 0 : last[5], used, stops, lastPit, gap: last[8] });
    }
    const fieldMed = median(all);
    const active = [];
    for (const c of cars) {
      if (!(c.T >= cutoff - 160)) continue; // stopped reporting -> retired
      const ests = [];
      for (let i = 1; i < c.seen.length; i++) {
        const r = c.seen[i], prev = c.seen[i - 1];
        if (r[7] !== 0 || r[6] || prev[6] || r[0] <= 1 || r[2] == null || r[2] > 1.07 * fieldMed || r[5] == null) continue;
        const cn = C[r[4]] || "MEDIUM";
        ests.push(r[2] + P.fuel * r[0] - (P.deg[cn] ?? 0.06) * r[5] - (P.offset[cn] ?? 0));
      }
      c.base = median(ests.slice(-8));
      c.nEst = ests.length;
      active.push(c);
    }
    // Laps down = leader laps completed before this car's last crossing, minus its own laps.
    const leaderEnd = {};
    for (const d of race.drivers) for (const r of d.laps) if (r[1] != null) leaderEnd[r[0]] = Math.min(leaderEnd[r[0]] ?? Infinity, r[1]);
    active.forEach((c) => {
      let k = 0; for (const l in leaderEnd) if (leaderEnd[l] <= c.T + 1e-6) k = Math.max(k, +l);
      c.lapsDown = Math.max(0, k - c.L);
    });
    const bases = active.map((c) => c.base).filter((x) => !isNaN(x));
    const fb = median(bases);
    active.forEach((c) => { if (isNaN(c.base)) c.base = (isNaN(fb) ? fieldMed : fb) + 0.08 * ((c.pos || 10) - 1); });
    active.sort((a, b) => b.L - a.L || a.T - b.T);
    active.forEach((c, i) => (c.rank = i + 1));
    // Track status as the leader saw it on this lap (other cars' lap N can run past the cutoff).
    let status = 0;
    for (const d of race.drivers) for (const r of d.laps) if (r[0] === lap && r[1] === cutoff) status = r[7];
    return { lap, cutoff, cars: active, status, fieldMed };
  }

  function chooseCompound(P, remaining, cur, needStop, wet) {
    if (wet) return cur;
    const len = P.stint_len;
    const order = remaining <= len.SOFT * 1.05 ? [0, 1, 2] : remaining <= len.MEDIUM * 1.05 ? [1, 2, 0] : [2, 1, 0];
    for (const c of order) if (!(needStop && c === cur)) return c;
    return order[0];
  }

  /**
   * options: [{id:'STAY'} | {id:'BOX', comp: 0|1|2}]
   * returns per option: {hist[], mean, pPodium, pPoints, pGain, stops}
   * The race is stepped by lap number, so a car 2 s behind the leader (one crossing
   * behind at the snapshot) still races him for position.
   */
  function evaluate(race, snap, targetN, options, nSims = 800, seed = 1) {
    const P = race.params, cars = snap.cars;
    const n = cars.length, ti = cars.findIndex((c) => c.n === targetN);
    if (ti < 0) return null;
    const R = race.laps;
    const Lmin = Math.min(...cars.map((c) => c.L));
    const nl = R - Lmin;                       // laps l = Lmin+1 .. R
    if (cars[ti].L >= R - cars[ti].lapsDown) return null;
    const wet = race.wet, sprint = race.type === "Sprint";
    const pointsCut = sprint ? 8 : 10;
    const goal = cars.map((c) => R - c.lapsDown);
    const cliff = (cn, age) => { const lim = 1.4 * (P.stint_len[cn] || 25); return age > lim ? 0.015 * (age - lim) ** 2 : 0; };
    const out = options.map(() => ({ hist: new Array(n + 1).fill(0), sum: 0, podium: 0, points: 0, gain: 0, stops: 0 }));
    const startRank = cars[ti].rank;

    for (let s = 0; s < nSims; s++) {
      // ---- shared randomness for this simulated race
      const rng = mulberry32(seed * 100003 + s * 7919);
      const sc = new Array(nl).fill(0);
      const first = cars[0].L + 1 - Lmin - 1;   // index of the first lap nobody has started
      for (let k = first; k < nl; ) {
        const u = rng();
        if (k > first && u < P.p_sc) { const len = 3 + Math.floor(rng() * 3); for (let j = 0; j < len && k + j < nl; j++) sc[k + j] = S.SC; k += len; }
        else if (k > first && u < P.p_sc + P.p_vsc) { for (let j = 0; j < 2 && k + j < nl; j++) sc[k + j] = S.VSC; k += 2; }
        else k++;
      }
      if (snap.status === S.SC || snap.status === S.VSC) for (let k = 0; k <= Math.min(first + (snap.status === S.SC ? 1 : 0), nl - 1); k++) sc[k] = snap.status;
      const noise = [], polU = [], paceOff = [], tgt = [], passU = [];
      for (let i = 0; i < n; i++) {
        paceOff.push(gauss(rng) * (cars[i].nEst >= 5 ? 0.4 : 0.55)); // tuned on 2025 (apex/sim.py PACE_SD)
        tgt.push(0.85 + 0.3 * rng());
        const a = [], b = [], c = [];
        for (let k = 0; k < nl; k++) { a.push(gauss(rng) * 0.35); b.push(rng()); c.push(rng()); }
        noise.push(a); polU.push(b); passU.push(c);
      }

      options.forEach((opt, oi) => {
        const st = cars.map((c, i) => ({ i, L: c.L, T: c.T, comp: c.comp, age: c.age, used: new Set(c.used), stops: 0, lastPit: c.lastPit }));
        let order = [...st].sort((a, b) => b.L - a.L || a.T - b.T).map((c) => c.i); // road order
        for (let l = Lmin + 1; l <= R; l++) {
          const k = l - Lmin - 1, status = sc[k];
          const lt = new Array(n).fill(0), pitted = new Array(n).fill(false), moved = new Array(n).fill(false);
          for (const c of st) {
            if (c.L !== l - 1 || l > goal[c.i]) continue;
            const car = cars[c.i], cn = C[c.comp] || "MEDIUM";
            const remaining = R - c.L;
            const needStop = !wet && !sprint && c.used.size < 2;
            let pit = false, newComp = c.comp;
            if (c.i === ti && l === cars[ti].L + 1) {
              if (opt.id === "BOX") { pit = true; newComp = wet ? c.comp : opt.comp; }
            } else if (l - c.lastPit >= 4 && remaining > 1) {
              const len = P.stint_len[cn] || 25, target = len * tgt[c.i], u = polU[c.i][k];
              if (needStop && remaining <= 2) pit = true;
              else if (c.age >= target && (needStop ? remaining > 3 : remaining > Math.max(7, 0.4 * len) || c.age > 1.8 * len)) pit = true;
              else if (status === S.SC && remaining > 6 && c.age >= 0.4 * target && (needStop || c.age >= 0.7 * target) && u < 0.75) pit = true;
              else if (status === S.VSC && remaining > 6 && c.age >= 0.5 * target && (needStop || c.age >= 0.75 * target) && u < 0.5) pit = true;
              if (pit) newComp = chooseCompound(P, remaining, c.comp, needStop, wet);
            }
            let t = car.base + paceOff[c.i] - P.fuel * l + (P.offset[cn] ?? 0) + (P.deg[cn] ?? 0.06) * c.age + cliff(cn, c.age) + noise[c.i][k];
            if (status === S.SC) t = snap.fieldMed * 1.45 + noise[c.i][k] * 0.3;
            else if (status === S.VSC) t = Math.max(t, snap.fieldMed * 1.3);
            if (pit) {
              const mult = status === S.SC ? 0.5 : status === S.VSC ? 0.65 : 1;
              t += P.pit_loss * mult + Math.abs(noise[c.i][(k + 1) % nl]) * 2;
              c.comp = newComp; c.age = 0; c.used.add(newComp); c.stops++; c.lastPit = l; pitted[c.i] = true;
            } else c.age++;
            lt[c.i] = t; c.T += t; c.L = l; moved[c.i] = true;
          }
          // traffic, among cars that have now completed lap l, in previous road order
          let prev = null;
          for (const i of order) {
            const c = st[i];
            if (c.L < l) { continue; }
            if (prev !== null && moved[i] && !pitted[i] && !pitted[prev] && c.T < st[prev].T + 0.25) {
              const adv = (moved[prev] ? lt[prev] : lt[i] + 0.3) - lt[i];
              const pPass = status !== S.GREEN ? 0 : 1 / (1 + Math.exp(-(adv - P.pass_threshold) / 0.15));
              if (passU[i][k] >= pPass) c.T = st[prev].T + 0.25 + 0.1 * passU[i][k];
            }
            if (prev === null || c.T >= st[prev].T) prev = i;
          }
          if (status === S.SC && (k === nl - 1 || sc[k + 1] !== S.SC)) {   // SC bunches the lead lap
            const lead = st.filter((c) => c.L === l && cars[c.i].lapsDown === 0).sort((a, b) => a.T - b.T);
            lead.forEach((c, r) => { c.T = Math.min(c.T, lead[0].T + 0.8 * r); });
          }
          order = [...st].sort((a, b) => b.L - a.L || a.T - b.T).map((c) => c.i);
        }
        const fin = [...st].sort((a, b) => (b.L + 0) - (a.L + 0) || a.T - b.T);
        const p = fin.findIndex((c) => c.i === ti) + 1;
        const o = out[oi];
        o.hist[p]++; o.sum += p; if (p <= 3) o.podium++; if (p <= pointsCut) o.points++; if (p < startRank) o.gain++;
        o.stops += st[ti].stops;
      });
    }
    const med = (h) => { let c = 0; for (let p = 1; p < h.length; p++) { c += h[p]; if (c >= nSims / 2) return p; } return h.length - 1; };
    return out.map((o, i) => ({ ...options[i], hist: o.hist.map((h) => h / nSims), mean: o.sum / nSims, median: med(o.hist),
      pPodium: o.podium / nSims, pPoints: o.points / nSims, pGain: o.gain / nSims, stops: o.stops / nSims }));
  }

  // What actually happened after `lap` (for the reveal / grading).
  function reality(race, targetN, lap) {
    const d = race.drivers.find((x) => x.n === targetN);
    if (!d) return null;
    const after = d.laps.filter((r) => r[0] > lap);
    const pits = after.filter((r) => r[6]).map((r) => {
      const next = d.laps.find((x) => x[0] === r[0] + 1);
      return { lap: r[0], comp: next ? next[4] : null };
    });
    const last = d.laps[d.laps.length - 1];
    return { pits, finalPos: last[3], finalLap: last[0], finished: last[0] >= race.laps - 1 };
  }

  const API = { snapshot, evaluate, reality, mulberry32, COMPOUNDS: C, STATUS: S };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.APEXSim = API;
})(typeof window !== "undefined" ? window : globalThis);
