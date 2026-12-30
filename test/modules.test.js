'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Store } = require('../src/db');
const { createApp } = require('../src/server');
const { fromText, near } = require('../src/plate');
const { pack, unpack } = require('../src/cloud');
const { relay, relayOk } = require('../src/web');

const dirOf = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbm-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tmp = (t) => { const s = new Store(dirOf(t)); t.after(() => { try { s.db.close(); } catch { /* sudah tutup */ } }); return s; };
const A = { name: 'Mira', username: 'mira', role: 'admin' }, O = { name: 'Ali', username: 'ali', role: 'operator' };
const F = (x) => ({ vehicle: 'lori', type: 'receive', plate: 'WAB1', party: 'Kuari Maju', product: 'Pasir', driver: '', do_no: '', remarks: '', ...x });
const W = (value, scale = 1) => ({ value, source: 'serial', scale });
const OUT = { do_no: '', remarks: '', driver: '' };
const trip = (s, x, a, b, ok) => s.weighOut(s.weighIn(F(x), W(a), O, undefined, ok).id, OUT, W(b), O, ok);
const code = (c) => (e) => e.code === c;
const today = () => new Date().toLocaleDateString('sv-SE');
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
async function listen(t, handler) {
  const s = http.createServer(async (q, r) => { const b = []; for await (const c of q) b.push(c); handler(q, r, Buffer.concat(b)); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.close(); s.closeAllConnections(); }); return `http://127.0.0.1:${s.address().port}`;
}
async function start(t, dir = dirOf(t)) {
  const app = createApp({ dir }); let open = true; await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const close = () => { if (open) { open = false; app.close(); } }; t.after(close);
  const base = `http://127.0.0.1:${app.server.address().port}/api/`;
  const client = () => { let ck = ''; return async (url, body, how = 'json') => { const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: body && JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; return { status: r.status, body: how === 'json' ? await r.json() : Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') }; }; };
  const admin = client(), op = client();
  await admin('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' });
  await admin('users', { username: 'ali', name: 'Ali', role: 'operator', password: 'rahsia123' }); await op('login', { username: 'ali', password: 'rahsia123' });
  return { app, base, admin, op, close, dir };
}
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('masa tamat: ' + fn); await new Promise((r) => setTimeout(r, 60)); } };
// Letak lori terus pada berat ini tanpa animasi simulator
const drive = (app, id, w) => { const { reader } = app.units.get(id); reader.simulate(w); reader.link.now = w; return until(() => ['ready', 'locked', 'low'].includes(app.units.get(id).snapshot().status) && app.units.get(id).snapshot().value === w); };

test('had muatan: had lori diutamakan, amaran, dan hanya admin boleh lepaskan', (t) => {
  const s = tmp(t); s.rules.limits = { lori: 40000 };
  assert.throws(() => s.weighIn(F(), W(41500), O), (e) => e.code === 'heavy' && e.message === 'WAB1 weighs 41,500 kg, 1,500 kg over its limit of 40,000 kg.');
  assert.equal(s.weighIn(F(), W(41500), O, undefined, true).over_by, 1500);
  s.weighOut(1, OUT, W(12000), O);
  const l = s.lorries()[0]; s.saveLorry({ id: l.id, vehicle: 'lori', party: '', tare: null, max_gross: 30000 }, A);
  const x = s.weighIn(F({ type: 'dispatch' }), W(12000), O);
  s.rules.overAdmin = true;
  assert.throws(() => s.weighOut(x.id, OUT, W(31000), O, true), code('heavy_stop'));
  assert.equal(s.ticket(x.id).status, 'open'); assert.equal(s.ticket(x.id).over_by, null);
  assert.throws(() => s.weighOut(x.id, OUT, W(31000), A), code('heavy'));
  assert.equal(s.weighOut(x.id, OUT, W(31000), A, true).over_by, 1000);
});

test('pesanan: baki, amaran lebih, salah syarikat, batal memulangkan baki, dan kontena', (t) => {
  const s = tmp(t), o = s.saveOrder({ no: 'PO-1', type: 'receive', party: 'Kuari Maju', product: 'Pasir', qty: 40000, price: null, notes: '' }, A);
  const a = trip(s, { order_id: o.id, party: '', product: '' }, 32000, 12000);
  assert.deepEqual([a.party, a.product, a.net], ['Kuari Maju', 'Pasir', 20000]);
  assert.deepEqual([s.order(o.id).done, s.order(o.id).left, s.order(o.id).loads], [20000, 20000, 1]);
  assert.throws(() => s.weighIn(F({ order_id: o.id, party: 'Lain' }), W(33000), O), (e) => e.code === 'order' && e.message === 'Order PO-1 is for Kuari Maju.');
  assert.throws(() => s.weighIn(F({ order_id: o.id, type: 'dispatch' }), W(12000), O), code('order_type'));
  const b = s.weighIn(F({ order_id: o.id }), W(33000), O);
  assert.throws(() => s.weighOut(b.id, OUT, W(12000), O), (e) => e.code === 'order' && e.message === 'This load takes order PO-1 to 41,000 kg, 1,000 kg more than the 40,000 kg ordered.');
  s.weighOut(b.id, OUT, W(12000), O, true); assert.equal(s.order(o.id).left, -1000);
  assert.throws(() => s.saveOrder({ id: o.id, remove: true }, A), code('in_use'));
  s.voidTicket(b.id, 'salah lori', A); assert.equal(s.order(o.id).left, 20000);
  // Kontena berisi masuk, ditinggalkan, lori keluar: barang dikira pada kontena apabila berat kosongnya diketahui
  const u = (state) => [{ kind: 'container', number: 'CSQU3054383', state, product: 'Pasir' }];
  const v = s.weighContainer({ ...F({ order_id: o.id, plate: 'KON1' }), units: u('full') }, W(30000), O, { limit: 100 });
  s.weighContainer({ ...F({ id: v.id, plate: 'KON1' }), units: [] }, W(8000), O, { limit: 100 });
  s.updateBox(v.boxes[0].id, { empty: 2000 }, A);
  assert.equal(s.order(o.id).done, 40000);
  s.saveOrder({ id: o.id, status: 'closed' }, A);
  assert.throws(() => s.weighIn(F({ order_id: o.id }), W(33000), O), code('order_closed'));
  // Tukar pesanan melalui pembetulan
  const p = s.saveOrder({ no: 'PO-2', type: 'receive', party: '', product: '', qty: 1e6, price: 50, notes: '' }, A);
  s.editTicket(a.id, { plate: 'WAB1', party: 'Kuari Maju', product: 'Pasir', type: 'receive', do_no: '', remarks: '', reason: 'salah PO', boxes: [], order_id: p.id }, A);
  assert.equal(s.order(p.id).done, 20000); assert.deepEqual(s.edits(a.id)[0].changes.order, ['PO-1', 'PO-2']);
});

test('giliran: slot penuh, sampai, panggil, masuk dan batal tiket', (t) => {
  const s = tmp(t); s.rules.slotMax = 1;
  const B = (plate, x) => ({ plate, vehicle: 'lori', type: 'receive', party: 'Kuari Maju', product: 'Pasir', driver: '', notes: '', order_id: null, site: '', day: today(), time: '09:10', ...x });
  const a = s.saveBooking(B('AAA1'), O);
  assert.throws(() => s.saveBooking(B('AAA1'), O), code('exists'));
  assert.throws(() => s.saveBooking(B('BBB2', { time: '09:29' }), O), code('full'));
  s.saveBooking({ ...B('BBB2', { time: '09:29' }), confirm: true }, O); s.saveBooking(B('CCC3', { time: '09:30' }), O);
  s.moveBooking(a.id, 'arrived', O); const w = s.saveBooking({ ...B('DDD4', { time: '' }), arrived: true }, O);
  assert.deepEqual(s.bookings({}).map((b) => [b.plate, b.no, b.status]), [['AAA1', 1, 'waiting'], ['DDD4', 2, 'waiting']]);
  s.moveBooking(w.id, 'call', O); assert.equal(s.waitingFor('DDD4').status, 'called');
  const k = s.weighIn(F({ plate: 'DDD4' }), W(30000), O);
  assert.equal(s.bookings({ id: w.id })[0].status, 'in'); assert.throws(() => s.moveBooking(w.id, 'cancel', O), code('not_open'));
  s.voidTicket(k.id, 'salah timbang', A); assert.equal(s.bookings({ id: w.id })[0].status, 'waiting');
  const k2 = s.weighIn(F({ plate: 'DDD4' }), W(30000), O); s.weighOut(k2.id, OUT, W(12000), O);
  assert.equal(s.bookings({ id: w.id })[0].status, 'done');
});

test('harga dan invois: harga khusus, cukai, sekali sahaja, dan tiket terkunci', (t) => {
  const s = tmp(t), day0 = new Date().setHours(0, 0, 0, 0), all = { from: day0, to: day0 + 864e5 };
  const P = (x) => s.savePrice({ type: 'dispatch', product: 'Pasir', party: '', price: 40, since: day0, ...x }, A);
  P({ price: 35, since: day0 - 864e5 }); P(); P({ party: 'Bina Jaya', price: 38.55 }); assert.throws(() => P(), code('exists'));
  const a = trip(s, { type: 'dispatch', party: 'Bina Jaya' }, 12000, 32330), b = trip(s, { type: 'dispatch', party: 'Lain' }, 12000, 22000);
  trip(s, { type: 'dispatch', party: 'Bina Jaya', product: 'Batu' }, 12000, 22000); trip(s, {}, 30000, 12000);
  const f = { type: 'dispatch', party: 'Bina Jaya', ...all }, extra = { due: null, notes: '', tax_name: 'SST', tax_rate: 6, currency: 'RM' };
  assert.deepEqual(s.unbilled(f).map((x) => [x.party, x.count, x.amount, x.missing]), [['Bina Jaya', 2, 783.72, 1], ['Lain', 1, 400, 0]]);
  assert.throws(() => s.issue({ ...f, ...extra }, A), (e) => e.code === 'no_price' && e.message === 'Set a price for Batu first');
  P({ product: 'Batu', price: 10 });
  const v = s.issue({ ...f, ...extra }, A), year = new Date().getFullYear();
  assert.deepEqual([v.no, v.subtotal, v.tax, v.total, v.lines.length, v.net], [`INV-${year}-0001`, 883.72, 53.02, 936.74, 2, 30330]);
  assert.throws(() => s.issue({ ...f, ...extra }, A), code('empty'));
  assert.throws(() => s.voidTicket(a.id, 'salah timbang', A), (e) => e.code === 'invoiced' && e.message.includes(v.no));
  assert.throws(() => s.editTicket(a.id, { plate: 'WAB1', party: 'X Y', product: 'Pasir', type: 'dispatch', do_no: '', remarks: '', reason: 'salah nama', boxes: [] }, A), code('invoiced'));
  P({ price: 99, party: 'Bina Jaya', since: day0 + 1 }); assert.equal(s.invoice(v.id).total, 936.74); // invois lama tidak berubah
  assert.equal(s.markInvoice(v.id, 'paid', '', A).status, 'paid'); assert.throws(() => s.markInvoice(v.id, 'void', 'salah harga', A), code('has_payment')); s.markInvoice(v.id, 'unpaid', '', A); s.markInvoice(v.id, 'void', 'salah harga', A);
  assert.equal(s.billable(f).length, 2); assert.equal(s.issue({ ...f, ...extra }, A).no, `INV-${year}-0002`);
  assert.equal(s.ticket(b.id).status, 'closed'); s.voidTicket(b.id, 'salah timbang', A);
  assert.equal(s.issue({ ...f, type: 'receive', party: 'Kuari Maju', ...extra, skip: [] , ...(P({ type: 'receive', price: 20 }), {}) }, A).no, `PS-${year}-0001`);
  // Tukar nama syarikat: harga ikut, invois lama kekal
  const id = s.names('party').find((x) => x.name === 'Bina Jaya').id; s.saveName('party', { id, name: 'Bina Jaya Baru', confirm: true }, A);
  assert.equal(s.prices().filter((p) => p.party === 'Bina Jaya Baru').length, 2); assert.equal(s.invoice(v.id).party, 'Bina Jaya');
});

test('database versi 1.2 dinaik taraf: signal menjadi weighbridge pertama, tiket kekal', (t) => {
  const d = dirOf(t); { const s = new Store(d); trip(s, {}, 30000, 12000); s.setKv('config', { company: 'Ujian', source: 'tcp', tcpHost: '10.0.0.9', tolerance: 20 }); s.db.close(); }
  const db = new DatabaseSync(path.join(d, 'weighbridge.db')); // buang apa yang belum wujud dalam 1.2
  for (const x of ['scales', 'orders', 'bookings', 'photos', 'prices', 'invoice_lines', 'invoices', 'api_keys', 'jobs']) db.exec(`DROP TABLE ${x}`);
  db.exec('DROP INDEX tickets_order'); for (const [a, b] of [['tickets', 'in_scale'], ['tickets', 'out_scale'], ['tickets', 'order_id'], ['tickets', 'do_weight'], ['tickets', 'over_by'], ['weighings', 'scale'], ['lorries', 'max_gross'], ['parties', 'address'], ['parties', 'phone'], ['parties', 'email']]) db.exec(`ALTER TABLE ${a} DROP COLUMN ${b}`);
  db.close();
  const s = new Store(d); t.after(() => s.db.close());
  assert.deepEqual([s.scales().length, s.scale(1).config.source, s.scale(1).config.tcpHost, s.scale(1).config.tolerance], [1, 'tcp', '10.0.0.9', 20]);
  assert.deepEqual([s.ticket(1).net, s.ticket(1).in_scale, s.config().company], [18000, 1, 'Ujian']);
});

test('plat: format kamera dan padanan hampir sama', () => {
  assert.equal(fromText('<EventNotificationAlert><ANPR><licensePlate>wxy 1234</licensePlate></ANPR>'), 'WXY1234');
  assert.equal(fromText('{"Picture":{"Plate":{"PlateNumber":"JQK-8821"}}}'), 'JQK8821'); assert.equal(fromText('a=1&plate=VCD%205521'), 'VCD5521');
  assert.equal(fromText('{"plate":"unknown"}'), null); assert.equal(fromText('tiada'), null);
  assert.ok(near('WXY1234', 'WXY1Z34')); assert.ok(near('WXY1234', 'WXY123')); assert.ok(!near('WXY1234', 'WXY1234')); assert.ok(!near('WXY1234', 'WXV1284'));
});

test('palang: HTTP dan Modbus, arahan tidak sah ditolak', async (t) => {
  const got = [], srv = net.createServer((c) => c.on('data', (b) => { got.push(b.subarray(6).toString('hex')); c.write(b); }));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  await relay(`modbus://127.0.0.1:${srv.address().port}/1/3/on`, {}); await relay(`modbus://127.0.0.1:${srv.address().port}/1/3/off`, {});
  assert.deepEqual(got, ['01050003ff00', '010500030000']);
  for (const x of ['http://10.0.0.2/on', 'POST https://a.b/x?y=1', 'modbus://10.0.0.2/1/0/pulse']) assert.ok(relayOk(x), x);
  for (const x of ['file:///etc/passwd', 'http://u:p@10.0.0.2/', 'modbus://10.0.0.2/1/0/x', 'modbus://10.0.0.2/300/0/on', 'rm -rf']) assert.ok(!relayOk(x), x);
});

test('backup luar: disulitkan, dipulihkan, dan kata laluan salah ditolak', async () => {
  const data = crypto.randomBytes(5000);
  assert.deepEqual(unpack(await pack(data, '')), data); const z = await pack(data, 'rahsia');
  assert.deepEqual(unpack(z, 'rahsia'), data); assert.throws(() => unpack(z, 'salah'), /password is wrong/); assert.throws(() => unpack(z), /encrypted/);
});

test('dua weighbridge serentak, kamera Digest, plat, lampu dan skrin luar', { timeout: 50000 }, async (t) => {
  const { app, admin, op, base } = await start(t), calls = [], reads = []; let down = false;
  const cam = await listen(t, (q, r) => {
    if (down) { r.writeHead(500); return r.end(); }
    const a = q.headers.authorization || '', g = (k) => new RegExp(`${k}="?([^",]+)`).exec(a)?.[1], h = (s) => crypto.createHash('md5').update(s).digest('hex');
    if (g('response') !== h(`${h('admin:cam:s3cret')}:n1:${g('nc')}:${g('cnonce')}:auth:${h('GET:/snap?ch=1')}`)) { r.writeHead(401, { 'WWW-Authenticate': 'Digest realm="cam", nonce="n1", qop="auth"' }); return r.end(); }
    r.writeHead(200, { 'Content-Type': 'image/jpeg' }); r.end(JPG);
  });
  const anpr = await listen(t, (q, r, b) => { reads.push([q.headers.authorization, b.includes(JPG)]); r.end(JSON.stringify({ results: [{ plate: 'wab1', score: 0.9 }] })); });
  const box = await listen(t, (q, r) => { calls.push(q.url); r.end('ok'); });
  assert.equal((await op('scale', { name: 'X1' })).status, 403);
  const two = (await admin('scale', { name: 'Gate B', site: 'Klang', prefix: 'KL' })).body;
  for (const scale of [1, two.id]) assert.equal((await admin('config', { scale, stableMs: 1000 })).status, 200);
  assert.equal((await admin('config', { plateUrl: anpr, plateToken: 'tok-rahsia' })).status, 200);
  const setup = await admin('scale', { id: 1, cameras: [{ name: 'Depan', url: cam + '/snap?ch=1', user: 'admin', pass: 's3cret', plate: true }], io: { free: box + '/green', busy: box + '/red', done: box + '/exit', open: box + '/open' } });
  assert.equal(setup.status, 200); assert.ok(!JSON.stringify(setup.body).includes('s3cret')); assert.equal(setup.body.cameras[0].has, true);
  assert.match((await admin('camera-test', { scale: 1, index: 0 })).body.image, /^data:image\/jpeg/);
  await Promise.all([drive(app, 1, 30000), drive(app, two.id, 25000)]);
  await until(() => app.units.get(1).seen); assert.deepEqual(reads[0], ['Token tok-rahsia', true]); assert.equal(app.units.get(1).snapshot().plate.text, 'WAB1');
  const go = (scale, plate, seen, x) => op('weigh-in', { ...F({ plate }), scale, seen, ...x });
  assert.equal((await go(two.id, 'KLG9', 30000)).status, 409); // berat weighbridge lain ditolak
  const [a, b] = await Promise.all([go(1, 'WAB1', 30000), go(two.id, 'KLG9', 25000)]);
  assert.deepEqual([a.status, a.body.in_scale, b.status, b.body.in_scale], [200, 1, 200, two.id]);
  assert.match(a.body.ticket_no, /^WB/); assert.match(b.body.ticket_no, /^KL/);
  assert.equal(app.units.get(1).snapshot().status, 'locked'); assert.equal(app.units.get(two.id).snapshot().status, 'locked');
  // Skrin luar hanya dengan kuncinya
  assert.equal((await fetch(base + 'display?key=salah')).status, 403);
  const s = await fetch(`${base}display?key=${setup.body.display_key}`), first = JSON.parse(new TextDecoder().decode((await s.body.getReader().read()).value).slice(6));
  assert.deepEqual([first.status, first.plate, first.value], ['locked', 'WAB1', 30000]);
  const pic = await until(async () => (await op('ticket?id=' + a.body.id)).body.photos[0]); assert.equal(pic.stage, 'in');
  const img = await op('photo?id=' + pic.id, null, 'raw'); assert.equal(img.type, 'image/jpeg'); assert.deepEqual(img.body, JPG); assert.equal((await fetch(base + 'photo?id=1')).status, 401);
  assert.equal((await op('barrier', { scale: 1 })).status, 200); await until(() => calls.includes('/exit')); assert.ok(calls.indexOf('/red') < calls.indexOf('/exit') && calls.includes('/open'));
  await drive(app, 1, 0); await until(() => calls.at(-1) === '/green');
  // Kamera rosak tidak menghalang timbangan
  down = true; await drive(app, 1, 12000); const o = await op('weigh-out', { id: a.body.id, scale: 1, seen: 12000 }); assert.deepEqual([o.status, o.body.net], [200, 18000]);
  await until(() => app.units.get(1).snapshot().trouble);
  // Kamera ANPR menghantar plat sendiri
  const push = (key, p) => fetch(`${base}plate-event?key=${key}`, { method: 'POST', body: `<licensePlate>${p}</licensePlate>` });
  assert.equal((await push('salah', 'KLG9')).status, 403); await drive(app, two.id, 0); assert.equal((await push(two.plate_key, 'KLG8')).status, 200); await until(() => app.units.get(two.id).seen); assert.deepEqual([app.units.get(two.id).seen.text, app.units.get(two.id).seen.near], ['KLG8', 'KLG9']);
  assert.equal((await admin('scale', { id: two.id, active: false })).status, 409); // lorinya masih di dalam
  assert.equal((await op('summary?days=7&at=site:Klang')).body.inside, 1); assert.equal((await op(`tickets?from=${today()}&to=${today()}&at=1`)).body.total, 1);
  // Kata laluan kamera tidak ikut ke alamat lain
  const moved = await admin('scale', { id: 1, cameras: [{ name: 'Depan', url: 'http://10.9.9.9/x', user: 'admin', pass: '' }] }); assert.equal(moved.body.cameras[0].has, false);
});

test('rahsia, API, webhook, emel, PDF dan backup luar', { timeout: 50000 }, async (t) => {
  const { app, admin, op, base, dir } = await start(t), hooks = [], puts = []; let fail = 1;
  const other = await listen(t, (q, r, b) => { if (q.method === 'PUT') { puts.push([q.url, b]); return r.end(); } if (fail-- > 0) { r.writeHead(503); return r.end(); } hooks.push([q.headers['x-docknet-signature'], b.toString()]); r.end(); });
  const mails = []; const smtp = net.createServer((c) => { let data = false, buf = ''; c.write('220 x\r\n'); c.on('data', (d) => { buf += d; if (data) { if (buf.includes('\r\n.\r\n')) { mails.push(buf); buf = ''; data = false; c.write('250 ok\r\n'); } return; } for (const l of buf.split('\r\n').slice(0, -1)) { if (/^DATA/.test(l)) { data = true; c.write('354 go\r\n'); } else c.write(/^QUIT/.test(l) ? '221 bye\r\n' : '250 ok\r\n'); } buf = ''; }); c.on('error', () => {}); });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r)); t.after(() => smtp.close());
  assert.equal((await admin('config', { stableMs: 1000, hookUrl: other + '/hook', hookSecret: 'kunci-hook', smtpHost: '127.0.0.1', smtpPort: smtp.address().port, mailFrom: 'slip@example.com', mailSlips: true, cloud: 'webdav', cloudUrl: other, cloudPath: 'dn', cloudUser: 'u', cloudPass: 'pw-awan', backupPass: 'pw-backup' })).status, 200);
  const cfg = await admin('config'), hist = await admin(`audit?from=${today()}&to=${today()}`); for (const x of ['kunci-hook', 'pw-awan', 'pw-backup']) { assert.ok(!JSON.stringify(cfg.body).includes(x)); assert.ok(!JSON.stringify(hist.body).includes(x)); }
  assert.deepEqual([cfg.body.has.cloudPass, cfg.body.has.smtpPass], [true, false]); assert.equal((await op('config')).status, 403);
  await admin('config', { company: 'Ujian Sdn' }); assert.equal(app.store.config().cloudPass, 'pw-awan'); // kosong = kekal
  await admin('name', { kind: 'party', name: 'Kuari Maju', address: 'Lot 1', phone: '012', email: 'beli@example.com' });
  await drive(app, 1, 30000); const a = await op('weigh-in', { ...F({ do_weight: 18100 }), seen: 30000 }); assert.equal(a.status, 200);
  await drive(app, 1, 0); await drive(app, 1, 12000); assert.equal((await op('weigh-out', { id: a.body.id, seen: 12000 })).body.net, 18000);
  await until(() => mails.length); assert.match(mails[0], /To: beli@example\.com/); assert.match(mails[0], /application\/pdf/);
  const j = await until(() => app.store.get("SELECT * FROM jobs WHERE kind='hook' AND tries=1")); assert.match(j.error, /503/);
  await admin('job-retry', { id: j.id }); const [sig, raw] = await until(() => hooks[0]);
  assert.equal(sig, 'sha256=' + crypto.createHmac('sha256', 'kunci-hook').update(raw).digest('hex')); const ev = JSON.parse(raw); assert.deepEqual([ev.event, ev.data.net_kg, ev.data.do_weight_kg], ['ticket.completed', 18000, 18100]);
  // Kunci API
  const r = (await admin('key', { name: 'Akaun', scope: 'read' })).body.key, w = (await admin('key', { name: 'ERP', scope: 'write' })).body.key; assert.ok(!JSON.stringify((await admin('keys')).body).includes(r));
  const v1 = async (key, p, b) => { const x = await fetch(`${base}v1/${p}`, { method: b ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: x.status, body: await x.json() }; };
  assert.equal((await v1('dn_salah', 'tickets')).status, 401); assert.equal((await fetch(base + 'config', { headers: { Authorization: `Bearer ${w}` } })).status, 401); // kunci API tidak membuka laluan lain
  const list = await v1(r, 'tickets?status=completed'); assert.deepEqual([list.body.data.length, list.body.data[0].purpose], [1, 'delivery']); assert.equal((await v1(r, 'tickets?after_id=1')).body.data.length, 0);
  const order = { no: 'SO-9', purpose: 'collection', company: 'Bina Jaya', product: 'Batu', quantity_kg: 50000, price_per_tonne: 30 };
  assert.equal((await v1(r, 'orders', order)).status, 403); assert.equal((await v1(w, 'orders', order)).body.balance_kg, 50000); assert.equal((await v1(w, 'orders', { ...order, quantity_kg: 60000 })).body.balance_kg, 60000);
  assert.equal((await v1(w, 'bookings', { plate: 'jqk 1', day: today(), time: '10:00', purpose: 'collection', order_no: 'SO-9' })).body.plate, 'JQK1'); assert.equal((await v1(r, 'weighbridges')).body.data[0].status, 'recorded');
  // PDF, invois dan kebenaran
  const isPdf = (x) => { assert.equal(x.type, 'application/pdf'); assert.equal(x.body.subarray(0, 5).toString(), '%PDF-'); };
  isPdf(await op('pdf-slip?id=1&lang=ms', null, 'raw')); isPdf(await op(`pdf-report?from=${today()}&to=${today()}`, null, 'raw')); assert.equal((await op('invoices')).status, 403); assert.equal((await op('prices')).status, 403);
  await admin('price', { type: 'receive', product: 'Pasir', party: '', price: 20, since: today() }); const inv = await admin('invoice', { type: 'receive', party: 'Kuari Maju', from: today(), to: today() }); assert.equal(inv.body.total, 360);
  isPdf(await admin(`pdf-invoice?id=${inv.body.id}`, null, 'raw')); assert.equal((await op('send', { kind: 'invoice', id: inv.body.id, to: 'a@b.co' })).status, 400); assert.equal((await op('pdf-invoice?id=1')).status, 403);
  assert.equal((await op('send', { kind: 'slip', id: 1, to: 'a@b.co' })).status, 200);
  // Backup dihantar, disulitkan dan boleh dipulihkan
  assert.equal((await admin('backup', {})).status, 200); const [url, z] = puts.at(-1); assert.match(url, /^\/dn\/docknet-[0-9a-f]{6}-\d{8}\.db\.gz\.enc$/);
  fs.writeFileSync(path.join(dir, 'x.db'), unpack(z, 'pw-backup')); const db = new DatabaseSync(path.join(dir, 'x.db')); assert.equal(db.prepare('SELECT net FROM tickets').get().net, 18000); db.close();
  // Tukar alamat servis: kata laluan lama tidak ikut
  await admin('config', { cloudUrl: 'http://10.9.9.9', hookUrl: '' }); assert.deepEqual([app.store.config().cloudPass, app.store.config().hookSecret, app.store.config().backupPass], ['', '', 'pw-backup']);
});

test('invois kedua masih nampak muatan baharu, dan muatan lama tidak dikira dua kali', (t) => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'wbi-'))); t.after(() => { s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });
  const O2 = { name: 'Ali', username: 'ali', role: 'admin' }, w = (value) => ({ value, source: 'serial', scale: 1 }), f = { type: 'dispatch', party: 'Bina Jaya', from: Date.now() - 1e6, to: Date.now() + 1e6 };
  const load = (plate) => s.weighOut(s.weighIn({ vehicle: 'lori', type: 'dispatch', plate, party: 'Bina Jaya', product: 'Pasir', driver: '', do_no: '', remarks: '' }, w(12000), O2).id, { do_no: '', remarks: '', driver: '' }, w(30000), O2).id;
  s.savePrice({ type: 'dispatch', product: 'Pasir', party: '', price: 30, since: 0 }, O2); const issue = () => s.issue({ ...f, due: null, notes: '', tax_name: '', tax_rate: 0, currency: 'RM' }, O2);
  load('WAB1'); issue(); const b = load('WAB2'), c = load('WAB3'); assert.deepEqual(s.billable(f).map((r) => r.ticket_id), [b, c]); assert.equal(issue().lines.length, 2); assert.equal(s.billable(f).length, 0);
});

test('dua DockNet dalam satu folder backup tidak menimpa salinan masing-masing', (t) => {
  const { trim, nameOf } = require('../src/cloud'), to = fs.mkdtempSync(path.join(os.tmpdir(), 'wbd-')); t.after(() => fs.rmSync(to, { recursive: true, force: true }));
  const c = { cloud: 'folder', cloudFolder: to }, days = Array.from({ length: 35 }, (_, i) => String(20260101 + i)); for (const id of ['aaaaaa', 'bbbbbb']) for (const d of days) fs.writeFileSync(path.join(to, nameOf(d, '', id)), id);
  assert.equal(fs.readdirSync(to).length, 70); trim(c, 'aaaaaa'); const left = fs.readdirSync(to); assert.equal(left.filter((f) => f.includes('aaaaaa')).length, 30); assert.equal(left.filter((f) => f.includes('bbbbbb')).length, 35);
  const a = new Store(fs.mkdtempSync(path.join(to, 'a-'))), b = new Store(fs.mkdtempSync(path.join(to, 'b-'))); assert.match(a.ownId(), /^[0-9a-f]{6}$/); assert.equal(a.ownId(), a.ownId()); assert.notEqual(a.ownId(), b.ownId()); a.db.close(); b.db.close();
});
test('dua backup serentak tidak berebut fail yang sama', { timeout: 30000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbc-')), to = fs.mkdtempSync(path.join(os.tmpdir(), 'wbc-')), app = createApp({ dir }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); for (const d of [dir, to]) fs.rmSync(d, { recursive: true, force: true }); });
  let ck = ''; const api = async (u, body) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; return r.status; };
  await api('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' }); assert.equal(await api('config', { cloud: 'folder', cloudFolder: to }), 200);
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => api('backup', {}))), Array(6).fill(200)); assert.deepEqual(fs.readdirSync(to).filter((f) => f.endsWith('.part')), []); assert.ok(fs.readdirSync(to).some((f) => /\.db\.gz$/.test(f)));
});
