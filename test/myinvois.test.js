'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { createApp } = require('../src/server');
const { build, gaps } = require('../src/myinvois');

const O = { name: 'Ali', username: 'ali', role: 'operator' }, W = (value) => ({ value, source: 'serial', scale: 1 }), OUT = { do_no: '', remarks: '', driver: '' };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('masa tamat: ' + fn); await new Promise((r) => setTimeout(r, 50)); } };
// LHDN tiruan: mengikut bentuk jawapan dalam SDK MyInvois
function lhdn(t) {
  const x = { docs: new Map(), posts: 0, tokens: 0, mode: '', verdict: 'Valid', late: false }, uid = () => crypto.randomBytes(16).toString('hex').toUpperCase().slice(0, 26);
  const server = http.createServer(async (q, r) => {
    const b = []; for await (const c of q) b.push(c); const body = Buffer.concat(b).toString(), send = (s, o) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); }, p = q.url.split('?')[0].replace('/api/v1.0/', '');
    if (q.url === '/connect/token') { x.tokens++; const f = new URLSearchParams(body); return f.get('client_secret') === 'rahsia' && f.get('grant_type') === 'client_credentials' ? send(200, { access_token: 'tok', token_type: 'Bearer', expires_in: 3600 }) : send(400, { error: 'invalid_client' }); }
    if (q.headers.authorization !== 'Bearer tok') return send(401, {});
    const pub = (d) => ({ uuid: d.uuid, submissionUid: d.sub, longId: d.status === 'Valid' ? 'LONG' + d.uuid : null, internalId: d.no, status: d.status, dateTimeValidated: d.status === 'Valid' ? '2026-01-02T03:04:05Z' : null });
    if (p === 'documentsubmissions/' && q.method === 'POST') {
      x.posts++; if (x.mode === '500') return send(500, {});
      const d = JSON.parse(body).documents[0], raw = Buffer.from(d.document, 'base64'); assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), d.documentHash); const inv = JSON.parse(raw);
      if (x.mode === 'reject') return send(202, { submissionUid: null, acceptedDocuments: [], rejectedDocuments: [{ invoiceCodeNumber: d.codeNumber, error: { code: 'E', message: 'Validation Error', details: [{ message: 'Buyer TIN is wrong https://sdk.test/x', target: 'tin' }] } }] });
      const doc = { uuid: uid(), sub: uid(), no: d.codeNumber, status: 'Submitted', inv }; x.docs.set(doc.uuid, doc);
      if (x.mode === 'cut') { x.mode = ''; return q.socket.destroy(); } // diterima, tetapi jawapannya hilang
      return send(202, { submissionUid: doc.sub, acceptedDocuments: [{ uuid: doc.uuid, invoiceCodeNumber: doc.no }], rejectedDocuments: [] });
    }
    for (const d of x.docs.values()) if (d.status === 'Submitted') d.status = x.verdict;
    if (p === 'documents/recent') return send(200, { result: [...x.docs.values()].map(pub) });
    let m = /^documentsubmissions\/(\w+)$/.exec(p); if (m) return send(200, { overallStatus: 'valid', documentSummary: [...x.docs.values()].filter((d) => d.sub === m[1]).map(pub) });
    m = /^documents\/(\w+)\/details$/.exec(p); if (m) { const d = x.docs.get(m[1]); return send(200, { ...pub(d), validationResults: { status: d.status, validationSteps: [{ status: 'Invalid', error: { errorCode: 'E4', error: 'Step', innerError: [{ errorCode: 'CV302', error: 'State code is wrong', errorMS: 'Kod negeri salah', innerError: null }] } }] } }); }
    m = /^documents\/state\/(\w+)\/state$/.exec(p); if (m) { assert.equal(q.method, 'PUT'); if (x.late) return send(400, { error: { code: 'OperationPeriodOver', message: 'Too late' } }); x.docs.get(m[1]).status = 'Cancelled'; return send(200, { uuid: m[1], status: 'Cancelled' }); }
    if (p.startsWith('taxpayer/validate/')) return send(/C2584563222$/.test(p) ? 200 : 404, {});
    send(404, {});
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => { t.after(() => { server.close(); server.closeAllConnections(); }); x.url = `http://127.0.0.1:${server.address().port}`; ok(x); }));
}
const US = { coTin: 'C2584563222', coBrn: '202001234567', coMsic: '46100', coActivity: 'Wholesale', coCity: 'Klang', coPost: '41000', coState: '10', phone: '03-1234 5678', address: 'Lot 1, Jalan Kapar' };
const BUYER = { address: 'Lot 9', phone: '0123456789', email: 'a@b.co', tin: 'c2584563200', id_type: 'BRN', id_no: '201901234567', sst: '', city: 'Shah Alam', postcode: '40000', state: '10', country: 'MYS' };
async function start(t) {
  const x = await lhdn(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbm-')), app = createApp({ dir, miHosts: { test: [x.url], live: [x.url] } }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let ck = ''; const api = async (url, body) => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: body && JSON.stringify(body) }); ck = r.headers.get('set-cookie')?.split(';')[0] || ck; const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, raw: b, body: /json/.test(r.headers.get('content-type')) ? JSON.parse(b) : null }; };
  await api('setup', { username: 'mira', name: 'Mira', password: 'rahsia123' }); const s = app.store, day = new Date().toLocaleDateString('sv-SE');
  await api('price', { type: 'dispatch', product: 'Pasir', party: '', price: 33.33, since: '2020-01-01' }); let n = 0;
  const load = (party = 'Bina Jaya', product = 'Pasir') => s.weighOut(s.weighIn({ vehicle: 'lori', type: 'dispatch', plate: 'WAB' + ++n, party, product, driver: '', do_no: '', remarks: '' }, W(12000), O).id, OUT, W(30010 + n * 7), O);
  const issue = async (k = 1, type = 'dispatch') => { for (let i = 0; i < k; i++) load(); const r = await api('invoice', { type, party: 'Bina Jaya', from: day, to: day }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const get = async (id) => (await api('invoice?id=' + id)).body, party = () => s.get("SELECT id FROM parties WHERE name='Bina Jaya'").id;
  return { x, api, s, issue, get, party, day };
}

test('MyInvois: butiran wajib, hantar, sah, PDF dengan QR, dan batal', { timeout: 60000 }, async (t) => {
  const { x, api, s, issue, get, party } = await start(t); const v = await issue(3);
  assert.equal((await api('mi-send', { id: v.id })).body.code, 'mi_off'); assert.equal(v.mi_status, '');
  assert.equal((await api('config', { mi: 'test', miId: 'id' })).status, 400); assert.equal((await api('config', { mi: 'test', miId: 'id', miSecret: 'salah' })).status, 200);
  assert.ok(!JSON.stringify((await api('config')).body).includes('salah')); assert.match((await api('mi-test', {})).body.error, /rejected the client ID/);
  assert.equal((await api('mi-send', { id: v.id })).body.code, 'mi_us'); assert.equal((await api('config', { coTin: 'ABC' })).status, 400);
  assert.equal((await api('config', { ...US, miSecret: 'rahsia', taxRate: 6, taxName: 'SST' })).status, 200); assert.deepEqual((await api('mi-test', {})).body, { ok: true, tin: true });
  const no = (await api('mi-send', { id: v.id })).body; assert.equal(no.code, 'mi_buyer'); assert.deepEqual((await get(v.id)).mi.need.buyer.slice(0, 2), ['tin', 'id_no']);
  assert.equal((await api('name', { kind: 'party', id: party(), name: 'Bina Jaya', ...BUYER, tin: 'X' })).status, 400); assert.equal((await api('name', { kind: 'party', id: party(), name: 'Bina Jaya', ...BUYER })).status, 200);
  assert.deepEqual((await api('mi-tin', { tin: BUYER.tin, id_no: BUYER.id_no })).body, { ok: false });
  const w = await issue(2); assert.equal((await api('mi-send', { id: w.id })).status, 200); assert.equal((await api('mi-send', { id: w.id })).body.code, 'mi_sent');
  const ok = await until(async () => { const y = await get(w.id); return y.mi_status === 'valid' && y; }); assert.equal(ok.mi_valid_at, Date.parse('2026-01-02T03:04:05Z')); assert.ok(x.tokens <= 4);
  // Kandungan dokumen
  const inv = [...x.docs.values()][0].inv.Invoice[0], val = (o) => o[0]._, sum = (f) => Math.round(inv.InvoiceLine.reduce((a, l) => a + f(l), 0) * 100) / 100;
  assert.equal(val(inv.ID), w.no); assert.equal(inv.InvoiceTypeCode[0].listVersionID, '1.0'); assert.ok(Math.abs(Date.parse(`${val(inv.IssueDate)}T${val(inv.IssueTime)}`) - Date.now()) < 6e4);
  assert.equal(val(inv.AccountingCustomerParty[0].Party[0].PartyIdentification[0].ID), 'C2584563200'); assert.equal(val(inv.AccountingSupplierParty[0].Party[0].Contact[0].Telephone), '+60312345678');
  assert.equal(sum((l) => val(l.LineExtensionAmount)), w.subtotal); assert.equal(sum((l) => val(l.TaxTotal[0].TaxAmount)), w.tax); assert.equal(val(inv.LegalMonetaryTotal[0].PayableAmount), w.total); assert.equal(inv.InvoiceLine[0].InvoicedQuantity[0].unitCode, 'TNE'); assert.equal(val(inv.InvoiceLine[0].InvoicedQuantity), w.lines[0].net / 1000);
  const p1 = (await api('pdf-invoice?id=' + v.id)).raw, p2 = (await api('pdf-invoice?id=' + w.id)).raw; assert.ok(p2.length > p1.length + 1000);
  // Batal: LHDN dahulu, kemudian di sini. Selepas 72 jam, hanya jika nota kredit sudah dibuat.
  x.late = true; assert.equal((await api('invoice', { id: w.id, act: 'void', reason: 'salah berat' })).body.code, 'mi_late'); assert.equal((await get(w.id)).status, 'issued'); x.late = false;
  const gone = (await api('invoice', { id: w.id, act: 'void', reason: 'salah berat' })).body; assert.deepEqual([gone.status, gone.mi_status], ['void', 'cancelled']); assert.equal([...x.docs.values()][0].status, 'Cancelled');
  const z = await issue(1); await api('mi-send', { id: z.id }); await until(async () => (await get(z.id)).mi_status === 'valid'); x.late = true; assert.equal((await api('invoice', { id: z.id, act: 'void', reason: 'nota kredit', noted: true })).body.status, 'void'); x.late = false;
  assert.equal(s.publicInvoice(s.invoice(z.id)).myinvois.status, 'valid'); assert.equal(v.status, 'issued');
});

test('MyInvois: sambungan terputus tidak menghantar dua kali; ditolak, tidak sah dan automatik', { timeout: 60000 }, async (t) => {
  const { x, api, issue, get, party } = await start(t); await issue(1); await api('config', { ...US, mi: 'live', miId: 'id', miSecret: 'rahsia' });
  // Automatik: invois tetap dikeluarkan walaupun butiran pembeli belum lengkap
  await api('config', { miAuto: true }); const a = await issue(1); assert.equal(a.mi_status, 'invalid'); assert.match(a.mi_error, /tax details/); assert.equal((await api('invoices?status=mi_bad')).body.total, 1);
  await api('name', { kind: 'party', id: party(), name: 'Bina Jaya', ...BUYER });
  x.mode = 'cut'; const b = await issue(1); assert.equal(b.mi_status, 'queued');
  await until(async () => (await api('mi')).body.error); await api('config', { miAuto: true }); // simpan tetapan: cuba semula terus
  await until(async () => (await get(b.id)).mi_status === 'valid'); assert.equal(x.posts, 1); assert.equal(x.docs.size, 1);
  x.mode = 'reject'; const c = await issue(1), r = await until(async () => { const y = await get(c.id); return y.mi_status === 'invalid' && y; }); assert.deepEqual(JSON.parse(r.mi_error), ['Buyer TIN is wrong']);
  x.mode = ''; x.verdict = 'Invalid'; await api('mi-send', { id: c.id }); const d = await until(async () => { const y = await get(c.id); return y.mi_uuid && y.mi_status === 'invalid' && y; }); assert.deepEqual(JSON.parse(d.mi_error), ['State code is wrong', 'Kod negeri salah']);
  x.verdict = 'Valid'; await api('mi-send', { id: c.id }); await until(async () => (await get(c.id)).mi_status === 'valid');
  assert.equal((await api('invoice', { id: a.id, act: 'void', reason: 'tidak jadi' })).body.status, 'void');
});

test('MyInvois: banyak muatan dikumpul dan jumlah cukai kekal tepat', () => {
  const lines = Array.from({ length: 900 }, (_, i) => ({ product: i % 2 ? 'Pasir' : 'Batu', plate: 'A1', unit: '', ticket_no: 'T' + i, net: 1003 + i, price: 33.33, amount: Math.round((1003 + i) * 3.333) / 100 })), sub = Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100, tax = Math.round(sub * 6) / 100;
  const v = { no: 'INV-1', since: 0, until: 0, party: 'Bina', lines, tax_rate: 6, tax, subtotal: sub, total: Math.round((sub + tax) * 100) / 100 }, c = { ...US, company: 'Kami', miTaxType: '01', miClass: '022' }, one = build(v, BUYER, c, Date.now()).Invoice[0];
  assert.equal(one.InvoiceLine.length, 2); assert.equal(Math.round(one.InvoiceLine.reduce((a, l) => a + l.TaxTotal[0].TaxAmount[0]._, 0) * 100) / 100, tax);
  const few = build({ ...v, lines: lines.slice(0, 180) }, BUYER, c, Date.now()); assert.ok(JSON.stringify(few).length < 300 * 1024); assert.deepEqual(gaps({ ...BUYER, tin: 'EI00000000020', country: 'SGP', state: '', postcode: '018956', phone: '+6561234567' }), []);
});
