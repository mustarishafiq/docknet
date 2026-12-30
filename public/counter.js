'use strict';
// Skrin bagi baki dan penyata, eksport, laporan terperinci, peranan, WhatsApp, portal pelanggan dan kiosk.

// ---------- baki dan penyata ----------
let aside = 'dispatch', aq = '';
const AGE = () => [['current', L('Not due')], ['d30', L('1 to 30 days')], ['d60', L('31 to 60 days')], ['d90', L('61 to 90 days')], ['over', L('Over 90 days')]];
// Bar bertindan: bahagian yang lewat semakin gelap. Nilainya sentiasa ditulis di bawah.
const ageBar = (a, cls = '') => { const sum = AGE().reduce((n, [k]) => n + Math.max(0, a[k]), 0); return `<span class="agebar ${cls}" aria-hidden="true">${sum > 0 ? AGE().map(([k]) => (a[k] > 0 ? `<i class="a-${k}" style="flex-grow:${a[k] / sum}"></i>` : '')).join('') : ''}</span>`; };
const ageKey = (a) => `<dl class="agekey num">${AGE().filter(([k]) => a[k] > 0).map(([k, v]) => `<div><dt><i class="a-${k}"></i>${v}</dt><dd>${cash(a[k])}</dd></div>`).join('')}</dl>`;
async function balances() {
  const r = await api('ageing?type=' + aside); if (page !== 'invoices' || itab !== 'bal') return;
  const sale = aside === 'dispatch';
  $('#pane').innerHTML = `<div class="fbar">${pick('as', [['dispatch', L('Customers owe you')], ['receive', L('You owe suppliers')]], aside, L('Type'))}<input type="search" id="aq" class="sq" placeholder="${L('Search company')}" aria-label="${L('Search company')}" value="${esc(aq)}"></div>
    ${r.rows.length ? `<section class="card body"><div class="head"><div><span class="soft">${sale ? L('Customers owe you') : L('You owe suppliers')}</span><b class="bigcash num">${cash(r.total.total)}</b></div>${r.total.late > 0 ? `<span class="tag err">${L('{0} overdue', cash(r.total.late))}</span>` : `<span class="tag ok">${L('Nothing overdue')}</span>`}</div>${ageBar(r.total, 'tall')}${ageKey(r.total)}</section>` : ''}
    <section class="card body"><div class="head"><h2>${L('By company')}</h2>${r.rows.length ? `<a class="link" download href="/api/export-ageing?type=${aside}&lang=${lang}">${svg('download')}Excel</a>` : ''}</div><div class="trucks list" id="arows"></div></section>`;
  const draw = () => { const q = aq.toLowerCase(); sync($('#arows'), r.rows.filter((x) => x.party.toLowerCase().includes(q)), (x) => x.party, (x) => `<button type="button" class="row inv" data-party="${esc(x.party)}"><span class="ava c${x.party.length % 5}" aria-hidden="true">${esc(initials(x.party || '?'))}</span><span class="mid"><b class="cut">${esc(pname(x.party))}</b>${ageBar(x)}<small>${N(x.open, '1 unpaid document', '{0} unpaid documents')}</small></span><span class="r"><b class="num">${cash(x.total)}</b>${x.late > 0 ? `<span class="tag err num">${L('{0} overdue', cash(x.late))}</span>` : `<small>${L('Not due yet')}</small>`}</span></button>`, `<div class="empty full nil"><i class="dot">${svg('check')}</i><p>${r.rows.length ? L('Nothing matches this search.') : sale ? L('No customer owes you anything.') : L('You owe no supplier anything.')}</p></div>`); };
  draw(); $('#aq').oninput = (e) => { aq = e.target.value; draw(); };
  onPick('as', (v) => { aside = v; go('invoices'); });
  $('#arows').onclick = guard((e) => { const b = e.target.closest('[data-party]'); return b && statementModal(b.dataset.party, aside); });
}
const MOVE = { inv: [L('Invoice'), 'invoices'], dn: [L('Debit note'), 'cplus'], cn: [L('Credit note'), 'cminus'], rn: [L('Refund note'), 'refund'], pay: [L('Payment'), 'coin'] };
const monthSpan = (n) => { const [a] = monthRange(n), b = monthRange(n)[1]; return [a, b]; };
async function statementModal(party, side, when0 = 'm0') {
  const spans = { m0: [L('This month'), monthSpan(0)], m1: [L('Last month'), monthSpan(-1)], q: [L('Last 3 months'), [monthRange(-2)[0], today()]], y: [L('Last 12 months'), [monthRange(-11)[0], today()]] }, [from, to] = spans[when0][1];
  const q = new URLSearchParams({ type: side, party, from, to, lang }), s = await api('statement?' + q), sale = side === 'dispatch';
  const row = (r) => { const pay = r.kind === 'pay', tagN = pay || !r.id ? 'div' : 'button'; return `<${tagN} class="row inv" ${tagN === 'button' ? `type="button" data-doc="${r.id}"` : ''}><i class="dot ${pay ? 'g-lists' : ''}">${svg(MOVE[r.kind][1])}</i><span class="mid"><b class="cut">${esc(r.no || MOVE[r.kind][0])}</b><small class="cut">${[r.no && MOVE[r.kind][0], dm(r.at)].filter(Boolean).join(', ')}</small></span><span class="r"><b class="num ${r.credit && !r.debit ? 'good' : ''}">${r.credit && !r.debit ? '−' : ''}${cash(r.debit || r.credit)}</b><small class="num">${L('Balance {0}', cash(r.balance))}</small></span></${tagN}>`; };
  const m = modal(L('Statement'), `<section class="wsum ${sale ? '' : 'go'}"><div class="wb"><small>${sale ? L('They owe now') : L('You owe now')}</small><b class="num cash">${cash(s.closing)}</b></div><div class="wl"><div><span>${L('Opening balance')}</span><b class="num">${cash(s.opening)}</b></div><div><span>${L('Charges')}</span><b class="num">${cash(s.debit)}</b></div><div><span>${L('Paid or credited')}</span><b class="num">${s.credit ? '−' : ''}${cash(s.credit)}</b></div></div></section>
    ${s.ageing.total > 0 ? `<section class="sect"><h3>${L('How long it has been due')}</h3>${ageBar(s.ageing, 'tall')}${ageKey(s.ageing)}</section>` : ''}
    <section class="sect"><div class="head"><h3>${L('Movements')}</h3>${pick('sp', Object.entries(spans).map(([k, v]) => [k, v[0]]), when0, L('Period'))}</div><div class="trucks">${s.rows.length ? [...s.rows].reverse().map(row).join('') : `<p class="empty">${L('No movements in this period.')}</p>`}</div></section>
    ${acts([['sxl', 'sheet', 'Excel', { href: `/api/export-statement?${q}`, dl: 1 }], ['spdf', 'file', L('Open PDF'), { href: `/api/pdf-statement?${q}` }], ['ssend', 'send', L('Send'), { pri: 1 }]])}`, `<span class="mt"><h2 class="cut">${esc(pname(s.party))}</h2><small>${L('Statement of account')}</small></span>`);
  onPick('sp', guardless((v) => statementModal(party, side, v)));
  $$('[data-doc]', m).forEach((b) => { b.onclick = () => openInvoice(+b.dataset.doc); });
  $('#ssend', m).onclick = () => sendDoc({ kind: 'statement', no: L('statement'), url: `/api/pdf-statement?${q}`, phone: s.contact.phone, email: s.contact.email, more: { type: side, party: s.party, from, to }, back: () => statementModal(party, side, when0), text: [L('Statement of account'), s.party, `${dm(s.from)} – ${dm(s.to - 1)}`, `${L('Balance')}: ${cash(s.closing)}`, '', company].join('\n') });
}
const guardless = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ---------- eksport invois dan akaun ----------
const APPS = { list: L('Excel list of invoices'), pay: L('Excel list of payments'), sql: 'SQL Account', autocount: 'AutoCount', xero: 'Xero', quickbooks: 'QuickBooks Online', other: L('Another accounting system') };
let xapp = null, xside = 'dispatch', xspan = 'last';
async function exportModal() {
  const [lf, lt] = monthRange(-1), [tf, tt] = monthRange(0);
  const m = modal(L('Export'), `<form id="xf"><label>${L('What to export')}<select name="app"><optgroup label="Excel">${['list', 'pay'].map((k) => `<option value="${k}">${APPS[k]}</option>`).join('')}</optgroup><optgroup label="${L('Accounting system')}">${['sql', 'autocount', 'xero', 'quickbooks', 'other'].map((k) => `<option value="${k}">${APPS[k]}</option>`).join('')}</optgroup></select></label>
    <div class="grid tight"><label data-acc>${L('Type')}<select name="type"><option value="dispatch">${L('Sales')}</option><option value="receive">${L('Purchases')}</option></select></label><label>${L('Period')}<select name="span"><option value="last">${L('Last month')}</option><option value="this">${L('This month')}</option><option value="year">${L('Last 12 months')}</option><option value="x">${L('Choose dates')}</option></select></label></div><div class="grid tight" data-dates hidden><label>${L('From')}<input type="date" name="from" value="${lf}"></label><label>${L('To')}<input type="date" name="to" value="${lt}"></label></div></form><div id="xres" class="body" aria-live="polite"></div>${acts([['xgo', 'download', L('Download'), { pri: 1, href: '#', dl: 1 }]])}`);
  const f = $('#xf', m), box = $('#xres', m), a = $('#xgo', m); let seq = 0;
  f.app.value = xapp || 'list'; f.type.value = xside; f.span.value = xspan;
  const dates = () => (f.span.value === 'last' ? [lf, lt] : f.span.value === 'this' ? [tf, tt] : f.span.value === 'year' ? [monthRange(-11)[0], today()] : [f.from.value, f.to.value]);
  const draw = async () => {
    const my = ++seq, app = f.app.value, acc = !['list', 'pay'].includes(app), [from, to] = dates(); xapp = app; xside = f.type.value; xspan = f.span.value;
    $('[data-acc]', m).hidden = !acc; $('[data-dates]', m).hidden = f.span.value !== 'x'; const q = new URLSearchParams({ from, to, lang });
    if (!acc) { box.innerHTML = ''; a.href = `/api/export-${app === 'list' ? 'invoices' : 'payments'}?${q}&format=xlsx`; a.classList.remove('off'); return; }
    q.set('app', app); q.set('type', xside); const r = await api('books?' + q); if (my !== seq || !box.isConnected) return;
    const sale = xside === 'dispatch', codes = r.no_code.slice(0, 40), field = (k, l, v, ph) => `<label>${l}<input name="${k}" maxlength="30" autocomplete="off" value="${esc(v)}" placeholder="${ph}"></label>`;
    a.href = '/api/export-books?' + q; a.classList.toggle('off', !r.count);
    box.innerHTML = `${r.count ? `<section class="wsum plain"><div class="wb"><small>${[N(r.invoices, '1 invoice', '{0} invoices'), r.notes && N(r.notes, '1 note', '{0} notes')].filter(Boolean).join(', ')}</small><b class="num cash">${cash(r.total)}</b></div></section>` : `<p class="note">${L('No invoices in this period.')}</p>`}
      ${r.left ? `<p class="note wait">${L('{0} takes no credit notes from a file. Enter {1} by hand.', APPS[app], r.left)}</p>` : ''}
      ${r.big ? `<p class="note wait">${L('QuickBooks takes up to 100 invoices and 1,000 rows in one file. Choose a shorter period.')}</p>` : ''}
      <form id="xc" class="body"><details ${r.no_account || r.no_tax ? 'open' : ''}><summary>${L('Account codes')}</summary><div class="grid tight">${field(sale ? 'accSales' : 'accPurchase', sale ? L('Sales account') : L('Purchase account'), sale ? r.set.accSales : r.set.accPurchase, sale ? '500-000' : '610-000')}${field('accTax', L('Tax code'), r.set.accTax, app === 'xero' ? 'Sales Tax on Imports' : 'SR')}${['xero', 'quickbooks', 'other'].includes(app) ? field('accNoTax', L('Code when there is no tax'), r.set.accNoTax, 'Tax Exempt') : ''}</div></details>
      ${codes.length ? `<details open><summary>${N(r.no_code.length, '1 company without an account code', '{0} companies without an account code')}</summary><p class="soft small">${sale ? L('Use the customer code from {0}.', APPS[app]) : L('Use the supplier code from {0}.', APPS[app])}</p><div class="codes">${codes.map((p) => `<label><span class="cut">${esc(pname(p))}</span><input data-code="${esc(p)}" maxlength="30" autocomplete="off" placeholder="${sale ? '300-A001' : '400-A001'}"></label>`).join('')}</div></details>` : ''}<button class="btn" id="xsave">${svg('check')}${L('Save codes')}</button></form>
      <p class="soft small">${{ sql: L('Open this file in the SQL Account Excel import program, one sheet at a time, and match the columns.'), autocount: L('In AutoCount, open File, Import From Excel, and choose A/R or A/P.'), xero: sale ? L('In Xero, open Invoices, then Import.') : L('In Xero, open Bills, then Import.'), quickbooks: L('In QuickBooks, turn on custom transaction numbers, then open Settings, Import data.'), other: L('One row for each load, with the tax on its own.') }[app]} ${['sql', 'other'].includes(app) ? '' : L('Check the column names on the import screen the first time.')}</p>`;
    $('#xc', m).onsubmit = guard(async (e) => { const list = $$('[data-code]', m).filter((x) => x.value.trim()).map((x) => ({ party: x.dataset.code, code: x.value })); await api('books', { ...values(e.target), accApp: app, ...(list.length ? { codes: list } : {}) }); await ticked(e.submitter); toast(L('Codes saved')); await draw(); });
  };
  f.onchange = guardless(draw); f.onsubmit = (e) => e.preventDefault(); await draw();
}

// ---------- laporan ----------
let rtab = 'over', rby = 'product', rspan = 'this', rfrom, rto;
const BYS = () => [['product', L('By product')], ['party', L('By company')], ['plate', L('By lorry')], ['driver', L('By driver')], ['day', L('By day')], ['month', L('By month')], ['hour', L('By hour')]];
const reportTabs = () => { const h = tabs('rt', [['over', L('Overview')], ['detail', L('Details')]], rtab); return h; };
const wireReport = () => $$('[data-rt]').forEach((b) => { b.onclick = () => { rtab = b.dataset.rt; go('summary'); }; });
async function detailReport() {
  if (rspan !== 'x') [rfrom, rto] = rspan === 'today' ? [today(), today()] : rspan === 'week' ? [dayAgo(6), today()] : rspan === 'year' ? [monthRange(-11)[0], today()] : monthRange(rspan === 'last' ? -1 : 0);
  const q = new URLSearchParams({ from: rfrom, to: rto, at, by: rby, lang }), r = await api('breakdown?' + q); if (page !== 'summary' || rtab !== 'detail') return;
  const time = ['day', 'month', 'hour'].includes(rby), top = Math.max(...r.rows.map((x) => x.receive + x.dispatch), 1), nm = (x) => (rby === 'day' ? dm(dayOf(x), { weekday: 'short', day: 'numeric', month: 'short' }) : rby === 'month' ? dm(dayOf(x + '-01'), { month: 'long', year: 'numeric' }) : TR(x));
  $('main').innerHTML = `<div class="head"><h1>${L('Reports')}</h1>${dlMenu([['Excel', 'sheet', `/api/export-report?${q}`, 1], ['PDF', 'file', `/api/pdf-report?${q}`]])}</div>${reportTabs()}
    <form class="fbar rf" id="rf">${pick('by', BYS(), rby, L('Group'))}${pick('rs', [['today', L('Today')], ['week', L('Last {0} days', 7)], ['this', L('This month')], ['last', L('Last month')], ['year', L('Last 12 months')], ['x', L('Choose dates')]], rspan, L('Period'))}${atPick()}${rspan === 'x' ? `<input name="from" type="date" required value="${rfrom}" aria-label="${L('From')}"><input name="to" type="date" required value="${rto}" aria-label="${L('To')}">` : ''}</form>
    <section class="card body"><div class="rsum"><div><small>${L('Loads')}</small><b class="num">${kg(r.loads)}</b></div><div><small>${L('Received')}</small><b class="num">${tan(r.receive)} t</b></div><div><small>${L('Dispatched')}</small><b class="num">${tan(r.dispatch)} t</b></div></div>
    ${r.rows.length ? `<table class="rep"><thead><tr><th>${BYS().find(([k]) => k === rby)[1].replace(/^(By|Ikut) /, '').replace(/^./, (x) => x.toUpperCase())}</th><th class="n">${L('Loads')}</th><th class="n">${L('Received (t)')}</th><th class="n">${L('Dispatched (t)')}</th><th class="n">${L('Average load (t)')}</th><th class="n">${L('Time on site')}</th></tr></thead><tbody>${r.rows.slice(0, 200).map((x) => `<tr><td><b class="${time ? '' : 'cut'}">${esc(nm(x.name))}</b><span class="split" aria-hidden="true"><i style="width:${x.receive / top * 100}%"></i><i style="width:${x.dispatch / top * 100}%"></i></span></td><td class="n num" data-h="${L('Loads')}">${x.loads}</td><td class="n num" data-h="${L('Received')}">${tan(x.receive)}</td><td class="n num" data-h="${L('Dispatched')}">${tan(x.dispatch)}</td><td class="n num" data-h="${L('Average')}">${tan(x.average)}</td><td class="n num" data-h="${L('Time')}">${x.minutes == null ? '–' : x.minutes < 60 ? `${x.minutes} min` : L('{0}h {1}m', Math.floor(x.minutes / 60), x.minutes % 60)}</td></tr>`).join('')}</tbody></table><div class="key"><span>${L('Received')}</span><span>${L('Dispatched')}</span></div>` : `<div class="empty full nil"><i class="dot">${svg('summary')}</i><p>${L('No completed loads in this period.')}</p></div>`}</section>`;
  wireReport(); onPick('by', (v) => { rby = v; go('summary'); }); onPick('rs', (v) => { rspan = v; go('summary'); }); onAt();
  $('#rf').onchange = (e) => { const f = e.currentTarget; if (!['from', 'to'].includes(e.target.name) || !f.checkValidity()) return; rfrom = f.from.value; rto = f.to.value; go('summary'); };
}
// Satu butang muat turun dengan pilihan jenis fail. list: [nama, ikon, alamat, muatTurun]
const dlMenu = (list) => `<span class="morebox down"><button type="button" class="btn" data-more aria-expanded="false">${svg('download')}<span>${L('Download')}</span></button><span class="pop" hidden>${list.map(([t, i, href, dl]) => `<a href="${href}" ${dl ? 'download' : 'target="_blank" rel="noopener"'}>${svg(i)}<span>${t}</span></a>`).join('')}</span></span>`;

// ---------- pengguna dan peranan ----------
const ROLE = { admin: [L('Admin'), L('Everything, including settings and users')], supervisor: [L('Supervisor'), L('Weighing, corrections, lists and orders')], operator: [L('Operator'), L('Weighing, queue and yard')], accounts: [L('Accounts'), L('Invoices, payments, lists and orders. No weighing.')], viewer: [L('Viewer'), L('Sees records and reports, changes nothing')] };
const rolePick = (cur) => `<div class="roles" role="radiogroup" aria-label="${L('Role')}">${Object.entries(ROLE).map(([k, [n, t]]) => `<label class="role"><input type="radio" name="role" value="${k}" ${k === cur ? 'checked' : ''}><span><b>${n}</b><small>${t}</small></span></label>`).join('')}</div>`;
async function usersTab() {
  const users = await api('users'); if (!$('#pane')) return;
  const on = users.filter((u) => u.active), off = users.filter((u) => !u.active), row = (u) => `<button type="button" class="row inv" data-u="${u.id}"><span class="ava c${u.id % 5}" aria-hidden="true">${esc(initials(u.name))}</span><span class="mid"><b class="cut">${esc(u.name)}</b><small class="cut">${esc(u.username)}${u.id === me.id ? `, ${L('you')}` : ''}</small></span><span class="r"><span class="tag ${u.active ? { admin: 'info', supervisor: 'ok', accounts: 'wait' }[u.role] || '' : ''}">${ROLE[u.role]?.[0] || u.role}</span></span></button>`;
  $('#pane').innerHTML = `<div class="two"><section class="card body"><div class="head"><h2>${L('Users')}</h2><button class="btn pri" id="add">${svg('plus')}${L('Add user')}</button></div><div class="trucks">${on.map(row).join('')}</div>${off.length ? `<details><summary>${N(off.length, '1 inactive account', '{0} inactive accounts')}</summary><div class="trucks">${off.map(row).join('')}</div></details>` : ''}</section>
    <section class="card body"><h2>${L('What each role can do')}</h2><ul class="rolelist">${Object.values(ROLE).map(([n, t]) => `<li><b>${n}</b><small>${t}</small></li>`).join('')}</ul></section></div>`;
  $('#add').onclick = () => {
    const m = modal(L('Add user'), `<form><div class="grid tight"><label>${L('Name')}<input name="name" required maxlength="80"></label><label>Username<input name="username" required maxlength="40" autocapitalize="none" autocomplete="off"></label></div><label>Password<input name="password" type="password" minlength="8" required autocomplete="new-password"><small>${L('At least 8 characters')}</small></label><div class="body"><h3>${L('Role')}</h3>${rolePick('operator')}</div><button class="btn pri save">${svg('plus')}${L('Add user')}</button></form>`);
    $('form', m).onsubmit = guard(async (e) => { await api('users', values(e.target)); closeModal(); toast(L('User added')); go('settings'); });
  };
  $$('[data-u]').forEach((b) => { b.onclick = () => {
    const u = users.find((x) => x.id === +b.dataset.u), self = u.id === me.id, send = async (x, msg) => { await api('users/update', { id: u.id, ...x }); closeModal(); toast(msg); go('settings'); };
    const m = modal(u.name, `${self ? '' : `<div class="body"><h3>${L('Role')}</h3><form id="ur">${rolePick(u.role)}</form></div>`}<details ${self ? 'open' : ''}><summary>${L('Change password')}</summary><form id="up"><label>${L('New password')}<input name="password" type="password" minlength="8" required autocomplete="new-password"><small>${L('At least 8 characters')}</small></label><button class="btn">${svg('key')}${L('Change password')}</button></form></details>${self ? '' : acts([['act', u.active ? 'off' : 'eye', u.active ? L('Deactivate') : L('Reactivate'), { red: u.active }], ['ursave', 'check', L('Save'), { pri: 1, form: 'ur' }]])}`, `<span class="mt"><h2 class="cut">${esc(u.name)}</h2><small>${esc(u.username)}</small></span>`);
    $('#up', m).onsubmit = guard((e) => send(values(e.target), L('Password changed')));
    if (self) return;
    $('#ur', m).onsubmit = guard((e) => send(values(e.target), L('Role saved')));
    $('#act', m).onclick = guard(() => send({ active: !u.active }, u.active ? L('Account deactivated') : L('Account activated')));
  }; });
}

// ---------- WhatsApp dalam Tetapan ----------
const waCard = (c, a) => `<form class="card" id="waf"><h2>WhatsApp</h2><p class="soft">${L('Sends slips, invoices and statements by itself from your own WhatsApp Business number, through Meta.')}</p><div class="grid tight">${inp(c, 'waPhoneId', L('Phone number ID'), 'maxlength="30" inputmode="numeric" autocomplete="off" placeholder="106540352242922"')}${secret(a.has, 'waToken', L('Access token'))}</div><label>${L('Message language')}<select name="waLang"><option value="en">English</option><option value="ms" ${c.waLang === 'ms' ? 'selected' : ''}>Melayu</option></select></label><div class="acts">${c.waPhoneId && a.has.waToken ? `<button type="button" class="btn" id="watest">${svg('link')}${L('Test')}</button>` : ''}<button type="button" class="btn" id="wahow">${svg('book')}${L('Message templates')}</button><button class="btn pri">${svg('check')}${L('Save')}</button></div></form>`;
const autoCard = (c, a) => { const mail = !!(c.smtpHost && c.mailFrom), w = !!(c.waPhoneId && a.has.waToken), box = (k, on, ok, l) => `<td><label class="tk"><input type="checkbox" role="switch" name="${k}" ${on ? 'checked' : ''} ${ok ? '' : 'disabled'} aria-label="${l}"></label></td>`; const row = (n, t, k) => `<tr><th scope="row"><b>${n}</b><small>${t}</small></th>${box('mail' + k, c['mail' + k], mail, `${n}, Email`)}${box('wa' + k, c['wa' + k], w, `${n}, WhatsApp`)}</tr>`;
  return `<form class="card" id="auto2"><h2>${L('Sent automatically')}</h2><table class="autot"><thead><tr><td></td><th>Email</th><th>WhatsApp</th></tr></thead><tbody>${row(L('Weighing slips'), L('When a lorry leaves'), 'Slips')}${row(L('Invoices'), L('When one is issued'), 'Invoices')}${row(L('Statements'), L('On the 1st, for customers who owe'), 'Statements')}</tbody></table><p class="soft small">${mail && w ? L('Goes to the email and phone saved for the company in Lists.') : !mail && !w ? L('Set up the mail server or WhatsApp first.') : !w ? L('Set up WhatsApp to use the second column.') : L('Set up the mail server to use the first column.')}</p>${saveBtn()}</form>`; };
function wireWa(c) {
  const f = $('#waf'); wire(f);
  if ($('#watest')) $('#watest').onclick = guard(async () => { const r = await api('wa-test', {}); toast(L('Connected: {0}', [r.name, r.phone].filter(Boolean).join(', '))); });
  $('#wahow').onclick = guard(async () => {
    const { templates: t } = await api('wa'), wl = $('[name=waLang]', f).value, NAME = { slip: L('Weighing slip'), invoice: L('Invoice'), receipt: L('Receipt'), statement: L('Statement') };
    const m = modal(L('Message templates'), `<p>${L('WhatsApp only lets a business start a chat with an approved message. Add these four in WhatsApp Manager, category Utility, with a document header.')}</p>${Object.entries(t).map(([k, v]) => `<section class="sect"><h3>${NAME[k]}</h3>${copyRow(L('Template name'), `docknet_${k}`)}<label>${L('Message text')}<span class="copy"><textarea readonly rows="3">${esc(v[wl])}</textarea><button type="button" class="btn" data-copy aria-label="${L('Copy')}">${svg('copy')}</button></span></label></section>`).join('')}`);
    copies(m);
  });
}

// ---------- portal pelanggan ----------
function portalBox(x) {
  if (!can.money) return '';
  const url = x.portal_key ? portalUrl(x.portal_key) : '';
  return `<section class="sect" id="ptl"><div class="head"><h3>${L('Customer portal')}</h3>${url ? `<span class="tag ok">${L('On')}</span>` : ''}</div><p class="soft small">${L('A private link where this company sees its own loads, orders, invoices and statement.')}</p>${url ? `${copyRow(L('Portal link'), url, x.portal_seen ? L('Last opened {0}', when(x.portal_seen)) : L('Not opened yet'))}${/^https?:\/\/(localhost|127\.)/.test(url) ? `<p class="note wait">${L('This link only works on this PC. Set the web address in Settings, Connections.')}</p>` : ''}<div class="acts"><button type="button" class="btn" data-portal="off">${svg('off')}${L('Turn off')}</button><button type="button" class="btn" data-portal="renew">${svg('refresh')}${L('New link')}</button><a class="btn" target="_blank" rel="noopener" href="${esc(url)}">${svg('eye')}${L('Open')}</a></div>` : `<button type="button" class="btn" data-portal="on">${svg('link')}${L('Create the link')}</button>`}</section>`;
}
const portalUrl = (k) => `${mods.url || location.origin}/portal.html?lang=${lang}#${k}`;
function wirePortal(m, x) {
  copies(m);
  $$('[data-portal]', m).forEach((b) => { b.onclick = guard(async () => { const act = b.dataset.portal, r = await api('portal-link', { id: x.id, act }); Object.assign(x, { portal_key: r.key, portal_seen: null }); toast({ on: L('Portal link created'), renew: L('The old link no longer works'), off: L('Portal turned off') }[act]); $('#ptl', m).outerHTML = portalBox(x); wirePortal(m, x); }); });
}

// ---------- kiosk ----------
function kioskCard(s, base) {
  return `<section class="card body" id="ksk" data-part="screens"><h2>${L('Driver kiosk')}</h2><p class="soft">${L('Drivers type their plate and weigh in or out themselves on a touch screen. Trailers, overloads and anything unusual still go to the operator.')}</p><label>${L('Where the driver stands')}<select id="kmode">${[[0, L('Kiosk is off')], [1, L('In the lorry, at the window')], [2, L('Outside, off the weighbridge')]].map(([k, v]) => `<option value="${k}" ${s.kiosk === k ? 'selected' : ''}>${v}</option>`).join('')}</select><small>${L('This decides if the weight of the driver is taken off.')}</small></label>${s.kiosk ? `${copyRow(L('Kiosk link'), `${base}/kiosk.html?lang=${lang}#${s.kiosk_key}`)}<div class="acts"><button type="button" class="btn" id="krenew">${svg('refresh')}${L('Make a new link')}</button><a class="btn" target="_blank" rel="noopener" href="/kiosk.html?lang=${lang}#${s.kiosk_key}">${svg('tap')}${L('Open')}</a></div>` : ''}</section>`;
}

Object.assign(FIELD, { role: L('Role'), acc_code: L('Account code'), accApp: L('Accounting system'), accSales: L('Sales account'), accPurchase: L('Purchase account'), accTax: L('Tax code'), accNoTax: L('Code when there is no tax'), publicUrl: L('Web address'), waPhoneId: L('Phone number ID'), waToken: L('Access token'), waLang: L('Message language'), mailInvoices: `${L('Invoices')}, Email`, mailStatements: `${L('Statements')}, Email`, waSlips: `${L('Weighing slips')}, WhatsApp`, waInvoices: `${L('Invoices')}, WhatsApp`, waStatements: `${L('Statements')}, WhatsApp`, kiosk: L('Driver kiosk') });
