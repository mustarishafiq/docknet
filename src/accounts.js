'use strict';
// Penyata akaun, umur hutang, portal pelanggan dan pecahan laporan. Kaedah ini digabungkan ke dalam Store.
const crypto = require('node:crypto');
const sen = (n) => Math.round((n + Number.EPSILON) * 100) / 100 || 0;
const r3 = (n) => Math.round(n * 1000) / 1000;
const DAY = 864e5, dayOf = (ms) => new Date(ms).setHours(0, 0, 0, 0);
const BUCKETS = ['current', 'd30', 'd60', 'd90', 'over'];
const bucket = (late) => (late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'over');
// hour dan weekday disusun ikut masa; yang lain ikut berat.
const BY = {
  day: (r) => new Date(r.at).toLocaleDateString('sv-SE'), month: (r) => new Date(r.at).toLocaleDateString('sv-SE').slice(0, 7), hour: (r) => String(new Date(r.at).getHours()).padStart(2, '0') + ':00',
  product: (r) => r.product, party: (r) => r.party, plate: (r) => r.plate, driver: (r) => r.driver,
};

module.exports = (AppError) => ({
  initAccounts() {
    this.column('parties', 'acc_code', "TEXT NOT NULL DEFAULT ''"); // kod akaun dalam sistem perakaunan
    this.column('parties', 'portal_key', 'TEXT'); this.column('parties', 'portal_seen', 'INTEGER');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS parties_portal ON parties(portal_key); CREATE INDEX IF NOT EXISTS invoices_party ON invoices(party COLLATE NOCASE)');
    this.column('scales', 'kiosk', 'INTEGER NOT NULL DEFAULT 0'); this.column('scales', 'kiosk_key', 'TEXT'); // 0 tutup, 1 pemandu dalam lori, 2 pemandu berdiri di luar
    for (const s of this.all('SELECT id FROM scales WHERE kiosk_key IS NULL')) this.run('UPDATE scales SET kiosk_key=? WHERE id=?', crypto.randomBytes(24).toString('hex'), s.id);
  },

  // Setiap pergerakan akaun sebelum masa `to`. Dokumen yang dibatalkan tidak dikira. Invois gabungan tidak dikira kerana
  // ia hanya mengumpulkan jualan yang sudah ada. Nota bayaran balik: barang dikredit dan wang dipulangkan, jadi baki tidak berubah.
  moves(type, party, to) {
    const who = party == null ? '' : 'AND i.party=? COLLATE NOCASE', a = party == null ? [type, to] : [type, to, party];
    const docs = this.all(`SELECT i.id,i.no,i.doc,i.party,i.at,i.due,i.total,i.status,i.paid_at,i.ref_id,i.notes,i.currency FROM invoices i WHERE i.type=? AND i.at<? ${who} AND i.status<>'void' AND i.doc IN ('','dn','cn','rn') ORDER BY i.at,i.id`, ...a);
    const pays = this.all(`SELECT p.id,p.no,p.invoice_id,p.at,p.amount,p.method,p.ref,i.party,i.no inv FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.type=? AND p.at<? ${who} AND p.void=0 AND i.status<>'void' ORDER BY p.at,p.id`, ...a);
    const bills = new Map(), rows = [];
    for (const d of docs) {
      if (d.doc === 'cn' || d.doc === 'rn') {
        rows.push({ at: d.at, kind: d.doc, id: d.id, no: d.no, party: d.party, debit: d.doc === 'rn' ? d.total : 0, credit: d.total, note: d.notes });
        const b = bills.get(d.ref_id); if (b && d.doc === 'cn') { b.left -= d.total; if (d.at <= b.paid_at) b.early += d.total; }
      } else { bills.set(d.id, { ...d, left: d.total, early: 0, paid: 0 }); rows.push({ at: d.at, kind: d.doc || 'inv', id: d.id, no: d.no, party: d.party, debit: d.total, credit: 0, due: d.due }); }
    }
    for (const p of pays) { const b = bills.get(p.invoice_id); if (b) { b.left -= p.amount; b.paid++; } rows.push({ at: p.at, kind: 'pay', id: p.id, no: p.no, party: p.party, debit: 0, credit: p.amount, note: p.inv, method: p.method }); }
    // Invois lama yang ditanda bayar sebelum bayaran direkod satu per satu
    for (const b of bills.values()) if (b.status === 'paid' && !b.paid && b.paid_at && b.paid_at < to && !this.get('SELECT 1 FROM payments WHERE invoice_id=? AND void=0', b.id)) { const n = sen(b.total - b.early); if (n > 0) { b.left -= n; rows.push({ at: b.paid_at, kind: 'pay', id: 0, no: '', party: b.party, debit: 0, credit: n, note: b.no, method: 'other' }); } }
    return { rows: rows.sort((x, y) => x.at - y.at || (x.kind === 'pay') - (y.kind === 'pay')), bills: [...bills.values()] };
  },
  age(bills, asOf) {
    const a = { current: 0, d30: 0, d60: 0, d90: 0, over: 0, credit: 0 };
    for (const b of bills) { const left = sen(b.left); if (left < 0) a.credit += left; else if (left > 0) a[bucket(Math.round((dayOf(asOf) - dayOf(b.due ?? b.at)) / DAY))] += left; }
    for (const k in a) a[k] = sen(a[k]);
    return { ...a, late: sen(a.d30 + a.d60 + a.d90 + a.over), total: sen(BUCKETS.reduce((n, k) => n + a[k], a.credit)) };
  },
  statement({ type, party, from, to }) {
    const asOf = Math.min(to - 1, Date.now()), { rows, bills } = this.moves(type, party, to), sum = (l) => sen(l.reduce((n, r) => n + r.debit - r.credit, 0));
    const who = this.get('SELECT * FROM parties WHERE name=?', party), opening = sum(rows.filter((r) => r.at < from)); let balance = opening;
    const inside = rows.filter((r) => r.at >= from).map((r) => ({ ...r, balance: balance = sen(balance + r.debit - r.credit) }));
    return { type, party: who?.name || party, address: who?.address || '', contact: { phone: who?.phone || '', email: who?.email || '' }, from, to, as_of: asOf, opening, rows: inside, debit: sen(inside.reduce((n, r) => n + r.debit, 0)), credit: sen(inside.reduce((n, r) => n + r.credit, 0)), closing: balance, ageing: this.age(bills, asOf) };
  },
  // Baki setiap syarikat pada satu tarikh, yang paling lewat dahulu.
  ageing(type, to = Date.now() + 1) {
    const m = new Map();
    for (const b of this.moves(type, null, to).bills) { const k = b.party.toLowerCase(), g = m.get(k) || { party: b.party, bills: [] }; g.bills.push(b); m.set(k, g); }
    const rows = [...m.values()].map(({ party, bills }) => ({ party, open: bills.filter((b) => sen(b.left) > 0).length, ...this.age(bills, Math.min(to - 1, Date.now())) })).filter((r) => r.total || r.credit);
    const total = Object.fromEntries([...BUCKETS, 'credit', 'late', 'total'].map((k) => [k, sen(rows.reduce((n, r) => n + r[k], 0))]));
    return { rows: rows.sort((a, b) => b.late - a.late || b.total - a.total), total };
  },

  // --- pecahan laporan ---
  breakdown(rows, by) {
    const m = new Map();
    for (const r of rows) {
      const name = BY[by](r) || 'Not specified', k = name.toLowerCase(), g = m.get(k) || { name, loads: 0, receive: 0, dispatch: 0, cut: 0, mins: 0, timed: 0 };
      g.loads++; g[r.type] = r3(g[r.type] + r.net); g.cut = r3(g.cut + (r.cut || 0)); if (r.in_at) { g.mins += (r.at - r.in_at) / 6e4; g.timed++; } m.set(k, g);
    }
    const out = [...m.values()].map(({ mins, timed, ...g }) => ({ ...g, average: Math.round((g.receive + g.dispatch) / g.loads), minutes: timed ? Math.round(mins / timed) : null }));
    return ['day', 'month', 'hour'].includes(by) ? out.sort((a, b) => (a.name < b.name ? -1 : 1)) : out.sort((a, b) => b.receive + b.dispatch - a.receive - a.dispatch);
  },

  // --- portal pelanggan: satu pautan rahsia bagi setiap syarikat ---
  setPortal(id, act, user) {
    const p = this.get('SELECT id,name,portal_key FROM parties WHERE id=?', id); if (!p) throw new AppError(404, 'not_found', 'Name not found');
    const key = act === 'off' ? null : act === 'on' && p.portal_key ? p.portal_key : crypto.randomBytes(24).toString('hex');
    this.run('UPDATE parties SET portal_key=?,portal_seen=NULL,auto=0 WHERE id=?', key, id); this.audit(user.username, 'portal', null, { name: p.name, act });
    return { key };
  },
  portalParty(key) {
    const p = /^[0-9a-f]{48}$/.test(key || '') ? this.get('SELECT * FROM parties WHERE portal_key=? AND active=1', key) : null; if (!p) throw new AppError(403, 'key', 'This link is not valid any more. Ask for a new one.');
    if (!(p.portal_seen > Date.now() - 6e4)) this.run('UPDATE parties SET portal_seen=? WHERE id=?', Date.now(), p.id);
    return p;
  },
});
module.exports.BY = Object.keys(BY);
