'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { solve } = require('../src/solver');
const { isoOk } = require('../public/iso');
const { Store } = require('../src/db');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbc-')); const s = new Store(d); t.after(() => { s.db.close(); fs.rmSync(d, { recursive: true, force: true }); }); return s; };
const U = { name: 'Ali', username: 'ali' };
const e = (number) => ({ kind: 'container', number, state: 'empty', size: '20 kaki', product: '' });
const f = (number, product = 'Baja') => ({ kind: 'container', number, state: 'full', size: '', product });
const go = (s, id, weight, units, plate = 'WAB1', opt = {}) => s.weighContainer({ id, plate, party: 'Ladang', driver: '', do_no: '', remarks: '', product: '', units }, { value: weight, source: 'serial' }, U, { limit: 100, ...opt });
const box = (s, n) => s.get('SELECT * FROM boxes WHERE number=? ORDER BY id DESC', n);
const code = (c) => (x) => x.code === c;

test('solver: hanya jawab apa yang boleh dibuktikan', () => {
  const E1 = { box: 1, state: 'empty' }, E2 = { box: 2, state: 'empty' }, F1 = { box: 1, state: 'full' };
  let s = solve([{ truck: 1, weight: 18700, units: [E1, E2] }, { truck: 1, weight: 16400, units: [E2] }, { truck: 1, weight: 14000, units: [] }]);
  assert.deepEqual([s.truck(1), s.box(1, 'empty'), s.box(2, 'empty')], [14000, 2300, 2400]);
  s = solve([{ truck: 1, weight: 18700, units: [E1, E2] }, { truck: 1, weight: 14000, units: [] }]);
  assert.deepEqual([s.truck(1), s.box(1, 'empty'), s.box(2, 'empty')], [14000, null, null]);
  s = solve([{ truck: 1, weight: 36000, units: [F1] }, { truck: 1, weight: 16300, units: [E1] }]); // isi dikosongkan di atas lori
  assert.deepEqual([s.truck(1), s.box(1, 'full'), s.goods(1)], [null, null, 19700]);
  s = solve([{ truck: 1, weight: 16300, units: [E1] }, { truck: 1, weight: 14000, units: [] }, { truck: 1, weight: 16810, units: [E1] }]);
  assert.equal(s.residual, 510);
});
test('digit semakan ISO 6346', () => {
  assert.ok(isoOk('CSQU3054383')); assert.ok(!isoOk('CSQU3054384')); assert.ok(!isoOk('ABC1'));
});

test('dua kontena kosong ditinggalkan, diisi, kemudian diambil: berat barang setiap satu', (t) => {
  const s = tmp(t);
  const a = go(s, null, 18700, [e('AAAA1111111'), e('BBBB2222222')]);
  go(s, a.id, 16400, [e('BBBB2222222')]);
  assert.equal(box(s, 'AAAA1111111').status, 'yard');
  go(s, a.id, 14000, []);
  const done = s.finish(a.id, U);
  assert.deepEqual([done.status, done.tare, done.net], ['closed', 14000, null]);
  assert.deepEqual(['AAAA1111111', 'BBBB2222222'].map((n) => [box(s, n).empty_w, box(s, n).status]), [[2300, 'yard'], [2400, 'yard']]);

  // Lori lain dengan berat kosong berbeza mengambil kedua-duanya satu demi satu
  assert.throws(() => go(s, null, 30000, [f('AAAA1111111')], 'JQK2'), code('in_yard'));
  const b = go(s, null, 13500, [], 'JQK2');
  go(s, b.id, 13500 + 21300, [f('AAAA1111111')], 'JQK2');
  assert.throws(() => go(s, b.id, 34000, [f('AAAA1111111'), f('BBBB2222222')], 'JQK2'), code('impossible'));
  assert.equal(box(s, 'BBBB2222222').status, 'yard'); // ralat tidak meninggalkan kesan
  go(s, b.id, 13500 + 21300 + 24400, [f('AAAA1111111'), f('BBBB2222222', 'Urea')], 'JQK2');
  const out = s.finish(b.id, U);
  assert.deepEqual(out.boxes.map((x) => [x.net, x.type, x.status]), [[19000, 'dispatch', 'out'], [22000, 'dispatch', 'out']]);
  assert.equal(out.net, 41000);
  const sum = s.summary(7, true);
  assert.deepEqual([sum.days[6].dispatch, sum.days[6].receive, sum.count, sum.yard], [41000, 0, 2, 0]);
  const r = s.search({ from: 0, to: Date.now() + 1e6, q: 'BBBB' });
  assert.deepEqual([r.total, r.dispatched], [2, 41000]);

  // Kontena yang sama boleh datang semula sebagai kitaran baharu
  const again = go(s, null, 16300, [e('AAAA1111111')], 'X99');
  assert.notEqual(again.boxes[0].id, a.boxes[0].id);
  assert.throws(() => s.voidTicket(b.id, 'salah rekod', U), code('used'));
  s.voidTicket(again.id, 'salah rekod', U);
  // Lawatan pertama tidak boleh dibatalkan selagi lawatan kedua bergantung padanya
  assert.throws(() => s.voidTicket(a.id, 'salah', U), code('used'));
  s.voidTicket(b.id, 'salah rekod', U);
  assert.deepEqual({ ...s.get('SELECT status,empty_w,full_w,net FROM boxes WHERE id=?', a.boxes[0].id) }, { status: 'yard', empty_w: 2300, full_w: null, net: null });
});

test('kontena berisi masuk, dikosongkan di yard, keluar kosong', (t) => {
  const s = tmp(t);
  const a = go(s, null, 34000, [f('CCCC3333333')]);
  go(s, a.id, 14000, []); s.finish(a.id, U);
  s.updateBox(box(s, 'CCCC3333333').id, { state: 'empty', product: 'Resin', party: 'Kilang' }, U);
  assert.equal(box(s, 'CCCC3333333').state, 'empty');
  const b = go(s, null, 13800, [], 'K1');
  go(s, b.id, 16100, [e('CCCC3333333')], 'K1'); s.finish(b.id, U);
  assert.deepEqual([box(s, 'CCCC3333333').net, box(s, 'CCCC3333333').type], [17700, 'receive']);
});

test('timbangan tidak cukup: beri amaran, berat kosong manual melengkapkan', (t) => {
  const s = tmp(t);
  const a = go(s, null, 18700, [e('DDDD4444444'), e('EEEE5555555')]);
  go(s, a.id, 14000, []);
  assert.throws(() => s.finish(a.id, U), code('incomplete'));
  s.finish(a.id, U, true);
  const b = go(s, null, 14000, [], 'K2');
  go(s, b.id, 35300, [f('DDDD4444444')], 'K2');
  assert.throws(() => s.finish(b.id, U), code('incomplete'));
  s.finish(b.id, U, true);
  assert.equal(s.ticket(b.id).net, null);
  s.updateBox(box(s, 'DDDD4444444').id, { empty: 2300 }, U);
  assert.equal(s.ticket(b.id).net, 19000);
});

test('batal timbangan terakhir memulihkan yard, dan amaran bila berat bercanggah', (t) => {
  const s = tmp(t);
  const a = go(s, null, 16300, [e('FFFF6666666')]);
  assert.throws(() => s.undoWeighing(a.id, U), code('first'));
  go(s, a.id, 14000, []);
  assert.equal(box(s, 'FFFF6666666').status, 'yard');
  assert.equal(s.undoWeighing(a.id, U).weighings.length, 1);
  assert.deepEqual([box(s, 'FFFF6666666').status, box(s, 'FFFF6666666').empty_w], ['truck', null]);
  go(s, a.id, 14000, []);
  assert.throws(() => go(s, a.id, 14600, []), code('check'));
  go(s, a.id, 14600, [], 'WAB1', { confirm: true });
  const c = go(s, null, 14000, [], 'K3');
  go(s, c.id, 16300, [e('FFFF6666666')], 'K3');
  assert.throws(() => go(s, a.id, 17000, [e('FFFF6666666')]), code('on_other'));
});

test('database lama dinaik taraf tanpa hilang rekod', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wbm-'));
  let s = new Store(d);
  s.weighIn({ vehicle: 'lori', type: 'receive', plate: 'OLD1', party: '', product: '', driver: '', do_no: '', remarks: '' }, { value: 9000, source: 'serial' }, U);
  s.db.close();
  const db = new DatabaseSync(path.join(d, 'weighbridge.db'));
  db.exec('ALTER TABLE tickets DROP COLUMN vehicle; DROP TABLE weighing_units; DROP TABLE weighings; DROP TABLE boxes'); db.close();
  s = new Store(d);
  t.after(() => { s.db.close(); fs.rmSync(d, { recursive: true, force: true }); });
  assert.deepEqual([s.ticket(1).vehicle, s.ticket(1).in_weight], ['lori', 9000]);
});

const tr = (number, state = 'empty') => ({ kind: 'trailer', number, state, size: '', product: '' });

test('kepala keluar sahaja: badan + kontena ditinggalkan, kepala lain mengambilnya berisi', (t) => {
  const s = tmp(t);
  const a = go(s, null, 16300, [tr('T1'), e('GGGG7777777')], 'P1'); // kepala 8000, badan 6000, kontena 2300
  go(s, a.id, 8000, [], 'P1');
  s.finish(a.id, U); // jumlah badan + kontena diketahui, jadi tiada amaran
  assert.deepEqual([s.ticket(a.id).tare, box(s, 'GGGG7777777').empty_w, box(s, 'GGGG7777777').joint, box(s, 'T1').status], [8000, null, 8300, 'yard']);
  const b = go(s, null, 7500, [], 'P2');
  go(s, b.id, 7500 + 6000 + 2300 + 20000, [tr('T1'), f('GGGG7777777')], 'P2');
  const out = s.finish(b.id, U);
  assert.deepEqual([out.net, out.truck, box(s, 'GGGG7777777').type], [20000, 7500, 'dispatch']);
  assert.equal(s.summary(7, true).days[6].dispatch, 20000);
});
test('barang terus dalam badan (tiada kontena)', (t) => {
  const s = tmp(t);
  const a = go(s, null, 14000, [tr('T2')], 'P1');
  go(s, a.id, 8000, [], 'P1'); s.finish(a.id, U);
  assert.equal(box(s, 'T2').empty_w, 6000);
  const b = go(s, null, 7500, [], 'P2');
  go(s, b.id, 38500, [tr('T2', 'full')], 'P2'); s.finish(b.id, U);
  assert.equal(box(s, 'T2').net, 25000);
});
test('kontena ditukar badan: badan pertama ditimbang kemudian melengkapkan berat barang', (t) => {
  const s = tmp(t);
  const a = go(s, null, 16300, [tr('T1'), e('HHHH8888888')], 'P1');
  go(s, a.id, 8000, [], 'P1'); s.finish(a.id, U);
  const b = go(s, null, 13000, [tr('T9')], 'P2'); // badan lain mengambil kontena
  go(s, b.id, 35300, [tr('T9'), f('HHHH8888888')], 'P2');
  assert.throws(() => s.finish(b.id, U), code('incomplete'));
  s.finish(b.id, U, true);
  assert.equal(s.ticket(b.id).net, null);
  const c = go(s, null, 7000, [], 'P3');
  go(s, c.id, 13000, [tr('T1')], 'P3'); // T1 = 6000, jadi kontena kosong 2300
  s.finish(c.id, U);
  assert.equal(s.ticket(b.id).net, 20000);
  go(s, null, 7000, [], 'P4'); // rekod yang sudah keluar tidak berubah lagi
  assert.equal(s.ticket(b.id).net, 20000);
});
test('pratonton tidak menyimpan apa-apa', (t) => {
  const s = tmp(t);
  const p = s.preview({ id: null, plate: 'Z1', party: '', driver: '', do_no: '', remarks: '', product: '', units: [tr('T5')] }, { value: 14000, source: 'serial' }, U);
  assert.equal(p.boxes[0].number, 'T5');
  assert.deepEqual(['tickets', 'boxes', 'weighings', 'counters', 'audit'].map((x) => s.get(`SELECT COUNT(*) n FROM ${x}`).n), [0, 0, 0, 0, 0]);
});
test('pickup oleh lori lain, lori sama datang semula, atau lori sama yang menunggu', (t) => {
  for (const [who, waits] of [['LORIB', false], ['LORIA', false], ['LORIA', true]]) {
    const s = tmp(t);
    const a = go(s, null, 16300, [tr('T1'), e('KKKK1231231')], 'LORIA');
    go(s, a.id, 8000, [], 'LORIA'); // kepala sahaja
    let id = a.id, head = 8000;
    if (!waits) { s.finish(a.id, U); head = 8150; id = go(s, null, head, [], who).id; } // minyak diesel berbeza: berat kepala diukur semula
    go(s, id, head + 8300 + 21000, [tr('T1'), f('KKKK1231231')], who);
    const out = s.finish(id, U), k = box(s, 'KKKK1231231');
    assert.deepEqual([out.net, out.truck, k.status, k.in_ticket, k.out_ticket], [21000, head, 'out', a.id, id]);
    assert.equal(s.summary(7, true).days[6].dispatch, 21000);
  }
});
