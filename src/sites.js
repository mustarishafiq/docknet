'use strict';
// Ibu pejabat dan tapak. Setiap tapak terus menimbang sendiri walaupun internet terputus; rekod yang berubah
// ditanda oleh trigger dan dihantar apabila sambungan ada. Kaedah ini digabungkan ke dalam Store.
const crypto = require('node:crypto');
const { CREDITED } = require('./notes');
const { PAID } = require('./extras');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const KINDS = { t: 'tickets', b: 'boxes', i: 'invoices' };
const NAMED = { t: 'site_tickets', b: 'site_boxes', i: 'site_invoices' };
const str = (n) => (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, n), num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v)), bit = (v) => (v ? 1 : 0);
const one = (...list) => (v) => (list.includes(v) ? v : list[0]);
// Data daripada tapak dibersihkan mengikut jenis lajur ini sebelum disimpan.
const COLS = {
  t: { ticket_no: str(40), status: one('open', 'closed', 'void'), vehicle: one('lori', 'container', 'tank'), type: one('receive', 'dispatch'), plate: str(20), party: str(80), product: str(80), driver: str(80), do_no: str(80), order_no: str(60), remarks: str(240), in_at: num, in_weight: num, in_by: str(80), in_source: str(10), in_name: str(90), out_at: num, out_weight: num, out_by: str(80), out_source: str(10), out_name: str(90), gross: num, tare: num, net: num, do_weight: num, over_by: num, cut: num, cut_why: str(80), void_reason: str(200), sim: bit },
  b: { kind: one('container', 'trailer'), number: str(24), size: str(12), party: str(80), product: str(80), status: one('truck', 'yard', 'out', 'void'), state: one('empty', 'full'), type: one('receive', 'dispatch'), in_ticket: num, in_no: str(40), in_plate: str(20), in_at: num, out_ticket: num, out_no: str(40), out_plate: str(20), out_at: num, empty_w: num, full_w: num, net: num, cut: num, joint: num, joint_state: one('empty', 'full'), sim: bit },
  i: { no: str(40), type: one('dispatch', 'receive'), party: str(80), at: num, due: num, net: num, total: num, currency: str(6), status: one('issued', 'paid', 'void'), doc: one('', 'cn', 'con', 'dn', 'rn'), credited: num, paid: num },
};
const LIKE = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
const REAL = '(x.sim=0 OR s.sim=1)'; // simulasi hanya dikira bagi tapak yang masih mencuba sistem

module.exports = (AppError) => ({
  initSites() {
    const cols = (k) => Object.entries(COLS[k]).map(([c, f]) => `${c} ${f === num ? 'REAL' : f === bit ? 'INTEGER' : 'TEXT'}`).join(',');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS hub_dirty (kind TEXT NOT NULL, id INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (kind,id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS sites (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT UNIQUE, hint TEXT NOT NULL DEFAULT '', self INTEGER NOT NULL DEFAULT 0, install TEXT, created INTEGER NOT NULL, seen_at INTEGER, sim INTEGER NOT NULL DEFAULT 0, waiting INTEGER NOT NULL DEFAULT 0, scales TEXT NOT NULL DEFAULT '[]');
      ${Object.entries(NAMED).map(([k, t]) => `CREATE TABLE IF NOT EXISTS ${t} (site_id INTEGER NOT NULL, id INTEGER NOT NULL, ${cols(k)}, PRIMARY KEY (site_id,id)) WITHOUT ROWID;`).join('\n')}
      CREATE INDEX IF NOT EXISTS site_tickets_in ON site_tickets(in_at); CREATE INDEX IF NOT EXISTS site_tickets_out ON site_tickets(out_at);
      CREATE INDEX IF NOT EXISTS site_boxes_out ON site_boxes(out_at); CREATE INDEX IF NOT EXISTS site_boxes_status ON site_boxes(status);
      ${Object.entries(KINDS).flatMap(([k, t]) => ['INSERT', 'UPDATE'].map((ev) => `CREATE TRIGGER IF NOT EXISTS hub_${k}_${ev.toLowerCase()} AFTER ${ev} ON ${t} WHEN EXISTS (SELECT 1 FROM kv WHERE k='hub_on') BEGIN INSERT INTO hub_dirty (kind,id) VALUES ('${k}',NEW.id) ON CONFLICT(kind,id) DO UPDATE SET n=n+1; END;`)).join('\n')}`);
    this.column('site_invoices', 'doc', 'TEXT'); this.column('site_invoices', 'credited', 'REAL'); this.column('site_invoices', 'paid', 'REAL');
    this.column('site_tickets', 'cut', 'REAL'); this.column('site_tickets', 'cut_why', 'TEXT'); this.column('site_boxes', 'cut', 'REAL');
  },

  // --- di tapak ---
  install() { let v = this.kv('install'); if (!v) { v = crypto.randomBytes(12).toString('hex'); this.setKv('install', v); } return v; },
  hubAll() { // hantar semuanya dari awal
    this.tx(() => {
      this.setKv('hub_on', 1); this.setKv('hub_reset', 1); this.run('DELETE FROM hub_dirty');
      for (const [k, t] of Object.entries(KINDS)) this.run(`INSERT INTO hub_dirty (kind,id) SELECT '${k}',id FROM ${t}`);
    });
  },
  hubOff() { this.run("DELETE FROM kv WHERE k IN ('hub_on','hub_reset','hub_lists')"); this.run('DELETE FROM hub_dirty'); this.run('UPDATE prices SET hub=0 WHERE hub=1'); },
  hubWaiting() { return this.get('SELECT COUNT(*) n FROM hub_dirty').n; },
  hubRows(limit = 200) {
    const scale = new Map(this.scales(true).map((s) => [s.id, [s.name, s.site].filter(Boolean).join(', ')]));
    return this.all('SELECT * FROM hub_dirty ORDER BY kind DESC, id LIMIT ?', limit).map(({ kind, id, n }) => {
      const r = kind === 't' ? this.get("SELECT t.*, o.no order_no, (t.in_source='sim' OR COALESCE(t.out_source,'')='sim') sim FROM tickets t LEFT JOIN orders o ON o.id=t.order_id WHERE t.id=?", id)
        : kind === 'b' ? this.get('SELECT b.*, i.ticket_no in_no, i.plate in_plate, o.ticket_no out_no, o.plate out_plate FROM boxes b LEFT JOIN tickets i ON i.id=b.in_ticket LEFT JOIN tickets o ON o.id=b.out_ticket WHERE b.id=?', id)
          : this.get(`SELECT i.*, ${CREDITED} credited, ${PAID} paid FROM invoices i WHERE i.id=?`, id);
      if (kind === 't' && r) { r.in_name = scale.get(r.in_scale) || ''; r.out_name = scale.get(r.out_scale) || ''; }
      const d = {}; for (const c in COLS[kind]) if (r && r[c] != null && r[c] !== '') d[c] = r[c];
      return { kind, id, n, d };
    });
  },
  // Baris yang berubah semasa penghantaran kekal dalam giliran.
  hubSent(rows, reset) { this.tx(() => { for (const r of rows) this.run('DELETE FROM hub_dirty WHERE kind=? AND id=? AND n=?', r.kind, r.id, r.n); if (reset) this.run("DELETE FROM kv WHERE k='hub_reset'"); }); },
  // Senarai daripada ibu pejabat: nama dan butiran ditambah atau dikemas kini, tidak pernah dibuang. Harga ibu pejabat menggantikan yang lama.
  hubTake({ ver, off, parties = [], products = [], prices = [] }) {
    if (off) { this.run('UPDATE prices SET hub=0 WHERE hub=1'); this.run("DELETE FROM kv WHERE k='hub_lists'"); return; } // ibu pejabat berhenti menghantar senarai
    const T = str(80), row = (l) => (Array.isArray(l) ? l.slice(0, 5000) : []);
    this.tx(() => {
      for (const p of row(products)) if (T(p).trim()) this.run('UPDATE products SET auto=0 WHERE name=?', this.known('product', T(p).trim()));
      for (const p of row(parties)) {
        const name = T(p?.name).trim(); if (!name) continue;
        const to = this.known('party', name); this.run('UPDATE parties SET auto=0 WHERE name=?', to);
        for (const c of this.partyFields()) if (p[c]) this.run(`UPDATE parties SET ${c}=? WHERE name=?`, str(240)(p[c]), to);
      }
      this.run('DELETE FROM prices WHERE hub=1');
      for (const p of row(prices)) {
        const product = T(p?.product).trim(), price = num(p?.price), since = num(p?.since); if (!product || !(price >= 0) || since == null) continue;
        const a = [one('receive', 'dispatch')(p.type), this.known('product', product), p.party ? this.known('party', T(p.party).trim()) : '', since];
        this.run('DELETE FROM prices WHERE type=? AND product=? AND party=? AND since=?', ...a);
        this.run('INSERT INTO prices (type,product,party,since,price,hub) VALUES (?,?,?,?,?,1)', ...a, price);
      }
      this.setKv('hub_lists', str(64)(ver));
    });
  },
  partyFields() { return ['address', 'phone', 'email', 'tin', 'id_type', 'id_no', 'sst', 'city', 'postcode', 'state', 'country', 'selfb', 'acc_code']; },

  // --- di ibu pejabat ---
  hubLists() {
    const v = { parties: this.all(`SELECT name,${this.partyFields().join(',')} FROM parties WHERE active=1 ORDER BY name`), products: this.all('SELECT name FROM products WHERE active=1 ORDER BY name').map((p) => p.name), prices: this.all('SELECT type,product,party,price,since FROM prices ORDER BY id') };
    return { ver: sha(JSON.stringify(v)).slice(0, 32), ...v };
  },
  siteByKey(key) { return (/^ds_[0-9a-f]{48}$/.test(key || '') && this.get('SELECT * FROM sites WHERE hash=?', sha(key))) || null; },
  selfSite() {
    if (!this.get('SELECT 1 FROM sites WHERE self=1')) { let name = 'Head office', n = 1; while (this.get('SELECT 1 FROM sites WHERE name=?', name)) name = `Head office ${++n}`; this.run('INSERT INTO sites (name,self,created) VALUES (?,1,?)', name, Date.now()); }
    return this.get('SELECT * FROM sites WHERE self=1');
  },
  siteRow(id) { const s = this.get('SELECT * FROM sites WHERE id=?', id); if (!s) throw new AppError(404, 'not_found', 'Site not found'); return s; },
  saveSite({ id, name, renew, remove }, user) {
    return this.tx(() => {
      const old = id ? this.siteRow(id) : null;
      if (remove) {
        if (old.self) throw new AppError(409, 'self', 'The head office itself stays in the list');
        for (const t of Object.values(NAMED)) this.run(`DELETE FROM ${t} WHERE site_id=?`, id);
        this.run('DELETE FROM sites WHERE id=?', id); this.audit(user.username, 'site', null, { name: old.name, remove: true }); return { ok: true };
      }
      if (name) { const twin = this.get('SELECT id FROM sites WHERE name=?', name); if (twin && twin.id !== id) throw new AppError(409, 'exists', `${name} is already in the list`); }
      let key;
      if (!old || renew) { if (old?.self) throw new AppError(409, 'self', 'The head office does not need a key'); key = 'ds_' + crypto.randomBytes(24).toString('hex'); }
      if (!old) id = Number(this.run('INSERT INTO sites (name,hash,hint,created) VALUES (?,?,?,?)', name, sha(key), key.slice(-4), Date.now()).lastInsertRowid);
      else if (renew) this.run('UPDATE sites SET hash=?,hint=?,install=NULL WHERE id=?', sha(key), key.slice(-4), id);
      else this.run('UPDATE sites SET name=? WHERE id=?', name, id);
      this.audit(user.username, 'site', null, { name: name || old.name, add: !old, key: !!renew, changes: old && name ? this.changes({ name: old.name }, { name }) : {} });
      return { id, name: name || old.name, key };
    });
  },
  hubTakeRows(site, body) {
    const install = str(40)(body.install);
    if (!install) throw new AppError(400, 'invalid', 'The data from the site is not valid');
    if (site.install && site.install !== install) throw new AppError(409, 'twin', 'This key is already used by another DockNet. Make one key for each site.');
    if (!Array.isArray(body.rows) || body.rows.length > 1000) throw new AppError(400, 'invalid', 'The data from the site is not valid');
    this.tx(() => {
      if (body.reset) for (const t of Object.values(NAMED)) this.run(`DELETE FROM ${t} WHERE site_id=?`, site.id);
      for (const r of body.rows) {
        const cols = COLS[r?.kind], id = num(r?.id); if (!cols || !Number.isSafeInteger(id) || typeof r.d !== 'object' || !r.d) throw new AppError(400, 'invalid', 'The data from the site is not valid');
        const ks = Object.keys(cols);
        this.run(`INSERT OR REPLACE INTO ${NAMED[r.kind]} (site_id,id,${ks.join(',')}) VALUES (?,?${',?'.repeat(ks.length)})`, site.id, id, ...ks.map((c) => cols[c](r.d[c])));
      }
      const scales = (Array.isArray(body.scales) ? body.scales : []).slice(0, 30).map((s) => ({ name: str(60)(s?.name), status: str(12)(s?.status), value: num(s?.value) }));
      this.run('UPDATE sites SET install=?,seen_at=?,sim=?,waiting=?,scales=? WHERE id=?', install, Date.now(), bit(body.sim), num(body.waiting) || 0, JSON.stringify(scales), site.id);
    });
  },
  sitesOf(id) { return id ? `AND x.site_id=${Number(id)}` : ''; },
  // Barang yang sudah keluar: lori biasa daripada tiket, kontena daripada setiap kontena.
  siteGoods(from, id) {
    return [...this.all(`SELECT x.site_id site,x.type,x.party,x.product,x.net,x.out_at,x.in_at,1 ticket FROM site_tickets x JOIN sites s ON s.id=x.site_id WHERE x.status='closed' AND x.vehicle<>'container' AND x.out_at>=? AND ${REAL} ${this.sitesOf(id)}`, from),
      ...this.all(`SELECT x.site_id site,x.type,x.party,x.product,x.net,x.out_at,x.in_at,0 ticket FROM site_boxes x JOIN sites s ON s.id=x.site_id WHERE x.status='out' AND x.out_ticket IS NOT NULL AND x.net IS NOT NULL AND x.out_at>=? AND ${REAL} ${this.sitesOf(id)}`, from)];
  },
  sites(days, id) {
    const d = new Date(), start = (back) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(), from = start(days - 1), t0 = start(0), key = (ms) => new Date(ms).toDateString();
    const rows = this.siteGoods(from, id), byDay = Array.from({ length: days }, (_, i) => ({ day: start(days - 1 - i), receive: 0, dispatch: 0, count: 0 })), index = new Map(byDay.map((x) => [key(x.day), x]));
    const group = (k) => { const m = new Map(); for (const r of rows) { const n = r[k] || 'Not specified', g = m.get(n.toLowerCase()) || { name: n, net: 0, count: 0 }; g.net += r.net || 0; g.count++; m.set(n.toLowerCase(), g); } return [...m.values()].sort((a, b) => b.net - a.net).slice(0, 6); };
    for (const r of rows) { const x = index.get(key(r.out_at)); if (x) x[r.type] += r.net || 0; }
    const closed = this.all(`SELECT x.site_id site,x.in_at,x.out_at FROM site_tickets x JOIN sites s ON s.id=x.site_id WHERE x.status='closed' AND x.out_at>=? AND ${REAL} ${this.sitesOf(id)}`, from);
    let ms = 0; for (const t of closed) { const x = index.get(key(t.out_at)); if (x) x.count++; ms += t.out_at - t.in_at; }
    const n = (sql) => new Map(this.all(sql).map((r) => [r.site, r.n]));
    const inside = n(`SELECT x.site_id site, COUNT(*) n FROM site_tickets x JOIN sites s ON s.id=x.site_id WHERE x.status='open' AND ${REAL} GROUP BY x.site_id`), yard = n(`SELECT x.site_id site, COUNT(*) n FROM site_boxes x JOIN sites s ON s.id=x.site_id WHERE x.status='yard' AND ${REAL} GROUP BY x.site_id`), any = n('SELECT site_id site, COUNT(*) n FROM site_tickets GROUP BY site_id');
    const sum = (list, k) => list.reduce((a, r) => a + (r.type === k ? r.net || 0 : 0), 0);
    const list = this.all('SELECT * FROM sites ORDER BY self DESC, name COLLATE NOCASE').filter((s) => !s.self || any.get(s.id)).map((s) => {
      const mine = rows.filter((r) => r.site === s.id), now = mine.filter((r) => r.out_at >= t0);
      return { id: s.id, name: s.name, self: !!s.self, hint: s.hint, seen_at: s.seen_at, sim: !!s.sim, waiting: s.waiting, scales: JSON.parse(s.scales), inside: inside.get(s.id) || 0, yard: yard.get(s.id) || 0, tickets: any.get(s.id) || 0, loads: closed.filter((t) => t.site === s.id && t.out_at >= t0).length,
        today: { receive: sum(now, 'receive'), dispatch: sum(now, 'dispatch') }, period: { receive: sum(mine, 'receive'), dispatch: sum(mine, 'dispatch') } };
    });
    const total = (m) => (id ? m.get(Number(id)) || 0 : [...m.values()].reduce((a, b) => a + b, 0));
    return { sites: list, days: byDay, products: group('product'), parties: group('party'), count: closed.length, minutes: closed.length ? Math.round(ms / closed.length / 6e4) : null, inside: total(inside), yard: total(yard) };
  },
  siteTickets({ q = '', from, to, status = '', site, limit = 100, offset = 0 }) {
    const l = LIKE(q), w = `FROM site_tickets x JOIN sites s ON s.id=x.site_id WHERE x.in_at>=? AND x.in_at<? AND (?='' OR x.status=?) ${this.sitesOf(site)} AND (x.plate LIKE ? ESCAPE '\\' OR x.ticket_no LIKE ? ESCAPE '\\' OR x.party LIKE ? ESCAPE '\\' OR x.product LIKE ? ESCAPE '\\' OR x.do_no LIKE ? ESCAPE '\\' OR x.order_no LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM site_boxes b WHERE b.site_id=x.site_id AND (b.in_ticket=x.id OR b.out_ticket=x.id) AND b.number LIKE ? ESCAPE '\\'))`, a = [from, to, status, status, l, l, l, l, l, l, l];
    const goods = (type) => this.get(`SELECT COALESCE(SUM(b.net),0) n FROM site_boxes b JOIN site_tickets x ON x.site_id=b.site_id AND x.id=b.out_ticket ${w.slice('FROM site_tickets x '.length)} AND b.status='out' AND b.type=? AND (b.sim=0 OR s.sim=1)`, ...a, type).n;
    const t = this.get(`SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN x.status='closed' AND x.vehicle<>'container' AND x.type='receive' AND ${REAL} THEN x.net END),0) received, COALESCE(SUM(CASE WHEN x.status='closed' AND x.vehicle<>'container' AND x.type='dispatch' AND ${REAL} THEN x.net END),0) dispatched ${w}`, ...a);
    return { rows: this.all(`SELECT x.*, s.name site ${w} ORDER BY x.in_at DESC, x.id DESC LIMIT ? OFFSET ?`, ...a, limit, offset), total: t.total, received: t.received + goods('receive'), dispatched: t.dispatched + goods('dispatch') };
  },
  siteTicket(site, id) {
    const t = this.get('SELECT x.*, s.name site FROM site_tickets x JOIN sites s ON s.id=x.site_id WHERE x.site_id=? AND x.id=?', site, id);
    if (!t) throw new AppError(404, 'not_found', 'Ticket not found');
    return { ...t, boxes: this.all("SELECT * FROM site_boxes WHERE site_id=? AND (in_ticket=? OR out_ticket=?) AND status<>'void' ORDER BY kind DESC, id", site, id, id) };
  },
  siteBoxes(q, site) {
    const l = LIKE(q);
    return this.all(`SELECT x.*, s.name site FROM site_boxes x JOIN sites s ON s.id=x.site_id WHERE x.status='yard' ${this.sitesOf(site)} AND (x.number LIKE ? ESCAPE '\\' OR x.party LIKE ? ESCAPE '\\' OR x.product LIKE ? ESCAPE '\\') ORDER BY x.in_at DESC LIMIT 300`, l, l, l);
  },
  siteInvoices({ q = '', status = '', site, offset = 0 }) {
    const l = LIKE(q), day = new Date().setHours(0, 0, 0, 0), late = status === 'late', plain = "COALESCE(x.doc,'') IN ('','dn')", left = 'x.total-COALESCE(x.credited,0)-COALESCE(x.paid,0)', st = late ? 'issued' : status;
    const w = `FROM site_invoices x JOIN sites s ON s.id=x.site_id WHERE (?='' OR (x.status=? AND (x.status='void' OR ${plain}))) ${late ? `AND x.due<${day} AND ${left}>0` : ''} ${this.sitesOf(site)} AND (x.no LIKE ? ESCAPE '\\' OR x.party LIKE ? ESCAPE '\\')`, a = [st, st, l, l];
    const sum = (t) => this.get(`SELECT COALESCE(ROUND(SUM(${left}),2),0) n, COALESCE(ROUND(SUM(CASE WHEN x.due<? THEN ${left} END),2),0) late FROM site_invoices x WHERE ${plain} AND x.status='issued' AND x.type=? ${this.sitesOf(site)}`, day, t);
    return { rows: this.all(`SELECT x.*, s.name site ${w} ORDER BY x.at DESC, x.id DESC LIMIT 100 OFFSET ?`, ...a, offset), total: this.get(`SELECT COUNT(*) n ${w}`, ...a).n, owed: sum('dispatch'), owing: sum('receive') };
  },
});
