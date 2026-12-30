'use strict';
// Penyata, umur hutang, eksport akaun, Excel, peranan, kiosk, portal dan WhatsApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { Store } = require('../src/db');
const { createApp } = require('../src/server');
const { xlsx } = require('../src/xlsx');
const { can, allows } = require('../src/roles');
const books = require('../src/books');
const wa = require('../src/whatsapp');

const dirOf = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wba-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tmp = (t) => { const s = new Store(dirOf(t)); t.after(() => s.db.close()); return s; };
const A = { name: 'Mira', username: 'mira', role: 'admin' }, O = { name: 'Ali', username: 'ali', role: 'operator' }, DAY = 864e5;
const W = (value) => ({ value, source: 'serial', scale: 1 });
const F = (x) => ({ vehicle: 'lori', type: 'dispatch', plate: 'WAB1', party: 'Kedai Maju', product: 'Pasir', driver: '', do_no: '', remarks: '', ...x });
const trip = (s, x, a = 12000, b = 32000) => s.weighOut(s.weighIn(F(x), W(a), O).id, { do_no: '', remarks: '', driver: '' }, W(b), O, true);
const near = () => ({ from: Date.now() - DAY, to: Date.now() + DAY });
const bill = (s, x) => { trip(s, { party: 'Kedai Maju', ...x }); return s.issue({ type: x?.type || 'dispatch', party: x?.party || 'Kedai Maju', ...near(), tax_name: 'SST', tax_rate: 6, currency: 'RM', due: null, notes: '' }, A); };
const move = (s, id, daysAgo, dueAgo) => s.run('UPDATE invoices SET at=?,due=? WHERE id=?', Date.now() - daysAgo * DAY, dueAgo == null ? null : Date.now() - dueAgo * DAY, id);
const priced = (t) => { const s = tmp(t); for (const type of ['dispatch', 'receive']) s.savePrice({ type, product: 'Pasir', party: '', price: 50, since: 0 }, A); return s; };
const day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };

// Baca semula fail .xlsx tanpa pakej: nama fail dalam zip dan kandungannya.
function unzip(b) {
  const out = {}; let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) { const z = b.readUInt32LE(i + 18), size = b.readUInt32LE(i + 22), n = b.readUInt16LE(i + 26), at = i + 30 + n, raw = zlib.inflateRawSync(b.subarray(at, at + z)); assert.equal(raw.length, size); assert.equal(zlib.crc32(raw), b.readUInt32LE(i + 14)); out[b.subarray(i + 30, at).toString()] = raw.toString(); i = at + z; }
  assert.equal(b.readUInt32LE(i), 0x02014b50); return out;
}

test('peranan: setiap satu hanya dapat kerjanya', () => {
  const list = (role) => Object.entries(allows({ role })).filter(([, v]) => v).map(([k]) => k).join();
  assert.equal(list('admin'), 'weigh,fix,lists,orders,money,system'); assert.equal(list('supervisor'), 'weigh,fix,lists,orders'); assert.equal(list('operator'), 'weigh'); assert.equal(list('accounts'), 'lists,orders,money'); assert.equal(list('viewer'), '');
  assert.equal(can({ role: 'bos' }, 'weigh'), false); assert.equal(can(null, 'weigh'), false); assert.equal(can({ role: 'constructor' }, 'weigh'), false);
});

test('penyata: baki awal, transaksi, baki akhir, dan umur hutang ikut tarikh bayar', (t) => {
  const s = priced(t), a = bill(s), b = bill(s), c = bill(s); assert.equal(a.total, 1060);
  move(s, a.id, 100, 95); move(s, b.id, 50, 20); move(s, c.id, 2, -28);
  s.pay(a.id, { amount: 60, method: 'cash', at: Date.now() - 40 * DAY, ref: '', notes: '' }, A);
  const x = s.statement({ type: 'dispatch', party: 'kedai maju', from: Date.now() - 45 * DAY, to: Date.now() + 1 });
  assert.equal(x.party, 'Kedai Maju'); assert.equal(x.opening, 2120); assert.deepEqual(x.rows.map((r) => [r.kind, r.debit, r.credit, r.balance]), [['pay', 0, 60, 2060], ['inv', 1060, 0, 3120]]); assert.equal(x.closing, 3120);
  assert.deepEqual([x.ageing.current, x.ageing.d30, x.ageing.d60, x.ageing.d90, x.ageing.over, x.ageing.late, x.ageing.total], [1060, 1060, 0, 0, 1000, 2060, 3120]);
  bill(s, { party: 'Zaman Trading' }); const all = s.ageing('dispatch'); assert.deepEqual(all.rows.map((r) => [r.party, r.open, r.total]), [['Kedai Maju', 3, 3120], ['Zaman Trading', 1, 1060]]); assert.equal(all.total.total, 4180);
  assert.deepEqual(s.ageing('receive').rows, []);
});

test('eksport akaun: jumlah baris sama dengan invois hingga ke sen, dan amaran sebelum import', (t) => {
  const s = priced(t); trip(s, {}, 12000, 25337); trip(s, {}, 12000, 23891); const v = bill(s), f = { type: 'dispatch', ...near() }, c = { currency: 'RM', accSales: '500-000', accPurchase: '', accTax: 'SV-6', accNoTax: '' };
  s.saveName('party', { id: s.names('party')[0].id, name: 'Kedai Maju', acc_code: '' }, A);
  assert.deepEqual(books.check(s, c, { ...f, app: 'sql' }).no_code, ['Kedai Maju']); assert.equal(books.check(s, c, { ...f, app: 'xero' }).no_code.length, 0);
  assert.equal(books.check(s, { ...c, accSales: '' }, { ...f, app: 'sql' }).no_account, true);
  s.run("UPDATE parties SET acc_code='300-K001'");
  for (const app of books.APPS) {
    const [sheet] = books.build(s, c, { ...f, app }), at = (n) => sheet.cols.findIndex((x) => x.label.replace('*', '') === n); assert.equal(sheet.rows.length, 3, app); for (const r of sheet.rows) assert.equal(r.length, sheet.cols.length, app);
    const add = (n) => Math.round(sheet.rows.reduce((q, r) => q + r[at(n)], 0) * 100) / 100, two = { sql: ['Amount', 'TaxAmt'], autocount: ['Amount', 'Tax'], quickbooks: ['ItemAmount', 'ItemTaxAmount'], other: ['Amount', 'Tax'] }[app];
    if (two) { assert.equal(add(two[0]), v.subtotal, app); assert.equal(add(two[1]), v.tax, app); }
  }
  assert.equal(books.build(s, c, { ...f, app: 'sql' })[0].rows[0][2], '300-K001');
  const csv = books.toCsv({ cols: [{ label: 'a' }], rows: [['=1+1'], ['-5.5'], ['x,"y"'], ['-cmd']] }); assert.equal(csv, '\ufeffa\r\n\'=1+1\r\n-5.5\r\n"x,""y"""\r\n\'-cmd');
});

test('Excel: fail zip yang sah, nombor sebagai nombor, jumlah sebagai formula', () => {
  const z = unzip(xlsx([{ name: 'Muatan/1', title: 'Laporan <A&B>', cols: [{ label: 'Nama', total: 'Jumlah' }, { label: 'Berat', kind: 'num', sum: 1 }, { label: 'Tarikh', kind: 'date' }], rows: [['=HYPERLINK("x")', 1500.5, new Date(2026, 0, 2).getTime()], ['Ali', 2, null]] }, { name: 'Muatan 1', cols: [{ label: 'x' }], rows: [] }]));
  const one = z['xl/worksheets/sheet1.xml']; assert.match(one, /Laporan &lt;A&amp;B&gt;/); assert.match(one, /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK/); assert.match(one, /<v>1500.5<\/v>/); assert.match(one, /<f>SUM\(B4:B5\)<\/f><v>1502.5<\/v>/); assert.match(one, /s="3"><v>46024<\/v>/);
  assert.match(z['xl/workbook.xml'], /name="Muatan 1".*name="Muatan 1 2"/); assert.ok(z['[Content_Types].xml'] && z['xl/worksheets/sheet2.xml']);
});

test('nombor WhatsApp ditukar ke bentuk antarabangsa', () => {
  assert.deepEqual(['012-345 6789', '+60 12 345 6789', '0060123456789', '6591234567'].map(wa.number), ['60123456789', '60123456789', '60123456789', '6591234567']); assert.equal(wa.okNumber('12'), false);
});

const set = async (admin, c) => { const r = await admin('config', c); assert.equal(r.status, 200, JSON.stringify(r.body)); };
async function server(t, opt = {}) {
  const app = createApp({ dir: dirOf(t), ...opt }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const client = () => { let ck = ''; return async (url, body) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: body && JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; const raw = Buffer.from(await r.arrayBuffer()); return { status: r.status, raw, body: /json/.test(r.headers.get('content-type')) ? JSON.parse(raw) : null }; }; };
  const admin = client(); await admin('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' });
  const as = async (username, role) => { await admin('users', { username, name: username, role, password: 'rahsia123' }); const c = client(); await c('login', { username, password: 'rahsia123' }); return c; };
  const { reader } = app.units.get(1), put = async (w) => { reader.simulate(w); reader.link.now = w; for (let i = 0; i < 100; i++) { const x = app.units.get(1).snapshot(); if (x.value === w && ['ready', 'low'].includes(x.status)) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error('berat tidak stabil'); };
  return { app, s: app.store, admin, as, put, guest: client() };
}

test('peranan melalui server, dan peranan sendiri tidak boleh diubah', async (t) => {
  const { admin, as, guest } = await server(t), acc = await as('aina', 'accounts'), view = await as('meiling', 'viewer'), sup = await as('ravi', 'supervisor'), op = await as('ali', 'operator');
  const st = async (c, u, b) => (await c(u, b)).status;
  assert.deepEqual((await acc('me')).body.user?.can ?? (await acc('me')).body.can, allows({ role: 'accounts' }));
  for (const [c, want] of [[acc, 200], [view, 403], [sup, 403], [op, 403], [admin, 200], [guest, 401]]) assert.equal(await st(c, 'ageing?type=dispatch'), want);
  for (const c of [acc, view]) assert.equal(await st(c, 'weigh-in', { plate: 'A1' }), 403);
  for (const c of [acc, view, sup, op]) { assert.equal(await st(c, 'config', { company: 'X' }), 403); assert.equal(await st(c, 'users', { username: 'x', name: 'x', role: 'admin', password: 'rahsia123' }), 403); }
  assert.equal(await st(view, 'lorry', { plate: 'WAB1', vehicle: 'lori' }), 403); assert.equal(await st(sup, 'lorry', { plate: 'WAB1', vehicle: 'lori', tare: 9000 }), 200);
  assert.equal(await st(view, `breakdown?by=day&from=${day()}&to=${day()}`), 200); assert.equal(await st(admin, 'users', { username: 'z', name: 'Z', role: 'bos', password: 'rahsia123' }), 400);
  const mine = (await admin('users')).body.find((u) => u.username === 'mira'); assert.ok((await st(admin, 'users', { id: mine.id, role: 'viewer' })) >= 400); assert.equal((await admin('me')).status, 200);
  assert.equal(await st(view, 'send', { kind: 'slip', id: 1, to: 'a@b.co' }), 403);
});

test('kiosk: timbang masuk dan keluar, dan perkara luar biasa diserahkan kepada operator', async (t) => {
  const { admin, guest, put, s } = await server(t); await set(admin, { minWeight: 500, stableMs: 1000, scale: 1, limitLori: 44000 });
  const sc = (await admin('config?scale=1')).body.scale, key = sc.kiosk_key; assert.equal((await guest('kiosk?key=' + key)).status, 403); // dimatikan pada mulanya
  await admin('scale', { id: 1, kiosk: 1 }); assert.equal((await guest('kiosk?key=' + key)).status, 200); assert.equal((await guest('kiosk?key=salah')).status, 403);
  const act = (b) => guest('kiosk', { key, ...b }), inn = { act: 'weigh', plate: 'wab 77', type: 'dispatch', party: 'Kedai Maju', product: 'Pasir' };
  assert.equal((await act({ act: 'look', plate: 'WAB77' })).body.mode, 'in');
  await put(12000); assert.equal((await act({ ...inn, seen: 12000, party: '' })).status, 400); const a = (await act({ ...inn, seen: 12000 })).body; assert.equal(a.done, 'in'); assert.equal(s.ticket(1).in_by, 'Kiosk');
  assert.equal((await act({ act: 'look', plate: 'WAB77' })).body.mode, 'out'); assert.deepEqual((await act({ act: 'party', q: 'maju' })).body.names, ['Kedai Maju']); assert.deepEqual((await act({ act: 'party', q: 'm' })).body.names, []);
  await put(0); await put(50000); const heavy = (await act({ act: 'weigh', plate: 'WAB77', seen: 50000 })).body; assert.match(heavy.see || '', /load limit/); assert.equal(s.ticket(1).status, 'open');
  await put(0); await put(32000); const b = (await act({ act: 'weigh', plate: 'WAB77', seen: 32000 })).body; assert.deepEqual([b.done, b.net], ['out', 20000]);
  await admin('scale', { id: 1, renew: 'kiosk_key' }); assert.equal((await act({ act: 'look', plate: 'WAB77' })).status, 403);
});

test('portal: hanya rekod syarikat sendiri, dan pautan boleh ditutup', async (t) => {
  const { admin, guest, s } = await server(t); await set(admin, { modInvoices: true });
  s.savePrice({ type: 'dispatch', product: 'Pasir', party: '', price: 50, since: 0 }, A); const own = bill(s), other = bill(s, { party: 'Zaman Trading' });
  const p = s.names('party').find((x) => x.name === 'Kedai Maju'), key = (await admin('portal-link', { id: p.id, act: 'on' })).body.key, q = `key=${key}&from=${day()}&to=${day()}`; assert.match(key, /^[0-9a-f]{48}$/); assert.equal((await admin('portal-link', { id: p.id, act: 'on' })).body.key, key);
  const d = (await guest('portal?' + q)).body; assert.deepEqual([d.party, d.count, d.dispatched, d.money.sale.bills.map((x) => x.no)], ['Kedai Maju', 1, 20000, [own.no]]); assert.ok(!JSON.stringify(d).includes('Zaman'));
  const pdf = async (k, id) => (await guest(`portal-pdf?${q}&kind=${k}&id=${id}`)).status;
  assert.deepEqual([await pdf('invoice', own.id), await pdf('invoice', other.id), await pdf('slip', 1), await pdf('slip', 2), await pdf('statement', '')], [200, 404, 200, 404, 200]);
  assert.equal((await guest('statement?type=dispatch&party=Kedai Maju&from=' + day() + '&to=' + day())).status, 401);
  const next = (await admin('portal-link', { id: p.id, act: 'renew' })).body.key; assert.equal((await guest('portal?' + q)).status, 403); assert.equal((await guest('portal?' + q.replace(key, next))).status, 200);
  await admin('portal-link', { id: p.id, act: 'off' }); assert.equal((await guest('portal?' + q.replace(key, next))).status, 403); assert.equal((await guest(`portal?key=&from=${day()}&to=${day()}`)).status, 403);
});

test('penyata, eksport dan laporan melalui server; kod akaun disimpan', async (t) => {
  const { admin, s } = await server(t); await set(admin, { modInvoices: true }); s.savePrice({ type: 'dispatch', product: 'Pasir', party: '', price: 50, since: 0 }, A); bill(s);
  const span = `from=${day()}&to=${day()}`, get = async (u) => { const r = await admin(u); assert.equal(r.status, 200, u); return r; };
  for (const lang of ['en', 'ms']) {
    assert.equal((await get(`pdf-statement?type=dispatch&party=Kedai Maju&${span}&lang=${lang}`)).raw.subarray(0, 5).toString(), '%PDF-');
    for (const u of [`export-statement?type=dispatch&party=Kedai Maju&${span}`, `export-ageing?type=dispatch`, `export-report?${span}`, `export-books?app=sql&type=dispatch&${span}`, `export-books?app=other&type=dispatch&${span}`, `export?${span}&format=xlsx`, `export-boxes?format=xlsx`]) unzip((await get(`${u}&lang=${lang}`)).raw);
  }
  assert.match(unzip((await get(`export-report?${span}&lang=ms`)).raw)['xl/workbook.xml'], /Ikut produk/);
  await admin('books', { accSales: '500-000', accApp: 'autocount', codes: [{ party: 'Kedai Maju', code: '300-K001' }] }); const k = (await get(`books?type=dispatch&${span}`)).body; assert.deepEqual([k.app, k.no_code, k.no_account, k.count], ['autocount', [], false, 1]);
  assert.match((await get(`export-books?app=xero&type=dispatch&${span}`)).raw.toString(), /^\ufeff\*ContactName,/);
  assert.equal((await admin(`books?app=sage&type=dispatch&${span}`)).status, 400); assert.equal((await admin(`statement?type=dispatch&party=&${span}`)).status, 400);
});

test('WhatsApp: PDF dimuat naik, templat dihantar, dan slip automatik selepas lori keluar', async (t) => {
  const got = []; let bad = false;
  const meta = http.createServer(async (q, r) => { const b = []; for await (const c of q) b.push(c); const raw = Buffer.concat(b); got.push({ url: q.url, auth: q.headers.authorization, raw }); r.setHeader('Content-Type', 'application/json'); if (bad) { r.statusCode = 400; return r.end('{"error":{"message":"Template name does not exist"}}'); } r.end(JSON.stringify(q.url.endsWith('/media') ? { id: 'M1' } : q.url.endsWith('/messages') ? { messages: [{ id: 'wamid.1' }] } : { display_phone_number: '+60 12-345 6789', verified_name: 'Contoh' })); });
  await new Promise((r) => meta.listen(0, '127.0.0.1', r)); t.after(() => meta.close());
  const { admin, s, put } = await server(t, { waHost: `http://127.0.0.1:${meta.address().port}` });
  assert.equal((await admin('send', { kind: 'slip', id: 1, to: '0123456789', via: 'wa' })).status >= 400, true);
  await set(admin, { minWeight: 500, stableMs: 1000, scale: 1, waPhoneId: '123456', waToken: 'rahsia-token', waLang: 'ms', waSlips: true }); assert.ok(!(await admin('config?scale=1')).raw.includes('rahsia-token'));
  assert.equal((await admin('wa-test', {})).body.phone, '+60 12-345 6789');
  s.known('party', 'Kedai Maju'); s.run("UPDATE parties SET phone='012-345 6789',auto=0 WHERE name='Kedai Maju'"); got.length = 0;
  await put(12000); const i = (await admin('weigh-in', { ...F(), seen: 12000 })).body; await put(0); await put(32000); assert.equal((await admin('weigh-out', { id: i.id, seen: 32000 })).status, 200);
  for (let n = 0; n < 80 && got.length < 2; n++) await new Promise((r) => setTimeout(r, 100));
  assert.match(got[0].url, /\/123456\/media$/); assert.equal(got[0].auth, 'Bearer rahsia-token'); assert.ok(got[0].raw.includes('%PDF-')); const m = JSON.parse(got[1].raw);
  assert.deepEqual([m.to, m.template.name, m.template.language.code, m.template.components[1].parameters.length], ['60123456789', 'docknet_slip', 'ms', 4]);
  bad = true; const e = await admin('send', { kind: 'slip', id: i.id, to: '0123456789', via: 'wa' }); assert.ok(e.status >= 400); assert.match(e.body.error, /Template name/);
});
