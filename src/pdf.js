'use strict';
// Penulis PDF kecil: teks Helvetica, garis, kotak dan gambar JPEG. Unit dalam point (1/72 inci), asal di atas kiri.
const zlib = require('node:zlib');
const W = {
  n: '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 350 556 350 222 556 333 1000 556 556 333 1000 667 333 1000 350 611 350 350 222 222 333 333 350 556 1000 333 1000 500 333 944 350 500 667 278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 333 400 584 333 333 333 556 537 278 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 584 611 556 556 556 556 500 556 500'.split(' ').map(Number),
  b: '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 350 556 350 278 556 500 1000 556 556 333 1000 667 333 1000 350 611 350 350 278 278 500 500 350 556 1000 333 1000 556 333 944 350 500 667 278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 333 400 584 333 333 333 611 556 278 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 584 611 611 611 611 611 556 611 556'.split(' ').map(Number),
};

// WinAnsi: aksara di luar Latin tidak wujud dalam fon standard PDF.
const EXTRA = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };
const bytes = (s) => Buffer.from([...String(s ?? '')].map((c) => { const n = c.codePointAt(0); return EXTRA[c] ?? (n >= 32 && n < 127 || n >= 160 && n < 256 ? n : 63); }));
const PAPER = { a4: [595.28, 841.89], a5l: [595.28, 419.53] };
const f2 = (n) => String(Math.round(n * 100) / 100);
const rgb = (h) => [1, 3, 5].map((i) => f2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');

class Pdf {
  constructor(paper = 'a4', margin = 40) { [this.w, this.h] = PAPER[paper]; this.m = margin; this.pages = []; this.images = []; this.add(); }
  add() { this.out = []; this.pages.push(this.out); this.y = this.m; return this; }
  width(s, size = 10, bold) { let n = 0; for (const c of bytes(s)) n += W[bold ? 'b' : 'n'][c - 32]; return n * size / 1000; }
  fit(s, max, size, bold) { s = String(s ?? ''); if (this.width(s, size, bold) <= max) return s; while (s && this.width(s + '…', size, bold) > max) s = s.slice(0, -1); return s.trimEnd() + '…'; }
  text(s, x, y, { size = 10, bold, color = '#14213a', align, max } = {}) {
    if (max) s = this.fit(s, max, size, bold);
    if (align === 'right') x -= this.width(s, size, bold); else if (align === 'center') x -= this.width(s, size, bold) / 2;
    const t = bytes(s).toString('latin1').replace(/[\\()]/g, '\\$&');
    this.out.push(`BT ${rgb(color)} rg /${bold ? 'B' : 'N'} ${size} Tf ${f2(x)} ${f2(this.h - y)} Td (${t}) Tj ET`); return this;
  }
  lines(s, max, size, bold) {
    const out = [];
    for (const para of String(s ?? '').split('\n')) { let cur = ''; for (const w of para.split(/\s+/)) { const next = cur ? cur + ' ' + w : w; if (cur && this.width(next, size, bold) > max) { out.push(cur); cur = w; } else cur = next; } out.push(cur); }
    return out.filter((x, i) => x || i);
  }
  para(s, x, max, o = {}) { const size = o.size || 10; for (const l of this.lines(s, max, size, o.bold)) { this.text(l, x, this.y + size, { ...o, max }); this.y += size * 1.35; } return this; }
  rect(x, y, w, h, color) { this.out.push(`${rgb(color)} rg ${f2(x)} ${f2(this.h - y - h)} ${f2(w)} ${f2(h)} re f`); return this; }
  line(x1, y1, x2, y2, color = '#c9d1de', width = 0.7) { this.out.push(`${rgb(color)} RG ${width} w ${f2(x1)} ${f2(this.h - y1)} m ${f2(x2)} ${f2(this.h - y2)} l S`); return this; }
  // Saiz JPEG dibaca daripada penanda SOF.
  image(buf, x, y, maxW, maxH) {
    let i = 2, size = null;
    while (i < buf.length - 9 && buf[i] === 0xff) { const k = buf[i + 1]; if (k >= 0xc0 && k <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(k)) { size = [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5), buf[i + 9]]; break; } i += 2 + buf.readUInt16BE(i + 2); }
    if (!size || size[2] === 4) return 0;
    const k = Math.min(maxW / size[0], maxH / size[1]), w = size[0] * k, h = size[1] * k;
    this.images.push({ buf, size }); this.out.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(this.h - y - h)} cm /I${this.images.length} Do Q`);
    return h;
  }
  // cols: [{ label, w, align, get, bold }]. Kepala jadual diulang pada halaman baharu.
  table(cols, rows, { size = 9, bottom = 56 } = {}) {
    const total = cols.reduce((a, c) => a + c.w, 0), room = this.w - 2 * this.m, gap = 5; let x = this.m;
    const at = cols.map((c) => { const o = { x, w: c.w / total * room }; x += o.w; return o; }), high = size * 2;
    const row = (vals, o) => { cols.forEach((c, i) => this.text(vals[i], c.align === 'right' ? at[i].x + at[i].w - gap : at[i].x + gap, this.y + size * 1.35, { size, align: c.align, max: at[i].w - 2 * gap, ...o, bold: o.bold || c.bold })); this.y += high; };
    const head = () => { this.rect(this.m, this.y, room, high, '#e3ebff'); row(cols.map((c) => c.label), { bold: true, color: '#153fb0' }); };
    if (this.y + 3 * high > this.h - bottom) this.add();
    head();
    for (const r of rows) { if (this.y + high > this.h - bottom) { this.add(); head(); } row(cols.map((c) => c.get(r)), {}); this.line(this.m, this.y, this.w - this.m, this.y, '#dfe5ee', 0.5); }
    return this;
  }
  end(foot) {
    const objs = [], put = (head, data) => { objs.push([head, data]); return objs.length; };
    if (foot) this.pages.forEach((p, i) => { this.out = p; this.text(foot(i + 1, this.pages.length), this.m, this.h - 24, { size: 8, color: '#556078' }); });
    put('<</Type/Catalog/Pages 2 0 R>>'); put(''); // Pages diisi kemudian
    const N = put('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'), B = put('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
    const img = this.images.map(({ buf, size }) => put(`<</Type/XObject/Subtype/Image/Width ${size[0]}/Height ${size[1]}/ColorSpace/${size[2] === 1 ? 'DeviceGray' : 'DeviceRGB'}/BitsPerComponent 8/Filter/DCTDecode/Length ${buf.length}>>`, buf));
    const kids = this.pages.map((p) => { const z = zlib.deflateSync(Buffer.from(p.join('\n'), 'latin1')), c = put(`<</Filter/FlateDecode/Length ${z.length}>>`, z); return put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${this.w} ${this.h}]/Contents ${c} 0 R/Resources<</Font<</N ${N} 0 R/B ${B} 0 R>>/XObject<<${img.map((n, i) => `/I${i + 1} ${n} 0 R`).join('')}>>>>>>`); });
    objs[1][0] = `<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>`;
    const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')], off = []; let n = parts[0].length;
    const push = (b) => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(b); n += b.length; };
    objs.forEach(([head, data], i) => { off.push(n); push(`${i + 1} 0 obj\n${head}`); if (data) { push('\nstream\n'); push(data); push('\nendstream'); } push('\nendobj\n'); });
    const at = n; push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`);
    return Buffer.concat(parts);
  }
}
module.exports = { Pdf };
