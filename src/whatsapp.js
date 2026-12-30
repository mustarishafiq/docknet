'use strict';
// WhatsApp Cloud API daripada Meta. Mesej automatik mesti menggunakan templat yang sudah diluluskan; PDF dihantar sebagai kepala templat.
const { call } = require('./web');
const HOST = 'https://graph.facebook.com', VER = 'v27.0';
// 012-345 6789 menjadi 60123456789
const number = (s) => { let n = String(s || '').replace(/\D/g, ''); if (n.startsWith('00')) n = n.slice(2); return n.startsWith('0') ? '6' + n : n; };
const okNumber = (s) => /^[1-9]\d{8,14}$/.test(number(s));
// Teks templat yang perlu didaftarkan di Meta. {{n}} ialah nilai yang diisi oleh DockNet.
const TEMPLATES = {
  slip: { en: 'Hello, this is the weighing slip from {{1}}. Ticket {{2}}, lorry {{3}}, net weight {{4}} kg. The PDF is attached.', ms: 'Salam, ini slip timbangan daripada {{1}}. Tiket {{2}}, lori {{3}}, berat bersih {{4}} kg. PDF dilampirkan.' },
  invoice: { en: 'Hello, this is a document from {{1}}. Number {{2}}, total {{3}}, due {{4}}. The PDF is attached.', ms: 'Salam, ini dokumen daripada {{1}}. Nombor {{2}}, jumlah {{3}}, perlu dibayar pada {{4}}. PDF dilampirkan.' },
  receipt: { en: 'Hello, {{1}} recorded your payment. Number {{2}}, amount {{3}}. The PDF is attached.', ms: 'Salam, {{1}} sudah merekodkan bayaran anda. Nombor {{2}}, jumlah {{3}}. PDF dilampirkan.' },
  statement: { en: 'Hello, this is your account statement from {{1}} for {{2}}. The balance is {{3}}. The PDF is attached.', ms: 'Salam, ini penyata akaun anda daripada {{1}} bagi {{2}}. Bakinya {{3}}. PDF dilampirkan.' },
};
const ready = (c) => !!(c.waPhoneId && c.waToken);
async function ask(c, path, opt, host = HOST) {
  const r = await call(`${host}/${VER}/${encodeURIComponent(c.waPhoneId)}/${path}`, { method: 'POST', timeout: 30e3, max: 1 << 20, ...opt, headers: { ...opt.headers, Authorization: `Bearer ${c.waToken}` } });
  let j = null; try { j = JSON.parse(r.body.toString()); } catch { /* bukan JSON */ }
  if (!r.ok) throw new Error(j?.error ? `WhatsApp: ${String(j.error.error_data?.details || j.error.message).slice(0, 220)}` : `WhatsApp answered ${r.status}`);
  return j || {};
}
async function send(c, { to, kind, values, file, name, lang }, host) {
  if (!ready(c)) throw new Error('Set up WhatsApp in Settings first');
  if (!okNumber(to)) throw new Error('The phone number is not valid');
  const form = new FormData(); form.set('messaging_product', 'whatsapp'); form.set('type', 'application/pdf'); form.set('file', new Blob([file], { type: 'application/pdf' }), name);
  const { id } = await ask(c, 'media', { body: form }, host); if (!id) throw new Error('WhatsApp did not accept the file');
  const clean = (v) => String(v || '-').replace(/[\n\t]/g, ' ').replace(/ {4,}/g, '   '); // Meta menolak baris baharu dalam nilai templat
  const r = await ask(c, 'messages', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to: number(to), type: 'template', template: { name: `docknet_${kind}`, language: { code: lang === 'ms' ? 'ms' : 'en' }, components: [{ type: 'header', parameters: [{ type: 'document', document: { id, filename: name } }] }, { type: 'body', parameters: values.map((text) => ({ type: 'text', text: clean(text) })) }] } }) }, host);
  return r.messages?.[0]?.id || null;
}
async function check(c, host = HOST) {
  if (!ready(c)) throw new Error('Set up WhatsApp in Settings first');
  const r = await call(`${host}/${VER}/${encodeURIComponent(c.waPhoneId)}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${c.waToken}` }, max: 1 << 20, timeout: 15e3 }); let j = null; try { j = JSON.parse(r.body.toString()); } catch { /* bukan JSON */ }
  if (!r.ok || !j?.display_phone_number) throw new Error(j?.error ? `WhatsApp: ${String(j.error.message).slice(0, 220)}` : `WhatsApp answered ${r.status}`);
  return { phone: j.display_phone_number, name: j.verified_name || '' };
}
module.exports = { send, check, ready, number, okNumber, TEMPLATES };
