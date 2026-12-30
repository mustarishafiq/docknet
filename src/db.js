'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const { solve } = require('./solver');

const DEFAULTS = {
  company: 'Your Company', system: 'DockNet', address: '',
  source: 'sim', serialPath: 'COM1', baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1,
  tcpHost: '192.168.1.100', tcpPort: 4001,
  protocol: 'ascii', pattern: '([+-]?\\s*\\d+)', pollCommand: '', pollMs: 500,
  stableMs: 3000, tolerance: 10, minWeight: 500, capacity: 80000, staleMs: 2000, tareLimit: 300, tareDays: 30, expDays: 30, // 0 = timbang sekali dimatikan
  limitLori: 0, limitTank: 0, limitContainer: 0, overAdmin: false, doLimit: 1, // 0 = tiada had
  modQueue: true, modOrders: true, modInvoices: true, slotMinutes: 30, slotMax: 4, slotFrom: '08:00', slotTo: '17:00',
  regNo: '', phone: '', email: '', bank: '', currency: 'RM', taxName: '', taxRate: 0, dueDays: 30,
  photoDays: 365, plateUrl: '', plateToken: '',
  smtpHost: '', smtpPort: 587, smtpUser: '', smtpPass: '', mailFrom: '', mailSlips: false, mailInvoices: false, mailStatements: false, reportTo: '', reportTime: '18:00', reportLang: 'en',
  waPhoneId: '', waToken: '', waLang: 'en', waSlips: false, waInvoices: false, waStatements: false,
  publicUrl: '', accApp: 'sql', accSales: '', accPurchase: '', accTax: '', accNoTax: '',
  hookUrl: '', hookSecret: '', cloud: 'off', cloudFolder: '', cloudUrl: '', cloudBucket: '', cloudRegion: '', cloudPath: '', cloudUser: '', cloudPass: '', backupPass: '', cloudPhotos: false,
  hubRole: 'off', hubUrl: '', hubKey: '', hubLists: false,
  mi: 'off', miId: '', miSecret: '', miAuto: false, miBig: false, miTaxType: '01', miClass: '022', coTin: '', coBrn: '', coSst: '', coMsic: '', coActivity: '', coCity: '', coPost: '', coState: '',
};
// Kata laluan dan token: disimpan di server sahaja. Tidak dihantar ke browser dan tidak ditulis dalam sejarah.
const SECRETS = ['plateToken', 'smtpPass', 'hookSecret', 'cloudPass', 'backupPass', 'hubKey', 'miSecret', 'waToken'];
const RULES = { withSim: true, tareLimit: DEFAULTS.tareLimit, tareDays: DEFAULTS.tareDays, expDays: DEFAULTS.expDays, limits: {}, overAdmin: false, slotMinutes: 30, slotMax: 4, hook: '', mailSlips: false };

const NO_SIM = "AND in_source<>'sim' AND COALESCE(out_source,'')<>'sim'";
const pad = (n, w = 2) => String(n).padStart(w, '0');
const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const DRIVER_WEEK = 7 * 864e5;
const r3 = (n) => Math.round(n * 1000) / 1000;
// Berat pemandu ditolak hanya jika diketahui bagi semua timbangan dalam lawatan itu. Jika sebahagian sahaja
// diketahui, menolaknya akan mewujudkan beza palsu, jadi berat asal digunakan.
const lessDriver = (ws) => { const all = ws.every((w) => w.dw != null); return ws.map((w) => (all ? r3(w.weight - w.dw) : w.weight)); };
function driverNote(ws) {
  const known = ws.every((w) => w.dw != null), off = ws.filter((w) => w.dw === 0).length;
  const names = new Set(ws.filter((w) => w.dw !== 0 && w.driver).map((w) => w.driver.toLowerCase()));
  return { driver_known: known, driver_varies: new Set(ws.map((w) => w.dw)).size > 1 && known, driver_gap: !known && ((off > 0 && off < ws.length) || names.size > 1) };
}

class AppError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.rules = { ...RULES }; // ditetapkan oleh server mengikut tetapan
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'weighbridge.db'));
    // FULL: rekod yang sudah disahkan tidak hilang jika bekalan elektrik terputus.
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS counters (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        role TEXT NOT NULL, pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tickets (
        id INTEGER PRIMARY KEY, ticket_no TEXT UNIQUE NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','closed','void')),
        type TEXT NOT NULL CHECK (type IN ('receive','dispatch')), plate TEXT NOT NULL,
        party TEXT NOT NULL DEFAULT '', product TEXT NOT NULL DEFAULT '', driver TEXT NOT NULL DEFAULT '',
        do_no TEXT NOT NULL DEFAULT '', remarks TEXT NOT NULL DEFAULT '',
        in_weight REAL NOT NULL, in_at INTEGER NOT NULL, in_by TEXT NOT NULL, in_source TEXT NOT NULL, in_raw TEXT,
        out_weight REAL, out_at INTEGER, out_by TEXT, out_source TEXT, out_raw TEXT,
        gross REAL, tare REAL, net REAL, void_reason TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_per_plate ON tickets(plate) WHERE status='open';
      CREATE INDEX IF NOT EXISTS tickets_in_at ON tickets(in_at);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL, ticket_id INTEGER, detail TEXT);
      -- Satu baris boxes = satu kali kontena atau badan (treler) berada di premis, masuk hingga keluar.
      CREATE TABLE IF NOT EXISTS boxes (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'container' CHECK (kind IN ('container','trailer')), number TEXT NOT NULL, size TEXT NOT NULL DEFAULT '', party TEXT NOT NULL DEFAULT '', product TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'truck' CHECK (status IN ('truck','yard','out','void')), state TEXT NOT NULL CHECK (state IN ('empty','full')),
        marked_at INTEGER, type TEXT, in_ticket INTEGER, in_at INTEGER, out_ticket INTEGER, out_at INTEGER,
        empty_w REAL, empty_manual REAL, full_w REAL, net REAL, joint REAL, joint_state TEXT, sim INTEGER NOT NULL DEFAULT 0, removed TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_box ON boxes(number) WHERE status IN ('truck','yard');
      CREATE TABLE IF NOT EXISTS weighings (id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id), weight REAL NOT NULL,
        at INTEGER NOT NULL, by TEXT NOT NULL, source TEXT NOT NULL, raw TEXT, void INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS weighings_ticket ON weighings(ticket_id);
      CREATE TABLE IF NOT EXISTS weighing_units (weighing_id INTEGER NOT NULL REFERENCES weighings(id), box_id INTEGER NOT NULL REFERENCES boxes(id), state TEXT NOT NULL, PRIMARY KEY (weighing_id, box_id));
      CREATE INDEX IF NOT EXISTS units_box ON weighing_units(box_id);
      CREATE TABLE IF NOT EXISTS drivers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, party TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
      -- Setiap timbangan mingguan disimpan; berat semasa ialah baris terakhir.
      CREATE TABLE IF NOT EXISTS driver_weights (id INTEGER PRIMARY KEY, driver_id INTEGER NOT NULL REFERENCES drivers(id), weight REAL NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS driver_weights_driver ON driver_weights(driver_id, id);`);
    // Naik taraf database lama. Berat pemandu: NULL = tidak diketahui, 0 = pemandu turun semasa ditimbang.
    this.column('tickets', 'vehicle', "TEXT NOT NULL DEFAULT 'lori'");
    this.column('tickets', 'in_dw', 'REAL'); this.column('tickets', 'out_driver', 'TEXT'); this.column('tickets', 'out_dw', 'REAL');
    this.column('weighings', 'driver', "TEXT NOT NULL DEFAULT ''"); this.column('weighings', 'dw', 'REAL');
    this.freeRoles();
    this.initLists();
  }
  // Database lama mengehadkan peranan kepada dua sahaja. Jadual dibina semula tanpa had itu; peranan disemak oleh server.
  freeRoles() {
    if (!/CHECK/.test(this.get("SELECT sql FROM sqlite_master WHERE name='users'").sql)) return;
    this.db.exec('PRAGMA foreign_keys=OFF');
    try { this.tx(() => this.db.exec('CREATE TABLE users_new (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1); INSERT INTO users_new SELECT id,username,name,role,pass,active FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users')); } finally { this.db.exec('PRAGMA foreign_keys=ON'); }
  }
  column(table, name, type) {
    if (!this.all(`PRAGMA table_info(${table})`).some((c) => c.name === name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }

  all(sql, ...a) { return this.db.prepare(sql).all(...a); }
  get(sql, ...a) { return this.db.prepare(sql).get(...a); }
  run(sql, ...a) { return this.db.prepare(sql).run(...a); }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  ownId() { let id = this.kv('ownId'); if (!id) this.setKv('ownId', id = crypto.randomBytes(3).toString('hex')); return id; }
  kv(k) { const r = this.get('SELECT v FROM kv WHERE k=?', k); return r ? JSON.parse(r.v) : null; }
  setKv(k, v) { this.run('INSERT INTO kv VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
  config() { const c = { ...DEFAULTS, ...this.kv('config') }; if (c.company === 'Syarikat Anda') c.company = DEFAULTS.company; if (c.system === 'Neraca') c.system = DEFAULTS.system; return c; } // nama asal versi lama
  audit(user, action, ticketId, detail) {
    this.run('INSERT INTO audit (at,user,action,ticket_id,detail) VALUES (?,?,?,?,?)', Date.now(), user, action, ticketId ?? null, detail ? JSON.stringify(detail) : null);
  }

  // --- pengguna ---
  hash(pw, salt = crypto.randomBytes(16).toString('hex')) { return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`; }
  addUser({ username, name, role, password }) {
    if (this.get('SELECT 1 FROM users WHERE username=?', username)) throw new AppError(409, 'exists', 'This username already exists');
    this.run('INSERT INTO users (username,name,role,pass) VALUES (?,?,?,?)', username, name, role, this.hash(password));
  }
  login(username, password) {
    const u = this.get('SELECT * FROM users WHERE username=? AND active=1', username);
    const stored = u?.pass ?? this.hash('x', '00');
    const ok = crypto.timingSafeEqual(Buffer.from(this.hash(password, stored.split(':')[0])), Buffer.from(stored));
    if (!u || !ok) return null;
    const token = crypto.randomBytes(32).toString('hex');
    this.run('DELETE FROM sessions WHERE expires<?', Date.now());
    this.run('INSERT INTO sessions VALUES (?,?,?)', sha(token), u.id, Date.now() + 12 * 3600e3);
    return token;
  }
  session(token) {
    return token && this.get(`SELECT u.id,u.username,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token=? AND s.expires>? AND u.active=1`, sha(token), Date.now());
  }
  logout(token) { this.run('DELETE FROM sessions WHERE token=?', sha(token)); }

  // --- pemandu: berat diukur setiap minggu ---
  drivers() {
    const hist = this.all('SELECT driver_id d,weight,at,by FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY driver_id ORDER BY id DESC) k FROM driver_weights) WHERE k<=12 ORDER BY id DESC');
    return this.all('SELECT * FROM drivers ORDER BY name COLLATE NOCASE').map((d) => {
      const history = hist.filter((h) => h.d === d.id).map(({ weight, at, by }) => ({ weight, at, by }));
      return { ...d, weight: history[0]?.weight ?? null, at: history[0]?.at ?? null, due: !!d.active && !(history[0]?.at > Date.now() - DRIVER_WEEK), history };
    });
  }
  driver(id) {
    const d = this.drivers().find((x) => x.id === id);
    if (!d) throw new AppError(404, 'not_found', 'Driver not found');
    return d;
  }
  saveDriver({ id, name, party, active, weight, licence, confirm }, user) {
    return this.tx(() => {
      const old = id ? this.driver(id) : null;
      if (party) party = this.known('party', party);
      if (name != null) {
        const same = this.get('SELECT id FROM drivers WHERE name=?', name);
        if (same && same.id !== id) throw new AppError(409, 'exists', `${name} is already registered. Add a full name or nickname to tell them apart.`);
        if (old) this.run('UPDATE drivers SET name=?,party=? WHERE id=?', name, party, id);
        else id = Number(this.run('INSERT INTO drivers (name,party) VALUES (?,?)', name, party).lastInsertRowid);
      }
      if (licence !== undefined) this.run('UPDATE drivers SET licence=? WHERE id=?', licence, id);
      if (active != null) this.run('UPDATE drivers SET active=? WHERE id=?', active ? 1 : 0, id);
      if (weight != null) {
        if (old?.weight != null && Math.abs(old.weight - weight) > 8 && !confirm) throw new AppError(409, 'jump', `Weight for ${old.name} changed from ${old.weight} kg to ${weight} kg.`);
        this.run('INSERT INTO driver_weights (driver_id,weight,at,by) VALUES (?,?,?,?)', id, weight, Date.now(), user.name);
      }
      this.audit(user.username, 'driver', null, { id, name, party, active, weight, ...(licence !== undefined && licence !== (old?.licence ?? null) ? { changes: { licence: [old?.licence ?? null, licence] } } : {}) });
      return this.driver(id);
    });
  }
  driverName(name) { return this.get('SELECT name FROM drivers WHERE name=?', name)?.name ?? name; } // ejaan ikut daftar
  // Berat pemandu bagi satu timbangan. Pemandu yang sama guna berat yang sama sepanjang satu lawatan.
  driverWeight(name, off, earlier = []) {
    if (off) return 0;
    if (!name) return null;
    const key = name.toLowerCase(), same = earlier.find((e) => e.dw > 0 && e.driver.toLowerCase() === key);
    return same ? same.dw : this.get('SELECT w.weight FROM driver_weights w JOIN drivers d ON d.id=w.driver_id WHERE d.name=? ORDER BY w.id DESC', name)?.weight ?? null;
  }

  // --- tiket ---
  ticket(id) {
    const t = this.get('SELECT * FROM tickets WHERE id=?', id);
    if (!t) throw new AppError(404, 'not_found', 'Ticket not found');
    return t;
  }
  openTicket(f, w, user) {
      const dup = this.get("SELECT ticket_no FROM tickets WHERE plate=? AND status='open'", f.plate);
      if (dup) throw new AppError(409, 'already_in', `${f.plate} is still on site (${dup.ticket_no}). Do the weigh out first.`);
      f = this.withOrder(f);
      f = { ...f, party: this.known('party', f.party), product: this.known('product', f.product) };
      this.knownLorry(f.plate, f.vehicle, f.party);
      const now = Date.now(), day = localDay(now);
      const { n } = this.get('INSERT INTO counters VALUES (?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n', day);
      const r = this.run(`INSERT INTO tickets (ticket_no,status,vehicle,type,plate,party,product,driver,do_no,remarks,in_weight,in_at,in_by,in_source,in_raw,in_dw,in_scale,order_id,do_weight)
        VALUES (?,'open',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, `${this.get('SELECT prefix FROM scales WHERE id=?', w.scale ?? 1).prefix}${day}-${pad(n, 4)}`, f.vehicle, f.type, f.plate, f.party, f.product, this.driverName(f.driver), f.do_no, f.remarks,
      w.value, now, user.name, w.source, w.raw ?? null, this.driverWeight(f.driver, f.driver_off), w.scale ?? 1, f.order_id ?? null, f.do_weight ?? null);
      this.useBooking(f.plate, Number(r.lastInsertRowid));
      return Number(r.lastInsertRowid);
  }
  weighIn(f, w, user, after = () => {}, confirm = false) {
    return this.tx(() => {
      const id = this.openTicket(f, w, user);
      // Lori yang datang mengambil barang masuk kosong, jadi berat masuk ialah berat kosongnya
      this.warn([this.overload(id, w.value, user), this.orderWarning(id), f.type === 'dispatch' && this.tareWarning(f.plate, f.vehicle, r3(w.value - (this.ticket(id).in_dw ?? 0)))], confirm);
      this.audit(user.username, 'weigh_in', id, { ...w, confirmed: !!confirm });
      after(id);
      return this.ticket(id);
    });
  }
  weighOut(id, f, w, user, confirm, after = () => {}) {
    return this.tx(() => {
      const t = this.ticket(id);
      if (t.status !== 'open') throw new AppError(409, 'not_open', 'This ticket is already closed or voided');
      if (t.vehicle === 'container') throw new AppError(409, 'container', 'This ticket is for a container lorry');
      const driver = this.driverName(f.driver || t.driver), dw = this.driverWeight(driver, f.driver_off, [{ driver: t.driver, dw: t.in_dw }]);
      const [inW, outW] = lessDriver([{ weight: t.in_weight, dw: t.in_dw }, { weight: w.value, dw }]);
      const diff = t.type === 'receive' ? inW - outW : outW - inW;
      const gross = Math.max(inW, outW), tare = Math.min(inW, outW);
      const odd = t.type === 'receive' && diff > 0 && this.tareWarning(t.plate, t.vehicle, tare); // sebelum tiket ini sendiri masuk dalam purata
      this.run(`UPDATE tickets SET status='closed',out_weight=?,out_at=?,out_by=?,out_source=?,out_raw=?,gross=?,tare=?,net=?,do_no=?,remarks=?,out_driver=?,out_dw=?,out_scale=?,do_weight=? WHERE id=?`,
        w.value, Date.now(), user.name, w.source, w.raw ?? null, gross, tare, Math.round((gross - tare) * 1000) / 1000, f.do_no || t.do_no, f.remarks || t.remarks, driver, dw, w.scale ?? 1, f.do_weight ?? t.do_weight, id);
      if (diff > 0) this.setCut('tickets', id, r3(gross - tare), f.cut || this.productCut(t.product));
      this.warn([this.overload(id, w.value, user, true), diff <= 0 && ['direction', t.type === 'receive'
        ? 'A delivery lorry should be lighter on the way out, but the weight out is the same or higher.'
        : 'A collection lorry should be heavier on the way out, but the weight out is the same or lower.'],
      odd, diff > 0 && this.orderWarning(id)], confirm);
      this.audit(user.username, 'weigh_out', id, { ...w, confirmed: !!confirm });
      after(id); this.closed(id);
      return this.ticket(id);
    });
  }
  voidTicket(id, reason, user) {
    return this.tx(() => {
      const t = this.ticket(id);
      if (t.status === 'void') throw new AppError(409, 'void', 'The ticket is already voided');
      const boxes = this.ticketBoxes(id);
      this.assertUnused(id, 0, boxes); this.assertUnbilled(id, boxes);
      this.run("UPDATE tickets SET status='void',void_reason=? WHERE id=?", reason, id);
      this.refreshAround(boxes.map((b) => b.id), true);
      this.run("UPDATE bookings SET status='waiting',ticket_id=NULL WHERE ticket_id=?", id);
      this.prune(); this.event('ticket.voided', () => this.publicTicket(id));
      this.audit(user.username, 'void', id, { reason });
      return this.ticket(id);
    });
  }
  // Tiket simulasi tidak dikira dalam jumlah apabila indicator sebenar digunakan.
  summary(days, withSim, ids) {
    const at = this.inScales(ids), boxAt = ids ? `AND in_ticket IN (SELECT id FROM tickets WHERE 1 ${at})` : '';
    const d = new Date(); const start = (back) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
    const from = start(days - 1);
    const closed = this.all(`SELECT * FROM tickets WHERE status='closed' AND out_at>=? ${withSim ? '' : NO_SIM} ${at}`, from);
    const rows = [...closed.filter((t) => t.vehicle !== 'container'),
      ...this.all(`SELECT * FROM boxes WHERE status='out' AND out_ticket IS NOT NULL AND net IS NOT NULL AND out_at>=? ${withSim ? '' : 'AND sim=0'} ${boxAt}`, from)];
    const byDay = Array.from({ length: days }, (_, i) => ({ day: start(days - 1 - i), receive: 0, dispatch: 0, count: 0 }));
    const index = new Map(byDay.map((x) => [localDay(x.day), x]));
    const group = (key) => {
      const m = new Map();
      for (const t of rows) { const k = t[key] || 'Not specified', low = k.toLowerCase(); const g = m.get(low) || { name: k, net: 0, count: 0 }; g.net += t.net; g.count++; m.set(low, g); }
      return [...m.values()].sort((a, b) => b.net - a.net).slice(0, 6);
    };
    let minutes = 0;
    for (const t of rows) { const x = index.get(localDay(t.out_at)); if (x) x[t.type] += t.net; }
    for (const t of closed) { const x = index.get(localDay(t.out_at)); if (x) x.count++; minutes += (t.out_at - t.in_at) / 60000; }
    const inside = this.get(`SELECT COUNT(*) n FROM tickets WHERE status='open' ${withSim ? '' : NO_SIM} ${at}`).n;
    return { days: byDay, products: group('product'), parties: group('party'), count: closed.length, inside, yard: this.get(`SELECT COUNT(*) n FROM boxes WHERE status='yard' ${withSim ? '' : 'AND sim=0'} ${boxAt}`).n, minutes: closed.length ? Math.round(minutes / closed.length) : null };
  }
  // --- lori kontena: beberapa timbangan dalam satu lawatan ---
  weighings(...tickets) {
    const inT = `(${tickets.map(Number).join(',')})`;
    const ws = this.all(`SELECT id,ticket_id truck,weight,at,by,source,driver,dw FROM weighings WHERE ticket_id IN ${inT} AND void=0 ORDER BY id`);
    const units = this.all(`SELECT u.weighing_id w, u.box_id box, u.state FROM weighing_units u JOIN weighings w ON w.id=u.weighing_id WHERE w.ticket_id IN ${inT} AND w.void=0`);
    return ws.map((x) => ({ ...x, units: units.filter((u) => u.w === x.id).map(({ box, state }) => ({ box, state })) }));
  }
  // Timbangan tanpa berat pemandu, untuk solver.
  equations(...tickets) {
    const ws = this.weighings(...tickets), out = new Map();
    for (const t of new Set(ws.map((w) => w.truck))) { const own = ws.filter((w) => w.truck === t), v = lessDriver(own); own.forEach((w, i) => out.set(w.id, v[i])); }
    return ws.map((w) => ({ ...w, weight: out.get(w.id) }));
  }
  boxTickets(id) {
    return this.all("SELECT DISTINCT w.ticket_id t FROM weighing_units u JOIN weighings w ON w.id=u.weighing_id JOIN tickets t ON t.id=w.ticket_id WHERE u.box_id=? AND w.void=0 AND t.status<>'void' ORDER BY t DESC LIMIT 20", id).map((r) => r.t);
  }
  // Lawatan yang berkongsi badan atau kontena dengan lawatan ini (dua langkah sudah cukup).
  related(tickets) {
    const all = new Set(tickets);
    for (const t of tickets) for (const b of this.ticketBoxes(t)) for (const x of this.boxTickets(b.id)) all.add(x);
    return [...all];
  }
  refreshAround(boxIds, force = false) {
    const ids = new Set(boxIds);
    for (const id of boxIds) for (const t of this.boxTickets(id)) for (const b of this.ticketBoxes(t)) ids.add(b.id);
    for (const id of [...ids].sort((x, y) => x - y)) this.refreshBox(id, force || boxIds.includes(id));
  }
  ticketBoxes(ticketId) {
    return this.all('SELECT * FROM boxes WHERE id IN (SELECT u.box_id FROM weighing_units u JOIN weighings w ON w.id=u.weighing_id WHERE w.ticket_id=? AND w.void=0) ORDER BY kind DESC, id', ticketId);
  }
  visit(id) {
    const t = this.ticket(id);
    if (t.vehicle !== 'container') return { ...t, ...driverNote([{ driver: t.driver, dw: t.in_dw }, ...(t.out_at ? [{ driver: t.out_driver ?? t.driver, dw: t.out_dw }] : [])]) };
    const weighings = this.weighings(id), boxes = this.ticketBoxes(id), s = solve(this.equations(...this.related([id])));
    const body = weighings.at(-1).units.filter((u) => boxes.find((b) => b.id === u.box).kind === 'trailer');
    return { ...t, ...driverNote(weighings), weighings, boxes, truck: s.truck(id), rig: body.length ? s.sum(body, id) : null };
  }
  // Tidak boleh membatalkan timbangan jika kontenanya sudah ditimbang semula oleh lawatan lain.
  assertUnused(ticketId, sinceId, boxes) {
    for (const b of boxes) {
      if (b.status !== 'yard' && b.status !== 'truck' && this.get("SELECT 1 FROM boxes WHERE number=? AND id>? AND status<>'void'", b.number, b.id)) {
        throw new AppError(409, 'used', `${b.number} has come back in on another visit. Void that ticket first.`);
      }
      const later = this.get(`SELECT t.ticket_no FROM weighing_units u JOIN weighings w ON w.id=u.weighing_id JOIN tickets t ON t.id=w.ticket_id
        WHERE u.box_id=? AND w.void=0 AND t.status<>'void' AND t.id<>? AND w.id>(SELECT MIN(id) FROM weighings WHERE ticket_id=? AND id>=?)`, b.id, ticketId, ticketId, sinceId);
      if (later) throw new AppError(409, 'used', `${b.number} is used in ticket ${later.ticket_no}. Void that ticket first.`);
    }
  }
  // Semua keadaan kontena diterbitkan daripada timbangan yang sah, jadi pembatalan sentiasa konsisten.
  // Kecuali: berat barang kontena yang sudah keluar tidak berubah lagi (slip sudah dicetak), melainkan ada pembatalan.
  refreshBox(id, force = false) {
    const b = this.get('SELECT * FROM boxes WHERE id=?', id);
    const ws = this.all(`SELECT w.id,w.ticket_id,w.at,w.source,u.state,t.status ts,t.out_at FROM weighing_units u JOIN weighings w ON w.id=u.weighing_id
      JOIN tickets t ON t.id=w.ticket_id WHERE u.box_id=? AND w.void=0 AND t.status<>'void' ORDER BY w.id`, id);
    if (!force && b.status === 'out' && b.net != null) return;
    if (!ws.length) return void this.run("UPDATE boxes SET status='void',net=NULL WHERE id=?", id);
    const first = ws[0], last = ws.at(-1);
    const edge = (fn, t) => this.get(`SELECT ${fn}(id) id FROM weighings WHERE ticket_id=? AND void=0`, t).id;
    const onBoard = edge('MAX', last.ticket_id) === last.id;
    const status = b.removed ? 'out' : onBoard ? (last.ts === 'closed' ? 'out' : 'truck') : 'yard';
    const state = b.marked_at > last.at ? b.state : last.state;
    const arrived = edge('MIN', first.ticket_id) === first.id; // jika tidak, kontena sudah ada di yard sebelum sistem digunakan
    const type = (arrived ? first.state === 'empty' : state === 'full') ? 'dispatch' : 'receive';
    const net0 = this.equations(...this.related([...new Set(ws.map((w) => w.ticket_id))])), s = solve(net0);
    let empty = s.box(id, 'empty');
    const full = s.box(id, 'full'), goods = s.goods(id);
    // Kontena yang ditinggalkan bersama badan: berat berasingan tiada, tetapi jumlahnya diketahui.
    const mates = net0.find((w) => w.id === last.id).units;
    const joint = (last.state === 'empty' ? empty : full) == null && mates.length === 2 && mates.some((u) => this.get('SELECT kind FROM boxes WHERE id=?', u.box).kind === 'trailer') ? s.sum(mates) : null;
    empty = b.empty_manual ?? empty;
    const net = b.empty_manual == null && goods != null ? goods : empty != null && full != null ? Math.round((full - empty) * 1000) / 1000 : goods;
    const cut = net == null ? null : this.cutOf(net, b);
    const outTicket = status === 'out' && !b.removed ? last.ticket_id : null;
    this.run('UPDATE boxes SET status=?,state=?,type=?,in_ticket=?,in_at=?,out_ticket=?,out_at=?,empty_w=?,full_w=?,net=?,joint=?,joint_state=?,sim=?,cut=? WHERE id=?',
      status, state, type, first.ticket_id, first.at, outTicket, status === 'out' ? (outTicket ? last.out_at : b.out_at) : null, empty, full, net == null ? null : r3(net - (cut || 0)), joint, joint == null ? null : last.state, ws.some((w) => w.source === 'sim') ? 1 : 0, cut, id);
    if (outTicket) this.run('UPDATE tickets SET net=(SELECT SUM(net) FROM boxes WHERE out_ticket=?) WHERE id=?', outTicket, outTicket);
  }
  weighContainer(f, w, user, { confirm, limit, dry }, after = () => {}) {
    return this.tx(() => {
      let id = f.id;
      const first = !id;
      if (first) id = this.openTicket({ ...f, vehicle: 'container', type: 'dispatch' }, w, user);
      const t = this.ticket(id);
      if (t.status !== 'open' || t.vehicle !== 'container') throw new AppError(409, 'not_open', 'This ticket is already closed or voided');
      const before = this.ticketBoxes(id), knew = first ? null : solve(this.equations(...this.related([id]))).truck(id);
      if (!first) this.run('UPDATE tickets SET do_no=?,remarks=?,out_scale=? WHERE id=?', f.do_no || t.do_no, f.remarks || t.remarks, w.scale ?? 1, id);
      const driver = this.driverName(f.driver || t.driver), dw = this.driverWeight(driver, f.driver_off, this.weighings(id));
      const wid = Number(this.run('INSERT INTO weighings (ticket_id,weight,at,by,source,raw,driver,dw,scale) VALUES (?,?,?,?,?,?,?,?,?)', id, w.value, Date.now(), user.name, w.source, w.raw ?? null, driver, dw, w.scale ?? 1).lastInsertRowid);
      for (const u of f.units) {
        let b = this.get("SELECT * FROM boxes WHERE number=? AND status IN ('truck','yard')", u.number);
        if (b && first) throw new AppError(409, 'in_yard', b.status === 'yard' ? `${u.number} is recorded as still in the yard. Check the number.` : `${u.number} is recorded on another lorry. Check the number.`);
        if (b?.status === 'truck' && this.boxTickets(b.id)[0] !== id) throw new AppError(409, 'on_other', `${u.number} is recorded on another lorry`);
        if (b && b.kind !== u.kind) throw new AppError(409, 'kind', `${u.number} is already recorded as a ${b.kind === 'trailer' ? 'chassis' : 'container'}`);
        if (!b) b = { id: Number(this.run('INSERT INTO boxes (kind,number,state) VALUES (?,?,?)', u.kind, u.number, u.state).lastInsertRowid), size: '', party: '', product: '' };
        const product = this.known('product', u.product) || b.product; this.boxCut(b, product);
        this.run('UPDATE boxes SET size=?,product=?,party=? WHERE id=?', u.size || b.size, product, b.party || t.party, b.id);
        this.run('INSERT INTO weighing_units VALUES (?,?,?)', wid, b.id, u.state);
      }
      this.refreshAround([...new Set([...before, ...this.ticketBoxes(id)].map((x) => x.id))]);
      const wrong = (m) => { throw new AppError(409, 'impossible', `${m} Check the chassis and containers on the lorry, then save again.`); };
      const s = solve(this.equations(...this.related([id])));
      if (s.truck(id) != null && s.truck(id) <= 0) wrong('This gives an impossible prime mover weight.');
      for (const b of this.ticketBoxes(id)) {
        for (const st of ['empty', 'full']) { const v = s.box(b.id, st); if (v != null && v <= 0) wrong(`The weight of ${b.number} becomes ${v} kg.`); }
        if (b.net != null && b.net <= 0) wrong(`${b.number} is no heavier loaded than empty.`);
      }
      const { residual } = solve(this.equations(id));
      this.warn([this.overload(id, w.value, user, !first), first && this.orderWarning(id), residual > limit && ['check', `This weight differs by ${Math.round(residual)} kg from an earlier weighing with the same load.`],
        knew == null && this.tareWarning(t.plate, 'container', s.truck(id))], confirm);
      this.audit(user.username, 'weigh_container', id, { ...w, units: f.units, confirmed: !!confirm });
      after(id);
      const out = this.visit(id);
      if (dry) throw Object.assign(new Error('dry'), { dry: out }); // pratonton: tx membatalkan semua perubahan
      return out;
    });
  }
  preview(f, w, user) {
    try { this.weighContainer(f, w, user, { confirm: true, limit: 0, dry: true }); } catch (e) { if (e.dry) return e.dry; throw e; }
  }
  missing(id) {
    const last = this.weighings(id).at(-1), out = [];
    for (const b of this.ticketBoxes(id)) {
      if (b.net != null) continue;
      const on = last.units.some((u) => u.box === b.id), known = b.state === 'empty' ? b.empty_w : b.full_w;
      if (on && b.state === 'full') out.push(`The goods weight in ${b.number} isn't known yet${b.empty_w == null ? ' because its empty weight is missing' : ''}.`);
      else if (!on && b.kind === 'container' && known == null && b.joint == null) out.push(`The weight of ${b.number} isn't known yet.`);
    }
    return out;
  }
  finish(id, user, confirm) {
    return this.tx(() => {
      const t = this.ticket(id);
      if (t.status !== 'open' || t.vehicle !== 'container') throw new AppError(409, 'not_open', 'This ticket is already closed or voided');
      const miss = this.missing(id);
      if (miss.length && !confirm) throw new AppError(409, 'incomplete', miss.join(' '));
      const last = this.get('SELECT * FROM weighings WHERE ticket_id=? AND void=0 ORDER BY id DESC', id);
      this.run("UPDATE tickets SET status='closed',out_weight=?,out_at=?,out_by=?,out_source=?,out_raw=?,tare=? WHERE id=?",
        last.weight, Date.now(), user.name, last.source, last.raw, this.visit(id).truck, id);
      this.refreshAround(this.ticketBoxes(id).map((b) => b.id));
      this.warn([this.orderWarning(id)], confirm);
      this.audit(user.username, 'finish', id, { missing: miss }); this.closed(id);
      return this.visit(id);
    });
  }
  undoWeighing(id, user) {
    return this.tx(() => {
      const t = this.ticket(id), ws = this.weighings(id);
      if (t.status !== 'open' || t.vehicle !== 'container') throw new AppError(409, 'not_open', 'This ticket is already closed or voided');
      if (ws.length < 2) throw new AppError(409, 'first', 'This is the first weighing. Void the ticket if it is wrong.');
      const boxes = this.ticketBoxes(id);
      this.assertUnused(id, ws.at(-1).id, boxes);
      this.run('UPDATE weighings SET void=1 WHERE id=?', ws.at(-1).id);
      this.refreshAround(boxes.map((b) => b.id), true);
      this.audit(user.username, 'undo_weighing', id, ws.at(-1));
      return this.visit(id);
    });
  }
  updateBox(id, f, user) {
    return this.tx(() => {
      const b = this.get("SELECT * FROM boxes WHERE id=? AND status<>'void'", id);
      if (!b) throw new AppError(404, 'not_found', 'Container or chassis not found');
      if (f.empty != null) {
        this.assertUnbilled(0, [b]);
        if (b.full_w != null && f.empty >= b.full_w) throw new AppError(409, 'impossible', 'The empty weight must be less than the loaded weight');
        this.run('UPDATE boxes SET empty_manual=? WHERE id=?', f.empty, id);
      } else {
        if (b.status !== 'yard') throw new AppError(409, 'not_yard', 'This unit is not in the yard');
        if (f.removed) this.run("UPDATE boxes SET removed=?,out_at=? WHERE id=?", f.removed, Date.now(), id);
        else { const product = this.known('product', f.product); this.boxCut(b, product); this.run('UPDATE boxes SET state=?,marked_at=?,product=?,party=? WHERE id=?', f.state, Date.now(), product, this.known('party', f.party), id); }
      }
      this.refreshAround([id]);
      this.audit(user.username, 'box', b.in_ticket, { box: b.number, ...f });
      return this.get('SELECT * FROM boxes WHERE id=?', id);
    });
  }
  boxes(view, q = '', limit = 200, ids = null) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.all(`SELECT b.*, i.ticket_no in_no, i.plate in_plate, o.ticket_no out_no, o.plate out_plate FROM boxes b LEFT JOIN tickets i ON i.id=b.in_ticket LEFT JOIN tickets o ON o.id=b.out_ticket
      WHERE b.status IN (${{ yard: "'yard'", out: "'out'", all: "'truck','yard','out'" }[view]}) AND (b.number LIKE ? ESCAPE '\\' OR b.party LIKE ? ESCAPE '\\' OR b.product LIKE ? ESCAPE '\\') ${this.inScales(ids, 'i.in_scale')}
      ORDER BY COALESCE(b.out_at, b.in_at) DESC, b.id DESC LIMIT ?`, like, like, like, limit);
  }
  search({ q = '', from, to, status = '', limit = 200, offset = 0, withSim = true, ids = null }) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const where = `WHERE in_at>=? AND in_at<? ${this.inScales(ids)} AND (?='' OR status=?) AND (plate LIKE ? ESCAPE '\\' OR ticket_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\' OR product LIKE ? ESCAPE '\\' OR do_no LIKE ? ESCAPE '\\'
      OR order_id IN (SELECT id FROM orders WHERE no LIKE ? ESCAPE '\\') OR id IN (SELECT w.ticket_id FROM weighings w JOIN weighing_units u ON u.weighing_id=w.id JOIN boxes b ON b.id=u.box_id WHERE w.void=0 AND b.number LIKE ? ESCAPE '\\'))`;
    const a = [from, to, status, status, like, like, like, like, like, like, like];
    const goods = (type) => this.get(`SELECT COALESCE(SUM(net),0) n FROM boxes WHERE status='out' AND type=? ${withSim ? '' : 'AND sim=0'} AND out_ticket IN (SELECT id FROM tickets ${where})`, type, ...a).n;
    const totals = this.get(`SELECT COUNT(*) total, COALESCE(SUM(status='open'),0) inside,
        COALESCE(SUM(CASE WHEN status='closed' AND type='receive' AND vehicle<>'container' ${withSim ? '' : NO_SIM} THEN net END),0) received,
        COALESCE(SUM(CASE WHEN status='closed' AND type='dispatch' AND vehicle<>'container' ${withSim ? '' : NO_SIM} THEN net END),0) dispatched FROM tickets ${where}`, ...a);
    totals.received += goods('receive'); totals.dispatched += goods('dispatch');
    return {
      rows: this.all(`SELECT * FROM tickets ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, ...a, limit, offset),
      ...totals,
    };
  }
  suggestions() {
    const names = (kind) => this.names(kind).filter((x) => x.active).map((x) => x.name);
    return { plate: this.lorries().filter((l) => l.active).slice(0, 300).map((l) => l.plate), party: names('party'), product: names('product') };
  }

  // Satu salinan penuh sehari, simpan 30 terakhir.
  backup(fresh) {
    const dir = path.join(this.dir, 'backup');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `weighbridge-${localDay(Date.now())}.db`);
    if (fs.existsSync(file) && !fresh) return file;
    fs.rmSync(file + '.tmp', { force: true });
    this.run('VACUUM INTO ?', file + '.tmp');
    fs.renameSync(file + '.tmp', file);
    for (const f of fs.readdirSync(dir).filter((x) => /^weighbridge-\d{8}\.db$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(dir, f));
    return file;
  }
  backups() {
    const dir = path.join(this.dir, 'backup'), list = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^weighbridge-\d{8}\.db$/.test(x)).sort() : [], last = list.at(-1);
    return { count: list.length, at: last ? fs.statSync(path.join(dir, last)).mtimeMs : null, folder: path.resolve(dir) };
  }
}
Object.assign(Store.prototype, require('./lists')(AppError), require('./ops')(AppError, DEFAULTS), require('./office')(AppError), require('./notes')(AppError), require('./extras')(AppError), require('./sites')(AppError), require('./accounts')(AppError));
module.exports = { Store, AppError, DEFAULTS, SECRETS, RULES };
