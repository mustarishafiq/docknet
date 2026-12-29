'use strict';
// Skrin luar untuk pemandu. Kunci berada selepas # supaya ia tidak masuk ke log atau alamat rujukan.
const { L, lang } = makeLang(new URLSearchParams(location.search).get('lang')), el = (id) => document.getElementById(id), key = location.hash.slice(1);
document.documentElement.lang = lang;
const LOOK = { low: ['ok', L('Drive on slowly')], moving: ['wait', L('Stop and wait')], ready: ['wait', L('Stay still, weighing')], locked: ['info', L('Recorded. Drive off slowly')], net: ['err', L('Wait for the operator')], overload: ['err', L('Wait for the operator')], offline: ['err', L('Wait for the operator')] };
let last = 0, src;
function draw(s) {
  let [tone, say] = LOOK[s.status]; if (s.over && s.status === 'locked') [tone, say] = ['err', L('Over the load limit. See the operator')];
  document.body.dataset.s = tone; el('name').textContent = s.company === 'Your Company' ? s.name : `${s.company}, ${s.name}`;
  if (el('say').textContent !== say) { el('say').textContent = say; el('say').className = ''; void el('say').offsetWidth; el('say').className = 'in'; }
  const v = s.value, dim = v == null; el('weight').className = dim ? 'dim' : ''; el('weight').firstChild.textContent = dim ? '– – –' : Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 });
  el('plate').hidden = !s.plate || s.status === 'low'; el('plate').textContent = s.plate;
  const sig = JSON.stringify(s.next), foot = document.querySelector('footer'); foot.hidden = !s.next.length;
  if (foot.dataset.s !== sig) { foot.dataset.s = sig; const li = (cls, no, plate) => { const x = document.createElement('li'); x.className = cls; if (no) { const i = document.createElement('i'); i.textContent = no; x.append(i); } x.append(plate); return x; };
    const group = (list, cap) => (list.length ? [li('cap', '', cap), ...list.map((n) => li(n.status, n.no, n.plate))] : []), called = (n) => n.status === 'called';
    el('next').replaceChildren(...group(s.next.filter(called), L('Come in now')), ...group(s.next.filter((n) => !called(n)), L('Next'))); }
}
function lost(text) { document.body.dataset.s = 'lost'; el('weight').className = 'dim'; el('weight').firstChild.textContent = '– – –'; el('plate').hidden = true; el('say').textContent = text; }
function connect() {
  src?.close(); src = new EventSource('/api/display?key=' + encodeURIComponent(key)); last = Date.now();
  src.onmessage = (e) => { last = Date.now(); draw(JSON.parse(e.data)); };
}
const tick = () => { el('time').textContent = new Date().toLocaleTimeString(lang === 'ms' ? 'ms-MY' : 'en-MY', { hour: 'numeric', minute: '2-digit' }); };
tick(); setInterval(tick, 5000); lost(L('Connecting…')); connect();
setInterval(() => { if (Date.now() - last > 4000) lost(L('Reconnecting…')); if (src.readyState === 2) connect(); }, 5000);
addEventListener('hashchange', () => location.reload());
document.addEventListener('dblclick', () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); });
navigator.wakeLock?.request('screen').catch(() => {});
