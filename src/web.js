'use strict';
// Panggilan keluar ke peranti dan servis yang alamatnya ditetapkan oleh admin. Tiada alamat datang daripada operator.
const net = require('node:net');
const crypto = require('node:crypto');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function digest(header, { user, pass, method, uri }) {
  const get = (k) => new RegExp(`${k}="?([^",]+)"?`, 'i').exec(header)?.[1];
  const realm = get('realm') ?? '', nonce = get('nonce') ?? '', opaque = get('opaque'), qop = /qop="?([^"]*)/i.exec(header)?.[1]?.split(',').map((x) => x.trim()).includes('auth');
  const cnonce = crypto.randomBytes(8).toString('hex'), nc = '00000001';
  const a = md5(`${user}:${realm}:${pass}`), b = md5(`${method}:${uri}`);
  const response = md5(qop ? `${a}:${nonce}:${nc}:${cnonce}:auth:${b}` : `${a}:${nonce}:${b}`);
  return `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"${qop ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : ''}${opaque ? `, opaque="${opaque}"` : ''}`;
}

// Kamera dan relay biasa guna Basic atau Digest. Cuba Basic dahulu hanya jika peranti memintanya.
async function call(url, { method = 'GET', user, pass = '', headers = {}, body, timeout = 6000, max = 8 << 20 } = {}) {
  const u = new URL(url), send = (auth) => fetch(u, { method, body, headers: { ...headers, ...(auth ? { Authorization: auth } : {}) }, signal: AbortSignal.timeout(timeout), redirect: user ? 'manual' : 'follow' });
  let r = await send();
  if (r.status === 401 && user) {
    const want = r.headers.get('www-authenticate') || '';
    await r.body?.cancel();
    r = await send(/digest/i.test(want) ? digest(want, { user, pass, method, uri: u.pathname + u.search }) : 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64'));
  }
  const parts = []; let n = 0;
  for await (const c of r.body || []) { n += c.length; if (n > max) throw new Error('Too much data'); parts.push(c); }
  return { ok: r.ok, status: r.status, wait: Number(r.headers.get('retry-after')) || 0, type: r.headers.get('content-type') || '', body: Buffer.concat(parts) };
}
const reason = (e) => {
  const c = e?.cause?.code || e?.code;
  if (e?.name === 'TimeoutError' || c === 'ETIMEDOUT' || c === 'UND_ERR_CONNECT_TIMEOUT') return 'No answer from the device';
  if (['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET'].includes(c)) return "Can't reach that address";
  return e?.message === 'fetch failed' ? "Can't reach that address" : e?.message || 'Unknown error';
};

// modbus://192.168.1.50:502/1/0/on  -> unit 1, coil 0. Akhiran: on, off atau pulse (hidup sesaat).
const MODBUS = /^modbus:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?\/(\d{1,3})\/(\d{1,5})\/(on|off|pulse)$/i;
function coil(host, port, unit, address, on, timeout) {
  return new Promise((ok, no) => {
    const s = net.connect({ host, port }), done = (e) => { s.destroy(); if (e) no(e); else ok(); };
    s.setTimeout(timeout, () => done(new Error('No answer from the device')));
    s.on('error', done);
    let got = Buffer.alloc(0);
    s.on('connect', () => { const b = Buffer.alloc(12); b.writeUInt16BE(1, 0); b.writeUInt16BE(6, 4); b[6] = unit; b[7] = 5; b.writeUInt16BE(address, 8); b.writeUInt16BE(on ? 0xff00 : 0, 10); s.write(b); });
    s.on('data', (d) => { got = Buffer.concat([got, d]); if (got.length >= 9) done(got[7] & 0x80 ? new Error('The relay rejected the command') : null); });
    s.on('end', () => done(new Error('No answer from the device')));
  });
}
async function relay(line, auth, timeout = 4000) {
  const m = MODBUS.exec(line);
  if (m) {
    const [, host, port, unit, address, act] = m, go = (on) => coil(host, +(port || 502), +unit, +address, on, timeout);
    if (act !== 'pulse') return go(act === 'on');
    await go(true); await new Promise((r) => setTimeout(r, 1000)); return go(false);
  }
  const [, method, url] = /^(?:(GET|POST|PUT)\s+)?(\S+)$/i.exec(line) || [];
  const r = await call(url, { ...auth, method: (method || 'GET').toUpperCase(), timeout, max: 1 << 20 });
  if (!r.ok) throw new Error(`The device answered ${r.status}`);
}
const relayOk = (line) => {
  const m = MODBUS.exec(line);
  if (m) return +m[3] < 256 && +m[4] < 65536 && +(m[2] || 502) < 65536;
  const x = /^(?:(?:GET|POST|PUT)\s+)?(https?:\/\/\S+)$/i.exec(line);
  return !!x && urlOk(x[1]);
};
const urlOk = (s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && !u.username && !u.password; } catch { return false; } };

module.exports = { call, relay, relayOk, urlOk, reason };
