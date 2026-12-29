'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../src/server');
const { Store } = require('../src/db');
const makeHub = require('../src/hub');
const makePhotos = require('../src/photos');

const A = { name: 'Mira', username: 'mira', role: 'admin' }, O = { name: 'Ali', username: 'ali', role: 'operator' };
const F = (x) => ({ vehicle: 'lori', type: 'receive', plate: 'WAB1', party: 'Kuari Maju', product: 'Pasir', driver: '', do_no: '', remarks: '', ...x });
const W = (value) => ({ value, source: 'serial', scale: 1 }), OUT = { do_no: '', remarks: '', driver: '' };
const trip = (s, x, a, b) => s.weighOut(s.weighIn(F(x), W(a), O).id, OUT, W(b), O);
const dirOf = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbs-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const today = () => new Date().toLocaleDateString('sv-SE');
const until = async (fn, ms = 9000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('masa tamat: ' + fn); await new Promise((r) => setTimeout(r, 60)); } };
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(900, 7)]);
async function start(t) {
  const app = createApp({ dir: dirOf(t) }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`; let ck = '';
  const admin = async (url, body, how) => { const r = await fetch(`${base}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: body && JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; return { status: r.status, body: how ? await r.text() : await r.json() }; };
  await admin('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' }); return { app, admin, base, s: app.store };
}

test('tapak menghantar ke ibu pejabat: kunci, terputus, pembetulan, kontena, dan kunci berkembar', { timeout: 50000 }, async (t) => {
  const head = await start(t), site = await start(t);
  trip(site.s, {}, 30000, 12000);
  assert.equal((await head.admin('sites')).status, 409); assert.equal((await fetch(head.base + '/api/hub', { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await head.admin('config', { hubRole: 'head', hubLists: true })).status, 200);
  const made = (await head.admin('site', { name: 'Klang' })).body; assert.match(made.key, /^ds_/); assert.ok(!JSON.stringify((await head.admin('sites')).body).includes(made.key));
  assert.equal((await fetch(head.base + '/api/hub', { method: 'POST', body: '{}' })).status, 401);
  head.s.savePrice({ type: 'dispatch', product: 'Batu', party: '', price: 33, since: 0 }, A); head.s.saveName('party', { name: 'Bina Jaya', contact: { address: 'Lot 9', phone: '03', email: 'a@b.co' } }, A);
  assert.equal((await site.admin('config', { hubRole: 'site', hubUrl: head.base })).status, 400); // tiada kunci
  assert.equal((await site.admin('config', { hubRole: 'site', hubUrl: head.base + '/', hubKey: made.key })).status, 200);
  const all = () => head.s.siteTickets({ from: 0, to: 1e15 });
  await until(() => all().total === 1); assert.equal(all().received, 18000); assert.equal(all().rows[0].site, 'Klang');
  // Senarai dan harga ibu pejabat sampai, dan harganya dikunci di tapak
  await until(() => site.s.prices().length); assert.equal(site.s.priceOf('dispatch', 'Batu', 'Sesiapa', Date.now()), 33); assert.equal(site.s.get("SELECT address FROM parties WHERE name='Bina Jaya'").address, 'Lot 9');
  assert.throws(() => site.s.savePrice({ id: site.s.prices()[0].id, remove: true }, A), (e) => e.code === 'hub');
  // Pembetulan dan pembatalan di tapak sampai juga
  site.s.editTicket(1, { plate: 'WAB1', party: 'Kuari Baru', product: 'Pasir', type: 'receive', do_no: '', remarks: '', reason: 'salah nama', boxes: [] }, A); await until(() => all().rows[0].party === 'Kuari Baru', 15000);
  site.s.voidTicket(1, 'salah rekod', A);
  const c = site.s.weighContainer({ plate: 'JQK1', party: 'Bina Jaya', driver: '', do_no: '', remarks: '', units: [{ kind: 'container', number: 'ABCU1234567', size: '', state: 'empty', product: '' }] }, W(20000), O, { confirm: true, limit: 100 });
  site.s.weighContainer({ id: c.id, plate: 'JQK1', driver: '', do_no: '', remarks: '', units: [] }, W(16000), O, { confirm: true, limit: 100 });
  await until(() => all().rows.find((r) => r.id === 1).status === 'void' && head.s.siteBoxes('', null).length === 1, 15000); assert.equal(all().received, 0);
  assert.equal(head.s.siteTicket(made.id, c.id).boxes[0].number, 'ABCU1234567'); assert.equal(head.s.sites(7).yard, 1);
  const one = (await head.admin('sites')).body.sites.find((x) => x.name === 'Klang'); assert.equal(one.scales.length, 1); assert.ok(Date.now() - one.seen_at < 20000);
  assert.match((await head.admin(`export-sites?from=${today()}&to=${today()}`, null, true)).body, /Klang.*JQK1/);
  // Kunci yang sama pada DockNet lain ditolak
  const twin = await start(t); await twin.admin('config', { hubRole: 'site', hubUrl: head.base, hubKey: made.key }); await until(async () => /already used/.test((await twin.admin('hub')).body.error || ''));
  // Kunci baharu: kunci lama terus tidak berfungsi
  const again = (await head.admin('site', { id: made.id, renew: true })).body; await until(async () => /rejected/.test((await site.admin('hub')).body.error || ''), 15000);
  await site.admin('config', { hubKey: again.key }); await until(async () => !(await site.admin('hub')).body.error && !(await site.admin('hub')).body.waiting); assert.equal(all().total, 2);
  const cfg = JSON.stringify((await site.admin('config')).body); assert.ok(!cfg.includes(again.key)); assert.ok(cfg.includes('"hubKey":true'));
  await site.admin('config', { hubUrl: 'http://10.9.9.9' }); assert.equal(site.s.config().hubKey, again.key); // tanpa kunci baharu, tetapan ditolak
  await site.admin('config', { hubRole: 'off' }); assert.equal(site.s.hubWaiting(), 0); trip(site.s, { plate: 'WAB2' }, 30000, 12000); assert.equal(site.s.hubWaiting(), 0); assert.equal(site.s.prices()[0].hub, 0);
  assert.equal((await head.admin('site', { id: made.id, remove: true })).status, 200); assert.equal(all().total, 0);
});

test('baris yang berubah semasa penghantaran dihantar semula; data tapak yang rosak ditolak', (t) => {
  const s = new Store(dirOf(t)); t.after(() => s.db.close()); trip(s, {}, 30000, 12000); s.hubAll();
  const rows = s.hubRows(); assert.equal(rows.length, 1); s.run("UPDATE tickets SET remarks='baru' WHERE id=1"); s.hubSent(rows, true); assert.equal(s.hubWaiting(), 1); assert.equal(s.kv('hub_reset'), null);
  const { id } = s.saveSite({ name: 'Ipoh' }, A), site = s.siteRow(id), send = (x) => s.hubTakeRows(site, { install: 'x', rows: [], ...x });
  for (const bad of [{ rows: [{ kind: 'z', id: 1, d: {} }] }, { rows: [{ kind: 't', id: '1;DROP', d: {} }] }, { rows: 5 }, { install: '' }]) assert.throws(() => send(bad), (e) => e.code === 'invalid');
  send({ rows: [{ kind: 't', id: 1, d: { status: 'jahat', plate: 'A'.repeat(99), in_at: 1, net: 'abc' } }], scales: [{ name: 'G', status: 'ready', value: 9 }] });
  const r = s.siteTicket(id, 1); assert.deepEqual([r.status, r.plate.length, r.net], ['open', 20, null]);
});

test('gambar disalin ke tempat backup, dicuba semula, disulitkan dan diambil semula', { timeout: 40000 }, async (t) => {
  const files = new Map(), dirs = new Set(); let down = true;
  const dav = http.createServer(async (q, r) => {
    const b = []; for await (const c of q) b.push(c); const up = q.url.split('/').slice(0, -1).join('/');
    if (down) { r.writeHead(503); return r.end(); }
    if (q.method === 'MKCOL') { r.writeHead(dirs.has(q.url) ? 405 : 201); dirs.add(q.url); return r.end(); }
    if (q.method === 'PUT') { if (!dirs.has(up)) { r.writeHead(409); return r.end(); } files.set(q.url, Buffer.concat(b)); r.writeHead(201); return r.end(); }
    if (!files.has(q.url)) { r.writeHead(404); return r.end(); } r.end(files.get(q.url));
  }); await new Promise((ok) => dav.listen(0, '127.0.0.1', ok)); t.after(() => { dav.close(); dav.closeAllConnections(); });
  const s = new Store(dirOf(t)); t.after(() => s.db.close()); const id = trip(s, {}, 30000, 12000).id; for (let i = 0; i < 3; i++) s.addPhoto(id, 'in', 'Depan', JPG, 'jpg');
  const c = { cloud: 'webdav', cloudUrl: `http://127.0.0.1:${dav.address().port}`, cloudPath: 'dn', cloudBucket: '', cloudFolder: '', cloudUser: 'u', cloudPass: 'p', backupPass: 'kunci', cloudPhotos: true }, p = makePhotos({ store: s, cfg: () => c, closed: () => false });
  await p.copy(); let x = await p.status(); assert.deepEqual([x.copied, x.waiting], [0, 3]); assert.match(x.error, /503/); down = false; await p.copy(); assert.equal((await p.status()).copied, 0); // tunggu sebelum cuba lagi
  await p.copy(true); x = await p.status(); assert.deepEqual([x.copied, x.waiting, x.error, files.size], [3, 0, null, 3]); for (const [k, v] of files) { assert.match(k, /^\/dn\/docknet-[0-9a-f]{6}-photos\/\d{6}\/.+\.jpg\.enc$/); assert.ok(!v.includes(JPG.subarray(0, 40))); }
  // PC baharu: rekod ada, gambar tiada. Satu salinan hilang di sana.
  fs.rmSync(path.join(s.dir, 'photos'), { recursive: true }); files.delete([...files.keys()][0]); assert.equal((await p.status()).missing, 3);
  await p.restore(); x = await p.status(); assert.deepEqual([x.back.got, x.back.lost, x.missing], [2, 1, 1]); const okay = s.photos(id).map((q) => { try { return fs.readFileSync(s.photo(q.id).file).equals(JPG); } catch { return null; } }); assert.equal(okay.filter(Boolean).length, 2);
  // Kata laluan baharu: semuanya disalin semula. Folder biasa tanpa kata laluan: gambar terus boleh dibuka.
  c.backupPass = 'lain'; await p.copy(true); assert.equal((await p.status()).copied, 2);
  const dir = dirOf(t); Object.assign(c, { cloud: 'folder', cloudFolder: dir, backupPass: '' }); await p.copy(true); const month = fs.readdirSync(path.join(dir, `docknet-${s.ownId()}-photos`))[0], got = fs.readdirSync(path.join(dir, `docknet-${s.ownId()}-photos`, month)); assert.equal(got.length, 2); assert.deepEqual(fs.readFileSync(path.join(dir, `docknet-${s.ownId()}-photos`, month, got[0])), JPG);
  c.backupPass = 'x'; await p.copy(true); fs.rmSync(path.join(s.dir, 'photos'), { recursive: true }); c.backupPass = 'salah'; s.setKv('photoDest', 'x'); await p.restore(); assert.match((await p.status()).back.error, /password is wrong/);
});
