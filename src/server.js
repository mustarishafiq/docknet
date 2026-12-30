'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store, AppError, DEFAULTS } = require('./db');
const { Scale } = require('./scale');
const { pack, put, trim, nameOf } = require('./cloud');
const makePhotos = require('./photos');
const makeHub = require('./hub');
const { makeMi, isTin, ID_OK } = require('./myinvois');
const { runJob } = require('./send');
const { PAY } = require('./docs');
const { reason } = require('./web');
const { autodetect, serialListener } = require('./autodetect');
const I18N = require('../public/lang');
const { PROTOCOLS, createDecoder, detect } = require('./protocols');
const moreRoutes = require('./routes');
const counterRoutes = require('./counter');
const { can, allows, ROLES } = require('./roles');
const { xlsx, TYPE: XLSX } = require('./xlsx');
const wa = require('./whatsapp');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };

// Kod dalam database kekal; CSV memaparkan label.
const SRC = { tare: 'Recorded empty weight', serial: 'Indicator', tcp: 'Indicator', sim: 'Simulated', manual: 'Manual' };
const CODES = { method: PAY, doc: { inv: 'Invoice', cn: 'Credit note', dn: 'Debit note', rn: 'Refund note', con: 'Combined invoice' }, vehicle: { lori: 'Lorry', container: 'Trailer', tank: 'Tanker' }, kind: { trailer: 'Chassis', container: 'Container' }, state: { empty: 'Empty', full: 'Loaded' }, type: { receive: 'Delivery', dispatch: 'Collection' },
  status: { open: 'On site', closed: 'Completed', void: 'Voided', truck: 'On lorry', yard: 'In the yard', out: 'Left', issued: 'Unpaid', paid: 'Paid' }, size: { '20 kaki': '20 ft', '40 kaki': '40 ft', 'Tank ISO': 'ISO tank' }, in_source: SRC, out_source: SRC };

const text = (v, max = 80) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);
const nameText = (v) => text(v).replace(/\s+/g, ' ');
const plateText = (v) => text(v, 20).toUpperCase().replace(/\s+/g, '');
const need = (ok, msg) => { if (!ok) throw new AppError(400, 'invalid', msg); };
const numberIn = (v, lo, hi, label, int) => {
  const n = v === '' || v == null ? NaN : Number(v);
  need(Number.isFinite(n) && n >= lo && n <= hi && (!int || Number.isInteger(n)), `${label} must be between ${lo} and ${hi}`);
  return n;
};
const dayStart = (s, plus = 0) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
  need(m, 'The date is not valid');
  return new Date(+m[1], m[2] - 1, +m[3] + plus).getTime();
};

function validateSignal(c) {
  const oneOf = (v, list, label) => { need(list.includes(v), `${label} is not valid`); return v; };
  const out = {
    source: oneOf(c.source, ['sim', 'serial', 'tcp'], 'Connection'),
    serialPath: text(c.serialPath, 200), baudRate: numberIn(c.baudRate, 300, 921600, 'Baud rate', true),
    dataBits: oneOf(Number(c.dataBits), [7, 8], 'Data bits'), parity: oneOf(c.parity, ['none', 'even', 'odd'], 'Parity'),
    stopBits: oneOf(Number(c.stopBits), [1, 2], 'Stop bits'),
    tcpHost: text(c.tcpHost, 200), tcpPort: numberIn(c.tcpPort, 1, 65535, 'TCP port', true),
    protocol: oneOf(c.protocol, Object.keys(PROTOCOLS), 'Data format'), pattern: String(c.pattern ?? '').slice(0, 300),
    pollCommand: String(c.pollCommand ?? '').slice(0, 60), pollMs: numberIn(c.pollMs, 100, 10000, 'Request interval'),
    stableMs: numberIn(c.stableMs, 1000, 30000, 'Stable time (ms)'), tolerance: numberIn(c.tolerance, 0, 1000, 'Tolerance'),
    minWeight: numberIn(c.minWeight, 1, 100000, 'Minimum weight'), capacity: numberIn(c.capacity, 1, 1000000, 'Capacity'),
    staleMs: numberIn(c.staleMs, 500, 15000, 'Signal lost time (ms)'),
  };
  need(out.source !== 'serial' || out.serialPath, 'Choose a serial port');
  need(out.source !== 'tcp' || out.tcpHost, 'Enter the IP address');
  need(out.capacity > out.minWeight, 'Capacity must be larger than the minimum weight');
  try { createDecoder(out); } catch { need(false, 'The regex pattern is not valid'); }
  return out;
}

function createApp({ dir, miHosts, waHost }) {
  const store = new Store(dir);
  let config = store.config(), detecting = false, closed = false;
  const units = new Map(), clients = new Set(), exposed = !['127.0.0.1', 'localhost', '::1'].includes(process.env.HOST || '127.0.0.1');
  const unit = (id) => { const u = units.get(Number(id)) || (id == null || id === '' ? units.values().next().value : null); if (!u) throw new AppError(404, 'not_found', 'Weighbridge not found'); return u; };
  const allSim = () => [...units.values()].every((u) => u.config.source === 'sim');
  // Hidupkan, kemas kini atau hentikan setiap weighbridge mengikut database.
  function sync() {
    const rows = store.scales();
    for (const [id, u] of units) if (!rows.some((r) => r.id === id)) { u.close(); units.delete(id); }
    for (const r of rows) { const u = units.get(r.id); if (u) u.configure(r); else units.set(r.id, new Scale(r, store, () => ({ url: config.plateUrl, token: config.plateToken }))); }
    rules();
  }
  const rules = () => { store.rules = { withSim: allSim(), tareLimit: config.tareLimit, tareDays: config.tareDays, expDays: config.expDays, limits: { lori: config.limitLori, tank: config.limitTank, container: config.limitContainer }, overAdmin: config.overAdmin, slotMinutes: config.slotMinutes, slotMax: config.slotMax, hook: config.hookUrl, auto: { mail: config.smtpHost && config.mailFrom ? [config.mailSlips && 'slip', config.mailInvoices && 'invoice', config.mailStatements && 'statement'].filter(Boolean) : [], wa: wa.ready(config) ? [config.waSlips && 'slip', config.waInvoices && 'invoice', config.waStatements && 'statement'].filter(Boolean) : [] } }; };

  // Paparan luar: hanya berat, arahan dan plat yang dipanggil. Tiada butiran lain.
  const shown = (u, s) => {
    const t = s.status === 'locked' ? store.get('SELECT plate,over_by FROM tickets WHERE id=?', u.lock) : null;
    return { status: s.status, value: s.value, plate: t?.plate || s.plate?.text || '', over: !!t?.over_by, name: u.row.name, company: config.company, next: config.modQueue ? store.all("SELECT plate,no,status FROM bookings WHERE site=? AND status IN ('called','waiting') ORDER BY status='called' DESC, CASE WHEN status='called' THEN -called_at ELSE arrived_at END LIMIT 6", u.row.site) : [] };
  };
  const outer = (u) => [u.row.display_key, u.row.kiosk && u.row.kiosk_key].filter(Boolean); // kunci skrin luar dan kiosk
  const broadcast = setInterval(() => {
    for (const u of units.values()) {
      const s = u.tick(), mine = [...clients].filter((c) => c.unit === u.id); if (!mine.length) continue;
      const msg = `data: ${JSON.stringify(s)}\n\n`, pub = mine.some((c) => c.key) ? `data: ${JSON.stringify(shown(u, s))}\n\n` : '';
      for (const c of mine) {
        if (c.key ? !outer(u).includes(c.key) : !store.session(c.token)) { c.res.end(); clients.delete(c); } else if (c.res.writableLength < 65536) c.res.write(c.key ? pub : msg);
      }
    }
    for (const c of clients) if (!units.has(c.unit)) { c.res.end(); clients.delete(c); }
  }, 200);

  // Backup setiap hari pada PC ini, kemudian salinannya ke lokasi lain.
  const day = () => new Date().toLocaleDateString('sv-SE').replace(/-/g, '');
  // Satu salinan pada satu masa: salinan automatik dan butang Backup menulis fail yang sama.
  let copying = Promise.resolve();
  const cloudBackup = (now) => { const p = copying.then(() => copyOut(now)); copying = p.catch(() => {}); return p; };
  async function copyOut(now) {
    if (config.cloud === 'off') { if (now) throw new Error('Choose a backup location first'); return null; }
    const last = store.kv('cloud') || {}, c = config; if (!now && last.day === day()) return last;
    try {
      const data = await pack(fs.readFileSync(store.backup(now)), c.backupPass); await put(c, nameOf(day(), c.backupPass, store.ownId()), data); trim(c, store.ownId());
      if (closed) return null;
      const ok = { day: day(), at: Date.now(), size: data.length }; store.setKv('cloud', ok); return ok;
    } catch (e) { if (!closed) store.setKv('cloud', { ...last, error: reason(e), error_at: Date.now() }); throw e; }
  }
  const backup = () => { try { store.backup(); store.prunePhotos(config.photoDays); store.pruneJobs(); } catch (e) { console.error('Backup failed:', e.message); } cloudBackup().catch((e) => console.error('Cloud backup failed:', reason(e))); };
  backup();
  const backupTimer = setInterval(backup, 3600e3);
  const photos = makePhotos({ store, cfg: () => config, closed: () => closed }), photoTimer = setInterval(() => photos.copy().catch((e) => console.error('Pictures:', e.message)), 60e3); setTimeout(() => { if (!closed) photos.copy(); }, 5000).unref();
  const hub = makeHub({ store, units, cfg: () => config, closed: () => closed }), hubTimer = setInterval(hub.tick, 1000);
  const mi = makeMi({ store, cfg: () => config, closed: () => closed, AppError, hosts: miHosts }), miTimer = setInterval(mi.tick, 1000);
  // Laporan harian, dan kerja emel atau webhook yang menunggu.
  let working = false;
  const work = setInterval(async () => {
    if (working) return; working = true;
    try {
      const now = new Date(), hm = now.toTimeString().slice(0, 5);
      if (config.reportTo && config.smtpHost && hm >= config.reportTime && store.kv('reportDay') !== day()) {
        store.setKv('reportDay', day()); const from = new Date(now).setHours(0, 0, 0, 0);
        for (const to of config.reportTo.split(/[,;\s]+/).filter(Boolean)) store.addJob('report', to, { from, to: from + 864e5 });
      }
      const month = now.toLocaleDateString('sv-SE').slice(0, 7);
      if ((config.mailStatements || config.waStatements) && config.modInvoices && now.getDate() <= 7 && store.kv('stmtMonth') !== month) {
        store.setKv('stmtMonth', month); const from = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(), to = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        for (const r of store.ageing('dispatch', to).rows) if (r.total > 0) store.tell('statement', store.get('SELECT email,phone FROM parties WHERE name=?', r.party), { type: 'dispatch', party: r.party, from, to });
      }
      for (let j; !closed && (j = store.nextJob());) { let err = null; try { await runJob(store, config, j, waHost); } catch (e) { err = reason(e); } if (!closed) store.jobDone(j, err); }
    } catch (e) { if (!closed) console.error('Sending:', e.message); } finally { working = false; }
  }, 2000);

  // Berat sentiasa diambil daripada engine di server. Browser hanya hantar nilai yang operator nampak.
  function capture(body, user) {
    const u = unit(body.scale), { config: c } = u;
    if (body.manual) {
      need(can(user, 'fix'), 'Only an admin or supervisor can enter a manual weight');
      const why = text(body.manual.reason, 200);
      need(why.length >= 5, 'Enter why the weight is entered manually');
      return { value: numberIn(body.manual.weight, c.minWeight, c.capacity, 'Weight'), source: 'manual', raw: why, scale: u.id };
    }
    const s = u.snapshot();
    if (s.status !== 'ready') throw new AppError(409, s.status, s.message);
    if (s.value !== body.seen) throw new AppError(409, 'changed', 'The weight changed while saving. Check it and try again.');
    return { value: s.value, source: c.source, raw: s.raw, scale: u.id };
  }

  // Kunci disimpan dalam transaksi yang sama dengan rekod. Gambar diambil selepasnya tanpa menunggu.
  const hold = (w) => (id) => { if (w.source !== 'manual') store.setKv(unit(w.scale).key, id); };
  const saved = (w, t, stage) => { const u = unit(w.scale); if (w.source !== 'manual') u.lock = t.id; u.photos(t.id, stage).catch((e) => console.error('Pictures:', e.message)); return t; };
  const release = (id) => { for (const u of units.values()) if (u.lock === id) u.setLock(null); };
  const extra = (body) => ({ ...(body.order_id !== undefined ? { order_id: body.order_id ? numberIn(body.order_id, 1, 1e12, 'Order', true) : null } : {}), ...(body.do_weight !== undefined && body.do_weight !== '' ? { do_weight: numberIn(body.do_weight, 0, 200000, 'Weight on the DO') } : {}) });

  // Potongan: tiada langsung bermaksud ikut kebiasaan produk; kosong atau 0 bermaksud tiada potongan.
  const cutFields = (b) => { const n = (v, hi, label) => (v == null || v === '' ? null : numberIn(v, 0, hi, label) || null); return b.cut_pct === undefined && b.cut_kg === undefined ? undefined : { cut_pct: n(b.cut_pct, 90, 'Deduction (%)'), cut_kg: n(b.cut_kg, 100000, 'Deduction (kg)'), cut_why: text(b.cut_why, 80) }; };
  const dateOr = (v) => { if (v == null || v === '') return null; dayStart(v); return v; };
  const fails = new Map();
  const cookie = (t, age) => `wb=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}`;
  const userFields = (b) => {
    const f = { username: text(b.username, 40).toLowerCase(), name: text(b.name, 80), role: b.role, password: String(b.password ?? '') };
    need(/^[a-z0-9._-]{3,}$/.test(f.username), 'Username needs at least 3 characters (letters, numbers, . _ -)');
    need(f.name, 'Enter a name');
    need(f.password.length >= 8 && f.password.length <= 200, 'Password needs at least 8 characters');
    return f;
  };

  function visitFields(body) {
    const f = { id: body.id ? numberIn(body.id, 1, 1e12, 'Ticket', true) : null, plate: text(body.plate, 20).toUpperCase().replace(/\s+/g, ''), product: '' };
    for (const k of ['party', 'driver', 'do_no']) f[k] = nameText(body[k]);
    f.remarks = text(body.remarks, 240); f.driver_off = !!body.driver_off; Object.assign(f, extra(body));
    need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
    need(Array.isArray(body.units) && body.units.length <= 5, 'The container list is not valid');
    f.units = body.units.map((u) => ({ kind: u?.kind === 'trailer' ? 'trailer' : 'container', number: text(u?.number, 20).toUpperCase().replace(/[^A-Z0-9-]/g, ''), size: text(u?.size, 12), state: u?.state, product: nameText(u?.product) }));
    for (const u of f.units) {
      need(/^[A-Z0-9-]{3,22}$/.test(u.number), 'Enter valid chassis and container numbers');
      need(['empty', 'full'].includes(u.state), `Choose empty or loaded for ${u.number}`);
    }
    need(new Set(f.units.map((u) => u.number)).size === f.units.length, 'The same number is entered twice');
    need(f.units.filter((u) => u.kind === 'trailer').length <= 1, 'Only one chassis per prime mover');
    return f;
  }

  // Nama pesanan dan weighbridge bagi satu tiket, serta beza daripada berat pada DO.
  const ticketExtra = (id) => { const t = store.ticket(id), name = (n) => { const s = store.get('SELECT name,site FROM scales WHERE id=?', n); return s ? [s.name, s.site].filter(Boolean).join(', ') : ''; }, one = store.get('SELECT COUNT(*) n FROM scales').n < 2;
    return { order_no: t.order_id ? store.get('SELECT no FROM orders WHERE id=?', t.order_id)?.no ?? '' : '', in_scale_name: one ? '' : name(t.in_scale), out_scale_name: one || !t.out_scale ? '' : name(t.out_scale), do_limit: config.doLimit, contact: store.get('SELECT phone,email FROM parties WHERE name=?', t.party) || {} }; };
  const suggest = (plate) => store.waitingFor(plate) || store.get("SELECT vehicle,type,party,product,driver FROM tickets WHERE plate=? AND status<>'void' ORDER BY id DESC", plate) || store.get("SELECT vehicle,'receive' type,party,'' product,'' driver FROM lorries WHERE plate=?", plate) || null;
  const ctx = { store, units, photos, hub, mi, unit, sync, cloudBackup, text, nameText, plateText, need, numberIn, dayStart, get config() { return config; }, AppError, waHost, capture, hold, saved, suggest: (plate) => suggest(plate),
    saveConfig(part, user) { const next = { ...config, ...part }; store.tx(() => { store.setKv('config', next); store.audit(user.username, 'config', null, { changes: store.changes(config, next) }); }); config = store.config(); } };
  const more = moreRoutes(ctx), counter = counterRoutes(ctx);

  const routes = {
    ...more.routes, ...counter.routes,
    'GET /api/me': { open: true, fn: ({ user }) => ({ user: user || null, setup: !store.get('SELECT 1 FROM users'), company: config.company, system: config.system, currency: config.currency, ...(user ? { can: allows(user), wa: wa.ready(config), public_url: config.publicUrl, do_limit: config.doLimit, mods: { mi: config.mi, sites: config.hubRole === 'head', queue: config.modQueue, orders: config.modOrders, invoices: config.modInvoices }, scales: store.scales().map((s) => ({ id: s.id, name: s.name, site: s.site, barrier: !!s.io.open, reads: !!config.plateUrl && s.cameras.some((c) => c.plate) })), mail: !!config.smtpHost && !!config.mailFrom } : {}) }) },
    'POST /api/setup': { open: true, fn: ({ body, res }) => {
      if (store.get('SELECT 1 FROM users')) throw new AppError(403, 'done', 'Setup is already done');
      const f = { ...userFields(body), role: 'admin' };
      store.addUser(f);
      res.setHeader('Set-Cookie', cookie(store.login(f.username, f.password), 43200));
      return { ok: true };
    } },
    'POST /api/login': { open: true, fn: ({ body, req, res }) => {
      const ip = req.socket.remoteAddress, f = fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) throw new AppError(429, 'wait', 'Too many attempts. Wait 30 seconds.');
      const token = store.login(text(body.username, 40).toLowerCase(), String(body.password ?? '').slice(0, 200));
      if (!token) {
        f.n++;
        if (f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; }
        fails.set(ip, f);
        throw new AppError(401, 'login', 'Wrong username or password');
      }
      fails.delete(ip);
      store.audit(text(body.username, 40).toLowerCase(), 'login');
      res.setHeader('Set-Cookie', cookie(token, 43200));
      return { ok: true };
    } },
    'POST /api/logout': { can: null, fn: ({ token, res }) => { store.logout(token); res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true }; } },
    'GET /api/open': { fn: () => store.all("SELECT t.*, (SELECT COUNT(*) FROM weighings w WHERE w.ticket_id=t.id AND w.void=0) times FROM tickets t WHERE status='open' ORDER BY in_at") },
    'GET /api/suggest': { fn: () => store.suggestions() },
    'GET /api/plate': { fn: ({ q }) => suggest(plateText(q.get('plate'))) },
    'POST /api/weigh-in': { fn: ({ body, user }) => {
      const f = { vehicle: body.vehicle || 'lori', type: body.type, plate: text(body.plate, 20).toUpperCase().replace(/\s+/g, '') };
      for (const k of ['party', 'product', 'driver', 'do_no']) f[k] = nameText(body[k]);
      f.remarks = text(body.remarks, 240); f.driver_off = !!body.driver_off; Object.assign(f, extra(body));
      need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(['lori', 'tank'].includes(f.vehicle), 'Choose the vehicle type');
      need(['receive', 'dispatch'].includes(f.type), 'Choose delivery or collection');
      const w = capture(body, user);
      if (body.once === true) return saved(w, store.weighOnce({ ...f, cut: cutFields(body) }, w, user, hold(w), body.confirm === true), f.type === 'receive' ? 'in' : 'out');
      return saved(w, store.weighIn(f, w, user, hold(w), body.confirm === true), 'in');
    } },
    'POST /api/weigh-out': { fn: ({ body, user }) => {
      const w = capture(body, user);
      return saved(w, store.weighOut(numberIn(body.id, 1, 1e12, 'Ticket', true), { do_no: text(body.do_no), remarks: text(body.remarks, 240), driver: text(body.driver), driver_off: !!body.driver_off, cut: cutFields(body), ...extra(body) }, w, user, body.confirm === true, hold(w)), 'out');
    } },
    'POST /api/weigh-container': { fn: ({ body, user }) => {
      const f = visitFields(body), w = capture(body, user);
      const t = store.weighContainer(f, w, user, { confirm: body.confirm === true, limit: Math.max(100, unit(w.scale).config.tolerance * 5) }, hold(w));
      return saved(w, t, t.weighings.length);
    } },
    // Kiraan sebelum simpan. Tiada apa direkod; ralat dipulangkan sebagai teks.
    'POST /api/preview': { fn: ({ body, user }) => {
      try { return store.preview(visitFields(body), { value: numberIn(body.weight, 1, 1000000, 'Weight'), source: unit(body.scale).config.source, scale: unit(body.scale).id }, user); } catch (e) {
        if (e instanceof AppError) return { problem: e.message };
        throw e;
      }
    } },
    'POST /api/finish': { fn: ({ body, user }) => store.finish(numberIn(body.id, 1, 1e12, 'Ticket', true), user, body.confirm === true) },
    'POST /api/undo-weighing': { can: 'fix', fn: ({ body, user }) => {
      const t = store.undoWeighing(numberIn(body.id, 1, 1e12, 'Ticket', true), user);
      release(t.id);
      return t;
    } },
    'GET /api/drivers': { fn: () => store.drivers() },
    // Operator boleh daftar pemandu dan rekod berat mingguan. Tukar nama atau nyahaktifkan: admin sahaja.
    'POST /api/driver': { fn: ({ body, user }) => {
      const f = { id: body.id ? numberIn(body.id, 1, 1e12, 'Pemandu', true) : null, confirm: body.confirm === true };
      if (f.id && (body.name != null || body.active != null || body.licence !== undefined)) need(can(user, 'lists'), "Your role can't do this");
      if (!f.id || body.name != null) { f.name = text(body.name).replace(/\s+/g, ' '); f.party = nameText(body.party); need(f.name.length >= 2, 'Enter the driver name'); }
      if (body.active != null) f.active = !!body.active;
      if (body.licence !== undefined) f.licence = dateOr(body.licence);
      if (body.weight != null && body.weight !== '') f.weight = Math.round(numberIn(body.weight, 30, 250, 'Driver weight (kg)') * 10) / 10;
      return store.saveDriver(f, user);
    } },
    'GET /api/boxes': { fn: ({ q }) => store.boxes(q.get('view') === 'out' ? 'out' : 'yard', text(q.get('q')), 200, store.scaleIds(q.get('at'))) },
    'POST /api/box': { fn: ({ body, user }) => {
      const id = numberIn(body.id, 1, 1e12, 'Kontena', true);
      if (body.empty != null || body.removed != null) need(can(user, 'fix'), "Your role can't do this");
      if (body.empty != null) return store.updateBox(id, { empty: numberIn(body.empty, 100, 50000, 'Empty weight') }, user);
      if (body.removed != null) { const removed = text(body.removed, 200); need(removed.length >= 5, 'Enter a reason'); return store.updateBox(id, { removed }, user); }
      need(['empty', 'full'].includes(body.state), 'Choose empty or loaded');
      return store.updateBox(id, { state: body.state, product: nameText(body.product), party: nameText(body.party) }, user);
    } },
    'POST /api/deduct': { fn: ({ body, user }) => store.deduct({ ...(body.box ? { box: numberIn(body.box, 1, 1e12, 'Kontena', true) } : { ticket: numberIn(body.id, 1, 1e12, 'Ticket', true) }), ...(cutFields(body) || {}), reason: text(body.reason, 200) }, user) },
    'POST /api/void': { can: 'fix', fn: ({ body, user }) => {
      const reason = text(body.reason, 200);
      need(reason.length >= 5, 'Enter why it is voided');
      const t = store.voidTicket(numberIn(body.id, 1, 1e12, 'Ticket', true), reason, user);
      release(t.id); // salah rekod: benarkan timbang semula tanpa turun
      return t;
    } },
    'GET /api/tickets': { fn: ({ q }) => store.search({ ...filter(q), withSim: allSim(), limit: 100, offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }) },
    'GET /api/summary': { fn: ({ q }) => store.summary(numberIn(q.get('days'), 1, 90, 'Period', true), allSim(), store.scaleIds(q.get('at'))) },
    'GET /api/ticket': { fn: ({ q }) => ({ ...store.visit(numberIn(q.get('id'), 1, 1e12, 'Ticket', true)), edits: store.edits(Number(q.get('id'))), photos: store.photos(Number(q.get('id'))), ...ticketExtra(Number(q.get('id'))), company: config.company, address: config.address }) },
    'POST /api/ticket-edit': { fn: ({ body, user }) => {
      const f = { plate: plateText(body.plate), party: nameText(body.party), product: nameText(body.product), type: body.type, do_no: text(body.do_no), remarks: text(body.remarks, 240), reason: text(body.reason, 200) };
      Object.assign(f, extra(body), body.do_weight === '' ? { do_weight: null } : {});
      need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(body.type == null || ['receive', 'dispatch'].includes(f.type), 'Choose delivery or collection');
      need(body.boxes == null || (Array.isArray(body.boxes) && body.boxes.length <= 20), 'The container list is not valid');
      f.boxes = (body.boxes || []).map((b) => ({ id: Number(b?.id), product: nameText(b?.product) }));
      return store.editTicket(numberIn(body.id, 1, 1e12, 'Ticket', true), f, user);
    } },
    // light=1: tanpa sejarah berat, untuk borang timbang
    'GET /api/lists': { fn: ({ q, user }) => ({ limit: config.tareLimit, max: store.rules.limits, lorries: store.lorries().map((l) => (q.get('light') ? { ...l, history: [] } : l)), party: store.names('party').map(({ portal_key, portal_seen, ...p }) => (can(user, 'money') ? { ...p, portal_key, portal_seen } : can(user, 'lists') ? p : { ...p, acc_code: undefined, tin: undefined, id_type: undefined, id_no: undefined, sst: undefined, selfb: undefined })), product: store.names('product'), apart: store.apart(), expDays: config.expDays, due: store.due() }) },
    'POST /api/lorry': { can: 'lists', fn: ({ body, user }) => {
      const id = body.id ? numberIn(body.id, 1, 1e12, 'Lorry', true) : null;
      if (id && body.remove) return store.saveLorry({ id, remove: true }, user);
      if (id && body.active != null) return store.saveLorry({ id, active: !!body.active }, user);
      const f = { id, plate: plateText(body.plate), vehicle: body.vehicle, party: nameText(body.party), tare: body.tare == null || body.tare === '' ? null : numberIn(body.tare, 100, 60000, 'Empty weight'), max_gross: body.max_gross == null || body.max_gross === '' ? null : numberIn(body.max_gross, 500, 200000, 'Load limit'), road_tax: dateOr(body.road_tax), inspect: dateOr(body.inspect) };
      need(id || /^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(['lori', 'container', 'tank'].includes(f.vehicle), 'Choose the vehicle type');
      return store.saveLorry(f, user);
    } },
    'POST /api/name': { can: 'lists', fn: ({ body, user }) => {
      need(['party', 'product'].includes(body.kind), 'The list is not valid');
      const f = { id: body.id ? numberIn(body.id, 1, 1e12, 'Name', true) : null, confirm: body.confirm === true };
      if (f.id && body.remove) f.remove = true; else if (f.id && body.active != null) f.active = !!body.active;
      else { f.name = nameText(body.name); need(f.name.length >= 2, 'Enter a name'); }
      if (f.name && body.kind === 'party' && body.phone !== undefined) f.contact = { address: text(body.address, 240), phone: text(body.phone, 40), email: text(body.email, 120), ...(body.acc_code !== undefined ? { acc_code: text(body.acc_code, 30) } : {}) };
      if (f.name && body.kind === 'product' && body.cut_pct !== undefined) { const c = cutFields(body); f.cut = { pct: c.cut_pct, why: c.cut_why }; }
      if (f.contact && body.tin !== undefined) {
        const up = (s, n) => text(s, n).toUpperCase().replace(/\s+/g, ''), x = Object.assign(f.contact, { tin: up(body.tin, 20), id_type: (ID_OK[body.id_type] && body.id_type) || 'BRN', id_no: up(body.id_no, 24), sst: up(body.sst, 35), city: text(body.city, 50), postcode: text(body.postcode, 10), state: /^(0[1-9]|1[0-6])$/.test(body.state) ? body.state : '', country: up(body.country, 3) || 'MYS', selfb: body.selfb ? 1 : 0 });
        if (x.id_type !== 'PASSPORT' && x.id_type !== 'ARMY') x.id_no = x.id_type === 'NRIC' ? x.id_no.replace(/-/g, '') : x.id_no;
        need(!x.tin || isTin(x.tin), 'The TIN is not valid. Example: C2584563200'); need(!x.id_no || ID_OK[x.id_type].test(x.id_no), 'The registration or IC number is not valid'); need(/^[A-Z]{3}$/.test(x.country), 'Use the 3-letter country code, for example MYS'); if (x.country !== 'MYS') x.state = '';
      }
      return store.saveName(body.kind, f, user);
    } },
    'POST /api/keep-both': { can: 'lists', fn: ({ body }) => {
      need(['party', 'product'].includes(body.kind), 'The list is not valid');
      return store.keepBoth(body.kind, nameText(body.a), nameText(body.b));
    } },
    'GET /api/audit': { can: 'system', fn: ({ q }) => store.history({ q: text(q.get('q')), from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1), group: ['weigh', 'fix', 'lists', 'office', 'admin'].includes(q.get('group')) ? q.get('group') : '', offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }) },
    'GET /api/config': { can: 'system', fn: ({ q }) => {
      const s = store.scale(unit(q.get('scale')).id);
      return { config: { ...more.safe(config), ...s.config }, has: more.has(config), scale: more.scaleOut(s), scales: store.scales(true).map(more.scaleOut), lan: more.lan(), exposed, protocols: Object.entries(PROTOCOLS).map(([key, p]) => ({ key, label: p.label })) };
    } },
    // Satu borang boleh menghantar tetapan umum, signal, atau kedua-duanya.
    'POST /api/config': { can: 'system', fn: ({ body, user }) => {
      if (detecting) throw new AppError(409, 'busy', 'Detection is already running. Please wait.');
      const { scale, ...given } = body, wide = Object.keys(given).some((k) => k in DEFAULTS && !more.SIGNAL.includes(k)), sig = Object.keys(given).some((k) => more.SIGNAL.includes(k));
      const u = unit(scale), signal = sig ? validateSignal({ ...u.config, ...given }) : null;
      if (signal?.source === 'serial') need(![...units.values()].some((x) => x !== u && x.config.source === 'serial' && x.config.serialPath.toLowerCase() === signal.serialPath.toLowerCase()), 'Another weighbridge already uses this serial port');
      const c = { ...config, ...given };
      const next = wide ? { company: text(c.company, 120) || DEFAULTS.company, system: text(c.system, 40) || DEFAULTS.system, address: text(c.address, 240), tareLimit: numberIn(c.tareLimit, 10, 20000, 'Empty weight difference'), tareDays: numberIn(c.tareDays, 0, 3650, 'Days a recorded empty weight can be used', true), expDays: numberIn(c.expDays, 0, 365, 'Days before the expiry date', true), ...more.general(c, given, config) } : null;
      const before = config;
      if (next) { store.tx(() => { store.setKv('config', next); store.audit(user.username, 'config', null, { changes: more.mask(store.changes(config, next)) }); }); config = store.config(); more.changed(config, before); }
      if (signal) store.saveScale(u.id, { config: signal }, user);
      sync();
      return { ok: true };
    } },
    'GET /api/ports': { can: 'system', fn: async () => {
      const list = await require('serialport').SerialPort.list().catch((e) => { console.error('Port list:', e.message); return []; });
      return list.map((p) => ({ path: p.path, name: p.friendlyName || p.manufacturer || '' }));
    } },
    'POST /api/autodetect': { can: 'system', fn: async ({ body }) => {
      const port = text(body.path, 200), { reader } = unit(body.scale), id = unit(body.scale).id;
      need(port, 'Choose a serial port');
      if (detecting) throw new AppError(409, 'busy', 'Detection is already running. Please wait.');
      detecting = true;
      reader.stop(); // port serial hanya boleh dibuka oleh satu pembaca
      reader.info.connected = false;
      try { return await autodetect(serialListener(port)); } catch (e) {
        throw new AppError(409, 'port', `Can't open port ${port}. Make sure the cable is plugged in and no other program is using it. (${e.message})`);
      } finally { detecting = false; if (!closed && units.has(id)) reader.start(units.get(id).config); }
    } },
    'GET /api/diagnose': { can: 'system', fn: ({ q }) => { const { reader } = unit(q.get('scale')); return {
      hex: reader.raw.subarray(-96).toString('hex').replace(/../g, '$& ').trim(),
      text: reader.raw.subarray(-240).toString('latin1').replace(/[^\x20-\x7e]/g, (c) => ({ '\r': '␍', '\n': '␊', '\x02': '␂', '\x03': '␃' }[c] || '·')),
      detected: detect(reader.raw),
    }; } },
    'POST /api/simulate': { fn: ({ body }) => {
      const u = unit(body.scale); need(u.config.source === 'sim', 'The simulator is off');
      u.reader.simulate(numberIn(body.weight, 0, u.config.capacity, 'Weight'));
      return { ok: true };
    } },
    'GET /api/users': { can: 'system', fn: () => store.all('SELECT id,username,name,role,active FROM users ORDER BY name') },
    'POST /api/users': { can: 'system', fn: ({ body, user }) => {
      const f = userFields(body);
      need(ROLES[f.role], 'The role is not valid');
      store.addUser(f); store.audit(user.username, 'user_add', null, { username: f.username, role: f.role });
      return { ok: true };
    } },
    'POST /api/users/update': { can: 'system', fn: ({ body, user }) => {
      const id = numberIn(body.id, 1, 1e12, 'User', true);
      if (body.password != null) {
        need(String(body.password).length >= 8, 'Password needs at least 8 characters');
        store.run('UPDATE users SET pass=? WHERE id=?', store.hash(String(body.password).slice(0, 200)), id);
      }
      if (body.active != null) {
        need(id !== user.id, "You can't deactivate your own account");
        store.run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, id);
      }
      if (body.role != null) { need(ROLES[body.role], 'The role is not valid'); need(id !== user.id, "You can't change your own role"); store.run('UPDATE users SET role=? WHERE id=?', body.role, id); }
      store.run('DELETE FROM sessions WHERE user_id=? AND user_id<>?', id, user.id);
      store.audit(user.username, 'user_update', null, { id, name: store.get('SELECT name FROM users WHERE id=?', id)?.name, active: body.active, role: body.role, password: body.password != null });
      return { ok: true };
    } },
  };
  const filter = (q) => ({ q: text(q.get('q')), from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1), status: ['open', 'closed', 'void'].includes(q.get('status')) ? q.get('status') : '', ids: store.scaleIds(q.get('at')) });

  function boxesCsv(q, res) {
    sendCsv(q, res, 'containers.csv', [['Number', 'number'], ['Unit', 'kind'], ['Size', 'size'], ['Status', 'status'], ['Condition', 'state'], ['Purpose', 'type'], ['Company', 'party'], ['Product', 'product'], ['Empty weight (kg)', 'empty_w'], ['Manual empty weight (kg)', 'empty_manual'], ['Loaded weight (kg)', 'full_w'], ['Deducted (kg)', 'cut'], ['Deduction reason', 'cut_why'], ['Goods weight (kg)', 'net'],
      ['Ticket in', 'in_no'], ['Lorry in', 'in_plate'], ['Time in', 'in_at'], ['Ticket out', 'out_no'], ['Lorry out', 'out_plate'], ['Time out', 'out_at'], ['Removal reason', 'removed'], ['Simulated', 'sim']], store.boxes('all', text(q.get('q')), -1, store.scaleIds(q.get('at'))));
  }
  function csv(q, res) {
    const cols = [['Ticket no.', 'ticket_no'], ['Status', 'status'], ['Vehicle', 'vehicle'], ['Purpose', 'type'], ['Plate', 'plate'], ['Customer/Supplier', 'party'], ['Product', 'product'], ['Driver', 'driver'], ['DO no.', 'do_no'],
      ['Time in', 'in_at'], ['Weight in (kg)', 'in_weight'], ['Source in', 'in_source'], ['Operator in', 'in_by'], ['Time out', 'out_at'], ['Weight out (kg)', 'out_weight'], ['Source out', 'out_source'], ['Operator out', 'out_by'],
      ['Gross (kg)', 'gross'], ['Tare (kg)', 'tare'], ['Deducted (kg)', 'cut'], ['Deduction reason', 'cut_why'], ['Net (kg)', 'net'], ['Notes', 'remarks'], ['Driver weight in (kg)', 'in_dw'], ['Driver out', 'out_driver'], ['Driver weight out (kg)', 'out_dw'], ['Order', 'order_no'], ['Weight on the DO (kg)', 'do_weight'], ['Over the limit (kg)', 'over_by'], ['Weighbridge in', 'in_name'], ['Weighbridge out', 'out_name'], ['Void reason', 'void_reason']];
    const { rows } = store.search({ ...filter(q), limit: -1 });
    const nos = new Map(store.all('SELECT id,no FROM orders').map((o) => [o.id, o.no])), names = new Map(store.scales(true).map((x) => [x.id, x.name]));
    // Jenis urusan lori kontena direkod pada setiap kontena
    sendCsv(q, res, 'weighbridge.csv', cols, rows.map((r) => ({ ...r, order_no: nos.get(r.order_id) ?? null, in_name: names.get(r.in_scale) ?? null, out_name: names.get(r.out_scale) ?? null, ...(r.vehicle === 'container' ? { type: '' } : {}) })));
  }
  function sitesCsv(q, res) {
    sendCsv(q, res, 'sites.csv', [['Site', 'site'], ['Ticket no.', 'ticket_no'], ['Status', 'status'], ['Vehicle', 'vehicle'], ['Purpose', 'type'], ['Plate', 'plate'], ['Customer/Supplier', 'party'], ['Product', 'product'], ['Driver', 'driver'], ['DO no.', 'do_no'], ['Order', 'order_no'], ['Time in', 'in_at'], ['Weight in (kg)', 'in_weight'], ['Source in', 'in_source'], ['Operator in', 'in_by'], ['Time out', 'out_at'], ['Weight out (kg)', 'out_weight'], ['Source out', 'out_source'], ['Operator out', 'out_by'],
      ['Gross (kg)', 'gross'], ['Tare (kg)', 'tare'], ['Deducted (kg)', 'cut'], ['Deduction reason', 'cut_why'], ['Net (kg)', 'net'], ['Notes', 'remarks'], ['Weight on the DO (kg)', 'do_weight'], ['Weighbridge in', 'in_name'], ['Weighbridge out', 'out_name'], ['Void reason', 'void_reason']], store.siteTickets({ ...filter(q), site: more.siteId(q), limit: -1 }).rows.map((r) => (r.vehicle === 'container' ? { ...r, type: '' } : r)));
  }
  function invoicesCsv(q, res) {
    const rows = store.all("SELECT i.no,CASE i.doc WHEN '' THEN 'inv' ELSE i.doc END doc,(SELECT r.no FROM invoices r WHERE r.id=i.ref_id) ref_no,i.type,i.status,i.party,i.at issued_at,i.due due_at,i.currency,i.tax_rate,CASE WHEN i.doc IN ('cn','rn') THEN -i.tax ELSE i.tax END tax,CASE WHEN i.doc IN ('cn','rn') THEN -i.total ELSE i.total END total,l.ticket_no,l.plate,l.unit,l.at line_at,l.product,CASE WHEN i.doc IN ('cn','rn') THEN -l.net ELSE l.net END net,l.price,CASE WHEN i.doc IN ('cn','rn') THEN -l.amount ELSE l.amount END amount FROM invoices i JOIN invoice_lines l ON l.invoice_id=i.id WHERE i.at>=? AND i.at<? AND l.item NOT LIKE 'i%' ORDER BY i.id, l.rowid", dayStart(q.get('from')), dayStart(q.get('to'), 1));
    sendCsv(q, res, 'invoices.csv', [['Invoice no.', 'no'], ['Document', 'doc'], ['For invoice', 'ref_no'], ['Purpose', 'type'], ['Status', 'status'], ['Company', 'party'], ['Date', 'issued_at'], ['Due', 'due_at'], ['Ticket no.', 'ticket_no'], ['Plate', 'plate'], ['Container', 'unit'], ['Time out', 'line_at'], ['Product', 'product'], ['Net (kg)', 'net'], ['Price per tonne', 'price'], ['Amount', 'amount'], ['Tax %', 'tax_rate'], ['Invoice tax', 'tax'], ['Invoice total', 'total'], ['Currency', 'currency']], rows);
  }
  function paymentsCsv(q, res) {
    sendCsv(q, res, 'payments.csv', [['Receipt no.', 'no'], ['Date', 'paid_at'], ['Purpose', 'type'], ['Company', 'party'], ['For invoice', 'inv'], ['Amount', 'amount'], ['Currency', 'currency'], ['Payment method', 'method'], ['Reference', 'ref'], ['Recorded by', 'by'], ['Status', 'state'], ['Cancel reason', 'void_reason']],
      store.all("SELECT p.*,p.at paid_at,i.no inv,i.type,i.party,i.currency,CASE WHEN p.void=1 THEN 'void' ELSE '' END state FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.at>=? AND p.at<? ORDER BY p.at,p.id", dayStart(q.get('from')), dayStart(q.get('to'), 1)));
  }
  const MONEY = ['price', 'amount', 'tax', 'total'], WORDS = ['ticket_no', 'no', 'number', 'do_no', 'ref', 'plate'];
  function sendCsv(q, res, name, cols, rows) {
    const { L } = I18N.make(q.get('lang')), code = (k, v) => (CODES[k]?.[v] ? L(CODES[k][v]) : v);
    if (q.get('format') === 'xlsx') {
      const kind = (k) => (k.endsWith('_at') ? 'time' : MONEY.includes(k) ? 'money' : WORDS.includes(k) ? '' : 'num'), base = name.replace(/\.csv$/, '');
      res.writeHead(200, { 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="${base}.xlsx"` });
      return res.end(xlsx([{ name: base[0].toUpperCase() + base.slice(1), cols: cols.map(([label, k]) => ({ label: L(label), kind: kind(k) })), rows: rows.map((r) => cols.map(([, k]) => code(k, r[k]))) }]));
    }
    const cell = (v, k) => {
      if (v == null) return '';
      v = code(k, v);
      if (k.endsWith('_at')) v = new Date(v).toLocaleString('sv-SE');
      if (typeof v === 'string' && /^[=+\-@\t]/.test(v)) v = "'" + v; // elak formula dalam Excel
      return `"${String(v).replace(/"/g, '""')}"`;
    };
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
    res.end('\ufeff' + [cols.map((c) => L(c[0])).join(','), ...rows.map((r) => cols.map(([, k]) => cell(r[k], k)).join(','))].join('\r\n'));
  }

  async function readBody(req, any, limit) {
    if (!any) need(/^application\/json/.test(req.headers['content-type'] || ''), 'JSON is required');
    const parts = [], max = limit || (any ? 6 << 20 : 262144); let n = 0;
    for await (const c of req) { n += c.length; if (n > max) throw new AppError(413, 'big', 'Too much data'); parts.push(c); }
    if (any) return Buffer.concat(parts);
    let b; try { b = JSON.parse(Buffer.concat(parts).toString()); } catch { /* bawah */ }
    need(b && typeof b === 'object', 'The JSON is not valid');
    return b;
  }

  const allow = (user, what) => { if (what && !can(user, what)) throw new AppError(403, 'admin', "Your role can't do this"); };
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
    try {
      const url = new URL('http://x' + req.url);
      if (!url.pathname.startsWith('/api/')) {
        const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
        const file = path.join(PUBLIC, name);
        if (req.method !== 'GET' || !MIME[path.extname(name)] || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(name)] + (/webp|jpg|woff2/.test(path.extname(name)) ? '' : '; charset=utf-8'), 'Cache-Control': /webp|jpg|woff2/.test(path.extname(name)) ? 'max-age=86400' : 'no-cache' });
        return res.end(fs.readFileSync(file));
      }
      res.setHeader('Cache-Control', 'no-store');
      if (url.pathname.startsWith('/api/v1/')) {
        const out = more.api({ method: req.method, path: url.pathname.slice(8), q: url.searchParams, body: req.method === 'POST' ? await readBody(req) : null, key: /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1] });
        res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(out));
      }
      if (url.pathname === '/api/hub' && req.method === 'POST') { // rekod daripada tapak lain: kunci diperiksa sebelum data dibaca
        const site = more.siteOf(/^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1]), out = more.takeSite(site, await readBody(req, false, 8 << 20));
        res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(out));
      }
      if (url.pathname === '/api/display') { // skrin luar: kunci dalam alamat, baca sahaja
        const u = [...units.values()].find((x) => outer(x).includes(url.searchParams.get('key'))); if (!u) throw new AppError(403, 'key', 'The key is not valid');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const c = { res, key: url.searchParams.get('key'), unit: u.id }; clients.add(c); res.on('close', () => clients.delete(c));
        return res.write(`data: ${JSON.stringify(shown(u, u.snapshot()))}\n\n`);
      }
      const token = /(?:^|;\s*)wb=([0-9a-f]{64})/.exec(req.headers.cookie || '')?.[1];
      const user = store.session(token);
      const key = `${req.method} ${url.pathname}`;
      const route = routes[key];
      if (!user && !route?.open) throw new AppError(401, 'auth', 'Please log in');
      if (key === 'GET /api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const u = unit(url.searchParams.get('scale')), c = { res, token, unit: u.id };
        clients.add(c);
        res.on('close', () => clients.delete(c));
        return res.write(`data: ${JSON.stringify(u.snapshot())}\n\n`);
      }
      if (key === 'GET /api/export') return csv(url.searchParams, res);
      if (key === 'GET /api/export-boxes') return boxesCsv(url.searchParams, res);
      if (key === 'GET /api/export-sites') { if (config.hubRole !== 'head') throw new AppError(404, 'not_found', 'Not found'); return sitesCsv(url.searchParams, res); }
      if (key === 'GET /api/export-invoices' || key === 'GET /api/export-payments') { allow(user, 'money'); return (key.endsWith('invoices') ? invoicesCsv : paymentsCsv)(url.searchParams, res); }
      if (!route) throw new AppError(404, 'not_found', 'Not found');
      // Tanpa kebenaran khusus: membaca dibenarkan untuk semua, mengubah hanya untuk yang boleh menimbang
      if (!route.open) allow(user, route.can === undefined && req.method === 'POST' ? 'weigh' : route.can);
      const body = req.method === 'POST' ? await readBody(req, route.anyBody) : null;
      const out = await route.fn({ req, res, body, buffer: body, user, token, q: url.searchParams });
      if (out?.raw) { res.writeHead(200, { 'Content-Type': out.type, ...(out.cache ? { 'Cache-Control': 'private, max-age=86400' } : {}), ...(out.name ? { 'Content-Disposition': `${out.save ? 'attachment' : 'inline'}; filename="${out.name.replace(/[^\w.-]/g, '_')}"` } : {}) }); return res.end(out.raw); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      if (res.headersSent) return res.end();
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: e.code || 'error', error: e instanceof AppError ? e.message : 'Server error. The record was not saved.' }));
    }
  });

  sync();
  const first = () => units.values().next().value;
  return { server, store, units, get reader() { return first().reader; }, get engine() { return first().engine; }, snapshot: () => first().snapshot(), name: () => config.system, close() {
    closed = true;
    clearInterval(broadcast); clearInterval(backupTimer); clearInterval(work); clearInterval(photoTimer); clearInterval(hubTimer); clearInterval(miTimer); for (const u of units.values()) u.close();
    for (const c of clients) c.res.end();
    server.close(); server.closeAllConnections(); store.db.close();
  } };
}

if (require.main === module) {
  const app = createApp({ dir: process.env.DATA_DIR || path.join(__dirname, '..', 'data') });
  const port = Number(process.env.PORT || 8080), host = process.env.HOST || '127.0.0.1';
  app.server.on('error', (e) => { console.error(e.message); process.exit(1); });
  app.server.listen(port, host, () => console.log(`${app.name()} is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { app.close(); process.exit(0); });
}
module.exports = { createApp };
