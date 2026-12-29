'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Store } = require('../src/db');
const { createApp } = require('../src/server');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbd-')); const s = new Store(d); t.after(() => { s.db.close(); fs.rmSync(d, { recursive: true, force: true }); }); return s; };
const U = { name: 'Ali', username: 'ali' };
const code = (c) => (x) => x.code === c;
const F = { vehicle: 'lori', type: 'receive', party: '', product: 'Pasir', driver: '', do_no: '', remarks: '' };
const kg = (value) => ({ value, source: 'serial' });
const visit = (s, plate, a, b) => { const x = s.weighIn({ ...F, plate, ...a }, kg(a.w), U); return s.weighOut(x.id, b, kg(b.w), U); };

test('berat pemandu: sama, bertukar, turun, tidak diketahui', (t) => {
  const s = tmp(t);
  const ali = s.saveDriver({ name: 'Ali Bakar', party: '', weight: 80 }, U); s.saveDriver({ name: 'Siva', party: '', weight: 65.5 }, U); s.saveDriver({ name: 'Tan', party: '' }, U);
  let x = visit(s, 'A1', { driver: 'ali bakar', w: 32450 }, { w: 12150 });
  assert.deepEqual([x.net, x.tare, x.gross, x.out_dw, x.out_weight, x.driver], [20300, 12070, 32370, 80, 12150, 'Ali Bakar']);
  x = visit(s, 'A2', { driver: 'Ali Bakar', w: 32450 }, { driver: 'Siva', w: 12150 });
  assert.equal(x.net, 20285.5);
  x = visit(s, 'A3', { driver: 'Ali Bakar', w: 32450 }, { driver_off: true, w: 12070 });
  assert.deepEqual([x.net, x.tare, x.out_dw], [20300, 12070, 0]); assert.equal(s.visit(x.id).driver_varies, true);
  x = visit(s, 'A4', { driver: 'Ali Bakar', w: 32450 }, { driver: 'Tan', w: 12150 }); // berat Tan belum ada: tiada tolakan separuh
  assert.deepEqual([x.net, x.tare, s.visit(x.id).driver_gap], [20300, 12150, true]);
  x = visit(s, 'A5', { w: 32450 }, { w: 12150 });
  assert.deepEqual([x.net, s.visit(x.id).driver_gap], [20300, false]);

  // Kemas kini mingguan di tengah lawatan tidak mengubah lawatan itu atau slip lama
  const open = s.weighIn({ ...F, plate: 'A6', driver: 'Ali Bakar' }, kg(30000), U);
  assert.throws(() => s.saveDriver({ id: ali.id, weight: 108 }, U), code('jump'));
  s.saveDriver({ id: ali.id, weight: 82 }, U);
  x = s.weighOut(open.id, {}, kg(10000), U);
  assert.deepEqual([x.net, x.in_dw, x.out_dw], [20000, 80, 80]);
  assert.deepEqual(s.driver(ali.id).history.map((h) => h.weight), [82, 80]);
  assert.throws(() => s.saveDriver({ name: 'SIVA', party: '' }, U), code('exists'));
});

test('perlu ditimbang semula selepas tujuh hari', (t) => {
  const s = tmp(t), d = s.saveDriver({ name: 'Ali', party: '', weight: 80 }, U);
  assert.equal(d.due, false);
  s.run('UPDATE driver_weights SET at=?', Date.now() - 7 * 864e5 - 1000);
  assert.equal(s.driver(d.id).due, true);
  s.saveDriver({ id: d.id, active: false }, U); assert.equal(s.driver(d.id).due, false);
  assert.equal(s.saveDriver({ name: 'Baru', party: '' }, U).due, true);
});

test('lori kontena: pemandu turun pada salah satu timbangan', (t) => {
  const s = tmp(t); s.saveDriver({ name: 'Ali', party: '', weight: 80 }, U);
  const go = (id, w, units, x = {}) => s.weighContainer({ id, plate: 'K1', party: '', driver: 'Ali', do_no: '', remarks: '', product: '', units, ...x }, kg(w), U, { limit: 100 });
  const e = (number) => ({ kind: 'container', number, state: 'empty', size: '', product: '' });
  const a = go(null, 18780, [e('AAAA1111111'), e('BBBB2222222')]);
  go(a.id, 16400, [e('BBBB2222222')], { driver_off: true });
  const v = go(a.id, 14080, []);
  assert.deepEqual([v.truck, ...v.boxes.map((b) => b.empty_w), v.driver_varies], [14000, 2300, 2400, true]);
  assert.equal(s.undoWeighing(a.id, U).weighings.length, 2);
});

test('database lama dinaik taraf dan rekodnya kekal', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbo-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  let s = new Store(d); const x = visit(s, 'A1', { w: 32450 }, { w: 12150 });
  s.db.exec('ALTER TABLE tickets DROP COLUMN in_dw; ALTER TABLE tickets DROP COLUMN out_driver; ALTER TABLE tickets DROP COLUMN out_dw; ALTER TABLE weighings DROP COLUMN driver; ALTER TABLE weighings DROP COLUMN dw; DROP TABLE driver_weights; DROP TABLE drivers'); s.db.close();
  s = new Store(d); assert.equal(s.visit(x.id).net, 20300); assert.deepEqual(s.drivers(), []); s.db.close();
});

test('API pemandu dan kebenaran', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbp-')), app = createApp({ dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const client = () => { let ck = ''; return async (u, b) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${u}`, { method: b ? 'POST' : 'GET', headers: { cookie: ck, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); if (r.headers.get('set-cookie')) ck = r.headers.get('set-cookie').split(';')[0]; return { status: r.status, body: await r.json() }; }; };
  const admin = client(), op = client();
  assert.equal((await op('drivers')).status, 401);
  await admin('setup', { username: 'boss', name: 'Boss', password: 'rahsia123' }); await admin('users', { username: 'ali', name: 'Ali', role: 'operator', password: 'rahsia123' }); await op('login', { username: 'ali', password: 'rahsia123' });
  const d = (await op('driver', { name: '  Ali   Bakar ', weight: '71.46' })).body; assert.deepEqual([d.name, d.weight, d.history[0].by], ['Ali Bakar', 71.5, 'Ali']);
  assert.equal((await op('driver', { id: d.id, weight: 720 })).status, 400);
  assert.equal((await op('driver', { id: d.id, weight: 90 })).body.code, 'jump');
  assert.equal((await op('driver', { id: d.id, weight: 90, confirm: true })).body.weight, 90);
  assert.equal((await op('driver', { id: d.id, active: false })).status, 400);
  assert.equal((await admin('driver', { id: d.id, name: 'Ali B', party: 'Kuari' })).body.party, 'Kuari');
  assert.equal((await op('driver', { id: 99, weight: 70 })).status, 404);
});
