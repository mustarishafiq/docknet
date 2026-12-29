'use strict';
(function (root) {
  // Digit semakan ISO 6346, contoh CSQU3054383
  function isoOk(n) {
    if (!/^[A-Z]{4}\d{7}$/.test(n)) return false;
    let s = 0;
    for (let i = 0; i < 10; i++) {
      let v = n.charCodeAt(i) - 48;
      if (i < 4) { v = n.charCodeAt(i) - 55; v += Math.floor((v - 1) / 10); }
      s += v * 2 ** i;
    }
    return s % 11 % 10 === +n[10];
  }
  if (typeof module === 'object') module.exports = { isoOk }; else root.isoOk = isoOk;
})(typeof window === 'object' ? window : globalThis);
