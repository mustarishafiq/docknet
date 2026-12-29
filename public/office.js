'use strict';
// Skrin pejabat: harga, invois dan menghantar dokumen.
let itab = 'list', istat = '', iq = '', ity = 'dispatch', irange = 'this', ifrom, ito;
const cash = (n) => `${mods.cur || 'RM'} ${Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sideOf = (t) => (t === 'dispatch' ? L('Sale') : L('Purchase'));
const late = (v) => v.status === 'issued' && v.due && v.due < new Date().setHours(0, 0, 0, 0);
const itag = (v) => (v.status === 'void' ? `<span class="tag">${L('Voided')}</span>` : v.status === 'paid' ? `<span class="tag ok">${L('Paid')}</span>` : late(v) ? `<span class="tag err">${L('Overdue')}</span>` : `<span class="tag wait">${L('Unpaid')}</span>`);
const ymd = (d) => d.toLocaleDateString('sv-SE');
function monthRange(n) { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)), ymd(n ? new Date(d.getFullYear(), d.getMonth() + n + 1, 0) : d)]; }
async function invoicesPage() {
  await needLists();
  $('main').innerHTML = `<div class="head"><h1>${L('Invoices')}</h1>${chipset('it', [['list', L('Invoices')], ['new', L('To invoice')], ['price', L('Prices')]], itab)}</div><div id="pane" class="body"></div>`;
  $$('[data-it]').forEach((b) => { b.onclick = () => { itab = b.dataset.it; go('invoices'); }; });
  await ({ list: invoiceList, new: toInvoice, price: priceList })[itab]();
}
async function invoiceList() {
  let offset = 0, seq = 0, timer;
  const load = async (more) => {
    const my = ++seq; if (!more) offset = 0;
    const r = await api(`invoices?status=${istat}&q=${encodeURIComponent(iq)}&offset=${offset}`); if (my !== seq || page !== 'invoices' || itab !== 'list') return;
    if (!$('#irows')) {
      $('#pane').innerHTML = `<div class="tiles t2x"><div class="tile t1"><span>${L('Customers owe you')}</span><b class="num">${cash(r.owed.n)}</b><span class="small ${r.owed.late ? 'red' : 'soft'}">${r.owed.late ? L('{0} overdue', cash(r.owed.late)) : L('Nothing overdue')}</span></div><div class="tile t2"><span>${L('You owe suppliers')}</span><b class="num">${cash(r.owing.n)}</b><span class="small ${r.owing.late ? 'red' : 'soft'}">${r.owing.late ? L('{0} overdue', cash(r.owing.late)) : L('Nothing overdue')}</span></div></div>
        <section class="card body"><div class="head">${chipset('is', [['', L('All')], ['issued', L('Unpaid')], ['late', L('Overdue')], ['paid', L('Paid')], ['void', L('Voided')]], istat)}<input type="search" id="iq" class="sq" placeholder="${L('Invoice number or company')}" aria-label="${L('Search invoices')}" value="${esc(iq)}"></div><div class="trucks list" id="irows"></div><div class="acts"><button class="btn" id="imore" hidden>${L('Show more')}</button></div></section>
        <a class="btn" style="justify-self:start" download href="/api/export-invoices?from=${isoDay(-365)}&to=${today()}&lang=${lang}">${svg('download')}${L('Download CSV (last 12 months)')}</a>`;
      $$('[data-is]').forEach((b) => { b.onclick = () => { istat = b.dataset.is; press('[data-is]', (x) => x === b); load().catch((e) => toast(e.message, true)); }; });
      $('#iq').oninput = (e) => { iq = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); };
      $('#irows').onclick = guard(async (e) => { const b = e.target.closest('[data-i]'); if (b) invoiceModal(await api('invoice?id=' + b.dataset.i)); });
      $('#imore').onclick = guard(() => load(true));
    }
    const row = (v) => `<button type="button" class="row inv" data-i="${v.id}"><i class="dot ${v.type === 'dispatch' ? '' : 'g-fix'}">${svg('invoices')}</i><span class="mid"><b class="cut">${esc(v.party)}</b><small class="cut">${esc(v.no)}, ${dm(v.at)}</small></span><span class="r"><b class="num">${cash(v.total)}</b>${itag(v)}</span></button>`;
    shown = more ? [...shown, ...r.rows] : r.rows;
    sync($('#irows'), shown, (v) => v.id, row, `<p class="empty">${iq || istat ? L('Nothing matches this search.') : L('No invoices yet. Open To invoice to make the first one.')}</p>`);
    offset += r.rows.length; $('#imore').hidden = offset >= r.total;
  };
  let shown = []; await load();
}
async function toInvoice() {
  if (irange !== 'x') [ifrom, ito] = monthRange(irange === 'this' ? 0 : -1);
  const list = await api(`unbilled?type=${ity}&from=${ifrom}&to=${ito}`); if (page !== 'invoices' || itab !== 'new') return;
  $('#pane').innerHTML = `<section class="card body"><div class="head">${seg('iy', [['dispatch', L('Sales')], ['receive', L('Purchases')]], ity)}${chipset('ir', [['this', L('This month')], ['last', L('Last month')], ['x', L('Date')]], irange)}</div>${irange === 'x' ? `<form class="filters" id="idate"><label>${L('From')}<input name="from" type="date" required value="${ifrom}"></label><label>${L('To')}<input name="to" type="date" required value="${ito}"></label></form>` : ''}
    <p class="soft">${ity === 'dispatch' ? L('Goods collected by customers that are not on an invoice yet.') : L('Goods delivered by suppliers that are not on a statement yet.')}</p>
    <div class="trucks">${list.map((g, i) => `<button type="button" class="row inv" data-g="${i}" ${g.party ? '' : 'disabled'}><span class="ava c${i % 5}" aria-hidden="true">${esc(g.party ? initials(g.party) : '?')}</span><span class="mid"><b class="cut">${esc(g.party || L('No company on the ticket'))}</b><small>${N(g.count, '1 load', '{0} loads')}, ${tonnes(g.net)}</small></span><span class="r"><b class="num">${cash(g.amount)}</b>${g.missing ? `<span class="tag wait">${N(g.missing, '1 without a price', '{0} without a price')}</span>` : ''}</span></button>`).join('') || `<p class="empty">${L('Everything in this period is already invoiced.')}</p>`}</div></section>`;
  $$('[data-iy]').forEach((b) => { b.onclick = () => { ity = b.dataset.iy; go('invoices'); }; });
  $$('[data-ir]').forEach((b) => { b.onclick = () => { irange = b.dataset.ir; go('invoices'); }; });
  if ($('#idate')) $('#idate').onchange = (e) => { const f = e.currentTarget; if (f.checkValidity()) { ifrom = f.from.value; ito = f.to.value; go('invoices'); } };
  $$('[data-g]').forEach((b) => { b.onclick = guard(() => makeInvoice(list[+b.dataset.g].party)); });
}
async function makeInvoice(party) {
  const q = { type: ity, party, from: ifrom, to: ito }, rows = await api('unbilled?' + new URLSearchParams(q)), skip = new Set(), { config: c } = await api('config');
  const none = [...new Set(rows.filter((r) => r.price == null).map((r) => r.product || L('Not specified')))], due = new Date(); due.setDate(due.getDate() + c.dueDays);
  const m = modal(party, `<p class="soft">${L('{0} to {1}. Tap a load to leave it out.', dm(dayOf(ifrom)), dm(dayOf(ito)))}</p>${none.length ? `<div class="note wait hint"><span>${L('No price yet for {0}.', `<b>${esc(none.join(', '))}</b>`)}</span><button type="button" class="btn sm" id="toprice">${svg('coin')}${L('Set prices')}</button></div>` : ''}
    <div class="trucks picks">${rows.map((r, i) => `<button type="button" class="row" data-i="${i}" aria-pressed="true"><i class="tick">${svg('check')}</i><span class="mid"><b class="cut">${esc([r.plate, r.unit].filter(Boolean).join(', '))}</b><small class="cut">${esc(r.product || L('Not specified'))}, ${dm(r.at)}</small></span><span class="r"><b class="num">${r.amount == null ? '–' : cash(r.amount)}</b><small class="num"><span>${kg(r.net)} kg</span>${r.price == null ? '' : ` <span>× ${cash(r.price)}</span>`}</small></span></button>`).join('')}</div>
    <form id="if"><div class="grid tight"><label>${L('Due')}<input type="date" name="due" value="${ymd(due)}"></label><label>${L('Notes')}<input name="notes" maxlength="400"></label></div><dl class="res num" id="sum"></dl><button class="btn pri save">${svg('invoices')}<span></span></button></form>`);
  const draw = () => {
    const on = rows.filter((r) => !skip.has(r.item)), sub = on.reduce((a, r) => a + (r.amount || 0), 0), tax = Math.round(sub * c.taxRate) / 100;
    $('#sum', m).innerHTML = `<dt>${N(on.length, '1 load', '{0} loads')}, ${tonnes(on.reduce((a, r) => a + r.net, 0))}</dt><dd>${cash(sub)}</dd>${c.taxRate ? `<dt>${esc(c.taxName || L('Tax'))} ${c.taxRate}%</dt><dd>${cash(tax)}</dd>` : ''}<dt><b>${L('Total')}</b></dt><dd><b>${cash(sub + tax)}</b></dd>`;
    $('#if .save', m).disabled = !on.length || on.some((r) => r.price == null); $('#if .save span', m).textContent = ity === 'dispatch' ? L('Issue invoice') : L('Issue supplier statement');
  };
  draw();
  $$('[data-i]', m).forEach((b) => { b.onclick = () => { const k = rows[+b.dataset.i].item; if (skip.has(k)) skip.delete(k); else skip.add(k); b.setAttribute('aria-pressed', !skip.has(k)); draw(); }; });
  if ($('#toprice', m)) $('#toprice', m).onclick = () => { closeModal(); itab = 'price'; go('invoices').then(() => priceModal(null, { product: none[0], type: ity })); };
  $('#if', m).onsubmit = guard(async (e) => { const v = await api('invoice', { ...q, ...values(e.target), skip: [...skip] }); itab = 'list'; istat = ''; iq = ''; await go('invoices'); toast(L('{0} issued', v.no)); invoiceModal(v); });
}
function invoiceModal(v) {
  const d = (k, x) => (x ? `<dt>${k}</dt><dd>${x}</dd>` : '');
  const m = modal(v.no, `<div class="head"><b style="font-size:1.15rem;overflow-wrap:anywhere;min-width:0">${esc(v.party)}</b><span class="tags"><span class="tag ${v.type === 'dispatch' ? 'info' : 'kont'}">${sideOf(v.type)}</span>${itag(v)}</span></div><p class="num" style="font-size:2rem;font-weight:750;line-height:1.1">${cash(v.total)}</p>
    <dl>${d(L('Issued'), `${dm(v.at, { dateStyle: 'medium' })}, ${esc(v.by)}`)}${d(L('Due'), v.due && dm(v.due, { dateStyle: 'medium' }))}${d(L('Period'), `${dm(v.since)} – ${dm(v.until)}`)}${d(L('Net weight'), tonnes(v.net))}${v.tax_rate ? d(L('Subtotal'), cash(v.subtotal)) + d(`${esc(v.tax_name || L('Tax'))} ${v.tax_rate}%`, cash(v.tax)) : ''}${d(L('Paid'), v.paid_at && when(v.paid_at))}${d(L('Notes'), esc(v.notes))}${d(L('Void reason'), esc(v.void_reason))}</dl>
    <details><summary>${N(v.lines.length, '1 load', '{0} loads')}</summary><div class="trucks">${v.lines.map((l) => `<button class="row" data-tk="${l.ticket_id}"><b class="cut">${esc([l.plate, l.unit].filter(Boolean).join(', '))}</b><b class="r num">${cash(l.amount)}</b><span class="small soft cut">${esc(l.product)}, ${dm(l.at)}</span><span class="r small soft num">${kg(l.net)} kg</span></button>`).join('')}</div></details>
    <div class="acts">${v.status === 'void' ? '' : `<button class="btn red" id="ivoid">${svg('ban')}${L('Void')}</button><button class="btn" id="ipaid">${svg(v.status === 'paid' ? 'undo' : 'check')}${v.status === 'paid' ? L('Mark as unpaid') : L('Mark as paid')}</button>`}<button class="btn pri" id="isend">${svg('send')}${L('Send')}</button></div>`);
  $$('[data-tk]', m).forEach((b) => { b.onclick = guard(() => showTicket(+b.dataset.tk)); });
  const act = async (x, msg) => { await api('invoice', { id: v.id, ...x }); closeModal(); toast(msg); await go('invoices'); };
  if ($('#ipaid', m)) $('#ipaid', m).onclick = guard(() => act({ act: v.status === 'paid' ? 'unpaid' : 'paid' }, L('Invoice updated')));
  if ($('#ivoid', m)) $('#ivoid', m).onclick = () => {
    const n = modal(L('Void {0}', v.no), `<p>${L('Its loads can be invoiced again. The number is not reused.')}</p><form><label>${L('Reason')}<input name="reason" minlength="5" maxlength="200" required></label><button class="btn red save">${svg('ban')}${L('Void invoice')}</button></form>`);
    $('form', n).onsubmit = guard((e) => act({ act: 'void', ...values(e.target) }, L('Invoice voided')));
  };
  $('#isend', m).onclick = () => sendDoc({ kind: 'invoice', id: v.id, no: v.no, url: `/api/pdf-invoice?id=${v.id}&lang=${lang}`, phone: v.contact.phone, email: v.contact.email, text: [`${v.type === 'dispatch' ? L('Invoice') : L('Supplier statement')} ${v.no}`, v.party, `${L('Total')}: ${cash(v.total)}`, v.due ? `${L('Due')}: ${dm(v.due, { dateStyle: 'medium' })}` : '', '', company].filter((x, i) => x || i === 4).join('\n') });
}
async function priceList() {
  const list = await api('prices'); if (page !== 'invoices' || itab !== 'price') return;
  const now = Date.now(), cur = new Set(); for (const p of list) if (p.since <= now) { const k = `${p.type}|${p.product.toLowerCase()}|${p.party.toLowerCase()}`; if (![...cur].some((x) => x.k === k)) cur.add({ k, id: p.id }); }
  const live = new Set([...cur].map((x) => x.id));
  $('#pane').innerHTML = `<section class="card body"><div class="head"><div><h2>${L('Price per tonne')}</h2><p class="soft">${L('A price for one company is used before the general price. An order can have its own price.')}</p></div><button class="btn pri" id="padd">${svg('plus')}${L('Add price')}</button></div><div class="trucks">${list.map((p) => `<button type="button" class="row inv" data-pr="${p.id}"><i class="dot ${p.type === 'dispatch' ? '' : 'g-fix'}">${svg('coin')}</i><span class="mid"><b class="cut">${esc(p.product)}</b><small class="cut">${esc(p.party || L('All companies'))}, ${sideOf(p.type).toLowerCase()}</small></span><span class="r"><b class="num">${cash(p.price)}</b><small class="${live.has(p.id) ? '' : 'soft'}">${p.since > now ? L('From {0}', dm(p.since)) : live.has(p.id) ? L('Since {0}', dm(p.since)) : L('Old price')}</small></span></button>`).join('') || `<p class="empty">${L('No prices yet. Add a price for each product you sell or buy.')}</p>`}</div></section>`;
  $('#padd').onclick = () => priceModal(); $$('[data-pr]').forEach((b) => { b.onclick = () => priceModal(list.find((p) => p.id === +b.dataset.pr)); });
}
function priceModal(p, o = {}) {
  let ty = p?.type || o.type || 'dispatch';
  const m = modal(p ? p.product : L('Add price'), `<form id="pf">${seg('pt', [['dispatch', L('Sale')], ['receive', L('Purchase')]], ty)}<label>${L('Product')}<input name="product" required list="n-product" maxlength="80" value="${esc(p?.product || o.product || '')}"></label><label>${L('Company')}<input name="party" list="n-party" maxlength="80" placeholder="${L('All companies')}" value="${esc(p?.party || '')}"></label><div class="grid"><label>${L('Price per tonne ({0})', esc(mods.cur))}<input name="price" type="number" inputmode="decimal" step="any" min="0" required value="${esc(p?.price ?? '')}"></label><label>${L('From date')}<input name="since" type="date" required value="${p ? ymd(new Date(p.since)) : monthRange(0)[0]}"></label></div>${nameLists()}<p class="soft small">${L('Invoices that are already issued keep their price.')}</p><div class="acts">${p ? `<button type="button" class="btn red" id="pdel">${svg('trash')}${L('Delete')}</button>` : ''}<button class="btn pri">${svg(p ? 'check' : 'plus')}${p ? L('Save') : L('Add price')}</button></div></form>`);
  $$('[data-pt]', m).forEach((x) => { x.onclick = () => { ty = x.dataset.pt; press('.modal [data-pt]', (y) => y === x); }; });
  const done = async (x) => { await api('price', x); closeModal(); toast(L('Prices updated')); await go('invoices'); };
  $('#pf', m).onsubmit = guard((e) => done({ id: p?.id, type: ty, ...values(e.target) }));
  if (p) $('#pdel', m).onclick = guard(() => done({ id: p.id, remove: true }));
}

// ---------- hantar slip atau invois ----------
function sendSlip(t) {
  const c = t.vehicle === 'container', net = c ? t.boxes.reduce((a, b) => a + (b.net || 0), 0) || t.net : t.net;
  sendDoc({ kind: 'slip', id: t.id, no: t.ticket_no, url: `/api/pdf-slip?id=${t.id}&lang=${lang}`, phone: t.contact.phone, email: t.contact.email, back: () => showTicket(t.id), text: [`${L('Weighing slip')} ${t.ticket_no}`, `${L('Plate')}: ${t.plate}`, t.party && `${L('Company')}: ${t.party}`, t.product && `${L('Product')}: ${t.product}`, !c && t.gross != null && `${L('Gross')}: ${kg(t.gross)} kg, ${L('tare')}: ${kg(t.tare)} kg`, net != null && `${L('Net weight')}: ${kg(net)} kg`, full(t.out_at || t.in_at), '', company].filter((x) => x || x === '').join('\n') });
}
const waNumber = (s) => { const n = String(s || '').replace(/\D/g, ''); return n.startsWith('0') ? '6' + n : n; }; // 012… menjadi 6012…
function sendDoc(o) {
  const touch = matchMedia('(pointer:coarse)').matches && !!navigator.canShare;
  const m = modal(L('Send {0}', o.no), `<div class="acts"><a class="btn" href="${o.url}" target="_blank" rel="noopener">${svg('file')}${L('Open PDF')}</a>${touch ? `<button class="btn" id="share">${svg('send')}${L('Share the PDF')}</button>` : ''}</div>
    <form id="wa"><label>WhatsApp<input name="phone" type="tel" inputmode="tel" maxlength="40" placeholder="012 345 6789" value="${esc(o.phone || '')}"><small>${L('Opens WhatsApp with the details written out. Attach the PDF there if needed.')}</small></label><button class="btn wa">${svg('chat')}${L('Open WhatsApp')}</button></form>
    ${mods.mail ? `<form id="em"><label>Email<input name="to" type="email" required maxlength="200" value="${esc(o.email || '')}"><small>${L('The PDF is attached.')}</small></label><button class="btn pri">${svg('mail')}${L('Send email')}</button></form>` : `<p class="note">${me.role === 'admin' ? L('To send by email, set up the mail server in Settings, Sending.') : L('Email is not set up yet. Ask an admin.')}</p>`}`);
  $('#wa', m).onsubmit = (e) => { e.preventDefault(); const n = waNumber(e.target.phone.value); window.open(`https://wa.me/${n.length > 7 ? n : ''}?text=${encodeURIComponent(o.text)}`, '_blank', 'noopener'); };
  if ($('#share', m)) { // fail diambil lebih awal: telefon hanya benarkan kongsi terus selepas ditekan
    let file; fetch(o.url).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) file = new File([b], `${o.no}.pdf`, { type: 'application/pdf' }); }).catch(() => {});
    $('#share', m).onclick = guard(async () => { if (!file || !navigator.canShare({ files: [file] })) throw new Error(L("This phone can't share the file. Open the PDF instead.")); await navigator.share({ files: [file], title: o.no }).catch((e) => { if (e.name !== 'AbortError') throw e; }); });
  }
  if ($('#em', m)) $('#em', m).onsubmit = guard(async (e) => { const { to } = values(e.target); await api('send', { kind: o.kind, id: o.id, to, lang }); await ticked(e.submitter); toast(L('Sent to {0}', to)); });
}
