'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { make, MS } = require('../public/lang');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SAME = new Set(['Slip', 'Yard', 'Net', 'Status', 'Manual', 'Indicator', 'Operator']);

test('setiap teks dalam skrin ada terjemahan Melayu', () => {
  const s = read('public/app.js'), keys = [];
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
  const re = /(?:AppError\(\d+, [^,]+, |need\(.*?, |wrong\(|fail\(|out\.push\(|\? |: )(['`"])([A-Z$][^\n]*?[a-z.)][^\n]*?)\1\)?/g;
  for (const m of src.matchAll(re)) {
    const x = m[2].replace(/\$\{b\.empty_w[^}]*\}/, '').replace(/\$\{[^{}]*\}/g, 'X1');
    if (/\s/.test(x) && !/^(SELECT|INSERT|AND |COM1|Your Company|X1 Check)/.test(x) && TR(x) === x) miss.push(x);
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
