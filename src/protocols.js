'use strict';
// Setiap decoder menerima bait mentah (boleh terputus di mana-mana) dan memulangkan
// bacaan lengkap sahaja. Frame yang rosak dikira dalam `bad`, tidak pernah diteka.
// Bacaan: { value (kg), motion, overload, net, raw }

const STX = 0x02, ETX = 0x03, CR = 0x0d, LF = 0x0a;
const MAX_BUFFER = 4096;
const clean = (n) => Math.round(n * 1000) / 1000;

function reading(value, raw, flags = {}) {
  return { value: clean(value), motion: false, overload: false, net: false, raw, ...flags };
}

class Decoder {
  constructor() { this.buf = Buffer.alloc(0); this.good = 0; this.bad = 0; }
  feed(chunk) {
    // Buang bit ke-8: indicator 7E1 yang dibaca sebagai 8N1 masih betul.
    const c = Buffer.from(chunk);
    for (let i = 0; i < c.length; i++) c[i] &= 0x7f;
    this.buf = Buffer.concat([this.buf, c]);
    const out = [];
    this.scan(out);
    if (this.buf.length > MAX_BUFFER) { this.buf = Buffer.alloc(0); this.bad++; }
    this.good += out.length;
    return out;
  }
}

// Baris teks: "ST,GS,+ 12340kg<CR><LF>", "  12340 kg", "<STX>+012340<ETX>" ...
class LineDecoder extends Decoder {
  constructor(parse) { super(); this.parse = parse; this.synced = false; }
  scan(out) {
    let start = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const b = this.buf[i];
      if (b !== CR && b !== LF && b !== STX && b !== ETX) continue;
      const line = this.buf.toString('latin1', start, i).trim();
      start = i + 1;
      // Serpihan pertama mungkin separuh baris ("340kg" daripada "12340kg"): buang.
      if (!this.synced) { this.synced = true; continue; }
      if (!line) continue;
      const r = this.parse(line);
      if (r) out.push(r); else if (r === null) this.bad++;
    }
    this.buf = this.buf.subarray(start);
  }
}

const ASCII = /^(?:(ST|US)[,\s]+)?(?:(GS|NT|TR|G|N|T)[,\s:]+)?([+-]?)\s*(\d+(?:\.\d+)?)\s*(kg|t|lb|g)?$/i;
function parseAscii(line) {
  if (/^OL\b/i.test(line)) return reading(0, line, { overload: true });
  const m = ASCII.exec(line);
  if (!m) return null;
  const [, st, kind = '', sign, num, unit = 'kg'] = m;
  if (/^T/i.test(kind)) return undefined; // baris tare: abaikan
  const factor = { kg: 1, t: 1000 }[unit.toLowerCase()];
  if (!factor) return null;               // lb / g: bukan untuk weighbridge ini
  return reading(Number(num) * factor * (sign === '-' ? -1 : 1), line,
    { motion: /^US$/i.test(st || ''), net: /^N/i.test(kind) });
}

function customParser(pattern) {
  const re = new RegExp(pattern);
  return (line) => {
    const m = re.exec(line);
    const raw = m && (m.groups?.berat ?? m[1]);
    const n = raw == null ? NaN : Number(raw.replace(/\s+/g, ''));
    return raw && Number.isFinite(n) ? reading(n, line) : null;
  };
}

// Yaohua XK3190 berterusan: STX, tanda, 6 digit, titik perpuluhan, XOR (2 aksara), ETX
class YaohuaDecoder extends Decoder {
  scan(out) {
    let i = 0;
    for (;;) {
      const s = this.buf.indexOf(STX, i);
      if (s < 0) { i = this.buf.length; break; }
      i = s;
      if (this.buf.length - i < 12) break;
      const f = this.buf.subarray(i, i + 12);
      const text = f.toString('latin1', 1, 9);
      let x = 0;
      for (let k = 1; k < 9; k++) x ^= f[k];
      const sum = x.toString(16).toUpperCase().padStart(2, '0');
      if (f[11] === ETX && /^[+-]\d{6}[0-4]$/.test(text) && f.toString('latin1', 9, 11).toUpperCase() === sum) {
        const v = Number(text.slice(1, 7)) / 10 ** Number(text[7]);
        out.push(reading(text[0] === '-' ? -v : v, text));
        i += 12;
      } else { this.bad++; i++; }
    }
    this.buf = this.buf.subarray(i);
  }
}

// Format terbalik: "=043210" bermaksud 012340
class ReversedDecoder extends Decoder {
  constructor() { super(); this.synced = false; }
  scan(out) {
    let p;
    while ((p = this.buf.indexOf(0x3d)) >= 0) {
      const part = this.buf.toString('latin1', 0, p).trim();
      this.buf = this.buf.subarray(p + 1);
      if (!this.synced) { this.synced = true; continue; }
      const s = [...part].reverse().join('');
      if (/^[+-]?\d{4,8}(\.\d+)?$|^[+-]?\d+\.\d+$/.test(s)) out.push(reading(Number(s), '=' + part));
      else this.bad++;
    }
  }
}

// Mettler Toledo continuous: STX SWA SWB SWC, 6 berat, 6 tare, CR, [checksum]
class ToledoDecoder extends Decoder {
  scan(out) {
    let i = 0;
    for (;;) {
      const s = this.buf.indexOf(STX, i);
      if (s < 0) { i = this.buf.length; break; }
      i = s;
      if (this.buf.length - i < 18) break; // tunggu bait selepas CR untuk tahu ada checksum
      const f = this.buf.subarray(i, i + 17);
      const after = this.buf[i + 17];
      const hasSum = after !== STX && after !== LF;
      let sum = 0;
      for (const b of f) sum += b;
      const r = f[16] === CR && (!hasSum || after === (-sum & 0x7f)) ? this.decode(f) : null;
      if (r) { out.push(r); i += hasSum ? 18 : 17; } else { this.bad++; i++; }
    }
    this.buf = this.buf.subarray(i);
  }
  decode(f) {
    const [a, b, c] = [f[1], f[2], f[3]];
    const digits = f.toString('latin1', 4, 10);
    if (!(a & 0x20) || !(b & 0x20) || !(c & 0x20)) return null;
    const raw = f.toString('latin1', 1, 16);
    if (b & 0x04) return reading(0, raw, { overload: true });
    if (!/^ *\d+$/.test(digits)) return null;
    const unit = (c & 7) === 2 ? 1000 : (c & 7) === 0 && (b & 0x10) ? 1 : 0;
    if (!unit) return null; // bukan kg / tan
    const v = Number(digits) * 10 ** (2 - (a & 7)) * unit;
    return reading(b & 0x02 ? -v : v, raw, { motion: !!(b & 0x08), net: !!(b & 0x01) });
  }
}

const PROTOCOLS = {
  ascii: { label: 'ASCII text (ST,GS,+12340kg)', make: () => new LineDecoder(parseAscii) },
  yaohua: { label: 'Yaohua XK3190 (STX … ETX, with checksum)', make: () => new YaohuaDecoder() },
  reversed: { label: 'Reversed digits (=043210)', make: () => new ReversedDecoder() },
  toledo: { label: 'Mettler Toledo continuous', make: () => new ToledoDecoder() },
  custom: { label: 'Custom pattern (regex)', make: (cfg) => new LineDecoder(customParser(cfg.pattern)) },
};

const createDecoder = (cfg) => PROTOCOLS[cfg.protocol].make(cfg);

// Cuba semua format pada data mentah yang sama, susun ikut yang paling banyak lulus.
function detect(raw) {
  return Object.entries(PROTOCOLS).filter(([k]) => k !== 'custom').map(([key, p]) => {
    const d = p.make({});
    const got = d.feed(raw);
    return { key, label: p.label, good: d.good, bad: d.bad, sample: got.at(-1)?.value ?? null };
  }).filter((r) => r.good > 0 && r.good > r.bad).sort((a, b) => (b.good - b.bad) - (a.good - a.bad));
}

module.exports = { PROTOCOLS, createDecoder, detect };
