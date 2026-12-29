'use strict';
// Uji laluan serial sebenar dengan port maya (Linux/macOS dengan Python 3 sahaja).
const test = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const { Reader } = require('../src/reader');
const { DEFAULTS } = require('../src/db');
const { autodetect, serialListener } = require('../src/autodetect');
const skip = process.platform === 'win32' || spawnSync('python3', ['-V']).status !== 0;

test('baca daripada port serial, termasuk arahan poll', { skip, timeout: 15000 }, async (t) => {
  const py = spawn('python3', ['-u', '-c', `
import pty,os,tty
m,s=pty.openpty(); tty.setraw(s); print(os.ttyname(s))
while True:
    if b'P' in os.read(m,64): os.write(m,b'ST,GS,+  12340kg\\r\\n')
`]);
  const r = new Reader();
  t.after(() => { r.stop(); py.kill(); });
  const serialPath = await new Promise((ok) => py.stdout.once('data', (d) => ok(String(d).trim())));
  const got = new Promise((ok) => r.on('reading', ok));
  r.start({ ...DEFAULTS, source: 'serial', serialPath, pollCommand: 'P\\r\\n', pollMs: 100 });
  assert.equal((await got).value, 12340);
});

test('autodetect melalui port serial, dan port dilepaskan selepas itu', { skip, timeout: 15000 }, async (t) => {
  const py = spawn('python3', ['-u', '-c', `
import pty,os,tty,time
m,s=pty.openpty(); tty.setraw(s); print(os.ttyname(s))
while True:
    os.write(m,b'ST,GS,+  18760kg\\r\\n'); time.sleep(0.05)
`]);
  const r = new Reader();
  t.after(() => { r.stop(); py.kill(); });
  const serialPath = await new Promise((ok) => py.stdout.once('data', (d) => ok(String(d).trim())));
  const hit = await autodetect(serialListener(serialPath));
  assert.deepEqual([hit.found, hit.settings.protocol, hit.weight], [true, 'ascii', 18760]);
  const got = new Promise((ok) => r.on('reading', ok));
  r.start({ ...DEFAULTS, source: 'serial', serialPath, ...hit.settings });
  assert.equal((await got).value, 18760);
  await assert.rejects(autodetect(serialListener('/dev/tiada')));
});
