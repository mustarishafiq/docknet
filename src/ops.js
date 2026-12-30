'use strict';
// Weighbridge, had muatan, pesanan, giliran dan gambar. Kaedah ini digabungkan ke dalam Store.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { near } = require('./plate');
const { can } = require('./roles');
const SIGNAL = ['source', 'serialPath', 'baudRate', 'dataBits', 'parity', 'stopBits', 'tcpHost', 'tcpPort', 'protocol', 'pattern', 'pollCommand', 'pollMs', 'stableMs', 'tolerance', 'minWeight', 'capacity', 'staleMs'];
const key = () => crypto.randomBytes(16).toString('hex');
const kg = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
const pick = (c) => Object.fromEntries(SIGNAL.map((k) => [k, c[k]]));

module.exports = (AppError, DEFAULTS) => ({
  initOps() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS scales (id INTEGER PRIMARY KEY, name TEXT NOT NULL, site TEXT NOT NULL DEFAULT '', prefix TEXT NOT NULL DEFAULT 'WB', active INTEGER NOT NULL DEFAULT 1, config TEXT NOT NULL,
        cameras TEXT NOT NULL DEFAULT '[]', io TEXT NOT NULL DEFAULT '{}', display_key TEXT NOT NULL, plate_key TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE COLLATE NOCASE, type TEXT NOT NULL CHECK (type IN ('receive','dispatch')), party TEXT NOT NULL DEFAULT '', product TEXT NOT NULL DEFAULT '',
        qty REAL NOT NULL, price REAL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, day TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '', plate TEXT NOT NULL, vehicle TEXT NOT NULL DEFAULT 'lori', type TEXT NOT NULL DEFAULT 'receive',
        party TEXT NOT NULL DEFAULT '', product TEXT NOT NULL DEFAULT '', driver TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', order_id INTEGER, no INTEGER, ticket_id INTEGER,
        status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','waiting','called','in','cancelled')), arrived_at INTEGER, called_at INTEGER);
      CREATE INDEX IF NOT EXISTS bookings_day ON bookings(day);
      CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status);
      CREATE TABLE IF NOT EXISTS photos (id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id), stage TEXT NOT NULL, camera TEXT NOT NULL, at INTEGER NOT NULL, file TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS photos_ticket ON photos(ticket_id);`);
    this.column('photos', 'copied', 'INTEGER'); // NULL: belum disalin ke tempat lain, 0: failnya tiada pada PC ini
    for (const [c, t] of [['in_scale', 'INTEGER NOT NULL DEFAULT 1'], ['out_scale', 'INTEGER'], ['order_id', 'INTEGER'], ['do_weight', 'REAL'], ['over_by', 'REAL']]) this.column('tickets', c, t);
    this.column('weighings', 'scale', 'INTEGER NOT NULL DEFAULT 1'); this.column('lorries', 'max_gross', 'REAL');
    for (const c of ['address', 'phone', 'email']) this.column('parties', c, "TEXT NOT NULL DEFAULT ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS tickets_order ON tickets(order_id)');
    // Tetapan signal versi lama menjadi weighbridge pertama.
    if (!this.get('SELECT 1 FROM scales')) this.run('INSERT INTO scales (id,name,config,display_key,plate_key) VALUES (1,?,?,?,?)', 'Weighbridge 1', JSON.stringify(pick(this.config())), key(), key());
  },

  // --- weighbridge ---
  scales(all) {
    return this.all(`SELECT * FROM scales ${all ? '' : 'WHERE active=1'} ORDER BY id`).map((s) => ({ ...s, config: { ...pick(DEFAULTS), ...JSON.parse(s.config) }, cameras: JSON.parse(s.cameras), io: JSON.parse(s.io) }));
  },
  scale(id) {
    const s = this.scales(true).find((x) => x.id === id);
    if (!s) throw new AppError(404, 'not_found', 'Weighbridge not found');
    return s;
  },
  saveScale(id, f, user) {
    return this.tx(() => {
      const old = id ? this.scale(id) : null;
      if (f.name && this.scales(true).some((s) => s.id !== id && same(s.name, f.name) && same(s.site, f.site ?? old?.site))) throw new AppError(409, 'exists', `${f.name} is already in the list`);
      if (f.active === false) {
        if (this.scales().length < 2) throw new AppError(409, 'last', 'Keep at least one weighbridge');
        if (this.get("SELECT 1 FROM tickets WHERE status='open' AND in_scale=?", id)) throw new AppError(409, 'in_use', 'Lorries weighed in here are still on site. Weigh them out first.');
      }
      if (!old) id = Number(this.run('INSERT INTO scales (name,site,prefix,config,display_key,plate_key,kiosk_key) VALUES (?,?,?,?,?,?,?)', f.name, f.site, f.prefix, JSON.stringify(pick({ ...DEFAULTS, source: 'sim' })), key(), key(), key()).lastInsertRowid);
      else for (const [k, v] of Object.entries(f)) this.run(`UPDATE scales SET ${{ name: 'name', site: 'site', prefix: 'prefix', calib: 'calib', active: 'active', config: 'config', cameras: 'cameras', io: 'io', display_key: 'display_key', plate_key: 'plate_key', kiosk: 'kiosk', kiosk_key: 'kiosk_key' }[k]}=? WHERE id=?`, typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? +v : v, id);
      const flat = (s) => ({ ...s.config, name: s.name, site: s.site, prefix: s.prefix, calib: s.calib, active: !!s.active });
      const now = this.scale(id), changes = old ? this.changes(flat(old), flat(now)) : {};
      if (f.cameras) changes.cameras = [old.cameras.length, now.cameras.length];
      this.audit(user.username, 'scale', null, { name: now.name, add: !old, changes, io: !!f.io, key: !!(f.display_key || f.plate_key || f.kiosk_key) });
      return now;
    });
  },
  // '' = semua, '2' = satu weighbridge, 'site:Klang' = satu cawangan
  scaleIds(at) {
    if (!at) return null;
    const ids = this.scales(true).filter((s) => (at.startsWith('site:') ? s.site === at.slice(5) : String(s.id) === at)).map((s) => s.id);
    return ids.length ? ids : null;
  },
  inScales(ids, col = 'in_scale') { return ids ? `AND ${col} IN (${ids.map(Number).join(',')})` : ''; },

  // --- had muatan: had lori sendiri diutamakan, jika tiada ikut jenis kenderaan ---
  limitOf(plate, vehicle) { return this.get('SELECT max_gross m FROM lorries WHERE plate=?', plate)?.m || this.rules.limits?.[vehicle] || null; },
  overload(id, weight, user, leaving) {
    const t = this.ticket(id), max = this.limitOf(t.plate, t.vehicle), by = max ? Math.round((weight - max) * 1000) / 1000 : 0;
    if (by <= 0) return null;
    const text = `${t.plate} weighs ${kg(weight)} kg, ${kg(by)} kg over its limit of ${kg(max)} kg.`;
    if (leaving && this.rules.overAdmin && !can(user, 'fix')) throw new AppError(409, 'heavy_stop', `${text} Only an admin or supervisor can let it leave.`);
    this.run('UPDATE tickets SET over_by=MAX(COALESCE(over_by,0),?) WHERE id=?', by, id);
    return ['heavy', text];
  },

  // --- pesanan (PO/DO): kuantiti dipesan, dihantar dan baki ---
  orderDone(o) {
    const t = this.get(`SELECT COALESCE(SUM(CASE WHEN status='closed' THEN net END),0) kg, COALESCE(SUM(status='closed'),0) n, COALESCE(SUM(status='open'),0) inside FROM tickets WHERE order_id=? AND status<>'void' AND (vehicle<>'container' OR status='open')`, o.id);
    // Lori kontena: barang direkod pada setiap kontena
    const b = this.get(`SELECT COALESCE(SUM(net),0) kg, COUNT(*) n FROM boxes WHERE status<>'void' AND type=? AND net IS NOT NULL AND (?='' OR product='' OR product=? COLLATE NOCASE) AND ${o.type === 'receive' ? 'in_ticket' : "status='out' AND out_ticket"} IN (SELECT id FROM tickets WHERE order_id=? AND status<>'void')`, o.type, o.product, o.product, o.id);
    const done = Math.round((t.kg + b.kg) * 1000) / 1000;
    return { ...o, done, left: Math.round((o.qty - done) * 1000) / 1000, loads: t.n + b.n, inside: t.inside };
  },
  orders(status, q = '') {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.all(`SELECT * FROM orders WHERE (?='' OR status=?) AND (no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\' OR product LIKE ? ESCAPE '\\') ORDER BY status='open' DESC, id DESC LIMIT 500`, status || '', status || '', like, like, like).map((o) => this.orderDone(o));
  },
  order(id) { const o = this.get('SELECT * FROM orders WHERE id=?', id); if (!o) throw new AppError(404, 'not_found', 'Order not found'); return this.orderDone(o); },
  saveOrder({ id, status, remove, ...f }, user) {
    return this.tx(() => {
      const old = id ? this.order(id) : null, used = old && this.get('SELECT 1 FROM tickets WHERE order_id=?', id);
      if (remove) {
        if (used) throw new AppError(409, 'in_use', `${old.no} is used in tickets, so it can only be closed`);
        this.run('UPDATE bookings SET order_id=NULL WHERE order_id=?', id); this.run('DELETE FROM orders WHERE id=?', id);
        this.audit(user.username, 'order', null, { name: old.no, remove: true }); return { ok: true };
      }
      if (status) { this.run('UPDATE orders SET status=? WHERE id=?', status, id); this.audit(user.username, 'order', null, { name: old.no, status }); return this.order(id); }
      const dup = this.get('SELECT id FROM orders WHERE no=?', f.no);
      if (dup && dup.id !== id) throw new AppError(409, 'exists', `${f.no} is already in the list`);
      if (used && f.type !== old.type) throw new AppError(409, 'in_use', "Tickets already use this order, so delivery or collection can't change");
      const v = { ...f, party: this.known('party', f.party), product: this.known('product', f.product) };
      if (old) this.run('UPDATE orders SET no=?,type=?,party=?,product=?,qty=?,price=?,notes=? WHERE id=?', v.no, v.type, v.party, v.product, v.qty, v.price, v.notes, id);
      else id = Number(this.run('INSERT INTO orders (no,type,party,product,qty,price,notes,at) VALUES (?,?,?,?,?,?,?,?)', v.no, v.type, v.party, v.product, v.qty, v.price, v.notes, Date.now()).lastInsertRowid);
      this.audit(user.username, 'order', null, { name: v.no, add: !old, changes: old ? this.changes(Object.fromEntries(Object.keys(v).map((k) => [k, old[k]])), v) : {} });
      return this.order(id);
    });
  },
  // Lengkapkan butiran daripada pesanan; beza daripada yang ditaip menjadi amaran.
  withOrder(f) {
    if (!f.order_id) return f;
    const o = this.order(f.order_id);
    if (o.status !== 'open') throw new AppError(409, 'order_closed', `Order ${o.no} is closed`);
    if (f.vehicle !== 'container' && f.type !== o.type) throw new AppError(409, 'order_type', `Order ${o.no} is for a ${o.type === 'receive' ? 'delivery' : 'collection'}`);
    return { ...f, party: f.party || o.party, product: f.vehicle === 'container' ? f.product : f.product || o.product };
  },
  orderWarning(id) {
    const t = this.ticket(id); if (!t.order_id) return null;
    const o = this.order(t.order_id);
    if (t.status !== 'closed') {
      const odd = [o.party && !same(o.party, t.party) && o.party, t.vehicle !== 'container' && o.product && !same(o.product, t.product) && o.product].filter(Boolean);
      return odd.length ? ['order', `Order ${o.no} is for ${odd.join(', ')}.`] : o.left <= 0 ? ['order', `Order ${o.no} is already complete.`] : null;
    }
    return o.left < 0 ? ['order', `This load takes order ${o.no} to ${kg(o.done)} kg, ${kg(-o.left)} kg more than the ${kg(o.qty)} kg ordered.`] : null;
  },

  // --- giliran dan tempahan masa ---
  bookings({ day, site = '', id }) {
    return this.all(`SELECT b.*, CASE WHEN t.status='closed' THEN 'done' ELSE b.status END status, o.no order_no, t.ticket_no FROM bookings b LEFT JOIN orders o ON o.id=b.order_id LEFT JOIN tickets t ON t.id=b.ticket_id
      WHERE ${id ? 'b.id=?' : `b.site=? AND ${day ? 'b.day=?' : "b.status IN ('waiting','called')"}`} ORDER BY ${day ? "b.time='', b.time, b.id" : 'b.arrived_at, b.id'}`, ...(id ? [id] : day ? [site, day] : [site]));
  },
  saveBooking({ id, confirm, arrived, ...f }, user) {
    return this.tx(() => {
      const old = id ? this.bookings({ id })[0] : null;
      if (id && (!old || old.status !== 'booked')) throw new AppError(409, 'not_open', 'This booking has already been used or cancelled');
      const dup = this.get("SELECT 1 FROM bookings WHERE plate=? AND id<>? AND (status IN ('waiting','called') OR (status='booked' AND day=? AND time=?))", f.plate, id || 0, f.day, f.time);
      if (dup) throw new AppError(409, 'exists', `${f.plate} is already in the queue or booked for this time`);
      const on = this.get("SELECT ticket_no FROM tickets WHERE plate=? AND status='open'", f.plate);
      if (arrived && on) throw new AppError(409, 'on_site', `${f.plate} is still on site (${on.ticket_no}). Check the plate number.`);
      if (f.time && !arrived) {
        const slot = (t) => Math.floor((+t.slice(0, 2) * 60 + +t.slice(3)) / this.rules.slotMinutes), n = this.all("SELECT time FROM bookings WHERE day=? AND site=? AND id<>? AND time<>'' AND status<>'cancelled'", f.day, f.site, id || 0).filter((b) => slot(b.time) === slot(f.time)).length;
        if (n >= this.rules.slotMax) this.warn([['full', `The ${f.time} slot already has ${n} of ${this.rules.slotMax} lorries.`]], confirm);
      }
      if (f.order_id) { const o = this.order(f.order_id); f = { ...f, party: f.party || o.party, product: f.product || o.product, type: o.type }; }
      const v = { ...f, party: this.known('party', f.party), product: this.known('product', f.product), driver: this.driverName(f.driver) }, ks = Object.keys(v);
      if (old) this.run(`UPDATE bookings SET ${ks.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(v), id);
      else id = Number(this.run(`INSERT INTO bookings (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`, ...Object.values(v)).lastInsertRowid);
      this.audit(user.username, 'booking', null, { name: v.plate, act: arrived ? 'arrived' : old ? 'edit' : 'add', time: `${v.day} ${v.time}`.trim() });
      if (arrived) this.arrive(id);
      return this.bookings({ id })[0];
    });
  },
  arrive(id) {
    const b = this.get('SELECT * FROM bookings WHERE id=?', id), n = this.get('INSERT INTO counters VALUES (?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n', `Q${new Date().toLocaleDateString('sv-SE')}${b.site}`).n;
    this.run("UPDATE bookings SET status='waiting',arrived_at=?,no=? WHERE id=?", Date.now(), n, id);
  },
  moveBooking(id, act, user) {
    return this.tx(() => {
      const b = this.bookings({ id })[0];
      if (!b) throw new AppError(404, 'not_found', 'Booking not found');
      const from = { arrived: ['booked'], call: ['waiting', 'called'], back: ['called', 'cancelled'], cancel: ['booked', 'waiting', 'called'] }[act];
      if (!from.includes(b.status)) throw new AppError(409, 'not_open', 'This booking has already been used or cancelled');
      if (act === 'arrived') {
        const on = this.get("SELECT ticket_no FROM tickets WHERE plate=? AND status='open'", b.plate);
        if (on) throw new AppError(409, 'on_site', `${b.plate} is still on site (${on.ticket_no}). Check the plate number.`);
        this.arrive(id);
      } else if (act === 'call') this.run("UPDATE bookings SET status='called',called_at=? WHERE id=?", Date.now(), id);
      else if (act === 'back') this.run('UPDATE bookings SET status=? WHERE id=?', b.arrived_at ? 'waiting' : 'booked', id);
      else this.run("UPDATE bookings SET status='cancelled' WHERE id=?", id);
      this.audit(user.username, 'booking', null, { name: b.plate, act });
      return this.bookings({ id })[0];
    });
  },
  waitingFor(plate) {
    return this.get("SELECT * FROM bookings WHERE plate=? AND (status IN ('waiting','called') OR (status='booked' AND day=?)) ORDER BY status='called' DESC, status='waiting' DESC, time LIMIT 1", plate, new Date().toLocaleDateString('sv-SE'));
  },
  useBooking(plate, ticketId) {
    const b = this.waitingFor(plate); if (!b) return;
    this.run("UPDATE bookings SET status='in',ticket_id=?,arrived_at=COALESCE(arrived_at,?) WHERE id=?", ticketId, Date.now(), b.id);
  },

  // Barang yang selesai dalam satu tempoh, asas laporan. Sama seperti kiraan Ringkasan.
  goods({ from, to, ids }) {
    const at = this.inScales(ids, 't.in_scale'), sim = this.rules.withSim;
    return [...this.all(`SELECT t.ticket_no,t.plate,t.type,t.party,t.product,t.out_at at,t.net,t.cut,'' unit,t.gross,t.tare,t.id,t.in_at,COALESCE(NULLIF(t.out_driver,''),t.driver) driver FROM tickets t WHERE t.status='closed' AND t.vehicle<>'container' AND t.out_at>=? AND t.out_at<? ${sim ? '' : "AND t.in_source<>'sim' AND COALESCE(t.out_source,'')<>'sim'"} ${at}`, from, to),
      ...this.all(`SELECT o.ticket_no,o.plate,b.type,b.party,b.product,b.out_at at,b.net,b.cut,b.number unit,b.full_w gross,b.empty_w tare,o.id,o.in_at,COALESCE(NULLIF(o.out_driver,''),o.driver) driver FROM boxes b JOIN tickets o ON o.id=b.out_ticket JOIN tickets t ON t.id=b.in_ticket WHERE b.status='out' AND b.net IS NOT NULL AND b.out_at>=? AND b.out_at<? ${sim ? '' : 'AND b.sim=0'} ${at}`, from, to)].sort((a, b) => a.at - b.at);
  },

  // --- plat daripada kamera: padankan dengan lori yang dikenali ---
  nearPlate(text) {
    const all = [...this.all("SELECT plate FROM tickets WHERE status='open'"), ...this.all("SELECT plate FROM bookings WHERE status IN ('waiting','called')"), ...this.all('SELECT plate FROM lorries WHERE active=1')].map((x) => x.plate);
    const bare = (p) => p.replace(/[^A-Z0-9]/g, ''), exact = all.find((p) => bare(p) === text);
    if (exact) return { exact, near: null };
    const close = [...new Set(all.filter((p) => near(bare(p), text)))];
    return { exact: null, near: close.length === 1 ? close[0] : null };
  },

  // --- gambar ---
  addPhoto(ticketId, stage, camera, image, ext) {
    const d = new Date(), month = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`, file = `${month}/${ticketId}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    fs.mkdirSync(path.join(this.dir, 'photos', month), { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'photos', file), image);
    this.run('INSERT INTO photos (ticket_id,stage,camera,at,file) VALUES (?,?,?,?,?)', ticketId, String(stage), camera, Date.now(), file);
  },
  photos(ticketId) { return this.all('SELECT id,stage,camera,at FROM photos WHERE ticket_id=? ORDER BY id', ticketId); },
  photo(id) {
    const p = this.get('SELECT * FROM photos WHERE id=?', id), file = p && path.join(this.dir, 'photos', p.file);
    if (!p || !fs.existsSync(file)) throw new AppError(404, 'not_found', 'Picture not found');
    return { file, png: file.endsWith('.png') };
  },
  prunePhotos(days) {
    if (!days) return;
    for (const p of this.all('SELECT id,file FROM photos WHERE at<? LIMIT 500', Date.now() - days * 864e5)) { fs.rmSync(path.join(this.dir, 'photos', p.file), { force: true }); this.run('DELETE FROM photos WHERE id=?', p.id); }
  },
});
module.exports.SIGNAL = SIGNAL;
