'use strict';
// Fail import untuk sistem perakaunan. Setiap muatan menjadi satu baris supaya jumlahnya sama dengan invois hingga ke sen.
const dmy = (t) => { const d = new Date(t); return [d.getDate(), d.getMonth() + 1, d.getFullYear()].map((n) => String(n).padStart(2, '0')).join('/'); };
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100, r3 = (n) => Math.round(n * 1000) / 1000;

// Invois, nota debit, nota kredit dan nota bayaran balik dalam satu tempoh. Invois gabungan sudah terkandung dalam jualan asal.
function collect(store, { type, from, to }) {
  const code = new Map(store.all("SELECT lower(name) n,acc_code c FROM parties WHERE acc_code<>''").map((p) => [p.n, p.c]));
  return store.all("SELECT i.*,(SELECT r.no FROM invoices r WHERE r.id=i.ref_id) ref_no FROM invoices i WHERE i.type=? AND i.at>=? AND i.at<? AND i.status<>'void' AND i.doc<>'con' ORDER BY i.id", type, from, to).map((v) => {
    const lines = store.all('SELECT * FROM invoice_lines WHERE invoice_id=? ORDER BY at,rowid', v.id), note = lines[0]?.item === 'a'; let left = v.tax;
    return { ...v, code: code.get(v.party.toLowerCase()) || '', lines: lines.map((l, i) => { const tax = i === lines.length - 1 ? r2(left) : r2(l.amount * v.tax_rate / 100); left -= tax; return { text: note ? l.product : [l.product || 'Goods', l.plate, l.unit, l.ticket_no].filter(Boolean).join(', '), product: note ? '' : l.product, qty: note ? 1 : r3(l.net / 1000), uom: note ? 'UNIT' : 'TON', price: note ? l.amount : l.price, amount: l.amount, tax }; }) };
  });
}
const flat = (docs, fn) => docs.flatMap((v) => v.lines.map((l, i) => fn(v, l, i)));
const isCredit = (v) => v.doc === 'cn' || v.doc === 'rn';
const NOTE = { cn: 'Credit note', rn: 'Refund note', dn: 'Debit note' };
const C = (label, kind) => ({ label, kind });

const FORMATS = {
  // Lajur import Excel SQL Account: satu helaian bagi setiap jenis dokumen. SQL Account mahu nama helaian tanpa ruang.
  sql(docs, c, sale) {
    const cols = [C('DocNo'), C('DocDate'), C('Code'), C('CompanyName'), C('Description_HDR'), C('SEQ', 'num'), C('ACCOUNT'), C('Description_DTL'), C('Qty', 'num'), C('UOM'), C('UnitPrice', 'num'), C('Tax'), C('TaxInclusive', 'num'), C('TaxAmt', 'money'), C('Amount', 'money')];
    const rows = (list) => flat(list, (v, l, i) => [v.no, dmy(v.at), v.code, v.party, v.ref_no ? `${NOTE[v.doc] || ''} ${v.ref_no}`.trim() : sale ? 'Sales' : 'Purchase', i + 1, sale ? c.accSales : c.accPurchase, l.text, l.qty, l.uom, l.price, v.tax ? c.accTax : '', 0, l.tax, l.amount]);
    return [[sale ? 'Sales Invoice' : 'Purchase Invoice', (v) => !v.doc], [sale ? 'Sales Debit Note' : 'Purchase Debit Note', (v) => v.doc === 'dn'], [sale ? 'Sales Credit Note' : 'Purchase Returned', isCredit]].map(([name, pick]) => ({ name: name.replace(/ /g, ''), cols, rows: rows(docs.filter(pick)) })).filter((s, i) => !i || s.rows.length);
  },
  // Import A/R atau A/P Invoice, Debit Note dan Credit Note dalam AutoCount.
  autocount(docs, c, sale) {
    const cols = [C('DocNo'), C('DocDate'), C(sale ? 'DebtorCode' : 'CreditorCode'), ...(sale ? [] : [C('SupplierInvoiceNo')]), C('Description'), C('DueDate'), C('CurrencyRate', 'num'), C('AccNo'), C('DetailDescription'), C('TaxCode'), C('Amount', 'money'), C('Tax', 'money')];
    const rows = (list) => flat(list, (v, l) => [v.no, dmy(v.at), v.code || v.party, ...(sale ? [] : [v.no]), v.ref_no ? `${NOTE[v.doc] || ''} ${v.ref_no}`.trim() : sale ? 'Sales' : 'Purchase', v.due ? dmy(v.due) : dmy(v.at), 1, sale ? c.accSales : c.accPurchase, l.text, v.tax ? c.accTax : '', l.amount, l.tax]);
    const p = sale ? 'AR' : 'AP';
    return [[`${p} Invoice`, (v) => !v.doc], [`${p} Debit Note`, (v) => v.doc === 'dn'], [`${p} Credit Note`, isCredit]].map(([name, pick]) => ({ name, cols, rows: rows(docs.filter(pick)) })).filter((s, i) => !i || s.rows.length);
  },
  // Templat Xero. Nota kredit ialah amaun negatif dalam fail yang sama.
  xero(docs, c, sale) {
    const cols = ['*ContactName', 'EmailAddress', 'POAddressLine1', 'POAddressLine2', 'POAddressLine3', 'POAddressLine4', 'POCity', 'PORegion', 'POPostalCode', 'POCountry', '*InvoiceNumber', ...(sale ? ['Reference'] : []), '*InvoiceDate', '*DueDate', 'InventoryItemCode', '*Description', '*Quantity', '*UnitAmount', ...(sale ? ['Discount'] : []), '*AccountCode', '*TaxType', 'TrackingName1', 'TrackingOption1', 'TrackingName2', 'TrackingOption2', 'Currency'].map((l) => C(l));
    const cur = c.currency === 'RM' ? 'MYR' : c.currency;
    return [{ name: sale ? 'Sales' : 'Bills', cols, rows: flat(docs, (v, l) => [v.party, ...Array(9).fill(''), v.no, ...(sale ? [v.ref_no || ''] : []), dmy(v.at), dmy(v.due ?? v.at), '', l.text, l.qty, isCredit(v) ? -l.price : l.price, ...(sale ? [''] : []), sale ? c.accSales : c.accPurchase, v.tax ? c.accTax : c.accNoTax || 'Tax Exempt', '', '', '', '', cur]) }];
  },
  // QuickBooks Online hanya menerima invois dan bil. Nota kredit perlu dimasukkan sendiri.
  quickbooks(docs, c, sale) {
    const own = docs.filter((v) => !isCredit(v)), cols = (sale ? ['*InvoiceNo', '*Customer', '*InvoiceDate', '*DueDate', 'Terms', 'Location', 'Memo', 'Item(Product/Service)', 'ItemDescription', 'ItemQuantity', 'ItemRate', '*ItemAmount', '*ItemTaxCode', 'ItemTaxAmount', 'Currency'] : ['*BillNo', '*Supplier', '*BillDate', '*DueDate', 'Terms', 'Location', 'Memo', '*Account', 'LineDescription', '*LineAmount', '*LineTaxCode', 'LineTaxAmount', 'Currency']).map((l) => C(l)), cur = c.currency === 'RM' ? 'MYR' : c.currency;
    return [{ name: sale ? 'Invoices' : 'Bills', cols, left: docs.length - own.length, rows: flat(own, (v, l) => { const tax = v.tax ? c.accTax : c.accNoTax; return [v.no, v.party, dmy(v.at), dmy(v.due ?? v.at), '', '', v.notes, ...(sale ? [l.product || c.accSales, l.text, l.qty, l.price, l.amount, tax, l.tax, cur] : [c.accPurchase, l.text, l.amount, tax, l.tax, cur])]; }) }];
  },
  other(docs, c, sale) {
    const cols = [C('Document no.'), C('Document'), C('For invoice'), C('Date', 'date'), C('Due', 'date'), C('Account code'), C('Company'), C('Description'), C('Quantity', 'num'), C('Unit'), C('Unit price', 'num'), C('Amount', 'money'), C('Tax code'), C('Tax', 'money'), C('Ledger account'), C('Currency')];
    return [{ name: sale ? 'Sales' : 'Purchases', cols, words: true, rows: flat(docs, (v, l) => { const k = isCredit(v) ? -1 : 1; return [v.no, NOTE[v.doc] || 'Invoice', v.ref_no || '', v.at, v.due, v.code, v.party, l.text, l.qty * k, l.uom, l.price, l.amount * k, v.tax ? c.accTax : c.accNoTax, l.tax * k, sale ? c.accSales : c.accPurchase, v.currency]; }) }];
  },
};
const CSV = ['xero', 'quickbooks'];
const toCsv = ({ cols, rows }) => '\ufeff' + [cols.map((c) => c.label), ...rows].map((r) => r.map((v) => { v = String(v ?? ''); if (/^[=+@\t]/.test(v) || (v[0] === '-' && !/^-[\d.]+$/.test(v))) v = "'" + v; return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');

// Apa yang perlu dibetulkan sebelum import, supaya fail tidak ditolak oleh sistem perakaunan.
function check(store, c, f) {
  const docs = collect(store, f), sale = f.type === 'dispatch', by = (fn) => docs.filter(fn).length, sheets = docs.length ? FORMATS[f.app](docs, c, sale) : [];
  return { count: docs.length, invoices: by((v) => !v.doc), notes: by((v) => v.doc), total: r2(docs.reduce((a, v) => a + (isCredit(v) ? -v.total : v.total), 0)), left: sheets[0]?.left || 0,
    // Had satu fail QuickBooks Online: 100 invois dan 1,000 baris.
    big: f.app === 'quickbooks' && (docs.length - (sheets[0]?.left || 0) > 100 || (sheets[0]?.rows.length || 0) > 1000),
    no_code: ['sql', 'autocount'].includes(f.app) ? [...new Set(docs.filter((v) => !v.code).map((v) => v.party))] : [], no_account: !(sale ? c.accSales : c.accPurchase), no_tax: docs.some((v) => v.tax) && !c.accTax };
}
const build = (store, c, f) => FORMATS[f.app](collect(store, f), c, f.type === 'dispatch');
module.exports = { APPS: Object.keys(FORMATS), CSV, build, check, toCsv };
