import fs from 'fs';
import path from 'path';
import VendorVoucher, { VOUCHER_STATUS, VOUCHER_TYPE, EXPENSE_TYPE, LINKED_EXPENSE_TYPES, expenseTypeOf, isDirectPurchase } from './voucher.model.js';
import {
  resolveExpenseLink, expenseLinkConflictAfterWrite, grossBillAmount, listExpenseLinkOptions, EMPTY_EXPENSE_LINK,
} from './expenseLink.js';
import {
  resolveDirectPurchase, resolveDirectPurchaseVendor, assertBillNumberFree, directPurchaseNumberConflictAfterWrite,
} from './directPurchase.js';
import { findBillNumberUse, billNumberUseMessage } from './billNumber.js';
import VendorInvoice, { INVOICE_STATUS } from '../vendor-invoice/vendorInvoice.model.js';
import VendorPurchaseOrder from '../purchase-order/purchaseOrder.model.js';
import GoodsReceiptNote from '../grn/grn.model.js';
import VendorFinalPayment from '../final-payment/finalPayment.model.js';
import Party from '../../clients/party.model.js';
import { ApiFeatures } from '../../../utils/apiFeatures.js';
import { AppError } from '../../../utils/apiResponse.js';
import { generatePurchaseVoucherNumber, generateExpenseVoucherNumber, generateDirectPurchaseVoucherNumber } from '../../../utils/docNumberGenerator.js';
import { s3Enabled, buildKey, uploadBuffer } from '../../../common/uploads/s3.service.js';
import { buildVoucherPdfBuffer } from './voucher.pdf.js';
import { logger } from '../../../utils/logger.js';
import { laterStepsOf, assertNothingAfter, deleteReason } from '../laterSteps.js';
import { registerApprovalDocument } from '../../approvals/approval.registry.js';
import { approvalService } from '../../approvals/approval.service.js';
import { registerRestoreHook, binPlan } from '../../recycle-bin/recycleBin.restore.js';
import { binDeleted, asUser, refuse, inr } from '../recycleBin.js';

const SERVER_BASE = (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Expense total: basic + freight + packing + other + tax + TCS − TDS − advance.
const computeExpenseTotal = (d = {}) => round2(
  round2(d.basicValue) + round2(d.freightCharges) + round2(d.packingForwardingCharges)
  + round2(d.otherCharges) + round2(d.taxAmount) + round2(d.tcsAmount)
  - round2(d.tdsAmount) - round2(d.advanceAmount),
);

// Authoritative GST amount from an explicit taxable amount + rate — the backend
// never trusts a client-submitted tax amount when both of these are given.
export const computeGstAmount = (taxableAmount, gstRatePercent) => round2(round2(taxableAmount) * round2(gstRatePercent) / 100);

/**
 * Resolve the EXPENSE voucher's vendor linkage (Direct Bill Passing):
 * if a vendorId is given, load it from the Party master and use its name
 * authoritatively; otherwise keep the free-text partyName as-is (a payee not
 * in the master, e.g. a one-off ad-hoc expense).
 */
const resolveExpenseVendor = async (data) => {
  if (!data.vendorId) return { vendorId: undefined, vendorName: data.partyName || '' };
  const party = await Party.findOne({ _id: data.vendorId, isDeleted: { $ne: true } }).lean();
  if (!party) throw new AppError('Vendor not found', 404);
  return { vendorId: party._id, vendorName: party.name };
};

/**
 * Reject a vendor-linked bill whose number repeats a live bill of the same
 * supplier: another expense bill, a Direct Purchase voucher (its vendor invoice
 * number) or a Vendor Invoice. "Same supplier" = same master id, or another
 * Vendor / Party record with the same valid GSTIN (billNumber.js).
 * `includeInvoices: false` skips the Vendor Invoice side — used when an edit
 * keeps the bill's vendor and number, so a draft saved before this rule existed
 * stays editable.
 */
const assertNoDuplicateBill = async (vendorId, expenseInvoiceNo, excludeId, { includeInvoices = true } = {}) => {
  if (!vendorId || !expenseInvoiceNo?.trim()) return;
  const hit = await findBillNumberUse(vendorId, expenseInvoiceNo, { excludeVoucherId: excludeId, invoices: includeInvoices });
  if (!hit) return;
  if (hit.kind === 'INVOICE') throw new AppError(billNumberUseMessage(hit), 400);
  throw new AppError(`A bill (${hit.voucherNumber}) with this number already exists for this vendor`, 400);
};

/** Authoritative tax amount: derived from taxable amount + GST rate when given, else the submitted flat amount. */
const resolveExpenseTax = (data) => (
  (data.taxableAmount || data.gstRatePercent)
    ? computeGstAmount(data.taxableAmount, data.gstRatePercent)
    : round2(data.taxAmount)
);

const findOrThrow = async (id) => {
  const v = await VendorVoucher.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!v) throw new AppError('Voucher not found', 404);
  return v;
};

/** Resolve the company profile once, for the approval engine's PDF adapter. */
const resolveCompanyForApproval = async () => {
  try {
    const CompanySettings = (await import('../../pricing/company-settings.model.js')).default;
    const s = await CompanySettings.findOne().lean();
    if (s) return { name: s.companyName, address: s.companyAddress, gstin: s.companyGstin, phone: s.companyPhone, email: s.companyEmail };
  } catch { /* env fallback */ }
  return {};
};

// Wire Voucher into the generic Digital Approval & Signature engine (see
// modules/approvals) — the engine calls back into this adapter, it never
// contains Voucher-specific logic itself.
registerApprovalDocument('VOUCHER', {
  model: VendorVoucher,
  numberField: 'voucherNumber',
  mirrorStatusField: 'approvalStatus',
  pdfUrlField: 'voucherPdfUrl',
  pdfFileNameField: 'voucherPdfFileName',
  uploadFolder: 'vouchers',
  buildPdfBuffer: async (v, opts) => {
    const company = await resolveCompanyForApproval();
    const doc = await withVoucherPdfRefs(typeof v?.toObject === 'function' ? v.toObject() : { ...v });
    return buildVoucherPdfBuffer(doc, company, opts?.signature || null);
  },
  // The one mandatory MD gate: no Final Payment until the voucher is MD Approved
  // (finalPayment.service.js). The Tally Entry proceeds without it.
  gatesPayment: true,
  summaryFields: 'voucherNumber voucherType voucherDate vendorName partyName netPayableAmount voucherStatus tallyEntryStatus',
  summarize: (v) => {
    const closed = [VOUCHER_STATUS.FULLY_PAID, VOUCHER_STATUS.SHORT_CLOSED, VOUCHER_STATUS.CANCELLED].includes(v.voucherStatus);
    const label = {
      [VOUCHER_STATUS.DRAFT]:          'Draft',
      [VOUCHER_STATUS.POSTED]:         v.tallyEntryStatus === 'COMPLETED' ? 'Tally Done · Payment Pending' : 'Posted · Tally Pending',
      [VOUCHER_STATUS.PARTIALLY_PAID]: 'Partially Paid',
      [VOUCHER_STATUS.FULLY_PAID]:     'Fully Paid',
      [VOUCHER_STATUS.SHORT_CLOSED]:   'Short Closed',
      [VOUCHER_STATUS.CANCELLED]:      'Cancelled',
    }[v.voucherStatus] || v.voucherStatus || '—';
    return {
      // Step 1.11 — its MD sign-off gates the Final Payment (1.13).
      module: 'Bill Passing / Voucher',
      documentLabel: { [VOUCHER_TYPE.EXPENSE]: 'Expense Voucher', [VOUCHER_TYPE.DIRECT_PURCHASE]: 'Direct Purchase Voucher' }[v.voucherType] || 'Purchase Voucher',
      vendorName: v.vendorName || v.partyName || '',
      amount: Number(v.netPayableAmount) || 0,
      documentDate: v.voucherDate || null,
      workflowLabel: label,
      workflowCompleted: closed,
      detailPath: `/procurement/vouchers/${v._id}`,
    };
  },
});

/** All GRN / QC references of a (multi-GRN) vendor invoice, legacy single refs as fallback. */
const invoiceGrnRefs = (inv) => {
  const lineGrnNumbers = [...new Set((inv.items || []).map((it) => it.grnNumber).filter(Boolean))];
  return {
    grnIds: inv.grnIds?.length ? inv.grnIds : (inv.grnId ? [inv.grnId] : []),
    grnNumbers: inv.grnNumbers?.length ? inv.grnNumbers : (lineGrnNumbers.length ? lineGrnNumbers : (inv.grnNumber ? [inv.grnNumber] : [])),
    qcIds: inv.qcIds?.length ? inv.qcIds : (inv.qcId ? [inv.qcId] : []),
  };
};

/**
 * Vouchers created before multi-GRN references were stored only carry the first
 * grnId — read the full list from their invoice (read-time, nothing is written).
 */
const withGrnRefs = async (v) => {
  if (v?.grnNumbers?.length || !v?.invoiceId) return v;
  try {
    const inv = await VendorInvoice.findById(v.invoiceId)
      .select('grnId grnNumber grnIds grnNumbers qcId qcIds items.grnNumber').lean();
    if (inv) Object.assign(v, invoiceGrnRefs(inv));
  } catch (err) { logger.warn(`[voucher] GRN refs lookup failed for ${v.voucherNumber}: ${err.message}`); }
  return v;
};

/**
 * What the Bill Passing Voucher PDF prints beyond the voucher itself
 * (billPassingVoucher.pdf.js, `v._bpv`): the invoice date + taxable / GST
 * split, the PO date, each GRN's date, and the first two payments made against
 * the voucher. Read-only; a failed lookup just leaves those cells blank.
 */
const withVoucherPdfRefs = async (v) => {
  v = await withGrnRefs(v);
  const bpv = {};
  try {
    const grnIds = (v.grnIds?.length ? v.grnIds : [v.grnId]).filter(Boolean);
    const [inv, po, grns, payments] = await Promise.all([
      v.invoiceId ? VendorInvoice.findById(v.invoiceId).select('invoiceDate taxableAmount gstAmount items.gstRate items.invoiceQty').lean() : null,
      v.poId ? VendorPurchaseOrder.findById(v.poId).select('poDate').lean() : null,
      grnIds.length ? GoodsReceiptNote.find({ _id: { $in: grnIds } }).select('grnNumber grnDate').lean() : [],
      v._id ? VendorFinalPayment.find({ voucherId: v._id, paymentStatus: { $ne: 'CANCELLED' }, isDeleted: { $ne: true } })
        .sort({ paymentDate: 1, createdAt: 1 }).limit(2)
        .select('paidAmount paymentDate paymentReferenceNumber balanceAfterPayment').lean() : [],
    ]);
    if (inv) {
      bpv.invoiceDate = inv.invoiceDate || null;
      bpv.taxableAmount = inv.taxableAmount;
      bpv.gstAmount = inv.gstAmount;
      bpv.gstRates = (inv.items || []).filter((i) => Number(i.invoiceQty) > 0).map((i) => i.gstRate);
    }
    if (po) bpv.poDate = po.poDate || null;
    const byId = new Map(grns.map((g) => [String(g._id), g]));
    bpv.grns = grnIds.map((id, i) => {
      const g = byId.get(String(id));
      return { number: g?.grnNumber || v.grnNumbers?.[i] || '', date: g?.grnDate || null };
    });
    bpv.payments = payments.map((p) => ({ ...p, bank: v.bankName || '' }));
  } catch (err) { logger.warn(`[voucher] PDF references lookup failed for ${v.voucherNumber}: ${err.message}`); }
  v._bpv = bpv;
  return v;
};

export const voucherService = {
  async create(data, user) {
    if (data.voucherType === VOUCHER_TYPE.EXPENSE) return this.createExpense(data, user);
    if (data.voucherType === VOUCHER_TYPE.DIRECT_PURCHASE) return this.createDirectPurchase(data, user);

    // ── PURCHASE — voucher only from an approved (payment-pending) invoice. ──
    const inv = await VendorInvoice.findOne({ _id: data.invoiceId, isDeleted: { $ne: true } });
    if (!inv) throw new AppError('Vendor invoice not found', 404);
    return (await this.createPurchaseForInvoice(inv, data, user)).voucher;
  },

  /**
   * Draft purchase voucher for an approved invoice — the one code path behind
   * both the manual "Create Voucher" and the automatic preparation on invoice
   * approval (`auto: true`). Idempotent: the invoice's live voucher is never
   * duplicated. A manual create against an invoice that already has one is
   * refused as before; an automatic one (a retry, or a concurrent manual
   * create) simply returns the existing voucher. Resolves { voucher, created }.
   */
  async createPurchaseForInvoice(inv, data = {}, user, { auto = false } = {}) {
    if (inv.invoiceStatus !== INVOICE_STATUS.PAYMENT_PENDING) {
      throw new AppError('Voucher can only be created from an approved (payment-pending) invoice', 400);
    }
    const findLive = () => VendorVoucher.findOne({ invoiceId: inv._id, isDeleted: { $ne: true }, voucherStatus: { $ne: VOUCHER_STATUS.CANCELLED } });
    const refuseExisting = (v) => new AppError(`A voucher (${v.voucherNumber}) already exists for this invoice`, 400);
    const existing = await findLive();
    if (existing) {
      if (auto) return { voucher: existing, created: false };
      throw refuseExisting(existing);
    }

    const netPayableAmount = round2(inv.netPayableAmount);
    const voucherNumber = await generatePurchaseVoucherNumber(data.voucherDate || new Date());

    // Step 1.11 is voucher passing / approval only — NO payment is recorded here.
    let voucher;
    try {
      voucher = await this._insertPurchaseVoucher(inv, data, user, { auto, voucherNumber, netPayableAmount });
    } catch (err) {
      // Lost the race to a concurrent create: the unique index (one live
      // purchase voucher per invoice) refused this one — nothing was written.
      if (err?.code === 11000 && /invoiceId|uniq_live_purchase_voucher_per_invoice/.test(`${err.message} ${JSON.stringify(err.keyPattern || {})}`)) {
        const winner = await findLive();
        if (winner) {
          if (auto) return { voucher: winner, created: false };
          throw refuseExisting(winner);
        }
      }
      throw err;
    }
    // Safety net where the unique index is not in place (a failed build, or
    // older duplicates): the earliest live voucher keeps the invoice, a later
    // twin that no one has seen yet is removed.
    const live = await VendorVoucher.find({ invoiceId: inv._id, isDeleted: { $ne: true }, voucherStatus: { $ne: VOUCHER_STATUS.CANCELLED } })
      .sort('_id').select('_id voucherNumber').lean();
    if (live.length > 1 && String(live[0]._id) !== String(voucher._id)) {
      await VendorVoucher.deleteOne({ _id: voucher._id });
      if (auto) return { voucher: await findLive(), created: false };
      throw refuseExisting(live[0]);
    }
    return { voucher, created: true };
  },

  async _insertPurchaseVoucher(inv, data, user, { auto, voucherNumber, netPayableAmount }) {
    const voucher = await VendorVoucher.create({
      voucherNumber,
      voucherType: VOUCHER_TYPE.PURCHASE,
      voucherDate: data.voucherDate || new Date(),
      invoiceId: inv._id, invoiceNumber: inv.invoiceNumber,
      vendorId: inv.vendorId, vendorName: inv.vendorName,
      poId: inv.poId, poNumber: inv.poNumber, grnId: inv.grnId, qcId: inv.qcId,
      ...invoiceGrnRefs(inv),
      invoiceAmount: round2(inv.invoiceAmount),
      roundOffAmount: round2(inv.roundOffAmount),
      advancePaid: round2(inv.advancePaid),
      debitNoteAmount: round2(inv.debitNoteAmount),
      netPayableAmount,
      paidAmount: 0,
      balanceAmount: netPayableAmount,
      voucherStatus: VOUCHER_STATUS.DRAFT,
      remarks: data.remarks || '',
      createdBy: user?._id,
      activityTimeline: [{
        action: 'CREATE',
        description: auto
          ? `Purchase voucher prepared automatically on approval of invoice ${inv.invoiceNumber}`
          : `Purchase voucher created for ${inv.invoiceNumber}`,
        actorId: user?._id,
      }],
    });
    return voucher;
  },

  // ── EXPENSE — Direct Bill Passing: direct (no PO/GRN), against a PO (no GRN)
  //    or against a GRN raised without a PO (see expenseLink.js). Never an invoice. ──
  async createExpense(data, user) {
    if (!data.expenseCategory) throw new AppError('Expense category is required', 400);
    const expenseType = data.expenseType || EXPENSE_TYPE.DIRECT;
    const linked = LINKED_EXPENSE_TYPES.includes(expenseType);
    const taxAmount = resolveExpenseTax(data);
    let vendorId; let vendorName; let link = {}; let linkLabel = '';
    if (linked) {
      if (!data.expenseInvoiceNo?.trim()) throw new AppError('Vendor Bill/Invoice No is required for an expense against a PO or GRN', 400);
      const r = await resolveExpenseLink({ ...data, expenseType }, { gross: grossBillAmount({ ...data, taxAmount }), requestedVendorId: data.vendorId });
      ({ vendorId, vendorName } = r.vendor);
      link = r.link; linkLabel = r.label;
    } else {
      ({ vendorId, vendorName } = await resolveExpenseVendor(data));
    }
    await assertNoDuplicateBill(vendorId, data.expenseInvoiceNo);
    const total = computeExpenseTotal({ ...data, taxAmount });
    const voucherNumber = await generateExpenseVoucherNumber(data.voucherDate || new Date());

    const voucher = await VendorVoucher.create({
      voucherNumber,
      voucherType: VOUCHER_TYPE.EXPENSE,
      expenseType,
      ...link,
      voucherDate: data.voucherDate || new Date(),
      vendorId,
      vendorName: vendorName || data.partyName || '', // mirror so list search/display works
      // A linked bill's party IS the PO / GRN vendor.
      partyName: linked ? vendorName : (data.partyName || vendorName || ''),
      expenseCategory: data.expenseCategory,
      expenseInvoiceNo: data.expenseInvoiceNo || '',
      expenseInvoiceDate: data.expenseInvoiceDate || null,
      invoiceDocument: data.invoiceDocument?.fileUrl
        ? { fileUrl: data.invoiceDocument.fileUrl, fileName: data.invoiceDocument.fileName || '' }
        : { fileUrl: '', fileName: '' },
      basicValue: round2(data.basicValue),
      freightCharges: round2(data.freightCharges),
      packingForwardingCharges: round2(data.packingForwardingCharges),
      otherCharges: round2(data.otherCharges),
      taxAmount,
      taxableAmount: round2(data.taxableAmount),
      gstRatePercent: round2(data.gstRatePercent),
      tcsAmount: round2(data.tcsAmount),
      tdsAmount: round2(data.tdsAmount),
      advanceAmount: round2(data.advanceAmount),
      otherReason: data.otherReason || '',
      paymentTerms: data.paymentTerms || '',
      dueDate: data.dueDate || null,
      preparedBy: data.preparedBy || '',
      totalAmountPayable: total,
      // Downstream (Tally 1.12 + Final Payment 1.13) read net/balance.
      netPayableAmount: total,
      paidAmount: 0,
      balanceAmount: total,
      voucherStatus: VOUCHER_STATUS.DRAFT,
      remarks: data.remarks || '',
      createdBy: user?._id,
      activityTimeline: [{ action: 'CREATE', description: `Expense voucher created (${data.expenseCategory})${linkLabel ? ` against ${linkLabel}` : ''}`, actorId: user?._id }],
    });
    if (linked) {
      // A concurrent request may have taken the same PO / GRN in between — undo
      // this one (never shown to anyone yet) rather than keep both.
      const conflict = await expenseLinkConflictAfterWrite(voucher);
      if (conflict) {
        await VendorVoucher.deleteOne({ _id: voucher._id });
        throw new AppError(conflict, 409);
      }
    }
    return voucher;
  },

  // ── DIRECT PURCHASE — goods bought from a Vendor Master vendor with no
  //    Indent / PO / GRN (see directPurchase.js). Financial only: no stock. ──
  async createDirectPurchase(data, user) {
    const resolved = await resolveDirectPurchase(data);
    const voucherDate = data.voucherDate || new Date();
    const voucherNumber = await generateDirectPurchaseVoucherNumber(voucherDate);
    const voucher = await VendorVoucher.create({
      voucherNumber,
      voucherType: VOUCHER_TYPE.DIRECT_PURCHASE,
      voucherDate,
      ...resolved,
      invoiceDate: data.invoiceDate,
      invoiceDocument: data.invoiceDocument?.fileUrl
        ? { fileUrl: data.invoiceDocument.fileUrl, fileName: data.invoiceDocument.fileName || '' }
        : { fileUrl: '', fileName: '' },
      paymentTerms: data.paymentTerms || '',
      dueDate: data.dueDate || null,
      advancePaid: 0,
      debitNoteAmount: 0,
      paidAmount: 0,
      balanceAmount: resolved.netPayableAmount,
      voucherStatus: VOUCHER_STATUS.DRAFT,
      remarks: data.remarks || '',
      createdBy: user?._id,
      activityTimeline: [{
        action: 'CREATE',
        description: `Direct purchase voucher created — invoice ${resolved.invoiceNumber}, ${resolved.items.length} item(s), no Indent / PO / GRN`,
        actorId: user?._id,
      }],
    });
    // A concurrent save of the same vendor bill may have slipped in — undo this
    // one (never shown to anyone yet) rather than keep both.
    const conflict = await directPurchaseNumberConflictAfterWrite(voucher);
    if (conflict) {
      await VendorVoucher.deleteOne({ _id: voucher._id });
      throw new AppError(conflict, 409);
    }
    return voucher;
  },

  /** Draft edit of a direct purchase voucher: only its own fields, all re-validated. */
  async updateDirectPurchase(v, data, user) {
    const EDITABLE = ['voucherDate', 'remarks', 'paymentMode', 'vendorId', 'invoiceNumber', 'invoiceDate',
      'invoiceDocument', 'items', 'paymentTerms', 'dueDate'];
    const picked = Object.fromEntries(EDITABLE.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
    const merged = { ...v.toObject(), ...picked };
    // Items are re-bound to the SKU Master only when the edit sends them; a
    // header-only edit keeps the saved lines (totals are recomputed either way).
    const resolved = await resolveDirectPurchase(merged, { excludeVoucherId: v._id, keepStoredItems: picked.items === undefined });
    const next = {
      ...picked,
      ...resolved,
      invoiceDocument: picked.invoiceDocument !== undefined
        ? (picked.invoiceDocument?.fileUrl ? { fileUrl: picked.invoiceDocument.fileUrl, fileName: picked.invoiceDocument.fileName || '' } : { fileUrl: '', fileName: '' })
        : v.toObject().invoiceDocument,
      paidAmount: 0,
      balanceAmount: resolved.netPayableAmount,
    };
    const snapshot = v.toObject();
    const before = Object.fromEntries(Object.keys(next).map((k) => [k, snapshot[k]]));
    Object.assign(v, next);
    v.updatedBy = user?._id;
    v.activityTimeline.push({ action: 'UPDATE', description: 'Voucher updated', actorId: user?._id });
    await v.save();
    const conflict = await directPurchaseNumberConflictAfterWrite(v);
    if (conflict) {
      Object.assign(v, before);
      v.activityTimeline.push({ action: 'UPDATE_REVERTED', description: `Edit reverted — ${conflict}`, actorId: user?._id });
      await v.save();
      throw new AppError(conflict, 409);
    }
    return v;
  },

  /** PO / GRN picker options for an expense voucher (only what can be linked now). */
  async getExpenseLinkOptions(query) {
    return listExpenseLinkOptions(query);
  },

  async getAll(query) {
    // Eligibility helpers (used by Final Payment 1.13): minimum remaining balance
    // and excluded voucher statuses. tallyEntryStatus passes through ApiFeatures.
    const { minBalance, excludeStatus, ...rest } = query;
    const base = { isDeleted: { $ne: true } };
    if (minBalance !== undefined && minBalance !== '') {
      base.balanceAmount = { $gte: Number(minBalance) || 0 };
    }
    if (excludeStatus) {
      const list = String(excludeStatus).split(',').map((s) => s.trim()).filter(Boolean);
      if (list.length) base.voucherStatus = { $nin: list };
    }
    const features = new ApiFeatures(VendorVoucher.find(base), rest)
      .filter().search(['voucherNumber', 'invoiceNumber', 'vendorName', 'partyName', 'expenseCategory', 'referenceNumber'])
      .sort().select().paginate();
    return features.exec();
  },

  async getById(id) {
    const v = await VendorVoucher.findOne({ _id: id, isDeleted: { $ne: true } }).populate('createdBy', 'name').lean();
    if (!v) throw new AppError('Voucher not found', 404);
    return withGrnRefs(v);
  },

  async getByInvoice(invoiceId) {
    return VendorVoucher.find({ invoiceId, isDeleted: { $ne: true } }).sort('-createdAt').lean();
  },

  async getStats() {
    const rows = await VendorVoucher.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total:         { $sum: 1 },
          posted:        { $sum: { $cond: [{ $in: ['$voucherStatus', [VOUCHER_STATUS.POSTED, VOUCHER_STATUS.PARTIALLY_PAID, VOUCHER_STATUS.FULLY_PAID]] }, 1, 0] } },
          partiallyPaid: { $sum: { $cond: [{ $eq: ['$voucherStatus', VOUCHER_STATUS.PARTIALLY_PAID] }, 1, 0] } },
          fullyPaid:     { $sum: { $cond: [{ $eq: ['$voucherStatus', VOUCHER_STATUS.FULLY_PAID] }, 1, 0] } },
          // Outstanding = unpaid balance on non-cancelled vouchers.
          outstanding:   { $sum: { $cond: [{ $ne: ['$voucherStatus', VOUCHER_STATUS.CANCELLED] }, '$balanceAmount', 0] } },
        },
      },
    ]);
    return rows[0] || { total: 0, posted: 0, partiallyPaid: 0, fullyPaid: 0, outstanding: 0 };
  },

  async update(id, data, user) {
    const v = await findOrThrow(id);
    if (v.approvalStatus === 'MD_APPROVED') {
      v.activityTimeline.push({ action: 'EDIT_BLOCKED', description: 'Edit blocked — voucher is MD-signed and locked', actorId: user?._id });
      await v.save();
      throw new AppError('This voucher has been digitally signed by the MD and is locked for editing', 400);
    }
    if (v.voucherStatus !== VOUCHER_STATUS.DRAFT) throw new AppError('Only draft vouchers can be edited', 400);
    if (isDirectPurchase(v)) return this.updateDirectPurchase(v, data, user);
    if (data.voucherType === VOUCHER_TYPE.DIRECT_PURCHASE) {
      throw new AppError('This is not a Direct Purchase voucher — its type cannot be changed', 400);
    }
    // Never accept payment/status mutations here — those belong to Step 1.13.
    // Direct-purchase-only fields never reach a purchase / expense voucher.
    // eslint-disable-next-line no-unused-vars
    const { paidAmount, balanceAmount, voucherStatus, items, invoiceNumber, invoiceDate, ...rest } = data;
    let linked = false;
    let before = null;
    // Expense vouchers: re-resolve the vendor / PO / GRN link, re-check for a
    // duplicate bill number, and re-derive the GST amount from the edited data.
    if (v.voucherType === VOUCHER_TYPE.EXPENSE) {
      const wasLinked = LINKED_EXPENSE_TYPES.includes(expenseTypeOf(v));
      const expenseType = rest.expenseType || expenseTypeOf(v);
      linked = LINKED_EXPENSE_TYPES.includes(expenseType);
      const merged = { ...v.toObject(), ...rest, expenseType };
      rest.taxAmount = resolveExpenseTax(merged);
      let vendorId; let vendorName;
      if (linked) {
        if (!String(merged.expenseInvoiceNo || '').trim()) throw new AppError('Vendor Bill/Invoice No is required for an expense against a PO or GRN', 400);
        // Only a vendor the client actually sent is compared — the stored one
        // belongs to the previous link.
        const r = await resolveExpenseLink(merged, {
          excludeId: v._id, gross: grossBillAmount({ ...merged, taxAmount: rest.taxAmount }), requestedVendorId: rest.vendorId,
        });
        ({ vendorId, vendorName } = r.vendor);
        Object.assign(rest, r.link, { partyName: vendorName });
      } else {
        // Leaving a PO / GRN link drops its vendor unless a new one was picked.
        if (wasLinked && rest.vendorId === undefined) merged.vendorId = null;
        ({ vendorId, vendorName } = await resolveExpenseVendor(merged));
        Object.assign(rest, EMPTY_EXPENSE_LINK);
      }
      const billNo = rest.expenseInvoiceNo ?? v.expenseInvoiceNo;
      const sameBill = String(vendorId || '') === String(v.vendorId || '')
        && String(billNo || '').trim().toLowerCase() === String(v.expenseInvoiceNo || '').trim().toLowerCase();
      await assertNoDuplicateBill(vendorId, billNo, v._id, { includeInvoices: !sameBill });
      rest.expenseType = expenseType;
      rest.vendorId = vendorId;
      rest.vendorName = vendorName || rest.partyName || v.partyName || '';
      if (linked) {
        before = Object.fromEntries(
          [...Object.keys(rest), 'totalAmountPayable', 'netPayableAmount', 'balanceAmount'].map((k) => [k, v.get(k)]),
        );
      }
    } else {
      // Purchase vouchers keep the vendor / PO / GRN copied from their invoice.
      ['vendorId', 'expenseType', 'poId', 'grnId'].forEach((k) => delete rest[k]);
    }
    Object.assign(v, rest);
    // Expense vouchers: recompute the total from the (possibly edited) amounts.
    if (v.voucherType === VOUCHER_TYPE.EXPENSE) {
      v.totalAmountPayable = computeExpenseTotal(v);
      v.netPayableAmount = v.totalAmountPayable;
    }
    v.paidAmount = 0;
    v.balanceAmount = round2(v.netPayableAmount);
    v.updatedBy = user?._id;
    v.activityTimeline.push({ action: 'UPDATE', description: 'Voucher updated', actorId: user?._id });
    await v.save();
    if (linked) {
      // Same race re-check as create; a conflicting edit is rolled back.
      const conflict = await expenseLinkConflictAfterWrite(v);
      if (conflict) {
        Object.assign(v, before);
        v.activityTimeline.push({ action: 'UPDATE_REVERTED', description: `Edit reverted — ${conflict}`, actorId: user?._id });
        await v.save();
        throw new AppError(conflict, 409);
      }
    }
    return v;
  },

  /**
   * Delete a voucher. A draft simply goes; a posted / signed / cancelled one
   * needs a reason (procurement.deleteVoucher) and goes only while no tally
   * entry or final payment rests on it. Its invoice is unlinked, so a new
   * voucher can be raised for it.
   */
  async remove(id, user, { reason } = {}) {
    const v = await findOrThrow(id);
    const draft = v.voucherStatus === VOUCHER_STATUS.DRAFT;
    const label = `Voucher ${v.voucherNumber || ''}`.trim();
    const why = draft ? String(reason || '').trim() : deleteReason(reason, label);
    assertNothingAfter(label, await laterStepsOf.voucher(v._id));
    const linked = v.invoiceId
      ? Boolean(await VendorInvoice.exists({ _id: v.invoiceId, voucherId: v._id }))
      : false;
    v.isDeleted = true;
    v.deletedAt = new Date();
    v.deletedBy = user?._id;
    v.activityTimeline.push({ action: 'DELETE', description: why ? `Voucher deleted. Reason: ${why}` : 'Voucher deleted', actorId: user?._id });
    const saved = await v.save();
    const args = { voucherId: v._id, linked };
    await binDeleted('voucher', VendorVoucher, v, {
      title: v.voucherNumber || 'Voucher',
      subtitle: [v.vendorName, v.invoiceNumber && `Invoice ${v.invoiceNumber}`, v.netPayableAmount ? inr(v.netPayableAmount) : ''].filter(Boolean).join(' · '),
      keywords: [v.expenseInvoiceNo, v.expenseCategory, v.poNumber, v.grnNumbers],
      reason: why,
      user,
      before: [binPlan.hook('procurement.voucher.check', args)],
      after: [binPlan.hook('procurement.voucher.relink', args)],
    });
    if (v.invoiceId) {
      await VendorInvoice.updateOne(
        { _id: v.invoiceId, voucherId: v._id },
        {
          $set: { voucherId: null, voucherNumber: '' },
          $push: { activityTimeline: { action: 'VOUCHER_DELETED', description: `Voucher ${v.voucherNumber} deleted — invoice unlinked`, actorId: user?._id } },
        },
      );
    }
    return saved;
  },

  /**
   * Step 1.11 — voucher passing / approval ONLY. No payment is recorded here:
   * paidAmount stays 0, balance stays = net payable, and the invoice is NOT
   * marked PAYMENT_COMPLETED. Moving to POSTED enables the Tally Entry (1.12);
   * the actual vendor payment is recorded in Step 1.13 Final Payment.
   */
  async post(id, data, user) {
    const v = await findOrThrow(id);
    if (v.voucherStatus !== VOUCHER_STATUS.DRAFT) throw new AppError('Only draft vouchers can be posted', 400);
    // A linked expense must still be the PO's / GRN's only payment path.
    const linkConflict = await expenseLinkConflictAfterWrite(v);
    if (linkConflict) throw new AppError(`Cannot post: ${linkConflict}`, 400);
    // A direct purchase is posted only for a vendor still active in the Vendor
    // Master, and only while its invoice number is still this voucher's alone.
    if (isDirectPurchase(v)) {
      try {
        await resolveDirectPurchaseVendor(v.vendorId);
        await assertBillNumberFree(v.vendorId, v.invoiceNumber, { excludeVoucherId: v._id });
      } catch (err) { throw new AppError(`Cannot post: ${err.message}`, 400); }
    }

    v.paidAmount = 0;
    v.balanceAmount = round2(v.netPayableAmount);
    v.voucherStatus = VOUCHER_STATUS.POSTED;
    v.postedAt = new Date();
    if (data?.remarks) v.remarks = data.remarks;
    v.updatedBy = user?._id;
    v.activityTimeline.push({ action: 'POST', description: 'Voucher passed / approved — pending final payment', actorId: user?._id });
    await v.save();

    // Link the voucher onto the invoice (purchase only; expense has no invoice).
    if (v.invoiceId) {
      try {
        await VendorInvoice.updateOne(
          { _id: v.invoiceId },
          { $set: { voucherId: v._id, voucherNumber: v.voucherNumber } },
        );
      } catch (err) { logger.error(`[voucher] invoice link failed for ${v.invoiceId}: ${err.message}`); }
    }

    // Ready for MD Approval (non-fatal).
    try {
      await approvalService.ensureReady({ documentType: 'VOUCHER', documentId: v._id, documentNumber: v.voucherNumber }, user);
    } catch (err) { logger.error(`[voucher] approval ensureReady failed for ${v.voucherNumber}: ${err.message}`); }

    return v;
  },

  /** Generate the voucher PDF (purchase vs expense layout), store it, persist the URL. */
  async generatePdf(id) {
    const v = await VendorVoucher.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    if (!v) throw new AppError('Voucher not found', 404);

    // MD-signed vouchers are locked — the signed PDF lives in DocumentApproval and
    // is mirrored onto voucherPdfUrl/voucherPdfFileName by the approval engine.
    // Never re-render an unsigned copy over it; just hand back what's stored.
    if (v.approvalStatus === 'MD_APPROVED') {
      return { voucherPdfUrl: v.voucherPdfUrl, voucherPdfFileName: v.voucherPdfFileName };
    }

    let company = {};
    try {
      const CompanySettings = (await import('../../pricing/company-settings.model.js')).default;
      const s = await CompanySettings.findOne().lean();
      if (s) company = { name: s.companyName, address: s.companyAddress, gstin: s.companyGstin, phone: s.companyPhone, email: s.companyEmail };
    } catch { /* fall back to env */ }

    const buffer = await buildVoucherPdfBuffer(await withVoucherPdfRefs(v), company);
    const fileName = `${String(v.voucherNumber || 'VOUCHER').replace(/[^\w.-]/g, '_')}.pdf`;

    let voucherPdfUrl;
    if (s3Enabled) {
      const key = buildKey('vouchers', fileName);
      await uploadBuffer({ buffer, key, contentType: 'application/pdf' });
      voucherPdfUrl = `${SERVER_BASE}/api/v1/uploads/file?key=${encodeURIComponent(key)}`;
    } else {
      const dir = path.resolve(process.cwd(), 'uploads', 'vouchers');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const fp = path.join(dir, `${Date.now()}-${fileName}`);
      fs.writeFileSync(fp, buffer);
      voucherPdfUrl = `${SERVER_BASE}/uploads/vouchers/${path.basename(fp)}`;
    }
    await VendorVoucher.updateOne({ _id: id }, { $set: { voucherPdfUrl, voucherPdfFileName: fileName } });
    return { voucherPdfUrl, voucherPdfFileName: fileName };
  },

  /**
   * The purchase voucher PDF for an approved invoice BEFORE its voucher exists (Quick Action review).
   * Same data and layout as the voucher created from it (see _insertPurchaseVoucher), but nothing is
   * written: no voucher, no number, no approval, no stored file, and no signature / stamp / location —
   * the PDF's own "Signature applied on MD approval" placeholder is what shows.
   */
  async previewPurchasePdf(data) {
    const inv = await VendorInvoice.findOne({ _id: data.invoiceId, isDeleted: { $ne: true } }).lean();
    if (!inv) throw new AppError('Vendor invoice not found', 404);
    if (inv.invoiceStatus !== INVOICE_STATUS.PAYMENT_PENDING) {
      throw new AppError('A voucher preview needs an approved (payment-pending) invoice', 400);
    }
    const netPayableAmount = round2(inv.netPayableAmount);
    const doc = {
      voucherNumber: '(assigned on creation)',
      voucherType: VOUCHER_TYPE.PURCHASE,
      voucherDate: data.voucherDate || new Date(),
      invoiceId: inv._id, invoiceNumber: inv.invoiceNumber,
      vendorId: inv.vendorId, vendorName: inv.vendorName,
      poId: inv.poId, poNumber: inv.poNumber, grnId: inv.grnId, qcId: inv.qcId,
      ...invoiceGrnRefs(inv),
      invoiceAmount: round2(inv.invoiceAmount),
      roundOffAmount: round2(inv.roundOffAmount),
      advancePaid: round2(inv.advancePaid),
      debitNoteAmount: round2(inv.debitNoteAmount),
      netPayableAmount,
      paidAmount: 0,
      balanceAmount: netPayableAmount,
      voucherStatus: VOUCHER_STATUS.DRAFT,
      remarks: data.remarks || '',
    };
    let company = {};
    try {
      const CompanySettings = (await import('../../pricing/company-settings.model.js')).default;
      const s = await CompanySettings.findOne().lean();
      if (s) company = { name: s.companyName, address: s.companyAddress, gstin: s.companyGstin, phone: s.companyPhone, email: s.companyEmail };
    } catch { /* fall back to env */ }
    return buildVoucherPdfBuffer(await withVoucherPdfRefs(doc), company);
  },

  async cancel(id, data, user) {
    const v = await findOrThrow(id);
    if (v.approvalStatus === 'MD_APPROVED') {
      v.activityTimeline.push({ action: 'EDIT_BLOCKED', description: 'Cancel blocked — voucher is MD-signed and locked', actorId: user?._id });
      await v.save();
      throw new AppError('This voucher has been digitally signed by the MD and cannot be cancelled', 400);
    }
    if ([VOUCHER_STATUS.FULLY_PAID, VOUCHER_STATUS.PARTIALLY_PAID, VOUCHER_STATUS.POSTED].includes(v.voucherStatus)) {
      throw new AppError('A posted voucher cannot be cancelled', 400);
    }
    if (v.voucherStatus === VOUCHER_STATUS.CANCELLED) throw new AppError('Voucher is already cancelled', 400);
    v.voucherStatus = VOUCHER_STATUS.CANCELLED;
    v.cancelledAt = new Date();
    if (data.remarks) v.remarks = data.remarks;
    v.updatedBy = user?._id;
    v.activityTimeline.push({ action: 'CANCEL', description: 'Voucher cancelled', actorId: user?._id });
    return v.save();
  },
};

// ── Recycle Bin: a restored voucher ─────────────────────────────────────────
// A purchase voucher comes back only while its invoice has no other voucher
// (and is linked to it again); an expense voucher only while its bill number
// and its PO / GRN link are still free. A cancelled voucher just comes back.
registerRestoreHook('procurement.voucher.check', async ({ voucherId }, { session }) => {
  const v = await VendorVoucher.findById(voucherId).session(session || null).lean();
  if (!v) refuse('The voucher no longer exists.');
  if (v.voucherStatus === VOUCHER_STATUS.CANCELLED) return;
  if (v.invoiceId) {
    const inv = await VendorInvoice.findById(v.invoiceId).session(session || null).select('invoiceNumber invoiceStatus isDeleted voucherId').lean();
    if (!inv || inv.isDeleted) refuse(`Invoice ${v.invoiceNumber || ''} is deleted — restore it first.`.replace('  ', ' '));
    if (inv.invoiceStatus === INVOICE_STATUS.REJECTED) refuse(`Invoice ${inv.invoiceNumber} is rejected now.`);
    const other = await VendorVoucher.findOne({
      invoiceId: v.invoiceId, _id: { $ne: v._id }, isDeleted: { $ne: true }, voucherStatus: { $ne: VOUCHER_STATUS.CANCELLED },
    }).session(session || null).select('voucherNumber').lean();
    if (other) refuse(`Invoice ${inv.invoiceNumber} has another voucher now (${other.voucherNumber}).`);
    return;
  }
  if (isDirectPurchase(v)) {
    try {
      await assertBillNumberFree(v.vendorId, v.invoiceNumber, { excludeVoucherId: v._id });
    } catch (err) {
      refuse(`Can't restore — ${err.message}`);
    }
    return;
  }
  if (v.voucherType === VOUCHER_TYPE.EXPENSE) {
    try {
      await assertNoDuplicateBill(v.vendorId, v.expenseInvoiceNo, v._id);
    } catch (err) {
      refuse(`Can't restore — ${err.message}`);
    }
    const conflict = await expenseLinkConflictAfterWrite({ ...v, isDeleted: false });
    if (conflict) refuse(`Can't restore — ${conflict}`);
  }
});

registerRestoreHook('procurement.voucher.relink', async ({ voucherId, linked }, { session, actor }) => {
  if (!linked) return;
  const v = await VendorVoucher.findById(voucherId).session(session || null).select('invoiceId voucherNumber').lean();
  if (!v?.invoiceId) return;
  await VendorInvoice.updateOne(
    { _id: v.invoiceId, voucherId: null },
    {
      $set: { voucherId: v._id, voucherNumber: v.voucherNumber },
      $push: { activityTimeline: { action: 'VOUCHER_RESTORED', description: `Voucher ${v.voucherNumber} restored from the Recycle Bin — invoice linked again`, actorId: asUser(actor)._id } },
    },
    session ? { session } : undefined,
  );
});
