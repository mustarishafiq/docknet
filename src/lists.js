'use strict';
// Senarai lori, syarikat dan produk, pembetulan tiket dan sejarah tindakan. Kaedah ini digabungkan ke dalam Store.
const { can } = require('./roles');
const NAMES = {
  party: { table: 'parties', uses: [['tickets', 'party'], ['boxes', 'party'], ['drivers', 'party'], ['lorries', 'party'], ['orders', 'party'], ['bookings', 'party'], ['prices', 'party']] },
  product: { table: 'products', uses: [['tickets', 'product'], ['boxes', 'product'], ['orders', 'product'], ['bookings', 'product'], ['prices', 'product']] },
};
const LIVE = { tickets: "status<>'void'", boxes: "status<>'void'", drivers: '1', lorries: '1', orders: '1', bookings: '1', prices: '1' };
const GROUPS = {
  weigh: ['weigh_in', 'weigh_out', 'weigh_once', 'weigh_container', 'finish'],
  fix: ['ticket_edit', 'deduct', 'void', 'undo_weighing'],
  lists: ['lorry', 'party', 'product', 'driver', 'box', 'order', 'booking'],
  office: ['price', 'invoice', 'payment', 'send', 'portal', 'export'],
  admin: ['config', 'scale', 'barrier', 'api_key', 'site', 'photos', 'user_add', 'user_update', 'login'],
};
const median = (list) => { const v = [...list].sort((a, b) => a - b), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const kg = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

module.exports = (AppError) => ({
  initLists() {
    this.db.exec(`
      -- auto=1: masuk sendiri semasa menimbang. Dibuang semula jika tiada lagi tiket yang menggunakannya.
      CREATE TABLE IF NOT EXISTS lorries (id INTEGER PRIMARY KEY, plate TEXT NOT NULL UNIQUE, vehicle TEXT NOT NULL DEFAULT 'lori', party TEXT NOT NULL DEFAULT '', tare REAL, active INTEGER NOT NULL DEFAULT 1, auto INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS parties (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1, auto INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1, auto INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS tickets_plate ON tickets(plate);
      CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
      CREATE INDEX IF NOT EXISTS audit_ticket ON audit(ticket_id);`);
    this.initOps(); this.initOffice(); this.initNotes(); this.initExtras(); this.initSites(); this.initAccounts();
    if (this.kv('lists')) return;
    this.tx(() => { // kali pertama: isi daripada tiket lama. Tiket itu sendiri tidak diubah.
      this.run(`INSERT OR IGNORE INTO lorries (plate,vehicle,party,auto) SELECT plate,vehicle,party,1 FROM tickets WHERE id IN (SELECT MAX(id) FROM tickets WHERE status<>'void' GROUP BY plate)`);
      for (const { table, uses } of Object.values(NAMES)) for (const [t, c] of uses) this.run(`INSERT OR IGNORE INTO ${table} (name,auto) SELECT ${c},1 FROM ${t} WHERE ${c}<>'' AND ${LIVE[t]} ORDER BY rowid DESC`);
      this.setKv('lists', 1);
    });
  },

  // Ejaan ikut senarai. Nama baharu ditambah sendiri supaya operator tidak tersekat.
  known(kind, name) {
    if (!name) return '';
    const { table } = NAMES[kind], r = this.get(`SELECT name FROM ${table} WHERE name=?`, name);
    if (r) return r.name;
    this.run(`INSERT INTO ${table} (name,auto) VALUES (?,1)`, name);
    return name;
  },
  knownLorry(plate, vehicle, party) {
    this.run("INSERT INTO lorries (plate,vehicle,party,auto) VALUES (?,?,?,1) ON CONFLICT(plate) DO UPDATE SET party=CASE WHEN party='' THEN excluded.party ELSE party END", plate, vehicle, party);
  },
  prune() {
    this.run("DELETE FROM lorries WHERE auto=1 AND tare IS NULL AND max_gross IS NULL AND road_tax IS NULL AND inspect IS NULL AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.plate=lorries.plate AND t.status<>'void')");
    for (const { table, uses } of Object.values(NAMES)) this.run(`DELETE FROM ${table} WHERE auto=1 AND ${uses.map(([t, c]) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.${c}=${table}.name COLLATE NOCASE AND ${LIVE[t].replace('status', 'x.status')})`).join(' AND ')}`);
  },

  // Berat kosong terkini bagi setiap lori. Tiket simulasi diabaikan apabila indicator sebenar digunakan.
  tares(plate) {
    return this.all(`SELECT plate,vehicle,tare weight,out_at at,ticket_no no FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY plate,vehicle ORDER BY id DESC) k FROM tickets
      WHERE status='closed' AND tare>0 AND in_source<>'tare' AND COALESCE(out_source,'')<>'tare' ${plate ? 'AND plate=?' : ''} ${this.rules.withSim ? '' : "AND in_source<>'sim' AND COALESCE(out_source,'')<>'sim'"}) WHERE k<=10 ORDER BY at DESC`, ...(plate ? [plate] : []));
  },
  // Nilai yang didaftarkan diutamakan. Jika tiada: median 5 lawatan terakhir, selepas sekurang-kurangnya 2 lawatan.
  usualOf(lorry, vehicle, history) {
    if (lorry?.tare != null && lorry.vehicle === vehicle) return lorry.tare;
    return history.length > 1 ? median(history.slice(0, 5).map((h) => h.weight)) : null;
  },
  tareWarning(plate, vehicle, empty) {
    if (empty == null) return null;
    const usual = this.usualOf(this.get('SELECT * FROM lorries WHERE plate=?', plate), vehicle, this.tares(plate).filter((h) => h.vehicle === vehicle));
    if (usual == null || Math.abs(empty - usual) <= this.rules.tareLimit) return null;
    return ['tare', `The empty weight of ${plate} is ${kg(empty)} kg, but it is usually ${kg(usual)} kg.`];
  },
  // Semua amaran ditunjuk serentak, supaya satu pengesahan tidak menyembunyikan amaran lain.
  warn(list, confirm) {
    const w = list.filter(Boolean);
    if (w.length && !confirm) throw new AppError(409, w[0][0], w.map((x) => x[1]).join(' '));
  },

  lorries() {
    const tares = Map.groupBy(this.tares(), (h) => h.plate), visits = new Map(this.all("SELECT plate, COUNT(*) n, MAX(in_at) last FROM tickets WHERE status<>'void' GROUP BY plate").map((v) => [v.plate, v]));
    return this.all('SELECT * FROM lorries').map((l) => {
      const history = (tares.get(l.plate) || []).filter((h) => h.vehicle === l.vehicle).map(({ weight, at, no }) => ({ weight, at, no }));
      const usual = this.usualOf(l, l.vehicle, history), v = visits.get(l.plate);
      return { ...l, usual, known: this.tareKnown(l, usual, history), history, visits: v?.n || 0, last: v?.last ?? null, off: usual != null && history.length > 0 && Math.abs(history[0].weight - usual) > this.rules.tareLimit };
    }).sort((a, b) => (b.last || 0) - (a.last || 0) || a.plate.localeCompare(b.plate));
  },
  saveLorry({ id, plate, vehicle, party, tare, max_gross = null, road_tax = null, inspect = null, active, remove }, user) {
    return this.tx(() => {
      const old = id ? this.get('SELECT * FROM lorries WHERE id=?', id) : null;
      if (id && !old) throw new AppError(404, 'not_found', 'Lorry not found');
      if (remove) {
        if (this.get("SELECT 1 FROM tickets WHERE plate=? AND status<>'void'", old.plate)) throw new AppError(409, 'in_use', `${old.plate} is used in tickets, so it can only be hidden`);
        this.run('DELETE FROM lorries WHERE id=?', id);
        this.audit(user.username, 'lorry', null, { plate: old.plate, remove: true });
        return { ok: true };
      }
      if (active != null) {
        this.run('UPDATE lorries SET active=?,auto=0 WHERE id=?', active ? 1 : 0, id);
        this.audit(user.username, 'lorry', null, { plate: old.plate, active });
      } else {
        party = this.known('party', party);
        if (!old && this.get('SELECT 1 FROM lorries WHERE plate=?', plate)) throw new AppError(409, 'exists', `${plate} is already in the list`);
        if (old) this.run('UPDATE lorries SET vehicle=?,party=?,tare=?,max_gross=?,road_tax=?,inspect=?,auto=0 WHERE id=?', vehicle, party, tare, max_gross, road_tax, inspect, id);
        else id = Number(this.run('INSERT INTO lorries (plate,vehicle,party,tare,max_gross,road_tax,inspect) VALUES (?,?,?,?,?,?,?)', plate, vehicle, party, tare, max_gross, road_tax, inspect).lastInsertRowid);
        if ((old?.tare ?? null) !== tare) this.run('UPDATE lorries SET tare_at=? WHERE id=?', tare == null ? null : Date.now(), id);
        this.audit(user.username, 'lorry', null, { plate: old?.plate ?? plate, add: !old, changes: this.changes(old || { vehicle: '', party: '', tare: null, max_gross: null }, { vehicle, party, tare, max_gross, road_tax, inspect }) });
      }
      return this.lorries().find((l) => l.id === id);
    });
  },

  names(kind) {
    const { table, uses } = NAMES[kind], n = new Map();
    const count = (name, x) => { const k = name.toLowerCase(), g = n.get(k) || { tickets: 0, last: 0, used: false }; g.tickets += x.n; g.last = Math.max(g.last, x.last || 0); g.used = true; n.set(k, g); };
    for (const [t, c] of uses) for (const x of this.all(`SELECT ${c} name, COUNT(*) n, ${t === 'tickets' || t === 'boxes' ? 'MAX(in_at)' : '0'} last FROM ${t} WHERE ${c}<>'' AND ${LIVE[t]} GROUP BY ${c}`)) {
      // Produk kontena direkod pada kontena; tiket kontena tiada produk. Syarikat dikira daripada tiket sahaja.
      count(x.name, { n: t === 'tickets' || (kind === 'product' && t === 'boxes') ? x.n : 0, last: x.last });
    }
    return this.all(`SELECT * FROM ${table}`).map((r) => ({ ...r, ...(n.get(r.name.toLowerCase()) || { tickets: 0, last: 0, used: false }) }))
      .sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
  },
  saveName(kind, { id, name, active, remove, confirm, contact, cut }, user) {
    const { table, uses } = NAMES[kind], usual = (n) => { if (cut) this.run('UPDATE products SET cut_pct=?,cut_why=?,auto=0 WHERE name=?', cut.pct, cut.pct ? cut.why : '', n); };
    return this.tx(() => {
      const old = id ? this.get(`SELECT * FROM ${table} WHERE id=?`, id) : null;
      if (id && !old) throw new AppError(404, 'not_found', 'Name not found');
      const used = (x) => uses.some(([t, c]) => this.get(`SELECT 1 FROM ${t} WHERE ${c}=? COLLATE NOCASE AND ${LIVE[t]}`, x));
      if (remove) {
        if (used(old.name)) throw new AppError(409, 'in_use', `${old.name} is used in tickets, so it can only be hidden`);
        this.run(`DELETE FROM ${table} WHERE id=?`, id);
        this.audit(user.username, kind, null, { name: old.name, remove: true });
        return { ok: true };
      }
      if (active != null) {
        this.run(`UPDATE ${table} SET active=?,auto=0 WHERE id=?`, active ? 1 : 0, id);
        this.audit(user.username, kind, null, { name: old.name, active });
        return { ok: true };
      }
      const other = this.get(`SELECT * FROM ${table} WHERE name=?`, name);
      if (!old) {
        if (other) throw new AppError(409, 'exists', `${other.name} is already in the list`);
        this.run(`INSERT INTO ${table} (name) VALUES (?)`, name);
        if (contact) this.setContact(name, contact); usual(name);
        this.audit(user.username, kind, null, { name, add: true });
        return { ok: true };
      }
      const into = other && other.id !== id ? other : null;
      if (into && !confirm) throw new AppError(409, 'merge', `${old.name} will be merged into ${into.name}.`);
      const to = into ? into.name : name;
      let n = 0;
      for (const [t, c] of uses) { const r = Number(this.run(`UPDATE ${t} SET ${c}=? WHERE ${c}=? COLLATE NOCASE`, to, old.name).changes); if (t === 'tickets') n = r; }
      if (into && kind === 'party') for (const c of this.partyFields()) if (!into[c] && old[c]) this.run(`UPDATE parties SET ${c}=? WHERE id=?`, old[c], into.id);
      if (into) { this.run(`DELETE FROM ${table} WHERE id=?`, id); this.run(`UPDATE ${table} SET active=1,auto=0 WHERE id=?`, into.id); } else this.run(`UPDATE ${table} SET name=?,auto=0 WHERE id=?`, name, id);
      if (contact) this.setContact(to, contact); usual(to);
      const cuts = cut ? this.changes({ cut_pct: old.cut_pct, cut_why: old.cut_why }, { cut_pct: cut.pct, cut_why: cut.pct ? cut.why : '' }) : {};
      if (old.name === to && Object.keys(cuts).length) this.audit(user.username, kind, null, { name: old.name, changes: cuts });
      else if (old.name !== to || !contact) this.audit(user.username, kind, null, { name: old.name, to, merge: !!into, tickets: n });
      else this.audit(user.username, kind, null, { name: old.name, contact: true });
      return { ok: true };
    });
  },
  setContact(name, c) { const k = this.partyFields().filter((x) => c[x] !== undefined); this.run(`UPDATE parties SET ${k.map((x) => x + '=?').join(',')},auto=0 WHERE name=?`, ...k.map((x) => c[x]), name); },
  // Pasangan yang orang sudah sahkan memang berlainan, supaya tidak dicadangkan lagi.
  apart() { return this.kv('apart') || []; },
  keepBoth(kind, a, b) {
    const key = kind + ':' + [a.toLowerCase(), b.toLowerCase()].sort().join('|'), list = this.apart();
    if (!list.includes(key)) this.setKv('apart', [...list, key].slice(-2000));
    return { ok: true };
  },

  changes(old, next) { const out = {}; for (const k in next) if (next[k] !== undefined && (old[k] ?? null) !== (next[k] ?? null)) out[k] = [old[k] ?? null, next[k] ?? null]; return out; },
  // Butiran sahaja. Berat, masa dan pemandu tidak boleh diubah kerana ia menentukan berat bersih.
  editTicket(id, f, user) {
    return this.tx(() => {
      const t = this.ticket(id), c = t.vehicle === 'container';
      if (t.status === 'void') throw new AppError(409, 'void', 'The ticket is already voided');
      if (t.status === 'closed') {
        if (!can(user, 'fix')) throw new AppError(403, 'admin', 'Only an admin or supervisor can correct a completed ticket');
        if (f.reason.length < 5) throw new AppError(400, 'invalid', 'Enter why the ticket is corrected');
      }
      this.assertUnbilled(id, c ? this.ticketBoxes(id) : []);
      const next = { plate: f.plate, ...(f.order_id !== undefined ? { order_id: f.order_id } : {}), ...(f.do_weight !== undefined ? { do_weight: f.do_weight } : {}), party: this.known('party', f.party), do_no: f.do_no, remarks: f.remarks, ...(c ? {} : { type: f.type, product: this.known('product', f.product) }) };
      const changes = this.changes(t, next);
      if (changes.order_id && next.order_id) { const o = this.order(next.order_id); if (!c && o.type !== f.type) throw new AppError(409, 'order_type', `Order ${o.no} is for a ${o.type === 'receive' ? 'delivery' : 'collection'}`); }
      if (changes.plate && t.status === 'open') {
        const dup = this.get("SELECT ticket_no FROM tickets WHERE plate=? AND status='open'", f.plate);
        if (dup) throw new AppError(409, 'on_site', `${f.plate} is still on site (${dup.ticket_no}). Check the plate number.`);
      }
      for (const [k, [, v]] of Object.entries(changes)) this.run(`UPDATE tickets SET ${k}=? WHERE id=?`, v, id);
      if (c) {
        const boxes = this.ticketBoxes(id);
        if (changes.party) for (const b of boxes) if (b.in_ticket === id && same(b.party, t.party)) this.run('UPDATE boxes SET party=? WHERE id=?', next.party, b.id);
        for (const x of f.boxes) {
          const b = boxes.find((y) => y.id === x.id && y.state === 'full'), product = this.known('product', x.product);
          if (!b || b.product === product) continue;
          this.run('UPDATE boxes SET product=? WHERE id=?', product, b.id);
          changes[b.number] = [b.product, product];
        }
      }
      if (changes.order_id) { const no = (x) => (x ? this.get('SELECT no FROM orders WHERE id=?', x)?.no ?? null : null); changes.order = changes.order_id.map(no); delete changes.order_id; }
      if (!Object.keys(changes).length) throw new AppError(400, 'same', 'Nothing was changed');
      this.knownLorry(next.plate, t.vehicle, next.party);
      this.prune();
      this.audit(user.username, 'ticket_edit', id, { changes, reason: f.reason });
      if (t.status === 'closed') this.event('ticket.corrected', () => this.publicTicket(id));
      return this.ticket(id);
    });
  },
  edits(id) {
    return this.all("SELECT a.at, COALESCE(u.name,a.user) by, a.detail FROM audit a LEFT JOIN users u ON u.username=a.user WHERE a.action='ticket_edit' AND a.ticket_id=? ORDER BY a.id DESC", id).map(({ detail, ...x }) => ({ ...x, ...JSON.parse(detail) }));
  },

  history({ q = '', from, to, group = '', limit = 60, offset = 0 }) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, acts = GROUPS[group];
    const where = `FROM audit a LEFT JOIN users u ON u.username=a.user LEFT JOIN tickets t ON t.id=a.ticket_id WHERE a.at>=? AND a.at<? ${acts ? `AND a.action IN (${acts.map((x) => `'${x}'`)})` : ''}
      AND (?='' OR a.user LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR t.ticket_no LIKE ? ESCAPE '\\' OR t.plate LIKE ? ESCAPE '\\' OR (a.action NOT IN ('config','weigh_in','weigh_out') AND a.detail LIKE ? ESCAPE '\\'))`;
    const args = [from, to, q, like, like, like, like, like];
    return { total: this.get(`SELECT COUNT(*) n ${where}`, ...args).n,
      rows: this.all(`SELECT a.id,a.at,a.action,a.ticket_id,a.detail,COALESCE(u.name,a.user) by,t.ticket_no,t.plate ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset).map((r) => {
        const d = r.detail ? JSON.parse(r.detail) : {};
        delete d.raw; if (r.action === 'config' && !d.changes) return { ...r, detail: {} }; // rekod versi lama menyimpan semua tetapan
        if (r.action === 'driver' && d.name == null) d.name = this.get('SELECT name FROM drivers WHERE id=?', d.id)?.name;
        if (r.action === 'user_update') d.name = this.get('SELECT name FROM users WHERE id=?', d.id)?.name;
        return { ...r, detail: d };
      }) };
  },
});
module.exports.GROUPS = GROUPS;
