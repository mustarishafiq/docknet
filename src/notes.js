'use strict';
// Nota dan invois gabungan bulanan, disimpan dalam jadual invois dengan doc:
//   cn nota kredit (kurangkan bayaran), rn nota bayaran balik (wang dipulangkan), dn nota debit (tambah bayaran), con gabungan.
// cn, rn dan con sentiasa berstatus 'paid' supaya tidak dikira sebagai hutang. dn ialah hutang baharu seperti invois.
// Kaedah ini digabungkan ke dalam Store.
const sen = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const NOTE = { cn: ['CN', 'credit_note', 'credit'], dn: ['DN', 'debit_note', 'debit'], rn: ['RN', 'refund_note', 'refund'] }, CON = { dispatch: 'CON', receive: 'SCON' };
// Garis Panduan Khusus e-Invois LHDN 3.7: jualan melebihi RM10,000 perlu e-invois sendiri. Bahagian 16: syarikat
// dengan hasil sehingga RM5 juta setahun boleh menggabungkan semuanya sehingga 31 Disember 2027.
const LIMIT = 10000, EASY_END = new Date(2028, 0, 1).getTime();
const CREDITED = "(SELECT COALESCE(ROUND(SUM(c.total),2),0) FROM invoices c WHERE c.ref_id=i.id AND c.doc IN ('cn','rn') AND c.status<>'void')";
const COMBO = "FROM invoice_lines l JOIN invoices c ON c.id=l.invoice_id WHERE c.doc='con' AND c.status<>'void' AND l.item='i'||";

module.exports = (AppError) => ({
  initNotes() {
    this.column('invoices', 'doc', "TEXT NOT NULL DEFAULT ''"); this.column('invoices', 'ref_id', 'INTEGER');
    // tax, rate: cukai baris dalam invois gabungan. free=1: sudah dikredit dan boleh diinvois semula.
    this.column('invoice_lines', 'tax', 'REAL'); this.column('invoice_lines', 'rate', 'REAL'); this.column('invoice_lines', 'free', 'INTEGER NOT NULL DEFAULT 0');
    this.column('parties', 'selfb', 'INTEGER NOT NULL DEFAULT 0'); // 1: kita keluarkan e-invois self-billed untuk pembekal ini
    this.db.exec('CREATE INDEX IF NOT EXISTS invoices_ref ON invoices(ref_id)');
  },
  nextNo(pre) {
    const year = new Date().getFullYear(), { n } = this.get('INSERT INTO counters VALUES (?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n', pre + year);
    return `${pre}-${year}-${String(n).padStart(4, '0')}`;
  },
  addDoc(f, lines) {
    const k = Object.keys(f), id = Number(this.run(`INSERT INTO invoices (${k}) VALUES (${k.map(() => '?')})`, ...Object.values(f)).lastInsertRowid);
    for (const l of lines) { const c = { invoice_id: id, ...l }, n = Object.keys(c); this.run(`INSERT INTO invoice_lines (${n}) VALUES (${n.map(() => '?')})`, ...Object.values(c)); }
    return id;
  },
  // Kaitan sesuatu dokumen: nota-notanya, dokumen yang diubah (ref), invois asal yang dirujuk LHDN (root),
  // dan invois gabungan yang mengandunginya. Nota kredit untuk nota debit masih merujuk invois asal di LHDN.
  linksOf(v) {
    const small = 'id,no,doc,type,status,total,at,mi_status,mi_env,mi_uuid', one = (id) => this.get(`SELECT ${small},ref_id FROM invoices WHERE id=?`, id), ref = NOTE[v.doc] ? one(v.ref_id) : null, root = ref?.doc === 'dn' ? one(ref.ref_id) : ref;
    const notes = this.all(`SELECT ${small} FROM invoices WHERE ref_id=? AND doc IN ('cn','rn','dn') AND status<>'void' ORDER BY id`, v.id), credits = notes.filter((n) => n.doc !== 'dn'), sum = (l) => sen(l.reduce((a, c) => a + c.total, 0));
    const at = v.doc === 'con' || root?.doc === 'con' ? null : root ? root.id : v.id, combo = at ? this.get(`SELECT ${small.split(',').map((c) => 'c.' + c)} ${COMBO}CAST(? AS INTEGER)`, at) || null : null;
    return { ref, root, adj: notes, credits, credited: sum(credits), refunded: sum(credits.filter((n) => n.doc === 'rn')), debited: sum(notes.filter((n) => n.doc === 'dn')), combo };
  },
  note({ id, kind = 'cn', items, amount, reason, again, due = null }, user) {
    return this.tx(() => {
      const v = this.invoice(id), whole = Array.isArray(items), more = kind === 'dn', [pre, doc, act] = NOTE[kind];
      if (v.status === 'void') throw new AppError(409, 'void', 'The invoice is already voided');
      if (v.doc === 'cn' || v.doc === 'rn' || (more && v.doc === 'dn') || (whole && (v.doc || more))) throw new AppError(409, 'no_credit', 'This note can only be made for an invoice');
      if (kind === 'rn' && v.status !== 'paid') throw new AppError(409, 'not_paid', 'Record the full payment before you refund it');
      const left = more ? Infinity : sen(v.total - v.credited - (v.status === 'issued' ? v.paid : 0)); if (left <= 0) throw new AppError(409, 'credited', 'This invoice is already fully credited');
      let lines, sub, tax;
      if (whole) {
        const done = new Set(v.credits.flatMap((c) => this.all('SELECT item FROM invoice_lines WHERE invoice_id=?', c.id).map((l) => l.item.slice(1))));
        const pick = v.lines.filter((l) => items.includes(l.item) && !done.has(l.item)); if (!pick.length) throw new AppError(400, 'empty', 'Choose at least one load');
        lines = pick.map(({ item, ticket_id, ticket_no, plate, at, product, unit, net, price, amount: a }) => ({ item: 'x' + item, ticket_id, ticket_no, plate, at, product, unit, net, price, amount: a }));
        sub = sen(pick.reduce((a, l) => a + l.amount, 0)); tax = pick.length === v.lines.length ? v.tax : sen(sub * v.tax_rate / 100);
        if (sen(sub + tax) > left && sen(sub + tax - left) <= 0.05) tax = sen(left - sub); // beza sen kerana pembundaran
        if (again) for (const l of pick) this.run('UPDATE invoice_lines SET free=1 WHERE invoice_id=? AND item=?', id, l.item);
      } else {
        sub = sen(amount); tax = sen(sub * v.tax_rate / 100); if (sen(sub + tax - left) > 0 && sen(sub + tax - left) <= 0.02) tax = sen(left - sub);
        lines = [{ item: 'a', ticket_id: 0, ticket_no: '', plate: '', at: Date.now(), product: reason, unit: '', net: 0, price: sub, amount: sub }];
      }
      if (sen(sub + tax) > left) throw new AppError(409, 'too_much', `The amount can't be more than ${left.toFixed(2)}, tax included`);
      const now = Date.now(), open = more && v.doc !== 'con', no = this.nextNo((v.type === 'receive' ? 'S' : '') + pre), n = this.addDoc({ no, type: v.type, doc: kind, ref_id: id, party: v.party, address: v.address, at: now, since: v.since, until: v.until, net: Math.round(lines.reduce((a, l) => a + l.net, 0) * 1000) / 1000, subtotal: sub, tax_name: v.tax_name, tax_rate: v.tax_rate, tax, total: sen(sub + tax), currency: v.currency, notes: reason, due: open ? due : null, status: open ? 'issued' : 'paid', paid_at: open ? null : now, by: user.name }, lines);
      this.run('UPDATE invoices SET status=status WHERE id=?', id); this.settle(id); // hantar baki baharu ke ibu pejabat
      const c = this.invoice(n); this.audit(user.username, 'invoice', null, { name: no, act, of: v.no, total: c.total, reason }); this.event(`${doc}.issued`, () => this.publicInvoice(c));
      return c;
    });
  },
  // Dipanggil sebelum LHDN diminta membatalkan, supaya kedua-dua belah tidak bercanggah.
  assertVoid(v) {
    if (v.status === 'void') throw new AppError(409, 'void', 'The invoice is already voided');
    if (v.adj.length) throw new AppError(409, 'has_note', `Void ${v.adj[0].no} first`);
    if (v.pays.length) throw new AppError(409, 'has_payment', `Cancel payment ${v.pays[0].no} first`);
    if (!v.doc && v.combo) throw new AppError(409, 'in_combo', `This is already in ${v.combo.no}. Issue a credit note instead.`);
    if (v.doc === 'cn' || v.doc === 'rn') for (const l of v.lines) {
      const item = l.item.slice(1), was = this.get('SELECT free FROM invoice_lines WHERE invoice_id=? AND item=?', v.ref_id, item);
      const now = was?.free && this.get("SELECT i.no FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status<>'void' AND i.doc NOT IN ('cn','rn') AND l.free=0 AND l.item=? AND i.id<>?", item, v.ref_id);
      if (now) throw new AppError(409, 'invoiced', `This is already in invoice ${now.no}. Void that invoice first.`);
    }
  },
  undoCredit(v) { for (const l of v.lines) this.run('UPDATE invoice_lines SET free=0 WHERE invoice_id=? AND item=?', v.ref_id, l.item.slice(1)); this.run('UPDATE invoices SET status=status WHERE id=?', v.ref_id); },

  // --- invois gabungan: jualan kepada pembeli yang tidak meminta e-invois, atau belian daripada orang persendirian ---
  combinable({ type, from, to }, c) {
    const easy = c.miBig && from < EASY_END, max = easy ? Infinity : LIMIT;
    const rows = this.all(`SELECT i.*, ${CREDITED} credited FROM invoices i WHERE i.doc='' AND i.status<>'void' AND i.type=? AND i.at>=? AND i.at<? AND i.currency IN ('RM','MYR') AND NOT (i.mi_status IN ('queued','sent','valid') AND i.mi_env IN (?,'live')) AND NOT EXISTS (SELECT 1 ${COMBO}i.id) ORDER BY i.at,i.id`, type, from, to, c.mi)
      .filter((i) => i.credited < i.total && (type === 'dispatch' || this.get(`SELECT 1 FROM parties WHERE name=? AND selfb=1 ${easy ? '' : "AND id_type='NRIC' AND country IN ('','MYS')"}`, i.party)))
      .map((i) => ({ item: 'i' + i.id, no: i.no, party: i.party, at: i.at, product: i.party, net: i.net, amount: i.subtotal, tax: i.tax, rate: i.tax_rate, total: i.total }));
    let bare = 0; // muatan tunai: tiket tanpa syarikat
    if (type === 'dispatch') for (const r of this.billable({ type, party: '', from, to })) if (!r.party) {
      if (r.price == null) { bare++; continue; }
      const tax = sen(r.amount * c.taxRate / 100); rows.push({ item: r.item, ticket_id: r.ticket_id, no: r.ticket_no, plate: r.plate, unit: r.unit, party: '', at: r.at, product: r.product, net: r.net, price: r.price, amount: r.amount, tax, rate: c.taxRate, total: sen(r.amount + tax) });
    }
    return { rows: rows.filter((r) => r.total <= max), big: rows.filter((r) => r.total > max), bare };
  },
  combine({ type, from, to, skip }, c, user) {
    return this.tx(() => {
      const rows = this.combinable({ type, from, to }, c).rows.filter((r) => !skip.includes(r.item)); if (!rows.length) throw new AppError(409, 'empty', 'There is nothing to combine');
      const sum = (k) => sen(rows.reduce((a, r) => a + r[k], 0)), now = Date.now(), no = this.nextNo(CON[type]);
      const id = this.addDoc({ no, type, doc: 'con', party: 'General Public', at: now, since: from, until: to - 1, net: Math.round(rows.reduce((a, r) => a + r.net, 0) * 1000) / 1000, subtotal: sum('amount'), tax_name: c.taxName, tax_rate: Math.max(...rows.map((r) => r.rate)), tax: sum('tax'), total: sum('total'), currency: c.currency, status: 'paid', paid_at: now, by: user.name },
        rows.map((r) => ({ item: r.item, ticket_id: r.ticket_id || 0, ticket_no: r.no, plate: r.plate || '', at: r.at, product: r.product, unit: r.unit || '', net: r.net, price: r.price ?? r.amount, amount: r.amount, tax: r.tax, rate: r.rate })));
      const v = this.invoice(id); this.audit(user.username, 'invoice', null, { name: no, act: 'combined', total: v.total }); this.event('combined_invoice.issued', () => this.publicInvoice(v));
      return v;
    });
  },
});
module.exports.NOTE = NOTE;
module.exports.CREDITED = CREDITED;
module.exports.COMBO = COMBO;
