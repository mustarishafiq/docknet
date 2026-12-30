'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { make, MS } = require('../public/lang');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SAME = new Set(['Slip', 'Yard', 'Net', 'Status', 'Manual', 'Indicator', 'Operator', 'Slip', 'Port']);

test('setiap teks dalam skrin ada terjemahan Melayu', () => {
  const s = ['public/app.js', 'public/site.js', 'public/office.js', 'public/extra.js', 'public/setup.js', 'public/sites.js', 'public/display.js', 'public/counter.js', 'public/kiosk.js', 'public/portal.js', 'src/counter.js', 'src/docs.js', 'src/send.js'].map(read).join('\n'), keys = [];
  for (const m of s.matchAll(/\bL\((?:'((?:[^'\\]|\\.)*)'|("(?:[^"\\]|\\.)*"))/g)) keys.push(m[1] ?? JSON.parse(m[2]));
  for (const m of s.matchAll(/\bN\([^;`]*?'([^']*)', '([^']*)'\)/g)) keys.push(m[1], m[2]);
  assert.ok(keys.length > 250, String(keys.length));
  assert.deepEqual(keys.filter((k) => !MS[k] && !SAME.has(k)), []);
});
test('pemegang nilai sama dalam kedua-dua bahasa', () => {
  const slots = (x) => (x.match(/\{\d\}/g) || []).sort().join();
  assert.deepEqual(Object.entries(MS).filter(([a, b]) => slots(a) !== slots(b)).map(([a]) => a), []);
});
test('setiap mesej server ada terjemahan', () => {
  const { TR } = make('ms'), miss = [];
  const src = read('src/server.js') + read('src/db.js') + read('src/lists.js') + read('src/reader.js');
  const re = /(?:AppError\(\d+, [^,]+, |new Error\(|\['\w+', |need\(.*?, |wrong\(|fail\(|out\.push\(|\? |: )(['`"])([A-Z$][^\n]*?[a-z.)][^\n]*?)\1\)?/g;
  for (const m of src.matchAll(re)) {
    const x = m[2].replace(/\$\{b\.empty_w[^}]*\}/, '').replace(/\$\{[^{}]*\}/g, 'X1');
    if (/\s/.test(x) && !/^(X1; filename|SELECT|INSERT|AND |COM1|Your Company|X1 Check|RM'|Order X1 is for a X1|X1: X1)/.test(x) && TR(x) === x) miss.push(x);
  }
  const more = ['server', 'routes', 'ops', 'office', 'web', 'cloud', 'scale', 'send', 'plate', 'sites', 'hub', 'photos', 'myinvois', 'notes', 'extras', 'accounts', 'books', 'counter', 'kiosk', 'whatsapp', 'xlsx', 'roles'].map((f) => read(`src/${f}.js`)).join('\n');
  for (const m of more.matchAll(/(?:AppError\(\d+, [^,]+, |new Error\(|\['(?:heavy|order|full)', |need\([^\n]*?, |(?:numberIn|optional|oneOf|id)\([^\n]*?, )(?:'([A-Z][^'\n]+)'|"([A-Z][^"\n]+)"|`([A-Z$][^`\n]+)`)[,)\]]/g)) {
    const x = (m[1] || m[2] || m[3]).replace(/\$\{o\.type[^}]*\}/, 'delivery').replace('${text} ', '').replace(/\$\{[^{}]*\}/g, 'X1');
    if (TR(x) === x && !/filename=/.test(x) && !['Offset', 'Status', 'Port', 'Baud rate', 'Data bits', 'Parity', 'Stop bits', 'Weighbridge', 'Pemandu', 'Kontena', 'MyInvois', 'X1: X1', 'Kiosk'].includes(x)) miss.push(x);
  }
  assert.deepEqual(miss, []);
});
test('mesej server dengan nilai diterjemah, nama kekal', () => {
  const { TR } = make('ms');
  assert.equal(TR('Weight for Ali B. Abu changed from 70 kg to 95 kg.'), 'Berat Ali B. Abu berubah daripada 70 kg kepada 95 kg.');
  assert.equal(TR("The weight of AAAA1111111 isn't known yet. The goods weight in BBBB2222222 isn't known yet because its empty weight is missing."), 'Berat AAAA1111111 belum dapat dikira. Berat barang BBBB2222222 belum dapat dikira kerana berat kosongnya belum ada.');
  assert.equal(TR('Capacity must be between 1 and 1000000'), 'Kapasiti mesti antara 1 dan 1000000');
  assert.equal(make().TR('Not found'), 'Not found');
  assert.equal(make(null).lang, 'en');
});
