'use strict';
// Laluan bagi penyata, umur hutang, eksport akaun, laporan Excel, portal pelanggan, kiosk dan WhatsApp.
const docs = require('./docs'), send = require('./send'), books = require('./books'), wa = require('./whatsapp');
const { BY } = require('./accounts'), { xlsx, TYPE } = require('./xlsx');
const { reason } = require('./web');
const makeKiosk = require('./kiosk');
const I18N = require('../public/lang');

module.exports = (ctx) => {
  const { store, AppError, need, text, nameText, numberIn, dayStart } = ctx, cfg = () => ctx.config, kiosk = makeKiosk(ctx);
  const id = (v, what) => numberIn(v, 1, 1e12, what, true), oneOf = (v, list, label) => { need(list.includes(v), `${label} is not valid`); return v; }, langOf = (q) => (q.get('lang') === 'ms' ? 'ms' : 'en');
  const span = (q) => { const p = { from: dayStart(q.get('from')), to: dayStart(q.get('to'), 1) }; need(p.to > p.from && p.to - p.from <= 1100 * 864e5, 'The date is not valid'); return p; };
  const side = (v) => oneOf(v || 'dispatch', ['dispatch', 'receive'], 'Purpose');
  const stated = (q) => { const f = { type: side(q.get('type')), party: nameText(q.get('party')), ...span(q) }; need(f.party, 'Choose a company'); return f; };
  const safeName = (s) => s.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'company', day = (t) => new Date(t).toLocaleDateString('sv-SE');
  const excel = (name, sheets) => ({ raw: xlsx(sheets), type: TYPE, name, save: true });
  const outside = async (fn, what) => { try { return await fn(); } catch (e) { if (e instanceof AppError) throw e; throw new AppError(502, 'outside', what ? `${what}: ${reason(e)}` : reason(e)); } };
  const kindOf = { inv: 'Invoice', dn: 'Debit note', cn: 'Credit note', rn: 'Refund note', pay: 'Payment' };
  const scaleName = (at, ids) => (!ids ? '' : at.startsWith('site:') ? at.slice(5) : store.scale(ids[0]).name);

  function reportBook(q) {
    const { L, TR } = I18N.make(q.get('lang')), p = span(q), at = text(q.get('at'), 60), ids = store.scaleIds(at), rows = store.goods({ ...p, ids }), c = cfg(), sum = (k) => rows.filter((r) => r.type === k).reduce((a, r) => a + r.net, 0);
    const title = `${c.company}, ${L('Weighing report')}`, notes = [[`${q.get('from')} – ${q.get('to')}`, scaleName(at, ids)].filter(Boolean).join(', ')];
    const by = (k, name, label) => ({ name, title: name, notes, cols: [{ label, total: L('Total') }, { label: L('Loads'), kind: 'num', sum: 1 }, { label: L('Received (kg)'), kind: 'num', sum: 1 }, { label: L('Dispatched (kg)'), kind: 'num', sum: 1 }, { label: L('Deducted (kg)'), kind: 'num', sum: 1 }, { label: L('Average load (kg)'), kind: 'num' }, { label: L('Average minutes on site'), kind: 'num' }], rows: store.breakdown(rows, k).map((g) => [TR(g.name), g.loads, g.receive, g.dispatch, g.cut, g.average, g.minutes]) });
    return excel(`report-${q.get('from')}-${q.get('to')}.xlsx`, [
      { name: L('Summary'), title, notes, cols: [{ label: L('Item') }, { label: L('Total'), kind: 'num' }], rows: [[L('Received (kg)'), sum('receive')], [L('Dispatched (kg)'), sum('dispatch')], [L('Loads'), rows.length], [L('Deducted (kg)'), rows.reduce((a, r) => a + (r.cut || 0), 0)]] },
      by('day', L('By day'), L('Date')), by('product', L('By product'), L('Product')), by('party', L('By company'), L('Company')), by('plate', L('By lorry'), L('Plate')), by('driver', L('By driver'), L('Driver')), by('hour', L('By hour'), L('Time out')),
      { name: L('Loads'), cols: [{ label: L('Time out'), kind: 'time', total: L('Total') }, { label: L('Ticket no.') }, { label: L('Plate') }, { label: L('Purpose') }, { label: L('Company') }, { label: L('Product') }, { label: L('Container') }, { label: L('Driver') }, { label: L('Gross (kg)'), kind: 'num' }, { label: L('Tare (kg)'), kind: 'num' }, { label: L('Deducted (kg)'), kind: 'num', sum: 1 }, { label: L('Net (kg)'), kind: 'num', sum: 1 }], rows: rows.map((r) => [r.at, r.ticket_no, r.plate, L(r.type === 'receive' ? 'Delivery' : 'Collection'), r.party, r.product, r.unit, r.driver, r.gross, r.tare, r.cut, r.net]) },
    ]);
  }
  function statementBook(q) {
    const { L } = I18N.make(q.get('lang')), s = store.statement(stated(q)), notes = [s.party, `${q.get('from')} – ${q.get('to')}`];
    return excel(`statement-${safeName(s.party)}-${q.get('to')}.xlsx`, [{ name: L('Statement'), title: `${cfg().company}, ${L('Statement of account')}`, notes, cols: [{ label: L('Date'), kind: 'date' }, { label: L('Document') }, { label: L('Number') }, { label: L('Details') }, { label: L('Charges'), kind: 'money' }, { label: L('Payments and credits'), kind: 'money' }, { label: L('Balance'), kind: 'money' }],
      rows: [[s.from, L('Opening balance'), '', '', null, null, s.opening], ...s.rows.map((r) => [r.at, L(kindOf[r.kind]), r.no, r.note || '', r.debit || null, r.credit || null, r.balance]), [s.as_of, L('Closing balance'), '', '', s.debit, s.credit, s.closing]] }]);
  }
  function ageingBook(q) {
    const { L } = I18N.make(q.get('lang')), type = side(q.get('type')), a = store.ageing(type, q.get('to') ? dayStart(q.get('to'), 1) : undefined), k = ['current', 'd30', 'd60', 'd90', 'over', 'credit', 'total'];
    return excel(`ageing-${day(Date.now())}.xlsx`, [{ name: L('Balances'), title: `${cfg().company}, ${type === 'dispatch' ? L('Customers owe you') : L('You owe suppliers')}`, notes: [q.get('to') || day(Date.now())], cols: [{ label: L('Company'), total: L('Total') }, ...[L('Not due'), L('1 to 30 days'), L('31 to 60 days'), L('61 to 90 days'), L('Over 90 days'), L('Unused credit'), L('Total')].map((label) => ({ label, kind: 'money', sum: 1 }))], rows: a.rows.map((r) => [r.party, ...k.map((x) => r[x] || null)]) }]);
  }
  const bookOf = (q) => ({ app: oneOf(q.get('app') || cfg().accApp, books.APPS, 'Accounting system'), type: side(q.get('type')), ...span(q) });

  // Portal: hanya rekod syarikat pemilik pautan. Setiap permintaan disemak semula mengikut nama syarikat itu.
  const mine = (a, b) => (a || '').toLowerCase() === b.name.toLowerCase();
  function portal(q) {
    const p = store.portalParty(q.get('key')), c = cfg(), f = span(q), money = c.modInvoices, rows = store.goods(f).filter((r) => mine(r.party, p)), own = new Set(store.all('SELECT id FROM tickets WHERE party=? COLLATE NOCASE', p.name).map((t) => t.id));
    const sum = (k) => rows.filter((r) => r.type === k).reduce((a, r) => a + r.net, 0);
    const inside = store.all("SELECT plate,in_at,product FROM tickets WHERE status='open' AND party=? COLLATE NOCASE ORDER BY in_at", p.name);
    const bills = (type) => { const { bills } = store.moves(type, p.name, Date.now() + 1); return { ageing: store.age(bills, Date.now()), any: bills.length > 0, bills: bills.reverse().slice(0, 200).map((b) => ({ id: b.id, no: b.no, doc: b.doc, at: b.at, due: b.due, total: b.total, left: Math.max(0, Math.round(b.left * 100) / 100) })) }; };
    return { company: c.company, phone: c.phone, email: c.email, currency: c.currency, party: p.name, inside, received: sum('receive'), dispatched: sum('dispatch'), count: rows.length,
      loads: rows.reverse().slice(0, 500).map((r) => ({ id: own.has(r.id) ? r.id : null, ticket_no: r.ticket_no, plate: r.plate, type: r.type, product: r.product, unit: r.unit, at: r.at, net: r.net, cut: r.cut })),
      orders: c.modOrders ? store.orders('open').filter((o) => mine(o.party, p)).map((o) => ({ no: o.no, type: o.type, product: o.product, qty: o.qty, done: o.done, left: o.left })) : [], money: money ? { sale: bills('dispatch'), buy: bills('receive') } : null };
  }
  function portalPdf(q) {
    const p = store.portalParty(q.get('key')), k = oneOf(q.get('kind'), ['slip', 'invoice', 'statement'], 'Document'), lang = langOf(q), no = () => { throw new AppError(404, 'not_found', 'Not found'); };
    if (k === 'slip') { const n = id(q.get('id'), 'Ticket'), t = store.ticket(n); if (!mine(t.party, p) || t.status !== 'closed') no(); return { raw: send.slipOf(store, n, cfg(), lang).pdf, type: 'application/pdf', name: `${t.ticket_no}.pdf` }; }
    if (!cfg().modInvoices) no();
    if (k === 'invoice') { const v = store.invoice(id(q.get('id'), 'Invoice')); if (!mine(v.party, p) || v.status === 'void' || v.doc === 'con') no(); return { raw: docs.invoice(v, cfg(), lang), type: 'application/pdf', name: `${v.no}.pdf` }; }
    const s = store.statement({ type: side(q.get('type')), party: p.name, ...span(q) }); return { raw: docs.statement(s, cfg(), lang), type: 'application/pdf', name: `statement-${q.get('to')}.pdf` };
  }

  const routes = {
    // --- laporan ---
    'GET /api/breakdown': { fn: ({ q }) => { const rows = store.goods({ ...span(q), ids: store.scaleIds(q.get('at')) }), sum = (k) => rows.filter((r) => r.type === k).reduce((a, r) => a + r.net, 0); return { rows: store.breakdown(rows, oneOf(q.get('by'), BY, 'Group')), loads: rows.length, receive: sum('receive'), dispatch: sum('dispatch') }; } },
    'GET /api/export-report': { fn: ({ q }) => reportBook(q) },
    // --- penyata ---
    'GET /api/billing': { can: 'money', fn: () => { const c = cfg(); return { dueDays: c.dueDays, taxName: c.taxName, taxRate: c.taxRate }; } },
    'GET /api/ageing': { can: 'money', fn: ({ q }) => store.ageing(side(q.get('type'))) },
    'GET /api/statement': { can: 'money', fn: ({ q }) => store.statement(stated(q)) },
    'GET /api/pdf-statement': { can: 'money', fn: ({ q }) => { const s = store.statement(stated(q)); return { raw: docs.statement(s, cfg(), langOf(q)), type: 'application/pdf', name: `statement-${safeName(s.party)}-${q.get('to')}.pdf` }; } },
    'GET /api/export-statement': { can: 'money', fn: ({ q }) => statementBook(q) },
    'GET /api/export-ageing': { can: 'money', fn: ({ q }) => ageingBook(q) },
    // --- eksport ke sistem perakaunan ---
    'GET /api/books': { can: 'money', fn: ({ q }) => { const c = cfg(), f = bookOf(q); return { ...books.check(store, c, f), app: f.app, set: { accSales: c.accSales, accPurchase: c.accPurchase, accTax: c.accTax, accNoTax: c.accNoTax } }; } },
    'GET /api/export-books': { can: 'money', fn: ({ q, user }) => {
      const f = bookOf(q), sheets = books.build(store, cfg(), f), name = `${f.app}-${f.type === 'dispatch' ? 'sales' : 'purchases'}-${q.get('from')}-${q.get('to')}`; store.audit(user.username, 'export', null, { name: f.app });
      if (books.CSV.includes(f.app)) return { raw: Buffer.from(books.toCsv(sheets[0])), type: 'text/csv; charset=utf-8', name: `${name}.csv`, save: true };
      if (f.app === 'other') { const { L } = I18N.make(q.get('lang')); for (const s of sheets) { s.cols = s.cols.map((c) => ({ ...c, label: L(c.label) })); s.rows = s.rows.map((r) => r.map((v, i) => (i === 1 ? L(v) : v))); } }
      return excel(`${name}.xlsx`, sheets);
    } },
    'POST /api/books': { can: 'money', fn: ({ body, user }) => {
      const set = {}; for (const k of ['accSales', 'accPurchase', 'accTax', 'accNoTax']) if (body[k] !== undefined) set[k] = text(body[k], 30);
      if (body.accApp) set.accApp = oneOf(body.accApp, books.APPS, 'Accounting system');
      if (body.codes) { need(Array.isArray(body.codes) && body.codes.length <= 2000, 'The list is not valid'); store.tx(() => { for (const x of body.codes) store.run('UPDATE parties SET acc_code=?,auto=0 WHERE name=?', text(x?.code, 30), nameText(x?.party)); }); }
      if (Object.keys(set).length) ctx.saveConfig(set, user); return { ok: true };
    } },
    // --- portal pelanggan ---
    'POST /api/portal-link': { can: 'money', fn: ({ body, user }) => store.setPortal(id(body.id, 'Name'), oneOf(body.act, ['on', 'renew', 'off'], 'Action'), user) },
    'GET /api/portal': { open: true, fn: ({ q }) => portal(q) },
    'GET /api/portal-pdf': { open: true, fn: ({ q }) => portalPdf(q) },
    // --- kiosk pemandu ---
    'GET /api/kiosk': { open: true, fn: ({ q }) => ({ ...kiosk.info(q.get('key')), company: cfg().company }) },
    'POST /api/kiosk': { open: true, fn: ({ body }) => kiosk.act(body) },
    // --- WhatsApp ---
    'GET /api/wa': { can: 'system', fn: () => ({ templates: wa.TEMPLATES }) },
    'POST /api/wa-test': { can: 'system', fn: () => outside(() => wa.check(cfg(), ctx.waHost)) },
  };
  return { routes };
};
