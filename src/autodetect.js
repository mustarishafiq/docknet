'use strict';
const { detect } = require('./protocols');

const BAUDS = [9600, 4800, 2400, 1200, 19200, 38400, 57600, 115200];
// 7E1/7O1 mempunyai panjang frame yang sama dengan 8N1, dan decoder membuang bit ke-8,
// jadi 8N1 meliputi ketiga-tiganya. 8E1/8O1 hanya dicuba jika ada data yang tidak difahami.
const FRAMES = [[8, 'none'], [8, 'even'], [8, 'odd']];

const pick = (raw) => detect(raw).find((r) => r.good >= 3 && r.good > r.bad * 3 && Math.abs(r.sample) <= 500000);

// listen(settings, done) -> Buffer; berhenti awal apabila done(buffer) benar.
async function autodetect(listen) {
  let heard = 0;
  for (const baudRate of BAUDS) {
    for (const [dataBits, parity] of FRAMES) {
      const settings = { baudRate, dataBits, parity, stopBits: 1 };
      const raw = await listen(settings, (b) => pick(b)?.good >= 5);
      heard += raw.length;
      const hit = pick(raw);
      if (hit) return { found: true, settings: { ...settings, protocol: hit.key }, label: hit.label, weight: hit.sample };
      if (!raw.length) break;
    }
  }
  return { found: false, heard };
}

function serialListener(path, ms = 1500) {
  const { SerialPort } = require('serialport');
  return (settings, done) => new Promise((resolve, reject) => {
    let raw = Buffer.alloc(0), timer;
    const port = new SerialPort({ path, ...settings }, (err) => {
      if (err) return reject(err);
      timer = setTimeout(finish, ms);
    });
    const finish = () => { clearTimeout(timer); port.removeAllListeners('data'); port.isOpen ? port.close(() => resolve(raw)) : resolve(raw); };
    port.on('error', () => {});
    port.on('data', (c) => { raw = Buffer.concat([raw, c]); if (done(raw)) finish(); });
  });
}
module.exports = { autodetect, serialListener };
