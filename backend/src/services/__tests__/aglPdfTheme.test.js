/**
 * AGL PO / Bill Passing Voucher layout (services/aglPdfTheme.js,
 * purchaseOrder.pdf.js, billPassingVoucher.pdf.js) — pure rendering, no DB.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';

import {
  amountInWords, numberToIndianWords, builtinLogo, builtinStamp, builtinPaymentStamp, builtinCheckedStamp, amt, amtShort, dmy,
} from '../aglPdfTheme.js';
import { isRenderablePdfImage } from '../../modules/pricing/company-pdf-assets.js';
import { buildOtherPoPdfBuffer, buildJslPoPdfBuffer } from '../../modules/procurement/purchase-order/purchaseOrder.pdf.js';
import { buildVoucherPdfBuffer } from '../../modules/procurement/voucher/voucher.pdf.js';
import { bpvFigures } from '../../modules/procurement/voucher/billPassingVoucher.pdf.js';

const imageCount = (buf) => (buf.toString('latin1').match(/\/Subtype \/Image/g) || []).length;
const pageCount = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;
const drawnText = async (fn) => {
  const seen = [];
  const orig = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function (str, ...rest) {
    if (!this._inSpy) seen.push(String(str));
    this._inSpy = true;
    try { return orig.call(this, str, ...rest); } finally { this._inSpy = false; }
  };
  try { await fn(); } finally { PDFDocument.prototype.text = orig; }
  return seen;
};

// ── Formatting ──
test('amount in words follows the Indian system (lakh / crore) with paise', () => {
  assert.equal(amountInWords(7434), 'Seven Thousand Four Hundred Thirty-Four Rupees Only');
  assert.equal(amountInWords(939870), 'Nine Lakh Thirty-Nine Thousand Eight Hundred Seventy Rupees Only');
  assert.equal(amountInWords(12345678.5), 'One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Rupees and Fifty Paise Only');
  assert.equal(amountInWords(1), 'One Rupee Only');
  assert.equal(amountInWords(0), 'Zero Rupees Only');
  assert.equal(amountInWords(100.07), 'One Hundred Rupees and Seven Paise Only');
  assert.equal(numberToIndianWords(1500000000), 'One Hundred Fifty Crore');
});

test('amounts and dates print the way the reference documents do', () => {
  assert.equal(amt(6300), '6,300.00');
  assert.equal(amt(265500), '2,65,500.00');
  assert.equal(amtShort(6300), '6,300');
  assert.equal(amtShort(1134.5), '1,134.50');
  assert.equal(dmy(new Date('2026-12-03T05:00:00')), '03 / 12 / 2026');
});

test('the bundled logo and the two official stamps are readable images PDFKit can embed', () => {
  assert.ok(builtinStamp() === builtinPaymentStamp(), 'builtinStamp is the payment stamp');
  for (const img of [builtinLogo(), builtinPaymentStamp(), builtinCheckedStamp()]) {
    assert.ok(Buffer.isBuffer(img) && img.length > 1000);
    assert.ok(isRenderablePdfImage(img));
  }
});

// ── Purchase Order ──
const poItems = [{ itemName: 'FW - 600No 12 × 2', quantity: 3, unit: 'Pcs', rate: 2100, taxableAmount: 6300, gstRate: 18, taxAmount: 1134, totalAmount: 7434, skuCode: 'X1' }];
const po = (extra = {}) => ({
  poNumber: 'AGL/PO-240/26-27', poDate: new Date('2026-12-03'), vendorName: 'Avani Products', vendorGST: '27BJRPS3632M1ZF', vendorPAN: 'BJRPS3632M',
  items: poItems, totalTaxableValue: 6300, totalGSTAmount: 1134, grandTotal: 7434, approvalStatus: 'APPROVED',
  approval: { decidedBy: 'Gaurav Rawatt', decidedAt: new Date('2026-12-03') }, ...extra,
});
const company = { name: 'Ms Ambika Global', gstin: '27ADQPR1387L1ZP', address: 'Palghar (W) – 401 405' };

test('PO: header, title bar, sections and totals of the reference layout', async () => {
  const text = await drawnText(() => buildOtherPoPdfBuffer(po(), company));
  for (const s of ['Ms Ambika Global', 'PURCHASE ORDER', 'SUPPLIER', 'ORDER DETAILS', 'Avani Products', 'AGL/PO-240/26-27',
    '27ADQPR1387L1ZP', 'Description of Goods', 'TOTAL AMOUNT', 'TERMS & CONDITIONS', 'SR', 'DESCRIPTION', 'REVISED BY',
    'Supplier Signature & Stamp', 'For Ms Ambika Global', 'Authorized Signatory']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
  assert.ok(text.includes('Seven Thousand Four Hundred Thirty-Four Rupees Only'));
  assert.ok(text.includes('7,434.00'));
  assert.ok(text.some((t) => /Computer generated document/.test(t)), 'footer bar');
});

test('PO: the AGL logo is in the header; logoImage null leaves it out', async () => {
  const withLogo = imageCount(await buildOtherPoPdfBuffer(po({ approvalStatus: 'DRAFT' }), company));
  const without = imageCount(await buildOtherPoPdfBuffer(po({ approvalStatus: 'DRAFT' }), { ...company, logoImage: null }));
  assert.ok(withLogo > 0);
  assert.equal(without, 0);
});

test('PO: an approved PO embeds the official green CHECKED image — never the payment stamp image', async () => {
  const seen = [];
  const orig = PDFDocument.prototype.image;
  PDFDocument.prototype.image = function (src, ...rest) { if (Buffer.isBuffer(src)) seen.push(src); return orig.call(this, src, ...rest); };
  try { await buildOtherPoPdfBuffer(po(), { ...company, stampImage: builtinPaymentStamp(), stampBuiltin: true }); } finally { PDFDocument.prototype.image = orig; }
  assert.ok(seen.some((b) => b.equals(builtinCheckedStamp())), 'official CHECKED image embedded');
  assert.ok(!seen.some((b) => b.equals(builtinPaymentStamp())), 'the AUTHORIZED FOR PAYMENT image is not embedded in a PO');
});

test('PO: a revision prints a row in the revision log', async () => {
  const text = await drawnText(() => buildOtherPoPdfBuffer(po({ revisionNo: 2, revisedFromPoNumber: 'AGL/PO-201/26-27', submittedBy: 'Rahul' }), company));
  assert.ok(text.includes('Revision 2 of AGL/PO-201/26-27 (cancelled)'));
  assert.ok(text.includes('Rahul'));
});

test('PO JSL: GST and total amount rows under the items', async () => {
  const jsl = po({ poFormatType: 'JSL', items: [{ grade: 'J4', width: '1250', finish: '2B', quantity: 1500, unit: 'Kgs', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, finalPrice: 177, value: 265500 }],
    totalTaxableValue: 265500, totalGSTAmount: 47790, grandTotal: 313290 });
  const text = await drawnText(() => buildJslPoPdfBuffer(jsl, company));
  for (const s of ['TOTAL TAXABLE VALUE', 'GST @ 18%', 'TOTAL AMOUNT', 'SUBJECT TO MUMBAI JURISDICTION', '2,65,500.00', '3,13,290.00']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
});

// ── Bill Passing Voucher ──
const pv = (extra = {}) => ({
  voucherType: 'PURCHASE', voucherNumber: 'AGL/PUR-494/26-27', voucherDate: new Date('2026-11-19'), dueDate: new Date('2026-11-19'),
  vendorName: 'Avani Products', invoiceNumber: 'INV-9', poNumber: 'AGL/PO-240/26-27', grnNumbers: ['AGL/GRN-1/26-27'],
  invoiceAmount: 7434, advancePaid: 0, debitNoteAmount: 0, netPayableAmount: 7434, paymentTerms: '5 days',
  _bpv: { taxableAmount: 6300, gstAmount: 1134, gstRates: [18], poDate: new Date('2026-12-03'), payments: [] },
  ...extra,
});

test('BPV figures always add up to the stored total payable', () => {
  const cases = [
    pv(),
    pv({ advancePaid: 2000, debitNoteAmount: 300, netPayableAmount: 5134 }),
    pv({ _bpv: {} }), // invoice not found → basic = invoice amount, no tax split
    pv({ netPayableAmount: 7434.4 }), // a stored figure that differs → shown as round off
    { voucherType: 'EXPENSE', basicValue: 10000, freightCharges: 500, packingForwardingCharges: 200, otherCharges: 100,
      taxAmount: 1800, gstRatePercent: 18, tcsAmount: 10, tdsAmount: 200, advanceAmount: 1000, totalAmountPayable: 11410 },
  ];
  for (const v of cases) {
    const f = bpvFigures(v);
    const gross = f.amounts.reduce((s, [, n]) => s + n, 0);
    const deductions = f.deductions.reduce((s, [, n]) => s + n, 0);
    assert.ok(Math.abs(gross - deductions - f.payable) < 0.005, `${v.voucherType} ${gross} − ${deductions} ≠ ${f.payable}`);
    assert.ok(Math.abs(f.totalBasic + f.totalTax - gross) < 0.005);
    assert.ok(Math.abs(f.totalDeduction - deductions) < 0.005);
  }
  // An invoice whose stored split does not add up prints the whole amount as basic.
  const legacy = bpvFigures(pv({ _bpv: { taxableAmount: 0, gstAmount: 0 } }));
  assert.equal(legacy.amounts[0][1], 7434);
  assert.equal(legacy.deductions.at(-1)[1], 0, 'no bogus round off');

  const f = bpvFigures(pv({ advancePaid: 2000, debitNoteAmount: 300, netPayableAmount: 5134 }));
  assert.deepEqual(f.deductions, [['TDS', 0], ['Advance Payment', 2000], ['Debit Note', 300], ['Other / Round Off', 0]]);
  assert.equal(f.amounts[3][0], 'Tax Amount (GST 18%)');
});

test('BPV: the reference sections, one page, Tally placeholders until paid', async () => {
  const buf = await buildVoucherPdfBuffer(pv(), company, null);
  assert.equal(pageCount(buf), 1);
  const text = await drawnText(() => buildVoucherPdfBuffer(pv(), company, null));
  for (const s of ['BILL PASSING VOUCHER', '1. VOUCHER NO. & DATE', '9. DUE DATE', "2. Party's Name & Code", '3. Invoice No. & Date',
    '4. P.O. & Date', '5. G.R. No. & Date', '6. AMOUNT DETAILS', '7. DEDUCTIONS', '8. Payment Terms', '10. Total Amount Payable',
    '11. PAYMENT DETAILS', 'AUTO-POPULATED FROM TALLY', 'Payment 1', 'Payment 2', 'Checked by', 'Prepared by', '03 / 12 / 2026']) {
    assert.ok(text.includes(s), `missing "${s}"`);
  }
  assert.equal(text.filter((t) => t === 'Auto-filled').length, 4, 'date + UTR for both payments');
});

test('BPV: payments made against the voucher fill the payment columns', async () => {
  const v = pv({ _bpv: { ...pv()._bpv, payments: [{ paidAmount: 3000, paymentDate: new Date('2026-11-25'), paymentReferenceNumber: 'UTR123', balanceAfterPayment: 4434, bank: 'HDFC' }] } });
  const text = await drawnText(() => buildVoucherPdfBuffer(v, company, null));
  for (const s of ['₹ 3,000.00', '25 / 11 / 2026', 'UTR123', 'HDFC', '₹ 4,434.00']) assert.ok(text.includes(s), `missing "${s}"`);
  assert.equal(text.filter((t) => t === 'Auto-filled').length, 2, 'only Payment 2 still waits for Tally');
});

test('Expense voucher uses the same layout with its own title and category', async () => {
  const text = await drawnText(() => buildVoucherPdfBuffer({ voucherType: 'EXPENSE', voucherNumber: 'AGL/EXP-1/26-27', partyName: 'Shree Electricals',
    expenseCategory: 'Repair', basicValue: 100, taxAmount: 18, totalAmountPayable: 118, remarks: 'r'.repeat(600) }, company, null));
  for (const s of ['EXPENSE VOUCHER', 'Shree Electricals', 'Repair', '10. Total Amount Payable']) assert.ok(text.includes(s), `missing "${s}"`);
  const buf = await buildVoucherPdfBuffer({ voucherType: 'EXPENSE', basicValue: 100, totalAmountPayable: 100, remarks: 'r'.repeat(600) }, company, null);
  assert.equal(pageCount(buf), 1, 'long remarks are clipped, never a second page');
});
