'use strict';
// Potongan berat, timbang sekali, bayaran invois dan tarikh tamat.
ICON.less = '<circle cx="12" cy="12" r="8.500"/><path d="M8 12h8"/>';
ICON.date = '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 14.500l2 2 4-4"/>';
const num = (v) => +v || 0;
const mdate = (s) => dm(dayOf(s), { dateStyle: 'medium' });

// ---------- potongan ----------
const cutIn = (c = {}) => `<div class="grid tight"><label>${L('Deduction (%)')}<input name="cut_pct" type="number" inputmode="decimal" step="any" min="0" max="90" value="${esc(c.cut_pct ?? '')}"></label><label>${L('Deduction (kg)')}<input name="cut_kg" type="number" inputmode="decimal" step="any" min="0" max="100000" value="${esc(c.cut_kg ?? '')}"></label><label class="full">${L('Reason for the deduction')}<input name="cut_why" list="l-cut" maxlength="80" value="${esc(c.cut_why || '')}" placeholder="${L('Example: moisture')}"></label></div><datalist id="l-cut">${[L('Moisture'), L('Dirt'), L('Packaging'), L('Damaged goods')].map((x) => `<option value="${x}">`).join('')}</datalist>`;
const cutOf = (raw, f) => { const p = num(f?.cut_pct?.value), k = num(f?.cut_kg?.value); return raw > 0 && (p || k) ? Math.round(k + (raw - k) * p / 100) : 0; }; // sama seperti di server: kg dahulu, kemudian peratus
const cutText = (x) => [[x.cut_kg && `${kg(x.cut_kg)} kg`, x.cut_pct && `${kg(x.cut_pct)}%`].filter(Boolean).join(' + '), x.cut_why].filter(Boolean).join(', ');
const calcLine = (k, x) => `<div><span>${k}</span><b class="num">${x}</b></div>`;
const cutLines = (raw, cut) => (cut ? calcLine(L('Before deduction'), kg(raw) + ' kg') + calcLine(L('Deduction'), `-${kg(cut)} kg`) + (cut >= raw ? `<p class="note err">${L('The deduction must be less than the net weight')}</p>` : '') : '');
const less = (raw, cut) => (raw == null ? null : cut >= raw && cut ? null : Math.round((raw - cut) * 1000) / 1000);
let cutKey = '', cutMine = false; // potongan biasa produk diisi sendiri, sehingga operator mengubahnya
function cutFill() {
  const f = $('#work'); if (!f?.cut_pct) return;
  const name = (picked?.product ?? f.product?.value ?? '').trim().toLowerCase(), key = name + lists.product.length; if (cutMine || key === cutKey) return;
  cutKey = key; const p = lists.product.find((x) => x.name.toLowerCase() === name);
  f.cut_pct.value = p?.cut_pct ?? ''; f.cut_why.value = p?.cut_pct ? p.cut_why : ''; f.cut_kg.value = '';
  const d = $('#cutbox'); if (p?.cut_pct && d) d.open = true;
}
function cutWire() { cutKey = ''; cutMine = false; const f = $('#work'); for (const k of ['cut_pct', 'cut_kg', 'cut_why']) if (f[k]) f[k].oninput = () => { cutMine = true; paint(); }; }
// x: { ticket | box, name, raw, cut_pct, cut_kg, cut_why, why, back }
function deductModal(x) {
  const m = modal(L('Deduction'), `<p><b class="nb">${esc(x.name)}</b><br><span class="soft">${L('Taken off the net weight. Clear both boxes to remove it.')}</span></p><form>${cutIn(x)}${x.why ? `<label>${L('Why is it changed?')}<input name="reason" required minlength="5" maxlength="200" placeholder="${L('Example: lab result came later')}"></label>` : ''}<div class="lines sum"></div><div class="acts"><button type="button" class="btn" id="dback">${svg('back')}${L('Go back')}</button><button class="btn pri">${svg('check')}${L('Save')}</button></div></form>`);
  const f = $('form', m), draw = () => { const cut = cutOf(x.raw, f), bad = cut && cut >= x.raw; $('.sum', m).innerHTML = x.raw == null ? `<p class="soft small">${L('It is taken off once the net weight is known.')}</p>` : (bad ? cutLines(x.raw, cut) : calcLine(L('Before deduction'), kg(x.raw) + ' kg') + calcLine(L('Deduction'), cut ? `-${kg(cut)} kg` : L('None')) + calcLine(L('Net weight'), `${kg(less(x.raw, cut))} kg`)); $('.btn.pri', f).disabled = bad; };
  f.oninput = draw; draw(); $('#dback', m).onclick = x.back;
  f.onsubmit = guard(async (e) => { await api('deduct', { ...(x.box ? { box: x.box } : { id: x.ticket }), ...values(f) }); await ticked(e.submitter); toast(L('Deduction saved')); if (page !== 'weigh') await go(page); await x.done(); });
}
const rawOf = (x) => (x.net == null ? null : Math.round((x.net + (x.cut || 0)) * 1000) / 1000);
function deductTicket(t) {
  const again = () => showTicket(t.id).catch((e) => toast(e.message, true)), full = t.vehicle === 'container' ? t.boxes.filter((b) => b.net != null) : [];
  const open = (b, back) => deductModal({ ...(b ? { box: b.id, name: b.number } : { ticket: t.id, name: `${t.plate}, ${t.ticket_no}` }), raw: rawOf(b || t), ...(({ cut_pct, cut_kg, cut_why }) => ({ cut_pct, cut_kg, cut_why }))(b || t), why: !b || b.status === 'out', back, done: again });
  if (t.vehicle !== 'container') return open(null, again);
  if (full.length === 1) return open(full[0], again);
  const list = () => { const m = modal(L('Deduction'), `<p class="soft">${L('Choose the container.')}</p><div class="trucks">${full.map((b, i) => `<button type="button" class="row inv" data-c="${i}"><i class="dot">${svg('yard')}</i><span class="mid"><b class="cut">${esc(b.number)}</b><small class="cut">${esc(b.product)}</small></span><span class="r"><b class="num">${kg(b.net)} kg</b>${b.cut ? `<small class="num">-${kg(b.cut)} kg</small>` : ''}</span></button>`).join('')}</div>`); $$('[data-c]', m).forEach((x) => { x.onclick = () => open(full[+x.dataset.c], list); }); };
  list();
}
const canCut = (t) => me.role === 'admin' && t.status === 'closed' && (t.vehicle !== 'container' || t.boxes.some((b) => b.net != null));

// ---------- timbang sekali ----------
const onceBox = () => `<div id="once" class="body" hidden>${flip(0, 'once', `<b>${L('Weigh once only')}</b><small id="oncesay"></small>`)}</div><p id="onceold" class="soft small" hidden></p>`;
const cutBox = () => `<details id="cutbox"><summary>${L('Moisture, dirt or packaging')}</summary>${cutIn()}</details>`;
const onceOn = () => { const f = $('#work'); return !picked && !!f?.once?.checked && !$('#once').hidden; };
function oncePaint() {
  const box = $('#once'), f = $('#work'); if (!box || picked) return;
  const l = findLorry(norm(f.plate.value)), k = l?.active && l.vehicle === vehicle ? l.known : null, old = $('#onceold'), day = k && dm(k.at, { dateStyle: 'medium' });
  box.hidden = !k || k.old; if (box.hidden) { f.once.checked = false; $('#onceon').hidden = true; if (!$('#net').hidden && mode() !== 'container') showNet(null); }
  old.hidden = !k?.old; const o = k?.old ? L('Its empty weight was last recorded on {0}, so weigh it in and out this time.', day) : ''; if (old.textContent !== o) old.textContent = o;
  if (box.hidden) return;
  const say = `${L('Empty weight {0} kg, recorded {1}.', kg(k.weight), day)} ${type === 'receive' ? L('It does not need to come back empty.') : L('Weigh it loaded, on the way out.')}`, s = $('#oncesay'); if (s.textContent !== say) s.textContent = say;
  const on = f.once.checked; $('#onceon').hidden = !on; if (!on) { if (!$('#net').hidden) showNet(null); return; }
  cutFill();
  const w = ['ready', 'moving'].includes(live.status) ? live.value : null, d = f.driver_off.checked ? 0 : findDriver(f.driver.value.trim())?.weight || 0, raw = w == null ? null : Math.round((w - d - k.weight) * 1000) / 1000, bad = raw != null && raw <= 0, cut = cutOf(raw, f), net = bad ? null : less(raw, cut);
  const h = calcLine(L('Weight now'), w == null ? '–' : kg(w) + ' kg') + (d ? calcLine(L('Driver'), `-${kg(d)} kg`) : '') + calcLine(L('Recorded empty weight'), `-${kg(k.weight)} kg`) + (bad ? `<p class="note wait">${L('The lorry is no heavier than its empty weight. Is it loaded?')}</p>` : cutLines(raw, cut) + doLine(+f.do_weight?.value || null, raw));
  const c = $('#ocalc'); if (c.dataset.h !== h) { c.dataset.h = h; c.innerHTML = h; }
  showNet(net);
}

// ---------- tarikh tamat ----------
const DUE = { road_tax: [L('Road tax'), 'lists'], inspect: [L('PUSPAKOM inspection'), 'check'], licence: [L('Driving licence'), 'drivers'], calib: [L('Calibration certificate'), 'weigh'] };
const daysTo = (s) => Math.round((dayOf(s) - dayOf(today())) / 864e5);
const dueTag = (s) => { const n = daysTo(s); return n < 0 ? `<span class="tag err">${L('Expired')}</span>` : `<span class="tag ${n <= (lists.expDays ?? 30) ? 'wait' : 'ok'}">${n ? N(n, '1 day left', '{0} days left') : L('Last day')}</span>`; };
const dateIn = (k, label, v) => `<label>${label}<input name="${k}" type="date" value="${esc(v || '')}"></label>`;
const dates = (x) => { const r = Object.keys(DUE).filter((k) => x[k]); return r.length ? `<ul class="dues">${r.map((k) => `<li><span>${DUE[k][0]}<small>${mdate(x[k])}</small></span>${dueTag(x[k])}</li>`).join('')}</ul>` : ''; };
const dueSay = (x) => (x.days < 0 ? L('{0} expired on {1}', DUE[x.kind][0], mdate(x.on)) : x.days ? L('{0} ends on {1}', DUE[x.kind][0], mdate(x.on)) : L('{0} ends today', DUE[x.kind][0]));
function duePaint() { // nota pada borang timbang: tidak menghalang, hanya memberitahu
  const box = $('#duenote'), f = $('#work'); if (!box || !f?.driver) return;
  const p = norm(f.plate.value), d = findDriver(f.driver.value.trim()), hit = (lists.due || []).filter((x) => (['road_tax', 'inspect'].includes(x.kind) && x.name === p) || (x.kind === 'licence' && x.id === d?.id));
  const h = hit.map((x) => `<span>${esc(dueSay(x))}</span>`).join(''); if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h && svg('date') + `<div>${h}</div>`; box.className = h ? `note duen ${hit.some((x) => x.days < 0) ? 'err' : 'wait'}` : ''; }
}
function dueBadge() {
  const n = (lists.due || []).length, b = $('nav [data-p=lists]'); if (!b) return;
  $('em', b)?.remove(); if (n) b.insertAdjacentHTML('beforeend', `<em aria-label="${N(n, '1 expiry date', '{0} expiry dates')}">${n}</em>`);
  moreDot();
}
// Pada telefon, kiraan bagi halaman di dalam menu Lagi ditunjukkan sebagai titik pada butangnya.
function moreDot() { const b = $('#more-nav'); if (!b) return; $('em', b)?.remove(); if ($('nav .dx em')) b.insertAdjacentHTML('beforeend', `<em class="spot"><span class="sr">${L('Something needs attention')}</span></em>`); }
function dueList() {
  const list = lists.due, gone = list.filter((x) => x.days < 0).length, admin = me.role === 'admin';
  $('#pane').innerHTML = list.length ? `<section class="week ${gone ? 'bad' : 'wait'}"><div><b class="num">${list.length}</b><span>${N(list.length, 'document to renew', 'documents to renew')}${gone ? `, ${N(gone, '1 already expired', '{0} already expired')}` : ''}. ${L('After renewing, open it and enter the new date.')}</span></div></section><section class="card body"><div class="trucks list" id="drows">${list.map((x, i) => `<button type="button" class="row inv" data-due="${i}" ${x.kind === 'calib' && !admin ? 'disabled' : ''}><i class="dot ${x.days < 0 ? 'g-bad' : ''}">${svg(x.kind === 'licence' ? 'drivers' : x.kind === 'calib' ? 'weigh' : 'exit')}</i><span class="mid"><b class="cut">${esc(x.name)}</b><small>${esc([DUE[x.kind][0], x.party].filter(Boolean).join(', '))}</small></span><span class="r"><b>${mdate(x.on)}</b>${dueTag(x.on)}</span></button>`).join('')}</div></section>`
    : `<section class="card"><div class="empty full nil"><i class="dot">${svg('date')}</i><p><b>${L('Nothing expires in the next {0} days', lists.expDays ?? 30)}</b><br>${admin ? L('Enter the dates when you edit a lorry, a driver or a weighbridge. You are reminded here and in the daily report.') : L('An admin can enter the dates when editing a lorry, a driver or a weighbridge.')}</p></div></section>`;
  $$('[data-due]').forEach((b) => { b.onclick = guard(async () => {
    const x = list[+b.dataset.due];
    if (x.kind === 'licence') { await loadDrivers(); return driverModal(drivers.find((d) => d.id === x.id), null, true); }
    if (x.kind === 'calib') { scaleId = x.id; localStorage.setItem('scale', scaleId); connect(); tab = 'signal'; await go('settings'); const i = $('#scf [name=calib]'); i.scrollIntoView({ block: 'center' }); return i.focus({ preventScroll: true }); }
    lorryModal(lists.lorries.find((l) => l.id === x.id), true);
  }); });
}

// ---------- bayaran ----------
const PAY = { transfer: L('Bank transfer'), cash: L('Cash'), cheque: L('Cheque'), card: L('Card'), qr: L('QR or e-wallet'), other: L('Other') };
const payDoc = (v) => (v.type === 'dispatch' ? L('Receipt') : L('Payment voucher'));
const payRows = (v) => (v.pays?.length ? `<div class="body"><h3>${L('Payments')}</h3><div class="trucks">${v.pays.map((p, i) => `<button type="button" class="row inv" data-pay="${i}"><i class="dot g-lists">${svg('coin')}</i><span class="mid"><b class="cut">${PAY[p.method]}</b><small>${esc(p.no)}, <span class="nb">${dm(p.at)}</span></small></span><span class="r"><b class="num">${cash(p.amount)}</b></span></button>`).join('')}</div></div>` : '');
function payWire(m, v) { $$('[data-pay]', m).forEach((b) => { b.onclick = () => payView(v.pays[+b.dataset.pay], v); }); }
function payModal(v) {
  const sale = v.type === 'dispatch', m = modal(L('Record payment'), `<p><b class="nb">${esc(v.no)}</b><br><span class="soft">${esc(pname(v.party))}</span></p><form><div class="grid tight"><label>${L('Amount ({0})', esc(mods.cur))}<input name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" max="${v.left.toFixed(2)}" required value="${v.left.toFixed(2)}"></label><label>${L('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label><label>${L('Payment method')}<select name="method">${Object.entries(PAY).map(([k, x]) => `<option value="${k}">${x}</option>`).join('')}</select></label><label>${L('Reference')}<input name="ref" maxlength="80" autocomplete="off" placeholder="${L('If there is one')}"></label></div>
    <dl class="res num" id="psum"></dl><div class="acts"><button type="button" class="btn" id="pback">${svg('back')}${L('Go back')}</button><button class="btn pri">${svg('check')}${L('Save')}</button></div></form>`);
  const f = $('form', m), draw = () => { const left = Math.max(0, Math.round((v.left - num(f.amount.value)) * 100) / 100); $('#psum', m).innerHTML = `<dt>${sale ? L('They owe now') : L('You owe now')}</dt><dd>${cash(v.left)}</dd><dt><b>${L('Balance after this')}</b></dt><dd><b>${left ? cash(left) : L('Paid in full')}</b></dd>`; };
  f.oninput = draw; draw(); $('#pback', m).onclick = () => openInvoice(v.id);
  f.onsubmit = guard(async (e) => { const r = await api('payment', { invoice: v.id, ...values(f) }); await ticked(e.submitter); await refreshInvoices(); toast(L('Payment recorded')); payView(r.payment, r.invoice); });
}
const refreshInvoices = async () => { if (page === 'invoices') await go('invoices'); };
function payView(p, v) {
  const d = (k, x) => (x ? `<dt>${k}</dt><dd>${x}</dd>` : ''), url = `/api/pdf-receipt?id=${p.id}&lang=${lang}`, back = () => openInvoice(v.id);
  const m = modal(p.no, `<div class="head"><b style="font-size:1.15rem;overflow-wrap:anywhere;min-width:0">${esc(pname(v.party))}</b><span class="tag info">${payDoc(v)}</span></div><p class="num" style="font-size:2rem;font-weight:750;line-height:1.1">${cash(p.amount)}</p><dl>${d(L('Date'), dm(p.at, { dateStyle: 'medium' }))}${d(L('Payment method'), PAY[p.method])}${d(L('Reference'), esc(p.ref))}${d(L('For invoice'), esc(v.no))}${d(L('Balance'), v.left ? cash(v.left) : L('Paid in full'))}${d(L('Recorded by'), esc(p.by))}</dl>
    <div class="acts even"><button class="btn" id="pvb">${svg('back')}${L('Go back')}</button><button class="btn red" id="pvx">${svg('ban')}${L('Cancel payment')}</button><button class="btn pri" id="pvs">${svg('mail')}${L('Email or WhatsApp')}</button></div>`);
  $('#pvb', m).onclick = back;
  $('#pvs', m).onclick = () => sendDoc({ kind: 'receipt', id: p.id, no: p.no, url, phone: v.contact.phone, email: v.contact.email, back: () => payView(p, v), text: [`${payDoc(v)} ${p.no}`, v.party, `${L('For invoice')}: ${v.no}`, `${L('Amount')}: ${cash(p.amount)}`, `${L('Balance')}: ${cash(v.left)}`, '', company].join('\n') });
  $('#pvx', m).onclick = () => {
    const n = modal(L('Cancel {0}', p.no), `<p>${L('{0} goes back to the balance. The number is not reused.', cash(p.amount))}</p><form><label>${L('Reason')}<input name="reason" minlength="5" maxlength="200" required placeholder="${L('Example: the cheque bounced')}"></label><div class="acts"><button type="button" class="btn" id="nb">${svg('back')}${L('Go back')}</button><button class="btn red">${svg('ban')}${L('Cancel payment')}</button></div></form>`);
    $('#nb', n).onclick = () => payView(p, v);
    $('form', n).onsubmit = guard(async (e) => { const r = await api('payment', { id: p.id, ...values(e.target) }); await refreshInvoices(); toast(L('Payment cancelled')); invoiceModal(r); });
  };
}
