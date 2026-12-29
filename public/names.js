'use strict';
// Nama yang mungkin ejaan berbeza bagi benda yang sama. Cadangan sahaja; orang yang membuat keputusan.
// Nombor (20 mm / 40 mm) dan huruf tunggal (Gred A / Gred B) mesti sama, kerana itu biasanya memang produk lain.
(function (root) {
  const split = (s) => {
    const words = s.toLowerCase().replace(/\bsendirian berhad\b/g, 'sdn bhd').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => !['sdn', 'bhd', 'berhad'].includes(w));
    return { text: words.join(''), fixed: words.filter((w) => w.length === 1 || /\p{N}/u.test(w)).sort().join('|') };
  };
  function apart(a, b, max) { // jarak Levenshtein, berhenti awal
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (Math.min(...next) > max) return max + 1;
      row = next;
    }
    return row[b.length];
  }
  function alike(x, y) {
    const a = split(x), b = split(y);
    if (!a.text || !b.text) return false;
    if (a.text === b.text) return true;
    if (a.fixed !== b.fixed) return false;
    const n = Math.min(a.text.length, b.text.length), max = n >= 9 ? 2 : n >= 5 ? 1 : 0;
    return max > 0 && apart(a.text, b.text, max) <= max;
  }
  if (typeof module === 'object') module.exports = { alike }; else root.alike = alike;
})(typeof window === 'object' ? window : globalThis);
