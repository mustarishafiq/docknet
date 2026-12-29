'use strict';
// Salinan gambar kamera ke tempat backup, satu demi satu, dan mengambilnya semula jika PC ditukar.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cloud = require('./cloud');
const { reason } = require('./web');
const isImage = (b) => (b[0] === 0xff && b[1] === 0xd8) || b.subarray(1, 4).toString() === 'PNG';

module.exports = ({ store, cfg, closed }) => {
  let busy = null, wait = 0, tries = 0, error = null, back = null;
  const root = path.join(store.dir, 'photos');
  const target = (c) => crypto.createHash('sha256').update(JSON.stringify([c.cloud, c.cloudFolder, c.cloudUrl, c.cloudBucket, c.cloudPath, c.backupPass])).digest('hex').slice(0, 24);
  const dir = () => `docknet-${store.ownId()}-photos`; // setiap DockNet ada folder sendiri dalam tempat yang dikongsi
  const nameOf = (p, c, enc = !!c.backupPass) => `${dir()}/${p.file}${enc ? '.enc' : ''}`;
  const here = async () => { const set = new Set(); for (const m of await fs.promises.readdir(root).catch(() => [])) for (const f of await fs.promises.readdir(path.join(root, m)).catch(() => [])) set.add(`${m}/${f}`); return set; };

  async function copy(now) {
    if (busy || closed() || (!now && wait > Date.now())) return;
    const c = cfg(); if (c.cloud === 'off' || !c.cloudPhotos) return;
    const to = target(c), made = new Set(); busy = 'copy';
    try {
      // Tempat atau kata laluan baharu: semua gambar disalin semula supaya satu kata laluan membuka semuanya.
      if (store.kv('photoDest') !== to) { store.run('UPDATE photos SET copied=NULL'); store.setKv('photoDest', to); }
      for (let list; (list = store.all('SELECT id,file FROM photos WHERE copied IS NULL ORDER BY id LIMIT 200')).length;) {
        for (const p of list) {
          if (closed()) return;
          const n = cfg(); if (!n.cloudPhotos || target(n) !== to) return;
          let raw; try { raw = await fs.promises.readFile(path.join(root, p.file)); } catch (e) { if (e.code !== 'ENOENT') throw e; if (!closed()) store.run('UPDATE photos SET copied=0 WHERE id=?', p.id); continue; }
          const month = `${dir()}/${p.file.split('/')[0]}`; if (!made.has(month)) { await cloud.folder(c, month); made.add(month); }
          await cloud.put(c, nameOf(p, c), c.backupPass ? await cloud.pack(raw, c.backupPass) : raw);
          if (closed()) return;
          store.run('UPDATE photos SET copied=? WHERE id=?', Date.now(), p.id); error = null; tries = 0;
        }
      }
      error = null; tries = 0; wait = 0;
    } catch (e) { error = reason(e); wait = Date.now() + Math.min(36e5, 6e4 * 2 ** tries++); } finally { busy = null; }
  }
  // Ambil semula gambar yang ada dalam rekod tetapi failnya tiada pada PC ini.
  async function restore() {
    if (busy) return;
    busy = 'back'; back = { got: 0, lost: 0, left: 0, error: null, done: false };
    try {
      const have = await here(), want = store.all('SELECT id,file FROM photos ORDER BY id DESC').filter((p) => !have.has(p.file)); back.left = want.length;
      for (const p of want) {
        if (closed()) return;
        const c = cfg(), enc = !!c.backupPass; let raw = await cloud.get(c, nameOf(p, c));
        if (raw && enc) raw = cloud.unpack(raw, c.backupPass);
        if (!raw && enc) raw = await cloud.get(c, nameOf(p, c, false)); // disalin sebelum kata laluan ditetapkan
        if (raw && isImage(raw)) {
          const file = path.join(root, p.file); await fs.promises.mkdir(path.dirname(file), { recursive: true });
          await fs.promises.writeFile(file + '.part', raw); await fs.promises.rename(file + '.part', file); back.got++;
          if (closed()) return;
          store.run('UPDATE photos SET copied=? WHERE id=? AND copied=0', Date.now(), p.id);
        } else back.lost++;
        back.left--;
      }
    } catch (e) { back.error = reason(e); } finally { back.done = true; busy = null; }
  }
  async function status() {
    const n = store.get('SELECT COUNT(*) total, COALESCE(SUM(copied>0),0) copied, COALESCE(SUM(copied IS NULL),0) waiting, MAX(copied) at FROM photos'), have = await here();
    return { ...n, missing: store.all('SELECT file FROM photos').filter((p) => !have.has(p.file)).length, busy, error, back };
  }
  return { copy, restore, status, reset: () => { wait = 0; tries = 0; error = null; } };
};
