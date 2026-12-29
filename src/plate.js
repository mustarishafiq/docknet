'use strict';
// Nombor plat daripada kamera: sama ada kamera menghantarnya sendiri, atau gambar dihantar kepada pembaca plat.
const { call } = require('./web');
const clean = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const good = (p) => p.length >= 2 && /\d/.test(p) && !/^(UNKNOWN|NOPLATE)/.test(p);

// Kunci yang digunakan oleh kamera dan servis biasa (XML ISAPI, JSON, borang).
const KEYS = 'licensePlate|plateNumber|plate_number|license_plate|PlateNo|plateNo|plate';
function fromText(s) {
  for (const re of [new RegExp(`<(?:\\w+:)?(?:${KEYS})>\\s*([^<]{2,20}?)\\s*<`, 'i'), new RegExp(`"(?:${KEYS})"\\s*:\\s*"([^"]{2,20})"`, 'i'), new RegExp(`(?:^|[&?\\s])(?:${KEYS})=([^&\\s]{2,20})`, 'i')]) {
    const m = re.exec(s); if (!m) continue;
    let v = m[1]; try { v = decodeURIComponent(v); } catch { /* bukan borang */ }
    if (good(clean(v))) return clean(v);
  }
  return null;
}
async function readImage(image, { url, token }) {
  const form = new FormData();
  form.append('upload', new Blob([image], { type: 'image/jpeg' }), 'plate.jpg');
  const r = await call(url, { method: 'POST', body: form, timeout: 15000, max: 2 << 20, headers: token ? { Authorization: /\s/.test(token) ? token : `Token ${token}` } : {} });
  if (!r.ok) throw new Error(`The plate reader answered ${r.status}`);
  let j; try { j = JSON.parse(r.body.toString()); } catch { throw new Error("The plate reader's answer isn't valid"); }
  const list = j.results || j.predictions || [], top = Array.isArray(list) ? [...list].sort((a, b) => (b.score ?? b.confidence ?? 0) - (a.score ?? a.confidence ?? 0))[0] : null;
  const p = clean(top?.plate); return good(p) ? p : top ? null : fromText(r.body.toString());
}
// Satu aksara berbeza, tertinggal atau berlebih.
function near(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
  return x - i <= 1 && y - i <= 1;
}
module.exports = { fromText, readImage, near, clean, good };
