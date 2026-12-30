'use strict';
// Ibu pejabat: semua tapak dalam satu skrin. Rekod di sini untuk dibaca; pembetulan dibuat di tapak itu sendiri.
let stab = 'over', ssite = '', sdays = 14, srange = 6, sf = null, sboxq = '', sinv = '', sinvq = '', siteList = [];
const online = (s) => s.seen_at && Date.now() - s.seen_at < 45e3;
const SEEN = (s) => (online(s) ? `<span class="tag ok">${L('Online')}</span>` : s.seen_at ? `<span class="tag err">${L('Offline')}</span>` : `<span class="tag wait">${L('Not connected yet')}</span>`);
const PHASE = { ready: 'ok', locked: 'info', low: '', moving: 'wait' };
const sitePick = () => (siteList.length < 2 ? '' : pick('ss', [['', L('All sites')], ...siteList.map((s) => [s.id, s.name])], ssite, L('Site')));
const onSite = () => onPick('ss', (v) => { ssite = v; go('sites'); });
async function sitesPage() {
  const first = await api(`sites?days=${sdays}&site=${ssite}`); if (page !== 'sites') return;
  siteList = first.sites; if (ssite && !siteList.some((s) => String(s.id) === String(ssite))) { ssite = ''; return sitesPage(); }
  const admin = me.role === 'admin';
  $('main').innerHTML = `<div class="head"><h1>${L('Sites')}</h1>${admin ? `<button class="btn pri" id="sadd">${svg('plus')}${L('Add site')}</button>` : ''}</div>${tabs('st', [['over', L('Overview')], ['rec', L('Records')], ['yard', 'Yard'], ...(admin && mods.invoices ? [['inv', L('Invoices')]] : [])], stab)}<div id="pane" class="body"></div>`;
  $$('[data-st]').forEach((b) => { b.onclick = () => { stab = b.dataset.st; go('sites'); }; });
  if (admin) $('#sadd').onclick = addSite;
  await ({ over: () => siteOver(first), rec: siteRecords, yard: siteYard, inv: siteInvoiceList })[stab]();
}

// ---------- ringkasan semua tapak ----------
// Satu weighbridge: warna ikut lampu isyarat, dengan gambar lori apabila ada berat.
function liveTile(s, x) {
  const on = online(s) && x.status !== 'offline', load = on && x.value > 0, st = !on ? 'gone' : !load ? 'low' : x.status;
  const [t, c] = !on ? [L('No signal'), 'off'] : !load ? [L('Empty'), ''] : [LOOK[st]?.[0] || '', PHASE[st] ?? LOOK[st]?.[1] ?? ''];
  return `<span class="lt ${c}"><span class="lt-t"><small class="cut">${esc(x.name)}</small><i>${t}</i></span><b class="num">${on ? `${kg(x.value || 0)}<small> kg</small>` : '–'}</b>${load ? '<img src="lori.webp" alt="">' : ''}</span>`;
}
let dayMax = 1;
const dayBar = (k, v, c) => `<span class="db ${c}"><small>${k}</small><b class="num">${tan(v)} t</b><i><u style="width:${v / dayMax * 100}%"></u></i></span>`;
const siteCard = (s) => {
  const wait = !s.seen_at, info = wait ? L('Enter its key on the DockNet there') : online(s) ? `${L('{0} on site, {1} in the yard', s.inside, s.yard)}${s.sim && s.tickets ? `, ${L('Simulated').toLowerCase()}` : ''}` : L('Last seen {0}', when(s.seen_at));
  return `<button type="button" class="srow ${wait ? 'wait' : ''}" data-s="${s.id}"><span class="sid"><i class="dot ${wait ? 'g-wait' : online(s) ? 'g-ok' : 'g-err'}">${svg(s.self ? 'head' : 'sites')}</i><span class="mid"><b class="cut">${esc(s.name)}</b><span class="tags">${SEEN(s)}</span><small>${info}</small></span></span>
  ${wait ? `<span class="sgo"><span class="btn">${svg('link')}${me.role === 'admin' ? L('Finish connecting') : L('Details')}</span></span>` : `<span class="sl">${s.scales.map((x) => liveTile(s, x)).join('')}</span><span class="sd">${dayBar(L('Received today'), s.today.receive, 'in')}${dayBar(L('Dispatched today'), s.today.dispatch, 'out')}<small>${N(s.loads, '1 load today', '{0} loads today')}</small></span>`}</button>`;
};
async function siteOver(d) {
  const sum = (k) => d.days.reduce((a, x) => a + x[k], 0), up = d.sites.filter(online).length;
  if (!d.sites.length) {
    $('#pane').innerHTML = `<section class="card body emptys"><i class="dot">${svg('sites')}</i><h2>${L('No sites connected yet')}</h2><p class="soft">${me.role === 'admin' ? L('Press Add site to get a key, then enter it on the DockNet at that site in Settings, Head office.') : L('Ask an admin to connect the first site.')}</p></section>`; return;
  }
  $('#pane').innerHTML = `<div class="fbar">${sitePick()}${pick('sd', [7, 14, 30, 90].map((n) => [n, L('Last {0} days', n)]), sdays, L('Period'))}</div>
    <div class="tiles"><div class="tile t1"><span>${L('Received')}</span><b class="num">${tan(sum('receive'))} t</b><span class="soft small">${L('from suppliers')}</span></div><div class="tile t2"><span>${L('Dispatched')}</span><b class="num">${tan(sum('dispatch'))} t</b><span class="soft small">${L('to customers')}</span></div>
      <div class="tile"><span>${L('Completed tickets')}</span><b class="num">${kg(d.count)}</b><span class="soft small">${L('{0} on site, {1} in the yard', d.inside, d.yard)}</span></div><div class="tile ${up < d.sites.length ? 't4' : 't3'}"><span>${L('Sites online')}</span><b class="num" id="supn">${up} / ${d.sites.length}</b><span class="soft small">${L('updated every few seconds')}</span></div></div>
    <div class="srows list"></div>${dayChart(d, sdays)}`;
  let cur = d.sites;
  const draw = () => { dayMax = Math.max(1, ...cur.flatMap((x) => [x.today.receive, x.today.dispatch])); sync($('.srows'), cur.filter((s) => !ssite || String(s.id) === String(ssite)), (s) => s.id, siteCard, ''); };
  draw(); chartTips(d); onSite(); onPick('sd', (v) => { sdays = +v; go('sites'); });
  $('.srows').onclick = (e) => { const c = e.target.closest('[data-s]'); if (c) siteModal(cur.find((s) => s.id === +c.dataset.s)); };
  let busyNow = false;
  clearInterval(pageTimer); pageTimer = setInterval(async () => {
    if (busyNow || document.hidden || !$('.srows')) return; busyNow = true;
    try { const r = await api('sites?days=1'); if (page === 'sites' && $('.srows')) { cur = r.sites; siteList = r.sites; draw(); $('#supn').textContent = `${cur.filter(online).length} / ${cur.length}`; } } catch { /* cuba lagi */ } finally { busyNow = false; }
  }, 5000);
}

// ---------- tapak: tambah, namakan, kunci ----------
const headUrl = () => location.origin;
function showKey(r, again) {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const n = modal(again ? L('New key for {0}', r.name) : L('{0} added', r.name), `${HOW()}${copyRow(L('Head office address'), headUrl())}${copyRow(L('Site key'), r.key, L('It is shown only once.'))}${local ? `<p class="note wait">${L('This address only works on this PC. Use the address other sites can reach. The README explains how.')}</p>` : ''}<button class="btn pri save" id="kok">${svg('check')}${L('Done')}</button>`);
  copies(n); $('#kok', n).onclick = closeModal;
}
function addSite() {
  const m = modal(L('Add site'), `<form><label>${L('Site name')}<input name="name" required minlength="2" maxlength="40" placeholder="${L('Example: Klang')}"><small>${L('Each site gets its own key.')}</small></label><button class="btn pri save">${svg('plus')}${L('Add site')}</button></form>`);
  $('form', m).onsubmit = guard(async (e) => { const r = await api('site', values(e.target)); await go('sites'); showKey(r); });
}
const HOW = () => `<ol class="how"><li>${L('On the DockNet at that site, open Settings, Head office.')}</li><li>${L('Choose This is a site.')}</li><li>${L('Enter the address and key, then save.')}</li></ol>`;
function siteModal(s) {
  const admin = me.role === 'admin', wait = !s.seen_at, item = (id, i, t, v = '', c = '') => `<button type="button" id="${id}" class="${c}">${svg(i)}<span>${t}</span><small>${v}</small>${svg('right')}</button>`;
  const m = modal(s.name, `<div class="head"><span class="tags">${SEEN(s)}</span><span class="small soft">${s.seen_at && !online(s) ? L('Last seen {0}', when(s.seen_at)) : ''}</span></div>
    ${wait ? (admin ? `${HOW()}<p class="soft small">${L('The key was shown once, when this site was added. Lost it? Create a new one.')}</p><button type="button" class="btn pri save" id="skey">${svg('key')}${L('Create new key')}</button>` : `<p>${L('Waiting for an admin to connect this site.')}</p>`)
    : `<div class="sl">${s.scales.map((x) => liveTile(s, x)).join('')}</div><div class="calc"><div><span class="soft small">${L('Received today')}</span><b class="num">${tan(s.today.receive)} t</b></div><div><span class="soft small">${L('Dispatched today')}</span><b class="num">${tan(s.today.dispatch)} t</b></div><div><span class="soft small">${L('Loads')}</span><b class="num">${s.loads}</b></div></div>${s.waiting ? `<p class="note wait">${L('{0} records still to arrive', kg(s.waiting))}</p>` : ''}
    <div class="menu">${item('srec', 'records', L('Tickets'), kg(s.tickets))}${item('syard', 'yard', 'Yard', s.yard)}</div>`}
    ${admin ? `<div class="menu">${item('sname', 'fix', L('Change the name'))}${s.self ? '' : `${wait ? '' : item('skey', 'key', L('Create new key'), `…${esc(s.hint)}`)}${item('sdel', 'trash', L('Remove this site'), '', 'red')}`}</div>` : ''}`);
  const to = (t) => () => { closeModal(); ssite = s.id; stab = t; go('sites'); };
  if (!wait) { $('#srec', m).onclick = to('rec'); $('#syard', m).onclick = to('yard'); }
  if (!admin) return;
  $('#sname', m).onclick = () => { const n = modal(L('Change the name'), `<form><label>${L('Site name')}<input name="name" required minlength="2" maxlength="40" value="${esc(s.name)}"></label><button class="btn pri save">${svg('check')}${L('Save')}</button></form>`); $('form', n).onsubmit = guard(async (e) => { await api('site', { id: s.id, ...values(e.target) }); closeModal(); toast(L('Site updated')); await go('sites'); }); };
  if (s.self) return;
  $('#skey', m).onclick = wait ? guard(async () => showKey(await api('site', { id: s.id, renew: true }), true)) : () => { const n = modal(L('New key for {0}', s.name), `<p>${L('The old key stops working straight away. Enter the new one at the site.')}</p><button class="btn pri save">${svg('key')}${L('Create key')}</button>`); $('.save', n).onclick = guard(async () => showKey(await api('site', { id: s.id, renew: true }), true)); };
  $('#sdel', m).onclick = () => { const n = modal(L('Remove {0}', s.name), `<p>${s.tickets ? L('Its {0} tickets are removed from the head office. The records at the site are not touched.', kg(s.tickets)) : L('This site has not sent anything yet.')}</p><div class="acts"><button class="btn" id="no">${svg('back')}${L('Go back')}</button><button class="btn red" id="yes">${svg('trash')}${L('Remove')}</button></div>`); $('#no', n).onclick = closeModal; $('#yes', n).onclick = guard(async () => { await api('site', { id: s.id, remove: true }); closeModal(); toast(L('Removed')); ssite = ''; await go('sites'); }); };
}

// ---------- rekod semua tapak ----------
async function siteRecords() {
  sf ||= { q: '', status: '' };
  if (srange !== 'x') { sf.from = dayAgo(srange); sf.to = today(); }
  $('#pane').innerHTML = `<section class="card body"><form class="filters"><label class="q">${L('Search')}<input name="q" type="search" placeholder="${L('Plate, container, company, DO')}" value="${esc(sf.q)}"></label>${siteList.length > 1 ? `<label>${L('Site')}${sitePick()}</label>` : ''}<label>${L('Period')}${pick('sr', PERIODS(), srange, L('Period'))}</label><label ${srange === 'x' ? '' : 'hidden'}>${L('From')}<input name="from" type="date" required value="${sf.from}"></label><label ${srange === 'x' ? '' : 'hidden'}>${L('To')}<input name="to" type="date" required value="${sf.to}"></label><label>Status<select name="status"><option value="">${L('All')}</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${sf.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label></form>
    <div class="head"><p class="soft" id="total"></p><a class="btn" id="scsv" download>${svg('download')}${L('Download CSV')}</a></div><table class="rec"><thead><tr><th>${L('Plate')}</th><th>${L('Site')}</th><th>${L('Company and product')}</th><th>${L('In')}</th><th>${L('Out')}</th><th class="n">Net</th><th>Status</th></tr></thead><tbody></tbody></table><button class="btn" id="more" hidden>${svg('plus')}${L('Show more')}</button></section>`;
  let offset = 0, seq = 0;
  const load = async (more) => {
    const my = ++seq; if (!more) offset = 0;
    const qs = new URLSearchParams({ ...sf, site: ssite }); $('#scsv').href = `/api/export-sites?${qs}&lang=${lang}`;
    const r = await api(`site-tickets?${qs}&offset=${offset}`); if (my !== seq || page !== 'sites' || stab !== 'rec') return;
    $('#total').textContent = `${N(r.total, '1 ticket', '{0} tickets')}. ${L('Received {0} kg, dispatched {1} kg.', kg(r.received), kg(r.dispatched))}`;
    const html = r.rows.map((t) => { const about = [VEHICLE[t.vehicle], t.product].filter(Boolean).join(', '); return `<tr data-id="${t.id}" data-site="${t.site_id}" tabindex="0"><td><span class="plate">${esc(t.plate)}</span></td><td class="hide"><b>${esc(t.site)}</b><br><span class="soft small">${esc(t.ticket_no)}</span></td><td class="hide">${esc(t.party || '–')}<br><span class="soft small">${esc(about)}</span></td><td class="small when"><span class="only cut"><b>${esc(t.site)}</b>, ${esc([t.party, about].filter(Boolean).join(', '))}</span><span class="soft">${when2(t.in_at)}</span></td><td class="small hide soft">${when2(t.out_at)}</td><td class="n num net"><b>${t.net == null ? '–' : kg(t.net) + ' kg'}</b></td><td class="st">${tag(t.status)}</td></tr>`; }).join('');
    const tb = $('.rec tbody'); if (more) tb.insertAdjacentHTML('beforeend', html); else tb.innerHTML = html || `<tr><td colspan="7" class="empty">${L('No records match this search.')}</td></tr>`;
    offset += r.rows.length; $('#more').hidden = offset >= r.total;
    $$('tr[data-id]').forEach((tr) => { tr.onclick = () => siteTicket(tr.dataset.site, tr.dataset.id).catch((e) => toast(e.message, true)); tr.onkeydown = (e) => { if (e.key === 'Enter') tr.onclick(); }; });
  };
  onSite(); if ($('[data-pick=ss]')) $('[data-pick=ss]').oninput = (e) => e.stopPropagation();
  onPick('sr', (v) => { srange = v === 'x' ? 'x' : +v; go('sites'); });
  const f = $('.filters'); let timer; f.onsubmit = (e) => e.preventDefault();
  f.oninput = () => { if (!f.checkValidity()) return; sf = values(f); clearTimeout(timer); timer = setTimeout(() => load().catch((e) => toast(e.message, true)), 250); };
  $('#more').onclick = guard(() => load(true)); await load();
}
async function siteTicket(site, id) {
  const t = await api(`site-ticket?site=${site}&id=${id}`), c = t.vehicle === 'container', d = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  const src = (s) => (s === 'manual' || s === 'sim' ? ` <span class="tag wait">${SOURCE[s]}</span>` : s === 'tare' ? ` <span class="tag info">${SOURCE[s]}</span>` : ''), one = (l, w, a, by, s, nm) => d(l, a && `<b class="num">${kg(w)} kg</b>${src(s)}<br><span class="soft small">${when(a)}, ${esc(by)}${nm ? `<br>${esc(nm)}` : ''}</span>`);
  modal(t.ticket_no, `<div class="head"><span class="plate" style="font-size:1.35rem">${esc(t.plate)}</span><span class="tags"><span class="tag info">${esc(t.site)}</span>${tag(t.status)}</span></div>
    ${c ? '' : `${calcBox(t)}`}
    ${t.boxes.length ? `<div class="units">${t.boxes.map((b) => `<div class="unit"><div class="head"><b>${esc(KIND[b.kind])} ${esc(b.number)}</b><span class="tag ${b.state === 'full' ? 'kont' : ''}">${STATE[b.state]}</span></div><span class="w3"><span><small>${L('Empty')}</small>${kg(b.empty_w)}</span><span><small>${L('Loaded')}</small>${kg(b.full_w)}</span><span><small>${L('Goods (kg)')}</small><b>${kg(b.net)}</b></span></span>${b.cut ? `<small>${L('{0} kg deducted', kg(b.cut))}</small>` : ''}</div>`).join('')}</div>` : ''}
    <dl>${d(L('Vehicle'), VEHICLE[t.vehicle])}${c ? '' : d(L('Purpose'), TYPE[t.type])}${d(L('Company'), esc(t.party))}${d(L('Product'), esc(t.product))}${d(L('Driver'), esc(t.driver))}${d(L('Deduction'), t.cut && esc([`${kg(t.cut)} kg`, t.cut_why].filter(Boolean).join(', ')))}${d(L('DO number'), esc(t.do_no))}${d(L('Order'), esc(t.order_no))}${d(L('Weight on the DO (kg)'), t.do_weight && kg(t.do_weight))}${d(L('Notes'), esc(t.remarks))}${one(L('In'), t.in_weight, t.in_at, t.in_by, t.in_source, t.in_name)}${one(L('Out'), t.out_weight, t.out_at, t.out_by, t.out_source, t.out_name)}${d(L('Void reason'), esc(t.void_reason))}</dl>
    <p class="soft small">${L('To correct or void this ticket, use the DockNet at {0}.', esc(t.site))}</p>`);
}

// ---------- yard dan invois ----------
async function siteYard() {
  $('#pane').innerHTML = `<div class="fbar"><input type="search" id="syq" class="sq" placeholder="${L('Number, company, product')}" aria-label="${L('Search units')}" value="${esc(sboxq)}">${sitePick()}</div><p class="soft" id="ycount"></p><div class="boxes list"></div>`;
  let seq = 0, timer;
  const load = async () => {
    const my = ++seq, list = await api(`site-boxes?site=${ssite}&q=${encodeURIComponent(sboxq)}`); if (my !== seq || page !== 'sites' || stab !== 'yard') return;
    const full = list.filter((b) => b.state === 'full').length, w = (v) => kg(v) + ' kg'; $('#ycount').hidden = !list.length; $('#ycount').textContent = `${N(list.length, '1 unit', '{0} units')}: ${L('{0} loaded, {1} empty', full, list.length - full)}`;
    sync($('.boxes'), list, (b) => `${b.site_id}-${b.id}`, (b) => `<div class="boxc"><span class="art"><img src="${b.kind === 'trailer' ? 'trel' : b.size === '20 kaki' ? 'box2' : 'box1'}.webp" alt=""></span><span class="head" style="flex-wrap:nowrap"><b class="cut">${esc(b.number)}</b><span class="tag ${b.state === 'full' ? 'kont' : ''}">${STATE[b.state]}</span></span><span class="small soft cut">${esc([KIND[b.kind], SIZE(b.size), b.party, b.product].filter(Boolean).join(', '))}</span>
      <span class="w3">${[b.empty_w != null && [L('Empty'), w(b.empty_w)], b.full_w != null && [L('Loaded'), w(b.full_w)], b.net != null && [L('Goods'), `<b>${w(b.net)}</b>`], b.joint != null && [jointText(b), w(b.joint)]].filter(Boolean).map(([k, x]) => `<span><small>${k}</small>${x}</span>`).join('') || `<small>${L('No weight yet')}</small>`}</span><span class="small soft"><b>${esc(b.site)}</b>, ${L('Arrived {0} ago', ago(b.in_at)).toLowerCase()}</span></div>`, `<div class="empty full nil"><img src="box1.webp" alt=""><p>${L('Nothing in the yard at these sites.')}</p></div>`);
  };
  onSite(); $('#syq').oninput = (e) => { sboxq = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); }; await load();
}
async function siteInvoiceList() {
  $('#pane').innerHTML = `<div class="tiles t2x" id="sum2"></div><section class="card body"><div class="fbar"><input type="search" id="siq" class="sq" placeholder="${L('Invoice number or company')}" aria-label="${L('Search invoices')}" value="${esc(sinvq)}">${sitePick()}${pick('si', [['', L('All')], ['issued', L('Unpaid')], ['late', L('Overdue')], ['paid', L('Paid')], ['void', L('Voided')]], sinv, 'Status')}</div><div class="trucks list" id="srows"></div><div class="acts"><button class="btn" id="smore" hidden>${svg('plus')}${L('Show more')}</button></div></section>`;
  let offset = 0, shown = [], seq = 0, timer;
  const tile = (c, k, v) => `<div class="tile ${c}"><span>${k}</span><b class="num">${cash(v.n)}</b><span class="small ${v.late ? 'red' : 'soft'}">${v.late ? L('{0} overdue', cash(v.late)) : L('Nothing overdue')}</span></div>`;
  const load = async (more) => {
    const my = ++seq; if (!more) offset = 0;
    const r = await api(`site-invoices?site=${ssite}&status=${sinv}&q=${encodeURIComponent(sinvq)}&offset=${offset}`); if (my !== seq || page !== 'sites' || stab !== 'inv') return;
    $('#sum2').innerHTML = tile('t1', L('Customers owe you'), r.owed) + tile('t2', L('You owe suppliers'), r.owing);
    shown = more ? [...shown, ...r.rows] : r.rows;
    sync($('#srows'), shown, (v) => `${v.site_id}-${v.id}`, (v) => `<div class="row inv"><i class="dot ${v.type === 'dispatch' ? '' : 'g-fix'}">${svg(DOC[v.doc]?.[1] || 'invoices')}</i><span class="mid"><b class="cut">${esc(pname(v.party))}</b><small class="cut">${esc(v.site)}, ${esc(v.no)}, ${dm(v.at)}</small></span><span class="r"><b class="num">${minus(v)}${cash(v.status === 'issued' && !isDone(v) ? v.total - (v.credited || 0) - (v.paid || 0) : v.total)}</b>${itag(v)}</span></div>`, `<div class="empty full nil"><i class="dot">${svg('invoices')}</i><p>${L('No invoices from the sites yet.')}</p></div>`);
    offset += r.rows.length; $('#smore').hidden = offset >= r.total;
  };
  onSite(); onPick('si', (v) => { sinv = v; load().catch((e) => toast(e.message, true)); }); $('#smore').onclick = guard(() => load(true));
  $('#siq').oninput = (e) => { sinvq = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); }; await load();
}
