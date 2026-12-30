'use strict';
// Peranan dan kebenaran. Satu peta sahaja, digunakan oleh laluan, Store dan browser.
//   weigh   menimbang, giliran, yard dan berat pemandu
//   fix     berat manual, betulkan atau batalkan tiket, potongan, lepaskan lori terlebih muatan
//   lists   lori, syarikat, produk dan butiran pemandu
//   orders  pesanan PO/DO
//   money   harga, invois, bayaran, penyata, portal pelanggan dan eksport akaun
//   system  tetapan, pengguna dan sejarah tindakan
const ROLES = {
  admin: ['weigh', 'fix', 'lists', 'orders', 'money', 'system'],
  supervisor: ['weigh', 'fix', 'lists', 'orders'],
  operator: ['weigh'],
  accounts: ['lists', 'orders', 'money'],
  viewer: [],
};
const can = (user, what) => Object.hasOwn(ROLES, user?.role ?? '') && ROLES[user.role].includes(what);
const allows = (user) => Object.fromEntries(ROLES.admin.map((p) => [p, can(user, p)]));
module.exports = { ROLES, can, allows };
