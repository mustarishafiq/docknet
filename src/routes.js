'use strict';
// Laluan bagi weighbridge, giliran, pesanan, gambar, invois, penghantaran, API dan backup.
const os = require('node:os');
const fs = require('node:fs');
const { AppError, SECRETS } = require('./db');
const { SIGNAL } = require('./ops');
const { grab, token } = require('./scale');
const { relayOk, urlOk, reason } = require('./web');
const { fromText } = require('./plate');
const docs = require('./docs');
const { isTin, ID_OK } = require('./myinvois');
const { METHODS } = require('./extras');
const send = require('./send');
const { number: waNumber, okNumber } = require('./whatsapp');
const { can } = require('./roles');
const { APPS } = require('./books');

module.exports = (ctx) => {
  const { store, units, photos, hub, mi, text, nameText, plateText, need, numberIn, dayStart } = ctx, cfg = () => ctx.config;
  const id = (v, what = 'Record') => numberIn(v, 1, 1e12, what, true);
  const oneOf = (v, list, label) => { need(list.includes(v), `${label} is not valid`); return v; };
  const isDay = (s) => { dayStart(s); return s; }, isTime = (s) => { need(/^([01]\d|2[0-3]):[0-5]\d$/.test(s), 'The time is not valid'); return s; };
  const optional = (v, lo, hi, label) => (v == null || v === '' ? null : numberIn(v, lo, hi, label));
  const mailOk = (s) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s);
  const outside = async (fn, what) => { try { return await fn(); } catch (e) { if (e instanceof AppError) throw e; throw new AppError(502, 'outside', `${what}: ${reason(e)}`); } };
  const lines = (s) => String(s ?? '').split('\n').map((x) => x.trim().slice(0, 500)).filter(Boolean);
  const host = (u) => { try { return new URL(u.replace(/^(GET|POST|PUT)\s+/i, '')).host; } catch { return ''; } };
  const lan = () => Object.values(os.networkInterfaces()).flat().filter((x) => x && x.family === 'IPv4' && !x.internal).map((x) => x.address);
  const scaleOut = (s) => ({ id: s.id, name: s.name, site: s.site, prefix: s.prefix, calib: s.calib, active: !!s.active, display_key: s.display_key, plate_key: s.plate_key, kiosk: s.kiosk, kiosk_key: s.kiosk_key,
    cameras: s.cameras.map(({ pass, ...c }) => ({ ...c, has: !!pass })), io: { ...s.io, pass: undefined, has: !!s.io.pass }, trouble: Object.values(units.get(s.id)?.trouble || {}) });
  const period = (q) => ({ from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1) });
  const kind = (v) => oneOf(v, ['receive', 'dispatch'], 'Purpose');
  const pdf = (name, buf) => ({ raw: buf, type: 'application/pdf', name });

  function bookingFields(b) {
    const f = { plate: plateText(b.plate), vehicle: oneOf(b.vehicle || 'lori', ['lori', 'container', 'tank'], 'Vehicle'), type: kind(b.type || 'receive'), party: nameText(b.party), product: nameText(b.product), driver: nameText(b.driver), notes: text(b.notes, 240), order_id: b.order_id ? id(b.order_id, 'Order') : null, site: text(b.site, 40) };
    need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
    f.day = b.arrived ? new Date().toLocaleDateString('sv-SE') : isDay(b.day); f.time = b.time ? isTime(b.time) : '';
    return f;
  }
  const orderFields = (b) => {
    const f = { no: text(b.no, 60), type: kind(b.type), party: nameText(b.party), product: nameText(b.product), qty: numberIn(b.qty, 1, 1e10, 'Quantity'), price: optional(b.price, 0, 1e7, 'Price'), notes: text(b.notes, 240) };
    need(f.no.length >= 2, 'Enter the order number'); return f;
  };
  function invoiceFields(b) {
    const from = dayStart(b.from), to = dayStart(b.to, 1); need(to > from, 'The date is not valid');
    return { type: kind(b.type), party: nameText(b.party), from, to };
  }

  const monthOf = (b) => { const f = invoiceFields(b), a = new Date(f.from), z = new Date(f.to - 1); need(a.getMonth() === z.getMonth() && a.getFullYear() === z.getFullYear(), 'Choose one month'); return f; };
  const auto = (v) => { // hantar terus jika dihidupkan; invois tetap dikeluarkan walaupun belum boleh dihantar
    const c = cfg(), x = c.mi !== 'off' && c.miAuto && mi.view(v).mi.need;
    if (x && !x.self && !x.ref) { try { mi.queue(v, true); } catch (e) { console.error('MyInvois:', e.message); } }
    store.tellInvoice(v);
    return mi.view(store.invoice(v.id));
  };
  const siteId = (q) => (q.get('site') ? id(q.get('site'), 'Site') : null);
  const head = () => { if (cfg().hubRole !== 'head') throw new AppError(409, 'not_head', 'This DockNet is not a head office'); };
  const siteOf = (key) => { const s = cfg().hubRole === 'head' && store.siteByKey(key); if (cfg().hubRole !== 'head') throw new AppError(404, 'not_found', 'Not found'); if (!s) throw new AppError(401, 'key', 'The head office rejected the key'); return s; };
  const takeSite = (site, body) => { store.hubTakeRows(site, body); return { hub: true, name: site.name, lists: hub.listsFor(text(body.lists, 64)) }; };
  // Tukar peranan atau ibu pejabat: semua rekod dihantar dari awal.
  function changed(c, old) {
    if (c.hubRole === 'off') { if (old.hubRole !== 'off') store.hubOff(); } else if (['hubRole', 'hubUrl', 'hubKey'].some((k) => c[k] !== old[k])) { if (old.hubRole === 'site' && c.hubRole === 'head') store.hubOff(); store.hubAll(); }
    if ((c.mailStatements && !old.mailStatements) || (c.waStatements && !old.waStatements)) store.setKv('stmtMonth', new Date().toLocaleDateString('sv-SE').slice(0, 7)); // bermula bulan depan
    mi.now(); hub.now(); if (['cloud', 'cloudPhotos', 'cloudFolder', 'cloudUrl', 'cloudBucket', 'cloudPath', 'cloudUser', 'cloudPass', 'backupPass'].some((k) => c[k] !== old[k])) { photos.reset(); photos.copy(true).catch(() => {}); }
  }
  const routes = {
    // --- weighbridge, kamera, palang ---
    'POST /api/scale': { can: 'system', fn: ({ body, user }) => {
      const old = body.id ? store.scale(id(body.id, 'Weighbridge')) : null, f = {};
      if (!old || body.name != null) { f.name = text(body.name, 40); f.site = text(body.site, 40); f.prefix = text(body.prefix, 6).toUpperCase() || 'WB'; need(f.name.length >= 2, 'Enter a name'); need(/^[A-Z0-9]{1,6}$/.test(f.prefix), 'The ticket prefix can only have letters and numbers'); }
      if (old && body.calib !== undefined) f.calib = body.calib ? isDay(body.calib) : null;
      if (old && body.active != null) f.active = !!body.active;
      if (old && body.cameras) {
        need(Array.isArray(body.cameras) && body.cameras.length <= 4, 'Up to 4 cameras for each weighbridge');
        f.cameras = body.cameras.map((c, i) => {
          const x = { name: text(c?.name, 30) || `Camera ${i + 1}`, url: text(c?.url, 500), user: text(c?.user, 80), pass: String(c?.pass ?? '').slice(0, 200), plate: !!c?.plate };
          need(urlOk(x.url), 'Enter the camera address starting with http://, without the username and password');
          // Kata laluan lama hanya dikekalkan untuk kamera yang sama, supaya ia tidak terhantar ke alamat lain
          if (!x.pass) x.pass = old.cameras.find((y) => host(y.url) === host(x.url) && y.user === x.user)?.pass || '';
          return x;
        });
        const p = f.cameras.findIndex((c) => c.plate); f.cameras.forEach((c, i) => { c.plate = i === p; });
      }
      if (old && body.io) {
        f.io = { user: text(body.io.user, 80), pass: String(body.io.pass ?? '').slice(0, 200) };
        for (const k of ['free', 'busy', 'done', 'open']) { const l = lines(body.io[k]); need(l.length <= 6 && l.every(relayOk), 'A light or barrier command is not valid. Use http:// or modbus:// addresses, one on each line.'); f.io[k] = l.join('\n'); }
        const hosts = (io) => ['free', 'busy', 'done', 'open'].flatMap((k) => lines(io[k])).map(host), known = new Set(hosts(old.io));
        if (!f.io.pass && f.io.user === old.io.user && hosts(f.io).every((h) => known.has(h))) f.io.pass = old.io.pass || '';
      }
      if (old && body.kiosk != null) f.kiosk = numberIn(body.kiosk, 0, 2, 'Kiosk', true);
      if (old && body.renew) f[oneOf(body.renew, ['display_key', 'plate_key', 'kiosk_key'], 'Key')] = token();
      const s = store.saveScale(old?.id, f, user);
      ctx.sync();
      return scaleOut(s);
    } },
    'POST /api/camera-test': { can: 'system', fn: ({ body }) => outside(async () => {
      const cam = store.scale(id(body.scale, 'Weighbridge')).cameras[Number(body.index)]; need(cam, 'Save the camera first');
      const { image, ext } = await grab(cam); return { image: `data:image/${ext === 'png' ? 'png' : 'jpeg'};base64,${image.toString('base64')}` };
    }, 'Camera') },
    'POST /api/io-test': { can: 'system', fn: ({ body }) => outside(async () => { await ctx.unit(body.scale).signal(oneOf(body.name, ['free', 'busy', 'done', 'open'], 'Command'), true); return { ok: true }; }, 'Lights and barrier') },
    'POST /api/barrier': { fn: ({ body, user }) => outside(async () => {
      const u = ctx.unit(body.scale); need(u.row.io.open, 'No barrier command is set');
      await u.signal('open', true); store.audit(user.username, 'barrier', null, { name: u.row.name }); return { ok: true };
    }, 'Lights and barrier') },
    'POST /api/plate-read': { fn: async ({ body }) => { const u = ctx.unit(body.scale); u.seen = null; await u.look(); return { plate: u.seen, trouble: u.trouble.plate || null }; } },
    'GET /api/photo': { fn: ({ q }) => { const p = store.photo(id(q.get('id'), 'Picture')); return { raw: fs.readFileSync(p.file), type: p.png ? 'image/png' : 'image/jpeg', cache: true }; } },

    // --- pesanan ---
    'GET /api/orders': { fn: ({ q }) => store.orders(['open', 'closed'].includes(q.get('status')) ? q.get('status') : '', text(q.get('q'))) },
    'GET /api/order': { fn: ({ q }) => { const o = store.order(id(q.get('id'), 'Order')); return { ...o, tickets: store.all("SELECT id,ticket_no,plate,status,vehicle,in_at,out_at,net FROM tickets WHERE order_id=? AND status<>'void' ORDER BY id DESC LIMIT 50", o.id) }; } },
    'POST /api/order': { can: 'orders', fn: ({ body, user }) => {
      const oid = body.id ? id(body.id, 'Order') : null;
      if (oid && body.remove) return store.saveOrder({ id: oid, remove: true }, user);
      if (oid && body.status) return store.saveOrder({ id: oid, status: oneOf(body.status, ['open', 'closed'], 'Status') }, user);
      return store.saveOrder({ id: oid, ...orderFields(body) }, user);
    } },

    // --- giliran ---
    'GET /api/bookings': { fn: ({ q }) => ({ day: store.bookings({ day: isDay(q.get('day')), site: text(q.get('site'), 40) }), queue: store.bookings({ site: text(q.get('site'), 40) }), slot: { minutes: cfg().slotMinutes, max: cfg().slotMax, from: cfg().slotFrom, to: cfg().slotTo } }) },
    'GET /api/queue': { fn: ({ q }) => store.bookings({ site: text(q.get('site'), 40) }) },
    'POST /api/booking': { fn: ({ body, user }) => {
      if (body.act) return store.moveBooking(id(body.id, 'Booking'), oneOf(body.act, ['arrived', 'call', 'back', 'cancel'], 'Action'), user);
      return store.saveBooking({ id: body.id ? id(body.id, 'Booking') : null, confirm: body.confirm === true, arrived: !!body.arrived, ...bookingFields(body) }, user);
    } },

    // --- harga dan invois ---
    'GET /api/prices': { can: 'money', fn: () => store.prices() },
    'POST /api/price': { can: 'money', fn: ({ body, user }) => {
      const pid = body.id ? id(body.id, 'Price') : null;
      if (pid && body.remove) return store.savePrice({ id: pid, remove: true }, user);
      const f = { id: pid, type: kind(body.type), product: nameText(body.product), party: nameText(body.party), price: numberIn(body.price, 0, 1e7, 'Price'), since: dayStart(body.since) };
      need(f.product, 'Choose a product'); return store.savePrice(f, user);
    } },
    'GET /api/unbilled': { can: 'money', fn: ({ q }) => { const f = invoiceFields(Object.fromEntries(q)); return f.party || q.get('list') ? store.billable(f) : store.unbilled(f); } },
    'GET /api/invoices': { can: 'money', fn: ({ q }) => store.invoices({ q: text(q.get('q')), status: ['issued', 'paid', 'void', 'late', 'part', 'mi_bad', 'notes', 'con'].includes(q.get('status')) ? q.get('status') : '', type: ['receive', 'dispatch'].includes(q.get('type')) ? q.get('type') : '', offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }) },
    'GET /api/invoice': { can: 'money', fn: ({ q }) => mi.view(store.invoice(id(q.get('id'), 'Invoice'))) },
    'POST /api/invoice': { can: 'money', fn: async ({ body, user }) => {
      if (body.id) {
        const act = oneOf(body.act, ['paid', 'unpaid', 'void'], 'Action'), why = text(body.reason, 200); need(act !== 'void' || why.length >= 5, 'Enter why it is voided');
        const n = id(body.id, 'Invoice'); if (act === 'void') { store.assertVoid(store.invoice(n)); await mi.cancel(n, why, body.noted === true); }
        return mi.view(store.markInvoice(n, act, why, user));
      }
      need(body.skip == null || (Array.isArray(body.skip) && body.skip.length <= 5000), 'The list is not valid');
      const c = cfg();
      const v = store.issue({ ...invoiceFields(body), skip: (body.skip || []).map(String), due: body.due ? dayStart(body.due) : null, notes: text(body.notes, 400), tax_name: c.taxName, tax_rate: c.taxRate, currency: c.currency }, user);
      return auto(v);
    } },
    'POST /api/payment': { can: 'money', fn: ({ body, user }) => {
      if (body.id) { const why = text(body.reason, 200); need(why.length >= 5, 'Enter why the payment is cancelled'); return mi.view(store.unpay(id(body.id, 'Payment'), why, user)); }
      const day = body.date ? isDay(body.date) : '', now = new Date().toLocaleDateString('sv-SE'); need(day <= now, "The payment date can't be in the future");
      const p = store.pay(id(body.invoice, 'Invoice'), { amount: numberIn(body.amount, 0.01, 1e12, 'Amount'), method: oneOf(body.method, METHODS, 'Payment method'), ref: text(body.ref, 80), at: day && day < now ? dayStart(day) + 432e5 : Date.now() }, user);
      return { payment: p, invoice: mi.view(store.invoice(p.invoice_id)) };
    } },
    'POST /api/note': { can: 'money', fn: ({ body, user }) => {
      const reason = text(body.reason, 200); need(reason.length >= 5, 'Enter the reason for the note'); need(body.items == null || (Array.isArray(body.items) && body.items.length <= 5000), 'The list is not valid');
      return auto(store.note({ id: id(body.id, 'Invoice'), kind: oneOf(body.kind || 'cn', ['cn', 'dn', 'rn'], 'Note'), due: body.due ? dayStart(body.due) : null, reason, again: body.again === true, ...(body.items ? { items: body.items.map(String) } : { amount: numberIn(body.amount, 0.01, 1e12, 'Amount') }) }, user));
    } },
    'GET /api/combine': { can: 'money', fn: ({ q }) => store.combinable(monthOf(Object.fromEntries(q)), cfg()) },
    'POST /api/combine': { can: 'money', fn: ({ body, user }) => {
      need(body.skip == null || (Array.isArray(body.skip) && body.skip.length <= 5000), 'The list is not valid'); mi.ready();
      const v = store.combine({ ...monthOf(body), skip: (body.skip || []).map(String) }, cfg(), user); mi.queue(v); return mi.view(store.invoice(v.id));
    } },

    // --- MyInvois ---
    'GET /api/mi': { can: 'money', fn: () => mi.status() },
    'POST /api/mi-send': { can: 'money', fn: ({ body, user }) => { const v = store.invoice(id(body.id, 'Invoice')); mi.queue(v); store.audit(user.username, 'einvoice', null, { name: v.no, act: 'send' }); return mi.view(store.invoice(v.id)); } },
    'POST /api/mi-check': { can: 'money', fn: async ({ body }) => { const n = id(body.id, 'Invoice'); await mi.refresh(n); return mi.view(store.invoice(n)); } },
    'POST /api/mi-test': { can: 'system', fn: () => mi.test() },
    'POST /api/mi-tin': { can: 'money', fn: ({ body }) => { const up = (s, n) => text(s, n).toUpperCase().replace(/\s+/g, ''), k = oneOf(body.id_type || 'BRN', Object.keys(ID_OK), 'ID type'), no = up(body.id_no, 24); need(isTin(up(body.tin, 20)), 'The TIN is not valid. Example: C2584563200'); need(ID_OK[k].test(no), 'The registration or IC number is not valid'); return mi.tin(up(body.tin, 20), k, no); } },

    // --- PDF, emel ---
    'GET /api/pdf-slip': { fn: ({ q }) => { const { t, pdf: b } = send.slipOf(store, id(q.get('id'), 'Ticket'), cfg(), q.get('lang')); return pdf(`${t.ticket_no}.pdf`, b); } },
    'GET /api/pdf-invoice': { can: 'money', fn: ({ q }) => { const v = store.invoice(id(q.get('id'), 'Invoice')); return pdf(`${v.no}.pdf`, docs.invoice(v, cfg(), q.get('lang'))); } },
    'GET /api/pdf-receipt': { can: 'money', fn: ({ q }) => { const p = store.payment(id(q.get('id'), 'Payment')); return pdf(`${p.no}.pdf`, docs.receipt(p, store.invoice(p.invoice_id), cfg(), q.get('lang'))); } },
    'GET /api/pdf-report': { fn: ({ q }) => {
      const p = period(q), at = text(q.get('at'), 60), ids = store.scaleIds(at); need(p.to > p.from && p.to - p.from <= 367 * 864e5, 'Choose a period of up to one year');
      return pdf(`report-${q.get('from')}-${q.get('to')}.pdf`, docs.report(store.goods({ ...p, ids }), { ...p, scale: !ids ? '' : at.startsWith('site:') ? at.slice(5) : store.scale(ids[0]).name }, cfg(), q.get('lang')));
    } },
    'POST /api/send': { can: null, fn: ({ body, user }) => outside(async () => {
      const k = oneOf(body.kind, ['slip', 'invoice', 'receipt', 'statement'], 'Document'), by = body.via === 'wa', lang = body.lang === 'ms' ? 'ms' : 'en'; if (!can(user, 'money') && !(k === 'slip' && can(user, 'weigh'))) throw new AppError(403, 'admin', "Your role can't do this");
      const b = k === 'statement' ? { type: kind(body.type), party: nameText(body.party), from: dayStart(body.from), to: dayStart(body.to, 1) } : { id: id(body.id, 'Ticket') }, to = by ? waNumber(body.to) : text(body.to, 200);
      if (by) { need(okNumber(body.to), 'Enter a valid phone number'); await send.whatsapp(store, cfg(), k, b, to, lang, ctx.waHost); } else { need(mailOk(to), 'Enter a valid email address'); await send.mail(cfg(), { to, ...send.build(store, cfg(), k, b, lang) }); }
      store.audit(user.username, 'send', k === 'slip' ? b.id : null, { name: k === 'invoice' ? store.invoice(b.id).no : k === 'receipt' ? store.payment(b.id).no : k === 'statement' ? b.party : '', to });
      return { ok: true };
    }, body.via === 'wa' ? "The WhatsApp message wasn't sent" : "The email wasn't sent") },
    'POST /api/mail-test': { can: 'system', fn: ({ body }) => outside(async () => { const to = text(body.to, 200); need(mailOk(to), 'Enter a valid email address'); await send.runJob(store, cfg(), { kind: 'test', target: to, body: '{}' }); return { ok: true }; }, "The email wasn't sent") },
    'POST /api/hook-test': { can: 'system', fn: () => outside(async () => { need(cfg().hookUrl, 'Enter the address first'); await send.hook(cfg().hookUrl, { event: 'test', at: new Date().toISOString(), data: {} }, cfg().hookSecret); return { ok: true }; }, 'The other system') },
    'GET /api/jobs': { can: 'system', fn: () => store.jobs() },
    'POST /api/job-retry': { can: 'system', fn: ({ body }) => store.retryJob(id(body.id)) },

    // --- kunci API, backup ---
    'GET /api/keys': { can: 'system', fn: () => store.apiKeys() },
    'POST /api/key': { can: 'system', fn: ({ body, user }) => {
      if (body.id) return store.dropKey(id(body.id), user);
      const name = text(body.name, 40); need(name.length >= 2, 'Enter a name'); return store.addKey(name, oneOf(body.scope, ['read', 'write'], 'Access'), user);
    } },
    'GET /api/backup': { can: 'system', fn: async () => ({ cloud: store.kv('cloud'), local: store.backups(), photos: await photos.status() }) },
    'POST /api/backup': { can: 'system', fn: () => outside(async () => { const r = await ctx.cloudBackup(true); photos.copy(true).catch((e) => console.error('Pictures:', e.message)); return r; }, 'Backup') },
    'POST /api/photos-back': { can: 'system', fn: async ({ user }) => {
      need(cfg().cloud !== 'off', 'Choose a backup location first'); const s = await photos.status();
      if (s.busy) throw new AppError(409, 'busy', 'Pictures are being copied now. Try again in a while.');
      store.audit(user.username, 'photos', null, { count: s.missing }); photos.restore().catch((e) => console.error('Pictures:', e.message)); return { ok: true };
    } },

    // --- ibu pejabat dan tapak ---
    'GET /api/hub': { can: 'system', fn: () => ({ ...hub.status(), lists: !!store.kv('hub_lists') }) },
    'POST /api/hub-again': { can: 'system', fn: () => { need(cfg().hubRole === 'site', 'This DockNet is not connected to a head office'); store.hubAll(); hub.now(); return { ok: true }; } },
    'GET /api/sites': { fn: ({ q }) => { head(); return store.sites(numberIn(q.get('days') || 14, 1, 90, 'Period', true), siteId(q)); } },
    'GET /api/site-tickets': { fn: ({ q }) => { head(); return store.siteTickets({ q: text(q.get('q')), ...period(q), status: ['open', 'closed', 'void'].includes(q.get('status')) ? q.get('status') : '', site: siteId(q), offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }); } },
    'GET /api/site-ticket': { fn: ({ q }) => { head(); return store.siteTicket(id(q.get('site'), 'Site'), id(q.get('id'), 'Ticket')); } },
    'GET /api/site-boxes': { fn: ({ q }) => { head(); return store.siteBoxes(text(q.get('q')), siteId(q)); } },
    'GET /api/site-invoices': { can: 'money', fn: ({ q }) => { head(); return store.siteInvoices({ q: text(q.get('q')), status: ['issued', 'paid', 'void', 'late'].includes(q.get('status')) ? q.get('status') : '', site: siteId(q), offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }); } },
    'POST /api/site': { can: 'system', fn: ({ body, user }) => {
      head(); const sid = body.id ? id(body.id, 'Site') : null;
      if (sid && body.remove) return store.saveSite({ id: sid, remove: true }, user);
      if (sid && body.renew) return store.saveSite({ id: sid, renew: true }, user);
      const name = text(body.name, 40); need(name.length >= 2, 'Enter a name'); return store.saveSite({ id: sid, name }, user);
    } },

    // --- untuk peranti: kunci dalam alamat, bukan log masuk ---
    'POST /api/plate-event': { open: true, anyBody: true, fn: ({ q, buffer }) => {
      const s = store.scales().find((x) => x.plate_key === q.get('key')); if (!s) throw new AppError(403, 'key', 'The key is not valid');
      const plate = fromText(q.toString()) || fromText(buffer.toString('latin1'));
      if (plate) ctx.unit(s.id).plateFound(plate);
      return { ok: !!plate };
    } },
  };

  // ---------- API untuk sistem lain ----------
  const page = (q) => ({ limit: numberIn(q.get('limit') || 100, 1, 500, 'Limit', true), after: numberIn(q.get('after_id') || 0, 0, 1e12, 'after_id', true) });
  const v1 = {
    'GET tickets': ({ q }) => {
      const { limit, after } = page(q), st = { completed: 'closed', on_site: 'open', voided: 'void' }[q.get('status')] || '', from = q.get('from') ? dayStart(q.get('from')) : 0, to = q.get('to') ? dayStart(q.get('to'), 1) : 1e15;
      return { data: store.all("SELECT id FROM tickets WHERE id>? AND (?='' OR status=?) AND in_at>=? AND in_at<? ORDER BY id LIMIT ?", after, st, st, from, to, limit).map((t) => store.publicTicket(t.id)) };
    },
    'GET tickets/:id': ({ n }) => store.publicTicket(n),
    'GET invoices': ({ q }) => { const { limit, after } = page(q); return { data: store.all('SELECT id FROM invoices WHERE id>? AND doc=? ORDER BY id LIMIT ?', after, { credit_note: 'cn', debit_note: 'dn', refund_note: 'rn', combined: 'con' }[q.get('document')] || '', limit).map((v) => store.publicInvoice(store.invoice(v.id))) }; },
    'GET invoices/:id': ({ n }) => store.publicInvoice(store.invoice(n)),
    'GET orders': ({ q }) => ({ data: store.orders(['open', 'closed'].includes(q.get('status')) ? q.get('status') : '').map(orderOut) }),
    'GET weighbridges': () => ({ data: [...units.values()].map((u) => { const s = u.snapshot(); return { id: u.id, name: u.row.name, branch: u.row.site, status: { low: 'empty', ready: 'stable', locked: 'recorded' }[s.status] || s.status, weight_kg: s.value }; }) }),
    'POST orders': ({ body, user }) => {
      const b = { ...body, type: { delivery: 'receive', collection: 'dispatch' }[body.purpose], qty: body.quantity_kg, party: body.company, price: body.price_per_tonne }, old = store.get('SELECT id FROM orders WHERE no=?', text(b.no, 60));
      return orderOut(store.saveOrder({ id: old?.id, ...orderFields(b) }, user));
    },
    'POST bookings': ({ body, user }) => {
      const o = body.order_no ? store.get('SELECT id FROM orders WHERE no=?', text(body.order_no, 60)) : null; need(!body.order_no || o, 'Order not found');
      const b = store.saveBooking({ confirm: false, ...bookingFields({ ...body, arrived: false, type: { delivery: 'receive', collection: 'dispatch' }[body.purpose || 'delivery'], vehicle: { lorry: 'lori', trailer: 'container', tanker: 'tank' }[body.vehicle || 'lorry'], party: body.company, site: body.branch, order_id: o?.id }) }, user);
      return { id: b.id, plate: b.plate, day: b.day, time: b.time, status: b.status };
    },
  };
  const orderOut = (o) => ({ id: o.id, no: o.no, purpose: o.type === 'receive' ? 'delivery' : 'collection', company: o.party, product: o.product, quantity_kg: o.qty, delivered_kg: o.done, balance_kg: o.left, loads: o.loads, price_per_tonne: o.price, status: o.status });
  function api({ method, path, q, body, key }) {
    const user = store.keyUser(key); if (!user) throw new AppError(401, 'key', 'The API key is not valid');
    if (method === 'POST' && user.scope !== 'write') throw new AppError(403, 'scope', 'This API key can only read');
    const m = /^(\w+)\/(\d+)$/.exec(path), fn = v1[`${method} ${m ? m[1] + '/:id' : path}`];
    if (!fn) throw new AppError(404, 'not_found', 'Not found');
    return fn({ q, body, user, n: m && +m[2] });
  }

  // Tetapan umum. Rahsia tidak pernah dipulangkan; hanya sama ada ia sudah diisi.
  function general(c, body, old) {
    const n = (k, lo, hi, label, int) => numberIn(c[k], lo, hi, label, int), t = (k, max) => text(c[k], max), limit = (k) => (c[k] === '' || c[k] == null ? 0 : numberIn(c[k], 0, 200000, 'Load limit'));
    const up = (k, n) => t(k, n).toUpperCase().replace(/\s+/g, '');
    const multi = (k, max) => String(c[k] ?? '').split('\n').map((x) => text(x, 120)).join('\n').trim().slice(0, max);
    const out = {
      limitLori: limit('limitLori'), limitTank: limit('limitTank'), limitContainer: limit('limitContainer'), overAdmin: !!c.overAdmin, doLimit: n('doLimit', 0, 100, 'DO difference'),
      modQueue: !!c.modQueue, modOrders: !!c.modOrders, modInvoices: !!c.modInvoices, slotMinutes: n('slotMinutes', 5, 240, 'Slot length', true), slotMax: n('slotMax', 1, 200, 'Lorries in each slot', true), slotFrom: isTime(c.slotFrom), slotTo: isTime(c.slotTo),
      regNo: t('regNo', 120), phone: t('phone', 40), email: t('email', 120), bank: multi('bank', 400), currency: t('currency', 6) || 'RM', taxName: t('taxName', 20), taxRate: n('taxRate', 0, 100, 'Tax rate'), dueDays: n('dueDays', 0, 365, 'Payment days', true),
      photoDays: n('photoDays', 0, 3650, 'Days to keep pictures', true), plateUrl: t('plateUrl', 300), smtpHost: t('smtpHost', 200), smtpPort: n('smtpPort', 1, 65535, 'Port', true), smtpUser: t('smtpUser', 200), mailFrom: t('mailFrom', 200), mailSlips: !!c.mailSlips, mailInvoices: !!c.mailInvoices, mailStatements: !!c.mailStatements, reportTo: t('reportTo', 400), reportTime: isTime(c.reportTime), reportLang: c.reportLang === 'ms' ? 'ms' : 'en',
      waPhoneId: t('waPhoneId', 40), waLang: c.waLang === 'ms' ? 'ms' : 'en', waSlips: !!c.waSlips, waInvoices: !!c.waInvoices, waStatements: !!c.waStatements, publicUrl: t('publicUrl', 300).replace(/\/+$/, ''), accApp: oneOf(c.accApp, APPS, 'Accounting system'), accSales: t('accSales', 30), accPurchase: t('accPurchase', 30), accTax: t('accTax', 30), accNoTax: t('accNoTax', 30),
      hookUrl: t('hookUrl', 500), cloud: oneOf(c.cloud, ['off', 'folder', 's3', 'webdav'], 'Backup location'), cloudFolder: t('cloudFolder', 400), cloudUrl: t('cloudUrl', 300), cloudBucket: t('cloudBucket', 100), cloudRegion: t('cloudRegion', 40), cloudPath: t('cloudPath', 200), cloudUser: t('cloudUser', 200), cloudPhotos: !!c.cloudPhotos,
      hubRole: oneOf(c.hubRole, ['off', 'site', 'head'], 'Role'), hubUrl: t('hubUrl', 300), hubLists: !!c.hubLists,
      mi: oneOf(c.mi, ['off', 'test', 'live'], 'MyInvois'), miId: t('miId', 200), miAuto: !!c.miAuto, miBig: !!c.miBig, miTaxType: oneOf(c.miTaxType, ['01', '02'], 'Tax type'), miClass: t('miClass', 3) || '022', coTin: up('coTin', 20), coBrn: up('coBrn', 24), coSst: up('coSst', 35), coMsic: t('coMsic', 5), coActivity: t('coActivity', 200), coCity: t('coCity', 50), coPost: t('coPost', 5), coState: t('coState', 2),
    };
    need(out.slotTo > out.slotFrom, 'The closing time must be after the opening time');
    for (const k of ['plateUrl', 'hookUrl', 'cloudUrl', 'hubUrl', 'publicUrl']) need(!out[k] || urlOk(out[k]), 'Enter an address starting with http:// or https://, without the username and password');
    need(!out.mailFrom || mailOk(out.mailFrom), 'Enter a valid email address');
    need(out.reportTo.split(/[,;\s]+/).filter(Boolean).every(mailOk), 'Enter a valid email address');
    need(out.cloud !== 'folder' || out.cloudFolder, 'Enter the folder'); need(!['s3', 'webdav'].includes(out.cloud) || out.cloudUrl, 'Enter the storage address'); need(out.cloud !== 's3' || out.cloudBucket, 'Enter the bucket name');
    // Rahsia lama tidak ikut jika alamat servis ditukar, supaya ia tidak terhantar kepada pihak lain
    const tied = { plateToken: 'plateUrl', smtpPass: 'smtpHost', cloudPass: 'cloudUrl', hookSecret: 'hookUrl', hubKey: 'hubUrl' };
    for (const k of SECRETS) out[k] = body[k] === null ? '' : body[k] ? String(body[k]).slice(0, 400) : tied[k] && host(out[tied[k]].includes('://') ? out[tied[k]] : `http://${out[tied[k]]}`) !== host(old[tied[k]].includes('://') ? old[tied[k]] : `http://${old[tied[k]]}`) ? '' : old[k];
    need(!out.waPhoneId || /^\d{5,30}$/.test(out.waPhoneId), 'The phone number ID has only digits');
    need(out.hubRole !== 'site' || (out.hubUrl && out.hubKey), 'Enter the head office address and the key it gave you');
    need(out.mi === 'off' || (out.miId && out.miSecret), 'Enter the client ID and secret from the MyInvois portal');
    need(!out.coTin || isTin(out.coTin), 'The TIN is not valid. Example: C2584563200'); need(!out.coBrn || ID_OK.BRN.test(out.coBrn), 'The registration or IC number is not valid'); need(!out.coMsic || /^\d{5}$/.test(out.coMsic), 'The MSIC code has 5 digits'); need(!out.coPost || /^\d{5}$/.test(out.coPost), 'The postcode has 5 digits'); need(!out.coState || /^(0[1-9]|1[0-6])$/.test(out.coState), 'Choose the state'); need(/^\d{3}$/.test(out.miClass), 'The classification code has 3 digits');
    return out;
  }
  const safe = (c) => { const o = { ...c }; for (const k of SECRETS) delete o[k]; return o; };
  const has = (c) => Object.fromEntries(SECRETS.map((k) => [k, !!c[k]]));
  const mask = (ch) => { for (const k of SECRETS) if (ch[k]) ch[k] = ch[k].map((v) => (v ? '••••' : '')); return ch; };
  return { routes, api, siteOf, takeSite, siteId, changed, general, safe, has, mask, scaleOut, lan, SIGNAL };
};
