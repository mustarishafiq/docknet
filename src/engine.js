'use strict';
// Menentukan bila berat benar-benar stabil.
//  1. Median 3 bacaan: satu bacaan "spike" akibat noise tidak lepas.
//  2. Julat (max - min) mesti kekal dalam `tolerance` sepanjang `stableMs`.
//  3. Flag motion/overload/net daripada indicator, atau jurang data, reset kiraan.
// Berat yang dipulangkan ialah nilai yang paling kerap dipaparkan indicator, bukan purata.
class WeightEngine {
  constructor(cfg) { this.configure(cfg); }
  configure(cfg) { this.cfg = cfg; this.reset(); }
  reset() { this.recent = []; this.band = null; this.last = null; this.lastAt = -Infinity; this.value = null; }

  push(r, t) {
    if (t - this.lastAt > this.cfg.staleMs) { this.recent = []; this.band = null; }
    this.last = r;
    this.lastAt = t;
    if (r.overload || r.net) { this.recent = []; this.band = null; this.value = r.overload ? null : r.value; return; }
    this.recent.push(r.value);
    if (this.recent.length > 3) this.recent.shift();
    const v = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1];
    this.value = v;
    if (r.motion || this.recent.length < 3) { this.band = null; return; }
    const b = this.band;
    if (b && Math.max(b.max, v) - Math.min(b.min, v) <= this.cfg.tolerance) {
      b.min = Math.min(b.min, v); b.max = Math.max(b.max, v); b.count++;
      b.hist.push({ t, v });
      while (b.hist[0].t < t - this.cfg.stableMs) b.hist.shift();
    } else {
      this.band = { min: v, max: v, since: t, count: 1, hist: [{ t, v }] };
    }
  }

  state(t) {
    const s = { value: this.value, stable: false, progress: 0, status: 'moving', raw: this.last?.raw ?? null };
    if (!this.last || t - this.lastAt > this.cfg.staleMs) return { ...s, value: null, status: 'offline' };
    if (this.last.overload) return { ...s, value: null, status: 'overload' };
    if (this.last.net) return { ...s, status: 'net' };
    if (!this.band) return s;
    // Guna masa bacaan terakhir, bukan masa sekarang: tiada data baru = tiada kemajuan.
    s.progress = Math.min(1, (this.lastAt - this.band.since) / this.cfg.stableMs);
    if (s.progress < 1 || this.band.count < 5) return s;
    s.stable = true;
    s.value = this.mode();
    if (s.value > this.cfg.capacity) s.status = 'overload';
    else s.status = s.value < this.cfg.minWeight ? 'low' : 'ready';
    return s;
  }

  mode() {
    const n = new Map();
    let best = null;
    for (const { v } of this.band.hist) n.set(v, (n.get(v) || 0) + 1);
    for (const { v } of this.band.hist) if (best === null || n.get(v) >= n.get(best)) best = v;
    return best;
  }
}
module.exports = { WeightEngine };
