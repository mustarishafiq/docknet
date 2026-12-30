'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/db');
const { createApp } = require('../src/server');
const send = require('../src/send');

const dirOf = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbx-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tmp = (t) => { const s = new Store(dirOf(t)); t.after(() => s.db.close()); return s; };
const A = { name: 'Mira', username: 'mira', role: 'admin' }, O = { name: 'Ali', username: 'ali', role: 'operator' };
const F = (x) => ({ vehicle: 'lori', type: 'receive', plate: 'WAB1', party: 'Kebun Jaya', product: 'Sawit', driver: '', do_no: '', remarks: '', ...x });
const W = (value) => ({ value, source: 'serial', scale: 1 }), OUT = { do_no: '', remarks: '', driver: '' };
const trip = (s, x, a, b, o) => s.weighOut(s.weighIn(F(x), W(a), O).id, { ...OUT, ...o }, W(b), O, true);
const code = (c) => (e) => e.code === c, day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const PCT = (n, why = 'Lembapan') => ({ cut_pct: n, cut_kg: null, cut_why: why });
const lorry = (s, x) => s.saveLorry({ vehicle: 'lori', party: '', tare: null, ...x }, A);
const range = { from: Date.now() - 864e5, to: Date.now() + 864e5 };

test('potongan: peratus, kg, kebiasaan produk, dan had', (t) => {
  const s = tmp(t), pick = (x) => [x.cut_pct, x.cut_kg, x.cut, x.net, x.cut_why];
  let x = trip(s, {}, 32000, 12000, { cut: PCT(5) }); assert.deepEqual(pick(x), [5, null, 1000, 19000, 'Lembapan']); assert.equal(x.gross - x.tare, 20000);
  x = trip(s, {}, 32000, 12000, { cut: { cut_pct: 10, cut_kg: 200, cut_why: '' } }); assert.equal(x.net, 17820); // 200 dahulu, kemudian 10% daripada 19,800
  assert.deepEqual(pick(trip(s, {}, 32000, 12000)), [null, null, null, 20000, '']);
  s.saveName('product', { id: s.names('product')[0].id, name: 'Sawit', cut: { pct: 2.5, why: 'Kotoran' } }, A);
  assert.deepEqual(pick(trip(s, {}, 32000, 12000)), [2.5, null, 500, 19500, 'Kotoran']);
  assert.equal(trip(s, {}, 32000, 12000, { cut: PCT(null) }).net, 20000); // operator kosongkan
  const id = s.weighIn(F(), W(32000), O).id;
  assert.throws(() => s.weighOut(id, { ...OUT, cut: { cut_kg: 20000 } }, W(12000), O, true), code('cut')); assert.equal(s.ticket(id).status, 'open');
  assert.equal(s.search({ from: 0, to: 9e15 }).received, 19000 + 17820 + 20000 + 19500 + 20000);
});

test('potongan diubah kemudian: admin, sebab, sejarah, dan dikunci selepas invois', (t) => {
  const s = tmp(t), x = trip(s, {}, 32000, 12000), cut = (f, u = A) => s.deduct({ ticket: x.id, cut_pct: null, cut_kg: null, cut_why: '', reason: 'keputusan makmal', ...f }, u);
  assert.throws(() => cut({ cut_pct: 4 }, O), code('admin')); assert.throws(() => cut({ cut_pct: 4, reason: '' }), code('invalid')); assert.throws(() => cut({}), code('same'));
  assert.equal(cut({ cut_pct: 4 }).net, 19200); assert.equal(cut({ cut_kg: 300 }).net, 19700); assert.equal(cut({}).net, 20000); assert.equal(cut({ cut_pct: 4 }).net, 19200);
  const h = s.history({ from: 0, to: 9e15, group: 'fix' }); assert.equal(h.total, 4); assert.deepEqual(h.rows[0].detail.net, [20000, 19200]);
  s.savePrice({ type: 'receive', product: 'Sawit', party: '', price: 800, since: 0 }, A);
  const v = s.issue({ type: 'receive', party: 'Kebun Jaya', ...range, tax_name: '', tax_rate: 0, currency: 'RM', due: null, notes: '' }, A);
  assert.equal(v.total, 15360); assert.throws(() => cut({ cut_pct: 1 }), code('invoiced'));
  assert.equal(s.publicTicket(x.id).deducted_kg, 800);
});

test('potongan bagi setiap kontena, ikut produknya, dan kekal selepas kiraan semula', (t) => {
  const s = tmp(t); s.known('product', 'Biji'); s.saveName('product', { id: s.names('product')[0].id, name: 'Biji', cut: { pct: 1, why: 'Lembapan' } }, A);
  const u = (number, state, product = '') => ({ kind: 'container', number, state, size: '', product }), go = (id, value, units) => s.weighContainer({ id, plate: 'JKR9', party: 'Kebun Jaya', driver: '', do_no: '', remarks: '', product: '', units }, W(value), O, { confirm: true, limit: 200 });
  const a = go(null, 28000, [u('AAAA1111111', 'full', 'Biji')]); go(a.id, 10000, []); s.finish(a.id, O, true);
  const b = go(null, 10000, []); go(b.id, 12000, [u('AAAA1111111', 'empty')]); s.finish(b.id, O, true);
  let x = s.boxes('out')[0]; assert.deepEqual([x.full_w, x.empty_w, x.cut, x.net], [18000, 2000, 160, 15840]); assert.equal(s.ticket(b.id).net, 15840);
  s.deduct({ box: x.id, cut_pct: 5, cut_kg: null, cut_why: 'Lembapan', reason: 'ujian makmal' }, A); assert.equal(s.ticket(b.id).net, 15200);
  s.refreshBox(x.id, true); x = s.boxes('out')[0]; assert.deepEqual([x.cut, x.net], [800, 15200]);
  assert.equal(s.goods(range)[0].net, 15200);
});

test('timbang sekali: penghantaran dan pengambilan, umur berat kosong, dan tidak masuk sejarah', (t) => {
  const s = tmp(t), once = (x, w, ok) => s.weighOnce(F(x), W(w), O, undefined, ok);
  assert.throws(() => once({}, 32000), code('no_tare'));
  trip(s, {}, 32000, 12000); trip(s, {}, 31000, 12040);
  assert.equal(s.lorries()[0].known.weight, 12020);
  const x = once({ cut: PCT(10) }, 32020); assert.deepEqual([x.status, x.in_weight, x.out_weight, x.out_source, x.gross, x.tare, x.cut, x.net], ['closed', 32020, 12020, 'tare', 32020, 12020, 2000, 18000]); assert.ok(x.tare_at);
  const y = once({ type: 'dispatch' }, 30020); assert.deepEqual([y.in_weight, y.in_source, y.out_weight, y.out_source, y.net], [12020, 'tare', 30020, 'serial', 18000]);
  assert.equal(s.lorries()[0].history.length, 2); assert.throws(() => once({}, 12000), code('too_light'));
  assert.throws(() => s.weighOnce(F({ vehicle: 'tank' }), W(32000), O), code('no_tare'));
  s.weighIn(F(), W(32000), O); assert.throws(() => once({}, 32000), code('already_in')); s.voidTicket(5, 'ujian sahaja', A);
  s.run('UPDATE tickets SET out_at=out_at-?', 40 * 864e5); assert.throws(() => once({}, 32000), code('old_tare'));
  lorry(s, { id: s.lorries()[0].id, tare: 12100 }); assert.equal(once({}, 32100).net, 20000);
  s.rules.limits = { lori: 30000 }; assert.throws(() => once({}, 32100), code('heavy')); assert.equal(once({}, 32100, true).over_by, 2100);
  s.rules.tareDays = 0; assert.throws(() => once({}, 32000), code('once_off')); assert.equal(s.lorries()[0].known, null);
});
test('timbang sekali dengan pemandu: beratnya ditolak sekali sahaja', (t) => {
  const s = tmp(t); s.saveDriver({ name: 'Ali Bakar', party: '', weight: 80 }, A); lorry(s, { plate: 'WAB1', tare: 12000 });
  const x = s.weighOnce(F({ driver: 'Ali Bakar' }), W(32080), O), y = s.weighOnce(F({ driver: 'Ali Bakar', type: 'dispatch' }), W(32080), O);
  assert.deepEqual([x.net, y.net, s.visit(x.id).driver_gap], [20000, 20000, false]);
});

test('bayaran: separa, penuh, batal, nota, dan baki', (t) => {
  const s = tmp(t); s.savePrice({ type: 'dispatch', product: 'Pasir', party: '', price: 50, since: 0 }, A); trip(s, { type: 'dispatch', product: 'Pasir' }, 12000, 32000);
  const v = s.issue({ type: 'dispatch', party: 'Kebun Jaya', ...range, tax_name: '', tax_rate: 0, currency: 'RM', due: Date.now() - 5 * 864e5, notes: '' }, A), pay = (amount, x) => s.pay(v.id, { amount, method: 'cash', ref: '', ...x }, A), get = () => s.invoice(v.id), owed = () => s.invoices({}).owed;
  assert.equal(v.total, 1000); assert.equal(v.left, 1000);
  const p = pay(400, { method: 'transfer', ref: 'TT1' }); assert.match(p.no, /^RC-\d{4}-0001$/); assert.deepEqual([get().status, get().paid, get().left], ['issued', 400, 600]); assert.deepEqual({ ...owed() }, { n: 600, late: 600 });
  assert.equal(s.invoices({ status: 'part' }).total, 1); assert.throws(() => pay(600.01), code('too_much'));
  assert.throws(() => s.markInvoice(v.id, 'void', 'salah harga', A), code('has_payment'));
  assert.throws(() => s.note({ id: v.id, kind: 'cn', amount: 700, reason: 'harga salah' }, A), code('too_much'));
  const c = s.note({ id: v.id, kind: 'cn', amount: 100, reason: 'harga salah' }, A); assert.equal(get().left, 500);
  const q = pay(500); assert.deepEqual([get().status, get().left], ['paid', 0]); assert.ok(get().paid_at); assert.throws(() => pay(1), code('paid')); assert.equal(s.invoices({ status: 'part' }).total, 0);
  s.markInvoice(c.id, 'void', 'tersilap nota', A); assert.deepEqual([get().status, get().left], ['issued', 100]);
  const c2 = s.note({ id: v.id, kind: 'cn', amount: 100, reason: 'baki dihapus' }, A); assert.equal(get().status, 'paid'); assert.ok(c2);
  const r = s.note({ id: v.id, kind: 'rn', amount: 50, reason: 'pulang wang' }, A); assert.equal(get().status, 'paid'); assert.throws(() => s.unpay(q.id, 'cek ditolak', A), code('has_note'));
  s.markInvoice(r.id, 'void', 'tersilap nota', A); assert.deepEqual([s.unpay(q.id, 'cek ditolak', A).status, get().left], ['issued', 500]); assert.throws(() => s.unpay(q.id, 'cek ditolak', A), code('void'));
  assert.equal(pay(1).no.slice(-4), '0003'); const pub = s.publicInvoice(get()); assert.deepEqual([pub.paid, pub.balance, pub.payments.length], [401, 499, 2]);
  s.run("UPDATE payments SET void=1"); s.run("UPDATE invoices SET status='paid',paid_at=1 WHERE id=?", v.id); // invois lama yang ditanda bayar
  assert.deepEqual([get().left, owed().n, s.publicInvoice(get()).paid], [0, 0, 1000]); assert.equal(s.markInvoice(v.id, 'unpaid', '', A).left, 900);
});

test('tarikh tamat: susunan, had hari, yang disembunyikan tidak disenaraikan', (t) => {
  const s = tmp(t); lorry(s, { plate: 'WAB1', road_tax: day(5), inspect: day(200) }); const b = lorry(s, { plate: 'WAB2', road_tax: day(-3) });
  s.saveDriver({ name: 'Ali Bakar', party: '', licence: day(30) }, A); s.saveScale(1, { calib: day(0) }, A);
  assert.deepEqual(s.due().map((x) => [x.name, x.kind, x.days]), [['WAB2', 'road_tax', -3], ['Weighbridge 1', 'calib', 0], ['WAB1', 'road_tax', 5], ['Ali Bakar', 'licence', 30]]);
  s.saveLorry({ id: b.id, active: false }, A); s.rules.expDays = 7; assert.equal(s.due().length, 2);
  s.prune(); assert.equal(s.lorries().length, 2);
  const m = send.build(s, s.config(), 'report', range, 'ms'); assert.match(m.text, /WAB1, Cukai jalan/);
});

test('melalui server: medan, kebenaran, resit PDF, CSV dan emel', async (t) => {
  const app = createApp({ dir: dirOf(t) }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const client = () => { let ck = ''; return async (url, body) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: body && JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, raw: b, body: /json/.test(r.headers.get('content-type')) ? JSON.parse(b) : null }; }; };
  const admin = client(), op = client(), s = app.store;
  await admin('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' }); await admin('users', { username: 'ali', name: 'Ali', role: 'operator', password: 'rahsia123' }); await op('login', { username: 'ali', password: 'rahsia123' });
  await admin('config', { minWeight: 500, stableMs: 200, scale: 1 }); const { reader } = app.units.get(1), put = async (w) => { reader.simulate(w); reader.link.now = w; for (let i = 0; i < 100; i++) { const x = app.units.get(1).snapshot(); if (x.value === w && ['ready', 'low'].includes(x.status)) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error('berat tidak stabil'); };
  assert.equal((await op('lorry', { plate: 'WAB1', vehicle: 'lori', tare: 12000 })).status, 403);
  assert.equal((await admin('lorry', { plate: 'WAB1', vehicle: 'lori', tare: 12000, road_tax: day(3), inspect: '' })).body.road_tax, day(3)); assert.equal((await admin('lorry', { plate: 'WAB3', vehicle: 'lori', road_tax: 'esok' })).status, 400);
  await admin('name', { kind: 'product', name: 'Sawit', cut_pct: 5, cut_why: 'Lembapan' }); const li = (await op('lists?light=1')).body; assert.equal(li.lorries[0].known.weight, 12000); assert.equal(li.due[0].kind, 'road_tax'); assert.equal(li.product[0].cut_pct, 5);
  await put(32000); const seen = { plate: 'WAB1', type: 'receive', party: 'Kebun Jaya', product: 'Sawit', seen: 32000, once: true };
  assert.equal((await op('weigh-in', { ...seen, cut_pct: 95 })).status, 400);
  const x = (await op('weigh-in', { ...seen, cut_pct: '5', cut_kg: '', cut_why: 'Lembapan' })).body; assert.deepEqual([x.status, x.net], ['closed', 19000]);
  assert.equal((await op('deduct', { id: x.id, cut_pct: 1, cut_kg: '', reason: 'cuba tukar' })).status, 403); assert.equal((await admin('deduct', { id: x.id, cut_pct: 10, cut_kg: '', cut_why: 'Kotoran', reason: 'semak semula' })).body.net, 18000);
  assert.ok((await op(`pdf-slip?id=${x.id}&lang=ms`)).raw.length > 1000); const csv = (await op(`export?from=${day()}&to=${day()}&lang=en`)).raw.toString(); assert.match(csv, /"2000","Kotoran","18000"/); assert.match(csv, /Recorded empty weight/);
  await admin('price', { type: 'receive', product: 'Sawit', party: '', price: 100, since: '2020-01-01' }); const v = (await admin('invoice', { type: 'receive', party: 'Kebun Jaya', from: day(), to: day() })).body; assert.equal(v.total, 1800);
  const pay = (b) => admin('payment', { invoice: v.id, method: 'cheque', amount: 800, ...b }); assert.equal((await op('payment', { invoice: v.id, amount: 1, method: 'cash' })).status, 403); assert.equal((await pay({ method: 'emas' })).status, 400); assert.equal((await pay({ date: day(1) })).status, 400);
  const p = (await pay({ date: day(-1), ref: '000123' })).body; assert.match(p.payment.no, /^PV-/); assert.equal(p.invoice.left, 1000); assert.ok((await admin('pdf-receipt?id=' + p.payment.id)).raw.length > 1000); assert.ok((await admin('pdf-invoice?id=' + v.id)).raw.length > 1000);
  assert.equal((await op('pdf-receipt?id=' + p.payment.id)).status, 403); assert.match((await admin(`export-payments?from=${day(-2)}&to=${day()}&lang=ms`)).raw.toString(), /"Cek","000123"/);
  assert.match(send.build(s, s.config(), 'receipt', { id: p.payment.id }, 'en').subject, /^Payment voucher PV-/);
  assert.equal((await admin('payment', { id: p.payment.id, reason: 'x' })).status, 400); assert.equal((await admin('payment', { id: p.payment.id, reason: 'cek ditolak' })).body.left, 1800);
  assert.equal((await admin('scale', { id: 1, calib: day(10) })).body.calib, day(10)); assert.equal((await admin('driver', { name: 'Ali Bakar', licence: day(9) })).body.licence, day(9));
  assert.equal((await admin('config', { tareDays: 45, expDays: 10 })).status, 200); assert.equal((await admin('config')).body.config.tareDays, 45); assert.equal((await op('lists')).body.due.length, 3);
});
