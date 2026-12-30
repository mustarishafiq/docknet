'use strict';
// Harga, invois, kunci API dan kerja penghantaran (emel, webhook). Kaedah ini digabungkan ke dalam Store.
const crypto = require('node:crypto');
const { linkOf } = require('./myinvois');
const { CREDITED, COMBO, NOTE } = require('./notes');
const { PAID, LEFT } = require('./extras');
const { number, okNumber } = require('./whatsapp');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sen = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const PREFIX = { dispatch: 'INV', receive: 'PS' };

module.exports = (AppError) => ({
  initOffice() {
    this.db.exec(`
      -- Harga satu tan. party='' bermaksud semua syarikat. Harga terbaru yang sudah berkuat kuasa digunakan.
      CREATE TABLE IF NOT EXISTS prices (id INTEGER PRIMARY KEY, type TEXT NOT NULL, product TEXT NOT NULL COLLATE NOCASE, party TEXT NOT NULL DEFAULT '' COLLATE NOCASE, price REAL NOT NULL, since INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS invoices (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, type TEXT NOT NULL, party TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, due INTEGER, since INTEGER NOT NULL, until INTEGER NOT NULL,
        net REAL NOT NULL, subtotal REAL NOT NULL, tax_name TEXT NOT NULL DEFAULT '', tax_rate REAL NOT NULL DEFAULT 0, tax REAL NOT NULL, total REAL NOT NULL, currency TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','paid','void')), paid_at INTEGER, void_reason TEXT, by TEXT NOT NULL);
      -- item: t<id tiket> atau b<id kontena>. Harga disalin supaya invois lama tidak berubah.
      CREATE TABLE IF NOT EXISTS invoice_lines (invoice_id INTEGER NOT NULL REFERENCES invoices(id), item TEXT NOT NULL, ticket_id INTEGER NOT NULL, ticket_no TEXT NOT NULL, plate TEXT NOT NULL, at INTEGER NOT NULL, product TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '', net REAL NOT NULL, price REAL NOT NULL, amount REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS lines_item ON invoice_lines(item);
      CREATE INDEX IF NOT EXISTS lines_invoice ON invoice_lines(invoice_id);
      CREATE TABLE IF NOT EXISTS api_keys (id INTEGER PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('read','write')), created INTEGER NOT NULL, last_used INTEGER);
      CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, at INTEGER NOT NULL, done_at INTEGER, failed INTEGER NOT NULL DEFAULT 0, error TEXT);
      CREATE INDEX IF NOT EXISTS jobs_next ON jobs(done_at, failed, next_at);`);
    // MyInvois: '' belum dihantar, queued, sent (sedang disemak), valid, invalid, cancelled. unsure=1: jawapan penghantaran belum diterima.
    for (const [c, t] of [['status', "TEXT NOT NULL DEFAULT ''"], ['env', "TEXT NOT NULL DEFAULT ''"], ['uuid', 'TEXT'], ['sub', 'TEXT'], ['long', 'TEXT'], ['at', 'INTEGER'], ['valid_at', 'INTEGER'], ['error', 'TEXT'], ['next', 'INTEGER NOT NULL DEFAULT 0'], ['tries', 'INTEGER NOT NULL DEFAULT 0'], ['unsure', 'INTEGER NOT NULL DEFAULT 0']]) this.column('invoices', 'mi_' + c, t);
    for (const c of ['tin', 'id_type', 'id_no', 'sst', 'city', 'postcode', 'state', 'country']) this.column('parties', c, "TEXT NOT NULL DEFAULT ''");
    this.column('prices', 'hub', 'INTEGER NOT NULL DEFAULT 0'); // 1: ditetapkan oleh ibu pejabat
  },

  // --- harga ---
  prices() { return this.all('SELECT * FROM prices ORDER BY product COLLATE NOCASE, type, party, since DESC'); },
  savePrice({ id, remove, ...f }, user) {
    return this.tx(() => {
      const old = id ? this.get('SELECT * FROM prices WHERE id=?', id) : null;
      if (id && !old) throw new AppError(404, 'not_found', 'Price not found');
      if (old?.hub) throw new AppError(409, 'hub', 'This price comes from the head office. Change it there.');
      if (remove) this.run('DELETE FROM prices WHERE id=?', id);
      else {
        f = { ...f, product: this.known('product', f.product), party: this.known('party', f.party) };
        const twin = this.get('SELECT id FROM prices WHERE type=? AND product=? AND party=? AND since=? AND id<>?', f.type, f.product, f.party, f.since, id || 0);
        if (twin) throw new AppError(409, 'exists', 'This product already has a price from that date');
        if (old) this.run('UPDATE prices SET type=?,product=?,party=?,price=?,since=? WHERE id=?', f.type, f.product, f.party, f.price, f.since, id);
        else this.run('INSERT INTO prices (type,product,party,price,since) VALUES (?,?,?,?,?)', f.type, f.product, f.party, f.price, f.since);
      }
      const p = f.product ? f : old;
      this.audit(user.username, 'price', null, { name: [p.product, p.party].filter(Boolean).join(', '), price: p.price, add: !old, remove: !!remove, changes: old && !remove ? this.changes({ price: old.price, product: old.product, party: old.party }, { price: f.price, product: f.product, party: f.party }) : {} });
      return { ok: true };
    });
  },
  priceOf(type, product, party, at, orderId) {
    const o = orderId && this.get('SELECT price FROM orders WHERE id=?', orderId);
    return o?.price ?? this.get("SELECT price FROM prices WHERE type=? AND product=? AND party IN (?,'') AND since<=? ORDER BY party<>'' DESC, since DESC LIMIT 1", type, product, party, at)?.price ?? null;
  },

  // --- invois: berat bersih x harga satu tan. Tiket yang sudah diinvois tidak disenaraikan lagi ---
  billable({ type, party, from, to }) {
    const sim = (c) => (this.rules.withSim ? '' : c), free = (p, id) => `NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status<>'void' AND l.free=0 AND l.item='${p}'||${id})`;
    const rows = [...this.all(`SELECT 't'||id item,id ticket_id,ticket_no,plate,out_at at,product,'' unit,net,party,order_id FROM tickets WHERE status='closed' AND vehicle<>'container' AND net>0 AND type=? AND (?='' OR party=? COLLATE NOCASE) AND out_at>=? AND out_at<? AND ${free('t', 'tickets.id')} ${sim("AND in_source<>'sim' AND COALESCE(out_source,'')<>'sim'")}`, type, party, party, from, to),
      ...this.all(`SELECT 'b'||b.id item,t.id ticket_id,t.ticket_no,t.plate,b.out_at at,b.product,b.number unit,b.net,b.party,t.order_id FROM boxes b JOIN tickets t ON t.id=${type === 'receive' ? 'b.in_ticket' : 'b.out_ticket'} WHERE b.status='out' AND b.out_ticket IS NOT NULL AND b.net>0 AND b.type=? AND (?='' OR b.party=? COLLATE NOCASE) AND b.out_at>=? AND b.out_at<? AND ${free('b', 'b.id')} ${sim('AND b.sim=0')}`, type, party, party, from, to)];
    return rows.sort((a, b) => a.at - b.at).map((r) => { const price = this.priceOf(type, r.product, r.party, r.at, r.order_id); return { ...r, price, amount: price == null ? null : sen(r.net / 1000 * price) }; });
  },
  unbilled(f) {
    const m = new Map();
    for (const r of this.billable({ ...f, party: '' })) { const k = r.party.toLowerCase(), g = m.get(k) || { party: r.party, count: 0, net: 0, amount: 0, missing: 0 }; g.count++; g.net += r.net; g.amount = sen(g.amount + (r.amount || 0)); if (r.price == null) g.missing++; m.set(k, g); }
    return [...m.values()].sort((a, b) => b.net - a.net);
  },
  issue({ type, party, from, to, skip = [], due, notes, tax_name, tax_rate, currency }, user) {
    return this.tx(() => {
      const rows = this.billable({ type, party, from, to }).filter((r) => !skip.includes(r.item));
      if (!party) throw new AppError(400, 'invalid', 'Choose a company');
      if (!rows.length) throw new AppError(409, 'empty', 'There are no tickets to invoice');
      const none = [...new Set(rows.filter((r) => r.price == null).map((r) => r.product || 'Not specified'))];
      if (none.length) throw new AppError(409, 'no_price', `Set a price for ${none.join(', ')} first`);
      const who = this.get('SELECT * FROM parties WHERE name=?', party); if (type === 'receive' && who?.selfb && !who.sst) tax_rate = 0; // hanya pembekal berdaftar SST boleh mengenakan cukai
      const now = Date.now(), subtotal = sen(rows.reduce((a, r) => a + r.amount, 0)), tax = sen(subtotal * tax_rate / 100);
      const id = this.addDoc({ no: this.nextNo(PREFIX[type]), type, party: who?.name || party, address: who?.address || '', at: now, due, since: from, until: to - 1, net: Math.round(rows.reduce((a, r) => a + r.net, 0) * 1000) / 1000, subtotal, tax_name, tax_rate, tax, total: sen(subtotal + tax), currency, notes, by: user.name },
        rows.map(({ item, ticket_id, ticket_no, plate, at, product, unit, net, price, amount }) => ({ item, ticket_id, ticket_no, plate, at, product, unit, net, price, amount })));
      const v = this.invoice(id);
      this.audit(user.username, 'invoice', null, { name: v.no, act: 'issued', total: v.total });
      this.event('invoice.issued', () => this.publicInvoice(v));
      return v;
    });
  },
  invoice(id) {
    const v = this.get('SELECT * FROM invoices WHERE id=?', id);
    if (!v) throw new AppError(404, 'not_found', 'Invoice not found');
    const links = this.linksOf(v), pays = this.payments(id), paid = sen(pays.reduce((a, p) => a + p.amount, 0)), owed = v.status !== 'void' && (!v.doc || v.doc === 'dn') && !(v.status === 'paid' && !pays.length); // invois lama yang ditanda bayar tiada rekod bayaran
    return { ...v, ...links, pays, paid, left: owed ? Math.max(0, sen(v.total - (links.credited - links.refunded) - paid)) : 0, lines: this.all('SELECT * FROM invoice_lines WHERE invoice_id=? ORDER BY at, rowid', id), contact: this.get('SELECT phone,email,tin,id_type,id_no,sst,selfb FROM parties WHERE name=?', v.party) || {} };
  },
  invoices({ q = '', status = '', type = '', limit = 100, offset = 0 }) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, day = new Date().setHours(0, 0, 0, 0), open = `i.doc IN ('','dn') AND i.status='issued'`, due = `${open} AND ROUND(${LEFT},2)>0`, late = `${due} AND i.due<${day}`;
    const by = { issued: due, late, part: `${due} AND ${PAID}>0`, paid: "i.doc IN ('','dn') AND i.status='paid'", void: "i.status='void'", mi_bad: "i.mi_status='invalid' AND i.status<>'void'", notes: "i.doc IN ('cn','dn','rn')", con: "i.doc='con'" }[status] || '1';
    const w = `FROM invoices i WHERE ${by} AND (?='' OR i.type=?) AND (i.no LIKE ? ESCAPE '\\' OR i.party LIKE ? ESCAPE '\\')`, a = [type, type, like, like];
    const sum = (t) => this.get(`SELECT COALESCE(ROUND(SUM(${LEFT}),2),0) n, COALESCE(ROUND(SUM(CASE WHEN i.due<? THEN ${LEFT} END),2),0) late FROM invoices i WHERE ${open} AND i.type=?`, day, t);
    return { rows: this.all(`SELECT i.*, ${CREDITED} credited, ${PAID} paid, EXISTS (SELECT 1 FROM invoices c WHERE c.ref_id=i.id AND c.doc='rn' AND c.status<>'void') refunded, (SELECT c.mi_status ${COMBO}i.id) combo_mi ${w} ORDER BY i.id DESC LIMIT ? OFFSET ?`, ...a, limit, offset), total: this.get(`SELECT COUNT(*) n ${w}`, ...a).n, owed: sum('dispatch'), owing: sum('receive') };
  },
  markInvoice(id, act, reason, user) {
    return this.tx(() => {
      const v = this.invoice(id);
      if (act === 'void') this.assertVoid(v); else if (v.status === 'void') throw new AppError(409, 'void', 'The invoice is already voided');
      if (act !== 'void' && v.doc && v.doc !== 'dn') throw new AppError(409, 'no_pay', 'Only an invoice can be marked as paid');
      const back = act === 'unpaid' && v.adj.find((n) => n.doc === 'rn'); if (back) throw new AppError(409, 'has_note', `Void ${back.no} first`);
      if (act === 'void' && (v.doc === 'cn' || v.doc === 'rn')) this.undoCredit(v);
      if (act === 'paid') { if (v.left > 0) this.addPayment(v, { amount: v.left, method: 'other' }, user); return this.invoice(id); }
      if (act === 'unpaid') { this.run("UPDATE payments SET void=1,void_reason='' WHERE invoice_id=? AND void=0", id); this.settle(id, true); }
      else this.run("UPDATE invoices SET status='void',void_reason=? WHERE id=?", reason, id);
      if (act === 'void' && v.ref_id) this.settle(v.ref_id);
      this.audit(user.username, 'invoice', null, { name: v.no, act, reason });
      const now = this.invoice(id);
      this.event(`${NOTE[v.doc]?.[1] || (v.doc ? 'combined_invoice' : 'invoice')}.${act}`, () => this.publicInvoice(now));
      return now;
    });
  },
  // Berat atau butiran yang sudah diinvois tidak boleh berubah di belakang tabir.
  assertUnbilled(ticketId, boxes = []) {
    const items = [`t${ticketId}`, ...boxes.map((b) => `b${b.id}`)];
    const v = this.get(`SELECT i.no FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status<>'void' AND l.free=0 AND l.item IN (${items.map(() => '?').join(',')})`, ...items);
    if (v) throw new AppError(409, 'invoiced', `This is already in invoice ${v.no}. Void that invoice first.`);
  },

  // --- API ---
  apiKeys() { return this.all('SELECT id,name,hint,scope,created,last_used FROM api_keys ORDER BY id'); },
  addKey(name, scope, user) {
    const key = 'dn_' + crypto.randomBytes(24).toString('hex');
    this.run('INSERT INTO api_keys (name,hash,hint,scope,created) VALUES (?,?,?,?,?)', name, sha(key), key.slice(-4), scope, Date.now());
    this.audit(user.username, 'api_key', null, { name, add: true, scope });
    return { key };
  },
  dropKey(id, user) {
    const k = this.get('SELECT * FROM api_keys WHERE id=?', id);
    if (!k) throw new AppError(404, 'not_found', 'Key not found');
    this.run('DELETE FROM api_keys WHERE id=?', id); this.audit(user.username, 'api_key', null, { name: k.name, remove: true });
    return { ok: true };
  },
  keyUser(key) {
    const k = /^dn_[0-9a-f]{48}$/.test(key || '') && this.get('SELECT * FROM api_keys WHERE hash=?', sha(key));
    if (!k) return null;
    if (!(k.last_used > Date.now() - 6e4)) this.run('UPDATE api_keys SET last_used=? WHERE id=?', Date.now(), k.id);
    return { username: `api:${k.name}`, name: k.name, role: 'operator', scope: k.scope };
  },
  publicTicket(id) {
    const t = this.visit(id), iso = (n) => (n ? new Date(n).toISOString() : null), scale = new Map(this.scales(true).map((s) => [s.id, s.name]));
    return { id: t.id, ticket_no: t.ticket_no, status: { open: 'on_site', closed: 'completed', void: 'voided' }[t.status], vehicle: { lori: 'lorry', container: 'trailer', tank: 'tanker' }[t.vehicle], purpose: t.vehicle === 'container' ? null : t.type === 'receive' ? 'delivery' : 'collection', plate: t.plate, company: t.party, product: t.product, driver: t.driver,
      do_no: t.do_no, do_weight_kg: t.do_weight, order_no: t.order_id ? this.get('SELECT no FROM orders WHERE id=?', t.order_id)?.no ?? null : null, notes: t.remarks, in_at: iso(t.in_at), in_weight_kg: t.in_weight, out_at: iso(t.out_at), out_weight_kg: t.out_weight, gross_kg: t.gross, tare_kg: t.tare, deducted_kg: t.cut ?? 0, deduction_reason: t.cut ? t.cut_why : '', net_kg: t.net, over_limit_kg: t.over_by,
      weighbridge: scale.get(t.in_scale) ?? null, manual: [t.in_source, t.out_source].includes('manual'), simulated: [t.in_source, t.out_source].includes('sim'), weighed_once: [t.in_source, t.out_source].includes('tare'),
      ...(t.boxes ? { units: t.boxes.map((b) => ({ number: b.number, kind: b.kind === 'trailer' ? 'chassis' : 'container', product: b.product, state: b.state === 'full' ? 'loaded' : 'empty', empty_kg: b.empty_w, loaded_kg: b.full_w, deducted_kg: b.cut ?? 0, net_kg: b.net })) } : {}) };
  },
  publicInvoice(v) {
    const iso = (n) => (n ? new Date(n).toISOString() : null);
    return { id: v.id, no: v.no, document: NOTE[v.doc]?.[1] || (v.doc ? 'combined' : 'invoice'), kind: v.type === 'dispatch' ? 'sale' : 'purchase', ...(NOTE[v.doc] ? { for_invoice: v.ref?.no ?? null, reason: v.notes } : { debited: v.debited ?? 0 }), credited: sen((v.credited ?? 0) - (v.refunded ?? 0)), refunded: v.refunded ?? 0, status: v.status, company: v.party, issued_at: iso(v.at), due_at: iso(v.due), currency: v.currency, net_kg: v.net, subtotal: v.subtotal, tax_name: v.tax_name, tax_rate: v.tax_rate, tax: v.tax, total: v.total, ...(!v.doc || v.doc === 'dn' ? { paid: v.status === 'paid' && !v.pays.length ? v.total : v.paid, balance: v.left, payments: v.pays.map((p) => { const { for_invoice, cancelled, ...x } = this.publicPayment(p); return x; }) } : {}), myinvois: v.mi_status ? { status: v.mi_status, test: v.mi_env === 'test', id: v.mi_uuid, link: linkOf(v) } : null,
      ...(v.lines ? { lines: v.lines.map((l) => ({ ticket_no: l.ticket_no, plate: l.plate, unit: l.unit || null, at: iso(l.at), product: l.product, net_kg: l.net, price_per_tonne: l.price, amount: l.amount })) } : {}) };
  },

  // --- kerja penghantaran: dicuba semula jika gagal ---
  addJob(kind, target, body) { this.run('INSERT INTO jobs (kind,target,body,next_at,at) VALUES (?,?,?,?,?)', kind, target, JSON.stringify(body), Date.now(), Date.now()); },
  event(name, data) { if (this.rules.hook) this.addJob('hook', this.rules.hook, { event: name, at: new Date().toISOString(), data: data() }); },
  closed(id) {
    this.event('ticket.completed', () => this.publicTicket(id));
    this.tell('slip', this.get('SELECT p.email,p.phone FROM parties p JOIN tickets t ON t.party=p.name COLLATE NOCASE WHERE t.id=?', id), { id });
  },
  // Emel dan WhatsApp automatik kepada syarikat, jika dihidupkan dan ada alamatnya.
  tell(kind, who, body) {
    const on = this.rules.auto || {};
    if (on.mail?.includes(kind) && who?.email) this.addJob(kind, who.email, body);
    if (on.wa?.includes(kind) && okNumber(who?.phone)) this.addJob(`wa-${kind}`, number(who.phone), body);
  },
  tellInvoice(v) { this.tell('invoice', this.get('SELECT email,phone FROM parties WHERE name=?', v.party), { id: v.id }); },
  nextJob() { return this.get('SELECT * FROM jobs WHERE done_at IS NULL AND failed=0 AND next_at<=? ORDER BY id LIMIT 1', Date.now()); },
  jobDone(j, error) {
    if (!error) return void this.run('UPDATE jobs SET done_at=?,error=NULL,tries=tries+1 WHERE id=?', Date.now(), j.id);
    const tries = j.tries + 1; // 1m, 2m, 4m … hingga 8 kali (kira-kira 2 jam)
    this.run('UPDATE jobs SET tries=?,error=?,failed=?,next_at=? WHERE id=?', tries, String(error).slice(0, 300), tries >= 8 ? 1 : 0, Date.now() + 6e4 * 2 ** (tries - 1), j.id);
  },
  jobs() { return this.all('SELECT id,kind,target,at,done_at,failed,error,tries,next_at FROM jobs ORDER BY id DESC LIMIT 30'); },
  retryJob(id) { this.run('UPDATE jobs SET failed=0,tries=0,next_at=? WHERE id=? AND done_at IS NULL', Date.now(), id); return { ok: true }; },
  pruneJobs() { this.run('DELETE FROM jobs WHERE at<?', Date.now() - 30 * 864e5); },
});
