'use strict';
// Slip, invois dan laporan dalam PDF. Dibuat di server supaya boleh dilampirkan pada emel tanpa browser.
const { Pdf } = require('./pdf');
const qr = require('./qr');
const { linkOf } = require('./myinvois');
const I18N = require('../public/lang');
const INK = '#14213a', SOFT = '#556078', BLUE = '#1b4fd8';
const kg = (n) => (n == null ? '–' : Number(n).toLocaleString('en-MY', { maximumFractionDigits: 3 }));
const cash = (n, c = '') => `${c ? c + ' ' : ''}${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tools = (lang) => {
  const { L, TR } = I18N.make(lang), loc = lang === 'ms' ? 'ms-MY' : 'en-MY';
  return { L, TR, day: (t) => new Date(t).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }), time: (t) => (t ? new Date(t).toLocaleString(loc, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/[\u202f\u00a0]/g, ' ') : '–') };
};
function letterhead(d, c, title, no, note) {
  const right = d.w - d.m, half = right - 210;
  d.text(title, right, d.y + 16, { size: 15, bold: true, align: 'right', color: BLUE }).text(no, right, d.y + 32, { size: 10, align: 'right' });
  if (note) d.text(note, right, d.y + 46, { size: 10, bold: true, align: 'right', color: '#b3261e' });
  d.para(c.company, d.m, half - d.m, { size: 15, bold: true });
  for (const l of [c.address, [c.phone, c.email].filter(Boolean).join('   '), c.regNo]) if (l) d.para(l, d.m, half - d.m, { size: 9, color: SOFT });
  d.y = Math.max(d.y, d.m + 50) + 8; d.line(d.m, d.y, right, d.y, INK, 1.2); d.y += 12;
}
function pairs(d, list, cols = 2) {
  const w = (d.w - 2 * d.m) / cols; let i = 0;
  for (const [k, v] of list.filter((x) => x[1])) { const x = d.m + (i % cols) * w; d.text(k, x, d.y + 10, { size: 9, color: SOFT, max: 88 }).text(v, x + 92, d.y + 10, { size: 10, bold: true, max: w - 100 }); if (++i % cols === 0) d.y += 16; }
  if (i % cols) d.y += 16;
  d.y += 8;
}
const TYPE = { receive: 'Delivery', dispatch: 'Collection' }, VEH = { lori: 'Lorry', container: 'Trailer', tank: 'Tanker' };

const r3 = (n) => Math.round(n * 1000) / 1000, raw = (t) => r3(t.net + (t.cut || 0)); // DO dibandingkan dengan berat sebelum potongan
const cutText = (x, L, short) => [short ? '' : L('{0} kg deducted', kg(x.cut)), [x.cut_kg && `${kg(x.cut_kg)} kg`, x.cut_pct && `${x.cut_pct}%`].filter(Boolean).join(' + '), x.cut_why].filter(Boolean).join(', ');
const DUE = { road_tax: 'Road tax', inspect: 'PUSPAKOM inspection', licence: 'Driving licence', calib: 'Calibration certificate' };
const dueLine = (x, L) => `${x.name}, ${L(DUE[x.kind])}: ${x.days < 0 ? L('expired {0}', x.on) : L('until {0}', x.on)}`;
const PAY = { transfer: 'Bank transfer', cash: 'Cash', cheque: 'Cheque', card: 'Card', qr: 'QR or e-wallet', other: 'Other' };
const payName = (v) => (v.type === 'dispatch' ? 'Receipt' : 'Payment voucher');
function slip(t, c, lang, order) {
  const { L, time, day } = tools(lang), box = t.vehicle === 'container', d = new Pdf(box ? 'a4' : 'a5l', 32), KIND = { trailer: L('Chassis'), container: L('Container') }, STATE = { empty: L('Empty'), full: L('Loaded') };
  const src = (s) => (s === 'manual' ? ' (manual)' : s === 'sim' ? L(' (SIMULATED)') : s === 'tare' ? L(' (recorded {0})', day(t.tare_at)) : ''), less = (w) => (t.driver_varies ? (w ? ` (${L('less driver {0} kg', kg(w))})` : L(' (without driver)')) : '');
  letterhead(d, c, L('WEIGHING SLIP'), t.ticket_no, t.status === 'void' ? L('VOID') : t.status === 'open' ? L('STILL ON SITE') : '');
  pairs(d, [[L('Plate'), t.plate], [L('Vehicle'), L(VEH[t.vehicle])], !box && [L('Purpose'), L(TYPE[t.type])], [L('Company'), t.party], [L('Product'), t.product], [L('Driver'), [...new Set([t.driver, t.out_driver])].filter(Boolean).join(', ')], [L('DO number'), t.do_no], [L('Order'), order], [L('Notes'), t.remarks]].filter(Boolean));
  if (box) {
    const text = (w) => (w.units.length ? w.units.map((u) => { const b = t.boxes.find((x) => x.id === u.box); return `${b.number} ${STATE[u.state].toLowerCase()}`; }).join(' + ') : L('prime mover only'));
    d.table([{ label: L('Weighing'), w: 5, get: (w) => w }, { label: L('Time'), w: 3, get: (w) => w }, { label: 'kg', w: 2, get: (w) => w }].map((x, i) => ({ ...x, align: i === 2 ? 'right' : '', get: (r) => r[i] })), t.weighings.map((w, i) => [`${i + 1}. ${text(w)}${less(w.dw)}${src(w.source)}`, time(w.at), kg(w.weight)]));
    d.y += 14;
    d.table([['Unit', 4], [L('Empty'), 2], [L('Loaded'), 2], [L('Goods'), 2]].map(([label, w], i) => ({ label, w, align: i ? 'right' : '', bold: i === 3, get: (r) => r[i] })), [[L('Prime mover'), kg(t.truck), '', ''], ...t.boxes.map((b) => [`${KIND[b.kind]} ${b.number}${b.product ? `, ${b.product}` : ''}`, kg(b.empty_w) + (b.empty_manual != null ? '*' : ''), kg(b.full_w), kg(b.net) + (b.cut ? '**' : '')])]);
    d.y += 5; for (const b of t.boxes) if (b.cut) d.para(`** ${b.number}: ${cutText(b, L)}`, d.m, d.w - 2 * d.m, { size: 9, color: SOFT });
  } else {
    d.table([['', 4], [L('Time'), 4], ['Operator', 3], ['kg', 3]].map(([label, w], i) => ({ label, w, align: i === 3 ? 'right' : '', get: (r) => r[i] })), [[L('In') + less(t.in_dw) + src(t.in_source), time(t.in_at), t.in_by, kg(t.in_weight)], [L('Out') + less(t.out_dw) + src(t.out_source), time(t.out_at), t.out_by || '', kg(t.out_weight)]], { size: 10 });
    if (t.cut) { d.y += 6; for (const [k, v] of [[L('Before deduction'), kg(r3(t.net + t.cut))], [`${L('Deduction')}: ${cutText(t, L, true)}`, `-${kg(t.cut)}`]]) { d.text(k, d.m + 6, d.y + 10, { size: 10, color: SOFT, max: 380 }).text(v, d.w - d.m - 6, d.y + 10, { size: 10, align: 'right' }); d.y += 15; } }
  }
  d.y += 8; if (!box || t.net != null) { d.rect(d.m, d.y, d.w - 2 * d.m, 30, '#e3ebff').text(box ? L('GOODS OUT (kg)') : L('NET WEIGHT'), d.m + 10, d.y + 20, { size: 11, bold: true }).text(`${kg(t.net)} kg`, d.w - d.m - 10, d.y + 21, { size: 15, bold: true, align: 'right' }); d.y += 40; }
  if (t.do_weight != null && t.net != null && !box) d.para(`${L('Weight on the DO')}: ${kg(t.do_weight)} kg, ${L('difference {0} kg', (raw(t) > t.do_weight ? '+' : '') + kg(Math.round((raw(t) - t.do_weight) * 10) / 10))}`, d.m, d.w - 2 * d.m, { size: 9, color: SOFT });
  if (t.edits?.length) d.para(L('Corrected {0} by {1}', time(t.edits[0].at), t.edits[0].by), d.m, d.w - 2 * d.m, { size: 9, color: SOFT });
  const y = Math.max(d.y + 34, d.h - 52), w = (d.w - 2 * d.m - 40) / 2;
  ['Operator', L('Driver')].forEach((s, i) => { const x = d.m + i * (w + 40); d.line(x, y, x + w, y, INK).text(s, x, y + 13, { size: 9, color: SOFT }); });
  return d.end();
}
const docName = (v) => ({ cn: 'Credit note', dn: 'Debit note', rn: 'Refund note', con: 'Combined invoice' }[v.doc] || (v.type === 'dispatch' ? 'Invoice' : 'Supplier statement'));
function invoice(v, c, lang) {
  const { L, TR, day, time } = tools(lang), d = new Pdf('a4', 40), sale = v.type === 'dispatch', self = !sale && v.mi_status === 'valid', con = v.doc === 'con', owed = !v.doc || v.doc === 'dn';
  const TITLE = { cn: [L('CREDIT NOTE'), L('SELF-BILLED CREDIT NOTE')], dn: [L('DEBIT NOTE'), L('SELF-BILLED DEBIT NOTE')], rn: [L('REFUND NOTE'), L('SELF-BILLED REFUND NOTE')] }[v.doc];
  letterhead(d, c, TITLE ? TITLE[+self] : con ? L('COMBINED INVOICE') : sale ? L('INVOICE') : self ? L('SELF-BILLED INVOICE') : L('SUPPLIER STATEMENT'), v.no, v.status === 'void' ? L('VOID') : '');
  const top = d.y; d.text(sale ? L('Bill to') : L('Supplier'), d.m, d.y + 10, { size: 9, color: SOFT }); d.y += 15;
  d.para(v.party, d.m, 260, { size: 12, bold: true }); if (v.address) d.para(v.address, d.m, 260, { size: 9.5 });
  const mi = v.mi_status === 'valid' && linkOf(v), ID = { BRN: L('Reg. no.'), NRIC: L('IC no.'), PASSPORT: 'Passport', ARMY: L('Army no.') };
  if (mi && v.contact.tin) d.para([`TIN: ${v.contact.tin}`, `${ID[v.contact.id_type] || ID.BRN}: ${v.contact.id_no}`, v.contact.sst && `SST: ${v.contact.sst}`].filter(Boolean).join('   '), d.m, 280, { size: 8.5, color: SOFT });
  const y2 = d.y; d.y = top;
  for (const [k, x] of [[L('Date'), day(v.at)], [L('Pay by'), v.due && day(v.due)], [L('For invoice'), v.root?.no], [L('For debit note'), v.ref !== v.root && v.ref?.no], [L('Period'), `${day(v.since)} – ${day(v.until)}`], [L('Status'), v.status === 'paid' && owed ? L('Paid') : '']]) if (x) { d.text(k, 340, d.y + 10, { size: 9, color: SOFT }).text(x, d.w - d.m, d.y + 10, { size: 10, align: 'right' }); d.y += 16; }
  d.y = Math.max(d.y, y2) + 14;
  if (v.lines[0]?.item === 'a') d.table([{ label: L('Reason'), w: 8, get: (l) => l.product }, { label: L('Amount ({0})', v.currency), w: 2.4, align: 'right', get: (l) => cash(l.amount) }], v.lines, { size: 9.5 });
  else if (con) d.table([{ label: L('Date'), w: 2, get: (l) => day(l.at) }, { label: L('Invoice or ticket'), w: 3.4, get: (l) => l.ticket_no }, { label: L('Details'), w: 4, get: (l) => l.product || '–' }, { label: 'Net (kg)', w: 1.9, align: 'right', get: (l) => kg(l.net) }, { label: L('Amount ({0})', v.currency), w: 2.4, align: 'right', get: (l) => cash(l.amount) }, { label: L('Tax'), w: 1.8, align: 'right', get: (l) => cash(l.tax) }], v.lines, { size: 8.5 });
  else d.table([{ label: L('Date'), w: 2.2, get: (l) => day(l.at) }, { label: L('Ticket'), w: 3.2, get: (l) => l.ticket_no }, { label: L('Plate'), w: 2, get: (l) => l.plate }, { label: L('Product'), w: 3.4, get: (l) => [l.product || '–', l.unit].filter(Boolean).join(', ') }, { label: 'Net (kg)', w: 1.9, align: 'right', get: (l) => kg(l.net) }, { label: L('{0} per tonne', v.currency), w: 2.2, align: 'right', get: (l) => cash(l.price) }, { label: L('Amount ({0})', v.currency), w: 2.4, align: 'right', get: (l) => cash(l.amount) }], v.lines, { size: 8.5 });
  if (d.y > d.h - 190) d.add();
  d.y += 12; const x = d.w - d.m;
  for (const [k, a] of [...(v.net ? [[L('Net weight'), `${kg(v.net)} kg`]] : []), [L('Subtotal'), cash(v.subtotal, v.currency)], ...(v.tax_rate ? [[`${v.tax_name || L('Tax')} ${v.tax_rate}%`, cash(v.tax, v.currency)]] : [])]) { d.text(k, 340, d.y + 10, { size: 10, color: SOFT }).text(a, x, d.y + 10, { size: 10, align: 'right' }); d.y += 17; }
  d.rect(330, d.y + 2, x - 330, 28, '#e3ebff').text(L('Total'), 340, d.y + 21, { size: 12, bold: true }).text(cash(v.total, v.currency), x - 10, d.y + 21, { size: 14, bold: true, align: 'right' }); d.y += 46;
  if (v.credited) { d.text(v.refunded >= v.credited ? L('Refunded') : v.refunded ? L('Credited and refunded') : L('Credited'), 340, d.y - 4, { size: 10, color: SOFT }).text(`-${cash(v.credited, v.currency)}`, x - 10, d.y - 4, { size: 10, align: 'right' }).text(v.status === 'paid' && owed ? L('After adjustments') : L('Balance'), 340, d.y + 12, { size: 10, bold: true }).text(cash(v.total - v.credited, v.currency), x - 10, d.y + 12, { size: 10, bold: true, align: 'right' }); d.y += 28; }
  if (v.pays?.length && v.status !== 'void') { for (const [k, a, b] of [[L('Paid'), `-${cash(v.paid, v.currency)}`], [L('Balance'), cash(v.left, v.currency), 1]]) { d.text(k, 340, d.y - 4, { size: 10, bold: b, color: b ? INK : SOFT }).text(a, x - 10, d.y - 4, { size: 10, bold: b, align: 'right' }); d.y += 16; } d.y += 4; }
  if (v.notes && v.lines[0]?.item !== 'a') d.para(v.notes, d.m, d.w - 2 * d.m, { size: 9.5 });
  if (sale && owed && c.bank) { d.y += 6; d.para(L('Payment details'), d.m, 400, { size: 9, color: SOFT }); d.para(c.bank, d.m, d.w - 2 * d.m, { size: 9.5 }); }
  if (mi) { // salinan bercetak e-invois: kod QR menuju halaman pengesahan LHDN
    if (d.y > d.h - 150) d.add();
    d.y += 10; const g = qr(mi), s = 88, u = s / g.length, y = d.y;
    g.forEach((row, r) => { for (let i = 0; i < row.length; i++) if (row[i]) { let k = i; while (row[k + 1]) k++; d.rect(d.m + i * u, y + r * u, (k - i + 1) * u, u + 0.05, '#000000'); i = k; } });
    d.text(v.mi_env === 'live' ? L('Validated by LHDN MyInvois') : L('MyInvois test. Not a real e-invoice.'), d.m + s + 14, y + 14, { size: 11, bold: true, color: v.mi_env === 'live' ? INK : '#b3261e' });
    [`${L('e-Invoice ID')}: ${v.mi_uuid}`, `${L('Validated')}: ${time(v.mi_valid_at)}`, [`${L('Our TIN')}: ${c.coTin}`, `${L('Reg. no.')}: ${c.coBrn}`, c.coSst && `SST: ${c.coSst}`].filter(Boolean).join('   '), L('Scan the code to check this invoice with LHDN.')].forEach((l, i) => d.text(l, d.m + s + 14, y + 32 + i * 14, { size: 9, color: SOFT }));
    d.y = y + s + 8;
  }
  return d.end((i, n) => `${v.no}   ${L('Page {0} of {1}', i, n)}`);
}
function receipt(p, v, c, lang) {
  const { L, day } = tools(lang), d = new Pdf('a5l', 32), sale = v.type === 'dispatch', R = d.w - d.m;
  letterhead(d, c, sale ? L('RECEIPT') : L('PAYMENT VOUCHER'), p.no, p.void ? L('CANCELLED') : '');
  pairs(d, [[sale ? L('Received from') : L('Paid to'), v.party], [L('Date'), day(p.at)], [L('For invoice'), v.no], [L('Payment method'), L(PAY[p.method])], [L('Reference'), p.ref], [L('Recorded by'), p.by]]);
  d.y += 4; d.rect(d.m, d.y, R - d.m, 34, '#e3ebff').text(L('Amount paid'), d.m + 12, d.y + 22, { size: 11, bold: true }).text(cash(p.amount, v.currency), R - 12, d.y + 23, { size: 16, bold: true, align: 'right' }); d.y += 48;
  const upto = p.void ? null : v.pays.filter((x) => x.at < p.at || (x.at === p.at && x.id <= p.id)).reduce((a, x) => a + x.amount, 0), less = v.credited - v.refunded;
  if (upto != null) for (const [k, a, b] of [[L('Invoice total'), cash(v.total, v.currency)], less > 0 && [L('Credited'), `-${cash(less, v.currency)}`], [L('Paid so far'), `-${cash(upto, v.currency)}`], [L('Balance'), cash(Math.max(0, v.total - less - upto), v.currency), 1]].filter(Boolean)) { d.text(k, R - 250, d.y + 10, { size: 10, bold: b, color: b ? INK : SOFT }).text(a, R - 12, d.y + 10, { size: 10, bold: b, align: 'right' }); d.y += 16; }
  const y = Math.max(d.y + 30, d.h - 52), w = (R - d.m - 40) / 2;
  [L('Prepared by'), sale ? L('Paid by') : L('Received by')].forEach((s, i) => { const x = d.m + i * (w + 40); d.line(x, y, x + w, y, INK).text(s, x, y + 13, { size: 9, color: SOFT }); });
  return d.end();
}
function report(rows, { from, to, scale, due = [] }, c, lang) {
  const { L, day, time } = tools(lang), d = new Pdf('a4', 40), until = to - 1, one = day(from) === day(until);
  letterhead(d, c, L('WEIGHING REPORT'), one ? day(from) : `${day(from)} – ${day(until)}`);
  if (scale) d.para(scale, d.m, 400, { size: 10, color: SOFT });
  const sum = (t) => rows.filter((r) => r.type === t).reduce((a, r) => a + r.net, 0), w = (d.w - 2 * d.m - 24) / 3;
  [[L('Received'), `${kg(sum('receive'))} kg`, '#e3ebff'], [L('Dispatched'), `${kg(sum('dispatch'))} kg`, '#ffe9dc'], [L('Loads'), String(rows.length), '#eef1f6']].forEach(([k, v, color], i) => { const x = d.m + i * (w + 12); d.rect(x, d.y, w, 44, color).text(k, x + 10, d.y + 16, { size: 9, color: SOFT }).text(v, x + 10, d.y + 34, { size: 14, bold: true }); });
  d.y += 60;
  const group = (k, label) => {
    const m = new Map();
    for (const r of rows) { const n = r[k] || L('Not specified'), g = m.get(n.toLowerCase()) || { n, receive: 0, dispatch: 0, c: 0 }; g[r.type] += r.net; g.c++; m.set(n.toLowerCase(), g); }
    d.table([{ label, w: 5, get: (g) => g.n }, { label: L('Loads'), w: 1.4, align: 'right', get: (g) => String(g.c) }, { label: L('Received (kg)'), w: 2.3, align: 'right', get: (g) => (g.receive ? kg(g.receive) : '–') }, { label: L('Dispatched (kg)'), w: 2.3, align: 'right', get: (g) => (g.dispatch ? kg(g.dispatch) : '–') }], [...m.values()].sort((a, b) => b.receive + b.dispatch - a.receive - a.dispatch));
    d.y += 16;
  };
  if (due.length) { d.table([{ label: L('Expiry dates'), w: 4, get: (x) => [x.name, x.party].filter(Boolean).join(', ') }, { label: L('Document'), w: 3, get: (x) => L(DUE[x.kind]) }, { label: L('Expires'), w: 2.4, align: 'right', get: (x) => (x.days < 0 ? L('expired {0}', day(x.on)) : day(x.on)) }], due); d.y += 16; }
  if (!rows.length) { d.para(L('No completed tickets in this period.'), d.m, 400, { color: SOFT }); return d.end(); }
  group('product', L('Product')); group('party', L('Company'));
  d.table([{ label: L('Out'), w: 2.6, get: (r) => time(r.at) }, { label: L('Ticket'), w: 2.5, get: (r) => r.ticket_no }, { label: L('Plate'), w: 1.5, get: (r) => r.plate }, { label: L('Purpose'), w: 1.9, get: (r) => L(TYPE[r.type]) }, { label: L('Company'), w: 2.6, get: (r) => r.party || '–' }, { label: L('Product'), w: 2.4, get: (r) => [r.product, r.unit].filter(Boolean).join(', ') || '–' }, { label: 'Net (kg)', w: 1.5, align: 'right', get: (r) => kg(r.net) }], rows, { size: 7.5 });
  return d.end((i, n) => `${c.company}   ${L('Page {0} of {1}', i, n)}`);
}
// Penyata akaun: baki awal, setiap pergerakan, baki akhir dan umur hutang.
const MOVE = { inv: 'Invoice', dn: 'Debit note', cn: 'Credit note', rn: 'Refund note', pay: 'Payment' };
function statement(s, c, lang) {
  const { L, day } = tools(lang), d = new Pdf('a4', 40), R = d.w - d.m, sale = s.type === 'dispatch', m = (n) => (n ? cash(n) : '');
  letterhead(d, c, L('STATEMENT OF ACCOUNT'), `${day(s.from)} – ${day(s.to - 1)}`);
  const top = d.y; d.text(sale ? L('Customer') : L('Supplier'), d.m, d.y + 10, { size: 9, color: SOFT }); d.y += 15; d.para(s.party, d.m, 270, { size: 12, bold: true }); if (s.address) d.para(s.address, d.m, 270, { size: 9.5 });
  d.rect(R - 200, top, 200, 46, '#e3ebff').text(sale ? L('Amount to pay') : L('Amount we owe'), R - 188, top + 17, { size: 9, color: SOFT }).text(cash(s.closing, c.currency), R - 188, top + 36, { size: 15, bold: true });
  d.y = Math.max(d.y, top + 46) + 16;
  const rows = [{ label: L('Opening balance'), balance: s.opening, at: s.from }, ...s.rows];
  d.table([{ label: L('Date'), w: 2.1, get: (r) => day(r.at) }, { label: L('Document'), w: 2.4, get: (r) => r.label || L(MOVE[r.kind]) }, { label: L('Number'), w: 2.5, get: (r) => r.no || '' }, { label: L('Details'), w: 3, get: (r) => r.note || (r.due ? L('Due {0}', day(r.due)) : '') }, { label: L('Charges'), w: 2, align: 'right', get: (r) => m(r.debit) }, { label: L('Credits'), w: 2, align: 'right', get: (r) => m(r.credit) }, { label: L('Balance'), w: 2.2, align: 'right', bold: true, get: (r) => cash(r.balance) }], rows, { size: 8.5 });
  if (d.y > d.h - 170) d.add();
  d.y += 16; const a = s.ageing, cells = [[L('Not due'), a.current], [L('1 to 30 days'), a.d30], [L('31 to 60 days'), a.d60], [L('61 to 90 days'), a.d90], [L('Over 90 days'), a.over], ...(a.credit ? [[L('Unused credit'), a.credit]] : [])], w = (R - d.m) / cells.length;
  d.text(L('How long it has been due'), d.m, d.y + 10, { size: 9, color: SOFT }); d.y += 18; d.rect(d.m, d.y, R - d.m, 42, '#f2f5fa');
  cells.forEach(([k, v], i) => d.text(k, d.m + i * w + 10, d.y + 16, { size: 8.5, color: SOFT, max: w - 14 }).text(cash(v), d.m + i * w + 10, d.y + 32, { size: 10.5, bold: true, color: v > 0 && i > 0 && i < 5 ? '#b3261e' : INK })); d.y += 58;
  if (sale && c.bank) { d.para(L('Payment details'), d.m, 400, { size: 9, color: SOFT }); d.para(c.bank, d.m, R - d.m, { size: 9.5 }); }
  return d.end((i, n) => `${s.party}   ${L('Page {0} of {1}', i, n)}`);
}
module.exports = { statement, dateText: (t, lang) => tools(lang).day(t), slip, invoice, receipt, report, docName, payName, dueLine, PAY, cash, kg };
