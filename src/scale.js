'use strict';
// Satu weighbridge: bacaan, kunci, kamera, lampu dan palangnya sendiri.
const crypto = require('node:crypto');
const { WeightEngine } = require('./engine');
const { Reader } = require('./reader');
const { call, relay, reason } = require('./web');
const { readImage } = require('./plate');

const WHY = {
  offline: 'No signal from the indicator', moving: 'The weight is still settling', low: 'No vehicle on the weighbridge',
  net: 'The indicator is in NET mode. Clear the tare on the indicator first.', overload: 'The weight is over the limit',
  locked: 'This weight is already recorded. The vehicle must leave first.',
};
const IMAGE = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(1, 4).toString() === 'PNG' ? 'png' : null);
async function grab(cam) {
  const r = await call(cam.url, { user: cam.user, pass: cam.pass });
  if (!r.ok) throw new Error(r.status === 401 ? 'The camera rejected the username or password' : `The camera answered ${r.status}`);
  const ext = IMAGE(r.body);
  if (!ext) throw new Error("The camera didn't send a picture. Use its snapshot (JPEG) address.");
  return { image: r.body, ext };
}

class Scale {
  constructor(row, store, reading) {
    this.store = store; this.id = row.id; this.reading = reading; // reading(): tetapan pembaca plat semasa
    this.key = row.id === 1 ? 'lock' : `lock:${row.id}`;
    // Kunci: satu rekod bagi setiap kali kenderaan naik. Disimpan supaya kekal selepas restart.
    this.lock = store.kv(this.key);
    this.engine = new WeightEngine(row.config);
    this.reader = new Reader();
    this.reader.on('reading', (r) => {
      this.engine.push(r, Date.now());
      if (this.lock && this.engine.state(Date.now()).status === 'low') this.setLock(null);
    });
    this.phase = null; this.seen = null; this.next = null; this.tried = false; this.trouble = {};
    this.configure(row);
  }
  configure(row) {
    const same = this.row && JSON.stringify(this.row.config) === JSON.stringify(row.config);
    this.row = row; this.config = row.config; this.trouble = {}; this.phase = null;
    if (!same) { this.engine.configure(row.config); this.reader.start(row.config); }
  }
  setLock(id) { this.lock = id; this.store.setKv(this.key, id); }
  snapshot() {
    const s = this.engine.state(Date.now()), { reader } = this;
    if (s.status === 'ready' && this.lock) s.status = 'locked';
    return { ...s, scale: this.id, message: WHY[s.status] || 'The weight is stable', source: this.config.source, plate: this.seen && { text: this.seen.text, near: this.seen.near, at: this.seen.at }, trouble: Object.values(this.trouble)[0] || null,
      link: { ...reader.info }, good: reader.decoder?.good ?? 0, bad: reader.decoder?.bad ?? 0 };
  }
  // Dipanggil setiap 200 ms. Lampu dan palang hanya bertukar apabila keadaan bertukar.
  tick(s = this.snapshot()) {
    const phase = s.status === 'low' ? 'free' : s.status === 'locked' ? 'done' : s.status === 'offline' || (s.value ?? Infinity) < this.config.minWeight ? this.phase : 'busy';
    if (phase === 'free' && this.phase && this.phase !== 'free') { this.tried = false; this.seen = this.next && Date.now() - this.next.at < 180e3 ? this.next : null; this.next = null; }
    if (this.seen && phase === 'free' && Date.now() - this.seen.at > 180e3) this.seen = null;
    if (phase && phase !== this.phase) { this.phase = phase; this.signal(phase); }
    if (s.status === 'ready' && !this.tried && !this.seen) { this.tried = true; this.look(); }
    return s;
  }
  note(kind, e) { if (e) this.trouble[kind] = e; else delete this.trouble[kind]; }
  // Kegagalan peranti tidak pernah menghalang timbangan; ia hanya dipaparkan.
  async signal(name, strict) {
    const { io } = this.row, lines = (io[name] || '').split('\n').filter(Boolean);
    if (!lines.length) return;
    const got = await Promise.allSettled(lines.map((l) => relay(l, { user: io.user, pass: io.pass })));
    const bad = got.find((r) => r.status === 'rejected');
    this.note('io', bad && `Lights and barrier: ${reason(bad.reason)}`);
    if (bad && strict) throw bad.reason;
  }
  plateFound(text) {
    if (!text) return;
    const known = this.store.nearPlate(text), found = { text: known.exact ? known.exact : text, near: known.near, at: Date.now() };
    if (this.phase === 'done') this.next = found; else this.seen = found;
  }
  async look() {
    const cam = this.row.cameras.find((c) => c.plate), reader = this.reading();
    if (!cam || !reader.url) return;
    try { const { image } = await grab(cam); this.plateFound(await readImage(image, reader)); this.note('plate'); } catch (e) { this.note('plate', `Plate reading: ${reason(e)}`); }
  }
  // Gambar diambil selepas rekod disimpan, tanpa menunggu.
  async photos(ticketId, stage) {
    await Promise.all(this.row.cameras.map(async (cam, i) => {
      try { const { image, ext } = await grab(cam); this.store.addPhoto(ticketId, stage, cam.name, image, ext); this.note('cam' + i); } catch (e) { this.note('cam' + i, `${cam.name}: ${reason(e)}`); }
    }));
  }
  close() { this.reader.stop(); }
}
const token = () => crypto.randomBytes(16).toString('hex');
module.exports = { Scale, WHY, grab, token };
