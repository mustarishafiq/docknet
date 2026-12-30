'use strict';
const { test, describe } = require('node:test');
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

// Setiap ujian ada server dan LHDN palsu sendiri, jadi boleh berjalan serentak.
describe('MyInvois', { concurrency: true }, () => {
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

test('nota kredit: baki, had, invois semula, rujukan LHDN dan batal', { timeout: 60000 }, async (t) => {
  const { x, api, s, issue, get, party, day } = await start(t); await api('config', { ...US, mi: 'test', miId: 'id', miSecret: 'rahsia', taxRate: 6, taxName: 'SST' });
  const v = await issue(3); await api('name', { kind: 'party', id: party(), name: 'Bina Jaya', ...BUYER }); const owed = async () => (await api('invoices')).body.owed.n, one = v.lines[0].item;
  assert.equal((await api('note', { id: v.id, reason: 'x' })).status, 400); assert.equal((await api('note', { id: v.id, reason: 'lebih had', amount: v.total })).body.code, 'too_much');
  const a = (await api('note', { id: v.id, reason: 'harga terlalu tinggi', amount: 100 })).body; assert.deepEqual([a.doc, a.subtotal, a.tax, a.total, a.type], ['cn', 100, 6, 106, 'dispatch']); assert.match(a.no, /^CN-\d{4}-0001$/);
  assert.equal(await owed(), Math.round((v.total - 106) * 100) / 100); assert.equal(a.mi.need.ref, v.no); assert.equal((await api('mi-send', { id: a.id })).body.code, 'mi_ref');
  const b = (await api('note', { id: v.id, reason: 'barang dipulangkan', items: [one], again: true })).body; assert.equal(b.lines.length, 1); assert.equal((await api('note', { id: v.id, reason: 'sekali lagi', items: [one] })).body.code, 'empty');
  assert.deepEqual((await api(`unbilled?type=dispatch&party=Bina%20Jaya&from=${day}&to=${day}`)).body.map((r) => r.item), [one]);
  assert.equal((await api('invoice', { id: v.id, act: 'void', reason: 'tidak boleh' })).body.code, 'has_note'); assert.equal((await api('invoice', { id: a.id, act: 'paid' })).body.code, 'no_pay');
  await api('mi-send', { id: v.id }); await until(async () => (await get(v.id)).mi_status === 'valid'); await api('mi-send', { id: a.id }); await until(async () => (await get(a.id)).mi_status === 'valid');
  const inv = [...x.docs.values()].find((d) => d.no === a.no).inv.Invoice[0], uuid = (await get(v.id)).mi_uuid; assert.equal(inv.InvoiceTypeCode[0]._, '02'); assert.deepEqual(inv.BillingReference, [{ InvoiceDocumentReference: [{ ID: [{ _: v.no }], UUID: [{ _: uuid }] }] }]);
  assert.equal(inv.InvoiceLine[0].InvoicedQuantity[0].unitCode, 'C62'); assert.equal(inv.LegalMonetaryTotal[0].PayableAmount[0]._, 106);
  // Muatan yang sudah diinvois semula tidak boleh kembali ke invois asal
  const again = await api('invoice', { type: 'dispatch', party: 'Bina Jaya', from: day, to: day }); assert.equal(again.body.lines[0].item, one); assert.equal((await api('invoice', { id: b.id, act: 'void', reason: 'silap kredit' })).body.code, 'invoiced');
  await api('invoice', { id: again.body.id, act: 'void', reason: 'silap invois' }); assert.equal((await api('invoice', { id: b.id, act: 'void', reason: 'silap kredit' })).body.status, 'void'); assert.throws(() => s.assertUnbilled(+one.slice(1)), /already in invoice/);
  assert.equal((await api('invoice', { id: a.id, act: 'void', reason: 'silap kredit' })).body.mi_status, 'cancelled'); assert.equal(await owed(), v.total);
  const all = (await api('note', { id: v.id, reason: 'batal semuanya', items: v.lines.map((l) => l.item) })).body; assert.equal(all.total, v.total); assert.equal(await owed(), 0); assert.equal((await api('invoices?status=issued')).body.total, 0); assert.equal((await api('note', { id: v.id, reason: 'lagi sekali', amount: 1 })).body.code, 'credited');
  const csv = (await api(`export-invoices?from=${day}&to=${day}&lang=en`)).raw.toString(); assert.match(csv, /Credit note/); assert.ok(csv.includes(`-${v.total}`)); assert.ok((await api('pdf-invoice?id=' + all.id)).raw.length > 1500);
  assert.equal(s.publicInvoice(s.invoice(all.id)).for_invoice, v.no);
});

test('self-billed: hanya pembekal yang dipilih, pihak ditukar, dan gabungan bulanan', { timeout: 60000 }, async (t) => {
  const { x, api, s, get, party, day } = await start(t); await api('config', { ...US, mi: 'test', miId: 'id', miSecret: 'rahsia', taxRate: 6, taxName: 'SST' });
  for (const type of ['receive', 'dispatch']) await api('price', { type, product: 'Sawit', party: '', price: type === 'receive' ? 40 : 900, since: '2020-01-01' }); let n = 0;
  const bring = (p, type = 'receive', product = 'Sawit', w = 20000) => s.weighOut(s.weighIn({ vehicle: 'lori', type, plate: 'KAA' + ++n, party: p, product, driver: '', do_no: '', remarks: '' }, W(type === 'receive' ? 12000 + w : 12000), O).id, OUT, W(type === 'receive' ? 12000 : 12000 + w), O);
  const buy = async (p, type = 'receive') => { const r = await api('invoice', { type, party: p, from: day, to: day }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; }, pid = (p) => s.get('SELECT id FROM parties WHERE name=?', p).id, KAD = { ...BUYER, tin: 'EI00000000010', id_type: 'NRIC', id_no: '800101-14-5678', selfb: true };
  bring('Pak Mat'); const a = await buy('Pak Mat'); assert.equal(a.tax_rate, 6); assert.equal(a.mi.need.self, true); assert.equal((await api('mi-send', { id: a.id })).body.code, 'mi_self'); await api('invoice', { id: a.id, act: 'void', reason: 'buat semula' });
  assert.equal((await api('name', { kind: 'party', id: pid('Pak Mat'), name: 'Pak Mat', ...KAD })).status, 200); const b = await buy('Pak Mat'); assert.deepEqual([b.tax, b.total, b.mi.need.self], [0, 800, false]);
  await api('mi-send', { id: b.id }); await until(async () => (await get(b.id)).mi_status === 'valid'); const inv = [...x.docs.values()][0].inv.Invoice[0], sup = inv.AccountingSupplierParty[0].Party[0], cus = inv.AccountingCustomerParty[0].Party[0], id = (p, i) => p.PartyIdentification[i].ID[0];
  assert.deepEqual([inv.InvoiceTypeCode[0]._, id(sup, 0)._, id(sup, 1), id(cus, 0)._, sup.IndustryClassificationCode[0]._], ['11', 'EI00000000010', { _: '800101145678', schemeID: 'NRIC' }, US.coTin, '00000']); assert.equal(cus.IndustryClassificationCode, undefined); assert.equal(inv.InvoiceLine[0].Item[0].CommodityClassification[0].ItemClassificationCode[0]._, '036');
  const c = (await api('note', { id: b.id, reason: 'berat silap sedikit', amount: 50 })).body; assert.match(c.no, /^SCN-/); await api('mi-send', { id: c.id }); await until(async () => (await get(c.id)).mi_status === 'valid'); assert.equal([...x.docs.values()][1].inv.Invoice[0].InvoiceTypeCode[0]._, '12');
  // Gabungan: pembeli tanpa e-invois sendiri dan tiket tunai. Melebihi RM10,000 perlu e-invois sendiri.
  bring('Kedai A', 'dispatch', 'Pasir'); bring('Kedai B', 'dispatch', 'Sawit'); bring('', 'dispatch', 'Pasir'); const k = await buy('Kedai A', 'dispatch'), big = await buy('Kedai B', 'dispatch'); const month = day.slice(0, 8) + '01', q = `combine?type=dispatch&from=${month}&to=${day}`, r = (await api(q)).body;
  assert.equal(r.rows.length, 2); assert.deepEqual(r.big.map((y) => y.no), [big.no]); assert.equal(s.combinable({ type: 'dispatch', from: Date.parse(month), to: Date.now() + 1e3 }, { mi: 'test', taxRate: 6, miBig: true }).rows.length, 3); assert.equal((await api('combine', { type: 'dispatch', from: '2026-01-01', to: '2026-02-05' })).status, 400);
  const m = await api('combine', { type: 'dispatch', from: month, to: day }), v = m.body; assert.equal(m.status, 200, JSON.stringify(v)); assert.equal(v.total, Math.round(r.rows.reduce((p, y) => p + y.total, 0) * 100) / 100); await until(async () => (await get(v.id)).mi_status === 'valid');
  const g = [...x.docs.values()][2].inv.Invoice[0], buyer = g.AccountingCustomerParty[0].Party[0]; assert.deepEqual([g.InvoiceTypeCode[0]._, buyer.PartyLegalEntity[0].RegistrationName[0]._, id(buyer, 0)._, id(buyer, 1)._, buyer.PostalAddress[0].CountrySubentityCode[0]._, buyer.Contact[0].Telephone[0]._], ['01', 'General Public', 'EI00000000010', 'NA', '17', 'NA']);
  assert.ok(g.InvoiceLine.every((l) => l.Item[0].CommodityClassification[0].ItemClassificationCode[0]._ === '004')); assert.ok(g.InvoiceLine.some((l) => l.Item[0].Description[0]._ === k.no)); assert.equal(Math.round(g.InvoiceLine.reduce((p, l) => p + l.TaxTotal[0].TaxAmount[0]._, 0) * 100) / 100, v.tax);
  const kk = await get(k.id); assert.equal(kk.combo.no, v.no); assert.equal((await api('mi-send', { id: k.id })).body.code, 'in_combo'); assert.equal((await api('invoice', { id: k.id, act: 'void', reason: 'tidak boleh' })).body.code, 'in_combo'); assert.equal((await api(q)).body.rows.length, 0);
  const cn = (await api('note', { id: k.id, reason: 'harga salah', amount: 10 })).body; await api('mi-send', { id: cn.id }); await until(async () => (await get(cn.id)).mi_status === 'valid'); const o = [...x.docs.values()][3].inv.Invoice[0]; assert.equal(o.BillingReference[0].InvoiceDocumentReference[0].ID[0]._, v.no); assert.equal(id(o.AccountingCustomerParty[0].Party[0], 0)._, 'EI00000000010');
  assert.equal((await api('invoices')).body.owed.n, Math.round((k.total + big.total - cn.total) * 100) / 100); assert.ok((await api('pdf-invoice?id=' + v.id)).raw.length > 1500);
  await api('invoice', { id: cn.id, act: 'void', reason: 'silap kredit' }); assert.equal((await api('invoice', { id: v.id, act: 'void', reason: 'silap gabung' })).body.status, 'void'); assert.equal((await api(q)).body.rows.length, 2);
  bring('Pak Mat'); await buy('Pak Mat'); assert.equal((await api(q.replace('dispatch', 'receive'))).body.rows.length, 1); const z = (await api('combine', { type: 'receive', from: month, to: day })).body; assert.match(z.no, /^SCON-/); await until(async () => (await get(z.id)).mi_status === 'valid');
  const sb = [...x.docs.values()].at(-1).inv.Invoice[0]; assert.deepEqual([sb.InvoiceTypeCode[0]._, id(sb.AccountingSupplierParty[0].Party[0], 0)._, id(sb.AccountingCustomerParty[0].Party[0], 0)._], ['11', 'EI00000000010', US.coTin]);
});

test('invois gabungan yang besar: nombor resit dikumpul dan cukai dipisah ikut kadar', () => {
  const lines = Array.from({ length: 700 }, (_, i) => ({ item: 'i' + i, ticket_no: `INV-2026-${String(i).padStart(4, '0')}`, product: '', net: 1, price: 10, amount: 10, tax: i % 2 ? 0.6 : 0, rate: i % 2 ? 6 : 0 })), v = { no: 'CON-1', doc: 'con', type: 'dispatch', since: 0, until: 0, party: 'General Public', lines, tax_rate: 6, tax: 210, subtotal: 7000, total: 7210 };
  const d = build(v, {}, { ...US, company: 'Kami', miTaxType: '01', miClass: '022' }, Date.now()).Invoice[0], sums = d.TaxTotal[0].TaxSubtotal.map((q) => [q.TaxCategory[0].ID[0]._, q.TaxableAmount[0]._, q.TaxAmount[0]._]);
  assert.ok(d.InvoiceLine.length < 60 && d.InvoiceLine.every((l) => l.Item[0].Description[0]._.length <= 300)); assert.deepEqual(sums, [['06', 3500, 0], ['01', 3500, 210]]); assert.equal(d.InvoiceLine.map((l) => l.Item[0].Description[0]._).join(', ').split(', ').length, 700);
});

test('nota debit dan bayaran balik: baki, bayaran, had, kod LHDN dan batal', { timeout: 60000 }, async (t) => {
  const { x, api, s, issue, get, party, day } = await start(t); await api('config', { ...US, mi: 'test', miId: 'id', miSecret: 'rahsia', taxRate: 6, taxName: 'SST' });
  const v = await issue(3), r2 = (n) => Math.round(n * 100) / 100; await api('name', { kind: 'party', id: party(), name: 'Bina Jaya', ...BUYER }); const owed = async () => (await api('invoices')).body.owed.n;
  const note = (id, kind, more) => api('note', { id, kind, reason: 'sebab yang jelas', ...more }), act = (id, a) => api('invoice', { id, act: a, reason: 'silap buat' }), code = async (p) => (await p).body.code;
  // Debit: hutang baharu yang boleh dibayar dan dikredit, tanpa had
  assert.equal((await note(v.id, 'xx', { amount: 1 })).status, 400); assert.equal(await code(note(v.id, 'dn', { items: [v.lines[0].item] })), 'no_credit');
  const d = (await note(v.id, 'dn', { amount: v.total * 2, due: day })).body; assert.match(d.no, /^DN-\d{4}-0001$/); assert.deepEqual([d.doc, d.status, d.total], ['dn', 'issued', r2(d.subtotal + d.tax)]); assert.ok(d.due);
  assert.equal(await owed(), r2(v.total + d.total)); assert.equal((await api('invoices?status=issued')).body.total, 2); assert.equal(await code(note(d.id, 'dn', { amount: 1 })), 'no_credit'); assert.equal(await code(act(v.id, 'void')), 'has_note');
  const dc = (await note(d.id, 'cn', { amount: 10 })).body; assert.deepEqual([dc.ref.no, dc.root.no, dc.mi.need.ref], [d.no, v.no, v.no]); assert.equal(await owed(), r2(v.total + d.total - dc.total));
  // Bayaran balik: hanya selepas dibayar, sehingga baki, dan tidak boleh ditanda belum bayar semula
  assert.equal(await code(note(v.id, 'rn', { amount: 10 })), 'not_paid'); await act(v.id, 'paid'); assert.equal(await code(note(v.id, 'rn', { amount: v.total + 1 })), 'too_much');
  const r = (await note(v.id, 'rn', { items: [v.lines[0].item] })).body; assert.match(r.no, /^RN-/); assert.deepEqual([(await get(v.id)).refunded, (await get(v.id)).debited, r.status], [r.total, d.total, 'paid']); assert.equal(await code(act(v.id, 'unpaid')), 'has_note'); assert.equal(await code(note(r.id, 'cn', { amount: 1 })), 'no_credit');
  await act(d.id, 'paid'); assert.equal(await owed(), 0); assert.equal((await api('invoices?status=notes')).body.total, 3);
  // LHDN: semuanya merujuk invois asal
  await api('mi-send', { id: v.id }); await until(async () => (await get(v.id)).mi_status === 'valid'); const uuid = (await get(v.id)).mi_uuid;
  for (const [n, type] of [[d, '03'], [dc, '02'], [r, '04']]) {
    assert.equal((await api('mi-send', { id: n.id })).status, 200); await until(async () => (await get(n.id)).mi_status === 'valid'); const inv = [...x.docs.values()].find((k) => k.no === n.no).inv.Invoice[0];
    assert.deepEqual([inv.InvoiceTypeCode[0]._, inv.BillingReference[0].InvoiceDocumentReference[0].UUID[0]._, inv.LegalMonetaryTotal[0].PayableAmount[0]._], [type, uuid, n.total]);
    assert.ok((await api('pdf-invoice?id=' + n.id)).raw.length > 1500);
  }
  const csv = (await api(`export-invoices?from=${day}&to=${day}&lang=en`)).raw.toString(); assert.match(csv, /Debit note/); assert.match(csv, /Refund note/); assert.ok(csv.includes(`-${r.total}`) && !csv.includes(`-${d.total}`));
  const pub = s.publicInvoice(s.invoice(d.id)); assert.deepEqual([pub.document, pub.for_invoice, pub.credited], ['debit_note', v.no, dc.total]);
  assert.equal(await code(act(d.id, 'void')), 'has_note'); assert.equal((await act(dc.id, 'void')).body.mi_status, 'cancelled'); assert.equal(await code(act(d.id, 'void')), 'has_payment'); await act(d.id, 'unpaid'); for (const n of [d, r]) assert.equal((await act(n.id, 'void')).body.mi_status, 'cancelled'); assert.equal((await act(v.id, 'unpaid')).status, 200); assert.equal(await owed(), v.total);
  // Belian self-billed: 13 dan 14
  await api('price', { type: 'receive', product: 'Sawit', party: '', price: 40, since: '2020-01-01' });
  s.weighOut(s.weighIn({ vehicle: 'lori', type: 'receive', plate: 'KAA1', party: 'Pak Mat', product: 'Sawit', driver: '', do_no: '', remarks: '' }, W(32000), O).id, OUT, W(12000), O);
  await api('name', { kind: 'party', id: s.get("SELECT id FROM parties WHERE name='Pak Mat'").id, name: 'Pak Mat', ...BUYER, tin: 'EI00000000010', id_type: 'NRIC', id_no: '800101145678', selfb: true });
  const b = (await api('invoice', { type: 'receive', party: 'Pak Mat', from: day, to: day })).body; await api('mi-send', { id: b.id }); await until(async () => (await get(b.id)).mi_status === 'valid'); await act(b.id, 'paid');
  for (const [k, type, pre] of [['dn', '13', 'SDN-'], ['rn', '14', 'SRN-']]) { const n = (await note(b.id, k, { amount: 20 })).body; assert.ok(n.no.startsWith(pre)); await api('mi-send', { id: n.id }); await until(async () => (await get(n.id)).mi_status === 'valid'); assert.equal([...x.docs.values()].at(-1).inv.Invoice[0].InvoiceTypeCode[0]._, type); }
});
});
