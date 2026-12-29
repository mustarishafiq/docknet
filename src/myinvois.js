'use strict';
// Menghantar invois, nota kredit, nota debit, nota bayaran balik, self-billed dan invois gabungan ke MyInvois LHDN: UBL JSON versi 1.0. Rujukan: sdk.myinvois.hasil.gov.my
const crypto = require('node:crypto');
const { call, reason } = require('./web');
const HOSTS = { test: ['https://preprod-api.myinvois.hasil.gov.my', 'https://preprod.myinvois.hasil.gov.my'], live: ['https://api.myinvois.hasil.gov.my', 'https://myinvois.hasil.gov.my'] };
const MIN = 6e4, HOUR = 60 * MIN, LINES = 180; // had LHDN 300 KB setiap invois
const sen = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const clean = (s, n) => [...String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()].slice(0, n).join('');
const isTin = (s) => /^[A-Z]{1,2}\d{8,12}$/.test(s || '');
const ID_OK = { BRN: /^(NA|[A-Z0-9-]{4,20})$/, NRIC: /^\d{12}$/, PASSPORT: /^[A-Z0-9]{5,12}$/, ARMY: /^[A-Z0-9]{5,12}$/ };
const phoneOf = (s, my) => { const n = String(s || '').split(/[\/,;]/)[0].replace(/[^\d+]/g, ''); if (n.startsWith('+')) return n; if (my && /^0/.test(n)) return '+6' + n; if (my && /^60\d{7,}/.test(n)) return '+' + n; return n; };
const linkOf = (v) => (v.mi_uuid && v.mi_long && HOSTS[v.mi_env] ? `${HOSTS[v.mi_env][1]}/${v.mi_uuid}/share/${v.mi_long}` : null);

const us = (c) => ({ name: c.company, tin: c.coTin, id_type: 'BRN', id_no: c.coBrn, sst: c.coSst, address: c.address, city: c.coCity, postcode: c.coPost, state: c.coState, country: 'MYS', phone: c.phone, email: c.email, msic: c.coMsic, activity: c.coActivity });
// Pembeli atau pembekal dalam invois gabungan, mengikut garis panduan LHDN
const PUBLIC = { name: 'General Public', tin: 'EI00000000010', id_type: 'BRN', id_no: 'NA', address: 'NA', city: '', postcode: '', state: '17', country: 'MYS', phone: 'NA', email: 'NA' };
const isPublic = (v) => v.doc === 'con' || !!v.combo || v.root?.doc === 'con';
const KIND = { cn: '2', dn: '3', rn: '4' }; // angka kedua kod jenis LHDN; yang lain 1 (invois)
const target = (v) => (KIND[v.doc] ? v.combo || v.root : null); // invois di LHDN yang diubah oleh nota ini
// Medan yang masih kosong atau tidak sah, supaya skrin boleh tunjuk apa yang perlu dilengkapkan.
function gaps(p, own) {
  const my = (p.country || 'MYS') === 'MYS', ph = phoneOf(p.phone, my), out = [];
  if (!isTin(p.tin)) out.push('tin'); if (!(ID_OK[p.id_type || 'BRN'] || ID_OK.BRN).test(p.id_no || '')) out.push('id_no');
  if (!clean(p.address, 9)) out.push('address'); if (!clean(p.city, 9)) out.push('city'); if (my && !/^\d{5}$/.test(p.postcode || '')) out.push('postcode'); if (my && !/^(0[1-9]|1[0-6])$/.test(p.state || '')) out.push('state');
  if (!/^\+?\d{8,19}$/.test(ph)) out.push('phone');
  if (own) { if (!/^\d{5}$/.test(p.msic || '')) out.push('msic'); if (!clean(p.activity, 9)) out.push('activity'); }
  return out;
}

// --- dokumen UBL ---
const V = (x, a) => [{ _: x, ...a }], money = (n) => V(sen(n), { currencyID: 'MYR' });
function addressLines(s) {
  const out = []; for (let l of String(s || '').split('\n')) { l = clean(l, 500); while (l.length > 150) { const at = Math.max(l.lastIndexOf(',', 149), l.lastIndexOf(' ', 149)), k = at > 40 ? at + 1 : 150; out.push(l.slice(0, k).trim()); l = l.slice(k).trim(); } if (l) out.push(l); }
  return out.slice(0, 3);
}
function party(p, own) {
  const my = (p.country || 'MYS') === 'MYS', ids = [['TIN', p.tin], [p.id_type || 'BRN', p.id_no], ['SST', p.sst || 'NA'], ['TTX', 'NA']];
  return [{
    ...(own ? { IndustryClassificationCode: V(p.msic, { name: clean(p.activity, 300) }) } : {}),
    PartyIdentification: ids.map(([schemeID, x]) => ({ ID: V(x, { schemeID }) })),
    PostalAddress: [{ CityName: V(clean(p.city, 50)), PostalZone: V(clean(p.postcode, my ? 5 : 50)), CountrySubentityCode: V(my ? p.state : '17'), AddressLine: addressLines(p.address).map((l) => ({ Line: V(l) })), Country: [{ IdentificationCode: V(p.country || 'MYS', { listID: 'ISO3166-1', listAgencyID: '6' }) }] }],
    PartyLegalEntity: [{ RegistrationName: V(clean(p.name, 300)) }],
    Contact: [{ Telephone: V(p.phone === 'NA' ? 'NA' : phoneOf(p.phone, my)), ...(p.email ? { ElectronicMail: V(clean(p.email, 320)) } : {}) }],
  }];
}
function linesOf(v) {
  const flat = (l, text) => ({ text, one: true, price: l.amount, amount: l.amount, tax: l.tax, rate: l.rate });
  if (v.lines.length <= LINES) return v.lines.map((l) => (v.doc === 'con' ? flat(l, [l.ticket_no, l.item[0] === 'i' ? '' : l.product].filter(Boolean).join(', ')) : l.item === 'a' ? flat(l, l.product) : { text: [l.product, l.plate, l.unit, l.ticket_no].filter(Boolean).join(', '), net: l.net, price: l.price, amount: l.amount }));
  if (v.doc === 'con') { // banyak resit: beberapa nombor dalam satu baris, dipisah ikut kadar cukai
    const out = []; for (const l of [...v.lines].sort((a, b) => a.rate - b.rate)) { let g = out.at(-1); if (!g || g.rate !== l.rate || g.text.length + l.ticket_no.length > 296) out.push(g = { text: '', one: true, amount: 0, tax: 0, rate: l.rate }); g.text += (g.text && ', ') + l.ticket_no; g.amount = g.price = sen(g.amount + l.amount); g.tax = sen(g.tax + l.tax); }
    return out;
  }
  const m = new Map(); // terlalu banyak muatan untuk satu dokumen: kumpul ikut produk dan harga
  for (const l of v.lines) { const k = `${l.product.toLowerCase()}|${l.price}`, g = m.get(k) || { product: l.product, n: 0, net: 0, price: l.price, amount: 0 }; g.n++; g.net += l.net; g.amount = sen(g.amount + l.amount); m.set(k, g); }
  return [...m.values()].map((g) => ({ ...g, text: `${g.product}, ${g.n} loads` }));
}
function build(v, other, c, at) {
  const iso = new Date(at).toISOString(), day = (t) => new Date(t).toLocaleDateString('sv-SE'), self = v.type === 'receive', pub = isPublic(v), to = target(v), kind = (rate) => (rate > 0 ? c.miTaxType : '06'); let sum = 0, paid = 0;
  const who = pub ? PUBLIC : { ...other, name: v.party }, cls = pub ? '004' : self ? ((other.country || 'MYS') === 'MYS' ? '036' : '034') : c.miClass, sums = new Map();
  const sub = (k, base, amount, more) => ({ TaxableAmount: money(base), TaxAmount: money(amount), ...more, TaxCategory: [{ ID: V(k), TaxScheme: [{ ID: V('OTH', { schemeID: 'UN/ECE 5153', schemeAgencyID: '6' }) }] }] });
  const lines = linesOf(v).map((l, i, all) => { // cukai setiap baris dibundarkan supaya jumlahnya tepat sama dengan cukai invois
    const rate = l.rate ?? v.tax_rate, k = kind(rate); sum = sen(sum + l.amount); const upTo = l.tax != null ? sen(paid + l.tax) : i === all.length - 1 ? v.tax : sen(sum * rate / 100), t = sen(upTo - paid), s = sums.get(k) || [0, 0]; paid = upTo; sums.set(k, [sen(s[0] + l.amount), sen(s[1] + t)]);
    return { ID: V(String(i + 1).padStart(3, '0')), InvoicedQuantity: l.one ? V(1, { unitCode: 'C62' }) : V(Math.round(l.net) / 1000, { unitCode: 'TNE' }), LineExtensionAmount: money(l.amount), TaxTotal: [{ TaxAmount: money(t), TaxSubtotal: [sub(k, l.amount, t, { Percent: V(rate) })] }], Item: [{ CommodityClassification: [{ ItemClassificationCode: V(cls, { listID: 'CLASS' }) }], Description: V(clean(l.text, 300) || 'Goods') }], Price: [{ PriceAmount: V(l.price, { currencyID: 'MYR' }) }], ItemPriceExtension: [{ Amount: money(l.amount) }] };
  });
  // Self-billed: pembekal ialah pihak lain, dan kita pembeli yang mengeluarkannya. MSIC pembekal tidak diketahui.
  const [seller, buyer] = self ? [party({ ...who, msic: '00000', activity: 'NA' }, true), party(us(c))] : [party(us(c), true), party(who)];
  return {
    _D: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2', _A: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2', _B: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
    Invoice: [{
      ID: V(v.no), IssueDate: V(iso.slice(0, 10)), IssueTime: V(iso.slice(11, 19) + 'Z'), InvoiceTypeCode: V((self ? '1' : '0') + (KIND[v.doc] || '1'), { listVersionID: '1.0' }), DocumentCurrencyCode: V('MYR'), TaxCurrencyCode: V('MYR'),
      InvoicePeriod: [{ StartDate: V(day(v.since)), EndDate: V(day(v.until)) }],
      ...(to ? { BillingReference: [{ InvoiceDocumentReference: [{ ID: V(to.no), UUID: V(to.mi_uuid) }] }] } : {}),
      AccountingSupplierParty: [{ Party: seller }], AccountingCustomerParty: [{ Party: buyer }],
      TaxTotal: [{ TaxAmount: money(v.tax), TaxSubtotal: [...sums].map(([k, [base, amount]]) => sub(k, base, amount)) }],
      LegalMonetaryTotal: [{ LineExtensionAmount: money(v.subtotal), TaxExclusiveAmount: money(v.subtotal), TaxInclusiveAmount: money(v.total), PayableAmount: money(v.total) }],
      InvoiceLine: lines,
    }],
  };
}

// Mesej ralat LHDN berlapis-lapis; ambil yang paling dalam, dalam kedua-dua bahasa.
function why(...errs) {
  const en = [], ms = [], tidy = (s) => String(s).replace(/\s*(Please refer to|Sila rujuk)?\s*https?:\/\/\S+/gi, '').trim();
  const dig = (e) => {
    if (!e) return; if (typeof e === 'string') return void en.push(tidy(e));
    const kids = [...(Array.isArray(e.innerError) ? e.innerError : e.innerError ? [e.innerError] : []), ...(e.details || [])].filter(Boolean);
    if (kids.length) return kids.forEach(dig);
    const m = e.error && typeof e.error === 'object' ? null : e.error || e.message; if (!m) return dig(typeof e.error === 'object' ? e.error : null);
    en.push(tidy(m)); if (e.errorMS || e.errorMs) ms.push(tidy(e.errorMS || e.errorMs));
  };
  errs.forEach(dig); const j = (a) => [...new Set(a.filter(Boolean))].slice(0, 6).join('\n').slice(0, 900);
  return JSON.stringify(ms.length && ms.length === en.length ? [j(en), j(ms)] : [j(en) || 'MyInvois did not say why']);
}

function makeMi({ store, cfg, closed, AppError, hosts = HOSTS }) {
  let token = null, pause = 0, tries = 0, busy = false, error = null;
  const base = () => hosts[cfg().mi]?.[0], buyerOf = (v) => store.get('SELECT * FROM parties WHERE name=?', v.party) || {};
  const set = (id, f) => store.run(`UPDATE invoices SET ${Object.keys(f).map((k) => `mi_${k}=?`).join(',')} WHERE id=?`, ...Object.values(f), id);
  class Stop extends Error { constructor(m, wait) { super(m); this.wait = wait; } } // berhenti sementara untuk semua invois
  async function login(c, fresh) {
    const key = `${c.mi}|${c.miId}|${c.miSecret}`; if (!fresh && token?.key === key && token.until > Date.now()) return token.v;
    token = null; const r = await call(`${base()}/connect/token`, { method: 'POST', timeout: 20e3, max: 1 << 20, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.miId, client_secret: c.miSecret, grant_type: 'client_credentials', scope: 'InvoicingAPI' }).toString() });
    let b = {}; try { b = JSON.parse(r.body.toString()); } catch { /* bukan JSON */ }
    if (r.status === 429) throw new Stop('MyInvois is busy. It will be tried again.', MIN);
    if (r.status >= 500) throw new Stop(`MyInvois answered ${r.status}`, 0);
    if (!b.access_token) throw new Stop('MyInvois rejected the client ID or secret', 10 * MIN);
    token = { key, v: b.access_token, until: Date.now() + Math.max(60, (b.expires_in || 3600) - 300) * 1000 }; return token.v;
  }
  async function ask(path, o = {}, again) {
    const c = cfg(), t = await login(c, again), r = await call(`${base()}/api/v1.0/${path}`, { timeout: 40e3, max: 16 << 20, ...o, headers: { Accept: 'application/json', 'Accept-Language': 'en', ...(o.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${t}` } });
    if (r.status === 401 && !again) return ask(path, o, true);
    let b = null; try { b = JSON.parse(r.body.toString()); } catch { /* kosong */ }
    if (r.status === 401) throw new Stop('MyInvois rejected the client ID or secret', 10 * MIN);
    if (r.status === 429) throw new Stop('MyInvois is busy. It will be tried again.', Math.max(MIN, (r.wait || 0) * 1000));
    if (r.status >= 500) throw new Stop(`MyInvois answered ${r.status}`, 0);
    return { ok: r.ok, status: r.status, b };
  }
  const note = (v, act, more) => store.audit('MyInvois', 'einvoice', null, { name: v.no, act, ...more });

  // Terima keadaan dokumen daripada LHDN.
  async function took(v, d) {
    const st = String(d.status || '').toLowerCase();
    if (st === 'valid') { if (v.mi_status !== 'valid') note(v, 'valid', { uuid: v.mi_uuid }); return set(v.id, { status: 'valid', long: d.longId || v.mi_long, valid_at: Date.parse(d.dateTimeValidated) || v.mi_valid_at || Date.now(), error: null, unsure: 0 }); }
    if (st === 'cancelled') { if (v.mi_status !== 'cancelled') note(v, 'cancelled'); return set(v.id, { status: 'cancelled', long: d.longId || v.mi_long, error: d.documentStatusReason ? JSON.stringify([clean(d.documentStatusReason, 300)]) : null, unsure: 0 }); }
    if (st === 'invalid') {
      const x = d.validationResults ? d : (await ask(`documents/${v.mi_uuid}/details`)).b || {}, bad = (x.validationResults?.validationSteps || []).filter((s) => String(s.status).toLowerCase() === 'invalid').map((s) => s.error), e = why(...bad);
      // Penghantaran pertama sebenarnya sudah sampai: guna dokumen itu, bukan salinan yang ditolak
      const twin = /DV302/.test(JSON.stringify(bad)) || /duplicat/i.test(e) ? [...e.matchAll(/UUID:?\s*([A-Z0-9]{20,40})/g)].map((m) => m[1]).find((u) => u !== v.mi_uuid) : null;
      if (twin) return set(v.id, { status: 'sent', uuid: twin, sub: null, next: Date.now(), tries: 0 });
      note(v, 'invalid'); return set(v.id, { status: 'invalid', error: e, unsure: 0 });
    }
    set(v.id, { next: Date.now() + [4e3, 4e3, 5e3, 15e3, 30e3, MIN, 5 * MIN][Math.min(6, v.mi_tries)], tries: v.mi_tries + 1 });
  }
  async function check(v) {
    if (v.mi_sub) { const r = await ask(`documentsubmissions/${v.mi_sub}?pageNo=1&pageSize=100`), d = r.b?.documentSummary?.find((x) => x.uuid === v.mi_uuid); if (r.ok && d) return took(v, d); if (r.ok) return took(v, { status: 'submitted' }); }
    const r = await ask(`documents/${v.mi_uuid}/details`); if (r.ok && r.b) return took(v, r.b);
    return took(v, { status: 'submitted' });
  }
  async function submit(v) {
    const c = cfg(), buyer = buyerOf(v);
    if (v.mi_unsure) { // jawapan penghantaran lepas tidak sampai: semak dahulu supaya tidak dihantar dua kali
      const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z', q = new URLSearchParams({ pageNo: 1, pageSize: 100, issueDateFrom: iso(v.mi_at - HOUR), issueDateTo: iso(v.mi_at + HOUR), ...(v.type === 'dispatch' ? { InvoiceDirection: 'Sent' } : {}) }), r = await ask(`documents/recent?${q}`);
      if (!r.ok) throw new Stop(`MyInvois answered ${r.status}`, 0);
      const d = (r.b?.result || []).find((x) => x.internalId === v.no && !/^(invalid|cancelled)$/i.test(x.status));
      if (d) return void set(v.id, { status: 'sent', uuid: d.uuid, sub: d.submissionUID || d.submissionUid || null, next: Date.now(), tries: 0 });
    }
    if (gaps(us(c), true).length) return void set(v.id, { status: 'invalid', error: JSON.stringify(['Complete your company details in Settings, MyInvois first']) });
    if (!isPublic(v) && gaps(buyer).length) return void set(v.id, { status: 'invalid', error: JSON.stringify(['Complete the tax details for this company first']) });
    // Masa dokumen dikekalkan semasa mencuba semula: LHDN menolak salinan yang sama dalam 2 jam
    const at = v.mi_unsure && v.mi_at > Date.now() - 2 * HOUR ? v.mi_at : Math.floor(Date.now() / 1000) * 1000 - 5000, text = Buffer.from(JSON.stringify(build(v, buyer, c, at)));
    if (text.length > 300 * 1024) return void set(v.id, { status: 'invalid', error: JSON.stringify(['This invoice has too many products for one e-invoice. Void it and make smaller ones.']) });
    set(v.id, { at, unsure: 1 });
    const r = await ask('documentsubmissions/', { method: 'POST', body: JSON.stringify({ documents: [{ format: 'JSON', document: text.toString('base64'), documentHash: crypto.createHash('sha256').update(text).digest('hex'), codeNumber: v.no }] }) });
    const ok = r.b?.acceptedDocuments?.find((x) => x.invoiceCodeNumber === v.no), no = r.b?.rejectedDocuments?.find((x) => x.invoiceCodeNumber === v.no);
    if (ok) return void set(v.id, { status: 'sent', uuid: ok.uuid, sub: r.b.submissionUid || r.b.submissionUID, error: null, unsure: 0, tries: 0, next: Date.now() + 3000 });
    if (r.status === 422 && !no) return void set(v.id, { next: Date.now() + MIN }); // kiriman yang sama: cari dokumen yang sudah diterima
    if (no || !r.ok) { note(v, 'invalid'); return void set(v.id, { status: 'invalid', error: why(no?.error || r.b?.error || r.b || `MyInvois answered ${r.status}`), unsure: 0 }); }
    throw new Stop(`MyInvois answered ${r.status}`, 0);
  }
  const fail = (e) => { error = e instanceof Stop ? e.message : reason(e); pause = Date.now() + (e.wait || Math.min(10 * MIN, 15e3 * 2 ** tries)); tries++; };
  async function tick() {
    const c = cfg(); if (busy || closed() || c.mi === 'off' || pause > Date.now() || !c.miId || !c.miSecret) return;
    const row = store.get("SELECT id FROM invoices WHERE mi_status IN ('queued','sent') AND mi_env=? AND mi_next<=? ORDER BY mi_next, id LIMIT 1", c.mi, Date.now()); if (!row) return;
    busy = true;
    try { const v = store.invoice(row.id); await (v.mi_status === 'queued' ? submit(v) : check(v)); error = null; tries = 0; } catch (e) { if (!closed()) fail(e); } finally { busy = false; }
  }
  // Tunggu kerja latar selesai sebelum tindakan pengguna, supaya dua permintaan tidak bercanggah.
  const alone = async (fn) => { for (let i = 0; busy && i < 900; i++) await new Promise((r) => setTimeout(r, 50)); if (busy) throw new AppError(409, 'busy', 'MyInvois is busy. Try again in a while.'); busy = true; try { return await fn(); } catch (e) { if (e instanceof AppError) throw e; throw new AppError(502, 'myinvois', e instanceof Stop ? e.message : reason(e)); } finally { busy = false; } };
  const on = () => { if (cfg().mi === 'off') throw new AppError(409, 'mi_off', 'Turn on MyInvois in Settings first'); };
  const need = (v) => {
    const p = buyerOf(v), to = target(v);
    return { us: gaps(us(cfg()), true), buyer: isPublic(v) ? [] : gaps(p), self: v.type === 'receive' && !isPublic(v) && !p.selfb, ref: to && !(to.mi_status === 'valid' && to.mi_env === cfg().mi) ? to.no : null };
  };

  return {
    tick, linkOf,
    now: () => { pause = 0; tries = 0; token = null; error = null; },
    status: () => ({ ...Object.fromEntries(['queued', 'sent', 'valid', 'invalid'].map((k) => [k, store.get('SELECT COUNT(*) n FROM invoices WHERE mi_status=? AND mi_env=?', k, cfg().mi).n])), error, need: gaps(us(cfg()), true) }),
    view: (v) => ({ ...v, mi: { on: cfg().mi, need: need(v), link: linkOf(v), busy: error, party: buyerOf(v).id ?? null } }),
    queue(v, auto) {
      on(); if (!v.doc && v.combo) throw new AppError(409, 'in_combo', `This is already in ${v.combo.no}. Issue a credit note instead.`);
      if (v.status === 'void') throw new AppError(409, 'void', 'The invoice is already voided');
      if (['queued', 'sent', 'valid'].includes(v.mi_status) && v.mi_env === cfg().mi) throw new AppError(409, 'mi_sent', 'This invoice is already sent to MyInvois');
      if (v.mi_env === 'live' && ['sent', 'valid'].includes(v.mi_status)) throw new AppError(409, 'mi_sent', 'This invoice is already sent to MyInvois');
      if (!/^(RM|MYR)$/i.test(v.currency.trim())) throw new AppError(409, 'mi_cur', 'Only invoices in RM can be sent to MyInvois');
      const n = need(v); if (n.self) throw new AppError(409, 'mi_self', 'This supplier issues their own e-invoice');
      if (n.ref) throw new AppError(409, 'mi_ref', `Send ${n.ref} to MyInvois first`);
      const bad = n.us.length ? ['mi_us', 'Complete your company details in Settings, MyInvois first'] : n.buyer.length ? ['mi_buyer', 'Complete the tax details for this company first'] : null;
      if (bad && !auto) throw new AppError(409, ...bad);
      set(v.id, { status: bad ? 'invalid' : 'queued', env: cfg().mi, uuid: null, sub: null, long: null, valid_at: null, error: bad ? JSON.stringify([bad[1]]) : null, next: Date.now(), tries: 0, ...(v.mi_unsure && v.mi_env === cfg().mi ? {} : { unsure: 0, at: null }) });
    },
    refresh: (id) => alone(async () => { on(); const v = store.invoice(id); if (v.mi_uuid && v.mi_env === cfg().mi) await check(v); }),
    // Dipanggil sebelum invois dibatalkan di sini. LHDN hanya membatalkan dalam tempoh 72 jam selepas sah.
    async cancel(id, why2, noted) {
      const v = store.invoice(id); if (!['queued', 'sent', 'valid'].includes(v.mi_status) || (v.mi_env === 'test' && cfg().mi !== 'test')) return;
      if (noted && v.mi_status === 'valid') return;
      return alone(async () => {
        const x = store.invoice(id);
        if (x.mi_status === 'queued' && !x.mi_unsure) return void set(id, { status: '', env: '', error: null });
        if (['queued', 'sent'].includes(x.mi_status)) throw new AppError(409, 'mi_wait', 'MyInvois is still checking this invoice. Try again in a while.');
        if (x.mi_status !== 'valid') return;
        if (cfg().mi !== x.mi_env) throw new AppError(409, 'mi_off', 'Turn on MyInvois in Settings first');
        const r = await ask(`documents/state/${x.mi_uuid}/state`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled', reason: clean(why2, 300) }) });
        if (r.ok) { note(x, 'cancelled'); return void set(id, { status: 'cancelled' }); }
        const t = JSON.stringify(r.b || '');
        if (/OperationPeriodOver/i.test(t)) throw new AppError(409, 'mi_late', 'MyInvois only cancels an invoice within 72 hours.');
        await check(x); if (store.invoice(id).mi_status === 'cancelled') return;
        throw new AppError(409, 'mi_no', JSON.parse(why(r.b?.error || r.b))[0]);
      });
    },
    ready() { on(); if (gaps(us(cfg()), true).length) throw new AppError(409, 'mi_us', 'Complete your company details in Settings, MyInvois first'); },
    test: () => alone(async () => { on(); await login(cfg(), true); const c = cfg(); if (!isTin(c.coTin) || !c.coBrn) return { ok: true, tin: null }; const r = await ask(`taxpayer/validate/${encodeURIComponent(c.coTin)}?idType=BRN&idValue=${encodeURIComponent(c.coBrn)}`); pause = 0; error = null; return { ok: true, tin: r.ok }; }),
    tin: (tin, type, no) => alone(async () => { on(); const r = await ask(`taxpayer/validate/${encodeURIComponent(tin)}?idType=${type}&idValue=${encodeURIComponent(no)}`); return { ok: r.ok }; }),
  };
}
module.exports = { makeMi, build, gaps, us, why, linkOf, isTin, ID_OK };
