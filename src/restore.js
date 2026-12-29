'use strict';
// node src/restore.js <fail backup> <database baharu> [kata laluan]. Tidak pernah menulis ganti fail yang sedia ada.
const fs = require('node:fs');
const { unpack } = require('./cloud');
const [from, to, pass] = process.argv.slice(2);
try {
  if (!from || !to) throw new Error('Usage: npm run restore -- <backup file> <new database file> [password]');
  const data = fs.readFileSync(from), db = data.subarray(0, 15).toString() === 'SQLite format 3' ? data : unpack(data, pass || process.env.BACKUP_PASSWORD);
  if (db.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('This is not a DockNet backup.');
  fs.writeFileSync(to, db, { flag: 'wx' });
  console.log(`Restored to ${to}`);
} catch (e) { console.error(e.code === 'EEXIST' ? `${to} already exists. Choose a new file name.` : e.message); process.exit(1); }
