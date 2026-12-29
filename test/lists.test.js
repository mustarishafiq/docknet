'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Store } = require('../src/db');
const { createApp } = require('../src/server');
const { alike } = require('../public/names');

const dirOf = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbl-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tmp = (t) => { const s = new Store(dirOf(t)); t.after(() => { try { s.db.close(); } catch { /* sudah tutup */ } }); return s; };
const A = { name: 'Mira', username: 'mira', role: 'admin' }, O = { name: 'Ali', username: 'ali', role: 'operator' };
const F = (x) => ({ vehicle: 'lori', type: 'receive', plate: 'WAB1', party: 'Kuari Maju', product: 'Pasir Halus', driver: '', do_no: '', remarks: '', ...x });
const W = (value, source = 'serial') => ({ value, source });
const trip = (s, x, a, b, ok) => { const t = s.weighIn(F(x), W(a), O, undefined, ok); return s.weighOut(t.id, { do_no: '', remarks: '', driver: '' }, W(b), O, ok); };
const code = (c) => (e) => e.code === c;
const lorry = (s, p) => s.lorries().find((l) => l.plate === p);
const name = (s, k, n) => s.names(k).find((x) => x.name === n);
const E = (x) => ({ plate: 'WAB1', party: 'Kuari Maju', product: 'Pasir Halus', type: 'receive', do_no: '', remarks: '', reason: '', boxes: [], ...x });

test('nama hampir sama: jumpa salah ejaan, tetapi bukan saiz atau gred berbeza', () => {
  for (const [a, b] of [['Pasir Halus', 'pasir  haluss'], ['ABC Sdn Bhd', 'ABC Sdn. Bhd.'], ['ABC', 'Abc Sdn Bhd'], ['Northgate Quarry', 'Nortgate Quary'], ['Batu-Kelikir', 'batu kelikir']]) assert.ok(alike(a, b), `${a} / ${b}`);
  for (const [a, b] of [['Batu 20 mm', 'Batu 40 mm'], ['Sawit Gred A', 'Sawit Gred B'], ['Besi', 'Beri'], ['Pasir Halus', 'Pasir Kasar'], ['', 'x'], ['Sdn Bhd', 'Berhad'], ['Batu 3/4', 'Batu 1/2']]) assert.ok(!alike(a, b), `${a} / ${b}`);
});
test('berat kosong biasa: median, amaran, pengesahan, dan nilai didaftarkan diutamakan', (t) => {
  const s = tmp(t);
  trip(s, {}, 30000, 12100); assert.equal(lorry(s, 'WAB1').usual, null); // satu lawatan belum cukup
  trip(s, {}, 30000, 15000); trip(s, {}, 30000, 12200, true);
  assert.equal(lorry(s, 'WAB1').usual, 12200);
  const x = s.weighIn(F(), W(30000), O);
  const out = (w, ok) => s.weighOut(x.id, { do_no: '', remarks: '', driver: '' }, W(w), O, ok);
  assert.throws(() => out(12900), (e) => e.code === 'tare' && e.message === 'The empty weight of WAB1 is 12,900 kg, but it is usually 12,200 kg.');
  assert.equal(s.ticket(x.id).status, 'open');
  assert.throws(() => out(31000), (e) => e.code === 'direction' && !/usually/.test(e.message)); // berat keluar itu bukan berat kosong
  assert.equal(out(12900, true).net, 17100);
  assert.equal(lorry(s, 'WAB1').off, true);
  // Mengambil barang: berat masuk ialah berat kosong. Amaran tidak meninggalkan tiket separuh siap.
  assert.throws(() => s.weighIn(F({ type: 'dispatch' }), W(14000), O), code('tare'));
  assert.equal(s.get("SELECT COUNT(*) n FROM tickets WHERE status='open'").n, 0);
  s.saveLorry({ id: lorry(s, 'WAB1').id, vehicle: 'lori', party: 'Kuari Maju', tare: 14050 }, A);
  assert.equal(s.weighIn(F({ type: 'dispatch' }), W(14000), O).status, 'open');
  assert.equal(trip(s, { plate: 'BARU1', type: 'dispatch' }, 9000, 20000).net, 11000); // lori baharu tiada amaran
});
test('berat kosong: pemandu ditolak, kepala treler dikira berasingan, simulasi diabaikan', (t) => {
  const s = tmp(t);
  s.saveDriver({ name: 'Azman', party: '', weight: 90 }, O);
  for (let i = 0; i < 2; i++) { const y = s.weighIn(F({ driver: 'Azman' }), W(30090), O); s.weighOut(y.id, { driver: 'Azman' }, W(12090), O); }
  assert.equal(lorry(s, 'WAB1').usual, 12000);
  s.rules = { withSim: true, tareLimit: 50 };
  assert.equal(s.weighIn(F({ driver: 'Azman', type: 'dispatch' }), W(12090), O).status, 'open');
  s.rules = { withSim: true, tareLimit: 300 };
  const bare = (w, ok) => s.weighContainer({ id: null, plate: 'JQK1', party: '', driver: '', do_no: '', remarks: '', product: '', units: [] }, W(w), O, { limit: 100, confirm: ok });
  for (let i = 0; i < 2; i++) s.finish(bare(8000).id, O);
  assert.throws(() => bare(9000), (e) => e.code === 'tare' && /9,000 kg.*8,000 kg/.test(e.message));
  assert.ok(bare(9000, true).id);
  trip(s, { plate: 'SIM1' }, 20000, 9000); s.run("UPDATE tickets SET in_source='sim' WHERE plate='SIM1'"); trip(s, { plate: 'SIM1' }, 20000, 9000);
  assert.equal(lorry(s, 'SIM1').usual, 9000);
  s.rules = { withSim: false, tareLimit: 300 };
  assert.equal(lorry(s, 'SIM1').usual, null);
});
test('ejaan ikut senarai; gabung nama mengubah semua tempat; nama dalam guna tidak boleh dipadam', (t) => {
  const s = tmp(t);
  trip(s, {}, 30000, 12000); trip(s, { party: 'KUARI MAJU', product: 'pasir halus' }, 30000, 12000);
  assert.deepEqual([s.names('party').map((x) => [x.name, x.tickets]), s.names('product').length], [[['Kuari Maju', 2]], 1]);
  s.saveDriver({ name: 'Azman', party: 'Kuari Majuu' }, O);
  trip(s, { party: 'Kuari Majuu', product: 'Batu' }, 30000, 12000);
  const wrong = name(s, 'party', 'Kuari Majuu');
  assert.throws(() => s.saveName('party', { id: wrong.id, remove: true }, A), code('in_use'));
  assert.throws(() => s.saveName('party', { id: wrong.id, name: 'kuari maju' }, A), code('merge'));
  s.saveName('party', { id: wrong.id, name: 'kuari maju', confirm: true }, A);
  assert.deepEqual(s.names('party').map((x) => [x.name, x.tickets]), [['Kuari Maju', 3]]);
  assert.equal(s.drivers()[0].party, 'Kuari Maju');
  assert.deepEqual(s.summary(7, true).parties.map((p) => [p.name, p.count]), [['Kuari Maju', 3]]);
  s.saveName('party', { id: name(s, 'party', 'Kuari Maju').id, name: 'KUARI Maju Sdn Bhd' }, A);
  assert.equal(s.ticket(1).party, 'KUARI Maju Sdn Bhd');
  s.saveName('product', { name: 'Simen' }, A);
  assert.throws(() => s.saveName('product', { name: 'SIMEN' }, A), code('exists'));
  s.saveName('product', { id: name(s, 'product', 'Batu').id, active: false }, A);
  assert.ok(!s.suggestions().product.includes('Batu'));
  s.saveName('product', { id: name(s, 'product', 'Simen').id, remove: true }, A);
  assert.equal(name(s, 'product', 'Simen'), undefined);
  s.keepBoth('party', 'B', 'a'); s.keepBoth('party', 'A', 'b'); assert.deepEqual(s.apart(), ['party:a|b']);
});
test('pembetulan tiket: berat tidak berubah, sejarah disimpan, salah taip hilang daripada senarai', (t) => {
  const s = tmp(t);
  const x = trip(s, { plate: 'WAD1', party: 'Kuari Majo', product: 'Pasr' }, 30000, 12000);
  assert.throws(() => s.editTicket(x.id, E({ reason: 'plat salah' }), O), code('admin'));
  assert.throws(() => s.editTicket(x.id, E({ reason: 'x' }), A), code('invalid'));
  const y = s.editTicket(x.id, E({ reason: 'plat salah' }), A);
  assert.deepEqual([y.plate, y.party, y.product, y.net, y.in_weight, y.out_weight, y.ticket_no], ['WAB1', 'Kuari Maju', 'Pasir Halus', 18000, 30000, 12000, x.ticket_no]);
  assert.deepEqual([s.lorries().map((l) => l.plate), s.names('party').map((n) => n.name), s.names('product').map((n) => n.name)], [['WAB1'], ['Kuari Maju'], ['Pasir Halus']]);
  assert.throws(() => s.editTicket(x.id, E({ reason: 'tiada ubah' }), A), code('same'));
  const [e] = s.edits(x.id);
  assert.deepEqual([e.by, e.reason, e.changes.plate, Object.keys(e.changes).length], ['mira', 'plat salah', ['WAD1', 'WAB1'], 3]);
  // Tiket yang masih di dalam: operator boleh betulkan, tetapi tidak boleh bertembung dengan lori lain di dalam
  const o1 = s.weighIn(F({ plate: 'AAA1' }), W(20000), O), o2 = s.weighIn(F({ plate: 'BBB1' }), W(20000), O);
  assert.throws(() => s.editTicket(o2.id, E({ plate: 'AAA1' }), O), code('on_site'));
  assert.equal(s.editTicket(o2.id, E({ plate: 'BBB2', type: 'dispatch' }), O).type, 'dispatch');
  s.voidTicket(o1.id, 'ujian sahaja', A);
  assert.throws(() => s.editTicket(o1.id, E({ plate: 'AAA2' }), A), code('void'));
  assert.equal(lorry(s, 'AAA1'), undefined);
});
test('pembetulan tiket kontena: syarikat dan produk pada kontena turut berubah', (t) => {
  const s = tmp(t), unit = (state) => ({ kind: 'container', number: 'CSQU3054383', state, size: '', product: state === 'full' ? 'Koko' : '' });
  const v = s.weighContainer({ id: null, plate: 'JQK1', party: 'Lama', driver: '', do_no: '', remarks: '', product: '', units: [unit('full')] }, W(30000), O, { limit: 100 });
  s.weighContainer({ id: v.id, plate: 'JQK1', party: '', driver: '', do_no: '', remarks: '', product: '', units: [] }, W(8000), O, { limit: 100 });
  s.finish(v.id, O, true);
  const b = s.boxes('yard')[0];
  s.editTicket(v.id, E({ plate: 'JQK1', party: 'Baharu', reason: 'nama salah', boxes: [{ id: b.id, product: 'Kopi' }, { id: 999, product: 'x' }] }), A);
  const n = s.boxes('yard')[0];
  assert.deepEqual([n.party, n.product, n.full_w, s.ticket(v.id).party], ['Baharu', 'Kopi', 22000, 'Baharu']);
  assert.deepEqual(s.edits(v.id)[0].changes.CSQU3054383, ['Koko', 'Kopi']);
  assert.deepEqual(s.names('product').map((x) => x.name), ['Kopi']);
});
test('naik taraf: senarai diisi daripada tiket lama sekali sahaja, tiket tidak diubah', (t) => {
  const dir = dirOf(t); let s = new Store(dir);
  trip(s, {}, 30000, 12000); trip(s, { plate: 'WAB2', party: 'Lain' }, 30000, 12000);
  s.run("UPDATE tickets SET party='KUARI maju' WHERE id=1");
  for (const x of ['lorries', 'parties', 'products']) s.db.exec(`DROP TABLE ${x}`);
  s.run("DELETE FROM kv WHERE k='lists'"); s.db.close();
  s = new Store(dir);
  assert.deepEqual([s.lorries().map((l) => l.plate).sort(), s.names('party').map((x) => x.name).sort(), s.ticket(1).party], [['WAB1', 'WAB2'], ['KUARI maju', 'Lain'], 'KUARI maju']);
  s.saveName('party', { id: name(s, 'party', 'Lain').id, active: false }, A); s.db.close();
  s = new Store(dir); assert.equal(name(s, 'party', 'Lain').active, 0); s.db.close();
  new DatabaseSync(path.join(dir, 'weighbridge.db')).close();
});
test('API: kebenaran, sejarah tindakan dan tetapan', async (t) => {
  const app = createApp({ dir: dirOf(t) }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const client = () => { let ck = ''; return async (url, body) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { cookie: ck, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); if (r.headers.get('set-cookie')) ck = r.headers.get('set-cookie').split(';')[0]; return { status: r.status, body: await r.json() }; }; };
  const admin = client(), op = client(), day = new Date().toLocaleDateString('sv-SE'), log = (q = '') => admin(`audit?from=${day}&to=${day}${q}`);
  await admin('setup', { username: 'boss', name: 'Boss', password: 'rahsia123' });
  await admin('users', { username: 'ali', name: 'Ali', role: 'operator', password: 'rahsia123' }); await op('login', { username: 'ali', password: 'rahsia123' });
  for (const [u, b] of [['lorry', { plate: 'X1', vehicle: 'lori' }], ['name', { kind: 'party', name: 'X' }], ['keep-both', { kind: 'party', a: 'a', b: 'b' }], [`audit?from=${day}&to=${day}`]]) assert.equal((await op(u, b)).status, 403, u);
  assert.equal((await op('lists')).status, 200);
  assert.equal((await admin('lorry', { plate: 'wab 77', vehicle: 'lori', party: '  Kuari   Maju ', tare: 12000 })).body.party, 'Kuari Maju');
  assert.equal((await admin('lorry', { plate: 'WAB77', vehicle: 'lori' })).body.code, 'exists');
  assert.equal((await admin('name', { kind: 'users', name: 'xx' })).status, 400);
  assert.equal((await op('plate?plate=wab77')).body.party, 'Kuari Maju');
  const manual = { manual: { weight: 15000, reason: 'indicator rosak' }, plate: 'WAB77', type: 'dispatch' };
  assert.equal((await admin('weigh-in', manual)).body.code, 'tare');
  const w = (await admin('weigh-in', { ...manual, confirm: true })).body;
  assert.equal((await op('ticket-edit', { id: w.id, plate: 'WAB78', type: 'dispatch', party: 'Kuari Maju' })).body.plate, 'WAB78');
  assert.equal((await op('ticket?id=' + w.id)).body.edits[0].by, 'Ali');
  assert.equal((await admin('config', { tareLimit: 500 })).status, 200);
  assert.equal(app.store.rules.tareLimit, 500);
  const all = (await log()).body;
  assert.deepEqual(all.rows.map((r) => r.action), ['config', 'ticket_edit', 'weigh_in', 'lorry', 'login', 'user_add']);
  assert.deepEqual([all.rows[0].detail, all.rows[1].by, all.rows[2].plate, all.rows[2].detail.confirmed], [{ changes: { tareLimit: [300, 500] } }, 'Ali', 'WAB78', true]);
  assert.deepEqual([(await log('&group=fix')).body.total, (await log('&q=WAB78')).body.total, (await log('&q=%25')).body.total], [1, 2, 0]);
});
