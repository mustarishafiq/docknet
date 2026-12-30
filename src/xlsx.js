'use strict';
// Penulis fail Excel (.xlsx) kecil: teks, nombor, tarikh, baris jumlah, tajuk beku dan penapis. Tanpa pakej luar.
const zlib = require('node:zlib');
const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const col = (n) => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// Excel mengira hari sejak 30 Dis 1899, dalam waktu tempatan.
const serial = (ms) => { const d = new Date(ms); return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 864e5; };

// Zip dengan entri yang dimampatkan. Tarikh tetap supaya fail yang sama menghasilkan bait yang sama.
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text), z = zlib.deflateRawSync(raw), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(raw);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}

// Gaya: 0 biasa, 1 kepala, 2 tarikh dan masa, 3 tarikh, 4 nombor, 5 wang, 6 tajuk, 7-9 jumlah (teks, nombor, wang), 10 nota
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="#,##0.###"/></numFmts><fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF153FB0"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF14213A"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF556078"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3EBFF"/></patternFill></fill></fills><borders count="2"><border/><border><top style="thin"><color rgb="FF14213A"/></top></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="11">${[[0, 0, 0, 0], [0, 1, 2, 0], [164, 0, 0, 0], [165, 0, 0, 0], [166, 0, 0, 0], [4, 0, 0, 0], [0, 2, 0, 0], [0, 3, 0, 1], [166, 3, 0, 1], [4, 3, 0, 1], [0, 4, 0, 0]].map(([n, f, l, b]) => `<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>`).join('')}</cellXfs></styleSheet>`;
const KIND = { time: 2, date: 3, num: 4, money: 5 };

// sheets: [{ name, title?, notes?: [..], cols: [{ label, kind?: time|date|num|money, sum? }], rows: [[..]] }]
function sheet({ title, notes = [], cols, rows }) {
  const cell = (v, x, y, s) => {
    if (v == null || v === '') return s >= 7 && s < 10 ? `<c r="${col(x)}${y}" s="${s}"/>` : '';
    const n = s === 2 || s === 3 ? serial(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? `<c r="${col(x)}${y}" s="${s}"><v>${Math.round(n * 1e10) / 1e10}</v></c>` : `<c r="${col(x)}${y}" s="${s === 2 || s === 3 ? 0 : s}" t="inlineStr"><is><t xml:space="preserve">${esc(String(n).slice(0, 32000))}</t></is></c>`;
  };
  const out = []; let y = 0;
  const line = (cells) => { y++; out.push(`<row r="${y}">${cells(y)}</row>`); };
  if (title) { line((r) => cell(title, 0, r, 6)); for (const n of notes) line((r) => cell(n, 0, r, 10)); line(() => ''); }
  line((r) => cols.map((c, i) => cell(c.label, i, r, 1)).join('')); const head = y;
  for (const r of rows) line((n) => cols.map((c, i) => cell(r[i], i, n, KIND[c.kind] || 0)).join(''));
  const last = y;
  if (rows.length && cols.some((c) => c.sum)) { y++; out.push(`<row r="${y}">${cols.map((c, i) => (c.sum ? `<c r="${col(i)}${y}" s="${c.kind === 'money' ? 9 : 8}"><f>SUM(${col(i)}${head + 1}:${col(i)}${last})</f><v>${Math.round(rows.reduce((a, r) => a + (+r[i] || 0), 0) * 1000) / 1000}</v></c>` : cell(i ? '' : c.total || '', i, y, 7))).join('')}</row>`); }
  const wide = cols.map((c, i) => Math.min(44, Math.max(9, String(c.label).length + 4, ...rows.slice(0, 400).map((r) => (c.kind === 'time' ? 17 : c.kind === 'date' ? 11 : String(r[i] ?? '').length + 3)))));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" showGridLines="${title ? 0 : 1}"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${out.join('')}</sheetData>${rows.length ? `<autoFilter ref="A${head}:${col(cols.length - 1)}${last}"/>` : ''}</worksheet>`;
}
function xlsx(sheets) {
  const used = new Set(), names = sheets.map((s) => { let n = String(s.name).replace(/[\\/?*[\]:']/g, ' ').trim().slice(0, 28) || 'Sheet', k = n, i = 2; while (used.has(k.toLowerCase())) k = `${n} ${i++}`; used.add(k.toLowerCase()); return k; });
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006', T = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${T}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${P}/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES], ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
  ]);
}
module.exports = { xlsx, serial, TYPE: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
