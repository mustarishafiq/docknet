'use strict';
// Potongan berat, timbang sekali, bayaran dan tarikh tamat. Kaedah ini digabungkan ke dalam Store.
const { CREDITED } = require('./notes');
const { can } = require('./roles');
const sen = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const kg = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const METHODS = ['transfer', 'cash', 'cheque', 'card', 'qr', 'other'];
const PAID = '(SELECT COALESCE(ROUND(SUM(p.amount),2),0) FROM payments p WHERE p.invoice_id=i.id AND p.void=0)';
const LEFT = `(i.total-${CREDITED}-${PAID})`; // baki bagi invois yang belum selesai dibayar
const today = () => new Date().toLocaleDateString('sv-SE');

module.exports = (AppError) => ({
  initExtras() {
    // cut_pct dan cut_kg: apa yang diminta. cut: jumlah kg yang sudah ditolak daripada berat bersih.
    for (const t of ['tickets', 'boxes']) { for (const c of ['cut_pct', 'cut_kg', 'cut']) this.column(t, c, 'REAL'); this.column(t, 'cut_why', "TEXT NOT NULL DEFAULT ''"); }
    this.column('products', 'cut_pct', 'REAL'); this.column('products', 'cut_why', "TEXT NOT NULL DEFAULT ''");
    this.column('tickets', 'tare_at', 'INTEGER'); this.column('lorries', 'tare_at', 'INTEGER'); // bila berat kosong yang digunakan itu direkod
    for (const [t, c] of [['lorries', 'road_tax'], ['lorries', 'inspect'], ['drivers', 'licence'], ['scales', 'calib']]) this.column(t, c, 'TEXT');
    this.db.exec(`CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), no TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', by TEXT NOT NULL, void INTEGER NOT NULL DEFAULT 0, void_reason TEXT);
      CREATE INDEX IF NOT EXISTS payments_invoice ON payments(invoice_id);`);
  },

  // --- potongan: kg dahulu (pembungkusan), kemudian peratus daripada bakinya (lembapan, kotoran) ---
  cutOf(raw, { cut_pct: pct, cut_kg: off }) {
    if (!(raw > 0) || !(pct || off)) return null;
    const cut = Math.round((off || 0) + (raw - (off || 0)) * (pct || 0) / 100);
    if (cut >= raw || off >= raw) throw new AppError(409, 'cut', 'The deduction must be less than the net weight');
    return cut || null;
  },
  productCut(product) { const p = product && this.get('SELECT cut_pct,cut_why FROM products WHERE name=?', product); return { cut_pct: p?.cut_pct || null, cut_kg: null, cut_why: (p?.cut_pct && p.cut_why) || '' }; },
  setCut(table, id, raw, c) {
    const cut = raw == null ? null : this.cutOf(raw, c), on = c.cut_pct || c.cut_kg;
    this.run(`UPDATE ${table} SET cut_pct=?,cut_kg=?,cut=?,cut_why=?,net=? WHERE id=?`, c.cut_pct || null, c.cut_kg || null, cut, on ? c.cut_why || '' : '', raw == null ? null : r3(raw - (cut || 0)), id);
  },
  // Kontena mengikut potongan biasa produknya apabila produk itu ditetapkan.
  boxCut(box, product) {
    if (!product || (box.product || '').toLowerCase() === product.toLowerCase()) return;
    const c = this.productCut(product); this.run('UPDATE boxes SET cut_pct=?,cut_kg=?,cut_why=? WHERE id=?', c.cut_pct, c.cut_kg, c.cut_why, box.id);
  },
  deduct({ ticket, box, reason = '', ...c }, user) {
    return this.tx(() => {
      const b = box ? this.get("SELECT * FROM boxes WHERE id=? AND status<>'void'", box) : null, t = b ? null : this.ticket(ticket), x = b || t;
      if (box && !b) throw new AppError(404, 'not_found', 'Container or chassis not found');
      if (t && (t.status !== 'closed' || t.vehicle === 'container')) throw new AppError(409, 'not_closed', 'Deductions are set on a completed ticket');
      if (t || b.status === 'out') {
        if (!can(user, 'fix')) throw new AppError(403, 'admin', 'Only an admin or supervisor can correct a completed ticket');
        if (reason.length < 5) throw new AppError(400, 'invalid', 'Enter why the ticket is corrected');
      }
      this.assertUnbilled(t ? t.id : 0, b ? [b] : []);
      const raw = x.net == null ? null : r3(x.net + (x.cut || 0));
      if (!(c.cut_pct || c.cut_kg) && !(x.cut_pct || x.cut_kg)) throw new AppError(400, 'same', 'Nothing was changed');
      this.setCut(b ? 'boxes' : 'tickets', x.id, raw, c);
      if (b?.out_ticket) this.run('UPDATE tickets SET net=(SELECT SUM(net) FROM boxes WHERE out_ticket=?) WHERE id=?', b.out_ticket, b.out_ticket);
      const now = this.get(`SELECT cut,net FROM ${b ? 'boxes' : 'tickets'} WHERE id=?`, x.id), at = t ? t.id : b.out_ticket || b.in_ticket;
      this.audit(user.username, 'deduct', at, { ...(b ? { box: b.number } : {}), pct: c.cut_pct || null, kg: c.cut_kg || null, why: c.cut_why, cut: [x.cut || 0, now.cut || 0], net: [x.net, now.net], reason });
      if (t || b.out_ticket) this.event('ticket.corrected', () => this.publicTicket(at));
      return this.visit(at);
    });
  },

  // --- timbang sekali: berat kosong yang sudah direkod menggantikan timbangan kedua ---
  // Umurnya dikira daripada tarikh ia didaftarkan, atau lawatan terakhir yang mengesahkannya.
  tareKnown(l, usual, history) {
    if (usual == null || !this.rules.tareDays || l.vehicle === 'container') return null;
    const seen = history.find((h) => Math.abs(h.weight - usual) <= this.rules.tareLimit), at = Math.max(l.tare === usual ? l.tare_at || 0 : 0, seen?.at || 0);
    return at ? { weight: usual, at, old: Date.now() - at > this.rules.tareDays * 864e5 } : null;
  },
  weighOnce(f, w, user, after = () => {}, confirm = false) {
    return this.tx(() => {
      if (!this.rules.tareDays) throw new AppError(409, 'once_off', 'Weighing once is turned off in Settings');
      const l = this.get('SELECT * FROM lorries WHERE plate=?', f.plate), history = this.tares(f.plate).filter((h) => h.vehicle === f.vehicle), k = l?.vehicle === f.vehicle ? this.tareKnown(l, this.usualOf(l, f.vehicle, history), history) : null;
      if (!k) throw new AppError(409, 'no_tare', `${f.plate} has no recorded empty weight yet. Weigh it in and out.`);
      if (k.old) throw new AppError(409, 'old_tare', `The recorded empty weight of ${f.plate} is too old. Weigh it in and out this time.`);
      const id = this.openTicket(f, w, user), t = this.ticket(id), full = r3(w.value - (t.in_dw ?? 0)), raw = r3(full - k.weight), dw = t.in_dw == null ? null : 0;
      if (raw <= 0) throw new AppError(409, 'too_light', `${f.plate} is no heavier than its recorded empty weight of ${kg(k.weight)} kg.`);
      const both = [t.in_at, user.name, t.driver, w.scale ?? 1, full, k.weight, k.at];
      if (f.type === 'receive') this.run("UPDATE tickets SET status='closed',out_weight=?,out_source='tare',out_dw=?,out_at=?,out_by=?,out_driver=?,out_scale=?,gross=?,tare=?,tare_at=? WHERE id=?", k.weight, dw, ...both, id);
      else this.run("UPDATE tickets SET status='closed',in_weight=?,in_source='tare',in_raw=NULL,in_dw=?,out_weight=?,out_source=?,out_raw=?,out_dw=?,out_at=?,out_by=?,out_driver=?,out_scale=?,gross=?,tare=?,tare_at=? WHERE id=?", k.weight, dw, w.value, w.source, w.raw ?? null, t.in_dw, ...both, id);
      this.setCut('tickets', id, raw, f.cut || this.productCut(t.product));
      this.warn([this.overload(id, w.value, user, f.type === 'dispatch'), this.orderWarning(id)], confirm);
      this.audit(user.username, 'weigh_once', id, { ...w, tare: k.weight, confirmed: !!confirm });
      after(id); this.closed(id);
      return this.ticket(id);
    });
  },

  // --- bayaran: beberapa bayaran bagi satu invois. Invois menjadi 'paid' apabila bakinya habis ---
  payments(id) { return this.all('SELECT * FROM payments WHERE invoice_id=? AND void=0 ORDER BY at,id', id); },
  payment(id) { const p = this.get('SELECT * FROM payments WHERE id=?', id); if (!p) throw new AppError(404, 'not_found', 'Payment not found'); return p; },
  settle(id, force) {
    const v = this.invoice(id); if (v.status === 'void' || (!v.pays.length && !force)) return v;
    const left = sen(v.total - (v.credited - v.refunded) - v.paid), done = left <= 0 && v.pays.length > 0;
    this.run('UPDATE invoices SET status=?,paid_at=? WHERE id=?', done ? 'paid' : 'issued', done ? (v.status === 'paid' && v.paid_at) || v.pays.at(-1).at : null, id);
    return this.invoice(id);
  },
  addPayment(v, { amount, method, ref = '', at }, user) {
    if (v.status === 'void') throw new AppError(409, 'void', 'The invoice is already voided');
    if (v.doc && v.doc !== 'dn') throw new AppError(409, 'no_pay', 'Only an invoice can be marked as paid');
    if (v.left <= 0) throw new AppError(409, 'paid', 'This invoice is already paid');
    amount = sen(amount); if (amount > v.left) throw new AppError(409, 'too_much', `The payment can't be more than the balance of ${v.left.toFixed(2)}`);
    const no = this.nextNo(v.type === 'dispatch' ? 'RC' : 'PV'), id = Number(this.run('INSERT INTO payments (invoice_id,no,at,amount,method,ref,by) VALUES (?,?,?,?,?,?,?)', v.id, no, at || Date.now(), amount, method, ref, user.name).lastInsertRowid);
    const now = this.settle(v.id);
    this.audit(user.username, 'payment', null, { name: no, of: v.no, amount, method, ref });
    this.event('payment.recorded', () => this.publicPayment(this.payment(id)));
    if (now.status === 'paid') this.event(`${v.doc === 'dn' ? 'debit_note' : 'invoice'}.paid`, () => this.publicInvoice(now));
    return this.payment(id);
  },
  pay(id, f, user) { return this.tx(() => this.addPayment(this.invoice(id), f, user)); },
  unpay(id, reason, user) {
    return this.tx(() => {
      const p = this.payment(id), v = this.invoice(p.invoice_id); if (p.void) throw new AppError(409, 'void', 'This payment is already cancelled');
      const back = v.adj.find((n) => n.doc === 'rn'); if (back) throw new AppError(409, 'has_note', `Void ${back.no} first`);
      this.run('UPDATE payments SET void=1,void_reason=? WHERE id=?', reason, id);
      const now = this.settle(v.id, true); this.audit(user.username, 'payment', null, { name: p.no, of: v.no, amount: p.amount, cancel: true, reason });
      this.event('payment.cancelled', () => this.publicPayment(this.payment(id)));
      if (v.status === 'paid' && now.status !== 'paid') this.event(`${v.doc === 'dn' ? 'debit_note' : 'invoice'}.unpaid`, () => this.publicInvoice(now));
      return now;
    });
  },
  publicPayment(p) { return { no: p.no, for_invoice: this.get('SELECT no FROM invoices WHERE id=?', p.invoice_id)?.no ?? null, at: new Date(p.at).toISOString(), amount: p.amount, method: p.method, reference: p.ref, cancelled: !!p.void }; },

  // --- tarikh tamat: lori, pemandu dan sijil penentukuran weighbridge ---
  due() {
    const now = Date.parse(today()), days = (d) => Math.round((Date.parse(d) - now) / 864e5), out = [];
    const add = (kind, id, name, party, on) => { if (on && days(on) <= this.rules.expDays) out.push({ kind, id, name, party, on, days: days(on) }); };
    for (const l of this.all('SELECT id,plate,party,road_tax,inspect FROM lorries WHERE active=1')) { add('road_tax', l.id, l.plate, l.party, l.road_tax); add('inspect', l.id, l.plate, l.party, l.inspect); }
    for (const d of this.all('SELECT id,name,party,licence FROM drivers WHERE active=1')) add('licence', d.id, d.name, d.party, d.licence);
    for (const s of this.all('SELECT id,name,site,calib FROM scales WHERE active=1')) add('calib', s.id, s.name, s.site, s.calib);
    return out.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
  },
});
Object.assign(module.exports, { METHODS, PAID, LEFT });
