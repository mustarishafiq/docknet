'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store, AppError, DEFAULTS } = require('./db');
const { WeightEngine } = require('./engine');
const { Reader } = require('./reader');
const { autodetect, serialListener } = require('./autodetect');
const I18N = require('../public/lang');
const { PROTOCOLS, createDecoder, detect } = require('./protocols');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const WHY = {
  offline: 'No signal from the indicator', moving: 'The weight is still settling', low: 'No vehicle on the weighbridge',
  net: 'The indicator is in NET mode. Clear the tare on the indicator first.', overload: 'The weight is over the limit',
  locked: 'This weight is already recorded. The vehicle must leave first.',
};

// Kod dalam database kekal; CSV memaparkan label.
const SRC = { serial: 'Indicator', tcp: 'Indicator', sim: 'Simulated', manual: 'Manual' };
const CODES = { vehicle: { lori: 'Lorry', container: 'Trailer', tank: 'Tanker' }, kind: { trailer: 'Chassis', container: 'Container' }, state: { empty: 'Empty', full: 'Loaded' }, type: { receive: 'Delivery', dispatch: 'Collection' },
  status: { open: 'On site', closed: 'Completed', void: 'Voided', truck: 'On lorry', yard: 'In the yard', out: 'Left' }, size: { '20 kaki': '20 ft', '40 kaki': '40 ft', 'Tank ISO': 'ISO tank' }, in_source: SRC, out_source: SRC };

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

function validateConfig(c) {
  const oneOf = (v, list, label) => { need(list.includes(v), `${label} is not valid`); return v; };
  const out = {
    company: text(c.company, 120) || DEFAULTS.company, system: text(c.system, 40) || DEFAULTS.system, address: text(c.address, 240),
    source: oneOf(c.source, ['sim', 'serial', 'tcp'], 'Connection'),
    serialPath: text(c.serialPath, 200), baudRate: numberIn(c.baudRate, 300, 921600, 'Baud rate', true),
    dataBits: oneOf(Number(c.dataBits), [7, 8], 'Data bits'), parity: oneOf(c.parity, ['none', 'even', 'odd'], 'Parity'),
    stopBits: oneOf(Number(c.stopBits), [1, 2], 'Stop bits'),
    tcpHost: text(c.tcpHost, 200), tcpPort: numberIn(c.tcpPort, 1, 65535, 'TCP port', true),
    protocol: oneOf(c.protocol, Object.keys(PROTOCOLS), 'Data format'), pattern: String(c.pattern ?? '').slice(0, 300),
    pollCommand: String(c.pollCommand ?? '').slice(0, 60), pollMs: numberIn(c.pollMs, 100, 10000, 'Request interval'),
    stableMs: numberIn(c.stableMs, 1000, 30000, 'Stable time (ms)'), tolerance: numberIn(c.tolerance, 0, 1000, 'Tolerance'),
    minWeight: numberIn(c.minWeight, 1, 100000, 'Minimum weight'), capacity: numberIn(c.capacity, 1, 1000000, 'Capacity'),
    staleMs: numberIn(c.staleMs, 500, 15000, 'Signal lost time (ms)'), tareLimit: numberIn(c.tareLimit, 10, 20000, 'Empty weight difference'),
  };
  need(out.source !== 'serial' || out.serialPath, 'Choose a serial port');
  need(out.source !== 'tcp' || out.tcpHost, 'Enter the IP address');
  need(out.capacity > out.minWeight, 'Capacity must be larger than the minimum weight');
  try { createDecoder(out); } catch { need(false, 'The regex pattern is not valid'); }
  return out;
}

function createApp({ dir }) {
  const store = new Store(dir);
  let config = store.config();
  const engine = new WeightEngine(config);
  const reader = new Reader();
  const clients = new Set();
  // Kunci: satu rekod bagi setiap kali kenderaan naik. Disimpan supaya kekal selepas restart.
  let lock = store.kv('lock');

  let detecting = false, closed = false;
  const setLock = (id) => { lock = id; store.setKv('lock', id); };
  const snapshot = () => {
    const s = engine.state(Date.now());
    if (s.status === 'ready' && lock) s.status = 'locked';
    return { ...s, message: WHY[s.status] || 'The weight is stable', source: config.source, link: { ...reader.info }, good: reader.decoder?.good ?? 0, bad: reader.decoder?.bad ?? 0 };
  };
  reader.on('reading', (r) => {
    engine.push(r, Date.now());
    if (lock) { const s = engine.state(Date.now()); if (s.status === 'low') setLock(null); }
  });
  const rules = () => { store.rules = { withSim: config.source === 'sim', tareLimit: config.tareLimit }; };
  const apply = () => { rules(); engine.configure(config); reader.start(config); };

  const broadcast = setInterval(() => {
    if (!clients.size) return;
    const msg = `data: ${JSON.stringify(snapshot())}\n\n`;
    for (const c of clients) {
      if (!store.session(c.token)) { c.res.end(); clients.delete(c); } else if (c.res.writableLength < 65536) c.res.write(msg);
    }
  }, 200);
  const backup = () => { try { store.backup(); } catch (e) { console.error('Backup failed:', e.message); } };
  backup();
  const backupTimer = setInterval(backup, 3600e3);

  // Berat sentiasa diambil daripada engine di server. Browser hanya hantar nilai yang operator nampak.
  function capture(body, user) {
    if (body.manual) {
      need(user.role === 'admin', 'Only an admin can enter a manual weight');
      const reason = text(body.manual.reason, 200);
      need(reason.length >= 5, 'Enter why the weight is entered manually');
      return { value: numberIn(body.manual.weight, config.minWeight, config.capacity, 'Weight'), source: 'manual', raw: reason };
    }
    const s = snapshot();
    if (s.status !== 'ready') throw new AppError(409, s.status, s.message);
    if (s.value !== body.seen) throw new AppError(409, 'changed', 'The weight changed while saving. Check it and try again.');
    return { value: s.value, source: config.source, raw: s.raw };
  }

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
    f.remarks = text(body.remarks, 240); f.driver_off = !!body.driver_off;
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

  const routes = {
    'GET /api/me': { open: true, fn: ({ user }) => ({ user: user || null, setup: !store.get('SELECT 1 FROM users'), company: config.company, system: config.system }) },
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
    'POST /api/logout': { fn: ({ token, res }) => { store.logout(token); res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true }; } },
    'GET /api/open': { fn: () => store.all("SELECT t.*, (SELECT COUNT(*) FROM weighings w WHERE w.ticket_id=t.id AND w.void=0) times FROM tickets t WHERE status='open' ORDER BY in_at") },
    'GET /api/suggest': { fn: () => store.suggestions() },
    'GET /api/plate': { fn: ({ q }) => store.get("SELECT vehicle,type,party,product,driver FROM tickets WHERE plate=? AND status<>'void' ORDER BY id DESC", plateText(q.get('plate')))
      || store.get("SELECT vehicle,'receive' type,party,'' product,'' driver FROM lorries WHERE plate=?", plateText(q.get('plate'))) || null },
    'POST /api/weigh-in': { fn: ({ body, user }) => {
      const f = { vehicle: body.vehicle || 'lori', type: body.type, plate: text(body.plate, 20).toUpperCase().replace(/\s+/g, '') };
      for (const k of ['party', 'product', 'driver', 'do_no']) f[k] = nameText(body[k]);
      f.remarks = text(body.remarks, 240); f.driver_off = !!body.driver_off;
      need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(['lori', 'tank'].includes(f.vehicle), 'Choose the vehicle type');
      need(['receive', 'dispatch'].includes(f.type), 'Choose delivery or collection');
      const w = capture(body, user);
      const t = store.weighIn(f, w, user, (id) => { if (w.source !== 'manual') store.setKv('lock', id); }, body.confirm === true);
      if (w.source !== 'manual') lock = t.id;
      return t;
    } },
    'POST /api/weigh-out': { fn: ({ body, user }) => {
      const w = capture(body, user);
      const t = store.weighOut(numberIn(body.id, 1, 1e12, 'Ticket', true), { do_no: text(body.do_no), remarks: text(body.remarks, 240), driver: text(body.driver), driver_off: !!body.driver_off }, w, user, body.confirm === true,
        (id) => { if (w.source !== 'manual') store.setKv('lock', id); });
      if (w.source !== 'manual') lock = t.id;
      return t;
    } },
    'POST /api/weigh-container': { fn: ({ body, user }) => {
      const f = visitFields(body), w = capture(body, user);
      const t = store.weighContainer(f, w, user, { confirm: body.confirm === true, limit: Math.max(100, config.tolerance * 5) }, (id) => { if (w.source !== 'manual') store.setKv('lock', id); });
      if (w.source !== 'manual') lock = t.id;
      return t;
    } },
    // Kiraan sebelum simpan. Tiada apa direkod; ralat dipulangkan sebagai teks.
    'POST /api/preview': { fn: ({ body, user }) => {
      try { return store.preview(visitFields(body), { value: numberIn(body.weight, 1, 1000000, 'Weight'), source: config.source }, user); } catch (e) {
        if (e instanceof AppError) return { problem: e.message };
        throw e;
      }
    } },
    'POST /api/finish': { fn: ({ body, user }) => store.finish(numberIn(body.id, 1, 1e12, 'Ticket', true), user, body.confirm === true) },
    'POST /api/undo-weighing': { admin: true, fn: ({ body, user }) => {
      const t = store.undoWeighing(numberIn(body.id, 1, 1e12, 'Ticket', true), user);
      if (lock === t.id) setLock(null);
      return t;
    } },
    'GET /api/drivers': { fn: () => store.drivers() },
    // Operator boleh daftar pemandu dan rekod berat mingguan. Tukar nama atau nyahaktifkan: admin sahaja.
    'POST /api/driver': { fn: ({ body, user }) => {
      const f = { id: body.id ? numberIn(body.id, 1, 1e12, 'Pemandu', true) : null, confirm: body.confirm === true };
      if (f.id && (body.name != null || body.active != null)) need(user.role === 'admin', 'Admins only');
      if (!f.id || body.name != null) { f.name = text(body.name).replace(/\s+/g, ' '); f.party = nameText(body.party); need(f.name.length >= 2, 'Enter the driver name'); }
      if (body.active != null) f.active = !!body.active;
      if (body.weight != null && body.weight !== '') f.weight = Math.round(numberIn(body.weight, 30, 250, 'Driver weight (kg)') * 10) / 10;
      return store.saveDriver(f, user);
    } },
    'GET /api/boxes': { fn: ({ q }) => store.boxes(q.get('view') === 'out' ? 'out' : 'yard', text(q.get('q'))) },
    'POST /api/box': { fn: ({ body, user }) => {
      const id = numberIn(body.id, 1, 1e12, 'Kontena', true);
      if (body.empty != null || body.removed != null) need(user.role === 'admin', 'Admins only');
      if (body.empty != null) return store.updateBox(id, { empty: numberIn(body.empty, 100, 50000, 'Empty weight') }, user);
      if (body.removed != null) { const removed = text(body.removed, 200); need(removed.length >= 5, 'Enter a reason'); return store.updateBox(id, { removed }, user); }
      need(['empty', 'full'].includes(body.state), 'Choose empty or loaded');
      return store.updateBox(id, { state: body.state, product: nameText(body.product), party: nameText(body.party) }, user);
    } },
    'POST /api/void': { admin: true, fn: ({ body, user }) => {
      const reason = text(body.reason, 200);
      need(reason.length >= 5, 'Enter why it is voided');
      const t = store.voidTicket(numberIn(body.id, 1, 1e12, 'Ticket', true), reason, user);
      if (lock === t.id) setLock(null); // salah rekod: benarkan timbang semula tanpa turun
      return t;
    } },
    'GET /api/tickets': { fn: ({ q }) => store.search({ ...filter(q), withSim: config.source === 'sim', limit: 100, offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }) },
    'GET /api/summary': { fn: ({ q }) => store.summary(numberIn(q.get('days'), 1, 90, 'Period', true), config.source === 'sim') },
    'GET /api/ticket': { fn: ({ q }) => ({ ...store.visit(numberIn(q.get('id'), 1, 1e12, 'Ticket', true)), edits: store.edits(Number(q.get('id'))), company: config.company, address: config.address }) },
    'POST /api/ticket-edit': { fn: ({ body, user }) => {
      const f = { plate: plateText(body.plate), party: nameText(body.party), product: nameText(body.product), type: body.type, do_no: text(body.do_no), remarks: text(body.remarks, 240), reason: text(body.reason, 200) };
      need(/^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(body.type == null || ['receive', 'dispatch'].includes(f.type), 'Choose delivery or collection');
      need(body.boxes == null || (Array.isArray(body.boxes) && body.boxes.length <= 20), 'The container list is not valid');
      f.boxes = (body.boxes || []).map((b) => ({ id: Number(b?.id), product: nameText(b?.product) }));
      return store.editTicket(numberIn(body.id, 1, 1e12, 'Ticket', true), f, user);
    } },
    // light=1: tanpa sejarah berat, untuk borang timbang
    'GET /api/lists': { fn: ({ q }) => ({ limit: config.tareLimit, lorries: store.lorries().map((l) => (q.get('light') ? { ...l, history: [] } : l)), party: store.names('party'), product: store.names('product'), apart: store.apart() }) },
    'POST /api/lorry': { admin: true, fn: ({ body, user }) => {
      const id = body.id ? numberIn(body.id, 1, 1e12, 'Lorry', true) : null;
      if (id && body.remove) return store.saveLorry({ id, remove: true }, user);
      if (id && body.active != null) return store.saveLorry({ id, active: !!body.active }, user);
      const f = { id, plate: plateText(body.plate), vehicle: body.vehicle, party: nameText(body.party), tare: body.tare == null || body.tare === '' ? null : numberIn(body.tare, 100, 60000, 'Empty weight') };
      need(id || /^[A-Z0-9-]{2,}$/.test(f.plate), 'Enter a valid plate number');
      need(['lori', 'container', 'tank'].includes(f.vehicle), 'Choose the vehicle type');
      return store.saveLorry(f, user);
    } },
    'POST /api/name': { admin: true, fn: ({ body, user }) => {
      need(['party', 'product'].includes(body.kind), 'The list is not valid');
      const f = { id: body.id ? numberIn(body.id, 1, 1e12, 'Name', true) : null, confirm: body.confirm === true };
      if (f.id && body.remove) f.remove = true; else if (f.id && body.active != null) f.active = !!body.active;
      else { f.name = nameText(body.name); need(f.name.length >= 2, 'Enter a name'); }
      return store.saveName(body.kind, f, user);
    } },
    'POST /api/keep-both': { admin: true, fn: ({ body }) => {
      need(['party', 'product'].includes(body.kind), 'The list is not valid');
      return store.keepBoth(body.kind, nameText(body.a), nameText(body.b));
    } },
    'GET /api/audit': { admin: true, fn: ({ q }) => store.history({ q: text(q.get('q')), from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1), group: ['weigh', 'fix', 'lists', 'admin'].includes(q.get('group')) ? q.get('group') : '', offset: numberIn(q.get('offset') || 0, 0, 1e9, 'Offset', true) }) },
    'GET /api/config': { admin: true, fn: () => ({ config, protocols: Object.entries(PROTOCOLS).map(([key, p]) => ({ key, label: p.label })) }) },
    'POST /api/config': { admin: true, fn: ({ body, user }) => {
      if (detecting) throw new AppError(409, 'busy', 'Detection is already running. Please wait.');
      const next = validateConfig({ ...config, ...body });
      store.tx(() => { store.setKv('config', next); store.audit(user.username, 'config', null, { changes: store.changes(config, next) }); });
      config = next;
      apply();
      return { ok: true };
    } },
    'GET /api/ports': { admin: true, fn: async () => {
      const list = await require('serialport').SerialPort.list().catch((e) => { console.error('Port list:', e.message); return []; });
      return list.map((p) => ({ path: p.path, name: p.friendlyName || p.manufacturer || '' }));
    } },
    'POST /api/autodetect': { admin: true, fn: async ({ body }) => {
      const port = text(body.path, 200);
      need(port, 'Choose a serial port');
      if (detecting) throw new AppError(409, 'busy', 'Detection is already running. Please wait.');
      detecting = true;
      reader.stop(); // port serial hanya boleh dibuka oleh satu pembaca
      reader.info.connected = false;
      try { return await autodetect(serialListener(port)); } catch (e) {
        throw new AppError(409, 'port', `Can't open port ${port}. Make sure the cable is plugged in and no other program is using it. (${e.message})`);
      } finally { detecting = false; if (!closed) reader.start(config); }
    } },
    'GET /api/diagnose': { admin: true, fn: () => ({
      hex: reader.raw.subarray(-96).toString('hex').replace(/../g, '$& ').trim(),
      text: reader.raw.subarray(-240).toString('latin1').replace(/[^\x20-\x7e]/g, (c) => ({ '\r': '␍', '\n': '␊', '\x02': '␂', '\x03': '␃' }[c] || '·')),
      detected: detect(reader.raw),
    }) },
    'POST /api/simulate': { fn: ({ body }) => {
      need(config.source === 'sim', 'The simulator is off');
      reader.simulate(numberIn(body.weight, 0, config.capacity, 'Weight'));
      return { ok: true };
    } },
    'GET /api/users': { admin: true, fn: () => store.all('SELECT id,username,name,role,active FROM users ORDER BY name') },
    'POST /api/users': { admin: true, fn: ({ body, user }) => {
      const f = userFields(body);
      need(['admin', 'operator'].includes(f.role), 'The role is not valid');
      store.addUser(f); store.audit(user.username, 'user_add', null, { username: f.username, role: f.role });
      return { ok: true };
    } },
    'POST /api/users/update': { admin: true, fn: ({ body, user }) => {
      const id = numberIn(body.id, 1, 1e12, 'User', true);
      if (body.password != null) {
        need(String(body.password).length >= 8, 'Password needs at least 8 characters');
        store.run('UPDATE users SET pass=? WHERE id=?', store.hash(String(body.password).slice(0, 200)), id);
      }
      if (body.active != null) {
        need(id !== user.id, "You can't deactivate your own account");
        store.run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, id);
      }
      store.run('DELETE FROM sessions WHERE user_id=? AND user_id<>?', id, user.id);
      store.audit(user.username, 'user_update', null, { id, active: body.active, password: body.password != null });
      return { ok: true };
    } },
  };
  const filter = (q) => ({ q: text(q.get('q')), from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1), status: ['open', 'closed', 'void'].includes(q.get('status')) ? q.get('status') : '' });

  function boxesCsv(q, res) {
    sendCsv(q, res, 'containers.csv', [['Number', 'number'], ['Unit', 'kind'], ['Size', 'size'], ['Status', 'status'], ['Condition', 'state'], ['Purpose', 'type'], ['Company', 'party'], ['Product', 'product'], ['Empty weight (kg)', 'empty_w'], ['Manual empty weight (kg)', 'empty_manual'], ['Loaded weight (kg)', 'full_w'], ['Goods weight (kg)', 'net'],
      ['Ticket in', 'in_no'], ['Lorry in', 'in_plate'], ['Time in', 'in_at'], ['Ticket out', 'out_no'], ['Lorry out', 'out_plate'], ['Time out', 'out_at'], ['Removal reason', 'removed'], ['Simulated', 'sim']], store.boxes('all', text(q.get('q')), -1));
  }
  function csv(q, res) {
    const cols = [['Ticket no.', 'ticket_no'], ['Status', 'status'], ['Vehicle', 'vehicle'], ['Purpose', 'type'], ['Plate', 'plate'], ['Customer/Supplier', 'party'], ['Product', 'product'], ['Driver', 'driver'], ['DO no.', 'do_no'],
      ['Time in', 'in_at'], ['Weight in (kg)', 'in_weight'], ['Source in', 'in_source'], ['Operator in', 'in_by'], ['Time out', 'out_at'], ['Weight out (kg)', 'out_weight'], ['Source out', 'out_source'], ['Operator out', 'out_by'],
      ['Gross (kg)', 'gross'], ['Tare (kg)', 'tare'], ['Net (kg)', 'net'], ['Notes', 'remarks'], ['Driver weight in (kg)', 'in_dw'], ['Driver out', 'out_driver'], ['Driver weight out (kg)', 'out_dw'], ['Void reason', 'void_reason']];
    const { rows } = store.search({ ...filter(q), limit: -1 });
    // Jenis urusan lori kontena direkod pada setiap kontena
    sendCsv(q, res, 'weighbridge.csv', cols, rows.map((r) => (r.vehicle === 'container' ? { ...r, type: '' } : r)));
  }
  function sendCsv(q, res, name, cols, rows) {
    const { L } = I18N.make(q.get('lang')), code = (k, v) => (CODES[k]?.[v] ? L(CODES[k][v]) : v);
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

  async function readBody(req) {
    need(/^application\/json/.test(req.headers['content-type'] || ''), 'JSON is required');
    const parts = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 65536) throw new AppError(413, 'big', 'Too much data'); parts.push(c); }
    let b; try { b = JSON.parse(Buffer.concat(parts).toString()); } catch { /* bawah */ }
    need(b && typeof b === 'object', 'The JSON is not valid');
    return b;
  }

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
      const token = /(?:^|;\s*)wb=([0-9a-f]{64})/.exec(req.headers.cookie || '')?.[1];
      const user = store.session(token);
      const key = `${req.method} ${url.pathname}`;
      const route = routes[key];
      if (!user && !route?.open) throw new AppError(401, 'auth', 'Please log in');
      if (key === 'GET /api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const c = { res, token };
        clients.add(c);
        res.on('close', () => clients.delete(c));
        return res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
      }
      if (key === 'GET /api/export') return csv(url.searchParams, res);
      if (key === 'GET /api/export-boxes') return boxesCsv(url.searchParams, res);
      if (!route) throw new AppError(404, 'not_found', 'Not found');
      if (route.admin && user.role !== 'admin') throw new AppError(403, 'admin', 'Admins only');
      const body = req.method === 'POST' ? await readBody(req) : null;
      const out = await route.fn({ req, res, body, user, token, q: url.searchParams });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      if (res.headersSent) return res.end();
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: e.code || 'error', error: e instanceof AppError ? e.message : 'Server error. The record was not saved.' }));
    }
  });

  apply();
  return { server, store, reader, engine, snapshot, name: () => config.system, close() {
    closed = true;
    clearInterval(broadcast); clearInterval(backupTimer); reader.stop();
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
