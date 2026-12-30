'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const kg = (n) => (n == null ? '–' : Number(n).toLocaleString('en-MY', { maximumFractionDigits: 3 }));
const when2 = (t) => when(t).split(', ').map((x) => `<span class="nw">${x}</span>`).join(' ');
const when = (t) => (t ? new Date(t).toLocaleString(LOC, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–');
const full = (t) => (t ? new Date(t).toLocaleString(LOC, { dateStyle: 'medium', timeStyle: 'short' }) : '–');
const today = () => new Date().toLocaleDateString('sv-SE');
const { L, N, TR, lang } = I18N;
document.documentElement.lang = lang;
const LOC = lang === 'ms' ? 'ms-MY' : 'en-MY';
const SIZE = (z) => ({ '20 kaki': L('20 ft'), '40 kaki': L('40 ft'), 'Tank ISO': L('ISO tank') }[z] || z);
const TYPE = { receive: L('Delivery'), dispatch: L('Collection') };
const VEHICLE = { lori: L('Lorry'), container: L('Trailer'), tank: L('Tanker') };
const KIND = { trailer: L('Chassis'), container: L('Container') };
const STATE = { empty: L('Empty'), full: L('Loaded') };
const STATUS = { open: [L('On site'), 'wait'], closed: [L('Completed'), 'ok'], void: [L('Voided'), ''] };
const SOURCE = { serial: 'Indicator', tcp: 'Indicator', sim: L('Simulated'), manual: 'Manual', tare: L('Recorded') };
const tag = (s) => `<span class="tag ${STATUS[s][1]}">${STATUS[s][0]}</span>`;

let me, can = {}, company, system, mods = {}, scales = [], scaleId = 1, at = '',  live = { status: 'offline' }, stream, page = 'weigh', busy = false;
let type = 'receive', vehicle = 'lori', units = [], picked = null, open = [], pageTimer;

async function api(path, body) {
  let r;
  try {
    r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch { throw new Error(L("Can't reach the server")); }
  const j = await r.json();
  if (!r.ok) {
    if (j.code === 'auth') start();
    throw Object.assign(new Error(TR(j.error)), { code: j.code });
  }
  return j;
}
let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 6000 : 3500);
}
const guard = (fn) => async (e) => {
  e?.preventDefault?.();
  if (busy) return;
  const b = e?.submitter || (e?.currentTarget?.tagName === 'BUTTON' ? e.currentTarget : null);
  busy = true; b?.classList.add('load');
  try { await fn(e); } catch (err) { toast(err.message, true); } finally { busy = false; b?.classList.remove('load'); paint(); }
};
const calm = matchMedia('(prefers-reduced-motion: reduce)'), wide = matchMedia('(min-width:1100px)');
const wait = (ms) => new Promise((ok) => setTimeout(ok, calm.matches ? 0 : ms));
const OUT = 'cubic-bezier(.22,1,.36,1)', IN = 'cubic-bezier(.5,0,.8,.3)';
const anim = (el, frames, duration, o) => el.animate(frames, { duration: calm.matches ? 1 : duration, easing: OUT, fill: 'backwards', ...o, ...(calm.matches ? { delay: 0 } : {}) });
async function ticked(b) { if (!b) return; b.classList.remove('load'); b.classList.add('done'); await wait(480); b.classList.remove('done'); }
// Senarai berkunci: item baharu masuk, item lama keluar, selebihnya bergerak ke tempat baharu.
function sync(box, items, key, html, none) {
  const kids = () => [...box.children].filter((x) => x.dataset.k && !x.dataset.out);
  const old = new Map(kids().map((x) => [x.dataset.k, x])), at = new Map([...old].map(([k, x]) => [k, x.getBoundingClientRect()]));
  const home = box.getBoundingClientRect(), first = !old.size, seen = new Set(), fresh = [];
  $$('.empty', box).forEach((x) => x.remove());
  items.forEach((it, i) => {
    const k = String(key(it)), h = html(it); seen.add(k);
    let x = old.get(k);
    if (!x || x.h !== h) {
      const t = document.createElement('template'); t.innerHTML = h.trim();
      const y = t.content.firstElementChild; y.dataset.k = k; y.h = h;
      if (x) x.replaceWith(y); else fresh.push(y);
      x = y;
    }
    const ref = kids()[i]; if (ref !== x) box.insertBefore(x, ref || null);
  });
  for (const [k, x] of old) {
    if (seen.has(k)) continue;
    const b = at.get(k); x.dataset.out = 1; x.inert = true;
    Object.assign(x.style, { position: 'absolute', margin: 0, left: b.left - home.left + 'px', top: b.top - home.top + 'px', width: b.width + 'px', height: b.height + 'px', pointerEvents: 'none' });
    box.append(x); anim(x, [{ opacity: 1 }, { opacity: 0, transform: 'translateX(40px) scale(.97)' }], 260, { easing: IN, fill: 'forwards' }).finished.then(() => x.remove(), () => x.remove());
  }
  if (!items.length) box.insertAdjacentHTML('beforeend', none);
  for (const x of kids()) { const a = at.get(x.dataset.k); if (!a) continue; const b = x.getBoundingClientRect(); if (a.left !== b.left || a.top !== b.top) anim(x, [{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], 400); }
  fresh.forEach((x, i) => anim(x, [{ opacity: 0, transform: `translateY(${first ? 16 : -12}px)` }, { opacity: 1, transform: 'none' }], 420, { delay: first ? 80 + Math.min(i, 9) * 45 : 120 }));
}
const values = (f) => Object.fromEntries(new FormData(f));

// Panel dari bawah pada telefon dan tablet: boleh ditarik ke bawah untuk tutup.
function draggable(el, close) {
  let y0 = null, y = 0, t0 = 0;
  el.addEventListener('pointerdown', (e) => { if (wide.matches || !e.target.closest('.grab') || e.target.closest('button')) return; y0 = e.clientY; y = 0; t0 = e.timeStamp; el.classList.add('drag'); el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (y0 == null) return; y = Math.max(-8, e.clientY - y0); el.style.translate = `0 ${y}px`; });
  const end = (e) => {
    if (y0 == null) return;
    const fast = y / Math.max(1, e.timeStamp - t0) > 0.6; y0 = null; el.classList.remove('drag');
    if (y > 110 || (fast && y > 30)) close(); else el.style.translate = '';
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
let returnFocus;
// Baris tindakan di kaki pop-up: butang utama di kanan, paling banyak dua lagi di sebelahnya, selebihnya dalam menu.
// Setiap item: [id, ikon, label, pilihan]. Pilihan: pri, show, red, href, form.
function acts(list) {
  list = list.filter(Boolean); const small = list.length < 4, inRow = list.filter(([, , , o = {}]) => o.pri || o.show || small), rest = list.filter((x) => !inRow.includes(x));
  const el = ([id, i, t, o = {}], menu) => { const cls = menu ? (o.red ? 'red' : '') : `btn ${o.pri ? 'pri' : ''} ${o.red ? 'red' : ''}`; return o.href ? `<a id="${id}" class="${cls}" href="${o.href}" ${o.dl ? 'download' : 'target="_blank" rel="noopener"'}>${svg(i)}<span>${t}</span></a>` : `<button type="${o.form ? 'submit' : 'button'}" id="${id}" class="${cls}" ${o.form ? `form="${o.form}"` : ''}>${svg(i)}<span>${t}</span></button>`; };
  return `<div class="acts foot2 n${inRow.length}">${rest.length ? `<span class="morebox"><button type="button" class="btn" data-more aria-expanded="false" aria-label="${L('More')}">${svg('dots')}</button><span class="pop" hidden>${rest.map((x) => el(x, true)).join('')}</span></span>` : ''}${inRow.map((x) => el(x)).join('')}</div>`;
}
const popShut = (keep) => $$('[data-more][aria-expanded=true]').forEach((b) => { if (b === keep) return; b.setAttribute('aria-expanded', 'false'); b.nextElementSibling.hidden = true; });
document.addEventListener('click', (e) => { const b = e.target.closest('[data-more]'); popShut(b); if (b) { const on = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', on); b.nextElementSibling.hidden = !on; if (on) $('button,a', b.nextElementSibling)?.focus({ preventScroll: true }); } });
// Butang simpan pada akhir isi dipindahkan ke kaki pop-up supaya sentiasa kelihatan.
let formNo = 0;
function footOf(m) {
  const body = $('.mbody', m), last = body.lastElementChild, f = last?.matches('form') ? last : null, row = f ? f.lastElementChild : last;
  if (!row?.matches('.acts, .save') || (f && $$('form', body).length > 1 && !row.matches('.save'))) return;
  if (f) { f.id ||= 'mf' + ++formNo; for (const b of row.matches('button') ? [row] : $$('button', row)) if (b.type !== 'button') b.setAttribute('form', f.id); }
  const foot = document.createElement('div'); foot.className = 'mfoot'; foot.append(row); m.append(foot);
  if (f && !f.childElementCount) f.hidden = true;
}
const factOf = (k, v, wideOne) => (v ? `<div class="${wideOne ? 'full' : ''}"><small>${k}</small><b>${v}</b></div>` : '');
function modal(title, html, head) {
  const old = $('.shade:not(.bye)');
  if (!old) returnFocus = document.activeElement;
  const d = document.createElement('div');
  d.className = 'shade' + (old ? ' swap' : '');
  d.innerHTML = `<section class="modal box" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="head grab">${head || `<h2>${esc(title)}</h2>`}<button class="x" aria-label="${L('Close')}">×</button></div><div class="mbody">${html}</div></section>`;
  old?.remove(); $('#layer').append(d); document.body.classList.add('lock');
  $('.x', d).onclick = closeModal;
  d.onmousedown = (e) => { if (e.target === d) closeModal(); };
  const m = $('.modal', d); footOf(m);
  draggable(m, closeModal);
  (wide.matches && $('input, textarea', m) || $('.x', d)).focus({ preventScroll: true });
  return m;
}
function closeModal() {
  const d = $('.shade:not(.bye)');
  if (!d) return;
  d.classList.add('bye'); d.inert = true; d.firstChild.classList.remove('modal'); // tidak lagi dikira sebagai modal terbuka
  setTimeout(() => d.remove(), calm.matches ? 0 : 280);
  if (!$('#app').classList.contains('open')) document.body.classList.remove('lock');
  returnFocus?.isConnected && returnFocus.focus({ preventScroll: true });
}
let panelFocus;
function openPanel() {
  if (wide.matches || !$('#work')) return;
  panelFocus = document.activeElement;
  $('#app').classList.add('open'); document.body.classList.add('lock');
  $('main').inert = true; $('.side').inert = true; $('#panel').inert = false;
  $('#closep').focus({ preventScroll: true });
}
function closePanel() {
  const a = $('#app'), was = a.classList.contains('open');
  a.classList.remove('open');
  if (!$('.modal')) document.body.classList.remove('lock');
  if (!$('#panel')) return;
  $('#panel').style.translate = ''; $('#panel').inert = !wide.matches; $('main').inert = false; $('.side').inert = false;
  if (was && panelFocus?.isConnected) panelFocus.focus({ preventScroll: true });
}
wide.addEventListener('change', () => { closePanel(); markNav(); });
addEventListener('keydown', (e) => {
  const m = $('.modal');
  if (!m) { if (e.key === 'Escape') closePanel(); return; }
  if (e.key === 'Escape') { if ($('[data-more][aria-expanded=true]', m)) return popShut(); return closeModal(); }
  if (e.key !== 'Tab') return;
  const f = $$('button,input,textarea,select,a', m).filter((x) => !x.disabled && x.offsetParent);
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
  else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
});

// ---------- ilustrasi ----------
const WIDE = { kontena: 1031, kepala: 511, badan: 1028, lori: 724, tank: 1020, dua: 1034 };
function rigName(v, list) {
  if (v !== 'container') return v;
  const n = list.filter((u) => u.kind === 'container').length, body = list.find((u) => u.kind === 'trailer');
  return n > 1 ? 'dua' : n || body?.state === 'full' ? 'kontena' : body ? 'badan' : 'kepala';
}
const SCENE = '<div class="scene" aria-hidden="true"><div class="photo"></div><img class="truck" src="lori.webp" alt="" style="--n:724"></div>';
const PIC = { lori: 'lori', container: 'kontena', tank: 'tank' };
const mini = (v) => `<span class="mini"><img src="${PIC[v]}.webp" alt=""></span>`;
const ICON = {
  dots: '<path d="M6 12h.01M12 12h.01M18 12h.01"/>', book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6"/>', sheet: '<path d="M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14"/>', shield: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"/>', tap: '<path d="M9 12V5.500a1.500 1.500 0 0 1 3 0V11l5 1.200a2 2 0 0 1 1.500 2.300L17.500 20H10l-4-5.500a1.500 1.500 0 0 1 2.300-1.900z"/>',
  warn: '<path d="M12 6v7M12 17.500v.5"/>', clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.500V12l3 2"/>', edit: '<path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3"/>', gauge: '<path d="M9 4h6M10 4v6l-5 8a1.500 1.500 0 0 0 1.300 2.200h11.400A1.500 1.500 0 0 0 19 18l-5-8V4M8 15h8"/>',
  sites: '<path d="M12 21s-6.500-5.600-6.500-10.500a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21z"/><circle cx="12" cy="10.500" r="2.300"/>', head: '<path d="M4 21V6l8-3v18M12 9h8v12M3 21h18M7 9h2M7 13h2M7 17h2M15.500 13h1.500M15.500 17h1.500"/>',
  left: '<path d="M14.500 6l-6 6 6 6"/>', right: '<path d="M9.500 6l6 6-6 6"/>',
  weigh: '<path d="M5 20h14L16.500 9h-9zM12 9V5m-3 0h6"/>', summary: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H2"/>',
  left2: '<path d="M12 4v11M7 10.500l5 5 5-5M5 20h14"/>', yard: '<path d="M3 7h18v10H3zM7.500 10.500v3M12 10.500v3M16.500 10.500v3"/>',
  drivers: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', more: '<path d="M5 7h14M5 12h14M5 17h14"/>', exit: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17.500" cy="18" r="2"/>', out: '<path d="M14 4H5v16h9M10 12h11M17 8l4 4-4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', cplus: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM12 7.500v6M9 10.500h6"/>', cminus: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 10.500h6"/>', refund: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM15 10.500H9.500M11.500 8L9 10.500l2.500 2.500"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', merge: '<path d="M6 4v4c0 4 6 4 6 8v4M18 4v4c0 4-6 4-6 8"/>', back: '<path d="M10 6l-6 6 6 6M4 12h16"/>', print: '<path d="M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z"/>', undo: '<path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3"/>',
  eye: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/>', off: '<path d="M4 4l16 16M9.5 6.4A9 9 0 0 1 12 6c5.5 0 9 6 9 6a16 16 0 0 1-2.5 3.1M6 8a15 15 0 0 0-3 4s3.5 6 9 6a9 9 0 0 0 3-.5"/>', trash: '<path d="M5 7h14M10 4h4M7 7l1 13h8l1-13"/>', ban: '<circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/>',
  queue: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>', orders: '<path d="M8 4h8v3H8zM8 5H5v16h14V5h-3M9 14l2 2 4-4"/>', invoices: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>', call: '<path d="M4 10v4h3l6 4V6L7 10zM17 9a4 4 0 0 1 0 6"/>', gate: '<path d="M5 21V9M3 21h5M5 10l16-5v3L5 13"/>', send: '<path d="M21 3L3 10l7 3 3 7zM10 13l5-5"/>', file: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 13h5M10 17h5"/>', download: '<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>', camera: '<path d="M4 8h4l1.500-3h5L16 8h4v11H4z"/><circle cx="12" cy="13" r="3.500"/>', screen: '<path d="M3 5h18v11H3zM9 20h6M12 16v4"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>', cloud: '<path d="M7 18a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1A3.500 3.500 0 0 1 17 18zM12 16v-5M10 13l2-2 2 2"/>', mail: '<path d="M3 6h18v12H3zM3 7l9 7 9-7"/>', link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>', copy: '<path d="M9 9h11v11H9zM5 15H4V4h11v1"/>', coin: '<circle cx="12" cy="12" r="8.500"/><path d="M14.500 9.500c-.5-1-1.300-1.500-2.500-1.500-1.500 0-2.500.8-2.500 2s1 1.700 2.500 2 2.500.9 2.500 2-1 2-2.500 2c-1.200 0-2-.5-2.500-1.500M12 6.500v11"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', refresh: '<path d="M20 5v5h-5M4 19v-5h5M19 10a8 8 0 0 0-14-3M5 14a8 8 0 0 0 14 3"/>', chat: '<path d="M4 20l1.300-4A8 8 0 1 1 8 18.700zM9 10c0 3 2 5 5 5"/>', find: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>',
  lists: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>', fix: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  records: '<path d="M6 3h9l4 4v14H6zM9 11h7M9 15h7"/>', settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};

// ---------- log masuk ----------
const LANGS = () => `<div class="seg lang" role="group" aria-label="Language / Bahasa">${[['en', 'English'], ['ms', 'Melayu']].map(([k, v]) => `<button type="button" data-lang="${k}" lang="${k}" aria-pressed="${k === lang}">${v}</button>`).join('')}</div>`;
document.addEventListener('click', (e) => { // tukar bahasa: muat semula dan kekal di halaman yang sama
  const k = e.target.closest('[data-lang]')?.dataset.lang; if (!k || k === lang) return;
  localStorage.setItem('lang', k); if (me) sessionStorage.setItem('page', page); keepForm(); location.reload();
});
function keepForm() { const f = $('#work'); if (f && (norm(f.plate.value) || f.party?.value)) sessionStorage.setItem('form', JSON.stringify({ v: values(f), type, vehicle, units: picked ? null : units })); }
function refill() {
  const k = JSON.parse(sessionStorage.getItem('form') || 'null'), f = $('#work'); sessionStorage.removeItem('form'); if (!k) return;
  f.plate.value = k.v.plate; match();
  if (!picked && k.units) { ({ type, vehicle, units } = k); rest(); }
  for (const n in k.v) if (f[n]) { if (n === 'driver_off' || n === 'once') f[n].checked = true; else f[n].value = k.v[n]; }
  cutMine = true; driverInfo(); paint();
}
async function start() {
  stream?.close(); stream = null; clearInterval(pageTimer); closeModal(); $('#app').classList.remove('open'); document.body.classList.remove('lock');
  const r = await api('me');
  me = r.user; can = r.can || {}; setUp(r); company = r.company; system = r.system; document.title = system;
  if (me) { shell(); connect(); const p = sessionStorage.getItem('page'); sessionStorage.removeItem('page'); return go(PAGES().some(([k]) => k === p) ? p : PAGES()[0][0]); }
  $('#app').className = '';
  $('#app').innerHTML = `<div class="login"><div class="stage" data-s="">${SCENE}<div class="read"><h1>${L('Weigh it right,')}<br>${L('record it instantly.')}</h1><p>${L('Weights go straight from the indicator to the ticket.')}</p></div></div><form>
    <div class="head"><img src="icon.svg" width="52" alt="">${LANGS()}</div><div><h1>${r.setup ? L('Create the admin account') : L('Log in to {0}', esc(system))}</h1>
    <p class="soft">${r.setup ? L('This first account manages settings and other users.') : company === 'Your Company' ? L('Weighbridge system') : esc(company)}</p></div>
    ${r.setup ? '<label>' + L('Name') + '<input name="name" required autocomplete="name"></label>' : ''}
    <label>Username<input name="username" required autocapitalize="none" autocomplete="username"></label>
    <label>Password<input name="password" type="password" required ${r.setup ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"'}>${r.setup ? '<small>' + L('At least 8 characters') + '</small>' : ''}</label>
    <button class="btn pri save">${r.setup ? L('Create account') : L('Log in')}</button></form></div>`;
  setTimeout(() => $('.login .truck')?.classList.add('on'), 60);
  $('form').onsubmit = guard(async (e) => { await api(r.setup ? 'setup' : 'login', values(e.target)); await start(); });
}
function setUp(r) {
  mods = { ...r.mods, mail: r.mail, wa: r.wa, url: r.public_url, cur: r.currency, doLimit: r.do_limit }; scales = r.scales || [];
  const old = scaleId; scaleId = (scales.find((s) => s.id === +(localStorage.getItem('scale') || 1)) || scales[0])?.id || 1;
  if (at && !scales.some((s) => at === String(s.id) || at === 'site:' + s.site)) at = '';
  return old !== scaleId;
}
const scaleNow = () => scales.find((s) => s.id === scaleId) || {};
const sites = () => [...new Set(scales.map((s) => s.site))];
// Pilihan weighbridge atau cawangan untuk Rekod, Ringkasan dan Yard. Kosong jika hanya satu weighbridge.
const atPick = () => (scales.length < 2 ? '' : `<select id="at" aria-label="${L('Weighbridge')}"><option value="">${L('All weighbridges')}</option>${sites().length > 1 ? sites().filter(Boolean).map((s) => `<option value="${esc('site:' + s)}" ${at === 'site:' + s ? 'selected' : ''}>${esc(s)}</option>`).join('') : ''}${scales.map((s) => `<option value="${s.id}" ${at === String(s.id) ? 'selected' : ''}>${esc([s.name, s.site].filter(Boolean).join(', '))}</option>`).join('')}</select>`);
// Bahagian halaman = tab bergaris; tapisan = satu senarai pilihan. Jangan guna butang bulat untuk kedua-duanya.
const tabs = (name, list, cur, cls = '') => `<div class="tabs ${cls}" role="group">${list.map(([k, v, n]) => `<button type="button" data-${name}="${k}" aria-pressed="${k === cur}">${v}${n == null ? '' : ` <span class="cnt num">${n}</span>`}</button>`).join('')}</div>`;
const pick = (name, list, cur, label, cls = '') => `<select class="pick ${cls}" data-pick="${name}" aria-label="${label}">${list.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const onPick = (name, fn) => { const s = $(`[data-pick=${name}]`); if (s) { s.oninput = (e) => e.stopPropagation(); s.onchange = () => fn(s.value); } };
const onAt = () => { if ($('#at')) $('#at').onchange = (e) => { at = e.target.value; go(page); }; };
const PAGES = () => [...(can.weigh ? [['weigh', L('Weigh')]] : []), ...(mods.queue && can.weigh ? [['queue', L('Queue')]] : []), ['yard', 'Yard'], ['records', L('Records')], ['drivers', L('Drivers')], ...(mods.orders ? [['orders', L('Orders')]] : []), ...(mods.invoices && can.money ? [['invoices', L('Invoices')]] : []), ['lists', L('Lists')], ['summary', L('Reports')], ...(mods.sites ? [['sites', L('Sites')]] : []), ...(can.system ? [['settings', L('Settings')]] : [])];
const brand = () => `<b>${esc(system)}</b>${company === 'Your Company' ? '' : `<small>${esc(company)}</small>`}`;
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
function shell() {
  const logout = guard(async () => { await api('logout', {}); await start(); });
  $('#app').className = 'in';
  $('#app').innerHTML = `<header class="side"><div class="brand"><img src="icon.svg" alt=""><span>${brand()}</span></div>
    <nav aria-label="${L('Main menu')}"><i class="ind"></i>${PAGES().map(([k, v], i) => `<button data-p="${k}" ${i > 3 ? 'class="dx"' : ''}>${svg(k)}<span>${v}</span></button>`).join('')}<button id="more-nav">${svg('more')}<span>${L('More')}</span></button></nav>
    <div class="low">${LANGS()}<div class="who"><span class="ava" aria-hidden="true">${esc(me.name[0].toUpperCase())}</span><div><b>${esc(me.name)}</b><button class="link small">${L('Log out')}</button></div></div></div></header><main></main><div id="pdim"></div><aside id="panel" class="box" aria-label="${L('Weighing form')}"></aside>`;
  $$('nav [data-p]').forEach((b) => { b.onclick = () => go(b.dataset.p); });
  $('.who button').onclick = logout;
  $('#more-nav').onclick = () => {
    const m = modal(me.name, `<div class="menu">${PAGES().slice(4).map(([k, v]) => `<button data-m="${k}">${svg(k)}<span>${v}</span>${$(`nav [data-p=${k}] em`)?.outerHTML || ''}</button>`).join('')}<button id="bye">${svg('out')}${L('Log out')}</button></div>${LANGS()}`);
    $$('[data-m]', m).forEach((b) => { b.onclick = () => { closeModal(); go(b.dataset.m); }; });
    $('#bye', m).onclick = logout;
  };
  $('#pdim').onclick = closePanel;
  draggable($('#panel'), closePanel);
  document.fonts?.ready.then(markNav);
  loadDrivers().catch(() => {}); queueBadge().catch(() => {}); loadLists(true).catch(() => {});
}
function markNav() {
  const nav = $('nav'); if (!nav) return;
  $$('[data-p]', nav).forEach((b) => (b.dataset.p === page ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const cur = $('[aria-current]', nav), a = cur?.offsetParent ? cur : $('#more-nav');
  $('#more-nav').toggleAttribute('data-on', a !== cur);
  Object.assign($('.ind', nav).style, { width: a.offsetWidth + 'px', height: a.offsetHeight + 'px', transform: `translate(${a.offsetLeft}px,${a.offsetTop}px)` });
  requestAnimationFrame(() => nav.classList.add('rdy'));
}
addEventListener('resize', markNav);
const SKEL = '<div class="sk a"></div><div class="sk b"></div><div class="sk c"></div>';
let turn = 0;
async function go(p) {
  const main = $('main'), same = p === page && main.childElementCount > 0, my = ++turn;
  page = p; clearInterval(pageTimer); $('#tip')?.remove();
  markNav(); if (!same) closePanel();
  if (!same) {
    if (main.childElementCount) { const a = anim(main, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)' }], 130, { easing: IN, fill: 'forwards' }); await a.finished.catch(() => {}); a.cancel(); if (my !== turn) return; }
    $('#app').classList.toggle('w', p === 'weigh');
    if (p !== 'weigh') $('#panel').innerHTML = '';
    main.onclick = null; main.innerHTML = SKEL; $('#tip')?.remove(); scrollTo(0, 0);
  }
  main.classList.toggle('enter', !same);
  try { await ({ weigh: weighPage, queue: queuePage, orders: ordersPage, invoices: invoicesPage, yard: yardPage, drivers: driversPage, summary: summaryPage, records: recordsPage, lists: listsPage, sites: sitesPage, settings: settingsPage })[p](); } catch (e) { toast(e.message, true); }
}
const mode = () => picked?.vehicle || vehicle;
const onBoard = () => units.filter((u) => !u.off);
function drawRig(box) {
  const n = rigName(mode(), onBoard()), t = $('.truck', box);
  if (box.dataset.rig === n) return;
  const first = !box.dataset.rig;
  box.dataset.rig = n; t.src = n + '.webp'; t.style.setProperty('--n', WIDE[n]);
  if (!first) anim(t, [{ opacity: 0 }, { opacity: 1 }], 350);
}
const press = (sel, on) => $$(sel).forEach((b) => b.setAttribute('aria-pressed', on(b)));

// ---------- berat langsung ----------
let lastMsg = 0;
function connect() {
  lastMsg = Date.now(); stream?.close(); live = { status: 'offline' };
  stream = new EventSource('/api/stream?scale=' + scaleId);
  stream.onmessage = (e) => { live = JSON.parse(e.data); lastMsg = Date.now(); paint(); };
}
setInterval(() => {
  if (!me || !stream) return;
  if (Date.now() - lastMsg > 2500 && live.status !== 'lost') { live = { status: 'lost', value: null, message: L('Lost connection to the server. Reconnecting…') }; paint(); }
  if (stream.readyState === 2) { stream.close(); start().catch(() => { stream = { readyState: 2, close() {} }; }); }
}, 2000);

const LOOK = { ready: [L('Stable'), 'ok'], locked: [L('Recorded'), 'info'], low: [L('Empty'), ''], moving: [L('Settling'), 'wait'], net: [L('NET mode'), 'err'], overload: [L('Over limit'), 'err'], offline: [L('No signal'), 'err'], lost: [L('Server offline'), 'err'] };
function paint() {
  const box = $('main .stage');
  if (!box) return;
  const [label, tone] = LOOK[live.status], v = live.value;
  const pill = $('.pill', box);
  if (pill.textContent !== label) { pill.textContent = label; pill.className = 'pill ' + tone; }
  $('.big', box).classList.toggle('dim', v == null);
  $('.big b', box).textContent = v == null ? '– – –' : kg(v);
  $('.msg', box).textContent = live.status === 'ready' ? L('Ready to save') : live.status === 'offline' && live.link?.error ? TR(live.link.error) : TR(live.message || '');
  if (box.dataset.s !== tone) box.dataset.s = tone;
  drawRig(box);
  const truck = $('.truck', box).classList;
  if (v > 300 && !truck.contains('on')) { truck.remove('gone'); void box.offsetWidth; truck.add('on'); } else if (v != null && v <= 300 && truck.contains('on')) truck.replace('on', 'gone');
  $('.prog i', box).style.transform = `scaleX(${live.status === 'low' || !v ? 0 : live.stable ? 1 : live.progress || 0})`;
  $('.simbar').hidden = live.source !== 'sim';

  const b = $('#save'), p = norm($('.platein').value);
  const [t1, t2] = p.length > 1 ? [p, picked ? `${$('#step').textContent}, ${picked.party || VEHICLE[picked.vehicle].toLowerCase()}` : $('#step').textContent] : v > 300 ? [L('Lorry on the weighbridge'), L('Enter a plate or pick a lorry on site')] : [L('Weighbridge is empty'), L('Waiting for the next lorry')];
  const sig = t1 + '|' + t2, who = $('.act .id');
  if (who.dataset.t !== sig) { who.dataset.t = sig; who.innerHTML = `<b>${esc(t1)}</b><small>${esc(t2)}</small>`; anim(who, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 300); }
  const ot = live.status === 'ready' && p.length > 1 ? L('Review and save') : L('Enter details'), ob = $('#openp'); if (ob.dataset.t !== ot) { ob.dataset.t = ot; ob.innerHTML = svg(live.status === 'ready' && p.length > 1 ? 'check' : 'fix') + ot; }
  if (b) {
    if (!b.classList.contains('done')) b.disabled = busy || live.status !== 'ready' || p.length < 2;
    const go = live.status === 'ready' && p.length > 1, bt = live.status !== 'ready' ? { moving: L('Waiting for a stable weight'), low: L('Waiting for a lorry'), locked: L('Waiting for the lorry to leave') }[live.status] || label
      : p.length < 2 ? L('Enter the plate number first') : `${mode() === 'container' ? L('Save weighing {0}', (picked?.weighings?.length || 0) + 1) : picked ? L('Save weigh out') : onceOn() ? L('Save and finish') : L('Save weigh in')}: ${kg(v)}\u00a0kg`;
    if (!b.classList.contains('done') && b.dataset.t !== bt) { b.dataset.t = bt; b.innerHTML = (go ? svg('check') : '') + `<span>${esc(bt)}</span>`; }
  }
  if (p !== barPlate) { barPlate = p; netNow = null; }
  schedulePreview();
  if ($('#calc') && picked) {
    const w = ['ready', 'moving'].includes(live.status) ? v : null;
    const f = $('#work'), c = lessDriver(picked, w, f.driver.value.trim(), f.driver_off.checked);
    const line = (k, x) => `<div><span>${k}</span><b class="num">${x}</b></div>`;
    cutFill(); const cut = cutOf(c.net, f), net = less(c.net, cut);
    const rows = line(L('Weight in'), kg(picked.in_weight) + ' kg') + line(L('Weight out'), w == null ? '–' : kg(w) + ' kg') + (c.shift ? line(L('Driver weight difference'), `${c.shift > 0 ? '+' : '-'}${kg(Math.abs(c.shift))} kg`) : '') + (c.gap ? '<p class="note wait">' + L("The driver is different from the weigh in, but their weight isn't recorded. Driver weight is not deducted.") + '</p>' : '') + cutLines(c.net, cut) + doLine(+f.do_weight?.value || null, c.net);
    if ($('#calc').dataset.h !== rows) { $('#calc').dataset.h = rows; $('#calc').innerHTML = rows; } // berat masuk 5 kali sesaat: lukis bila berubah sahaja
    showNet(net);
  }
  oncePaint(); facts(); plateInfo(); duePaint(); extras();
}

// Butiran ringkas di sebelah nombor plat, supaya kad sentiasa berguna.
let todayDone = null, netNow = null, barPlate = '';
function facts() {
  const box = $('.facts'), f = $('#work'); if (!box || !f?.driver) return;
  const p = norm(f.plate.value), v = (k) => f[k]?.value.trim();
  let r;
  if (p.length < 2) r = [[L('Lorries on site'), open.length], [L('Done today'), todayDone ? todayDone.count : '–'], [L('Goods today'), todayDone ? `${tan(todayDone.net)} t` : '–']];
  else if (picked) r = [[L('Weight in'), `${kg(picked.in_weight)} kg`], netNow != null ? [L('Net weight'), `${kg(netNow)} kg`, 1] : [L('In'), ago(picked.in_at)], [L('Driver'), v('driver') || L('Not set')]];
  else if (netNow != null && mode() !== 'container') r = [[L('Purpose'), TYPE[type]], [L('Net weight'), `${kg(netNow)} kg`, 1], [L('Driver'), v('driver') || L('Not set')]];
  else r = [[L('Vehicle'), { lori: L('Lorry'), container: L('Trailer'), tank: L('Tanker') }[vehicle]], v('product') ? [L('Product'), v('product')] : mode() === 'container' ? [L('Load'), N(onBoard().filter((u) => u.kind === 'container').length, '1 container', '{0} containers')] : [L('Purpose'), TYPE[type]], [L('Driver'), v('driver') || L('Not set')]];
  const h = r.map(([a, b, hot]) => `<div${hot ? ' class="hot"' : ''}><dt>${a}</dt><dd class="cut">${esc(String(b))}</dd></div>`).join('');
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
}

function showNet(n) { netNow = n; facts(); const x = $('#net'); if (!x) return; x.hidden = n == null; $('b', x).textContent = kg(n) + ' kg'; }
// Sama seperti kiraan di server: berat pemandu ditolak hanya jika diketahui bagi kedua-dua timbangan.
function lessDriver(t, w, name, off) {
  if (w == null) return { net: null };
  const same = !name || name.toLowerCase() === t.driver.toLowerCase(), aboard = t.in_dw !== 0;
  const d = off ? 0 : same && t.in_dw > 0 ? t.in_dw : findDriver(name || t.driver)?.weight ?? null;
  const raw = t.type === 'receive' ? t.in_weight - w : w - t.in_weight;
  const shift = t.in_dw == null || d == null ? 0 : (t.type === 'receive' ? d - t.in_dw : t.in_dw - d);
  return { net: Math.abs(Math.round((raw + shift) * 10) / 10), shift: Math.round(shift * 10) / 10, gap: (t.in_dw == null || d == null) && (off === aboard || (!same && !!t.driver && aboard)) };
}

// ---------- timbang: plat menentukan masuk atau keluar ----------
const norm = (s) => s.toUpperCase().replace(/\s+/g, '');
const ago = (t) => { const m = Math.max(0, Math.floor((Date.now() - t) / 60000)); return m < 1 ? L('just now') : m < 60 ? `${m} min` : m < 1440 ? L('{0} h {1} min', Math.floor(m / 60), m % 60) : N(Math.floor(m / 1440), '1 day', '{0} days'); };
async function weighPage() {
  picked = null; units = freshUnits();
  $('main').innerHTML = `${scales.length > 1 || scaleNow().barrier ? `<div class="head tools">${scales.length > 1 ? pick('scale', scales.map((s) => [s.id, s.name]), scaleId, L('Weighbridge')) : '<span></span>'}${scaleNow().barrier ? `<button type="button" class="btn" id="barrier">${svg('gate')}${L('Open barrier')}</button>` : ''}</div>` : ''}<section class="hero" aria-label="${L('Current weight')}"><div class="stage">${SCENE}<div class="read"><span class="pill"></span><div class="big num"><b></b><small>kg</small></div><p class="msg"></p><div class="prog" aria-hidden="true"><i></i></div></div></div><div class="act"><div class="id"></div><dl class="facts"></dl><button class="btn pri" id="openp" type="button">${svg('fix')}${L('Enter details')}</button></div></section><p class="note wait" id="trouble" hidden></p>
    <div class="simbar" hidden><span><b class="tag wait">Simulator</b> ${can.system ? '<button class="link" id="tosetup">' + L('Connect indicator') + '</button>' : ''}</span><input type="number" id="simw" value="32450" min="0" step="10" aria-label="${L('Simulated weight (kg)')}"><button class="btn" id="on">${svg('weigh')}${L('Lorry on')}</button><button class="btn" id="off">${svg('exit')}${L('Lorry off')}</button></div>
    ${mods.queue ? `<section class="card body" id="qstrip" hidden><div class="head"><h2>${L('Next in the queue')}</h2><span class="n" id="qn"></span><button class="link" id="allq">${L('Open queue')}</button></div><div class="trucks qrows list" id="qrows"></div></section>` : ''}<div class="two"><section class="card body"><div class="head"><h2>${L('Lorries on site')}</h2><span class="n" id="count"></span></div><div class="trucks list" id="inside"></div></section>
    <section class="card body"><div class="head"><h2>${L("Today's tickets")}</h2><button class="link" id="allrec">${L('View all')}</button></div><div class="tks list"></div></section></div><div id="lists"></div>`;
  $('#panel').innerHTML = `<form id="work" autocomplete="off"><div class="head grab"><div><h2 id="step"></h2><span id="no"></span></div><button type="button" class="x" id="closep" aria-label="${L('Close')}">×</button></div>
    <div class="scroll"><input class="platein" name="plate" list="l-plate" maxlength="20" required placeholder="${L('PLATE NUMBER')}" aria-label="${L('Plate number')}"><div id="plseen" aria-live="polite"></div><div id="plinfo" aria-live="polite"></div><div id="duenote" aria-live="polite"></div><p id="over" class="note err" hidden></p><div class="body" id="rest"></div></div>
    <div class="foot"><div class="net" id="net" hidden><span>${L('Net goods weight')}</span><b class="num"></b></div><div id="foot"></div></div></form>`;
  $('#panel').inert = !wide.matches;
  $('#closep').onclick = closePanel; $('#openp').onclick = openPanel;
  $('#allrec').onclick = () => { range = 0; go('records'); };
  $('#inside').onclick = (e) => {
    const b = e.target.closest('.row'); if (!b) return;
    $('#work').plate.value = open.find((t) => t.id === +b.dataset.id).plate;
    match(); paint(); openPanel();
  };
  $('.tks').onclick = (e) => { const b = e.target.closest('.row'); if (b) showTicket(+b.dataset.tk).catch((x) => toast(x.message, true)); };
  $('#on').onclick = guard(() => api('simulate', { scale: scaleId, weight: $('#simw').value }));
  $('#off').onclick = guard(() => api('simulate', { scale: scaleId, weight: 0 }));
  if ($('#tosetup')) $('#tosetup').onclick = () => go('settings');
  weighTools();
  const f = $('#work');
  f.onsubmit = guard(() => submit(f));
  f.addEventListener('focusout', () => setTimeout(nameHints)); f.addEventListener('change', () => setTimeout(nameHints));
  f.plate.oninput = () => { if (f.once) f.once.checked = false; cutMine = false; cutKey = ''; match(); paint(); };
  f.plate.onchange = async () => { // isi butiran daripada lawatan terakhir
    if (picked || norm(f.plate.value).length < 2) return;
    const p = await api('plate?plate=' + encodeURIComponent(f.plate.value)).catch(() => null);
    if (p && !chose && !picked && p.vehicle !== vehicle && !f.party?.value) { vehicle = p.vehicle; units = freshUnits(); rest(); }
    if (!p || picked || !f.party || f.party.value || f.product?.value || [f.party, f.product].includes(document.activeElement)) return;
    if (!chose) setType(p.type);
    if (p.order_id && f.order_id && [...f.order_id.options].some((o) => +o.value === p.order_id)) f.order_id.value = p.order_id;
    for (const k of ['party', 'product', 'driver']) if (f[k]) f[k].value = p[k];
    driverInfo(); nameHints();
  };
  rest();
  await Promise.all([loadOpen(), loadDrivers().then(driverInfo), loadOrders()]);
  refill();
  loadLists(true).then(() => { plateInfo(); nameHints(); }).catch(() => {});
  pageTimer = setInterval(() => loadOpen().catch(() => {}), 30000);
}
async function loadOpen() {
  const day = today(), [o, done] = await Promise.all([api('open'), api(`tickets?from=${day}&to=${day}&status=closed`)]);
  open = o; todayDone = { count: done.total, net: done.received + done.dispatched };
  if (page !== 'weigh' || !$('#inside')) return;
  $('#count').textContent = open.length;
  loadQueue().catch(() => {});
  sync($('#inside'), open, (t) => t.id, (t) => `<button type="button" class="row" data-id="${t.id}">${mini(t.vehicle)}<span class="mid"><b class="cut">${esc(t.plate)}</b><small class="cut">${esc(t.vehicle === 'container' ? [t.party, N(t.times, '1 weighing', '{0} weighings')].filter(Boolean).join(', ') : [t.party || TYPE[t.type]].join(', '))}</small></span><span class="r"><b class="num">${kg(t.in_weight)}<i>kg</i></b><small class="${Date.now() - t.in_at > 432e5 ? 'amber' : ''}">${ago(t.in_at)}</small></span></button>`, '<p class="empty">' + L('No lorries on site.') + '</p>');
  sync($('.tks'), done.rows.slice(0, 5), (t) => t.id, (t) => `<button type="button" class="row" data-tk="${t.id}">${mini(t.vehicle)}<span class="mid"><b class="cut">${esc(t.plate)}</b><small class="cut">${esc(t.product || t.party || VEHICLE[t.vehicle])}</small></span><span class="r"><b class="num">${t.net == null ? L('Completed') : kg(t.net) + '<i>kg</i>'}</b><small>${new Date(t.out_at).toLocaleTimeString(LOC, { hour: 'numeric', minute: '2-digit' })}</small></span></button>`, '<p class="empty">' + L('No tickets completed today.') + '</p>');
  match();
}
function match() {
  const p = norm($('#work').plate.value), t = open.find((x) => x.plate === p) || null;
  $$('#inside .row').forEach((x) => x.classList.toggle('sel', +x.dataset.id === t?.id));
  if (t?.id === picked?.id) return;
  picked = t;
  if (t?.vehicle !== 'container') { if (!t && vehicle === 'container') units = freshUnits(); return rest(); }
  units = []; rest();
  api('ticket?id=' + t.id).then((v) => { if (picked?.id === t.id) { picked = v; units = unitsOf(v); rest(); } }).catch((e) => toast(e.message, true));
}
let chose = false; // operator sudah memilih sendiri: carian plat tidak boleh menukarnya
function setType(t) {
  type = t; press('#rest [data-t]', (b) => b.dataset.t === t);
  if ($('#pl')) $('#pl').textContent = t === 'receive' ? L('Supplier') : L('Customer');
  orderPick();
}
const seg = (name, opts, cur) => `<div class="seg">${opts.map(([k, v]) => `<button type="button" data-${name}="${k}" aria-pressed="${k === cur}">${v}</button>`).join('')}</div>`;
const freshUnits = () => [{ kind: 'trailer', number: '', state: 'empty' }, { kind: 'container', number: '', state: 'empty' }];
const unitsOf = (v) => { // muatan pada timbangan terakhir ialah titik mula timbangan seterusnya
  const last = v.weighings.at(-1).units;
  return v.boxes.filter((b) => last.some((u) => u.box === b.id)).map((b) => ({ kind: b.kind, number: b.number, size: b.size, product: b.product, state: b.state, known: true }));
};
function rest() {
  const c = mode() === 'container', n = picked?.weighings?.length;
  $('#step').textContent = c ? (picked ? L('Weighing {0}', n ? n + 1 : '') : L('Weighing {0}', 1)) : picked ? 'Weigh out' : 'Weigh in';
  $('#no').innerHTML = picked ? `<span class="soft small">${esc(picked.ticket_no)}</span>` : '';
  const drv = `<div id="nhint" aria-live="polite"></div><div class="drv"><label>${L('Driver')}<input name="driver" list="l-driver" maxlength="80" value="${esc(picked?.driver || '')}" placeholder="${L('Driver name')}"></label><div id="drvinfo" aria-live="polite"></div><label class="check"><span>${L('Driver got out for this weighing')}</span><input type="checkbox" role="switch" name="driver_off"></label></div>`;
  const more = `<details><summary>${L('DO number and notes')}</summary><div class="grid tight"><label>${L('DO number')}<input name="do_no" maxlength="80"></label>${c ? '' : doIn('')}<label class="full">${L('Notes')}<input name="remarks" maxlength="240"></label></div></details>`;
  const orderBox = mods.orders && orders.length ? `<label id="obox">${L('Order')}<select name="order_id"></select></label>` : '';
  const pickv = `<div class="pickv">${Object.entries({ lori: L('Lorry'), container: L('Trailer'), tank: L('Tanker') }).map(([k, v]) => `<button type="button" data-v="${k}" aria-pressed="${k === vehicle}">${mini(k)}<span>${v}</span></button>`).join('')}</div>`;
  $('#rest').innerHTML = (c ? `${picked ? (n ? `<ol class="steps">${picked.weighings.map((w) => `<li><b class="num">${kg(w.weight)} kg</b><span class="soft small">${esc(loadText(picked, w))}</span></li>`).join('')}</ol>` : '') : pickv + '<label>' + L('Company') + '<input name="party" list="l-party" maxlength="80"></label>' + orderBox}
      <div class="body"><h3>${L('What is on the lorry now?')}</h3><div class="units"></div></div>${drv}<div id="preview" aria-live="polite"></div>${picked ? '' : more}`
    : picked ? `<p>${esc([picked.vehicle === 'tank' && L('Tanker'), TYPE[picked.type], picked.party, picked.product].filter(Boolean).join(', '))}</p>${drv}<div class="lines" id="calc"></div>${cutBox()}${orderBox}
      <div class="grid tight"><label>${L('DO number')}<input name="do_no" maxlength="80" value="${esc(picked.do_no)}"></label>${doIn(picked.do_weight ?? '')}<label class="full">${L('Notes')}<input name="remarks" maxlength="240" value="${esc(picked.remarks)}"></label></div>`
    : `${pickv}<div class="pickt"><button type="button" data-t="receive"><i aria-hidden="true">↓</i><span>${L('Delivery')}<small>${L('Arrives loaded')}</small></span></button><button type="button" data-t="dispatch"><i aria-hidden="true">↑</i><span>${L('Collection')}<small>${L('Arrives empty')}</small></span></button></div>${onceBox()}${orderBox}
      <div class="grid tight"><label><span id="pl"></span><input name="party" list="l-party" maxlength="80"></label><label>${L('Product')}<input name="product" list="l-product" maxlength="80"></label></div>${drv}<div id="onceon" class="body" hidden><div class="lines" id="ocalc"></div>${cutBox()}</div>${more}`)
    + `${c && n ? '<button type="button" class="btn" id="finish">' + svg('exit') + L('Lorry leaves without weighing again') + '</button>' : ''}${can.fix ? '<button type="button" class="link" id="manual" style="justify-self:center">' + svg('fix') + L('Enter weight manually') + '</button>' : ''}`;
  $('#foot').innerHTML = '<button class="btn pri save" id="save"></button>'; showNet(null);
  cutWire(); if ($('#once')) { $('#work').once.onchange = paint; $('#work').product.oninput = paint; }
  const df = $('#work'); df.driver.oninput = () => { driverInfo(); paint(); }; df.driver_off.onchange = () => { driverInfo(); paint(); };
  $$('#rest [data-t]').forEach((b) => { b.onclick = () => { chose = true; setType(b.dataset.t); }; });
  $$('#rest [data-v]').forEach((b) => { b.onclick = () => { chose = true; if (vehicle === b.dataset.v) return; const keep = values($('#work')); vehicle = b.dataset.v; units = freshUnits(); rest(); for (const k in keep) if ($('#work')[k]) { if (k === 'once') continue; if (k === 'driver_off') $('#work')[k].checked = true; else $('#work')[k].value = keep[k]; } driverInfo(); }; });
  if (!picked) setType(type); else orderPick();
  if (df.do_weight) df.do_weight.oninput = paint;
  if (c) renderUnits();
  if ($('#finish')) $('#finish').onclick = guard(() => finish(picked.id));
  if ($('#manual')) $('#manual').onclick = () => { if ($('#work').reportValidity()) manualModal($('#work')); };
  driverInfo(); previewKey = ''; paint();
}
const loadText = (v, w) => (w.units.length ? w.units.map((u) => { const b = v.boxes.find((x) => x.id === u.box); return `${b.number} ${STATE[u.state].toLowerCase()}`; }).join(' + ') : L('prime mover only'));
const defaultBody = () => `${norm($('.platein').value) || 'PLATE'}-CHASSIS`;
function renderUnits() {
  const box = $('.units'); if (!box) return;
  const on = onBoard(), has = (k) => units.some((u) => u.kind === k && !u.off);
  box.innerHTML = units.map((u, i) => (u.off ? `<div class="unit off"><b>${esc(u.number)}</b><span class="soft small">${L('Left in the yard')}</span><button type="button" class="link" data-on="${i}">${L('Put back')}</button></div>`
    : `<div class="unit"><div class="uh"><span class="tag ${u.kind === 'trailer' ? '' : 'kont'}">${KIND[u.kind]}</span>${u.known ? `<b>${esc(u.number)}</b>` : `<input data-num="${i}" value="${esc(u.number)}" maxlength="20" aria-label="${L('{0} number', KIND[u.kind])}" placeholder="${u.kind === 'trailer' ? L('Chassis number (if any)') : L('Example: CSQU3054383')}" ${u.kind === 'trailer' ? '' : 'required'}>`}
        ${u.known ? `<button type="button" class="btn sm" data-off="${i}">${svg('yard')}${L('Leave here')}</button>` : `<button type="button" class="x" data-del="${i}" aria-label="${L('Remove {0}', KIND[u.kind].toLowerCase())}">×</button>`}</div><small class="amber" data-warn="${i}"></small>
      <div class="ub">${seg('st' + i, Object.entries(STATE), u.state)}${u.kind === 'container' ? `<select data-size="${i}" aria-label="${L('Container size')}">${['', '20 kaki', '40 kaki', 'Tank ISO'].map((z) => `<option ${z === (u.size || '') ? 'selected' : ''} value="${z}">${SIZE(z) || L('Size')}</option>`).join('')}</select>` : ''}</div>
      ${u.state === 'full' ? `<input data-prod="${i}" list="l-product" value="${esc(u.product || '')}" maxlength="80" placeholder="${L('Product inside')}" aria-label="${L('Product inside')}">` : ''}</div>`)).join('')
    + (on.length ? '' : '<p class="note">' + L('Prime mover only, no chassis or container.') + '</p>')
    + `<div class="adds">${picked ? '<button type="button" class="btn sm" id="fromyard">' + svg('yard') + L('From yard') + '</button>' : ''}<button type="button" class="btn sm" id="addc">${svg('plus')}${L('Container')}</button>${has('trailer') ? '' : '<button type="button" class="btn sm" id="addb">' + svg('plus') + L('Chassis') + '</button>'}${on.length ? '<button type="button" class="btn sm" id="bare">' + svg('exit') + L('Prime mover only') + '</button>' : ''}</div>`;
  const again = () => { renderUnits(); previewKey = ''; paint(); };
  const add = (kind) => { units.push({ kind, number: '', state: 'empty' }); again(); };
  $('#addc').onclick = () => add('container');
  if ($('#addb')) $('#addb').onclick = () => add('trailer');
  if ($('#bare')) $('#bare').onclick = () => { units = units.filter((u) => u.known).map((u) => ({ ...u, off: true })); again(); };
  if ($('#fromyard')) $('#fromyard').onclick = guard(async () => yardPicker(await api('boxes?view=yard'), (b) => {
    const old = units.find((u) => u.number === b.number);
    if (old) Object.assign(old, { off: false, state: b.state }); else units.push({ kind: b.kind, number: b.number, size: b.size, product: b.product, state: b.state, known: true });
    again();
  }));
  const each = (attr, fn) => $$(`[data-${attr}]`, box).forEach((el) => fn(el, units[+el.dataset[attr]], +el.dataset[attr]));
  each('off', (el, u) => { el.onclick = () => { u.off = true; again(); }; });
  each('on', (el, u) => { el.onclick = () => { delete u.off; again(); }; });
  each('del', (el, u, i) => { el.onclick = () => { units.splice(i, 1); again(); }; });
  each('size', (el, u) => { el.onchange = () => { u.size = el.value; }; });
  each('prod', (el, u) => { el.oninput = () => { u.product = el.value; }; });
  units.forEach((u, i) => $$(`[data-st${i}]`, box).forEach((b) => { b.onclick = () => { u.state = b.getAttribute(`data-st${i}`); again(); }; }));
  each('num', (el, u, i) => { const warn = () => { $(`[data-warn="${i}"]`).textContent = u.kind === 'container' && /^[A-Z]{4}\d{7}$/.test(u.number) && !isoOk(u.number) ? L("The last digit doesn't match this container number. Please check it.") : ''; }; warn(); el.oninput = () => { u.number = el.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''); warn(); paint(); }; });
}
function yardPicker(list, done) {
  const free = list.filter((b) => !onBoard().some((u) => u.number === b.number));
  const m = modal(L('Pick from yard'), `<div class="trucks">${free.map((b) => `<button class="row" data-b="${b.id}"><span><b>${esc(b.number)}</b> <span class="tag ${b.state === 'full' ? 'ok' : ''}">${STATE[b.state]}</span></span><span class="r small soft">${KIND[b.kind]}</span><span class="cut small soft">${esc([b.party, b.product].filter(Boolean).join(', ') || '–')}</span><span class="r small soft">${ago(b.in_at)}</span></button>`).join('') || '<p class="empty">' + L("Nothing in the yard. Use + Container or + Chassis for a unit that isn't recorded yet.") + '</p>'}</div>`);
  $$('[data-b]', m).forEach((b) => { b.onclick = () => { closeModal(); done(free.find((x) => x.id === +b.dataset.b)); }; });
}
const sendUnits = () => onBoard().map((u) => ({ kind: u.kind, number: u.number || (u.kind === 'trailer' ? defaultBody() : ''), size: u.size, state: u.state, product: u.state === 'full' ? u.product : '' }));

// Pratonton: server mengira dengan berat semasa tanpa menyimpan.
let previewKey = '', previewTimer;
function schedulePreview() {
  const f = $('#work');
  if (mode() !== 'container' || !$('#preview')) return;
  const ok = ['ready', 'locked'].includes(live.status) && norm($('.platein').value).length > 1 && (!picked || picked.weighings) && onBoard().every((u) => u.number || u.kind === 'trailer');
  const key = ok && live.status === 'ready' ? JSON.stringify([live.value, norm($('.platein').value), sendUnits(), f.driver.value, f.driver_off.checked]) : '-';
  if (key === previewKey) return;
  previewKey = key; clearTimeout(previewTimer);
  if (key === '-') { $('#preview').innerHTML = ''; showNet(null); return; }
  previewTimer = setTimeout(async () => {
    const r = await api('preview', { id: picked?.id, plate: $('.platein').value, scale: scaleId, weight: live.value, units: sendUnits(), driver: f.driver.value, driver_off: f.driver_off.checked }).catch(() => null);
    if (!r || previewKey !== key || !$('#preview')) return;
    $('#preview').innerHTML = r.problem ? `<p class="note wait">${esc(TR(r.problem))}</p>` : `<div class="note"><p class="soft small" style="margin-bottom:6px">${L('Result if saved now')}</p>${resultRows(r)}</div>${r.driver_gap ? GAP : ''}`;
    const on = (r.weighings?.at(-1).units || []).map((u) => r.boxes.find((b) => b.id === u.box)).filter((b) => b.state === 'full' && b.net != null);
    showNet(on.length ? on.reduce((a, b) => a + b.net, 0) : null);
  }, 250);
}
const GAP = '<p class="note wait">' + L("The driver changed between weighings, but their weight isn't recorded. Driver weight is not deducted.") + '</p>';
function resultRows(v) {
  const none = '<span class="soft">' + L('not known yet') + '</span>';
  const rows = [v.truck != null || v.rig == null ? [L('Empty prime mover'), v.truck != null ? kg(v.truck) + ' kg' : none] : [L('Prime mover + chassis'), kg(v.rig) + ' kg']];
  const pair = v.boxes.filter((b) => b.joint != null);
  if (pair.length === 2) rows.push([`${L('Chassis')} + ${esc(pair.find((b) => b.kind === 'container')?.number)} <span class="tag ${pair.some((b) => b.joint_state === 'full') ? 'ok' : ''}">${STATE[pair.some((b) => b.joint_state === 'full') ? 'full' : 'empty']}</span>`, kg(pair[0].joint) + ' kg']);
  for (const b of v.boxes) {
    const w = b.state === 'full' ? b.full_w : b.empty_w;
    if (b.kind === 'trailer' && w == null && v.rig != null && v.truck == null) continue; // sudah dikira bersama kepala
    if (b.joint == null || w != null) rows.push([`${esc(b.number)} <span class="tag ${b.state === 'full' ? 'ok' : ''}">${STATE[b.state]}</span>`, w != null ? kg(w) + ' kg' : none]);
    if (b.net != null && b.cut) rows.push([L('Before deduction'), kg(rawOf(b)) + ' kg'], [`${L('Deduction')} <small>${esc(cutText(b))}</small>`, `-${kg(b.cut)} kg`]);
    if (b.net != null) rows.push([`<b>${L('Goods in {0}', esc(b.number))}</b>`, `<b>${kg(b.net)} kg</b>`]);
  }
  return `<dl class="res num">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;
}
const CONFIRM = { direction: L('Check the weight out'), check: L("Weights don't agree"), incomplete: L('Weighing is incomplete'), tare: L('Check the empty weight'), merge: L('Merge names'), jump: L("Check the driver's weight"), heavy: L('Over the load limit'), order: L('Check the order'), full: L('This slot is full'), mi_late: L('Too late to cancel') };
function askAgain(e, text, yes, no = closeModal) {
  const m = modal(CONFIRM[e.code], `<p class="note wait">${esc(e.message)}</p><p>${text}</p><div class="acts"><button class="btn" id="no2">${svg('back')}${L('Go back')}</button><button class="btn pri" id="yes">${svg('check')}${L('Continue')}</button></div>`);
  $('#no2', m).onclick = no;
  $('#yes', m).onclick = guard(yes);
}
async function finish(id, confirm) {
  let t;
  try { t = await api('finish', { id, confirm }); } catch (e) {
    if (e.code !== 'incomplete') throw e;
    return askAgain(e, L('To get each weight, drop off or pick up one unit, weigh, then do the next. An admin can also enter an empty weight in Yard. Let the lorry leave anyway?'), () => finish(id, true));
  }
  closeModal(); clearForm(); closePanel();
  await loadOpen();
  await showTicket(t.id);
}
function clearForm() {
  chose = false; $('#work').plate.value = ''; picked = null; units = freshUnits(); rest(); }
async function submit(f, extra = {}) {
  const once = onceOn(), out = !!picked || once, c = mode() === 'container';
  const body = { ...values(f), vehicle, type, id: picked?.id, scale: scaleId, seen: live.value, once, ...(once || picked ? {} : { cut_pct: undefined, cut_kg: undefined, cut_why: undefined }), ...(c ? { units: sendUnits() } : {}), ...extra };
  let t;
  try { t = await api(c ? 'weigh-container' : picked ? 'weigh-out' : 'weigh-in', body); } catch (e) {
    if (e.code === 'already_in') await loadOpen(); // direkod di PC lain: terus tukar kepada weigh out
    if (!CONFIRM[e.code]) throw e;
    return askAgain(e, e.code === 'heavy' ? L('The ticket will show how much it is over. Save anyway?') : e.code === 'order' ? L('Make sure the right order is chosen. Save anyway?') : e.code === 'tare' ? L('Make sure the plate number is right and the lorry is really empty. Save anyway?') : c ? L('Make sure the right chassis and container are selected. Save anyway?') : L('Make sure the plate number is right. Save anyway?'), () => submit(f, { ...extra, seen: body.seen, confirm: true }));
  }
  if (!$('.modal')) await ticked($('#save'));
  closeModal(); closePanel(); clearForm();
  if (c) {
    const m = modal(L('{0}: weighing {1} recorded', t.plate, t.weighings.length), `<p class="num" style="font-size:2rem;font-weight:750;line-height:1.1">${kg(t.weighings.at(-1).weight)} kg</p>${resultRows(t)}<p class="soft">${L('If the lorry will drop off or pick up a container, weigh it again afterwards.')}</p><div class="acts"><button class="btn" id="again">${svg('weigh')}${L('Will weigh again')}</button><button class="btn pri" id="out">${svg('exit')}${L('Lorry leaves')}</button></div>`);
    $('#again', m).onclick = closeModal;
    $('#out', m).onclick = guard(() => finish(t.id));
  } else if (out) showTicket(t.id).catch((e) => toast(L('{0} is saved.', t.plate) + ' ' + e.message, true));
  else toast(L('{0} in, {1} kg', t.plate, kg(t.in_weight)));
  await loadOpen(); loadLists(true).catch(() => {}); if (out) loadOrders().catch(() => {});
}
function manualModal(f) {
  const m = modal(L('Manual weight'), '<p class="note wait">' + L('The ticket will be marked "Manual" and the reason recorded.') + '</p><form><label>' + L('Weight (kg)') + '<input name="weight" type="number" step="any" required></label><label>' + L('Reason') + '<input name="reason" minlength="5" maxlength="200" required placeholder="' + L('Example: read from the display') + '"></label><button class="btn pri save">' + L('Save manual weight') + '</button></form>');
  $('form', m).onsubmit = guard((e) => submit(f, { manual: values(e.target) }));
}

// ---------- yard ----------
const jointText = (b) => L(b.joint_state === 'full' ? 'Chassis + container, loaded' : 'Chassis + container, empty');
let view = 'yard', yardQ = '';
async function yardPage() {
  $('main').innerHTML = `<div class="head"><h1>Yard</h1>${dlMenu(['&format=xlsx', ''].map((x) => [x ? 'Excel' : 'CSV', 'sheet', `/api/export-boxes?lang=${lang}&at=${encodeURIComponent(at)}${x}`, 1]))}</div>
    ${tabs('w', [['yard', L('In the yard')], ['out', L('Left')]], view)}<div class="fbar"><input type="search" id="yq" class="sq" placeholder="${L('Number, company, product')}" aria-label="${L('Search units')}" value="${esc(yardQ)}">${atPick()}</div><p class="soft" id="ycount"></p><div class="boxes list"></div>`;
  $$('[data-w]').forEach((b) => { b.onclick = () => { view = b.dataset.w; go('yard'); }; }); onAt();
  let seq = 0, timer;
  const load = async () => {
    const my = ++seq, list = await api(`boxes?view=${view}&at=${encodeURIComponent(at)}&q=${encodeURIComponent(yardQ)}`);
    if (my !== seq || page !== 'yard') return;
    const full = list.filter((b) => b.state === 'full').length;
    $('#ycount').hidden = !list.length; $('#ycount').textContent = view === 'yard' ? `${N(list.length, '1 unit', '{0} units')}: ${L('{0} loaded, {1} empty', full, list.length - full)}` : N(list.length, '1 recent unit', '{0} recent units');
    const w = (v, m) => (v == null ? '–' : kg(v) + ' kg' + (m ? '*' : ''));
    sync($('.boxes'), list, (b) => b.id, (b) => `<button class="boxc" data-b="${b.id}"><span class="art"><img src="${b.kind === 'trailer' ? 'trel' : b.size === '20 kaki' || (!b.size && b.id % 2) ? 'box2' : 'box1'}.webp" alt=""></span>
      <span class="head" style="flex-wrap:nowrap"><b class="cut">${esc(b.number)}</b><span class="tag ${b.state === 'full' ? 'kont' : ''}">${STATE[b.state]}</span></span><span class="small soft cut">${esc([KIND[b.kind], SIZE(b.size), b.party, b.product].filter(Boolean).join(', '))}</span>
      <span class="w3">${[b.empty_w != null && [L('Empty'), w(b.empty_w, b.empty_manual != null)], b.full_w != null && [L('Loaded'), w(b.full_w)], b.net != null && [L('Goods'), `<b>${w(b.net)}</b>`], b.joint != null && [jointText(b), `${kg(b.joint)} kg`]].filter(Boolean).map(([k, x]) => `<span><small>${k}</small>${x}</span>`).join('') || '<small>' + L('No weight yet') + '</small>'}</span>
      <span class="small soft">${view === 'yard' ? `${Date.now() - b.in_at < 6e4 ? L('Arrived just now') : L('Arrived {0} ago', ago(b.in_at))}, ${esc(b.in_plate)}` : `${L('Out')} ${when(b.out_at)}${b.out_plate ? ', ' + esc(b.out_plate) : ''}`}${b.sim ? ` (${L('Simulated').toLowerCase()})` : ''}</span></button>`, `<div class="empty full nil"><img src="box1.webp" alt=""><p>${view === 'yard' ? L('Nothing in the yard. A container or chassis appears here after a lorry leaves it behind and is weighed.') : L('No units have left yet.')}</p></div>`);
    $('.boxes').onclick = (e) => { const c = e.target.closest('.boxc'); if (c) boxModal(list.find((b) => b.id === +c.dataset.b)); };
  };
  $('#yq').oninput = (e) => { yardQ = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch((x) => toast(x.message, true)), 250); };
  await load();
}
function boxModal(b) {
  let state = b.state;
  const y = b.status === 'yard' && can.weigh, admin = can.fix, mv = (i, tone, n, at, p, no) => `<li class="${tone}"><i>${svg(i)}</i><span class="mid"><b>${n}</b><small>${esc([p, no].filter(Boolean).join(', '))}</small></span><span class="r"><b>${when(at)}</b></span></li>`, wl = (k, v) => `<div><span>${k}</span><b class="num">${v == null ? L('not known yet') : `${kg(v)} kg`}</b></div>`;
  const m = modal(`${KIND[b.kind]} ${b.number}`, `<section class="wsum ${b.net == null ? 'plain' : ''}"><div class="wb"><small>${L('Goods')}</small><b class="num">${b.net == null ? '–' : `${kg(b.net)}<i>kg</i>`}</b></div><div class="wl">${b.joint != null && b.empty_w == null && b.full_w == null ? wl(jointText(b), b.joint) : wl(L('Loaded'), b.full_w) + wl(L('Empty'), b.empty_w)}</div></section>
    <ol class="tl">${mv('left2', 'in', L('Came in'), b.in_at, b.in_plate, b.in_no)}${b.out_at ? mv('exit', 'out', L('Went out'), b.out_at, b.out_plate || b.removed, b.out_no) : ''}</ol>
    ${y ? `<form id="mark"><h3>${L('Status in the yard')}</h3>${seg('ms', Object.entries(STATE), state)}<div class="grid tight"><label>${L('Company')}<input name="party" maxlength="80" value="${esc(b.party)}"></label><label>${L('Product')}<input name="product" maxlength="80" value="${esc(b.product)}"></label></div><button class="btn pri save">${svg('check')}${L('Save')}</button></form>` : ''}
    ${b.state === 'full' && (admin || y) ? `<div class="cutline"><span>${b.cut_pct || b.cut_kg ? `${L('Deduction')}<small>${esc(cutText(b))}${b.cut ? `, ${kg(b.cut)} kg` : ''}</small>` : L('No deduction')}</span><button class="btn sm" id="bcut">${svg('less')}${b.cut_pct || b.cut_kg ? L('Change') : L('Add')}</button></div>` : ''}
    ${admin ? `<details><summary>${L('Enter the empty weight manually')}</summary><form id="tare"><label>${L('Empty weight (kg)')}<input name="empty" type="number" step="any" min="100" required value="${esc(b.empty_manual ?? '')}"><small>${L('For example, the TARE value on the container door. Marked * in the list.')}</small></label><button class="btn">${svg('check')}${L('Save empty weight')}</button></form></details>` : ''}
    ${admin && y ? '<details><summary>' + L('Remove from the yard list') + '</summary><form id="gone"><label>' + L('Reason') + '<input name="removed" minlength="5" maxlength="200" required placeholder="' + L('Example: left without being weighed') + '"></label><button class="btn red">' + svg('trash') + L('Remove') + '</button></form></details>' : ''}`, `<span class="mt"><h2 class="cut">${esc(b.number)}</h2><small>${[KIND[b.kind], SIZE(b.size), esc(b.party), esc(b.product)].filter(Boolean).join(', ')}</small></span><span class="tag ${b.state === 'full' ? 'kont' : ''}">${STATE[b.state]}</span>`);
  const send = async (x, msg) => { await api('box', { id: b.id, ...x }); closeModal(); toast(msg); go('yard'); };
  if (y) {
    $$('[data-ms]', m).forEach((x) => { x.onclick = () => { state = x.dataset.ms; press('.modal [data-ms]', (q) => q.dataset.ms === state); }; });
    $('#mark', m).onsubmit = guard((e) => send({ state, ...values(e.target) }, L('Status updated')));
  }
  if ($('#bcut', m)) $('#bcut', m).onclick = () => deductModal({ box: b.id, name: b.number, raw: rawOf(b), cut_pct: b.cut_pct, cut_kg: b.cut_kg, cut_why: b.cut_why, why: b.status === 'out', back: () => boxModal(b), done: closeModal });
  if ($('#tare', m)) $('#tare', m).onsubmit = guard((e) => send(values(e.target), L('Empty weight saved')));
  if ($('#gone', m)) $('#gone', m).onsubmit = guard((e) => send(values(e.target), L('Unit removed from the list')));
}

// ---------- pemandu ----------
let drivers = [], dview = 'all', dq = '';
const findDriver = (name) => { const k = (name || '').trim().replace(/\s+/g, ' ').toLowerCase(); return k ? drivers.find((d) => d.name.toLowerCase() === k) : null; };
const dayText = (t) => { const n = Math.floor((Date.now() - t) / 864e5); return n < 1 ? L('today') : N(n, 'yesterday', '{0} days ago'); };
async function loadDrivers() {
  drivers = await api('drivers');
  const n = drivers.filter((d) => d.due).length, b = $('nav [data-p=drivers]');
  if (b) { $('em', b)?.remove(); if (n) b.insertAdjacentHTML('beforeend', `<em aria-label="${L('{0} due', n)}">${n}</em>`); moreDot(); }
}
function driverInfo() {
  const box = $('#drvinfo'); if (!box) return;
  const f = $('#work'), name = f.driver.value.trim(), d = findDriver(name);
  const h = !name || f.driver_off.checked ? '' : !d ? '<span class="amber">' + L('Not in the driver list yet.') + '</span> <button type="button" class="link">' + L('Register') + '</button>'
    : d.weight == null ? '<span class="amber">' + L('No weight recorded.') + '</span> <button type="button" class="link">' + L('Add weight') + '</button>'
      : d.due ? `<span class="amber">${kg(d.weight)} kg, ${L('weighed {0}', dayText(d.at))}.</span> <button type="button" class="link">${L('Update')}</button>` : `${kg(d.weight)} kg, ${L('weighed {0}', dayText(d.at))}`;
  if (box.dataset.h === h) return;
  box.dataset.h = h; box.innerHTML = h;
  if ($('button', box)) $('button', box).onclick = () => (d ? driverModal(d) : newDriver(name));
}
const initials = (n) => n.split(' ').slice(0, 2).map((x) => x[0]).join('').toUpperCase();
function spark(list) { // berat 12 timbangan terakhir, lama ke baharu
  const v = list.map((h) => h.weight).reverse();
  if (v.length < 2) return '';
  const lo = Math.min(...v), span = Math.max(...v) - lo || 1, pt = v.map((x, i) => [4 + i * 112 / (v.length - 1), 26 - (x - lo) / span * 20]);
  return `<svg class="spark" viewBox="0 0 120 32" aria-hidden="true"><path pathLength="1" d="M${pt.map((q) => q.map((z) => z.toFixed(1)).join(' ')).join('L')}"/><circle cx="${pt.at(-1)[0]}" cy="${pt.at(-1)[1].toFixed(1)}" r="4"/></svg>`;
}
async function driversPage() {
  await loadDrivers();
  if (page !== 'drivers') return;
  const on = drivers.filter((d) => d.active), due = on.filter((d) => d.due), ok = on.length - due.length;
  $('main').innerHTML = `<div class="head"><h1>${L('Drivers')}</h1>${can.weigh ? `<button class="btn pri" id="newd">${svg('plus')}${L('Add driver')}</button>` : ''}</div>
    ${on.length ? `<section class="week ${due.length ? 'wait' : 'ok'}"><div><b class="num">${L('{0} of {1}', ok, on.length)}</b><span>${L('drivers weighed in the last 7 days')}</span><div class="prog" aria-hidden="true"><i style="transform:scaleX(${ok / on.length})"></i></div></div>${due.length && !can.weigh ? '' : due.length ? `<button class="btn pri" id="week">${svg('weigh')}${N(due.length, 'Weigh the last one', 'Weigh the {0} left')}</button>` : '<span class="pill ok">' + L('All up to date') + '</span>'}</section>` : ''}
    ${drivers.length ? `<div class="fbar"><input type="search" id="dq" class="sq" placeholder="${L('Search name or company')}" aria-label="${L('Search drivers')}" value="${esc(dq)}">${pick('dv', [['all', L('Active')], ['due', L('Due')], ['off', L('Inactive')]], dview, L('Show'))}</div>` : ''}<div class="people list"></div>`;
  const draw = () => {
    const q = dq.toLowerCase(), list = drivers.filter((d) => (dview === 'off' ? !d.active : d.active && (dview === 'all' || d.due)) && (d.name + ' ' + d.party).toLowerCase().includes(q));
    sync($('.people'), list, (d) => d.id, (d) => `<button class="person" data-d="${d.id}"><span class="ava c${d.id % 5}" aria-hidden="true">${esc(initials(d.name))}</span><span class="mid"><b class="cut">${esc(d.name)}</b><small class="cut">${esc(d.party || L('No company'))}</small></span>
      <span class="pw num">${d.weight == null ? '' : `${kg(d.weight)}<small>kg</small>`}</span><span class="pt">${d.due ? `<span class="tag wait">${d.at ? L('Due, {0}', dayText(d.at)) : L('Never weighed')}</span>` : d.at ? `<small>${L('Weighed {0}', dayText(d.at))}</small>` : ''}</span>${spark(d.history)}</button>`,
    `<div class="empty full nil"><i class="dot">${svg('drivers')}</i><p>${!drivers.length ? L('No drivers yet. Add a driver and their first weight.') : dview === 'due' && !q ? L('All drivers have been weighed.') : L('No drivers here.')}</p></div>`);
  };
  draw();
  if ($('#newd')) $('#newd').onclick = () => newDriver();
  if ($('#week')) $('#week').onclick = () => driverModal(due[0], due.slice(1));
  onPick('dv', (v) => { dview = v; draw(); });
  if ($('#dq')) $('#dq').oninput = (e) => { dq = e.target.value; draw(); };
  $('.people').onclick = (e) => { const b = e.target.closest('.person'); if (b) driverModal(drivers.find((d) => d.id === +b.dataset.d)); };
}
const KGIN = 'type="number" inputmode="decimal" step="0.1" min="30" max="250"';
async function driverDone(msg, next) {
  await Promise.all([loadDrivers(), loadLists(true)]); toast(msg);
  if (next?.length) driverModal(drivers.find((d) => d.id === next[0].id), next.slice(1)); else closeModal();
  if (page === 'drivers' || page === 'lists') go(page); else if ($('#work')) { driverInfo(); previewKey = ''; paint(); }
}
function newDriver(name = '') {
  const m = modal(L('Add driver'), `<form><label>${L('Name')}<input name="name" required minlength="2" maxlength="80" value="${esc(name)}"></label><label>${L('Company')}<input name="party" maxlength="80"></label><label>${L('Weight (kg)')}<input name="weight" ${KGIN}><small>${L('Can be added later. After this, weigh every week.')}</small></label><button class="btn pri save">${svg('plus')}${L('Add driver')}</button></form>`);
  $('form', m).onsubmit = guard(async (e) => {
    const v = values(e.target), d = await api('driver', v), f = $('#work');
    if (name && f) f.driver.value = d.name;
    await ticked(e.submitter); await driverDone(L('{0} added', d.name));
  });
}
function driverModal(d, queue, edit) {
  const admin = can.lists, left = queue?.length;
  const m = modal(d.name, `<div class="who2"><span class="ava c${d.id % 5}" aria-hidden="true">${esc(initials(d.name))}</span><div><span class="soft">${esc(d.party || L('No company'))}</span><br>${d.weight == null ? L('Never weighed') : `<b class="num">${kg(d.weight)} kg</b>, ${L('weighed {0}', dayText(d.at))}`}</div></div>${dates(d)}
    ${d.active && can.weigh ? `<form id="dw"><label>${L("This week's weight (kg)")}<input class="kgin num" name="weight" ${KGIN} required placeholder="${d.weight ?? '0.0'}"></label><div class="acts">${left ? '<button type="button" class="btn" id="skip">' + svg('right') + L('Skip') + '</button>' : ''}<button class="btn pri">${svg('check')}${left ? L('Save and next') : L('Save weight')}</button></div>${left ? `<p class="soft small">${N(left, '1 more driver after this', '{0} more drivers after this')}</p>` : ''}</form>` : ''}
    ${d.history.length ? `<div class="body"><div class="head"><h3>${L('Weight history')}</h3>${spark(d.history)}</div><ol class="hist">${d.history.map((h, i) => { const p = d.history[i + 1], x = p ? Math.round((h.weight - p.weight) * 10) / 10 : 0; return `<li><span>${dm(h.at, { day: 'numeric', month: 'short', year: 'numeric' })}<small>${esc(h.by)}</small></span><span class="soft num">${x ? (x > 0 ? '+' : '-') + kg(Math.abs(x)) : ''}</span><b class="num">${kg(h.weight)} kg</b></li>`; }).join('')}</ol></div>` : ''}
    ${admin ? `<details ${edit ? 'open' : ''}><summary>${L('Edit details')}</summary><form id="di"><label>${L('Name')}<input name="name" required minlength="2" maxlength="80" value="${esc(d.name)}"></label><label>${L('Company')}<input name="party" maxlength="80" value="${esc(d.party)}"></label>${dateIn('licence', L('Driving licence valid until'), d.licence)}<div class="acts"><button type="button" class="btn ${d.active ? 'red' : ''}" id="dact">${svg(d.active ? 'off' : 'eye')}${d.active ? L('Deactivate') : L('Reactivate')}</button><button class="btn pri">${svg('check')}${L('Save details')}</button></div></form></details>` : ''}`);
  if (left) $('#skip', m).onclick = () => driverModal(drivers.find((x) => x.id === queue[0].id), queue.slice(1));
  const send = async (weight, confirm) => {
    try { await api('driver', { id: d.id, weight, confirm }); } catch (e) {
      if (e.code !== 'jump') throw e;
      return askAgain(e, L('Make sure you typed it right. Save anyway?'), () => send(weight, true), () => { const n = driverModal(d, queue); $('[name=weight]', n).value = weight; });
    }
    await driverDone(L('{0}: {1} kg saved', d.name, kg(+weight)), queue);
  };
  if (d.active && can.weigh) $('#dw', m).onsubmit = guard((e) => send(e.target.weight.value));
  if (!admin) return m;
  $('#di', m).onsubmit = guard(async (e) => { await api('driver', { id: d.id, ...values(e.target) }); await driverDone(L('Details saved')); });
  $('#dact', m).onclick = guard(async () => { await api('driver', { id: d.id, active: !d.active }); await driverDone(L(d.active ? '{0} deactivated' : '{0} activated', d.name)); });
  return m;
}
const drvText = (name, w) => (w === 0 ? L('No driver on board') : [name, w != null && kg(w) + ' kg'].filter(Boolean).join(', '));

// ---------- senarai: lori, syarikat dan produk ----------
let lists = { limit: 300, lorries: [], party: [], product: [], apart: [], due: [] }, ltab = 'lorries', lq = '', lodd = false;
const findLorry = (p) => lists.lorries.find((l) => l.plate === p);
const lastSeen = (t) => (t ? L('last {0}', dayText(t)) : L('not used yet'));
async function loadLists(light) {
  lists = await api('lists' + (light ? '?light=1' : '')); dueBadge();
  const box = $('#lists'); if (!box) return;
  const on = (k) => lists[k].filter((x) => x.active).map((x) => x.name);
  box.innerHTML = Object.entries({ plate: lists.lorries.filter((l) => l.active).slice(0, 300).map((l) => l.plate), party: on('party'), product: on('product'), driver: drivers.filter((d) => d.active).map((d) => d.name) })
    .map(([k, v]) => `<datalist id="l-${k}">${v.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`).join('');
}
// Berat kosong biasa di bawah nombor plat; bertukar amaran apabila berat kosong semasa lari jauh.
function plateInfo() {
  const box = $('#plinfo'), f = $('#work'); if (!box || !f?.driver) return;
  const l = findLorry(norm(f.plate.value)), use = l?.usual != null && l.vehicle === mode() && !onceOn(), v = live.status === 'ready' ? live.value : null;
  let now = null;
  if (use && v != null && mode() !== 'container') {
    const name = f.driver.value.trim(), off = f.driver_off.checked;
    if (picked) { if (picked.type === 'receive') { const same = !name || name.toLowerCase() === picked.driver.toLowerCase(), d = off ? 0 : same && picked.in_dw > 0 ? picked.in_dw : findDriver(name || picked.driver)?.weight; now = v - (picked.in_dw == null || d == null ? 0 : d); } }
    else if (type === 'dispatch') now = v - (off ? 0 : findDriver(name)?.weight || 0);
  }
  const gap = now == null ? 0 : Math.round(now - l.usual), odd = Math.abs(gap) > lists.limit;
  const h = !use ? '' : odd ? `<span class="amber"><b>${L(gap > 0 ? '{0} kg above' : '{0} kg below', kg(Math.abs(gap)))}</b> ${L('the usual empty weight of {0} kg. Check the plate and the load.', kg(l.usual))}</span>` : L('Usual empty weight {0} kg', kg(l.usual));
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; box.className = odd ? 'note wait' : 'soft small'; }
}
const nearName = (kind, name) => {
  const x = name.trim().replace(/\s+/g, ' ').toLowerCase(), list = lists[kind];
  if (x.length < 2 || list.some((n) => n.name.toLowerCase() === x)) return null;
  return list.filter((n) => n.active && alike(n.name, x)).sort((a, b) => b.tickets - a.tickets)[0] || null;
};
function nameHints() {
  const box = $('#nhint'); if (!box) return;
  const found = $$('#work [list=l-party], #work [list=l-product]').filter((x) => x !== document.activeElement).map((x) => [x, nearName(x.getAttribute('list').slice(2), x.value)]).filter(([, n]) => n);
  const h = found.map(([x, n], i) => `<p class="note wait hint"><span>${L('"{0}" is new. Did you mean {1}?', esc(x.value.trim()), `<b>${esc(n.name)}</b>`)}</span><button type="button" class="btn sm" data-fix="${i}">${svg('check')}${L('Use it')}</button></p>`).join('');
  if (box.dataset.h === h) return;
  box.dataset.h = h; box.innerHTML = h;
  $$('[data-fix]', box).forEach((b) => { b.onclick = () => { const [x, n] = found[+b.dataset.fix]; x.value = n.name; x.dispatchEvent(new Event('input', { bubbles: true })); nameHints(); paint(); }; });
}
function twins(kind) {
  const on = lists[kind].filter((x) => x.active), no = new Set(lists.apart), out = [];
  for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
    const [a, b] = [on[i], on[j]];
    if (alike(a.name, b.name) && !no.has(`${kind}:${[a.name.toLowerCase(), b.name.toLowerCase()].sort().join('|')}`)) out.push(a.tickets < b.tickets ? [a, b] : [b, a]);
  }
  return out;
}
const TABS = { lorries: L('Lorries'), party: L('Companies'), product: L('Products'), due: L('Expiry dates') };
const countT = (n) => N(n, '1 ticket', '{0} tickets');
async function listsPage() {
  await loadLists();
  if (page !== 'lists') return;
  if (ltab === 'due') { $('main').innerHTML = `<div class="head"><h1>${L('Lists')}</h1></div>${tabs('lt', Object.entries(TABS).map(([k, v]) => [k, v, lists[k].length]), ltab)}<div id="pane" class="body"></div>`; $$('[data-lt]').forEach((b) => { b.onclick = () => { ltab = b.dataset.lt; go('lists'); }; }); $('.tabs [aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' }); return dueList(); }
  const admin = can.lists, lor = ltab === 'lorries', odd = lists.lorries.filter((l) => l.active && l.off), pairs = !lor && admin ? twins(ltab) : [];
  if (!odd.length) lodd = false;
  const add = { lorries: L('Add lorry'), party: L('Add company'), product: L('Add product') }[ltab];
  $('main').innerHTML = `<div class="head"><h1>${L('Lists')}</h1>${admin ? `<button class="btn pri" id="ladd">${svg('plus')}${add}</button>` : ''}</div>
    ${tabs('lt', Object.entries(TABS).map(([k, v]) => [k, v, lists[k].length]), ltab)}<div class="fbar"><input type="search" id="lq" class="sq" placeholder="${lor ? L('Search plate or company') : L('Search name')}" aria-label="${L('Search')}" value="${esc(lq)}"></div>
    ${lor && odd.length ? `<section class="week wait"><div><b class="num">${odd.length}</b><span>${N(odd.length, 'lorry whose last empty weight was unusual', 'lorries whose last empty weight was unusual')}</span></div><button class="btn pri" id="lodd">${lodd ? L('Show all') : L('Show')}</button></section>` : ''}
    ${pairs.length ? `<section class="card body twins"><div><h2>${L('Possible duplicates')}</h2><p class="soft">${L('Merge names that mean the same thing, so reports count them together.')}</p></div>${pairs.slice(0, 5).map(([a, b], i) => `<div class="twin"><span class="mid"><b>${esc(a.name)}</b><small>${countT(a.tickets)}</small></span><span class="mid"><b>${esc(b.name)}</b><small>${countT(b.tickets)}</small></span><span class="acts"><button class="btn" data-keep="${i}">${svg('check')}${L('Keep both')}</button><button class="btn pri" data-merge="${i}">${svg('merge')}${L('Merge')}</button></span></div>`).join('')}${pairs.length > 5 ? `<p class="soft small">${N(pairs.length - 5, '1 more pair after these', '{0} more pairs after these')}</p>` : ''}</section>` : ''}
    <div class="people list"></div>`;
  const draw = () => {
    const q = lq.toLowerCase(), bare = norm(lq).toLowerCase();
    const list = lists[ltab].filter((x) => (lor ? (!lodd || (x.off && x.active)) && (x.plate.toLowerCase().includes(bare) || x.party.toLowerCase().includes(q)) : x.name.toLowerCase().includes(q))).sort((a, b) => b.active - a.active).slice(0, 300);
    const hid = '<span class="tag">' + L('Hidden') + '</span>', none = `<p class="empty full">${lists[ltab].length ? L('Nothing matches this search.') : L('Nothing here yet. Entries are added by themselves when lorries are weighed.')}</p>`;
    sync($('.people'), list, (x) => ltab + x.id, lor ? (l) => `<button class="person lor" data-l="${l.id}">${mini(l.vehicle)}<span class="mid"><b class="cut">${esc(l.plate)}</b><small class="cut">${esc(l.party || L('No company'))}</small></span><span class="pw num">${l.usual == null ? '' : `${kg(Math.round(l.usual))}<small>kg</small>`}</span>
        <span class="pt">${!l.active ? hid : l.off ? `<span class="tag wait">${L('Last time {0} kg', kg(l.history[0].weight))}</span>` : l.usual == null ? `<small>${L('Usual weight not known yet')}</small>` : `<small>${countT(l.visits)}, ${lastSeen(l.last)}</small>`}</span>${spark(l.history)}</button>`
      : (x) => `<button class="person nam" data-l="${x.id}"><span class="ava c${x.id % 5}" aria-hidden="true">${esc(initials(x.name))}</span><span class="mid"><b>${esc(x.name)}</b><small>${countT(x.tickets)}, ${lastSeen(x.last)}</small></span>${!x.active ? hid : x.cut_pct ? `<span class="tag info num">-${kg(x.cut_pct)}%</span>` : ''}</button>`, none);
  };
  draw();
  $$('[data-lt]').forEach((b) => { b.onclick = () => { ltab = b.dataset.lt; lq = ''; lodd = false; go('lists'); }; });
  $('#lq').oninput = (e) => { lq = e.target.value; draw(); };
  if ($('#lodd')) $('#lodd').onclick = () => { lodd = !lodd; $('#lodd').textContent = lodd ? L('Show all') : L('Show'); draw(); };
  if ($('#ladd')) $('#ladd').onclick = () => (lor ? lorryModal() : nameModal(ltab));
  $('.people').onclick = (e) => { const b = e.target.closest('.person'); if (!b) return; const x = lists[ltab].find((y) => y.id === +b.dataset.l); if (lor) lorryModal(x); else nameModal(ltab, x); };
  $$('[data-keep]').forEach((b) => { b.onclick = guard(async () => { const [x, y] = pairs[+b.dataset.keep]; await api('keep-both', { kind: ltab, a: x.name, b: y.name }); await go('lists'); }); });
  $$('[data-merge]').forEach((b) => { b.onclick = () => mergeModal(ltab, ...pairs[+b.dataset.merge]); });
}
const listDone = async (msg) => { closeModal(); toast(msg); await go('lists'); };
function seeTickets(m, q) { $('#see', m).onclick = () => { closeModal(); filters = { q, status: '', from: dayAgo(89), to: today() }; range = 'x'; go('records'); }; }
function lorryModal(l, edit) {
  const admin = can.lists;
  const form = `<form id="lf">${l ? '' : `<label>${L('Plate number')}<input class="plq" name="plate" required maxlength="20" autocapitalize="characters" autocomplete="off"></label>`}<div class="grid tight"><label>${L('Vehicle')}<select name="vehicle">${Object.entries(VEHICLE).map(([k, v]) => `<option value="${k}" ${l?.vehicle === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>${L('Company')}<input name="party" maxlength="80" list="m-party" value="${esc(l?.party || '')}"></label></div><datalist id="m-party">${lists.party.filter((x) => x.active).map((x) => `<option value="${esc(x.name)}">`).join('')}</datalist>
    <label>${L('Registered empty weight (kg)')}<input name="tare" type="number" inputmode="decimal" step="any" min="100" max="60000" value="${esc(l?.tare ?? '')}"><small>${L('Leave blank to work it out from the last 5 visits. For a trailer, this is the prime mover only.')}</small></label><label>${L('Load limit (kg)')}<input name="max_gross" type="number" inputmode="decimal" step="any" min="500" max="200000" value="${esc(l?.max_gross ?? '')}"><small>${L('Lorry and load together. Leave blank to use the limit for this vehicle type.')}</small></label><div class="grid tight even">${dateIn('road_tax', L('Road tax until'), l?.road_tax)}${dateIn('inspect', L('PUSPAKOM until'), l?.inspect)}</div><button class="btn pri save">${svg(l ? 'check' : 'plus')}${l ? L('Save details') : L('Add lorry')}</button></form>`;
  const m = modal(l ? l.plate : L('Add lorry'), !l ? form : `<div class="who2">${mini(l.vehicle)}<div><span class="soft">${esc(l.party || L('No company'))}</span><br>${l.usual == null ? L('Usual weight not known yet') : `<b class="num">${kg(Math.round(l.usual))} kg</b> ${l.tare != null ? L('registered empty weight') : L('usual empty weight')}`}</div></div>${dates(l)}
    ${l.off ? `<p class="note wait">${L('The last empty weight was {0} kg, which is {1} kg off. Check for leftover load, a changed body or the wrong plate.', kg(l.history[0].weight), kg(Math.round(Math.abs(l.history[0].weight - l.usual))))}</p>` : ''}
    ${l.history.length ? `<div class="body"><div class="head"><h3>${L('Empty weight each visit')}</h3>${spark(l.history)}</div><ol class="hist">${l.history.map((h) => { const x = l.usual == null ? 0 : Math.round(h.weight - l.usual); return `<li><span>${dm(h.at, { day: 'numeric', month: 'short', year: 'numeric' })}<small>${esc(h.no)}</small></span><span class="num ${Math.abs(x) > lists.limit ? 'amber' : 'soft'}">${x ? (x > 0 ? '+' : '-') + kg(Math.abs(x)) : ''}</span><b class="num">${kg(h.weight)} kg</b></li>`; }).join('')}</ol></div>` : `<p class="soft">${L('No completed visits yet.')}</p>`}
    ${admin ? `<details ${l.history.length && !edit ? '' : 'open'}><summary>${L('Edit details')}</summary>${form}</details>` : ''}${acts([admin && ['lx', !l.active ? 'eye' : l.visits ? 'off' : 'trash', !l.active ? L('Show in the list again') : l.visits ? L('Hide') : L('Delete'), { red: !l.visits && l.active }], l.visits && ['see', 'records', L('View tickets')]])}`);
  if ($('#lf', m)) $('#lf', m).onsubmit = guard(async (e) => { const r = await api('lorry', { id: l?.id, ...values(e.target) }); await listDone(L(l ? 'Details saved' : '{0} added', r.plate)); });
  if ($('#lx', m)) $('#lx', m).onclick = guard(async () => { await api('lorry', { id: l.id, ...(!l.active ? { active: true } : l.visits ? { active: false } : { remove: true }) }); await listDone(L('List updated')); });
  if ($('#see', m)) seeTickets(m, l.plate);
}
function nameModal(kind, x, after) {
  const admin = can.lists, add = kind === 'party' ? L('Add company') : L('Add product'), co = kind === 'party', put = (k, l, a = '') => `<label>${l}<input name="${k}" autocomplete="off" value="${esc(x?.[k] || '')}" ${a}></label>`;
  const m = modal(x ? x.name : add, `${admin ? `<form id="nf"><label>${L('Name')}<input name="name" required minlength="2" maxlength="80" autocomplete="off" value="${esc(x?.name || '')}">${x?.used ? `<small>${L('Old tickets and reports will use the new name too.')}</small>` : ''}</label><p id="near" class="note wait" hidden></p>${co ? `${put('address', L('Address'), 'maxlength="240"')}<div class="grid tight">${put('phone', L('Phone'), 'type="tel" maxlength="40" placeholder="012 345 6789"')}${put('email', 'Email', 'type="email" maxlength="120"')}</div>${mods.invoices && can.money ? put('acc_code', L('Account code'), `maxlength="30" placeholder="${L('From your accounting system')}"`) : ''}${taxFields(x || {})}` : `<div class="grid tight even"><label>${L('Usual deduction (%)')}<input name="cut_pct" type="number" inputmode="decimal" step="any" min="0" max="90" value="${esc(x?.cut_pct ?? '')}"></label><label>${L('Reason')}<input name="cut_why" maxlength="80" value="${esc(x?.cut_why || '')}" placeholder="${L('Example: moisture')}"></label></div><p class="soft small">${L('Filled in by itself at weigh out. The operator can still change it.')}</p>`}</form>` : `<div class="facts2">${factOf(L('Tickets'), countT(x.tickets))}${factOf(L('Phone'), esc(x.phone))}${factOf('Email', esc(x.email))}${factOf(L('Address'), esc(x.address), 1)}</div>`}
    ${x && co && !after ? portalBox(x) : ''}${acts([x && admin && ['lx', !x.active ? 'eye' : x.used ? 'off' : 'trash', !x.active ? L('Show in the list again') : x.used ? L('Hide') : L('Delete'), { red: !x.used && x.active }], x && co && mods.invoices && can.money && ['stm', 'invoices', L('Statement')], x?.tickets && ['see', 'records', L('View tickets')], admin && ['nsave', x ? 'check' : 'plus', x ? L('Save') : add, { pri: 1, form: 'nf' }]])}`, x && `<span class="mt"><h2 class="cut">${esc(x.name)}</h2><small>${countT(x.tickets)}, ${lastSeen(x.last)}</small></span>`);
  if (x && co) wirePortal(m, x);
  if ($('#stm', m)) $('#stm', m).onclick = guard(() => statementModal(x.name, 'dispatch'));
  const send = async (v, confirm) => {
    try { await api('name', { kind, id: x?.id, ...v, confirm }); } catch (e) {
      if (e.code !== 'merge') throw e;
      return askAgain(e, L('All their tickets will use one name. This cannot be undone.'), () => send(v, true));
    }
    if (after) { toast(L('List updated')); return after(); }
    await listDone(L('List updated'));
  };
  if ($('#nf', m)) {
    $('#nf', m).onsubmit = guard((e) => send(values(e.target)));
    if (!x) $('#nf', m).name.oninput = (e) => { const n = nearName(kind, e.target.value), b = $('#near', m); b.hidden = !n; if (n) b.textContent = L('Similar name in the list: {0}', n.name); };
  }
  wireTax(m);
  if ($('#lx', m)) $('#lx', m).onclick = guard(async () => { await api('name', { kind, id: x.id, ...(!x.active ? { active: true } : x.used ? { active: false } : { remove: true }) }); await listDone(L('List updated')); });
  if ($('#see', m)) seeTickets(m, x.name);
}
function mergeModal(kind, a, b) {
  let keep = b;
  const m = modal(L('Merge names'), `<p>${L('Which name should stay?')}</p><div class="body">${[b, a].map((x) => `<button type="button" class="opt" data-k="${x.id}"><span>${esc(x.name)}<small>${countT(x.tickets)}</small></span></button>`).join('')}</div><p class="soft small">${L('All their tickets will use one name. This cannot be undone.')}</p><button class="btn pri save" id="domerge">${svg('merge')}${L('Merge')}</button>`);
  const mark = () => $$('[data-k]', m).forEach((o) => o.setAttribute('aria-pressed', +o.dataset.k === keep.id));
  mark();
  $$('[data-k]', m).forEach((o) => { o.onclick = () => { keep = +o.dataset.k === a.id ? a : b; mark(); }; });
  $('#domerge', m).onclick = guard(async () => { await api('name', { kind, id: (keep === a ? b : a).id, name: keep.name, confirm: true }); await listDone(L('Merged into {0}', keep.name)); });
}

// ---------- pembetulan tiket ----------
const FIELD = { plate: L('Plate'), party: L('Company'), product: L('Product'), type: L('Purpose'), do_no: L('DO number'), remarks: L('Notes'), vehicle: L('Vehicle'), tare: L('Registered empty weight (kg)'),
  max_gross: L('Load limit (kg)'), order: L('Order'), do_weight: L('Weight on the DO (kg)'), company: L('Company name'), system: L('System name'), address: L('Address'), source: L('Connection'), serialPath: L('Serial port'), protocol: L('Data format'), pattern: L('Regex pattern'), pollCommand: L('Data request command'), pollMs: L('Request interval (ms)'), stableMs: L('Stable time (ms)'), tolerance: L('Tolerance (kg)'), minWeight: L('Minimum weight (kg)'), capacity: L('Capacity (kg)'), staleMs: L('Signal lost after (ms)'), tareLimit: L('Empty weight warning (kg)'),
  road_tax: L('Road tax'), inspect: L('PUSPAKOM inspection'), licence: L('Driving licence'), calib: L('Calibration certificate'), cut_pct: L('Usual deduction (%)'), cut_why: L('Reason for the deduction'), cut: L('Deduction (kg)'), net: L('Net weight (kg)'), tareDays: L('Recorded empty weight usable for (days)'), expDays: L('Remind before expiry (days)') };
const fieldVal = (k, v) => (v == null || v === '' ? L('blank') : (k === 'type' ? TYPE[v] : k === 'vehicle' ? VEHICLE[v] : /^\d{4}-\d\d-\d\d$/.test(v) ? mdate(v) : typeof v === 'boolean' ? (v ? L('On') : L('Off')) : typeof v === 'number' ? kg(v) : null) || String(v));
const changeRows = (c) => Object.entries(c || {}).map(([k, [a, b]]) => `<span class="chg"><span class="soft">${esc(FIELD[k] || k)}:</span> <s>${esc(fieldVal(k, a))}</s> <span aria-hidden="true">→</span> <b>${esc(fieldVal(k, b))}</b></span>`).join('');
function editTicket(t) {
  const c = t.vehicle === 'container', done = t.status === 'closed', full = c ? t.boxes.filter((b) => b.state === 'full') : [];
  const opts = (k) => `<datalist id="e-${k}">${lists[k].filter((x) => x.active).map((x) => `<option value="${esc(x.name)}">`).join('')}</datalist>`;
  const m = modal(L('Correct {0}', t.ticket_no), `<form id="ef"><label>${L('Plate number')}<input class="plq" name="plate" required maxlength="20" autocomplete="off" value="${esc(t.plate)}"></label>${c ? '' : seg('ety', Object.entries(TYPE), t.type)}
    <div class="grid tight"><label class="${c ? 'full' : ''}">${L('Company')}<input name="party" list="e-party" maxlength="80" value="${esc(t.party)}"></label>${c ? '' : `<label>${L('Product')}<input name="product" list="e-product" maxlength="80" value="${esc(t.product)}"></label>`}${full.map((b) => `<label class="full">${L('Product in {0}', esc(b.number))}<input data-box="${b.id}" list="e-product" maxlength="80" value="${esc(b.product)}"></label>`).join('')}
    ${editOrder(t)}<label>${L('DO number')}<input name="do_no" maxlength="80" value="${esc(t.do_no)}"></label>${c ? '' : doIn(t.do_weight ?? '')}<label class="full">${L('Notes')}<input name="remarks" maxlength="240" value="${esc(t.remarks)}"></label></div>${opts('party')}${opts('product')}
    ${done ? `<label>${L('Reason')}<input name="reason" required minlength="5" maxlength="200" placeholder="${L('Example: plate typed wrongly')}"></label>` : ''}<p class="soft small">${L("Weights, times and driver can't be changed. If those are wrong, void the ticket and weigh again.")}</p><div class="acts"><button type="button" class="btn" id="eback">${svg('back')}${L('Go back')}</button><button class="btn pri">${svg('check')}${L('Save correction')}</button></div></form>`);
  let ty = t.type; const again = () => showTicket(t.id).catch((e) => toast(e.message, true));
  $$('[data-ety]', m).forEach((b) => { b.onclick = () => { ty = b.dataset.ety; $$('[data-ety]', m).forEach((x) => x.setAttribute('aria-pressed', x === b)); }; });
  $('#eback', m).onclick = again;
  $('#ef', m).onsubmit = guard(async (e) => {
    await api('ticket-edit', { id: t.id, product: '', ...values(e.target), type: ty, boxes: $$('[data-box]', m).map((x) => ({ id: +x.dataset.box, product: x.value })) });
    await ticked(e.submitter); toast(L('Ticket corrected'));
    if (page === 'weigh') { const f = $('#work'); if (picked?.id === t.id) clearForm(); await loadOpen(); if (f) loadLists(true).catch(() => {}); } else await go(page);
    await again();
  });
}

// ---------- ringkasan ----------
let days = 14;
const tan = (n) => (n / 1000).toLocaleString('en-MY', { maximumFractionDigits: 1 });
const dm = (t, o = { day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString(LOC, o);
// Carta harian dan senarai teratas, dikongsi dengan halaman Tapak.
const calcBox = (t) => (t.net == null && t.in_weight != null && t.out_weight == null ? `<div class="calc one"><div><span class="soft small">${L('Weighed in')}</span><b class="num">${kg(t.in_weight)} kg</b><span class="small">${L('Waiting for weigh out')}</span></div></div>` : `<div class="calc ${t.cut ? 'four' : ''}"><div><span class="soft small">Gross</span><b class="num">${kg(t.gross)}</b></div><div><span class="soft small">Tare</span><b class="num">${kg(t.tare)}</b></div>${t.cut ? `<div><span class="soft small">${L('Deduction')}</span><b class="num">-${kg(t.cut)}</b></div>` : ''}<div><span class="soft small">Net (kg)</span><b class="num">${kg(t.net)}</b></div></div>`);
function dayChart(s, days) {
  const max = Math.max(...s.days.flatMap((d) => [d.receive, d.dispatch]), 1000) / 1000;
  const mag = 10 ** Math.floor(Math.log10(max / 4)), step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x * 4 >= max), top = step * 4;
  const every = days > 14 ? 5 : days > 7 ? 2 : 1, h = (v) => `height:${v / 1000 / top * 100}%`;
  const list = (rows) => rows.map((r) => `<div class="b"><span class="cut">${esc(TR(r.name))}</span><b class="num">${tan(r.net)} t</b><i style="width:${r.net / (rows[0].net || 1) * 100}%"></i></div>`).join('') || '<p class="empty">' + L('No data yet.') + '</p>';
  return `<section class="card"><div class="head"><h2>${L('Net weight per day (tonnes)')}</h2><div class="key"><span>${L('Received')}</span><span>${L('Dispatched')}</span></div></div>
      <div class="chart"><div class="plot" style="--w:${days * 15}px">${[0, 1, 2, 3, 4].map((i) => `<div class="gl" style="bottom:${i * 25}%"><span class="num">${Number((step * i).toPrecision(3))}</span></div>`).join('')}
      ${s.days.map((d, i) => `<div class="col" tabindex="0" data-i="${i}" aria-label="${dm(d.day)}: ${L('received {0} t, dispatched {1} t', tan(d.receive), tan(d.dispatch))}">${d.receive ? `<i style="${h(d.receive)}"></i>` : '<i style="height:0"></i>'}<i style="${h(d.dispatch)}"></i>${(days - 1 - i) % every ? '' : `<span>${days > 7 ? dm(d.day, { day: 'numeric' }) : dm(d.day)}</span>`}</div>`).join('')}</div></div>
      <details><summary>${L('View as a table')}</summary><table><thead><tr><th>${L('Date')}</th><th class="n">${L('Received (t)')}</th><th class="n">${L('Dispatched (t)')}</th><th class="n">${L('Tickets')}</th></tr></thead><tbody>${[...s.days].reverse().map((d) => `<tr><td>${dm(d.day)}</td><td class="n num">${tan(d.receive)}</td><td class="n num">${tan(d.dispatch)}</td><td class="n num">${d.count}</td></tr>`).join('')}</tbody></table></details></section>
    <div class="two even"><section class="card body"><h2>${L('Top products')}</h2><div class="bars">${list(s.products)}</div></section><section class="card body"><h2>${L('Top companies')}</h2><div class="bars alt">${list(s.parties)}</div></section></div>`;
}
function chartTips(s) {
  $$('.col').forEach((c) => {
    c.onmouseenter = c.onfocus = () => {
      const d = s.days[c.dataset.i], r = c.getBoundingClientRect();
      $('#tip')?.remove();
      document.body.insertAdjacentHTML('beforeend', `<div id="tip"><b>${dm(d.day, { weekday: 'long', day: 'numeric', month: 'short' })}</b><br>${L('Received')} ${tan(d.receive)} t<br>${L('Dispatched')} ${tan(d.dispatch)} t<br>${N(d.count, '1 ticket', '{0} tickets')}</div>`);
      const t = $('#tip');
      t.style.left = Math.max(8, Math.min(innerWidth - t.offsetWidth - 8, r.left + r.width / 2 - t.offsetWidth / 2)) + 'px'; t.style.top = Math.max(8, r.top - 40) + 'px';
    };
    c.onmouseleave = c.onblur = () => $('#tip')?.remove();
  });
}
async function summaryPage() {
  if (rtab === 'detail') return detailReport();
  const s = await api(`summary?days=${days}&at=${encodeURIComponent(at)}`);
  if (page !== 'summary') return;
  const sum = (k) => s.days.reduce((a, d) => a + d[k], 0);
  $('main').innerHTML = `<div class="head"><h1>${L('Reports')}</h1></div>${reportTabs()}<div class="fbar">${pick('days', [7, 14, 30].map((d) => [d, L('Last {0} days', d)]), days, L('Period'))}${atPick()}</div>
    <div class="tiles"><div class="tile t1"><span>${L('Received')}</span><b class="num">${tan(sum('receive'))} t</b><span class="soft small">${L('from suppliers')}</span></div><div class="tile t2"><span>${L('Dispatched')}</span><b class="num">${tan(sum('dispatch'))} t</b><span class="soft small">${L('to customers')}</span></div>
      <div class="tile"><span>${L('Completed tickets')}</span><b class="num">${kg(s.count)}</b><span class="soft small">${L('{0} on site, {1} in the yard', s.inside, s.yard)}</span></div><div class="tile"><span>${L('Average time')}</span><b class="num">${s.minutes == null ? '–' : s.minutes < 60 ? s.minutes + ' min' : L('{0}h {1}m', Math.floor(s.minutes / 60), s.minutes % 60)}</b><span class="soft small">${L('from in to out')}</span></div></div>
    ${dayChart(s, days)}`;
  wireReport(); onPick('days', (v) => { days = +v; go('summary'); }); onAt();
  chartTips(s);
}

// ---------- rekod ----------
let filters, range = 0;
const PERIODS = () => [[0, L('Today')], [6, L('Last {0} days', 7)], [29, L('Last {0} days', 30)], ['x', L('Choose dates')]];
const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE'); };
async function recordsPage() {
  filters ||= { q: '', status: '' };
  if (range !== 'x') { filters.from = dayAgo(range); filters.to = today(); }
  $('main').innerHTML = `<div class="head"><h1>${L('Records')}</h1>${dlMenu([['Excel', 'sheet', '', 1], ['CSV', 'sheet', '', 1], [L('PDF report'), 'file', '']])}</div><section class="card body">
    <form class="filters"><label class="q">${L('Search')}<input name="q" type="search" placeholder="${L('Plate, container, company, DO')}" value="${esc(filters.q)}"></label><label>${L('Period')}${pick('range', PERIODS(), range, L('Period'))}</label><label ${range === 'x' ? '' : 'hidden'}>${L('From')}<input name="from" type="date" required value="${filters.from}"></label><label ${range === 'x' ? '' : 'hidden'}>${L('To')}<input name="to" type="date" required value="${filters.to}"></label>
    <label>Status<select name="status"><option value="">${L('All')}</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${filters.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>${scales.length > 1 ? `<label class="wide">${L('Weighbridge')}${atPick()}</label>` : ''}</form>
    <p class="soft" id="total"></p><table class="rec"><thead><tr><th>${L('Plate')}</th><th>${L('Ticket')}</th><th>${L('Company and product')}</th><th>${L('In')}</th><th>${L('Out')}</th><th class="n">${L('Weight in')}</th><th class="n">${L('Weight out')}</th><th class="n">Net</th><th>Status</th></tr></thead><tbody></tbody></table><button class="btn" id="more" hidden>${svg('plus')}${L('Show more')}</button></section>`;
  let offset = 0, seq = 0;
  const load = async (more) => {
    const my = ++seq;
    if (!more) offset = 0;
    const qs = new URLSearchParams({ ...filters, at });
    const dl = $$('.down a'), csv = '/api/export?' + qs + '&lang=' + lang; dl[0].href = csv + '&format=xlsx'; dl[1].href = csv; dl[2].href = `/api/pdf-report?${new URLSearchParams({ from: filters.from, to: filters.to, at, lang })}`;
    const r = await api(`tickets?${qs}&offset=${offset}`);
    if (my !== seq || page !== 'records') return;
    $('#total').textContent = `${N(r.total, '1 ticket', '{0} tickets')}. ${L('Received {0} kg, dispatched {1} kg.', kg(r.received), kg(r.dispatched))}`;
    const html = r.rows.map((t) => `<tr data-id="${t.id}" tabindex="0"><td><span class="plate">${esc(t.plate)}</span></td><td class="small hide">${esc(t.ticket_no)}</td><td class="hide">${esc(t.party || '–')}<br><span class="soft small">${esc([VEHICLE[t.vehicle], t.product].filter(Boolean).join(', '))}</span></td><td class="small when"><span class="only cut">${esc([VEHICLE[t.vehicle], t.party, t.product].filter(Boolean).join(', '))}</span><span class="soft">${when2(t.in_at)}</span></td><td class="small hide soft">${when2(t.out_at)}</td><td class="n num hide">${kg(t.in_weight)}</td><td class="n num hide">${kg(t.out_weight)}</td><td class="n num net"><b>${t.net == null ? '–' : kg(t.net) + ' kg'}</b></td><td class="st">${tag(t.status)}</td></tr>`).join('');
    const tb = $('.rec tbody');
    if (more) tb.insertAdjacentHTML('beforeend', html); else tb.innerHTML = html || '<tr><td colspan="9" class="empty">' + L('No records match this search.') + '</td></tr>';
    offset += r.rows.length; $('#more').hidden = offset >= r.total;
    $$('tr[data-id]').forEach((tr) => { tr.onclick = () => showTicket(+tr.dataset.id).catch((e) => toast(e.message, true)); tr.onkeydown = (e) => { if (e.key === 'Enter') tr.onclick(); }; });
  };
  onPick('range', (v) => { range = v === 'x' ? 'x' : +v; go('records'); });
  onAt(); if ($('#at')) $('#at').oninput = (e) => e.stopPropagation();
  const f = $('.filters'); let timer;
  f.onsubmit = (e) => e.preventDefault();
  f.oninput = () => { if (!f.checkValidity()) return; filters = values(f); clearTimeout(timer); timer = setTimeout(() => load().catch((e) => toast(e.message, true)), 250); };
  $('#more').onclick = guard(() => load(true));
  await load();
}
// Berat tiket: hasil di kiri, kiraannya di kanan.
function weightBox(t) {
  const line = (k, v, c = '') => `<div class="${c}"><span>${k}</span><b class="num">${v}</b></div>`, big = (k, v, sub = '') => `<div class="wb"><small>${k}</small><b class="num">${v}<i>kg</i></b>${sub && `<span>${sub}</span>`}</div>`;
  if (t.vehicle === 'container') {
    const got = t.boxes.filter((b) => b.net != null), net = Math.round(got.reduce((a, b) => a + b.net, 0) * 1000) / 1000;
    return `<section class="wsum ${got.length ? '' : 'plain'}">${got.length ? big(got.length > 1 ? L('Goods in {0} containers', got.length) : L('Net weight'), kg(net)) : big(L('Last weighing'), kg(t.weighings.at(-1)?.weight), t.boxes.length ? L('Goods weight not known yet') : '')}<div class="wl">${t.truck === undefined ? '' : t.truck != null || t.rig == null ? line(L('Empty prime mover'), t.truck == null ? L('not known yet') : kg(t.truck)) : line(L('Prime mover + chassis'), kg(t.rig))}</div></section>${unitCards(t)}`;
  }
  if (t.net == null) return `<section class="wsum plain">${big(L('Weighed in'), kg(t.in_weight), t.status === 'open' ? L('Waiting for weigh out') : '')}</section>`;
  return `<section class="wsum ${t.type === 'dispatch' ? 'go' : ''}">${big(L('Net weight'), kg(t.net))}<div class="wl">${line(L('Gross'), kg(t.gross))}${line(L('Tare'), '−' + kg(t.tare))}${t.cut ? line(L('Deduction'), '−' + kg(t.cut)) : ''}</div></section>`;
}
const unitCards = (t) => (t.boxes.length ? `<div class="ucards">${t.boxes.map((b) => { const p = [b.empty_w != null && [L('Empty'), kg(b.empty_w)], b.full_w != null && [L('Loaded'), kg(b.full_w)], b.cut && [L('Deduction'), '−' + kg(b.cut)], b.joint != null && b.empty_w == null && b.full_w == null && [jointText(b), kg(b.joint)]].filter(Boolean); return `<div class="ucard"><span class="ui"><img src="${b.kind === 'trailer' ? 'trel' : 'box1'}.webp" alt=""></span><span class="mid"><b class="cut">${esc(b.number)}</b><small>${[STATE[b.state], esc(b.product)].filter(Boolean).join(', ')}</small></span>${b.net != null ? `<b class="num un">${kg(b.net)} kg</b>` : `<span class="tag">${KIND[b.kind]}</span>`}<span class="up num">${p.map(([k, v]) => `<span>${k} <b>${v}</b></span>`).join('') || `<span>${L('No weight yet')}</span>`}</span></div>`; }).join('')}</div>` : '');
// Garis masa: setiap timbangan satu langkah, dengan masa, tempat dan orangnya dalam satu baris.
function timeline(t) {
  const src = (s) => (s === 'manual' || s === 'sim' ? `<span class="tag wait">${SOURCE[s]}</span>` : s === 'tare' ? `<span class="tag info">${SOURCE[s]}</span>` : ''), many = scales.length > 1;
  const step = (i, tone, name, w, s, sub) => `<li class="${tone}"><i>${svg(i)}</i><span class="mid"><b>${name}</b><small>${sub}</small></span><span class="r">${w == null ? '' : `<b class="num">${kg(w)} kg</b>`}${src(s)}</span></li>`, who = (at, by, sc) => [when(at), many && sc, by].filter(Boolean).map((x) => esc(x)).join(', ');
  const list = t.vehicle === 'container' && t.weighings.length ? [...t.weighings.map((w, i) => step('weigh', 'in', L('Weighing {0}', i + 1), w.weight, w.source, `${who(w.at, w.by)}<br>${esc(loadText(t, w))}`)), t.out_at && step('exit', 'out', L('Lorry left'), null, '', when(t.out_at))]
    : [step('left2', 'in', L('Weighed in'), t.in_weight, t.in_source, t.in_source === 'tare' ? L('Not weighed this time. Recorded {0}.', dm(t.tare_at, { dateStyle: 'medium' })) : who(t.in_at, t.in_by, t.in_scale_name)), t.out_at && step('exit', 'out', L('Weighed out'), t.out_weight, t.out_source, t.out_source === 'tare' ? L('Not weighed this time. Recorded {0}.', dm(t.tare_at, { dateStyle: 'medium' })) : who(t.out_at, t.out_by, t.out_scale_name))];
  const mins = t.out_at ? Math.round((t.out_at - t.in_at) / 6e4) : 0;
  return `<section class="sect"><div class="head"><h3>${L('Weighings')}</h3>${mins > 0 ? `<small>${L('{0} on site', mins < 60 ? `${mins} min` : L('{0}h {1}m', Math.floor(mins / 60), mins % 60))}</small>` : ''}</div><ol class="tl">${list.filter(Boolean).join('')}</ol></section>`;
}
function driverFact(t) { // berat pemandu ditunjukkan sekali sahaja, bersama namanya
  const w = [t.in_dw, t.out_dw, ...(t.weighings || []).map((x) => x.dw)].filter((x) => x > 0), n = [...new Set([t.driver, t.out_driver])].filter(Boolean).join(', ');
  return n && `${esc(n)}${w.length && t.driver_known ? ` <small class="nb">${L('{0} kg, taken off', kg(Math.max(...w)))}</small>` : ''}`;
}
async function showTicket(id) {
  const t = await api('ticket?id=' + id), c = t.vehicle === 'container', f = factOf;
  const facts2 = f(L('Company'), esc(t.party)) + f(L('Product'), esc(t.product)) + (c ? '' : f(L('Purpose'), TYPE[t.type])) + f(L('Driver'), driverFact(t)) + orderLines(t, f) + f(L('Deduction'), t.cut && esc(cutText(t))) + f(L('Notes'), esc(t.remarks), 1) + f(L('Void reason'), esc(t.void_reason), 1);
  const m = modal(t.ticket_no, `${weightBox(t)}${t.over_by ? `<p class="note err">${L('{0} kg over the load limit', kg(t.over_by))}</p>` : ''}${t.driver_gap && !(t.driver_known && t.status !== 'open') ? GAP : ''}
    ${facts2 ? `<div class="facts2">${facts2}</div>` : ''}${timeline(t)}${gallery(t)}
    ${t.edits.length ? `<details class="sect"><summary>${N(t.edits.length, '1 correction', '{0} corrections')}</summary><ol class="hist edits">${t.edits.map((x) => `<li><span>${changeRows(x.changes)}<small>${when(x.at)}, ${esc(x.by)}${x.reason ? `. ${esc(x.reason)}` : ''}</small></span></li>`).join('')}</ol></details>` : ''}
    ${acts([(t.status === 'open' ? can.weigh : can.fix && t.status === 'closed') && ['fix', 'fix', L('Correct details')], canCut(t) && ['cut', 'less', L('Deduction')], c && t.status === 'open' && can.fix && t.weighings.length > 1 && ['undo', 'undo', L('Undo last weighing')], can.fix && t.status !== 'void' && ['void', 'ban', L('Void ticket'), { red: 1 }], (can.weigh || can.money) && ['send', 'send', L('Send'), { show: 1 }], ['print', 'print', L('Print slip'), { pri: 1 }]])}`,
  `<span class="mt"><h2 class="plate">${esc(t.plate)}</h2><small>${esc(t.ticket_no)}, ${VEHICLE[t.vehicle]}</small></span>${tag(t.status)}`);
  if ($('#send', m)) $('#send', m).onclick = () => sendSlip(t); photoClicks(m, t); if ($('#cut', m)) $('#cut', m).onclick = () => deductTicket(t);
  if ($('#undo', m)) $('#undo', m).onclick = guard(async () => { await api('undo-weighing', { id }); toast(L('Last weighing undone')); go(page); await showTicket(id); });
  $('#print', m).onclick = () => printSlip(t);
  if ($('#fix', m)) $('#fix', m).onclick = guard(async () => { if (!lists.party.length) await loadLists(true); editTicket(t); });
  if ($('#void', m)) $('#void', m).onclick = () => {
    const v = modal(L('Void {0}', t.ticket_no), '<p>' + L("The ticket stays in the records as voided and isn't counted in totals.") + '</p><form><label>' + L('Reason') + '<input name="reason" minlength="5" maxlength="200" required></label><button class="btn red save">' + svg('ban') + L('Void ticket') + '</button></form>');
    $('form', v).onsubmit = guard(async (e) => { await api('void', { id, ...values(e.target) }); closeModal(); toast(L('Ticket voided')); go(page); });
  };
}
function printSlip(t) {
  $('#slip')?.remove();
  const less = (w) => (t.driver_varies ? (w ? ` (${L('less driver {0} kg', kg(w))})` : L(' (without driver)')) : '');
  const mark = (s) => (s === 'manual' ? ' (manual)' : s === 'sim' ? L(' (SIMULATED)') : s === 'tare' ? L(' (recorded {0})', dm(t.tare_at, { dateStyle: 'medium' })) : '');
  document.body.insertAdjacentHTML('beforeend', `<div id="slip"><div class="h"><div><h1>${esc(t.company)}</h1>${esc(t.address)}</div><div style="text-align:right"><b>${L('WEIGHING SLIP')}</b><br>${esc(t.ticket_no)}${t.status === 'void' ? '<br><b>' + L('VOID') + '</b>' : t.status === 'open' ? '<br><b>' + L('STILL ON SITE') + '</b>' : ''}</div></div>
    <dl><dt>${L('Plate')}</dt><dd><b>${esc(t.plate)}</b></dd><dt>${L('Vehicle')}</dt><dd>${VEHICLE[t.vehicle]}</dd>${t.vehicle === 'container' ? '' : `<dt>${L('Purpose')}</dt><dd>${TYPE[t.type]}</dd>`}<dt>${L('Company')}</dt><dd>${esc(t.party)}</dd><dt>${L('Product')}</dt><dd>${esc(t.product)}</dd><dt>${L('Driver')}</dt><dd>${esc([...new Set([t.driver, t.out_driver])].filter(Boolean).join(', '))}</dd><dt>${L('DO number')}</dt><dd>${esc(t.do_no)}</dd><dt>${L('Notes')}</dt><dd>${esc(t.remarks)}</dd></dl>
    ${t.vehicle === 'container' ? `<table>${t.weighings.map((w, i) => `<tr><td>${i + 1}. ${esc(loadText(t, w))}${less(w.dw)}${mark(w.source)}</td><td>${full(w.at)}</td><td class="n">${kg(w.weight)} kg</td></tr>`).join('')}</table>
    <table><tr><td><b>Unit</b></td><td class="n"><b>${L('Empty')}</b></td><td class="n"><b>${L('Loaded')}</b></td><td class="n"><b>${L('Goods')}</b></td></tr><tr><td>${L('Prime mover')}${t.driver_known ? L(' (without driver)') : ''}</td><td class="n">${kg(t.truck)}</td><td></td><td></td></tr>${t.boxes.map((b) => `<tr><td>${KIND[b.kind]} ${esc(b.number)}</td><td class="n">${kg(b.empty_w)}${b.empty_manual != null ? '*' : ''}</td><td class="n">${kg(b.full_w)}</td><td class="n">${kg(b.net)}</td></tr>${b.cut ? `<tr><td colspan="3">${L('Deduction')}: ${esc(cutText(b))}</td><td class="n">-${kg(b.cut)}</td></tr>` : ''}${b.kind === 'container' && b.joint != null ? `<tr><td colspan="3">${jointText(b)}</td><td class="n">${kg(b.joint)}</td></tr>` : ''}`).join('')}${t.net == null ? '' : `<tr><td colspan="3"><b>${L('GOODS OUT (kg)')}</b></td><td class="n"><b>${kg(t.net)}</b></td></tr>`}</table>` : `<table><tr><td>${L('In')}${less(t.in_dw)}${mark(t.in_source)}</td><td>${full(t.in_at)}</td><td>${esc(t.in_by)}</td><td class="n">${kg(t.in_weight)} kg</td></tr><tr><td>${L('Out')}${less(t.out_dw)}${mark(t.out_source)}</td><td>${full(t.out_at)}</td><td>${esc(t.out_by)}</td><td class="n">${kg(t.out_weight)} kg</td></tr>${t.cut ? `<tr><td colspan="3">${L('Before deduction')}</td><td class="n">${kg(rawOf(t))} kg</td></tr><tr><td colspan="3">${L('Deduction')}: ${esc(cutText(t))}</td><td class="n">-${kg(t.cut)} kg</td></tr>` : ''}<tr><td colspan="3"><b>${L('NET WEIGHT')}</b></td><td class="n"><b>${kg(t.net)} kg</b></td></tr></table>`}
    ${t.edits.length ? `<p>${L('Corrected {0} by {1}', full(t.edits[0].at), esc(t.edits[0].by))}</p>` : ''}<div class="sign"><div>Operator</div><div>${L('Driver')}</div></div></div>`);
  print();
}

// ---------- sejarah tindakan ----------
let hf, hrange = 6;
const HGROUP = { weigh: L('Weighing'), fix: L('Corrections and voids'), lists: L('Lists, orders and yard'), office: L('Prices, invoices and sending'), admin: L('Settings and users') };
const HICON = { weigh: 'weigh', fix: 'fix', lists: 'lists', office: 'invoices', admin: 'settings' };
function logText(r) {
  const d = r.detail, p = r.plate || '', w = d.value != null ? `${kg(d.value)} kg` : '', src = d.source === 'manual' || d.source === 'sim' ? SOURCE[d.source] : '';
  const warn = d.confirmed === true ? L('confirmed after a warning') : '';
  const listed = (add, edit, gone) => (d.remove ? gone : d.add ? add : d.active === true ? L('Shown again: {0}', d.name || d.plate) : d.active === false ? L('Hidden: {0}', d.name || d.plate) : edit);
  const named = (what) => [listed(L('Added to {0}: {1}', what, d.name), d.merge ? L('Merged: {0} into {1}', d.name, d.to) : !d.to ? L('Updated: {0}', d.name) : L('Renamed: {0} to {1}', d.name, d.to), L('Deleted from {0}: {1}', what, d.name)), d.tickets ? countT(d.tickets) : ''];
  const [title, ...more] = {
    weigh_in: () => [L('Weigh in: {0}', p), w, src, warn], weigh_out: () => [L('Weigh out: {0}', p), w, src, warn],
    weigh_once: () => [L('Weighed once: {0}', p), w, src, d.tare != null ? L('empty weight {0} kg', kg(d.tare)) : '', warn], deduct: () => [L('Deduction changed: {0}', d.box || p), [d.kg && `${kg(d.kg)} kg`, d.pct && `${d.pct}%`].filter(Boolean).join(' + '), d.why, d.reason],
    weigh_container: () => [L('Trailer weighing: {0}', p), w, src, (d.units || []).map((u) => u.number).join(' + '), warn],
    finish: () => [L('Lorry left: {0}', p), d.missing?.length ? L('some weights not known') : ''],
    undo_weighing: () => [L('Weighing undone: {0}', p), d.weight != null ? `${kg(d.weight)} kg` : ''], void: () => [L('Ticket voided: {0}', p), d.reason],
    ticket_edit: () => [L('Ticket corrected: {0}', p), d.reason], lorry: () => [listed(L('Lorry added: {0}', d.plate), L('Lorry updated: {0}', d.plate), L('Lorry deleted: {0}', d.plate))],
    party: () => named(L('Companies')), product: () => named(L('Products')),
    driver: () => [d.weight != null ? L('Driver weighed: {0}', d.name || '') : L('Driver updated: {0}', d.name || ''), d.weight != null ? `${kg(d.weight)} kg` : '', d.active === false ? L('Inactive') : ''],
    box: () => [L('Yard unit updated: {0}', d.box), d.removed || (d.empty != null ? `${L('Empty weight')} ${kg(d.empty)} kg` : STATE[d.state])],
    config: () => [L('Settings changed')], login: () => [L('Logged in')], user_add: () => [L('User added: {0}', d.username), ROLE[d.role]?.[0]],
    user_update: () => [L('User updated: {0}', d.name || ''), ROLE[d.role]?.[0], d.password ? L('Password changed') : '', d.active === false ? L('Inactive') : d.active ? L('Active') : ''],
    ...moreLog(d, listed),
  }[r.action]?.() || [r.action];
  return { title, more: [...more, r.ticket_no].filter(Boolean).join(', '), rows: changeRows(d.changes || (r.action === 'deduct' ? { cut: d.cut, net: d.net } : null)) };
}
async function historyTab() {
  hf ||= { q: '', group: '' };
  if (hrange !== 'x') { hf.from = dayAgo(hrange); hf.to = today(); }
  $('#pane').innerHTML = `<section class="card body">
    <form class="filters"><label class="q">${L('Search')}<input name="q" type="search" placeholder="${L('Person, plate, ticket or name')}" value="${esc(hf.q)}"></label><label>${L('Period')}${pick('hrange', PERIODS(), hrange, L('Period'))}</label><label ${hrange === 'x' ? '' : 'hidden'}>${L('From')}<input name="from" type="date" required value="${hf.from}"></label><label ${hrange === 'x' ? '' : 'hidden'}>${L('To')}<input name="to" type="date" required value="${hf.to}"></label>
    <label>${L('Type')}<select name="group"><option value="">${L('All')}</option>${Object.entries(HGROUP).map(([k, v]) => `<option value="${k}" ${hf.group === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></form><p class="soft" id="htotal"></p><div id="log"></div><button class="btn" id="hmore" hidden>${svg('plus')}${L('Show more')}</button></section>`;
  const group = (a) => ({ weigh_in: 'weigh', weigh_once: 'weigh', deduct: 'fix', payment: 'office', weigh_out: 'weigh', weigh_container: 'weigh', finish: 'weigh', ticket_edit: 'fix', void: 'fix', undo_weighing: 'fix', config: 'admin', user_add: 'admin', user_update: 'admin', login: 'admin', scale: 'admin', site: 'admin', photos: 'admin', einvoice: 'admin', barrier: 'admin', api_key: 'admin', price: 'office', invoice: 'office', send: 'office', portal: 'office', export: 'office' }[a] || 'lists');
  let offset = 0, seq = 0, day = '';
  const load = async (more) => {
    const my = ++seq; if (!more) { offset = 0; day = ''; }
    const r = await api(`audit?${new URLSearchParams(hf)}&offset=${offset}`);
    if (my !== seq || !$('#log')) return;
    $('#htotal').textContent = N(r.total, '1 action', '{0} actions');
    const html = r.rows.map((x) => {
      const t = logText(x), g = group(x.action), d = dm(x.at, { weekday: 'long', day: 'numeric', month: 'long' }), head = d === day ? '' : `<h3 class="day">${d}</h3>`; day = d;
      const inner = `<i class="dot g-${g}">${svg(HICON[g])}</i><span class="mid"><b>${esc(t.title)}</b>${t.more ? `<small>${esc(t.more)}</small>` : ''}${t.rows}</span><span class="by"><b>${esc(x.by)}</b><small>${new Date(x.at).toLocaleTimeString(LOC, { hour: 'numeric', minute: '2-digit' })}</small></span>`;
      return head + (x.ticket_no ? `<button class="log" data-tk="${x.ticket_id}">${inner}</button>` : `<div class="log">${inner}</div>`);
    }).join('');
    if (more) $('#log').insertAdjacentHTML('beforeend', html); else $('#log').innerHTML = html || '<p class="empty">' + L('No actions match this search.') + '</p>';
    offset += r.rows.length; $('#hmore').hidden = offset >= r.total;
  };
  $('#log').onclick = (e) => { const b = e.target.closest('[data-tk]'); if (b) showTicket(+b.dataset.tk).catch((x) => toast(x.message, true)); };
  onPick('hrange', (v) => { hrange = v === 'x' ? 'x' : +v; go('settings'); });
  const f = $('.filters'); let timer;
  f.onsubmit = (e) => e.preventDefault();
  f.oninput = () => { if (!f.checkValidity()) return; hf = values(f); clearTimeout(timer); timer = setTimeout(() => load().catch((e) => toast(e.message, true)), 250); };
  $('#hmore').onclick = guard(() => load(true));
  await load();
}

// ---------- tetapan ----------
let tab = 'signal';
const SETS = () => [['signal', L('Weighbridges')], ['slip', L('General')], ['sending', L('Sending')], ['connect', L('Connections')], ['mi', 'MyInvois'], ['hub', L('Head office')], ['backup', 'Backup'], ['users', L('Users')], ['history', L('Activity')]];
async function settingsPage() {
  clearInterval(pageTimer);
  const all = await api('config?scale=' + scaleId), { config: c, protocols } = all;
  if (page !== 'settings') return;
  $('main').innerHTML = `<h1>${L('Settings')}</h1>${tabs('tab', SETS(), tab, 'menu')}${pick('tab', SETS(), tab, L('Settings'), 'menu')}<div id="pane"></div>`;
  onPick('tab', (v) => { tab = v; go('settings'); });
  $$('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; go('settings'); }; });
  await ({ signal: signalTab, slip: generalTab, sending: sendingTab, connect: connectTab, mi: miTab, hub: hubTab, backup: backupTab, users: usersTab, history: historyTab })[tab](c, protocols, all);
}
const inp = (c, k, label, extra = '', hint = '') => `<label>${label}<input name="${k}" value="${esc(c[k])}" ${extra}>${hint && `<small>${hint}</small>`}</label>`;
const NUM = 'type="number" required step="any"';
async function signalTab(c, protocols, all) {
  const sel = (k, label, opts) => `<label>${label}<select name="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(c[k]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  let source = c.source === 'sim' ? 'sim' : 'serial';
  $('#pane').innerHTML = `${scaleHead(all)}<div class="two" data-part="main"><form id="cfg" style="gap:20px"><section class="card body"><h2>${L('Connection')}</h2>
      <div class="grid tight"><button type="button" class="opt" data-s="serial"><span>${L('Real indicator')}<small>${L('Serial or USB cable')}</small></span></button><button type="button" class="opt" data-s="sim"><span>Simulator<small>${L('For training and testing')}</small></span></button></div>
      <div class="body" id="ser"><label>${L('Serial port')}<input name="serialPath" list="ports" value="${esc(c.serialPath)}" placeholder="COM3"><small id="porthint">${L('Looking for ports…')}</small></label><datalist id="ports"></datalist>
        <button type="button" class="btn" id="auto">${svg('find')}${L('Detect settings automatically')}</button><div id="found" aria-live="polite"></div>
        <details><summary>${L('Manual serial settings')}</summary><div class="grid tight">${sel('baudRate', 'Baud rate', [...new Set([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, c.baudRate])].map((x) => [x, x]))}${sel('dataBits', 'Data bits', [[8, 8], [7, 7]])}${sel('parity', 'Parity', [['none', 'None'], ['even', 'Even'], ['odd', 'Odd']])}${sel('stopBits', 'Stop bits', [[1, 1], [2, 2]])}
        <div class="full">${sel('protocol', L('Data format'), protocols.map((p) => [p.key, esc(TR(p.label))]))}</div><label class="full" id="cust">${L('Regex pattern')}<input name="pattern" value="${esc(c.pattern)}"><small>${L('The first group is the weight in kg.')}</small></label>
        ${inp(c, 'pollCommand', L('Data request command'), `placeholder="${L('Blank if automatic')}"`, L('Example: {0}', 'P\\r\\n'))}${inp(c, 'pollMs', L('Request interval (ms)'), NUM)}</div></details></div></section>
    <section class="card body"><h2>${L('When a weight counts as stable')}</h2><div class="grid tight"><label>${L('Stable time (seconds)')}<input name="stableS" ${NUM} value="${c.stableMs / 1000}"><small>${L('The weight stays the same for this long')}</small></label>${inp(c, 'tolerance', L('Tolerance (kg)'), NUM, L('Usually one division, e.g. 10 or 20'))}${inp(c, 'minWeight', L('Minimum weight (kg)'), NUM, L('Anything below this counts as empty'))}${inp(c, 'capacity', L('Capacity (kg)'), NUM, L('Weights above this are rejected'))}</div>
      <details><summary>${L('Advanced')}</summary><label>${L('Signal lost after (seconds)')}<input name="staleS" ${NUM} value="${c.staleMs / 1000}"><small>${L('Longer than the gap between indicator readings')}</small></label></details></section>
    <button class="btn pri save">${svg('check')}${L('Save settings')}</button></form>
    <div class="body"><section class="card body"><div class="head"><h2>${L('Current signal')}</h2><span class="tag" id="link"></span></div><p class="num" style="font-size:2.6rem;font-weight:750;line-height:1.1" id="now"></p><p class="soft small" id="counts"></p><p class="note" id="fmt"></p><details><summary>${L('Raw data')}</summary><div class="body"><pre id="raw"></pre><pre id="hex"></pre></div></details></section><div id="namebox"></div></div></div><div id="gear"></div>`;
  gear(all);
  const f = $('#cfg');
  const sync = () => { press('[data-s]', (b) => b.dataset.s === source); $('#ser').hidden = source !== 'serial'; $('#cust').hidden = f.protocol.value !== 'custom'; };
  $$('[data-s]').forEach((b) => { b.onclick = () => { source = b.dataset.s; sync(); }; });
  f.onchange = sync; sync();
  const save = async (extra = {}) => {
    const { stableS, staleS, ...v } = values(f);
    await api('config', { ...v, scale: scaleId, source, stableMs: stableS * 1000, staleMs: staleS * 1000, ...extra });
    toast(L('Settings saved'));
  };
  f.onsubmit = guard(() => save());
  $('#auto').onclick = guard(async () => {
    const path = f.serialPath.value.trim();
    if (!path) throw new Error(L('Choose a serial port'));
    $('#auto').disabled = true;
    $('#found').innerHTML = '<p class="note" style="display:flex;gap:12px;align-items:center"><span class="spin"></span>' + L('Listening to the indicator at each speed. This usually takes under half a minute.') + '</p>';
    try {
      const r = await api('autodetect', { path, scale: scaleId });
      if (!$('#found')) return;
      if (!r.found) { $('#found').innerHTML = `<p class="note wait">${r.heard ? L("Data received, but the format isn't recognised. Open \"Raw data\" and check the indicator manual.") : L('No data received. Check the cable and set the indicator output to continuous. If the indicator needs a command, fill in "Data request command".')}</p>`; return; }
      const S = r.settings;
      $('#found').innerHTML = `<div class="note ok body"><p><b>${L('Found.')}</b> ${S.baudRate} baud, ${esc(TR(r.label))}.</p><p>${L('The indicator now shows {0}. Is that right?', `<b class="num">${kg(r.weight)} kg</b>`)}</p><div class="acts"><button type="button" class="btn pri" id="use">${svg('check')}${L('Yes, use these settings')}</button></div></div>`;
      $('#use').onclick = guard(async () => { for (const k in S) f[k].value = S[k]; await save({ pollCommand: '' }); f.pollCommand.value = ''; $('#found').innerHTML = ''; });
    } catch (e) { if ($('#found')) $('#found').innerHTML = `<p class="note err">${esc(e.message)}</p>`; } finally { if ($('#auto')) $('#auto').disabled = false; }
  });
  api('ports').then((p) => { if (!$('#ports')) return; $('#ports').innerHTML = p.map((x) => `<option value="${esc(x.path)}">${esc(x.name)}</option>`).join(''); $('#porthint').textContent = p.length ? L('Found: {0}', p.map((x) => x.path).join(', ')) : L('No ports found. Plug in the cable, or type a port name such as COM3.'); if (p.length === 1 && c.source === 'sim') f.serialPath.value = p[0].path; }).catch(() => {});
  const diag = async () => {
    const r = await api('diagnose?scale=' + scaleId).catch(() => null);
    if (!r || !$('#raw')) return;
    const on = live.link?.connected, b = r.detected[0];
    $('#link').className = 'tag ' + (on ? 'ok' : 'err'); $('#link').textContent = on ? L('Connected') : L('Disconnected');
    $('#now').textContent = live.value == null ? '– – –' : kg(live.value) + ' kg';
    $('#counts').textContent = (live.link?.error && TR(live.link.error)) || L('{0} good readings, {1} rejected, {2} reconnects', kg(live.good), kg(live.bad), live.link?.reconnects ?? 0);
    $('#raw').textContent = r.text || L('No data yet'); $('#hex').textContent = r.hex;
    $('#fmt').textContent = b ? `Format: ${TR(b.label)}` : r.text ? L('Format not recognised yet. Check the baud rate and parity.') : L('Waiting for data from the indicator.');
  };
  diag(); pageTimer = setInterval(diag, 1000);
}
