'use strict';
// Skrin operasi: weighbridge, plat daripada kamera, had muatan, giliran, pesanan dan gambar.
let orders = [], queue = [], qday = today(), qsite = null, ostat = 'open', oq = '', readAt = 0;
const hm = (t) => new Date(t).toLocaleTimeString(LOC, { hour: 'numeric', minute: '2-digit' });
const isoDay = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const dayOf = (s) => new Date(s + 'T00:00');
const opts = (id, list) => `<datalist id="${id}">${list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
const onNames = (k) => lists[k].filter((x) => x.active).map((x) => x.name);
const nameLists = () => opts('n-party', onNames('party')) + opts('n-product', onNames('product')) + opts('n-driver', drivers.filter((d) => d.active).map((d) => d.name)) + opts('n-plate', lists.lorries.filter((l) => l.active).slice(0, 300).map((l) => l.plate));
const needLists = async () => { if (!lists.lorries.length && !lists.party.length) await loadLists(true); };
const flip = (f, name, label, on) => `<label class="check"><span>${label}</span><input type="checkbox" role="switch" name="${name}" ${on ? 'checked' : ''}></label>`;
const formOf = (f) => { const v = values(f); $$('input[type=checkbox]', f).forEach((x) => { if (x.name) v[x.name] = x.checked; }); return v; };

// ---------- skrin timbang ----------
function weighTools() {
  onPick('scale', (v) => { scaleId = +v; localStorage.setItem('scale', scaleId); keepForm(); connect(); go('weigh'); });
  if ($('#barrier')) $('#barrier').onclick = guard(async () => { await api('barrier', { scale: scaleId }); toast(L('Barrier opened')); });
  if ($('#allq')) $('#allq').onclick = () => go('queue');
  if ($('#qrows')) $('#qrows').onclick = guard(async (e) => {
    const call = e.target.closest('[data-call]'), row = e.target.closest('[data-q]');
    if (call) { await api('booking', { id: +call.dataset.call, act: 'call' }); toast(L('Called. The number is on the outdoor screen.')); return loadQueue(); }
    if (row) takePlate(queue.find((q) => q.id === +row.dataset.q).plate);
  });
}
function takePlate(plate) {
  const f = $('#work'); f.plate.value = plate; match(); f.plate.onchange?.(); paint(); openPanel();
}
const loadOrders = async () => { if (!mods.orders) return; orders = await api('orders?status=open'); orderPick(); if ($('#work') && orders.length && !$('#obox')) { const k = values($('#work')); rest(); for (const n in k) if ($('#work')[n] && n !== 'driver_off') $('#work')[n].value = k[n]; } };
async function loadQueue() {
  if (!mods.queue) return;
  queue = await api('queue?site=' + encodeURIComponent(scaleNow().site || '')); setBadge(queue.length);
  const box = $('#qrows'); if (!box) return;
  $('#qstrip').hidden = !queue.length; $('#qn').textContent = queue.length;
  sync(box, queue.slice(0, 3), (q) => q.id, (q) => `<div class="row qrow"><button type="button" class="qpick" data-q="${q.id}"><span class="qno ${q.status}">${q.no}</span><span class="mid"><b class="cut">${esc(q.plate)}</b><small class="cut">${esc([q.party || TYPE[q.type], q.product].filter(Boolean).join(', '))}</small></span></button><button type="button" class="btn sm" data-call="${q.id}">${svg('call')}${q.status === 'called' ? L('Call again') : L('Call')}</button></div>`, '');
}
function setBadge(n) { const b = $('nav [data-p=queue]'); if (!b) return; $('em', b)?.remove(); if (n) b.insertAdjacentHTML('beforeend', `<em aria-label="${L('{0} waiting', n)}">${n}</em>`); }
async function queueBadge() { if (mods.queue) setBadge((await api('queue?site=' + encodeURIComponent(scaleNow().site || ''))).length); }
const tonnes = (n) => `${(n / 1000).toLocaleString('en-MY', { maximumFractionDigits: 2 })} t`;
// Pesanan terbuka yang sepadan dengan jenis urusan. Pesanan tiket ini kekal dalam pilihan walaupun sudah ditutup.
function orderPick() {
  const box = $('#obox'), f = $('#work'); if (!box || !f) return;
  const c = mode() === 'container', cur = f.order_id.options.length ? f.order_id.value : String(picked?.order_id || ''), ty = picked?.type || type;
  const list = orders.filter((o) => c || o.type === ty);
  box.hidden = (c && !!picked) || (!list.length && !cur);
  if (c && picked) { f.order_id.disabled = true; return; }
  f.order_id.innerHTML = `<option value="">${L('No order')}</option>${list.map((o) => `<option value="${o.id}">${esc([o.no, o.product, L('{0} left', tonnes(Math.max(0, o.left)))].filter(Boolean).join(', '))}</option>`).join('')}${cur && !list.some((o) => String(o.id) === cur) && picked?.order_id === +cur ? `<option value="${cur}">${L('Current order')}</option>` : ''}`;
  f.order_id.value = [...f.order_id.options].some((o) => o.value === cur) ? cur : '';
  f.order_id.onchange = () => {
    const o = orders.find((x) => x.id === +f.order_id.value); if (!o) return;
    chose = true; if (f.party && o.party) f.party.value = o.party; if (f.product && o.product) f.product.value = o.product; paint(); nameHints();
  };
}
const doIn = (v) => `<label>${L('Weight on the DO (kg)')}<input name="do_weight" type="number" inputmode="decimal" step="any" min="0" value="${esc(v)}"></label>`;
function doDiff(w, net, limit) {
  if (!w || net == null) return null;
  const x = Math.round((net - w) * 10) / 10, pc = Math.abs(x) / w * 100;
  return { odd: pc > limit, text: x ? `${x > 0 ? '+' : '-'}${kg(Math.abs(x))} kg (${pc.toFixed(1)}%)` : L('Same') };
}
const doLine = (w, net) => { const d = doDiff(w, net, mods.doLimit); return d ? `<div><span>${L('Difference from the DO')}</span><b class="num ${d.odd ? 'amber' : ''}">${d.text}</b></div>` : ''; };
// Dipanggil setiap kali berat masuk: masalah peranti, plat daripada kamera, dan had muatan.
function extras() {
  const t = $('#trouble'), f = $('#work'); if (!t || !f?.plate) return;
  const bad = live.trouble ? TR(live.trouble) : ''; if (t.textContent !== bad) t.textContent = bad; t.hidden = !bad;
  const box = $('#plseen'), p = live.plate, now = norm(f.plate.value);
  if (p && p.at !== readAt && !now && !p.near && document.activeElement !== f.plate && !['locked', 'low'].includes(live.status)) { readAt = p.at; f.plate.value = p.text; match(); f.plate.onchange?.(); return paint(); }
  const show = p && live.status !== 'locked' && live.status !== 'low', read = `<b class="plate">${esc(p?.text)}</b>`;
  const h = !show ? '' : now === norm(p.text) ? `<p class="soft small seen">${svg('camera')}${L('Read by the camera. Please check it.')}</p>`
    : now === p.near ? '' : `<p class="note hint">${svg('camera')}<span>${L('The camera read {0}', read)}</span>${[p.near, p.text].filter(Boolean).map((x) => `<button type="button" class="btn sm" data-take="${esc(x)}">${svg('check')}${esc(x)}</button>`).join('')}</p>`;
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; $$('[data-take]', box).forEach((b) => { b.onclick = () => { readAt = p.at; f.plate.value = b.dataset.take; match(); f.plate.onchange?.(); paint(); }; }); }
  const o = $('#over'), max = findLorry(now)?.max_gross || lists.max?.[mode()], by = max && ['ready', 'moving'].includes(live.status) ? Math.round(live.value - max) : 0, text = by > 0 ? L('{0} kg over the load limit of {1} kg', kg(by), kg(max)) : '';
  if (o.textContent !== text) o.textContent = text; o.hidden = !text;
}

// ---------- giliran dan tempahan masa ----------
const QSTAT = { booked: [L('Booked'), ''], waiting: [L('Waiting'), 'wait'], called: [L('Called'), 'ok'], in: [L('On site'), 'info'], done: [L('Completed'), 'ok'], cancelled: [L('Cancelled'), 'err'] };
const qtag = (s) => `<span class="tag ${QSTAT[s][1]}">${QSTAT[s][0]}</span>`;
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3), clock = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
async function queuePage() {
  await needLists();
  if (qsite == null || !sites().includes(qsite)) qsite = scaleNow().site || '';
  const near = qday === isoDay(0) ? L('Today') : qday === isoDay(1) ? L('Tomorrow') : dm(dayOf(qday), { weekday: 'long', day: 'numeric', month: 'short' });
  const load = async (first) => {
    const r = await api(`bookings?day=${qday}&site=${encodeURIComponent(qsite)}`);
    if (page !== 'queue') return;
    if (first) {
      $('main').innerHTML = `<div class="head"><h1>${L('Queue')}</h1>${sites().length > 1 ? pick('site', sites().map((s) => [s, s || L('Main site')]), qsite, L('Branch')) : ''}<div class="acts"><button class="btn" id="book">${svg('queue')}${L('Book a time')}</button><button class="btn pri" id="came">${svg('plus')}${L('Lorry arrived')}</button></div></div>
        <section class="card body"><div class="head"><h2>${L('Waiting now')}</h2><span class="n" id="qn"></span></div><div class="qwait list" id="qwait"></div></section>
        <section class="body"><div class="head"><h2>${L('Time slots')} <small class="soft">${near}</small></h2><div class="step"><button type="button" class="btn" data-day="-1" aria-label="${L('Previous day')}">${svg('left')}</button><input type="date" id="qdate" value="${qday}" aria-label="${L('Date')}"><button type="button" class="btn" data-day="1" aria-label="${L('Next day')}">${svg('right')}</button></div></div><div class="slots list" id="slots"></div></section>`;
      $('#book').onclick = () => bookModal(); $('#came').onclick = () => bookModal(null, { arrived: true });
      onPick('site', (v) => { qsite = v; go('queue'); });
      $$('[data-day]').forEach((b) => { b.onclick = () => { const d = dayOf(qday); d.setDate(d.getDate() + +b.dataset.day); qday = d.toLocaleDateString('sv-SE'); go('queue'); }; });
      $('#qdate').onchange = (e) => { if (e.target.value) { qday = e.target.value; go('queue'); } };
      $('main').onclick = null;
    }
    queue = r.queue; $('#qn').textContent = queue.length; if (qsite === (scaleNow().site || '')) setBadge(queue.length);
    sync($('#qwait'), queue, (q) => q.id, (q) => `<div class="qcard ${q.status}"><button type="button" class="qpick" data-b="${q.id}"><span class="qno ${q.status}">${q.no}</span><span class="mid"><b class="cut">${esc(q.plate)}</b><small class="cut">${esc([q.party, q.product].filter(Boolean).join(', ') || TYPE[q.type])}</small><small>${q.status === 'called' ? L('Called at {0}', hm(q.called_at)) : L('Waiting {0}', ago(q.arrived_at))}</small></span></button><div class="acts"><button type="button" class="btn sm" data-call="${q.id}">${svg('call')}${q.status === 'called' ? L('Call again') : L('Call')}</button><button type="button" class="btn sm" data-weigh="${q.id}">${svg('weigh')}${L('Weigh')}</button></div></div>`,
      `<div class="empty full nil"><img src="lori.webp" alt=""><p>${L('No lorries waiting. Press Lorry arrived when one reaches the gate.')}</p></div>`);
    const { minutes: m, max, from, to } = r.slot, slots = [], list = r.day.filter((b) => b.status !== 'cancelled');
    for (let t = Math.floor(mins(from) / m) * m; t < mins(to); t += m) slots.push({ t, name: clock(t), end: clock(Math.min(t + m, 1440)), items: list.filter((b) => b.time && Math.floor(mins(b.time) / m) * m === t) });
    const inside = new Set(slots.flatMap((s) => s.items)), other = list.filter((b) => !inside.has(b)), past = qday === today() ? new Date().getHours() * 60 + new Date().getMinutes() : qday < today() ? 9999 : -1;
    if (other.length) slots.push({ t: 'x', items: other });
    sync($('#slots'), slots, (s) => s.t, (s) => { const over = s.t !== 'x' && s.t + m <= past, full = s.items.length >= max; return `<div class="slot ${over ? 'past' : ''} ${full && s.t !== 'x' ? 'packed' : ''}"><div class="head"><b class="num">${s.t === 'x' ? L('Without a set time') : `${s.name} – ${s.end}`}</b>${s.t === 'x' ? '' : `<small>${full ? L('Full') : `${s.items.length}/${max}`}</small>`}</div>${s.t === 'x' ? '' : `<div class="fill" aria-hidden="true">${Array.from({ length: Math.min(max, 12) }, (_, i) => `<i class="${i < s.items.length ? 'on' : ''}"></i>`).join('')}</div>`}
      <div class="plates">${s.items.map((b) => `<button type="button" class="pl ${b.status}" data-b="${b.id}">${esc(b.plate)}</button>`).join('')}${s.t === 'x' || over ? '' : `<button type="button" class="pl add" data-add="${s.name}" aria-label="${L('Book {0}', s.name)}">${svg('plus')}</button>`}</div></div>`; }, `<p class="empty full">${L('No time slots. Set the opening hours in Settings.')}</p>`);
    const all = [...r.queue, ...r.day];
    $('main').onclick = (e) => {
      const q = (k) => e.target.closest(`[data-${k}]`)?.dataset[k], call = q('call'), w = q('weigh'), add = q('add'), b = q('b');
      if (call) guard(async () => { await api('booking', { id: +call, act: 'call' }); toast(L('Called. The number is on the outdoor screen.')); await load(); })(e);
      else if (w) { const plate = queue.find((x) => x.id === +w).plate; go('weigh').then(() => takePlate(plate)); }
      else if (add) bookModal(null, { time: add }); else if (b) bookModal(all.find((x) => x.id === +b));
    };
  };
  await load(true); clearInterval(pageTimer); pageTimer = setInterval(() => load().catch(() => {}), 15000);
}
function bookModal(b, o = {}) {
  const now = !!o.arrived, open = !b || b.status === 'booked', v = b || { vehicle: 'lori', type: 'receive', day: qday < today() ? today() : qday, time: o.time || '' }, list = orders.filter((x) => x.status === 'open');
  const info = b ? `<dl>${[[L('Company'), b.party], [L('Product'), b.product], [L('Driver'), b.driver], [L('Order'), b.order_no], [L('Booked for'), `${dm(dayOf(b.day))}${b.time ? `, ${b.time}` : ''}`], [L('Arrived'), b.arrived_at && hm(b.arrived_at)], [L('Ticket'), b.ticket_no], [L('Notes'), b.notes]].filter((x) => x[1]).map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('')}</dl>` : '';
  const m = modal(b ? b.plate : now ? L('Lorry arrived') : L('Book a time'), `${b ? `<div class="head"><span class="soft">${esc([VEHICLE[b.vehicle], TYPE[b.type]].join(', '))}${b.no ? `, ${L('number {0}', b.no)}` : ''}</span>${qtag(b.status)}</div>` : ''}${info}
    ${b ? `<div class="acts">${b.status === 'booked' ? `<button class="btn pri" data-act="arrived">${svg('check')}${L('Lorry arrived')}</button>` : ''}${b.status === 'called' || b.status === 'cancelled' ? `<button class="btn" data-act="back">${svg('undo')}${b.status === 'called' ? L('Back to waiting') : L('Restore')}</button>` : ''}${['booked', 'waiting', 'called'].includes(b.status) ? `<button class="btn red" data-act="cancel">${svg('ban')}${L('Cancel')}</button>` : ''}${b.ticket_id ? `<button class="btn" id="bt">${svg('records')}${L('View ticket')}</button>` : ''}</div>` : ''}
    ${open ? `${b ? `<details><summary>${L('Change the booking')}</summary>` : ''}<form id="bf">${b ? '' : `<label>${L('Plate number')}<input class="plq" name="plate" required maxlength="20" list="n-plate" autocapitalize="characters" autocomplete="off"></label>`}${now ? '' : `<div class="grid"><label>${L('Date')}<input type="date" name="day" required min="${today()}" value="${v.day}"></label><label>${L('Time')}<input type="time" name="time" value="${v.time}"></label></div>`}
      ${seg('bt', Object.entries(TYPE), v.type)}${mods.orders && list.length ? `<label>${L('Order')}<select name="order_id"><option value="">${L('No order')}</option>${list.map((x) => `<option value="${x.id}" ${x.id === v.order_id ? 'selected' : ''}>${esc([x.no, x.party, x.product].filter(Boolean).join(', '))}</option>`).join('')}</select></label>` : ''}
      <div class="grid tight"><label class="wide">${L('Company')}<input name="party" list="n-party" maxlength="80" value="${esc(v.party || '')}"></label><label>${L('Product')}<input name="product" list="n-product" maxlength="80" value="${esc(v.product || '')}"></label><label>${L('Vehicle')}<select name="vehicle">${Object.entries(VEHICLE).map(([k, x]) => `<option value="${k}" ${v.vehicle === k ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label>${L('Driver')}<input name="driver" list="n-driver" maxlength="80" value="${esc(v.driver || '')}"></label><label class="full">${L('Notes')}<input name="notes" maxlength="240" value="${esc(v.notes || '')}"></label></div>${nameLists()}
      <button class="btn ${b ? '' : 'pri'} save">${svg(b ? 'check' : now ? 'plus' : 'queue')}${b ? L('Save') : now ? L('Add to the queue') : L('Book')}</button></form>${b ? '</details>' : ''}` : ''}`);
  let ty = v.type; $$('[data-bt]', m).forEach((x) => { x.onclick = () => { ty = x.dataset.bt; press('.modal [data-bt]', (y) => y === x); }; });
  const f = $('#bf', m), done = async (msg) => { closeModal(); toast(msg); await go(page); };
  if (f) {
    if (f.order_id) f.order_id.onchange = () => { const x = list.find((y) => y.id === +f.order_id.value); if (!x) return; f.party.value = x.party; f.product.value = x.product; $(`[data-bt=${x.type}]`, m)?.click(); };
    const send = async (body, confirm) => {
      let r;
      try { r = await api('booking', { ...body, confirm }); } catch (e) { if (e.code !== 'full') throw e; return askAgain(e, L('Book it anyway?'), () => send(body, true)); }
      if (!body.arrived) qday = r.day;
      await done(body.arrived ? L('{0} is number {1} in the queue', r.plate, r.no) : L('{0} booked', r.plate));
    };
    f.onsubmit = guard(() => send({ ...values(f), id: b?.id, plate: b?.plate || f.plate.value, type: ty, site: b ? b.site : qsite, arrived: now }));
  }
  $$('[data-act]', m).forEach((x) => { x.onclick = guard(async () => { const r = await api('booking', { id: b.id, act: x.dataset.act }); await done({ arrived: L('{0} is number {1} in the queue', r.plate, r.no), back: L('List updated'), cancel: L('{0} cancelled', r.plate) }[x.dataset.act]); }); });
  if ($('#bt', m)) $('#bt', m).onclick = guard(() => showTicket(b.ticket_id));
}

// ---------- pesanan (PO/DO) ----------
async function ordersPage() {
  await needLists();
  $('main').innerHTML = `<div class="head"><h1>${L('Orders')}</h1>${me.role === 'admin' ? `<button class="btn pri" id="oadd">${svg('plus')}${L('Add order')}</button>` : ''}</div><div class="fbar"><input type="search" id="oq" class="sq" placeholder="${L('Order number, company, product')}" aria-label="${L('Search orders')}" value="${esc(oq)}">${pick('os', [['open', L('Open')], ['closed', L('Closed')], ['', L('All')]], ostat, 'Status')}</div><div class="people list" id="olist"></div>`;
  let seq = 0, timer, list = [];
  const load = async () => {
    const my = ++seq; const r = await api(`orders?status=${ostat}&q=${encodeURIComponent(oq)}`); if (my !== seq || page !== 'orders') return; list = r;
    sync($('#olist'), list, (o) => o.id, (o) => { const p = Math.min(1, o.done / o.qty), over = o.left < 0; return `<button class="ocard" data-o="${o.id}"><span class="head"><b class="cut">${esc(o.no)}</b><span class="tag ${o.type === 'receive' ? 'info' : 'kont'}">${TYPE[o.type]}</span></span><span class="mid"><span class="cut">${esc(o.product || L('Any product'))}</span><small class="cut">${esc(o.party || L('Any company'))}</small></span><span class="obar ${over ? 'over' : p >= 1 ? 'ok' : ''}" aria-hidden="true"><i style="width:${Math.max(p * 100, 0)}%"></i></span><span class="head"><b class="num">${over ? L('{0} over', tonnes(-o.left)) : o.left ? L('{0} left', tonnes(o.left)) : L('Complete')}</b><small class="num">${L('{0} of {1}', (o.done / 1000).toLocaleString('en-MY', { maximumFractionDigits: 2 }), tonnes(o.qty))}</small></span>${o.inside || o.status === 'closed' ? `<span class="tags">${o.inside ? `<span class="tag wait">${N(o.inside, '1 lorry on site', '{0} lorries on site')}</span>` : ''}${o.status === 'closed' ? `<span class="tag">${L('Closed')}</span>` : ''}</span>` : ''}</button>`; },
      `<div class="empty full nil"><i class="dot">${svg('orders')}</i><p>${oq ? L('Nothing matches this search.') : L('No orders here. Add an order to follow how much has been delivered.')}</p></div>`);
  };
  $('#olist').onclick = guard(async (e) => { const b = e.target.closest('[data-o]'); if (b) await orderModal(+b.dataset.o); });
  onPick('os', (v) => { ostat = v; load().catch((x) => toast(x.message, true)); });
  $('#oq').oninput = (e) => { oq = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); };
  if ($('#oadd')) $('#oadd').onclick = () => orderForm();
  await load();
}
function orderForm(o) {
  const m = modal(o ? L('Edit {0}', o.no) : L('Add order'), `<form id="of"><label>${L('Order number')}<input name="no" required minlength="2" maxlength="60" autocomplete="off" placeholder="PO-2041" value="${esc(o?.no || '')}"></label>${seg('ot', Object.entries(TYPE), o?.type || 'receive')}<div class="grid tight"><label>${L('Company')}<input name="party" list="n-party" maxlength="80" value="${esc(o?.party || '')}"></label><label>${L('Product')}<input name="product" list="n-product" maxlength="80" value="${esc(o?.product || '')}"></label><label>${L('Quantity (tonnes)')}<input name="t" type="number" inputmode="decimal" step="any" min="0.001" required value="${o ? o.qty / 1000 : ''}"></label><label>${L('Price per tonne ({0})', esc(mods.cur))}<input name="price" type="number" inputmode="decimal" step="any" min="0" value="${esc(o?.price ?? '')}"><small>${L('Leave blank to use the price list')}</small></label><label class="full">${L('Notes')}<input name="notes" maxlength="240" value="${esc(o?.notes || '')}"></label></div>${nameLists()}<button class="btn pri save">${svg(o ? 'check' : 'plus')}${o ? L('Save') : L('Add order')}</button></form>`);
  let ty = o?.type || 'receive'; $$('[data-ot]', m).forEach((x) => { x.onclick = () => { ty = x.dataset.ot; press('.modal [data-ot]', (y) => y === x); }; });
  $('#of', m).onsubmit = guard(async (e) => { const { t, ...v } = values(e.target); await api('order', { ...v, id: o?.id, type: ty, qty: Math.round(t * 1e6) / 1000 }); closeModal(); toast(L('List updated')); await go('orders'); });
}
async function orderModal(id) {
  const o = await api('order?id=' + id), admin = me.role === 'admin', d = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  const m = modal(o.no, `<div class="calc"><div><span class="soft small">${L('Ordered')}</span><b class="num">${tonnes(o.qty)}</b></div><div><span class="soft small">${o.type === 'receive' ? L('Received') : L('Dispatched')}</span><b class="num">${tonnes(o.done)}</b></div><div><span class="soft small">${o.left < 0 ? L('Over') : L('Balance')}</span><b class="num ${o.left < 0 ? 'amber' : ''}">${tonnes(Math.abs(o.left))}</b></div></div>
    <dl>${d(L('Purpose'), TYPE[o.type])}${d(L('Company'), esc(o.party))}${d(L('Product'), esc(o.product))}${d(L('Price per tonne'), o.price != null && cash(o.price))}${d(L('Notes'), esc(o.notes))}</dl>
    ${admin ? `<div class="acts">${o.tickets.length ? '' : `<button class="btn red" id="odel">${svg('trash')}${L('Delete')}</button>`}<button class="btn" id="oend">${svg(o.status === 'open' ? 'check' : 'undo')}${o.status === 'open' ? L('Close order') : L('Reopen')}</button><button class="btn pri" id="oedit">${svg('fix')}${L('Edit')}</button></div>` : ''}
    <div class="body"><h3>${L('Loads')}</h3><div class="trucks">${o.tickets.map((t) => `<button class="row" data-tk="${t.id}"><b class="cut">${esc(t.plate)}</b><b class="r num">${t.net == null ? tag(t.status) : kg(t.net) + ' kg'}</b><span class="small soft cut">${esc(t.ticket_no)}</span><span class="r small soft">${when(t.out_at || t.in_at)}</span></button>`).join('') || `<p class="empty">${L('No tickets yet. Choose this order when a lorry is weighed in.')}</p>`}</div></div>`);
  $$('[data-tk]', m).forEach((b) => { b.onclick = guard(() => showTicket(+b.dataset.tk)); });
  if (!admin) return;
  const send = async (x) => { await api('order', { id, ...x }); closeModal(); toast(L('List updated')); await go(page); };
  if ($('#odel', m)) $('#odel', m).onclick = guard(() => send({ remove: true }));
  $('#oend', m).onclick = guard(() => send({ status: o.status === 'open' ? 'closed' : 'open' }));
  $('#oedit', m).onclick = () => orderForm(o);
}
const editOrder = (t) => (!mods.orders || (!orders.length && !t.order_id) ? '' : `<label class="full">${L('Order')}<select name="order_id"><option value="">${L('No order')}</option>${orders.filter((o) => t.vehicle === 'container' || o.type === t.type || o.id === t.order_id).map((o) => `<option value="${o.id}" ${o.id === t.order_id ? 'selected' : ''}>${esc([o.no, o.product].filter(Boolean).join(', '))}</option>`).join('')}${t.order_id && !orders.some((o) => o.id === t.order_id) ? `<option value="${t.order_id}" selected>${esc(t.order_no)}</option>` : ''}</select></label>`);
function orderLines(t, d) {
  const x = doDiff(t.do_weight, rawOf(t), t.do_limit);
  return d(L('Order'), esc(t.order_no)) + d(L('DO number'), esc(t.do_no)) + d(L('Weight on the DO'), t.do_weight && `<b class="num">${kg(t.do_weight)} kg</b>${x ? `<br><span class="small num ${x.odd ? 'amber' : 'soft'}">${L('Difference')} ${x.text}</span>` : ''}`);
}

// ---------- gambar ----------
const stageName = (s) => (s === 'in' ? L('Weigh in') : s === 'out' ? L('Weigh out') : L('Weighing {0}', s));
const gallery = (t) => (t.photos.length ? `<div class="body"><h3>${L('Pictures')}</h3><div class="shots">${t.photos.map((p, i) => `<button type="button" data-ph="${i}"><img src="/api/photo?id=${p.id}" loading="lazy" alt="${esc(`${stageName(p.stage)}, ${p.camera}`)}"><small>${esc(stageName(p.stage))}, ${esc(p.camera)}</small></button>`).join('')}</div></div>` : '');
function photoClicks(m, t) {
  $$('[data-ph]', m).forEach((b) => { b.onclick = () => {
    const p = t.photos[+b.dataset.ph], n = modal(`${t.plate}: ${stageName(p.stage)}`, `<img class="big-shot" src="/api/photo?id=${p.id}" alt="${esc(p.camera)}"><p class="soft small">${esc(p.camera)}, ${full(p.at)}</p><button class="btn" id="pback">${svg('back')}${L('Back to the ticket')}</button>`);
    $('#pback', n).onclick = guard(() => showTicket(t.id));
  }; });
}

// ---------- sejarah ----------
Object.assign(FIELD, { regNo: L('Registration number'), phone: L('Phone'), email: 'Email', bank: L('Payment details'), currency: L('Currency'), taxName: L('Tax name'), taxRate: L('Tax rate (%)'), dueDays: L('Payment days'), limitLori: L('Lorry limit (kg)'), limitTank: L('Tanker limit (kg)'), limitContainer: L('Trailer limit (kg)'), overAdmin: L('Only an admin can release an overloaded lorry'), doLimit: L('DO difference warning (%)'),
  modQueue: L('Queue and bookings'), modOrders: L('Orders (PO/DO)'), modInvoices: L('Prices and invoices'), slotMinutes: L('Slot length (minutes)'), slotMax: L('Lorries in each slot'), slotFrom: L('Open from'), slotTo: L('Until'), photoDays: L('Keep pictures for (days)'), plateUrl: L('Plate reader address'), plateToken: L('Plate reader token'),
  smtpHost: L('Mail server'), smtpPort: 'Port', smtpUser: 'Username', smtpPass: 'Password', mailFrom: L('Send from'), mailSlips: L('Email slips to companies'), reportTo: L('Send the daily report to'), reportTime: L('Report time'), reportLang: L('Report language'), hookUrl: L('Webhook address'), hookSecret: L('Signing secret'),
  hubRole: L('Several sites'), hubUrl: L('Head office address'), hubKey: L('Site key'), hubLists: L('Send companies, products and prices to the sites'), cloudPhotos: L('Copy camera pictures too'), mi: 'MyInvois', miId: 'Client ID', miSecret: 'Client Secret', miAuto: L('Send each invoice as soon as it is issued'), miBig: L('Combine sales above RM10,000 too'), miTaxType: L('Tax type'), miClass: L('Classification code'), coTin: 'TIN', coBrn: L('Registration number'), coSst: L('SST number'), coMsic: L('MSIC code'), coActivity: L('Business activity'), coCity: L('City'), coPost: L('Postcode'), coState: L('State'),
  cloud: L('Backup location'), cloudFolder: L('Folder'), cloudUrl: L('Storage address'), cloudBucket: 'Bucket', cloudRegion: 'Region', cloudPath: L('Path'), cloudUser: L('Key ID or username'), cloudPass: L('Secret key or password'), backupPass: L('Backup password'),
  name: L('Name'), site: L('Branch'), prefix: L('Ticket prefix'), active: L('Active'), cameras: L('Cameras'), no: L('Order number'), qty: L('Quantity (kg)'), price: L('Price per tonne'), notes: L('Notes'), since: L('From date') });
const moreLog = (d, listed) => ({
  einvoice: () => [{ send: L('Sent to MyInvois: {0}', d.name), valid: L('Valid at LHDN: {0}', d.name), invalid: L('Not accepted by MyInvois: {0}', d.name), cancelled: L('Cancelled at LHDN: {0}', d.name) }[d.act]],
  site: () => [d.add ? L('Site added: {0}', d.name) : d.remove ? L('Site removed: {0}', d.name) : L('Site updated: {0}', d.name), d.key && !d.add ? L('New key') : ''], photos: () => [L('Pictures brought back from the backup'), L('{0} pictures', kg(d.count))],
  order: () => [d.status ? (d.status === 'closed' ? L('Order closed: {0}', d.name) : L('Order reopened: {0}', d.name)) : listed(L('Order added: {0}', d.name), L('Order updated: {0}', d.name), L('Order deleted: {0}', d.name))],
  booking: () => [{ add: L('Booked: {0}', d.name), edit: L('Booking changed: {0}', d.name), arrived: L('Joined the queue: {0}', d.name), call: L('Called: {0}', d.name), back: L('Back in the list: {0}', d.name), cancel: L('Booking cancelled: {0}', d.name) }[d.act], d.time && d.time.replace(/^(\d{4}-\d\d-\d\d)/, (x) => dm(dayOf(x)))],
  scale: () => [d.add ? L('Weighbridge added: {0}', d.name) : L('Weighbridge updated: {0}', d.name), d.io ? L('Lights and barrier') : '', d.key ? L('New link made') : ''],
  barrier: () => [L('Barrier opened: {0}', d.name)], api_key: () => [d.remove ? L('API key removed: {0}', d.name) : L('API key added: {0}', d.name)],
  price: () => [listed(L('Price added: {0}', d.name), L('Price updated: {0}', d.name), L('Price deleted: {0}', d.name)), cash(d.price)],
  invoice: () => [{ issued: L('Invoice issued: {0}', d.name), paid: L('Invoice paid: {0}', d.name), unpaid: L('Marked unpaid: {0}', d.name), void: L('Voided: {0}', d.name), credit: L('Credit note {0} for {1}', d.name, d.of), debit: L('Debit note {0} for {1}', d.name, d.of), refund: L('Refund note {0} for {1}', d.name, d.of), combined: L('Combined invoice issued: {0}', d.name) }[d.act], d.total != null ? cash(d.total) : '', d.reason],
  payment: () => [d.cancel ? L('Payment cancelled: {0}', d.name) : L('Payment recorded: {0}', d.name), d.of, d.amount != null ? cash(d.amount) : '', PAY[d.method], d.reason],
  send: () => [L('Emailed: {0}', d.name || L('Weighing slip')), d.to],
});
