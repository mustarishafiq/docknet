'use strict';
// Salinan backup di luar PC ini: folder yang disegerakkan, storan serasi S3, atau WebDAV.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { call } = require('./web');
const MAGIC = Buffer.from('DOCKNET1');

const gzip = require('node:util').promisify(zlib.gzip); // tidak menghentikan bacaan berat semasa memampat
async function pack(data, pass) {
  const z = await gzip(data);
  if (!pass) return z;
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(pass, salt, 32), iv);
  const body = Buffer.concat([c.update(z), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}
function unpack(data, pass) {
  if (!data.subarray(0, 8).equals(MAGIC)) return zlib.gunzipSync(data);
  if (!pass) throw new Error('This backup is encrypted. Enter its password.');
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(pass, data.subarray(8, 24), 32), data.subarray(24, 36));
  d.setAuthTag(data.subarray(36, 52));
  try { return zlib.gunzipSync(Buffer.concat([d.update(data.subarray(52)), d.final()])); } catch { throw new Error('The password is wrong or the file is damaged.'); }
}

const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function sign(url, body, { region, id, secret }, now = new Date()) {
  const u = new URL(url), date = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = date.slice(0, 8), sum = hash(body);
  const names = 'host;x-amz-content-sha256;x-amz-date', scope = `${day}/${region}/s3/aws4_request`;
  const req = `PUT\n${u.pathname}\n\nhost:${u.host}\nx-amz-content-sha256:${sum}\nx-amz-date:${date}\n\n${names}\n${sum}`;
  const key = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', key).update(`AWS4-HMAC-SHA256\n${date}\n${scope}\n${hash(req)}`).digest('hex');
  return { 'x-amz-date': date, 'x-amz-content-sha256': sum, Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${sig}` };
}
async function put(c, name, data) {
  if (c.cloud === 'folder') {
    if (!fs.existsSync(c.cloudFolder)) throw new Error("That folder doesn't exist on this PC");
    const file = path.join(c.cloudFolder, name);
    fs.writeFileSync(file + '.part', data); fs.renameSync(file + '.part', file);
    for (const f of fs.readdirSync(c.cloudFolder).filter((x) => /^docknet-\d{8}\.db\.gz(\.enc)?$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(c.cloudFolder, f));
    return;
  }
  const at = [...(c.cloud === 's3' ? [c.cloudBucket] : []), ...c.cloudPath.split('/').filter(Boolean), name].map(enc).join('/'), url = `${c.cloudUrl.replace(/\/+$/, '')}/${at}`;
  const s3 = c.cloud === 's3', r = await call(url, { method: 'PUT', body: data, timeout: 300e3, ...(s3 ? { headers: sign(url, data, { region: c.cloudRegion || 'auto', id: c.cloudUser, secret: c.cloudPass }) } : { headers: { Authorization: 'Basic ' + Buffer.from(`${c.cloudUser}:${c.cloudPass}`).toString('base64') } }) });
  if (!r.ok) throw new Error([401, 403].includes(r.status) ? 'The storage rejected the key or password' : r.status === 404 || r.status === 409 ? "The bucket or folder doesn't exist" : `The storage answered ${r.status}`);
}
const nameOf = (day, pass) => `docknet-${day}.db.gz${pass ? '.enc' : ''}`;
module.exports = { pack, unpack, sign, put, nameOf };
