'use strict';
// Emel dan webhook. Kerja yang gagal dicuba semula oleh server.
const crypto = require('node:crypto');
const { call } = require('./web');
const I18N = require('../public/lang');
const docs = require('./docs');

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
  if (kind === 'slip') { const { t, pdf } = slipOf(store, b.id, c, lang); return { subject: `${L('Weighing slip')} ${t.ticket_no}, ${t.plate}`, text: `${t.plate}\n${L('Net weight')}: ${docs.kg(t.net)} kg\n\n${c.company}`, attachments: [{ filename: `${t.ticket_no}.pdf`, content: pdf }] }; }
  if (kind === 'invoice') { const v = store.invoice(b.id); return { subject: `${L(docs.docName(v))} ${v.no}`, text: `${v.party}\n${L('Total')}: ${docs.cash(v.total, v.currency)}\n\n${c.company}`, attachments: [{ filename: `${v.no}.pdf`, content: docs.invoice(v, c, lang) }] }; }
  if (kind === 'receipt') { const p = store.payment(b.id), v = store.invoice(p.invoice_id); return { subject: `${L(docs.payName(v))} ${p.no}`, text: `${v.party}\n${L('For invoice')}: ${v.no}\n${L('Amount')}: ${docs.cash(p.amount, v.currency)}\n\n${c.company}`, attachments: [{ filename: `${p.no}.pdf`, content: docs.receipt(p, v, c, lang) }] }; }
  const due = store.due(), rows = store.goods(b), day = new Date(b.from).toLocaleDateString('sv-SE');
  return { subject: `${L('Weighing report')} ${day}`, text: `${L('Loads')}: ${rows.length}${due.length ? `\n\n${L('Expiry dates')}:\n${due.map((x) => docs.dueLine(x, L)).join('\n')}` : ''}\n\n${c.company}`, attachments: [{ filename: `report-${day}.pdf`, content: docs.report(rows, { ...b, due }, c, lang) }] };
}
async function runJob(store, c, j) {
  const b = JSON.parse(j.body);
  if (j.kind === 'hook') return hook(j.target, b, c.hookSecret);
  if (j.kind === 'test') return mail(c, { to: j.target, subject: 'DockNet', text: 'OK' });
  return mail(c, { to: j.target, ...build(store, c, j.kind, b, b.lang || c.reportLang) });
}
module.exports = { mail, hook, build, slipOf, runJob };
