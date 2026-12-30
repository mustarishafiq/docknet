'use strict';
// Kiosk pemandu: skrin sentuh di weighbridge. Hanya lori biasa dan tanker yang tiada masalah; selebihnya diserahkan kepada operator.
const USER = { username: 'kiosk', name: 'Kiosk', role: 'operator' };
module.exports = (ctx) => {
  const { store, units, AppError, need, nameText, plateText, text, capture, hold, saved, suggest } = ctx, SEE = 'Please see the operator';
  const unitOf = (key) => { const u = [...units.values()].find((x) => x.row.kiosk && x.row.kiosk_key === key); if (!u) throw new AppError(403, 'key', 'The key is not valid'); return u; };
  const stop = (why) => ({ see: why || SEE });
  function look(plate) {
    need(/^[A-Z0-9-]{2,}$/.test(plate), 'Enter a valid plate number');
    const t = store.get("SELECT * FROM tickets WHERE plate=? AND status='open'", plate), s = t ? null : suggest(plate);
    if ((t || s)?.vehicle === 'container') return stop('Trailers are weighed by the operator');
    if (t) return { mode: 'out', plate, ticket_no: t.ticket_no, type: t.type, party: t.party, product: t.product, driver: t.driver, in_weight: t.in_weight, in_at: t.in_at };
    return { mode: 'in', plate, known: !!s, vehicle: s?.vehicle || 'lori', type: s?.type || 'receive', party: s?.party || '', product: s?.product || '', driver: s?.driver || '', order_id: s?.order_id || null };
  }
  function act(body) {
    if (body.act === 'party') { unitOf(body.key); const q = nameText(body.q).toLowerCase(); return { names: q.length < 2 ? [] : store.names('party').filter((p) => p.active && p.name.toLowerCase().split(/\s+/).some((_, i, a) => a.slice(i).join(' ').startsWith(q))).slice(0, 4).map((p) => p.name) }; }
    const u = unitOf(body.key), plate = plateText(body.plate), found = look(plate); if (body.act === 'look' || found.see) return found;
    const w = capture({ scale: u.id, seen: body.seen }, USER), driver = nameText(body.driver), off = u.row.kiosk === 2;
    try {
      if (found.mode === 'out') { const t = saved(w, store.weighOut(store.get("SELECT id FROM tickets WHERE plate=? AND status='open'", plate).id, { do_no: '', remarks: '', driver, driver_off: off }, w, USER, false, hold(w)), 'out'); return { done: 'out', ticket_no: t.ticket_no, plate, party: t.party, product: t.product, gross: t.gross, tare: t.tare, cut: t.cut, net: t.net, in_at: t.in_at, out_at: t.out_at }; }
      need(['receive', 'dispatch'].includes(body.type), 'Choose delivery or collection'); const product = nameText(body.product), party = nameText(body.party); need(party.length >= 2, 'Enter the company name'); need(product, 'Choose a product');
      const t = saved(w, store.weighIn({ vehicle: found.vehicle, type: body.type, plate, party, product, driver, do_no: text(body.do_no), remarks: '', driver_off: off, ...(found.order_id && body.type === found.type ? { order_id: found.order_id } : {}) }, w, USER, hold(w), false), 'in');
      return { done: 'in', ticket_no: t.ticket_no, plate, party: t.party, product: t.product, in_weight: t.in_weight, in_at: t.in_at };
    } catch (e) { if (e instanceof AppError && e.status === 409) return stop(e.code === 'heavy' || e.code === 'heavy_stop' ? 'The lorry is over its load limit. Please see the operator.' : SEE); throw e; } // amaran perlu keputusan manusia
  }
  const info = (key) => { const u = unitOf(key); return { name: u.row.name, outside: u.row.kiosk === 2, products: store.names('product').filter((p) => p.active).slice(0, 12).map((p) => p.name) }; };
  return { act, info };
};
