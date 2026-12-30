'use strict';
// Skrin pejabat: harga, invois dan menghantar dokumen.
let itab = 'list', istat = '', iq = '', ity = 'dispatch', irange = 'this', ifrom, ito, cty = 'dispatch', cmon = 'last';
const cash = (n) => `${mods.cur || 'RM'} ${Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sideOf = (t) => (t === 'dispatch' ? L('Sale') : L('Purchase'));
const late = (v) => v.status === 'issued' && v.due && v.due < new Date().setHours(0, 0, 0, 0);
const pname = (s) => (s === 'General Public' ? L('General public') : s);
const isDone = (v) => v.credited > 0 && v.credited >= v.total;
const minus = (v) => (['cn', 'rn'].includes(v.doc) ? '−' : ''), canPay = (v) => !v.doc || v.doc === 'dn';
const DOC = { cn: [L('Credit note'), 'cminus'], dn: [L('Debit note'), 'cplus'], rn: [L('Refund note'), 'refund'], con: [L('Combined invoice'), 'merge'] };
const docName = (v) => (DOC[v.doc] ? DOC[v.doc][0] : v.type === 'dispatch' ? L('Invoice') : L('Supplier statement'));
const itag = (v) => (v.status === 'void' ? `<span class="tag">${L('Voided')}</span>` : !canPay(v) ? `<span class="tag info">${v.doc === 'con' ? L('Combined') : DOC[v.doc][0]}</span>` : isDone(v) ? `<span class="tag">${v.refunded ? L('Refunded') : L('Credited')}</span>` : v.status === 'paid' ? `<span class="tag ok">${L('Paid')}</span>` : late(v) ? `<span class="tag err">${L('Overdue')}</span>` : v.paid > 0 ? `<span class="tag wait">${L('Part paid')}</span>` : `<span class="tag wait">${L('Unpaid')}</span>`);
// MyInvois: keadaan e-invois, dan butiran cukai syarikat pembeli.
const MI = { queued: ['wait', L('Waiting to send')], sent: ['wait', L('LHDN is checking')], valid: ['ok', L('Valid at LHDN')], invalid: ['err', L('Not accepted')], cancelled: ['', L('Cancelled at LHDN')] };
const miText = (e) => { let a = []; try { a = JSON.parse(e || '[]'); } catch { a = [e]; } return (lang === 'ms' && a[1]) || TR(a[0] || ''); };
const miDot = (v) => (v.mi_status && MI[v.mi_status] ? `<em class="mib ${MI[v.mi_status][0]}" title="MyInvois: ${MI[v.mi_status][1]}">${svg(v.mi_status === 'valid' ? 'check' : v.mi_status === 'invalid' ? 'warn' : v.mi_status === 'cancelled' ? 'ban' : 'clock')}<span class="sr">MyInvois: ${MI[v.mi_status][1]}</span></em>` : '');
const STATES = ['Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Pulau Pinang', 'Perak', 'Perlis', 'Selangor', 'Terengganu', 'Sabah', 'Sarawak', 'Kuala Lumpur', 'Labuan', 'Putrajaya'];
const stateOpts = (v) => `<option value="">${L('Choose the state')}</option>${STATES.map((s, i) => { const k = String(i + 1).padStart(2, '0'); return `<option value="${k}" ${k === v ? 'selected' : ''}>${s}</option>`; }).join('')}`;
const MISS = { tin: 'TIN', id_no: L('Registration number'), address: L('Address'), city: L('City'), postcode: L('Postcode'), state: L('State'), phone: L('Phone'), msic: L('MSIC code'), activity: L('Business activity') };
const IDS = () => [['BRN', 'SSM'], ['NRIC', 'MyKad'], ['PASSPORT', 'Passport'], ['ARMY', L('Army ID')]];
function taxFields(x) {
  if (!mods.invoices || !can.money) return '';
  const t = (k, l, a = '', h = '') => `<label>${l}<input name="${k}" autocomplete="off" value="${esc(x[k] || '')}" ${a}>${h && `<small>${h}</small>`}</label>`;
  return `<details class="tax" ${mods.mi !== 'off' && (x.needTax || !x.id) ? 'open' : ''}><summary>${L('Tax details for e-invoices')}</summary><div class="body"><div class="grid tight">${t('tin', 'TIN', 'maxlength="20" placeholder="C2584563200"')}${t('sst', L('SST number'), 'maxlength="35"', L('Leave blank if none'))}</div><div class="grid tight"><label>${L('ID type')}<select name="id_type">${IDS().map(([k, v]) => `<option value="${k}" ${k === x.id_type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>${t('id_no', L('ID number'), 'maxlength="24" placeholder="202001234567"')}</div><div class="grid tight">${t('postcode', L('Postcode'), 'maxlength="10" inputmode="numeric"')}${t('city', L('City'), 'maxlength="50"')}</div><div class="grid tight"><label>${L('State')}<select name="state">${stateOpts(x.state)}</select></label>${t('country', L('Country code'), 'maxlength="3" placeholder="MYS"')}</div>${flip(0, 'selfb', L('We issue self-billed e-invoices for this supplier'), x.selfb)}<p class="soft small">${L('For a supplier who is not in business, or is overseas. Without a TIN, use EI00000000010 for a person with a MyKad, or EI00000000030 for an overseas supplier.')}</p>${mods.mi !== 'off' ? `<button type="button" class="btn" id="tincheck">${svg('check')}${L('Check the TIN with LHDN')}</button><p class="note" id="tinres" hidden></p>` : ''}</div></details>`;
}
function wireTax(m) {
  const b = $('#tincheck', m); if (!b) return;
  b.onclick = guard(async () => { const f = b.closest('form'), r = await api('mi-tin', { tin: f.tin.value, id_type: f.id_type.value, id_no: f.id_no.value }), p = $('#tinres', m); p.hidden = false; p.className = `note ${r.ok ? 'ok' : 'wait'}`; p.textContent = r.ok ? L('The TIN and ID number match.') : L('LHDN has no taxpayer with this TIN and ID number together.'); });
}
const ymd = (d) => d.toLocaleDateString('sv-SE');
function monthRange(n) { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)), ymd(n ? new Date(d.getFullYear(), d.getMonth() + n + 1, 0) : d)]; }
async function invoicesPage() {
  if (itab === 'con' && mods.mi === 'off') itab = 'list';
  await needLists();
  $('main').innerHTML = `<div class="head"><h1>${L('Invoices')}</h1><button type="button" class="btn" id="xopen">${svg('download')}${L('Export')}</button></div>${tabs('it', [['list', L('Invoices')], ['new', L('To invoice')], ['bal', L('Balances')], ...(mods.mi !== 'off' ? [['con', L('Combined')]] : []), ['price', L('Prices')]], itab)}<div id="pane" class="body"></div>`;
  $$('[data-it]').forEach((b) => { b.onclick = () => { itab = b.dataset.it; go('invoices'); }; });
  $('#xopen').onclick = guard(exportModal);
  await ({ list: invoiceList, bal: balances, new: toInvoice, con: combinePage, price: priceList })[itab]();
}
async function invoiceList() {
  let offset = 0, seq = 0, timer;
  const load = async (more) => {
    const my = ++seq; if (!more) offset = 0;
    const r = await api(`invoices?status=${istat}&q=${encodeURIComponent(iq)}&offset=${offset}`); if (my !== seq || page !== 'invoices' || itab !== 'list') return;
    if (!$('#irows')) {
      $('#pane').innerHTML = `<div class="tiles t2x"><div class="tile t1"><span>${L('Customers owe you')}</span><b class="num">${cash(r.owed.n)}</b><span class="small ${r.owed.late ? 'red' : 'soft'}">${r.owed.late ? L('{0} overdue', cash(r.owed.late)) : L('Nothing overdue')}</span></div><div class="tile t2"><span>${L('You owe suppliers')}</span><b class="num">${cash(r.owing.n)}</b><span class="small ${r.owing.late ? 'red' : 'soft'}">${r.owing.late ? L('{0} overdue', cash(r.owing.late)) : L('Nothing overdue')}</span></div></div>
        <section class="card body"><div class="fbar"><input type="search" id="iq" class="sq" placeholder="${L('Invoice number or company')}" aria-label="${L('Search invoices')}" value="${esc(iq)}">${pick('is', [['', L('All')], ['issued', L('Unpaid')], ['late', L('Overdue')], ['part', L('Part paid')], ['paid', L('Paid')], ['void', L('Voided')], ['notes', L('Credit, debit and refund')], ...(mods.mi !== 'off' ? [['con', L('Combined')]] : []), ...(mods.mi !== 'off' ? [['mi_bad', L('Not accepted by MyInvois')]] : [])], istat, 'Status')}</div><div class="trucks list" id="irows"></div><div class="acts"><button class="btn" id="imore" hidden>${svg('plus')}${L('Show more')}</button></div></section>`;
      onPick('is', (v) => { istat = v; load().catch((e) => toast(e.message, true)); });
      $('#iq').oninput = (e) => { iq = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); };
      $('#irows').onclick = guard(async (e) => { const b = e.target.closest('[data-i]'); if (b) invoiceModal(await api('invoice?id=' + b.dataset.i)); });
      $('#imore').onclick = guard(() => load(true)); $('#irows').addEventListener('fresh', () => load().catch(() => {}));
    }
    const row = (v) => `<button type="button" class="row inv" data-i="${v.id}"><i class="dot ${v.type === 'dispatch' ? '' : 'g-fix'}">${svg(DOC[v.doc]?.[1] || 'invoices')}${miDot(mi(v))}</i><span class="mid"><b class="cut">${esc(pname(v.party))}</b><small class="cut">${esc(v.no)}, ${dm(v.at)}</small></span><span class="r"><b class="num">${minus(v)}${cash(v.status === 'issued' && !isDone(v) ? v.total - (v.credited || 0) - (v.paid || 0) : v.total)}</b><span class="two2">${miDot(mi(v))}${itag(v)}</span></span></button>`, mi = (v) => ({ mi_status: v.combo_mi || v.mi_status });
    shown = more ? [...shown, ...r.rows] : r.rows;
    sync($('#irows'), shown, (v) => v.id, row, `<div class="empty full nil"><i class="dot">${svg('invoices')}</i><p>${iq || istat ? L('Nothing matches this search.') : L('No invoices yet. Open To invoice to make the first one.')}</p></div>`);
    offset += r.rows.length; $('#imore').hidden = offset >= r.total;
  };
  let shown = []; await load();
}
async function toInvoice() {
  if (irange !== 'x') [ifrom, ito] = monthRange(irange === 'this' ? 0 : -1);
  const list = await api(`unbilled?type=${ity}&from=${ifrom}&to=${ito}`); if (page !== 'invoices' || itab !== 'new') return;
  $('#pane').innerHTML = `<section class="card body"><div class="fbar">${pick('iy', [['dispatch', L('Sales')], ['receive', L('Purchases')]], ity, L('Type'))}${pick('ir', [['this', L('This month')], ['last', L('Last month')], ['x', L('Choose dates')]], irange, L('Period'))}</div>${irange === 'x' ? `<form class="filters" id="idate"><label>${L('From')}<input name="from" type="date" required value="${ifrom}"></label><label>${L('To')}<input name="to" type="date" required value="${ito}"></label></form>` : ''}
    <p class="soft">${ity === 'dispatch' ? L('Goods collected by customers that are not on an invoice yet.') : L('Goods delivered by suppliers that are not on a statement yet.')}</p>
    <div class="trucks">${list.map((g, i) => `<button type="button" class="row inv" data-g="${i}" ${g.party ? '' : 'disabled'}><span class="ava c${i % 5}" aria-hidden="true">${esc(g.party ? initials(g.party) : '?')}</span><span class="mid"><b class="cut">${esc(g.party || L('No company on the ticket'))}</b><small>${N(g.count, '1 load', '{0} loads')}, ${tonnes(g.net)}</small></span><span class="r"><b class="num">${cash(g.amount)}</b>${g.missing ? `<span class="tag wait">${N(g.missing, '1 without a price', '{0} without a price')}</span>` : ''}</span></button>`).join('') || `<div class="empty full nil"><i class="dot">${svg('check')}</i><p>${L('Everything in this period is already invoiced.')}</p></div>`}</div></section>`;
  onPick('iy', (v) => { ity = v; go('invoices'); });
  onPick('ir', (v) => { irange = v; go('invoices'); });
  if ($('#idate')) $('#idate').onchange = (e) => { const f = e.currentTarget; if (f.checkValidity()) { ifrom = f.from.value; ito = f.to.value; go('invoices'); } };
  $$('[data-g]').forEach((b) => { b.onclick = guard(() => makeInvoice(list[+b.dataset.g].party)); });
}
async function makeInvoice(party) {
  const q = { type: ity, party, from: ifrom, to: ito }, rows = await api('unbilled?' + new URLSearchParams(q)), skip = new Set(), c = await api('billing');
  const none = [...new Set(rows.filter((r) => r.price == null).map((r) => r.product || L('Not specified')))], due = new Date(), who = lists?.party?.find((p) => p.name.toLowerCase() === party.toLowerCase()), rate = ity === 'receive' && who?.selfb && !who.sst ? 0 : c.taxRate; due.setDate(due.getDate() + c.dueDays);
  const m = modal(party, `<p class="soft">${L('{0} to {1}. Tap a load to leave it out.', dm(dayOf(ifrom)), dm(dayOf(ito)))}</p>${none.length ? `<div class="note wait hint"><span>${L('No price yet for {0}.', `<b>${esc(none.join(', '))}</b>`)}</span><button type="button" class="btn sm" id="toprice">${svg('coin')}${L('Set prices')}</button></div>` : ''}
    <div class="trucks picks">${rows.map((r, i) => `<button type="button" class="row" data-i="${i}" aria-pressed="true"><i class="tick">${svg('check')}</i><span class="mid"><b class="cut">${esc([r.plate, r.unit].filter(Boolean).join(', '))}</b><small class="cut">${esc(r.product || L('Not specified'))}, ${dm(r.at)}</small></span><span class="r"><b class="num">${r.amount == null ? '–' : cash(r.amount)}</b><small class="num"><span>${kg(r.net)} kg</span>${r.price == null ? '' : ` <span>× ${cash(r.price)}</span>`}</small></span></button>`).join('')}</div>
    <form id="if"><div class="grid tight"><label>${L('Pay by')}<input type="date" name="due" value="${ymd(due)}"></label><label>${L('Notes')}<input name="notes" maxlength="400"></label></div><dl class="res num" id="sum"></dl><button class="btn pri save">${svg('invoices')}<span></span></button></form>`);
  const draw = () => {
    const on = rows.filter((r) => !skip.has(r.item)), sub = on.reduce((a, r) => a + (r.amount || 0), 0), tax = Math.round(sub * rate) / 100;
    $('#sum', m).innerHTML = `<dt>${N(on.length, '1 load', '{0} loads')}, ${tonnes(on.reduce((a, r) => a + r.net, 0))}</dt><dd>${cash(sub)}</dd>${rate ? `<dt>${esc(c.taxName || L('Tax'))} ${rate}%</dt><dd>${cash(tax)}</dd>` : ''}<dt><b>${L('Total')}</b></dt><dd><b>${cash(sub + tax)}</b></dd>`;
    $('.save', m).disabled = !on.length || on.some((r) => r.price == null); $('.save span', m).textContent = ity === 'dispatch' ? L('Issue invoice') : L('Issue supplier statement');
  };
  draw();
  $$('[data-i]', m).forEach((b) => { b.onclick = () => { const k = rows[+b.dataset.i].item; if (skip.has(k)) skip.delete(k); else skip.add(k); b.setAttribute('aria-pressed', !skip.has(k)); draw(); }; });
  if ($('#toprice', m)) $('#toprice', m).onclick = () => { closeModal(); itab = 'price'; go('invoices').then(() => priceModal(null, { product: none[0], type: ity })); };
  $('#if', m).onsubmit = guard(async (e) => { const v = await api('invoice', { ...q, ...values(e.target), skip: [...skip] }); itab = 'list'; istat = ''; iq = ''; await go('invoices'); toast(L('{0} issued', v.no)); invoiceModal(v); });
}
const openInvoice = guard(async (id) => invoiceModal(await api('invoice?id=' + id)));
function invoiceModal(v) {
  const d = (k, x) => (x ? `<dt>${k}</dt><dd>${x}</dd>` : ''), con = v.doc === 'con', note = !!v.ref, left = v.total - v.credited, part = v.pays?.length > 0, live = v.status !== 'void';
  const link = (x, name, sub) => `<button type="button" class="row inv" data-doc="${x.id}"><i class="dot">${svg(DOC[x.doc]?.[1] || 'invoices')}${miDot(x)}</i><span class="mid"><b class="cut">${esc(x.no)}</b><small class="cut">${name}</small></span><span class="r"><b class="num">${sub}</b></span></button>`;
  const line = (l) => { const tk = l.ticket_id, inv = l.item[0] === 'i', tag = tk || inv ? 'button' : 'div'; return `<${tag} class="row" ${inv ? `data-doc="${l.item.slice(1)}"` : tk ? `data-tk="${tk}"` : ''}><b class="cut">${esc(inv ? l.ticket_no : [l.plate, l.unit].filter(Boolean).join(', ') || l.product)}</b><b class="r num">${cash(l.amount)}</b>${tk || inv ? `<span class="small soft cut">${esc(l.product)}, ${dm(l.at)}</span><span class="r small soft num">${kg(l.net)} kg</span>` : ''}</${tag}>`; };
  const can = { void: live && !v.adj.length && !part && !(v.combo && !v.doc), note: canNote(v).length > 0, pay: live && canPay(v) && v.left > 0, undo: live && v.status === 'paid' && !part && canPay(v) && !v.refunded }, first = v.mi && v.mi.on !== 'off' && live && !v.combo && !v.mi.need.self && !v.mi.need.ref && ['', 'invalid', 'cancelled'].includes(v.mi_status);
  const f = factOf, day = (t) => dm(t, { dateStyle: 'medium' }), owe = canPay(v) && v.status === 'issued' && live, paidPart = part || v.credited > 0, ln = (k, x, c = '') => (x ? `<div class="${c}"><span>${k}</span><b class="num">${x}</b></div>` : '');
  const sums = (v.tax ? ln(L('Subtotal'), cash(v.subtotal)) + ln(`${esc(v.tax_name || L('Tax'))}${con ? '' : ` ${v.tax_rate}%`}`, cash(v.tax)) : '') + (owe && paidPart ? ln(L('Total'), cash(v.total)) : '') + ln(L('Credited'), v.credited > v.refunded && `−${cash(v.credited - v.refunded)}`) + ln(L('Refunded'), v.refunded > 0 && `−${cash(v.refunded)}`) + ln(L('Paid'), part && live && `−${cash(v.paid)}`) + (v.status === 'paid' && canPay(v) && v.credited ? ln(L('After adjustments'), cash(left), 'sum') : '');
  const hero = owe && paidPart ? [L('Balance'), v.left] : [L('Total'), v.total];
  const m = modal(v.no, `<section class="wsum ${v.type === 'dispatch' ? '' : 'go'} ${sums ? '' : 'solo'}"><div class="wb"><small>${hero[0]}</small><b class="num cash">${minus(v)}${cash(hero[1])}</b>${canPay(v) && live ? `<span class="${late(v) && !isDone(v) ? 'red' : ''}">${v.status === 'paid' ? L('Paid on {0}', dm(v.paid_at)) : v.due && !isDone(v) ? (late(v) ? L('Was due {0}', dm(v.due)) : L('Due {0}', dm(v.due))) : ''}</span>` : ''}</div>${sums ? `<div class="wl">${sums}</div>` : ''}</section>
    <div class="facts2">${f(v.type === 'dispatch' ? L('Customer') : L('Supplier'), esc(pname(v.party)), 1)}${f(L('Issued'), `${day(v.at)} <small>${esc(v.by)}</small>`)}${note ? '' : f(L('Period'), `${dm(v.since)} – ${dm(v.until)}`)}${f(note ? L('Reason') : L('Notes'), esc(v.notes), 1)}${f(L('Void reason'), esc(v.void_reason), 1)}</div>
    ${v.ref || v.adj.length ? `<section class="sect"><h3>${L('Linked documents')}</h3><div class="trucks">${v.ref ? link(v.ref, v.ref.doc === 'dn' ? docName(v.ref) : L('Original document'), cash(v.ref.total)) : ''}${v.adj.map((x) => link(x, x.doc !== 'dn' ? DOC[x.doc][0] : `${DOC.dn[0]}, ${x.status === 'paid' ? L('Paid') : L('Unpaid')}`, `${minus(x) || '+'}${cash(x.total)}`)).join('')}</div>${v.adj.length && v.status === 'paid' && canPay(v) && (part ? v.paid > left + 0.004 : v.adj.some((x) => x.doc === 'cn' && x.at > v.paid_at)) ? `<p class="note wait">${L('It was already paid. If you return the credited money, void the credit note and issue a refund note instead.')}</p>` : ''}</section>` : ''}
    ${live ? payRows(v) : ''}<div id="mi">${miPanel(v)}</div>
    ${v.lines[0]?.item === 'a' ? '' : `<details class="sect" ${v.lines.length < 4 ? 'open' : ''}><summary>${con ? N(v.lines.length, '1 sale', '{0} sales') : N(v.lines.length, '1 load', '{0} loads')}${v.net ? `<small class="num">${tonnes(v.net)}</small>` : ''}</summary><div class="trucks lns">${v.lines.map(line).join('')}</div></details>`}
    ${acts([['ipdf', 'file', L('Open PDF'), { href: `/api/pdf-invoice?id=${v.id}&lang=${lang}`, pri: con }], can.note && ['inote', 'edit', L('Adjust')], can.undo && ['ipaid', 'undo', L('Mark as unpaid')], can.void && ['ivoid', 'ban', L('Void'), { red: 1 }], !con && ['isend', 'send', L('Send'), { show: 1, pri: !can.pay && !first }], can.pay && ['ipay', 'coin', L('Record payment'), { pri: !first, show: 1 }]])}`,
  `<span class="mt"><h2 class="cut">${esc(v.no)}</h2><small>${note || con || v.doc === 'dn' ? docName(v) : `${docName(v)}, ${sideOf(v.type).toLowerCase()}`}</small></span>${itag(v)}`);
  miWire(m, v);
  $$('[data-tk]', m).forEach((b) => { b.onclick = guard(() => showTicket(+b.dataset.tk)); });
  $$('[data-doc]', m).forEach((b) => { b.onclick = () => openInvoice(+b.dataset.doc); });
  const act = async (x, msg) => { await api('invoice', { id: v.id, ...x }); closeModal(); toast(msg); await go('invoices'); };
  if ($('#ipaid', m)) $('#ipaid', m).onclick = guard(() => act({ act: 'unpaid' }, L('Invoice updated')));
  if ($('#ipay', m)) $('#ipay', m).onclick = () => payModal(v);
  payWire(m, v);
  if ($('#inote', m)) $('#inote', m).onclick = guard(() => noteModal(v));
  if ($('#ivoid', m)) $('#ivoid', m).onclick = () => {
    const what = v.doc === 'dn' ? L('The extra charge is no longer owed. The number is not reused.') : note ? L('The invoice goes back to its earlier balance. The number is not reused.') : con ? L('Its sales can be combined or sent one by one again. The number is not reused.') : L('Its loads can be invoiced again. The number is not reused.');
    const n = modal(L('Void {0}', v.no), `<p>${what}</p>${v.mi_status === 'valid' && (v.mi_env === 'live' || mods.mi === 'test') ? `<p class="note">${L('It is cancelled at LHDN too. LHDN allows this within 72 hours.')}</p>` : ''}<form><label>${L('Reason')}<input name="reason" minlength="5" maxlength="200" required></label><button class="btn red save">${svg('ban')}${L('Void')}</button></form>`);
    $('form', n).onsubmit = guard(async (e) => {
      const f = { act: 'void', ...values(e.target) };
      try { await act(f, L('{0} voided', v.no)); } catch (x) { // selepas 72 jam: nota kredit penuh menggantikan pembatalan
        if (x.code !== 'mi_late' || v.doc) throw x;
        askAgain(x, L('Issue a credit note for all of it instead? Its loads can then be invoiced again.'), () => noteModal(v, f.reason));
      }
    });
  };
  if ($('#isend', m)) $('#isend', m).onclick = () => sendDoc({ kind: 'invoice', id: v.id, no: v.no, url: `/api/pdf-invoice?id=${v.id}&lang=${lang}`, phone: v.contact.phone, email: v.contact.email, back: () => openInvoice(v.id), text: [`${docName(v)} ${v.no}`, v.party, `${L('Total')}: ${cash(v.total)}`, v.due ? `${L('Due')}: ${dm(v.due, { dateStyle: 'medium' })}` : '', '', company].filter((x, i) => x || i === 4).join('\n') });
}
// Nota kredit atau bayaran balik: muatan penuh, atau sejumlah wang sahaja. Nota debit: wang tambahan yang perlu dibayar.
const NOTE = {
  cn: [L('Credit'), L('Lowers what is owed on it. No money is returned.'), L('Credit'), L('Issue credit note'), L('Example: price was too high')],
  dn: [L('Debit'), L('Adds an extra charge to pay on top of it.'), L('Extra charge'), L('Issue debit note'), L('Example: price was too low')],
  rn: [L('Refund'), L('Confirms that money already paid was returned.'), L('Refund'), L('Issue refund note'), L('Example: goods were returned')],
};
const canNote = (v) => { const less = v.total > v.credited, ok = v.status !== 'void' && !['cn', 'rn'].includes(v.doc); return ok ? [less && 'cn', v.doc !== 'dn' && 'dn', less && v.status === 'paid' && 'rn'].filter(Boolean) : []; };
async function noteModal(v, why = '') {
  const done = new Set(); for (const c of v.credits) for (const l of (await api('invoice?id=' + c.id)).lines) done.add(l.item.slice(1));
  const kinds = canNote(v), rows = v.doc ? [] : v.lines.filter((l) => !done.has(l.item)), on = new Set(why ? rows.map((l) => l.item) : []), left = v.status === 'issued' ? v.left : v.total - v.credited, due = new Date(); due.setDate(due.getDate() + (await api('billing')).dueDays);
  let kind = !why && kinds.includes('rn') && v.doc !== 'con' ? 'rn' : kinds[0], how = rows.length ? 'loads' : 'money';
  const m = modal(why ? L('Credit note') : v.doc === 'dn' ? L('Adjust debit note') : L('Adjust invoice'), `${kinds.length > 1 && !why ? `<div class="pickb short n${kinds.length}" role="group" aria-label="${L('Type of note')}">${kinds.map((k) => `<button type="button" class="opt" data-k="${k}">${svg(DOC[k][1])}<span>${NOTE[k][0]}</span></button>`).join('')}</div>` : ''}<p class="soft" id="nsay" aria-live="polite"></p>
    <form id="cf">${rows.length ? `<label data-less>${L('What it covers')}${pick('ch', [['loads', L('Whole loads')], ['money', L('An amount')]], how, L('What it covers'))}</label>` : ''}<div data-how="loads" class="body"><div class="trucks picks fresh">${rows.map((l) => `<button type="button" class="row" data-c="${l.item}" aria-pressed="${on.has(l.item)}"><i class="tick">${svg('check')}</i><span class="mid"><b class="cut">${esc([l.plate, l.unit].filter(Boolean).join(', '))}</b><small class="cut">${esc(l.product)}, ${dm(l.at)}</small></span><span class="r"><b class="num">${cash(l.amount)}</b><small class="num">${kg(l.net)} kg</small></span></button>`).join('')}</div><div data-again>${flip(0, 'again', L('These loads can be invoiced again'), !!why)}</div></div>
      <div class="grid tight" data-how="money"><label>${v.tax ? L('Amount before tax ({0})', esc(mods.cur)) : L('Amount ({0})', esc(mods.cur))}<input name="amount" type="number" inputmode="decimal" step="0.01" min="0.01"></label><label data-due>${L('Pay by')}<input type="date" name="due" value="${ymd(due)}"></label></div>
      <label>${L('Reason')}<input name="reason" minlength="5" maxlength="200" required value="${esc(why)}"></label><dl class="res num" id="csum"></dl><button class="btn pri save"></button></form>`);
  const f = $('#cf', m), draw = () => {
    const more = kind === 'dn', way = more ? 'money' : how, [, say, sumOf, save, eg] = NOTE[kind];
    press('.modal [data-k]', (x) => x.dataset.k === kind);
    $$('[data-how]', m).forEach((x) => { x.hidden = x.dataset.how !== way; }); $$('[data-less]', m).forEach((x) => { x.hidden = more; }); $('[data-again]', m).hidden = kind !== 'cn'; $('[data-due]', m).hidden = !more || v.doc === 'con';
    $('#nsay', m).innerHTML = `<b class="nb">${esc(v.no)}</b><br>${say}${more ? '' : ` ${L('Up to {0}.', `<span class="nb">${cash(left)}</span>`)}`}`; f.reason.placeholder = eg;
    f.amount.required = way === 'money'; f.amount.disabled = way !== 'money'; f.amount.max = more ? '' : left.toFixed(2);
    const got = rows.filter((l) => on.has(l.item)), sub = way === 'money' ? +f.amount.value || 0 : got.reduce((a, l) => a + l.amount, 0), tax = way === 'loads' && got.length === v.lines.length ? v.tax : Math.round(sub * v.tax_rate) / 100;
    $('#csum', m).innerHTML = `${v.tax ? `<dt>${L('Subtotal')}</dt><dd>${cash(sub)}</dd><dt>${esc(v.tax_name || L('Tax'))}</dt><dd>${cash(tax)}</dd>` : ''}<dt><b>${sumOf}</b></dt><dd><b>${cash(sub + tax)}</b></dd>`;
    $('.save', m).innerHTML = svg(DOC[kind][1]) + save; $('.save', m).disabled = !sub;
  };
  $$('[data-k]', m).forEach((b) => { b.onclick = () => { kind = b.dataset.k; draw(); }; }); onPick('ch', (x) => { how = x; draw(); });
  $$('[data-c]', m).forEach((b) => { b.onclick = () => { const k = b.dataset.c; if (on.has(k)) on.delete(k); else on.add(k); b.setAttribute('aria-pressed', on.has(k)); draw(); }; });
  f.oninput = draw; draw();
  f.onsubmit = guard(async () => {
    const c = await api('note', { id: v.id, kind, reason: f.reason.value, ...(kind === 'dn' && v.doc !== 'con' ? { due: f.due.value } : {}), ...(kind === 'dn' || how === 'money' ? { amount: f.amount.value } : { items: [...on], again: kind === 'cn' && f.again.checked }) });
    itab = 'list'; istat = ''; iq = ''; await go('invoices'); toast(L('{0} issued', c.no)); invoiceModal(c);
  });
}
// Invois gabungan bulanan untuk pembeli yang tidak meminta e-invois.
async function combinePage() {
  const [from, to] = monthRange(cmon === 'last' ? -1 : 0), q = { type: cty, from, to }, r = await api('combine?' + new URLSearchParams(q)); if (page !== 'invoices' || itab !== 'con') return;
  const end = new Date(); end.setDate(1); if (cmon !== 'last') end.setMonth(end.getMonth() + 1); end.setDate(7); const over = new Date().setHours(0, 0, 0, 0) > end, by = dm(end), sale = cty === 'dispatch', n = r.rows.length, sum = r.rows.reduce((a, x) => a + x.total, 0);
  const row = (x, tag) => { const inv = x.item[0] === 'i'; return `<button type="button" class="row inv" ${inv ? `data-doc="${x.item.slice(1)}"` : `data-tk="${x.ticket_id}"`}><i class="dot ${sale ? '' : 'g-fix'}">${svg(inv ? 'invoices' : 'weigh')}</i><span class="mid"><b class="cut">${esc(inv ? x.party : L('No company on the ticket'))}</b><small class="cut">${esc(x.no)}, ${dm(x.at)}</small></span><span class="r"><b class="num">${cash(x.total)}</b>${tag || ''}</span></button>`; };
  $('#pane').innerHTML = `<div class="fbar">${pick('cy', [['dispatch', L('Sales')], ['receive', L('Purchases')]], cty, L('Type'))}${pick('cm', [['last', L('Last month')], ['this', L('This month')]], cmon, L('Period'))}</div>
    ${n ? `<section class="week ${cmon === 'last' ? 'wait' : 'calm'}"><div><b class="num">${cash(sum)}</b><span>${sale ? N(n, '1 sale is not at LHDN yet', '{0} sales are not at LHDN yet') : N(n, '1 purchase is not at LHDN yet', '{0} purchases are not at LHDN yet')}. ${cmon === 'last' ? (over ? L('It was due by {0}. Send it as soon as you can.', by) : L('Send it by {0}.', by)) : L('Wait until the month ends, then send it by {0}.', by)}</span></div><button class="btn ${cmon === 'last' ? 'pri' : ''}" id="cgo">${svg('merge')}${L('Combine and send')}</button></section>` : ''}
    <section class="card body"><div><h2>${sale ? L('Sales to combine') : L('Purchases to combine')}</h2><p class="soft">${sale ? L('For buyers who did not ask for their own e-invoice. They go to LHDN together as one e-invoice for the month.') : L('From people who are not in business, with a MyKad and self-billed switched on in Lists.')}</p></div><div class="trucks">${r.rows.map((x) => row(x)).join('') || `<div class="empty full nil"><i class="dot">${svg('check')}</i><p>${L('Nothing to combine for this month.')}</p></div>`}</div></section>
    ${r.big.length || r.bare ? `<section class="card body"><div><h2>${L('Not included')}</h2>${r.big.length ? `<p class="soft">${L('Above RM10,000 each one needs its own e-invoice. Open it and send it.')}</p>` : ''}</div>${r.big.length ? `<div class="trucks">${r.big.map((x) => row(x, x.item[0] === 'i' ? '' : `<span class="tag wait">${L('Needs a company')}</span>`)).join('')}</div>` : ''}${r.bare ? `<div class="note wait hint"><span>${N(r.bare, '1 ticket without a company has no price yet.', '{0} tickets without a company have no price yet.')}</span><button type="button" class="btn sm" id="toprice">${svg('coin')}${L('Set prices')}</button></div>` : ''}</section>` : ''}`;
  onPick('cy', (v) => { cty = v; go('invoices'); }); onPick('cm', (v) => { cmon = v; go('invoices'); });
  $$('#pane [data-doc]').forEach((b) => { b.onclick = () => openInvoice(+b.dataset.doc); }); $$('#pane [data-tk]').forEach((b) => { b.onclick = guard(() => showTicket(+b.dataset.tk)); });
  if ($('#toprice')) $('#toprice').onclick = () => { itab = 'price'; go('invoices'); };
  if (n) $('#cgo').onclick = () => combineModal(r.rows, q);
}
function combineModal(rows, q) {
  const skip = new Set(), m = modal(L('Combine {0}', dm(dayOf(q.from), { month: 'long', year: 'numeric' })), `<p class="soft">${L('Leave out buyers who asked for their own e-invoice, and send theirs one by one.')}</p><div class="trucks picks">${rows.map((x) => `<button type="button" class="row" data-c="${x.item}" aria-pressed="true"><i class="tick">${svg('check')}</i><span class="mid"><b class="cut">${esc(x.party || x.plate)}</b><small class="cut">${esc(x.no)}, ${dm(x.at)}</small></span><span class="r"><b class="num">${cash(x.total)}</b></span></button>`).join('')}</div><dl class="res num" id="csum"></dl><button class="btn pri save">${svg('send')}${L('Combine and send')}</button>`);
  const draw = () => { const on = rows.filter((x) => !skip.has(x.item)), sum = (k) => on.reduce((a, x) => a + x[k], 0); $('#csum', m).innerHTML = `<dt>${L('Subtotal')}</dt><dd>${cash(sum('amount'))}</dd>${sum('tax') ? `<dt>${L('Tax')}</dt><dd>${cash(sum('tax'))}</dd>` : ''}<dt><b>${L('Total')}</b></dt><dd><b>${cash(sum('total'))}</b></dd>`; $('.save', m).disabled = !on.length; }; draw();
  $$('[data-c]', m).forEach((b) => { b.onclick = () => { const k = b.dataset.c; if (skip.has(k)) skip.delete(k); else skip.add(k); b.setAttribute('aria-pressed', !skip.has(k)); draw(); }; });
  $('.save', m).onclick = guard(async () => { const v = await api('combine', { ...q, skip: [...skip] }); await go('invoices'); toast(L('{0} issued', v.no)); invoiceModal(v); });
}
// Kotak MyInvois dalam invois: keadaan semasa dan satu langkah seterusnya yang jelas.
function miPanel(v) {
  const x = v.mi; if (!x || (x.on === 'off' && !v.mi_status)) return '';
  const st = v.mi_status, test = (st ? v.mi_env : x.on) === 'test' ? ` <span class="tag">${L('Test')}</span>` : '', can = v.status !== 'void' && x.on !== 'off' && ['', 'invalid', 'cancelled'].includes(st), us = x.need.us.length, miss = us ? x.need.us : x.need.buyer, wait = st === 'queued' || st === 'sent';
  const [c, name] = st ? MI[st] : ['info', L('Not sent yet')];
  if (v.status === 'void' && !st) return '';
  const box = (cls, text, id, icon, label, tag = '') => `<section class="mibox ${cls}"><div class="head"><b>MyInvois${test}</b>${tag}</div><p class="small">${text}</p><div class="acts"><button type="button" class="btn" id="${id}">${svg(icon)}${label}</button></div></section>`;
  if (v.combo && !v.doc) return box(MI[v.combo.mi_status]?.[0] ?? '', L('It goes to LHDN inside the combined invoice {0}.', esc(v.combo.no)), 'miopen', 'merge', L('Open {0}', esc(v.combo.no)), v.combo.mi_status ? `<span class="tag ${MI[v.combo.mi_status][0]}">${MI[v.combo.mi_status][1]}</span>` : '');
  if (can && x.need.self) return box('', L('The supplier normally sends you the e-invoice. Issue it yourself only if they are not in business, or are overseas.'), 'mifix', 'edit', L('Set up self-billed'));
  if (can && x.need.ref) return box('', L('Send {0} to MyInvois first. This note refers to it.', esc(x.need.ref)), 'miopen', 'invoices', L('Open {0}', esc(x.need.ref)));
  const body = st === 'valid' ? `<p class="small">${L('Validated {0}', when(v.mi_valid_at))}</p>` : st === 'invalid' ? `<p class="small pre">${esc(miText(v.mi_error))}</p>` : wait ? `<p class="small">${x.busy ? `${esc(TR(x.busy))}. ${L('It will be tried again.')}` : L('This usually takes a few seconds. You can close this.')}</p>` : '';
  const need = can && miss.length ? `<p class="small">${us ? L('Your company details are missing: {0}', esc(miss.map((k) => MISS[k]).join(', '))) : L('This company is missing: {0}', esc(miss.map((k) => MISS[k]).join(', ')))}</p>` : '';
  const btn = [can && (miss.length ? `<button type="button" class="btn pri" id="mifix">${svg('edit')}${L('Complete the details')}</button>` : `<button type="button" class="btn pri" id="misend">${svg('send')}${st === 'invalid' ? L('Send again') : v.type === 'receive' ? L('Send self-billed') : L('Send to MyInvois')}</button>`), x.link && st === 'valid' && `<a class="btn" href="${esc(x.link)}" target="_blank" rel="noopener">${svg('link')}${L('Open at LHDN')}</a>`, st === 'valid' && x.on === v.mi_env && `<button type="button" class="btn" id="micheck">${svg('refresh')}${L('Check status')}</button>`].filter(Boolean).join('');
  return `<section class="mibox ${c}"><div class="head"><b>MyInvois${test}</b><span class="tag ${c}">${wait ? '<i class="spin"></i>' : ''}${name}</span></div>${body}${need}${btn && `<div class="acts">${btn}</div>`}</section>`;
}
function miWire(m, v) {
  const show = (n) => { Object.assign(v, n); if (!$('#mi', m)?.isConnected) return; const h = miPanel(v); if ($('#mi', m).dataset.h !== h) { $('#mi', m).dataset.h = h; $('#mi', m).innerHTML = h; } wire2(); };
  const poll = () => { if (!['queued', 'sent'].includes(v.mi_status)) return; setTimeout(async () => { if (!$('#mi', m)?.isConnected || m.closest('.bye')) return; try { const n = await api('invoice?id=' + v.id), was = v.mi_status; show(n); if (n.mi_status !== was && page === 'invoices' && itab === 'list') $('#irows')?.dispatchEvent(new Event('fresh')); } catch { /* cuba lagi */ } poll(); }, 2500); };
  const wire2 = () => {
    if ($('#miopen', m)) $('#miopen', m).onclick = () => openInvoice((v.combo || v.root).id);
    if ($('#misend', m)) $('#misend', m).onclick = guard(async () => { show(await api('mi-send', { id: v.id })); poll(); });
    if ($('#micheck', m)) $('#micheck', m).onclick = guard(async () => { show(await api('mi-check', { id: v.id })); toast(MI[v.mi_status]?.[1] || ''); });
    if ($('#mifix', m)) $('#mifix', m).onclick = guard(async () => {
      if (v.mi.need.us.length) { closeModal(); tab = 'mi'; return go('settings'); }
      const all = await api('lists'), p = all.party.find((x) => x.id === v.mi.party); if (!p) throw new Error(L('Add this company in Lists first'));
      nameModal('party', { ...p, needTax: true, selfb: v.type === 'receive' || p.selfb }, async () => { invoiceModal(await api('invoice?id=' + v.id)); });
    });
  };
  wire2(); poll();
}
async function priceList() {
  const list = await api('prices'); if (page !== 'invoices' || itab !== 'price') return;
  const now = Date.now(), cur = new Set(); for (const p of list) if (p.since <= now) { const k = `${p.type}|${p.product.toLowerCase()}|${p.party.toLowerCase()}`; if (![...cur].some((x) => x.k === k)) cur.add({ k, id: p.id }); }
  const live = new Set([...cur].map((x) => x.id));
  $('#pane').innerHTML = `<section class="card body"><div class="head"><div><h2>${L('Price per tonne')}</h2><p class="soft">${L('A price for one company is used before the general price. An order can have its own price.')}</p></div><button class="btn pri" id="padd">${svg('plus')}${L('Add price')}</button></div><div class="trucks">${list.map((p) => `<button type="button" class="row inv" data-pr="${p.id}"><i class="dot ${p.type === 'dispatch' ? '' : 'g-fix'}">${svg('coin')}</i><span class="mid"><b class="cut">${esc(p.product)}</b><small class="cut">${esc(p.party || L('All companies'))}, ${sideOf(p.type).toLowerCase()}${p.hub ? `, ${L('Head office').toLowerCase()}` : ''}</small></span><span class="r"><b class="num">${cash(p.price)}</b><small class="${live.has(p.id) ? '' : 'soft'}">${p.since > now ? L('From {0}', dm(p.since)) : live.has(p.id) ? L('Since {0}', dm(p.since)) : L('Old price')}</small></span></button>`).join('') || `<div class="empty full nil"><i class="dot">${svg('coin')}</i><p>${L('No prices yet. Add a price for each product you sell or buy.')}</p></div>`}</div></section>`;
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
  sendDoc({ kind: 'slip', id: t.id, no: t.ticket_no, url: `/api/pdf-slip?id=${t.id}&lang=${lang}`, phone: t.contact.phone, email: t.contact.email, back: () => showTicket(t.id), text: [`${L('Weighing slip')} ${t.ticket_no}`, `${L('Plate')}: ${t.plate}`, t.party && `${L('Company')}: ${t.party}`, t.product && `${L('Product')}: ${t.product}`, !c && t.gross != null && `${L('Gross')}: ${kg(t.gross)} kg, ${L('tare')}: ${kg(t.tare)} kg`, t.cut && `${L('Deduction')}: ${kg(t.cut)} kg (${cutText(t)})`, net != null && `${L('Net weight')}: ${kg(net)} kg`, full(t.out_at || t.in_at), '', company].filter((x) => x || x === '').join('\n') });
}
const waNumber = (s) => { const n = String(s || '').replace(/\D/g, ''); return n.startsWith('0') ? '6' + n : n; }; // 012… menjadi 6012…
// o: { kind, id, no, url, phone, email, text, more?, back? }
function sendDoc(o) {
  const touch = matchMedia('(pointer:coarse)').matches && !!navigator.canShare;
  const way = (id, icon, name, field, btn, hint, cls = '') => `<form id="${id}" class="way"><i class="dot ${cls}">${svg(icon)}</i><label>${name}<span class="copy">${field}<button class="btn ${id === 'wa' && !mods.wa ? '' : 'pri'}">${svg('send')}${btn}</button></span><small>${hint}</small></label></form>`;
  const m = modal(L('Send {0}', o.no), `${way('wa', 'chat', 'WhatsApp', `<input name="phone" type="tel" inputmode="tel" maxlength="40" ${mods.wa ? 'required' : ''} placeholder="012 345 6789" value="${esc(o.phone || '')}">`, mods.wa ? L('Send') : L('Open'), mods.wa ? L('Sent from your business number with the PDF.') : L('Opens WhatsApp with the details written out. Attach the PDF there if needed.'), 'g-lists')}
    ${mods.mail ? way('em', 'mail', 'Email', `<input name="to" type="email" required maxlength="200" placeholder="name@example.com" value="${esc(o.email || '')}">`, L('Send'), L('The PDF is attached.')) : `<p class="note">${can.system ? L('To send by email, set up the mail server in Settings, Sending.') : L('Email is not set up yet. Ask an admin.')}</p>`}
    ${acts([o.back && ['sback', 'back', L('Go back')], ['spdf2', 'file', L('Open PDF'), { href: o.url }], touch && ['share', 'link', L('Share the PDF')]])}`);
  if (o.back) $('#sback', m).onclick = guard(o.back);
  const send = async (e, x, to) => { await api('send', { kind: o.kind, id: o.id, ...o.more, lang, ...x, to }); await ticked(e.submitter); toast(L('Sent to {0}', to)); };
  $('#wa', m).onsubmit = guard(async (e) => { const v = e.target.phone.value; if (mods.wa) return send(e, { via: 'wa' }, v); const n = waNumber(v); window.open(`https://wa.me/${n.length > 7 ? n : ''}?text=${encodeURIComponent(o.text)}`, '_blank', 'noopener'); });
  if ($('#share', m)) { // fail diambil lebih awal: telefon hanya benarkan kongsi terus selepas ditekan
    let file; fetch(o.url).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) file = new File([b], `${o.no}.pdf`, { type: 'application/pdf' }); }).catch(() => {});
    $('#share', m).onclick = guard(async () => { if (!file || !navigator.canShare({ files: [file] })) throw new Error(L("This phone can't share the file. Open the PDF instead.")); await navigator.share({ files: [file], title: o.no }).catch((e) => { if (e.name !== 'AbortError') throw e; }); });
  }
  if ($('#em', m)) $('#em', m).onsubmit = guard((e) => send(e, {}, e.target.to.value));
}
