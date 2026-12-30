'use strict';
// Kiosk: pemandu menimbang sendiri. Setiap skrin satu soalan; apa-apa yang luar biasa diserahkan kepada operator.
const P = new URLSearchParams(location.search), { L, TR, lang } = makeLang(P.get('lang')), el = (id) => document.getElementById(id), key = location.hash.slice(1), $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
document.documentElement.lang = lang;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), kg = (n) => Number(n).toLocaleString('en-MY', { maximumFractionDigits: 1 });
const ICON = { ok: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', next: '<path d="M5 12h14M13 6l6 6-6 6"/>', back: '<path d="M19 12H5M11 6l-6 6 6 6"/>', weigh: '<path d="M4 20h16M6 20l1.500-10h9L18 20M12 10V6M8 6h8"/>', man: '<path d="M12 7v6M12 17h.01"/>' }, svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
const LOOK = { low: ['ok', L('Drive on slowly')], moving: ['wait', L('Stop and wait')], ready: ['wait', L('Ready to weigh')], locked: ['info', L('Recorded. Drive off slowly')], net: ['err', L('Wait for the operator')], overload: ['err', L('Wait for the operator')], offline: ['err', L('Wait for the operator')] };
let live = { status: 'offline', value: null }, last = 0, src, step = '', idle, shop = { products: [] }, busy = false, f = {};
async function api(path, body) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}).catch(() => { throw new Error(L('No connection. Please see the operator.')); }), d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(TR(d.message || d.error || L('Something went wrong. Please see the operator.'))); return d;
}
function show(name, html) { step = name; el('main').innerHTML = `<section class="st s-${name}">${html}</section>`; el('main').scrollTop = 0; keys(null); clearTimeout(idle); const wait = { plate: 0, done: 20, see: 20 }[name] ?? 90; if (wait) idle = setTimeout(home, wait * 1000); paint(); }
const fail = (e) => { let b = $('.err'); if (!b) { b = document.createElement('p'); b.className = 'err'; b.setAttribute('role', 'alert'); $('.st').append(b); } b.textContent = e.message; b.scrollIntoView({ block: 'nearest' }); };
const once = (fn) => async (e) => { e?.preventDefault?.(); if (busy) return; busy = true; $('.err')?.remove(); try { await fn(e); } catch (x) { fail(x); } finally { busy = false; paint(); } };
function home() {
  f = {}; show('plate', `<h1>${L('Type your plate number')}</h1><form><input class="plate" id="plate" maxlength="12" inputmode="none" autocomplete="off" autocapitalize="characters" aria-label="${L('Plate number')}" placeholder="ABC 1234"></form><div class="foot"><button class="btn pri" id="go">${L('Next')}${svg('next')}</button></div>`);
  $('form').onsubmit = $('#go').onclick = once(async () => { const v = $('#plate').value; if (v.replace(/[^a-z0-9]/gi, '').length < 2) return $('#plate').focus(); const r = await api('kiosk', { key, act: 'look', plate: v }); route(r, v); });
  $('#plate').focus();
}
const route = (r) => (r.see ? see(r.see) : r.mode === 'out' ? out(r) : into(r));
const time = (t) => new Date(t).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-MY', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const dl = (list) => `<dl>${list.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const feet = (label) => `<div class="foot"><button type="button" class="btn" id="bk">${svg('back')}${L('Back')}</button><button type="button" class="btn pri" id="wg" data-l="${label}">${svg('weigh')}<span></span></button></div>`;
function out(r) {
  show('out', `<h1>${L('Weigh out')}</h1><div class="sum"><span class="p">${esc(r.plate)}</span>${dl([[L('Company'), esc(r.party)], [L('Product'), esc(r.product)], [L('Weighed in'), `${kg(r.in_weight)} kg`], [L('Time'), time(r.in_at)]])}</div>${shop.outside ? `<p>${L('Make sure nobody is on the weighbridge.')}</p>` : ''}${feet(L('Weigh out now'))}`);
  $('#bk').onclick = home; $('#wg').onclick = once(() => weigh({ plate: r.plate, driver: r.driver }));
}
function into(r) {
  f = { type: r.type, product: r.product };
  const list = [...new Set([r.product, ...shop.products].filter(Boolean))];
  show('in', `<h1>${L('Weigh in')} ${esc(r.plate)}</h1><div class="g2">${[['receive', '↓', L('Delivery'), L('Arrives loaded')], ['dispatch', '↑', L('Collection'), L('Arrives empty')]].map(([k, i, t, s]) => `<button type="button" class="big" data-t="${k}"><i>${i}</i><span>${t}<small>${s}</small></span></button>`).join('')}</div>
    <div class="g2 inp"><label>${L('Company')}<input id="party" maxlength="80" inputmode="none" autocomplete="off" value="${esc(r.party)}"><span class="prods sug" hidden></span></label><label>${L('Driver name')}<input id="driver" maxlength="80" inputmode="none" autocomplete="off" value="${esc(r.driver)}"></label></div>
    <label>${L('Product')}${list.length ? `<span class="prods">${list.map((p) => `<button type="button" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</span>` : '<input id="product" maxlength="80" inputmode="none" autocomplete="off">'}</label>${feet(L('Weigh in now'))}`);
  const mark = () => { $$('[data-t]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === f.type)); $$('[data-p]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.p === f.product)); };
  mark(); $$('[data-t]').forEach((b) => { b.onclick = () => { f.type = b.dataset.t; mark(); }; }); $$('[data-p]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); f.product = b.dataset.p; mark(); }; });
  let t; $('#party').oninput = (e) => { clearTimeout(t); t = setTimeout(async () => { const q = e.target.value, box = $('.sug'), { names } = q.trim().length > 1 ? await api('kiosk', { key, act: 'party', q }).catch(() => ({ names: [] })) : { names: [] }; if (!box) return; box.hidden = !names.length; box.innerHTML = names.map((n) => `<button type="button">${esc(n)}</button>`).join(''); $$('button', box).forEach((b) => { b.onclick = (x) => { x.preventDefault(); $('#party').value = b.textContent; box.hidden = true; keys(null); }; }); }, 200); };
  $('#bk').onclick = home; $('#wg').onclick = once(() => weigh({ plate: r.plate, type: f.type, party: $('#party').value, driver: $('#driver').value, product: $('#product')?.value ?? f.product }));
}
async function weigh(x) {
  const r = await api('kiosk', { key, act: 'weigh', seen: live.value, ...x }); if (r.see) return see(r.see);
  const o = r.done === 'out';
  show('done', `<span class="ok">${svg('ok')}</span><h1>${o ? L('Done. Drive safely') : r.party && L('Weighed in. You can drive on')}</h1>${o && r.net != null ? `<p><small>${L('Net weight')}</small></p><p class="net num">${kg(r.net)}<small>kg</small></p>` : `<p class="net num">${kg(r.in_weight ?? r.gross)}<small>kg</small></p>`}${o && r.net != null ? `<p>${L('Gross')} ${kg(r.gross)}, ${L('Tare').toLowerCase()} ${kg(r.tare)}${r.cut ? `, ${L('Deduction').toLowerCase()} ${kg(r.cut)}` : ''} kg</p>` : ''}<p class="tk">${esc(r.plate)}, ${esc(r.ticket_no)}</p><div class="foot"><button type="button" class="btn" id="bk">${L('Finish')}</button></div>`);
  $('#bk').onclick = home;
}
function see(msg) { show('see', `<div class="st done"><span class="ok no">${svg('man')}</span><h1>${esc(TR(msg))}</h1><p>${L('Nothing was recorded yet.')}</p><div class="foot"><button type="button" class="btn" id="bk">${svg('back')}${L('Start again')}</button></div></div>`); $('#bk').onclick = home; }
function paint() {
  const [tone, say] = LOOK[live.status] || LOOK.offline, w = $('#wg'), ready = live.status === 'ready';
  document.body.dataset.s = tone; if (el('say').textContent !== say) el('say').textContent = say; el('weight').firstChild.textContent = live.value == null ? '– – –' : kg(live.value);
  if (w) { w.disabled = !ready || busy; $('span', w).textContent = ready ? w.dataset.l : live.status === 'low' ? L('Drive onto the weighbridge') : live.status === 'locked' ? L('Already weighed') : L('Wait, the weight is still moving'); }
  const g = $('#go'); if (g) g.disabled = busy;
  if (step === 'done' && live.status === 'low' && Date.now() - doneAt > 4000) home();
}
let doneAt = 0; new MutationObserver(() => { if (step === 'done') doneAt = Date.now(); }).observe(el('main'), { childList: true });
// ---------- papan kekunci di skrin ----------
const ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
let target = null;
function keys(input) {
  target = input; const k = el('keys'); if (!input) { k.hidden = true; return; }
  const plate = input.id === 'plate';
  if (k.hidden) { k.innerHTML = ROWS.map((r, i) => `<div>${[...r].map((c) => `<button type="button" data-k="${c}" tabindex="-1">${c}</button>`).join('')}${i === 3 ? `<button type="button" class="w" data-k="del" tabindex="-1" aria-label="${L('Delete')}">⌫</button>` : ''}</div>`).join('') + `<div class="x">${['.', '-', '&'].map((c) => `<button type="button" data-k="${c}" tabindex="-1">${c}</button>`).join('')}<button type="button" class="sp" data-k=" " tabindex="-1" aria-label="${L('Space')}"></button><button type="button" class="w go" data-k="ok" tabindex="-1">${L('Close')}</button></div>`; k.hidden = false; }
  $('.x', k).hidden = plate; if (!plate) input.scrollIntoView({ block: 'center' });
}
el('keys').onpointerdown = (e) => {
  const b = e.target.closest('[data-k]'); if (!b || !target) return; e.preventDefault(); const c = b.dataset.k, t = target;
  if (c === 'ok') { t.blur(); return keys(null); }
  const [a, z] = [t.selectionStart ?? t.value.length, t.selectionEnd ?? t.value.length], low = t.id === 'plate' || !a || t.value[a - 1] === ' ' ? c : c.toLowerCase();
  if (c === 'del') t.setRangeText('', a === z ? Math.max(0, a - 1) : a, z, 'end'); else if (t.value.length < t.maxLength || a !== z) t.setRangeText(low, a, z, 'end');
  t.dispatchEvent(new Event('input', { bubbles: true }));
};
document.addEventListener('focusin', (e) => { if (e.target.matches('input')) keys(e.target); });
document.addEventListener('pointerdown', (e) => { if (target && target.id !== 'plate' && !e.target.closest('#keys,input,#lang')) keys(null); else if (step === 'plate' && !e.target.closest('#keys,input,button')) setTimeout(() => $('#plate')?.focus()); if (step !== 'plate') { clearTimeout(idle); idle = setTimeout(home, step === 'done' || step === 'see' ? 20000 : 90000); } });
// ---------- sambungan ----------
function connect() { src?.close(); src = new EventSource('/api/display?key=' + encodeURIComponent(key)); last = Date.now(); src.onmessage = (e) => { last = Date.now(); live = JSON.parse(e.data); paint(); }; }
el('lang').textContent = lang === 'ms' ? 'English' : 'Melayu'; el('lang').onclick = () => { P.set('lang', lang === 'ms' ? 'en' : 'ms'); location.replace(`?${P}#${key}`); };
addEventListener('hashchange', () => location.reload());
setInterval(() => { if (Date.now() - last > 4000) { live = { status: 'offline', value: null }; paint(); } if (src?.readyState === 2) connect(); }, 5000);
api('kiosk?key=' + encodeURIComponent(key)).then((r) => { shop = r; home(); connect(); }).catch((e) => { show('see', `<div class="st done"><span class="ok no">${svg('man')}</span><h1>${esc(e.message)}</h1><p>${L('Open the kiosk link from Settings again.')}</p></div>`); clearTimeout(idle); });
navigator.wakeLock?.request('screen').catch(() => {});
