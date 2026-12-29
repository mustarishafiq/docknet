'use strict';
const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await sleep(30); } throw new Error('timeout'); };

test('aliran penuh melalui indicator TCP yang terpotong-potong dan terputus', async (t) => {
  let weight = 0; const socks = new Set();
  const ind = net.createServer((s) => {
    socks.add(s); s.on('error', () => {});
    let rest = '';
    const timer = setInterval(() => {
      rest += `ST,GS,+${String(weight).padStart(7)}kg\r\n`;
      const n = 1 + Math.floor(Math.random() * rest.length); // potong rawak
      s.write(rest.slice(0, n)); rest = rest.slice(n);
    }, 40);
    s.on('close', () => { clearInterval(timer); socks.delete(s); });
  });
  await new Promise((r) => ind.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
  let app = createApp({ dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); ind.close(); for (const s of socks) s.destroy(); fs.rmSync(dir, { recursive: true, force: true }); });

  const client = () => { let ck = ''; return async (url, body) => {
    const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { cookie: ck, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    if (r.headers.get('set-cookie')) ck = r.headers.get('set-cookie').split(';')[0];
    const s = await r.text(); let j = s; try { j = JSON.parse(s); } catch { /* csv */ }
    return { status: r.status, body: j };
  }; };
  const admin = client(), op = client();
  assert.equal((await admin('open')).status, 401);
  assert.equal((await admin('setup', { username: 'boss', name: 'Boss', password: 'rahsia123' })).status, 200);
  assert.equal((await admin('setup', { username: 'evil', name: 'E', password: 'rahsia123' })).status, 403);
  assert.equal((await admin('users', { username: 'ali', name: 'Ali', role: 'operator', password: 'rahsia123' })).status, 200);
  assert.equal((await op('login', { username: 'ali', password: 'salah' })).status, 401);
  assert.equal((await op('login', { username: 'ali', password: 'rahsia123' })).status, 200);
  assert.equal((await op('config', { source: 'tcp' })).status, 403);
  assert.equal((await admin('config', { source: 'tcp', tcpHost: '127.0.0.1', tcpPort: ind.address().port, stableMs: 1000 })).status, 200);

  const ready = (v) => until(() => { const s = app.snapshot(); return s.status === 'ready' && s.value === v; });
  const F = { plate: 'wab 1234', type: 'receive', party: '=HYPERLINK("x")', product: 'Pasir' };

  await until(() => app.snapshot().status === 'low');
  assert.equal((await op('weigh-in', { ...F, seen: 0 })).body.code, 'low');
  weight = 32450; await until(() => app.snapshot().status === 'moving');
  assert.equal((await op('weigh-in', { ...F, seen: 32450 })).body.code, 'moving');
  await ready(32450);
  assert.equal((await op('weigh-in', { ...F, seen: 32440 })).body.code, 'changed');
  assert.equal((await op('weigh-in', { ...F, manual: { weight: 1000, reason: 'cuba-cuba' } })).status, 400);
  const both = await Promise.all([1, 2].map(() => op('weigh-in', { ...F, seen: 32450 }))); // klik dua kali
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const ticket = both.find((r) => r.status === 200).body;
  assert.equal(ticket.plate, 'WAB1234'); assert.equal(ticket.in_weight, 32450);
  assert.equal((await op('weigh-out', { id: ticket.id, seen: 32450 })).body.code, 'locked');

  // Indicator terputus: sambung semula sendiri
  for (const s of socks) s.destroy();
  await until(() => !app.snapshot().link.connected);
  await until(() => app.snapshot().status === 'locked');

  weight = 0; await until(() => app.snapshot().status === 'low');
  weight = 33000; await ready(33000);
  assert.equal((await op('weigh-out', { id: ticket.id, seen: 33000 })).body.code, 'direction');
  weight = 0; await until(() => app.snapshot().status === 'low');
  weight = 12150; await ready(12150);
  const out = await op('weigh-out', { id: ticket.id, seen: 12150 });
  assert.deepEqual([out.body.gross, out.body.tare, out.body.net, out.body.status], [32450, 12150, 20300, 'closed']);

  // Restart: rekod dan kunci kekal
  app.close(); app = createApp({ dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  await until(() => app.snapshot().status === 'locked');
  assert.equal((await op('ticket?id=' + ticket.id)).body.net, 20300);

  const day = new Date().toLocaleDateString('sv-SE');
  const list = (await op(`tickets?from=${day}&to=${day}&q=wab`)).body;
  assert.deepEqual([list.total, list.received], [1, 20300]);
  const sum = (await op('summary?days=7')).body;
  assert.deepEqual([sum.days.length, sum.days[6].receive, sum.products[0].name, sum.count, sum.inside], [7, 20300, 'Pasir', 1, 0]);
  assert.equal((await op('autodetect', { path: 'COM1' })).status, 403);
  const csv = (await op(`export?from=${day}&to=${day}`)).body;
  assert.match(csv, /"'=HYPERLINK/);
  assert.equal((await op('void', { id: ticket.id, reason: 'salah lorry' })).status, 403);
  assert.equal((await admin('void', { id: ticket.id, reason: 'salah lorry' })).body.status, 'void');
  await until(() => app.snapshot().status === 'ready'); // batal melepaskan kunci
  const m = await admin('weigh-in', { ...F, manual: { weight: 15000, reason: 'Indicator rosak' } });
  assert.equal(m.body.in_source, 'manual');
  assert.ok(fs.readdirSync(path.join(dir, 'backup')).length === 1);
});
