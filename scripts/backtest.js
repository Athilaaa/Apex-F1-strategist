// Grade APEX against the 2026 season.  Usage:  node scripts/backtest.js  -> web/backtest.js
//  1. Finish prediction: at 20/40/60/80% race distance, simulated average finish vs the real one,
//     compared with "everyone keeps their current position".
//  2. Pit calls: on every green-flag lap where a real team boxed, did APEX also say box?
//     On a random lap per car where the team stayed out, did APEX also say stay out?
global.window = global;
const path = require("path"), fs = require("fs");
require(path.join(__dirname, "../web/data.js"));
const S = require(path.join(__dirname, "../web/sim.js"));
const D = window.APEX_DATA;
const races = D.races.filter((r) => r.type === "Race" && !r.wet);
const OPTS = [{ id: "STAY" }, { id: "BOX", comp: 0 }, { id: "BOX", comp: 1 }, { id: "BOX", comp: 2 }];
const rng = S.mulberry32(42);

const dist = [0.2, 0.4, 0.6, 0.8].map((f) => ({ f, sim: 0, hold: 0, n: 0 }));
const pit = { box: 0, boxAgree: 0, tyreAgree: 0, stay: 0, stayAgree: 0 };
const perRace = [];

for (const r of races) {
  for (const d of dist) {
    const lap = Math.max(3, Math.round(r.laps * d.f));
    const snap = S.snapshot(r, lap);
    for (const c of snap.cars) {
      const re = S.reality(r, c.n, lap);
      if (!re.finished || !re.finalPos) continue;
      const res = S.evaluate(r, snap, c.n, [OPTS[0]], 200, r.key + lap);
      if (!res) continue;
      d.sim += Math.abs(res[0].median - re.finalPos); d.hold += Math.abs(c.rank - re.finalPos); d.n++;
    }
  }
  let rb = 0, rba = 0;
  for (const d of r.drivers) {
    const pits = d.laps.filter((x) => x[6] && x[7] === 0 && x[0] >= 4 && x[0] <= r.laps - 3).map((x) => x[0]);
    for (const p of pits) {
      const snap = S.snapshot(r, p - 1);
      if (!snap.cars.some((c) => c.n === d.n) || snap.status !== 0) continue;
      const res = S.evaluate(r, snap, d.n, OPTS, 300, r.key + p);
      if (!res) continue;
      const best = res.reduce((a, b) => (b.mean < a.mean ? b : a));
      const next = d.laps.find((x) => x[0] === p + 1);
      pit.box++; rb++;
      if (best.id === "BOX") { pit.boxAgree++; rba++; if (next && best.comp === next[4]) pit.tyreAgree++; }
    }
    const calm = d.laps.filter((x) => x[0] >= 4 && x[0] <= r.laps - 3 && x[7] === 0 &&
      !d.laps.some((y) => y[6] && Math.abs(y[0] - x[0]) <= 3));
    if (calm.length) {
      const lap = calm[Math.floor(rng() * calm.length)][0];
      const snap = S.snapshot(r, lap - 1);
      if (snap.cars.some((c) => c.n === d.n) && snap.status === 0) {
        const res = S.evaluate(r, snap, d.n, OPTS, 300, r.key + lap);
        if (res) { pit.stay++; if (res.reduce((a, b) => (b.mean < a.mean ? b : a)).id === "STAY") pit.stayAgree++; }
      }
    }
  }
  perRace.push({ race: r.country, stops: rb, agree: rb ? rba / rb : null });
  process.stderr.write(`${r.country} done\n`);
}

const out = {
  races: races.length,
  distance: dist.map((d) => ({ pct: Math.round(d.f * 100), sim: +(d.sim / d.n).toFixed(2), hold: +(d.hold / d.n).toFixed(2), n: d.n })),
  pit: { ...pit, boxRate: +(pit.boxAgree / pit.box).toFixed(3), tyreRate: +(pit.tyreAgree / Math.max(pit.boxAgree, 1)).toFixed(3), stayRate: +(pit.stayAgree / pit.stay).toFixed(3) },
  perRace,
};
console.log(JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(__dirname, "../web/backtest.js"), "window.APEX_BACKTEST=" + JSON.stringify(out) + ";");
