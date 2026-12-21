import mongoose from 'mongoose';
import { baseSchemaFields, baseSchemaOptions } from '../../../database/BaseSchema.js';

const { Schema, model } = mongoose;

/**
 * Vendor Payment Voucher — Purchase FMS Step 1.11.
 *
 * Created only from an APPROVED (payment-pending) Vendor Invoice. Pulls the
 * net payable (after advance + debit-note adjustment) and records payment.
 * Posting marks the invoice PAYMENT_COMPLETED once fully paid — Accounts Ready.
 */

export const VOUCHER_STATUS = {
  DRAFT:          'DRAFT',
  POSTED:         'POSTED',
  PARTIALLY_PAID: 'PARTIALLY_PAID',
  FULLY_PAID:     'FULLY_PAID',
  SHORT_CLOSED:   'SHORT_CLOSED',
  CANCELLED:      'CANCELLED',
};

export const PAYMENT_MODE = {
  NEFT:   'NEFT',
  RTGS:   'RTGS',
  IMPS:   'IMPS',
  UPI:    'UPI',
  CHEQUE: 'CHEQUE',
  CASH:   'CASH',
  OTHER:  'OTHER',
};

// Purchase voucher (from a vendor invoice) vs direct expense voucher vs direct
// purchase of goods with no Indent / PO / GRN behind it (see directPurchase.js).
// DIRECT_PURCHASE is its own type, never inferred from missing references, and
// never an expense. It is financial only: it posts no stock.
export const VOUCHER_TYPE = {
  PURCHASE:        'PURCHASE',
  EXPENSE:         'EXPENSE',
  DIRECT_PURCHASE: 'DIRECT_PURCHASE',
};

export const isDirectPurchase = (v) => v?.voucherType === VOUCHER_TYPE.DIRECT_PURCHASE;

// One purchased item on a DIRECT_PURCHASE voucher. SKU name / code / unit are
// copied from the SKU Master on save. Amounts are server-computed:
// gross = qty × rate, taxable = gross − discount, tax = taxable × gst%.
const directPurchaseItemSchema = new Schema({
  skuId:          { type: Schema.Types.ObjectId, ref: 'SKU', required: true },
  skuCode:        { type: String, trim: true, uppercase: true, default: '' },
  itemName:       { type: String, trim: true, default: '' },
  description:    { type: String, trim: true, default: '' },
  hsn:            { type: String, trim: true, default: '' },
  quantity:       { type: Number, required: true, min: 0 },
  unit:           { type: String, trim: true, default: '' },
  rate:           { type: Number, default: 0, min: 0 },
  grossAmount:    { type: Number, default: 0, min: 0 },
  discountAmount: { type: Number, default: 0, min: 0 },
  taxableAmount:  { type: Number, default: 0, min: 0 },
  gstRate:        { type: Number, default: 0, min: 0, max: 100 },
  taxAmount:      { type: Number, default: 0, min: 0 },
  lineTotal:      { type: Number, default: 0, min: 0 },
}, { _id: true });

// What an EXPENSE voucher is raised against. Only DIRECT existed before, so an
// expense voucher with no expenseType reads as DIRECT (see expenseTypeOf).
export const EXPENSE_TYPE = {
  DIRECT:      'DIRECT',      // without PO & GRN
  AGAINST_PO:  'AGAINST_PO',  // existing PO, no GRN
  AGAINST_GRN: 'AGAINST_GRN', // existing GRN raised without a PO
};
export const LINKED_EXPENSE_TYPES = [EXPENSE_TYPE.AGAINST_PO, EXPENSE_TYPE.AGAINST_GRN];

/** Effective expense type of a voucher (null for purchase vouchers). */
export const expenseTypeOf = (v) => (
  v?.voucherType === 'EXPENSE' ? (v.expenseType || EXPENSE_TYPE.DIRECT) : null
);

// Expense voucher categories (master list).
export const EXPENSE_CATEGORY = [
  'Computer Repair', 'Printer Repair', 'Stationery', 'Travel', 'Electricity',
  'Internet', 'AMC', 'Office Maintenance', 'Consultancy', 'Courier', 'Fuel',
  'Software Subscription', 'Rent', 'Housekeeping', 'Security Services', 'Other',
];

const voucherSchema = new Schema({
  ...baseSchemaFields,

  voucherNumber: { type: String, unique: true, trim: true, index: true }, // AGL/PUR-001 or AGL/EXP-001
  voucherDate:   { type: Date, default: Date.now },

  // Purchase (from invoice) vs Expense (direct). Existing records default PURCHASE.
  voucherType: { type: String, enum: Object.values(VOUCHER_TYPE), default: VOUCHER_TYPE.PURCHASE, index: true },

  // EXPENSE only: DIRECT / AGAINST_PO / AGAINST_GRN. null on purchase vouchers
  // and on expense vouchers saved before the field existed (= DIRECT).
  expenseType: { type: String, enum: [...Object.values(EXPENSE_TYPE), null], default: null },

  // ── Linkage (Invoice → QC/GRN/PO → Vendor). invoiceId only for PURCHASE. ──
  // An AGAINST_PO expense sets poId/poNumber; an AGAINST_GRN expense sets
  // grnId + grnIds/grnNumbers (one GRN). Both take the vendor from that document.
  invoiceId:     { type: Schema.Types.ObjectId, ref: 'VendorInvoice', index: true },
  invoiceNumber: { type: String, trim: true, index: true },
  vendorId:      { type: Schema.Types.ObjectId, ref: 'Party', index: true },
  vendorName:    { type: String, trim: true, default: '' },
  poId:          { type: Schema.Types.ObjectId, ref: 'VendorPurchaseOrder' },
  poNumber:      { type: String, trim: true, default: '' },
  grnId:         { type: Schema.Types.ObjectId, ref: 'GoodsReceiptNote' }, // legacy single ref = first GRN
  qcId:          { type: Schema.Types.ObjectId, ref: 'IncomingQC' },       // legacy single ref = first QC
  // Multi-GRN invoices: every GRN / QC the invoice covers (copied from the invoice).
  grnIds:        { type: [{ type: Schema.Types.ObjectId, ref: 'GoodsReceiptNote' }], default: [] },
  grnNumbers:    { type: [String], default: [] },
  qcIds:         { type: [{ type: Schema.Types.ObjectId, ref: 'IncomingQC' }], default: [] },

  // ── Financials (snapshot from the invoice) ──
  invoiceAmount:    { type: Number, default: 0 }, // final (already rounded) invoice amount
  roundOffAmount:   { type: Number, default: 0 }, // the invoice's round off, for display / PDF only — never re-applied
  advancePaid:      { type: Number, default: 0, min: 0 },
  debitNoteAmount:  { type: Number, default: 0, min: 0 },
  netPayableAmount: { type: Number, default: 0 },
  paidAmount:       { type: Number, default: 0, min: 0 },
  balanceAmount:    { type: Number, default: 0 }, // netPayable − paidAmount

  // ── Expense voucher (voucherType = EXPENSE) ──
  // Also doubles as the "Direct Bill Passing" flow: expenseCategory already
  // covers office/repair/maintenance/service bills, and vendorId optionally
  // links the payee to the vendor master instead of a free-text partyName.
  expenseCategory:   { type: String, trim: true, default: '' },
  partyName:         { type: String, trim: true, default: '' },
  expenseInvoiceNo:  { type: String, trim: true, default: '' }, // optional unless vendorId is set
  expenseInvoiceDate:{ type: Date, default: null },             // optional
  invoiceDocument:   { fileUrl: { type: String, default: '' }, fileName: { type: String, default: '' } },
  basicValue:                 { type: Number, default: 0 },
  freightCharges:             { type: Number, default: 0 },
  packingForwardingCharges:   { type: Number, default: 0 },
  otherCharges:               { type: Number, default: 0 },
  taxAmount:                  { type: Number, default: 0 },
  // Explicit GST breakout — when both are set, taxAmount is derived from them
  // authoritatively on the backend (see voucher.service.js computeGstAmount).
  taxableAmount:               { type: Number, default: 0, min: 0 },
  gstRatePercent:              { type: Number, default: 0, min: 0, max: 100 },
  tcsAmount:                  { type: Number, default: 0 },
  tdsAmount:                  { type: Number, default: 0 },
  advanceAmount:              { type: Number, default: 0 }, // advance payment deduction
  otherReason:                { type: String, trim: true, default: '' },
  totalAmountPayable:         { type: Number, default: 0 }, // = netPayableAmount for downstream

  // ── Direct Purchase voucher (voucherType = DIRECT_PURCHASE) ──
  // invoiceNumber (above) holds the vendor's invoice number; invoiceId stays
  // empty, as do poId / grnId / grnIds: none exist. taxableAmount / taxAmount
  // (above) hold the item totals; invoiceAmount = netPayable = grand total.
  // Empty on PURCHASE / EXPENSE vouchers.
  invoiceDate:   { type: Date, default: null },
  items:         { type: [directPurchaseItemSchema], default: undefined },
  grossAmount:   { type: Number, default: 0 },   // Σ qty × rate
  discountTotal: { type: Number, default: 0 },   // Σ line discounts

  paymentTerms: { type: String, trim: true, default: '' },
  dueDate:      { type: Date, default: null },
  preparedBy:   { type: String, trim: true, default: '' },

  // ── Generated voucher PDF ──
  voucherPdfUrl:      { type: String, trim: true, default: '' },
  voucherPdfFileName: { type: String, trim: true, default: '' },

  // ── MD Digital Approval (mirror of DocumentApproval — see modules/approvals) ──
  approvalStatus: {
    type: String,
    enum: ['NOT_REQUIRED', 'READY_FOR_MD_APPROVAL', 'MD_APPROVED'],
    default: 'NOT_REQUIRED',
    index: true,
  },

  // ── Payment ──
  paymentMode:     { type: String, enum: Object.values(PAYMENT_MODE), default: PAYMENT_MODE.NEFT },
  referenceNumber: { type: String, trim: true, default: '' },
  bankName:        { type: String, trim: true, default: '' },
  utrNumber:       { type: String, trim: true, default: '' },
  chequeNumber:    { type: String, trim: true, default: '' },
  paymentProof:    {
    fileUrl:  { type: String, trim: true, default: '' },
    fileName: { type: String, trim: true, default: '' },
  },
  paymentDate:     { type: Date, default: null },

  // ── Status ──
  voucherStatus: { type: String, enum: Object.values(VOUCHER_STATUS), default: VOUCHER_STATUS.DRAFT, index: true },
  postedAt:      { type: Date, default: null },
  cancelledAt:   { type: Date, default: null },

  // ── Step 1.12 — Purchase Entry in Tally ──
  tallyEntryStatus: { type: String, enum: ['PENDING', 'COMPLETED', 'CANCELLED'], default: 'PENDING', index: true },
  tallyEntryId:     { type: Schema.Types.ObjectId, ref: 'PurchaseTallyEntry', default: null },
  tallyEntryNumber: { type: String, trim: true, default: '' },

  // ── Step 1.13 — Make Payment (final) ──
  finalPaymentStatus: { type: String, enum: ['PENDING', 'PART_PAYMENT', 'FULL_PAYMENT', 'SHORT_PAYMENT_COMPLETED'], default: 'PENDING', index: true },
  lastPaymentDate:    { type: Date, default: null },

  remarks: { type: String, trim: true, default: '' },
}, baseSchemaOptions);

voucherSchema.index({ voucherNumber: 'text', invoiceNumber: 'text', vendorName: 'text', referenceNumber: 'text' });
voucherSchema.index({ vendorId: 1, voucherStatus: 1 });
voucherSchema.index({ voucherDate: -1 });

// One LIVE purchase voucher per vendor invoice, enforced by the database so two
// concurrent creates (an approval's automatic voucher and a manual "Create
// Voucher", or two approvals) can never both win. Partial: a cancelled or
// deleted voucher frees the invoice for a new one, and expense / direct-purchase
// vouchers (no invoiceId) are never indexed. The service's findOne pre-check
// stays as the friendly first line and the only check against older vouchers
// the index does not cover.
export const LIVE_PURCHASE_VOUCHER_STATUSES = [
  VOUCHER_STATUS.DRAFT, VOUCHER_STATUS.POSTED, VOUCHER_STATUS.PARTIALLY_PAID,
  VOUCHER_STATUS.FULLY_PAID, VOUCHER_STATUS.SHORT_CLOSED,
];
voucherSchema.index(
  { invoiceId: 1 },
  {
    name: 'uniq_live_purchase_voucher_per_invoice',
    unique: true,
    partialFilterExpression: {
      voucherType: VOUCHER_TYPE.PURCHASE,
      isDeleted: false,
      voucherStatus: { $in: LIVE_PURCHASE_VOUCHER_STATUSES },
    },
  },
);

const VendorVoucher = model('VendorVoucher', voucherSchema);
export default VendorVoucher;
