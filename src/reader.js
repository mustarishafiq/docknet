'use strict';
const net = require('node:net');
const { EventEmitter } = require('node:events');
const { createDecoder } = require('./protocols');

const unescape = (s) => s.replace(/\\r/g, '\r').replace(/\\n/g, '\n')
  .replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

// Simulator menghantar bait ASCII sebenar supaya melalui decoder dan logik stabil yang sama.
class Simulator extends EventEmitter {
  constructor() { super(); this.target = 0; this.now = 0; }
  start() { this.timer = setInterval(() => this.tick(), 100); }
  tick() {
    const diff = this.target - this.now;
    const moving = Math.abs(diff) > 15;
    this.now = moving ? this.now + diff * 0.12 : this.target;
    const v = Math.max(0, Math.round((this.now + (moving ? (Math.random() - 0.5) * 300 : 0)) / 10) * 10);
    this.emit('data', Buffer.from(`${moving ? 'US' : 'ST'},GS,+${String(v).padStart(7)}kg\r\n`));
  }
  destroy() { clearInterval(this.timer); }
}

class Reader extends EventEmitter {
  constructor() {
    super();
    this.simTarget = 0; this.attempt = 0; this.gen = 0; this.link = null;
    this.raw = Buffer.alloc(0);
    this.info = { connected: false, error: null, reconnects: 0 };
  }

  start(cfg) {
    this.stop();
    this.cfg = cfg;
    this.attempt = 0;
    this.raw = Buffer.alloc(0);
    this.info = { connected: false, error: null, reconnects: 0 };
    this.open();
  }

  stop() {
    this.gen++;
    clearTimeout(this.retry); clearInterval(this.watchdog); clearInterval(this.poll);
    const l = this.link;
    this.link = null;
    if (l) { l.on('error', () => {}); l.isOpen === false ? null : l.close ? l.close(() => {}) : l.destroy(); }
  }

  open() {
    const gen = ++this.gen;
    const alive = () => gen === this.gen;
    const { cfg } = this;
    this.decoder = createDecoder(cfg);
    let ended = false;
    const fail = (msg) => {
      if (!alive() || ended) return;
      ended = true;
      const info = this.info;
      this.stop();
      info.connected = false; info.error = msg; info.reconnects++;
      this.emit('status');
      this.retry = setTimeout(() => this.open(), Math.min(10000, 500 * 2 ** Math.min(this.attempt++, 5)));
    };
    const ready = () => {
      if (!alive()) return;
      this.info.connected = true; this.info.error = null;
      this.lastGood = Date.now();
      this.emit('status');
      if (cfg.pollCommand && cfg.source !== 'sim') {
        const cmd = Buffer.from(unescape(cfg.pollCommand), 'latin1');
        this.poll = setInterval(() => this.link?.write(cmd), cfg.pollMs);
      }
      // Port nampak "open" tapi senyap (USB tergantung, converter hang): buka semula.
      this.watchdog = setInterval(() => {
        if (Date.now() - this.lastGood > 8000) {
          fail(this.info.bytes ? 'Data received, but the format is not recognised' : 'No data from the indicator');
        }
      }, 1000);
    };
    this.info.bytes = 0;

    try {
      if (cfg.source === 'sim') {
        const l = this.link = new Simulator();
        l.target = l.now = this.simTarget;
        l.start();
        ready();
      } else if (cfg.source === 'tcp') {
        const l = this.link = net.connect({ host: cfg.tcpHost, port: cfg.tcpPort });
        l.setTimeout(8000, () => { if (l.connecting) fail('The TCP connection timed out'); });
        l.setKeepAlive(true, 5000);
        l.setNoDelay(true);
        l.on('connect', ready);
      } else {
        const { SerialPort } = require('serialport');
        const l = this.link = new SerialPort({
          path: cfg.serialPath, baudRate: cfg.baudRate, dataBits: cfg.dataBits, parity: cfg.parity, stopBits: cfg.stopBits,
        }, (err) => {
          if (err) return fail(/denied|busy|lock/i.test(err.message) ? `Port ${cfg.serialPath} is being used by another program` : `Port ${cfg.serialPath} was not found. Check the cable.`);
          if (!alive()) return l.close(() => {}); // tetapan ditukar semasa port sedang dibuka
          ready();
        });
      }
    } catch (err) { return fail(err.message); }

    this.link.on('error', (e) => fail(e.message));
    this.link.on('close', () => fail('Connection lost'));
    this.link.on('data', (chunk) => {
      if (!alive()) return;
      this.info.bytes += chunk.length;
      this.raw = Buffer.concat([this.raw, chunk]).subarray(-2048);
      for (const r of this.decoder.feed(chunk)) {
        this.lastGood = Date.now(); this.attempt = 0;
        this.emit('reading', r);
      }
    });
  }

  simulate(weight) {
    this.simTarget = weight;
    if (this.link instanceof Simulator) this.link.target = weight;
  }
}
module.exports = { Reader };
