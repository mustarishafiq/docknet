'use strict';
// Salinan backup di luar PC ini: folder yang disegerakkan, storan serasi S3, atau WebDAV.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { call } = require('./web');
const MAGIC = Buffer.from('DOCKNET1');

const gzip = require('node:util').promisify(zlib.gzip); // tidak menghentikan bacaan berat semasa memampat
// Kunci diterbitkan sekali bagi setiap kata laluan, supaya beribu-ribu gambar tidak melambatkan bacaan berat.
let mine = null; const opened = new Map();
function keyFor(pass) { if (mine?.pass !== pass) { const salt = crypto.randomBytes(16); mine = { pass, salt, key: crypto.scryptSync(pass, salt, 32) }; } return mine; }
function keyOf(pass, salt) { const id = salt.toString('hex') + pass; if (!opened.has(id)) { if (opened.size > 50) opened.clear(); opened.set(id, crypto.scryptSync(pass, salt, 32)); } return opened.get(id); }
async function pack(data, pass) {
  const z = await gzip(data);
  if (!pass) return z;
  const { salt, key } = keyFor(pass), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(z), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}
function unpack(data, pass) {
  if (!data.subarray(0, 8).equals(MAGIC)) return zlib.gunzipSync(data);
  if (!pass) throw new Error('This backup is encrypted. Enter its password.');
  const d = crypto.createDecipheriv('aes-256-gcm', keyOf(pass, data.subarray(8, 24)), data.subarray(24, 36));
  d.setAuthTag(data.subarray(36, 52));
  try { return zlib.gunzipSync(Buffer.concat([d.update(data.subarray(52)), d.final()])); } catch { throw new Error('The password is wrong or the file is damaged.'); }
}

const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function sign(url, body, { region, id, secret }, now = new Date(), method = 'PUT') {
  const u = new URL(url), date = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = date.slice(0, 8), sum = hash(body);
  const names = 'host;x-amz-content-sha256;x-amz-date', scope = `${day}/${region}/s3/aws4_request`;
  const req = `${method}\n${u.pathname}\n\nhost:${u.host}\nx-amz-content-sha256:${sum}\nx-amz-date:${date}\n\n${names}\n${sum}`;
  const key = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', key).update(`AWS4-HMAC-SHA256\n${date}\n${scope}\n${hash(req)}`).digest('hex');
  return { 'x-amz-date': date, 'x-amz-content-sha256': sum, Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${sig}` };
}
const addressOf = (c, name) => `${c.cloudUrl.replace(/\/+$/, '')}/${[...(c.cloud === 's3' ? [c.cloudBucket] : []), ...c.cloudPath.split('/'), ...name.split('/')].filter(Boolean).map(enc).join('/')}`;
function ask(c, method, url, data) {
  const headers = c.cloud === 's3' ? sign(url, data || '', { region: c.cloudRegion || 'auto', id: c.cloudUser, secret: c.cloudPass }, new Date(), method) : { Authorization: 'Basic ' + Buffer.from(`${c.cloudUser}:${c.cloudPass}`).toString('base64') };
  return call(url, { method, body: data, timeout: 300e3, max: 32 << 20, headers });
}
const refused = (r) => new Error([401, 403].includes(r.status) ? 'The storage rejected the key or password' : r.status === 404 || r.status === 409 ? "The bucket or folder doesn't exist" : `The storage answered ${r.status}`);
const rootOf = (c) => { if (!fs.existsSync(c.cloudFolder)) throw new Error("That folder doesn't exist on this PC"); return c.cloudFolder; };
async function put(c, name, data) {
  if (c.cloud === 'folder') {
    const root = rootOf(c), file = path.join(root, name);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file + '.part', data); await fs.promises.rename(file + '.part', file);
    return;
  }
  const r = await ask(c, 'PUT', addressOf(c, name), data);
  if (!r.ok) throw refused(r);
}
// Simpan 30 salinan rekod terakhir milik DockNet ini sahaja. Storan awan ada peraturan simpanannya sendiri.
function trim(c, id) { if (c.cloud === 'folder') for (const f of fs.readdirSync(c.cloudFolder).filter((x) => new RegExp(`^docknet-${id}-\\d{8}\\.db\\.gz(\\.enc)?$`).test(x)).sort().slice(0, -30)) fs.rmSync(path.join(c.cloudFolder, f)); }
// null jika fail itu tiada di sana
async function get(c, name) {
  if (c.cloud === 'folder') { try { return await fs.promises.readFile(path.join(rootOf(c), name)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
  const r = await ask(c, 'GET', addressOf(c, name));
  if (r.status === 404) return null;
  if (!r.ok) throw refused(r);
  return r.body;
}
// WebDAV perlu folder dibuat dahulu; S3 dan folder biasa tidak.
async function folder(c, name) {
  if (c.cloud !== 'webdav') return;
  const parts = name.split('/');
  for (let i = 1; i <= parts.length; i++) { const r = await ask(c, 'MKCOL', addressOf(c, parts.slice(0, i).join('/'))); if (!r.ok && r.status !== 405) throw refused(r); }
}
// id membezakan DockNet yang berkongsi tempat backup yang sama, contohnya beberapa tapak dalam satu Google Drive
const nameOf = (day, pass, id) => `docknet-${id}-${day}.db.gz${pass ? '.enc' : ''}`;
module.exports = { pack, unpack, sign, put, get, trim, folder, nameOf };
