'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createDecoder, detect } = require('../src/protocols');
const { WeightEngine } = require('../src/engine');

const yaohua = (v, dp = 0) => {
  const t = `${v < 0 ? '-' : '+'}${String(Math.abs(v)).padStart(6, '0')}${dp}`;
  let x = 0; for (const c of Buffer.from(t)) x ^= c;
  return Buffer.from(`\x02${t}${x.toString(16).toUpperCase().padStart(2, '0')}\x03`);
};
const toledo = (v, { motion = 0, net = 0, sum = true } = {}) => {
  const b = Buffer.from(`\x02${String.fromCharCode(0x22, 0x30 | motion << 3 | net, 0x20)}${String(v).padStart(6)}000000\r`);
  let s = 0; for (const c of b) s += c;
  return sum ? Buffer.concat([b, Buffer.from([-s & 0x7f])]) : b;
};
const feedBytes = (d, buf) => [...buf].flatMap((b) => d.feed(Buffer.from([b])));
const vals = (a) => a.map((r) => r.value);

test('ascii: baca bait demi bait, buang serpihan pertama', () => {
  const d = createDecoder({ protocol: 'ascii' });
  const r = feedBytes(d, Buffer.from('340kg\r\nST,GS,+  12340kg\r\nUS,GS,-000050kg\r\n 12.34 t\r\nTR,+100kg\r\nOL,GS,+99\r\nST,NT,+500kg\r\nx#1\r\n12 lb\r\n'));
  assert.deepEqual(vals(r), [12340, -50, 12340, 0, 500]);
  assert.equal(r[1].motion, true); assert.equal(r[3].overload, true); assert.equal(r[4].net, true);
  assert.equal(d.bad, 2);
});
test('ascii: parity bit pada bit ke-8 dibuang', () => {
  const d = createDecoder({ protocol: 'ascii' });
  assert.deepEqual(vals(d.feed(Buffer.from('\r\n12340kg\r\n').map((b) => b | 0x80))), [12340]);
});
test('yaohua: checksum salah ditolak, frame seterusnya masih dibaca', () => {
  const d = createDecoder({ protocol: 'yaohua' });
  const broken = yaohua(12340); broken[4] = 0x39;
  assert.deepEqual(vals(feedBytes(d, Buffer.concat([yaohua(12340).subarray(5), broken, yaohua(12340), yaohua(-20), yaohua(12345, 1)]))), [12340, -20, 1234.5]);
  assert.ok(d.bad > 0);
});
test('toledo: dengan dan tanpa checksum, motion, net, frame rosak', () => {
  const d = createDecoder({ protocol: 'toledo' });
  const bad = toledo(12340); bad[7] ^= 1;
  const r = feedBytes(d, Buffer.concat([toledo(12340), bad, toledo(500, { motion: 1 }), toledo(700, { net: 1 })]));
  assert.deepEqual(vals(r), [12340, 500, 700]);
  assert.ok(r[1].motion && r[2].net);
  const p = createDecoder({ protocol: 'toledo' });
  assert.deepEqual(vals(feedBytes(p, Buffer.concat([1, 2, 3].map((n) => toledo(n * 1000, { sum: false }))))), [1000, 2000]);
});
test('reversed dan custom', () => {
  assert.deepEqual(vals(createDecoder({ protocol: 'reversed' }).feed(Buffer.from('10=043210=043210='))), [12340, 12340]);
  assert.deepEqual(vals(createDecoder({ protocol: 'custom', pattern: 'W:\\s*(\\d+)' }).feed(Buffer.from('\r\nW: 8800 #\r\n'))), [8800]);
});
test('detect mengenal setiap format', () => {
  const x = (b) => Buffer.concat(Array(10).fill(b));
  assert.equal(detect(x(yaohua(12340)))[0].key, 'yaohua');
  assert.equal(detect(x(toledo(12340)))[0].key, 'toledo');
  assert.equal(detect(x(Buffer.from('ST,GS,+ 12340kg\r\n')))[0].key, 'ascii');
  assert.equal(detect(x(Buffer.from('=043210')))[0].key, 'reversed');
  assert.deepEqual(detect(Buffer.from('rubbish'.repeat(20))), []);
});

const cfg = { stableMs: 3000, tolerance: 10, minWeight: 500, capacity: 80000, staleMs: 2000 };
const run = (e, t, list, extra = {}) => { for (const value of list) { e.push({ value, raw: '', ...extra }, t); t += 100; } return t - 100; };
const fill = (n, v) => Array(n).fill(v);

test('engine: stabil hanya selepas tempoh penuh', () => {
  const e = new WeightEngine(cfg);
  let t = run(e, 0, fill(20, 12340));
  assert.equal(e.state(t).status, 'moving');
  t = run(e, t + 100, fill(20, 12340));
  assert.deepEqual([e.state(t).status, e.state(t).value], ['ready', 12340]);
});
test('engine: satu spike tidak mengganggu, dan tidak direkod', () => {
  const e = new WeightEngine(cfg);
  const t = run(e, 0, [...fill(20, 12340), 99990, ...fill(20, 12340)]);
  assert.deepEqual([e.state(t).status, e.state(t).value], ['ready', 12340]);
});
test('engine: drift perlahan (lorry masih naik) bukan stabil', () => {
  const e = new WeightEngine(cfg);
  const t = run(e, 0, Array.from({ length: 200 }, (_, i) => 12000 + Math.floor(i / 5) * 10));
  assert.equal(e.state(t).status, 'moving');
});
test('engine: flicker satu division dapat nilai paling kerap', () => {
  const e = new WeightEngine(cfg);
  const t = run(e, 0, Array.from({ length: 60 }, (_, i) => (i % 5 < 2 ? 12350 : 12340)));
  assert.deepEqual([e.state(t).status, e.state(t).value], ['ready', 12340]);
});
test('engine: data terhenti -> offline, dan perlu stabil semula', () => {
  const e = new WeightEngine(cfg);
  let t = run(e, 0, fill(50, 12340));
  assert.equal(e.state(t + 2500).status, 'offline'); assert.equal(e.state(t + 2500).value, null);
  t = run(e, t + 5000, fill(5, 12340));
  assert.equal(e.state(t).status, 'moving');
});
test('engine: motion, net, overload, bawah minimum', () => {
  for (const [v, extra, want] of [[12340, { motion: true }, 'moving'], [12340, { net: true }, 'net'], [0, { overload: true }, 'overload'], [90000, {}, 'overload'], [0, {}, 'low']]) {
    const e = new WeightEngine(cfg);
    assert.equal(e.state(run(e, 0, fill(60, v), extra)).status, want);
  }
});

test('autodetect: jumpa baud, parity dan format yang betul', async () => {
  const { autodetect } = require('../src/autodetect');
  const frame = Buffer.concat(Array(8).fill(yaohua(12340)));
  const junk = Buffer.from('\x7f\x11\x42\x02\x55'.repeat(10));
  const tried = [];
  const r = await autodetect(async (s) => { tried.push(s); return s.baudRate === 2400 && s.parity === 'even' ? frame : junk; });
  assert.deepEqual([r.found, r.settings.baudRate, r.settings.parity, r.settings.protocol, r.weight], [true, 2400, 'even', 'yaohua', 12340]);
  assert.equal(tried.length, 8);
  let n = 0;
  assert.deepEqual(await autodetect(async () => { n++; return Buffer.alloc(0); }), { found: false, heard: 0 });
  assert.equal(n, 8);
});
