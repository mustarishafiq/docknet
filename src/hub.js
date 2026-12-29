'use strict';
// Penghantar ke ibu pejabat. Kegagalan sambungan tidak pernah menyentuh kerja menimbang.
const { call, reason } = require('./web');
const EVERY = 5000;

module.exports = ({ store, units, cfg, closed, every = EVERY }) => {
  let next = 0, busy = false, tries = 0, at = null, error = null, lists = null, listsAt = 0;
  const live = () => [...units.values()].map((u) => { const s = u.snapshot(); return { name: [u.row.name, u.row.site].filter(Boolean).join(', '), status: s.status, value: s.value }; });
  const body = () => { const rows = store.hubRows(), waiting = store.hubWaiting(); return { v: 1, install: store.install(), reset: !!store.kv('hub_reset'), sim: [...units.values()].every((u) => u.config.source === 'sim'), waiting: Math.max(0, waiting - rows.length), lists: store.kv('hub_lists') || '', scales: live(), rows }; };
  async function push() {
    const c = cfg(), b = body(); let more = null;
    if (c.hubRole === 'head') store.hubTakeRows(store.selfSite(), b);
    else {
      const r = await call(`${c.hubUrl.replace(/\/+$/, '')}/api/hub`, { method: 'POST', body: JSON.stringify(b), timeout: 30e3, max: 16 << 20, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.hubKey}` } });
      let out = null; try { out = JSON.parse(r.body.toString()); } catch { /* bukan DockNet */ }
      if (!r.ok) throw new Error(r.status === 404 ? 'That address is not a DockNet head office' : (out?.code && out.error) || (r.status === 401 ? 'The head office rejected the key' : `The head office answered ${r.status}`));
      if (!out?.hub) throw new Error('That address is not a DockNet head office');
      more = out.lists;
    }
    if (closed() || cfg().hubUrl !== c.hubUrl || cfg().hubKey !== c.hubKey || cfg().hubRole !== c.hubRole) return false;
    store.hubSent(b.rows, b.reset);
    if (more) store.hubTake(more);
    return store.hubWaiting() > 0;
  }
  async function tick() {
    if (busy || closed() || next > Date.now()) return;
    const c = cfg(); if (c.hubRole === 'off' || (c.hubRole === 'site' && (!c.hubUrl || !c.hubKey))) return;
    busy = true;
    try { const more = await push(); at = Date.now(); error = null; tries = 0; next = more ? 0 : Date.now() + every; } catch (e) { error = reason(e); next = Date.now() + Math.min(6e4, every * 2 ** tries++); } finally { busy = false; }
  }
  // Senarai untuk tapak, dibina paling kerap setiap 10 saat.
  const listsFor = (ver) => { if (!cfg().hubLists) return ver ? { ver: '', off: true } : null; if (!lists || Date.now() - listsAt > 10e3) { lists = store.hubLists(); listsAt = Date.now(); } return lists.ver === ver ? null : lists; };
  return { tick, listsFor, now: () => { next = 0; tries = 0; lists = null; error = null; }, status: () => ({ at, error, waiting: store.hubWaiting() }) };
};
