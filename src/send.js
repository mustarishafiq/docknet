'use strict';
// Emel dan webhook. Kerja yang gagal dicuba semula oleh server.
const crypto = require('node:crypto');
const { call } = require('./web');
const I18N = require('../public/lang');
const docs = require('./docs');
const wa = require('./whatsapp');

async function mail(c, { to, subject, text, attachments }) {
  if (!c.smtpHost || !c.mailFrom) throw new Error('Set up email in Settings first');
  let lib; try { lib = require('nodemailer'); } catch { throw new Error('The email part is not installed. Run npm install, then restart.'); }
  const t = lib.createTransport({ host: c.smtpHost, port: c.smtpPort, secure: c.smtpPort === 465, requireTLS: !!c.smtpPass && c.smtpPort !== 465, auth: c.smtpUser ? { user: c.smtpUser, pass: c.smtpPass } : undefined, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000 });
  try { await t.sendMail({ from: { name: c.company, address: c.mailFrom }, to, subject, text, attachments }); } finally { t.close(); }
}
async function hook(url, body, secret) {
  const raw = JSON.stringify(body);
  const r = await call(url, { method: 'POST', body: raw, timeout: 10000, max: 1 << 20, headers: { 'Content-Type': 'application/json', 'X-DockNet-Event': body.event, ...(secret ? { 'X-DockNet-Signature': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') } : {}) } });
  if (!r.ok) throw new Error(`The other system answered ${r.status}`);
}
const orderNo = (store, t) => (t.order_id ? store.get('SELECT no FROM orders WHERE id=?', t.order_id)?.no : '');
const slipOf = (store, id, c, lang) => { const t = { ...store.visit(id), edits: store.edits(id) }; return { t, pdf: docs.slip(t, c, lang, orderNo(store, t)) }; };
function build(store, c, kind, b, lang) {
  const { L } = I18N.make(lang);
  if (kind === 'slip') { const { t, pdf } = slipOf(store, b.id, c, lang); return { subject: `${L('Weighing slip')} ${t.ticket_no}, ${t.plate}`, text: `${t.plate}\n${L('Net weight')}: ${docs.kg(t.net)} kg\n\n${c.company}`, wa: [c.company, t.ticket_no, t.plate, docs.kg(t.net)], attachments: [{ filename: `${t.ticket_no}.pdf`, content: pdf }] }; }
  if (kind === 'invoice') { const v = store.invoice(b.id); return { subject: `${L(docs.docName(v))} ${v.no}`, text: `${v.party}\n${L('Total')}: ${docs.cash(v.total, v.currency)}\n\n${c.company}`, wa: [c.company, v.no, docs.cash(v.total, v.currency), v.due ? new Date(v.due).toLocaleDateString('en-GB') : '-'], attachments: [{ filename: `${v.no}.pdf`, content: docs.invoice(v, c, lang) }] }; }
  if (kind === 'receipt') { const p = store.payment(b.id), v = store.invoice(p.invoice_id); return { subject: `${L(docs.payName(v))} ${p.no}`, text: `${v.party}\n${L('For invoice')}: ${v.no}\n${L('Amount')}: ${docs.cash(p.amount, v.currency)}\n\n${c.company}`, wa: [c.company, p.no, docs.cash(p.amount, v.currency)], attachments: [{ filename: `${p.no}.pdf`, content: docs.receipt(p, v, c, lang) }] }; }
  if (kind === 'statement') {
    const s = store.statement(b), day = (t) => new Date(t).toLocaleDateString('sv-SE'), span = `${docs.dateText(s.from, lang)} – ${docs.dateText(s.to - 1, lang)}`, left = docs.cash(s.closing, c.currency);
    return { subject: `${L('Statement of account')}, ${span}`, text: `${s.party}\n${L('Balance')}: ${left}\n\n${c.company}`, wa: [c.company, span, left], attachments: [{ filename: `statement-${day(s.to - 1)}.pdf`, content: docs.statement(s, c, lang) }] };
  }
  const due = store.due(), rows = store.goods(b), day = new Date(b.from).toLocaleDateString('sv-SE');
  return { subject: `${L('Weighing report')} ${day}`, text: `${L('Loads')}: ${rows.length}${due.length ? `\n\n${L('Expiry dates')}:\n${due.map((x) => docs.dueLine(x, L)).join('\n')}` : ''}\n\n${c.company}`, attachments: [{ filename: `report-${day}.pdf`, content: docs.report(rows, { ...b, due }, c, lang) }] };
}
// Mesej WhatsApp dengan PDF, melalui akaun perniagaan syarikat sendiri.
async function whatsapp(store, c, kind, b, to, lang, host) { const m = build(store, c, kind, b, lang), f = m.attachments[0]; return wa.send(c, { to, kind, values: m.wa, file: f.content, name: f.filename, lang }, host); }
// Dokumen yang dibatalkan selepas masuk barisan tidak dihantar. Invois yang sedang disahkan LHDN menunggu kod QR.
function skip(store, kind, b) {
  if (kind === 'slip') return store.ticket(b.id).status === 'void';
  if (kind !== 'invoice') return false;
  const v = store.invoice(b.id); if (['queued', 'sent'].includes(v.mi_status)) throw new Error('Waiting for MyInvois');
  return v.status === 'void';
}
async function runJob(store, c, j, host) {
  const b = JSON.parse(j.body), kind = j.kind.replace(/^wa-/, ''); if (['slip', 'invoice'].includes(kind) && skip(store, kind, b)) return;
  if (j.kind.startsWith('wa-')) return whatsapp(store, c, kind, b, j.target, c.waLang, host);
  if (j.kind === 'hook') return hook(j.target, b, c.hookSecret);
  if (j.kind === 'test') return mail(c, { to: j.target, subject: 'DockNet', text: 'OK' });
  return mail(c, { to: j.target, ...build(store, c, j.kind, b, b.lang || c.reportLang), wa: undefined });
}
module.exports = { mail, hook, whatsapp, build, slipOf, runJob };
