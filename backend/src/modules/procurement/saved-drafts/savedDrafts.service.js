/**
 * Saved Drafts (Purchase FMS) — reads the drafts of every Purchase record type
 * (savedDrafts.rules.js) and returns them as one list, newest change first.
 * Read-only: nothing here writes.
 */
import PurchaseIndent from '../indent/indent.model.js';
import VendorPurchaseOrder from '../purchase-order/purchaseOrder.model.js';
import GoodsReceiptNote from '../grn/grn.model.js';
import IncomingQC from '../incoming-qc/incomingQc.model.js';
import VendorVoucher from '../voucher/voucher.model.js';
import { DRAFT_FILTERS, DRAFT_TYPES, parseDraftTypes, toDraftRow } from './savedDrafts.rules.js';

// Drafts are few; this only bounds a pathological case.
const PER_TYPE_CAP = 1000;
const WHO = 'name';

const fetchers = {
  INDENT: () => PurchaseIndent.find(DRAFT_FILTERS.INDENT)
    .select('indentNumber items.itemName items.skuCode department raisedBy requestType createdBy updatedBy createdAt updatedAt'),
  QUOTE_HOLD: () => PurchaseIndent.find(DRAFT_FILTERS.QUOTE_HOLD)
    .select('indentNumber items._id items.itemName items.skuCode department quoteComparativeStep.hold quoteComparativeStep.heldItemIds quoteComparativeStep.holdAt quoteComparativeStep.holdBy createdBy updatedBy createdAt updatedAt')
    .populate('quoteComparativeStep.holdBy', WHO),
  PO: () => VendorPurchaseOrder.find(DRAFT_FILTERS.PO)
    .select('draftNumber vendorName grandTotal items.itemName items.skuCode indentNumber indentNumbers poFormatType createdBy updatedBy createdAt updatedAt'),
  GRN: () => GoodsReceiptNote.find(DRAFT_FILTERS.GRN)
    .select('grnNumber vendorName poNumber poNumbers isWithoutPo invoiceNumber totalValue items.itemName items.skuCode createdBy updatedBy createdAt updatedAt'),
  QC: () => IncomingQC.find(DRAFT_FILTERS.QC)
    .select('qcNumber qcStatus sourceType grnId grnNumber poNumber vendorName items.itemName items.skuCode createdBy updatedBy createdAt updatedAt'),
  VOUCHER: () => VendorVoucher.find(DRAFT_FILTERS.VOUCHER)
    .select({
      voucherNumber: 1, voucherType: 1, vendorName: 1, partyName: 1, netPayableAmount: 1, totalAmountPayable: 1,
      invoiceNumber: 1, expenseInvoiceNo: 1, poNumber: 1, expenseCategory: 1, 'items.itemName': 1, 'items.skuCode': 1,
      createdBy: 1, updatedBy: 1, createdAt: 1, updatedAt: 1, activityTimeline: { $slice: 1 },
    }),
};

const time = (d) => (d ? new Date(d).getTime() : 0);

export const savedDraftsService = {
  /** { rows, counts: { TYPE: n }, types, capped } — `types` = comma list (all by default). */
  async list({ types } = {}) {
    const wanted = parseDraftTypes(types);
    const perType = await Promise.all(wanted.map(async (type) => {
      const docs = await fetchers[type]()
        .populate('createdBy', WHO)
        .populate('updatedBy', WHO)
        .sort({ updatedAt: -1 })
        .limit(PER_TYPE_CAP)
        .lean();
      return docs.map((d) => toDraftRow(type, d)).filter(Boolean);
    }));
    const rows = perType.flat().sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
    const counts = Object.fromEntries(wanted.map((t, i) => [t, perType[i].length]));
    return {
      rows,
      counts,
      types: DRAFT_TYPES.filter((t) => wanted.includes(t.key)),
      capped: perType.some((r) => r.length >= PER_TYPE_CAP),
    };
  },
};
