'use strict';
// Setiap timbangan ialah satu persamaan: berat = kepala lori + badan + semua kontena di atasnya.
// Berat kepala tetap dalam satu lawatan. Badan dan kontena tetap merentas lawatan selagi
// keadaannya (kosong / berisi) sama, jadi timbangan lori lain boleh melengkapkan kiraan.
// Hanya jawapan yang boleh dibuktikan daripada timbangan dipulangkan; selebihnya null.
const EPS = 1e-9;
const truck = (t) => `T:${t}`;
const key = (box, state) => `${box}:${state}`;
function solve(weighings) { // [{ truck, weight, units: [{ box, state }] }] ikut turutan masa
  const basis = []; // { pivot, c: Map, w }
  let residual = 0;
  const reduce = (c, w) => {
    for (const b of basis) {
      const f = c.get(b.pivot) || 0;
      if (Math.abs(f) < EPS) continue;
      for (const [k, v] of b.c) c.set(k, (c.get(k) || 0) - f * v);
      w -= f * b.w;
    }
    for (const [k, v] of c) if (Math.abs(v) < EPS) c.delete(k);
    return w;
  };
  for (const x of [...weighings].reverse()) { // timbangan terbaru diutamakan
    const c = new Map([[truck(x.truck), 1], ...x.units.map((u) => [key(u.box, u.state), 1])]);
    let w = reduce(c, x.weight);
    if (!c.size) { residual = Math.max(residual, Math.abs(w)); continue; }
    const pivot = c.keys().next().value, p = c.get(pivot);
    for (const [k, v] of c) c.set(k, v / p);
    w /= p;
    for (const b of basis) {
      const f = b.c.get(pivot) || 0;
      if (Math.abs(f) < EPS) continue;
      for (const [k, v] of c) { const n = (b.c.get(k) || 0) - f * v; if (Math.abs(n) < EPS) b.c.delete(k); else b.c.set(k, n); }
      b.w -= f * w;
    }
    basis.push({ pivot, c, w });
  }
  const value = (terms) => {
    const c = new Map(terms);
    const w = -reduce(c, 0);
    return c.size ? null : Math.round(w * 1000) / 1000;
  };
  return {
    residual,
    truck: (t) => value([[truck(t), 1]]),
    sum: (units, t) => value([...(t ? [[truck(t), 1]] : []), ...units.map((u) => [key(u.box, u.state), 1])]),
    box: (box, state) => value([[key(box, state), 1]]),
    goods: (box) => value([[key(box, 'full'), 1], [key(box, 'empty'), -1]]),
  };
}
module.exports = { solve };
