/**
 * The EFFECTIVE "Invoice Received" of a GRN — what Steps 1.10 / 1.11 act on. Read-only: it never writes to a GRN.
 *
 *   flag true      → Yes   (explicit: chosen on the GRN, or marked at 1.10, or corrected)
 *   flag false     → No    (explicit)
 *   flag undefined → a GRN saved before the field existed. Its invoice status is read from what exists:
 *                      a live vendor invoice already entered against it  → Yes (that invoice is the proof)
 *                      none                                              → No  (still waiting — 1.10 stays pending)
 *
 * "Live" = not deleted and not rejected — the same test the correction guard uses. Nothing is stamped on the old
 * GRN: its record, its invoices, vouchers, payments and task history stay exactly as they were. The moment someone
 * marks it Yes (or an invoice is entered) the answer changes by itself; a deleted / rejected invoice puts it back to No.
 */
import GoodsReceiptNote, { GRN_STATUS } from './grn.model.js';
import VendorInvoice, { INVOICE_STATUS } from '../vendor-invoice/vendorInvoice.model.js';

const POSTED = [GRN_STATUS.PARTIAL_RECEIVED, GRN_STATUS.FULLY_RECEIVED];

/** Map grnId(string) → date of its first live invoice, for the given GRNs (or every GRN that has one). */
export const liveInvoiceByGrn = async (grnIds = null) => {
  const match = { isDeleted: { $ne: true }, invoiceStatus: { $ne: INVOICE_STATUS.REJECTED } };
  if (grnIds) {
    const ids = [...new Set(grnIds.map(String))];
    if (!ids.length) return new Map();
    match.$or = [{ grnId: { $in: ids } }, { grnIds: { $in: ids } }];
  }
  const rows = await VendorInvoice.find(match).select('grnId grnIds createdAt').lean();
  const out = new Map();
  for (const r of rows) {
    for (const g of new Set([r.grnId, ...(r.grnIds || [])].filter(Boolean).map(String))) {
      if (!out.has(g) || (r.createdAt && r.createdAt < out.get(g))) out.set(g, r.createdAt || new Date(0));
    }
  }
  return out;
};

/** true / false for one GRN, given the invoice map (see liveInvoiceByGrn). */
export const effectiveInvoiceReceived = (grn, invoiced) => {
  if (grn?.invoiceReceived === true) return true;
  if (grn?.invoiceReceived === false) return false;
  return Boolean(invoiced?.has(String(grn?._id)));
};

/** A response copy of the GRN carrying the effective answer (the stored record is not touched). */
export const withInvoiceReceived = (grn, invoiced) => {
  const plain = typeof grn?.toObject === 'function' ? grn.toObject() : { ...grn };
  const effective = effectiveInvoiceReceived(plain, invoiced);
  const out = { ...plain, invoiceReceivedEffective: effective };
  if (plain.invoiceReceived === undefined && effective) {
    // Derived from an existing invoice: shown as received on that date, not as a stamp anyone made.
    out.invoiceReceivedDerived = true;
    out.invoiceReceivedAt = plain.invoiceReceivedAt || invoiced.get(String(plain._id)) || null;
    out.invoiceReceivedVia = plain.invoiceReceivedVia || 'EXISTING_INVOICE';
  }
  return out;
};

export const withInvoiceReceivedMany = async (grns) => {
  const list = grns || [];
  const needs = list.filter((g) => g?.invoiceReceived === undefined && g?._id);
  const invoiced = needs.length ? await liveInvoiceByGrn(needs.map((g) => g._id)) : new Map();
  return list.map((g) => withInvoiceReceived(g, invoiced));
};

/** Completed, PO-backed GRNs whose invoice is effectively NOT received — the Step 1.10 pending set (full docs, lean). */
export const findGrnsAwaitingInvoice = async () => {
  const grns = await GoodsReceiptNote.find({
    isDeleted: { $ne: true }, grnStatus: { $in: POSTED }, isWithoutPo: { $ne: true }, invoiceReceived: { $ne: true },
  }).lean();
  const unflagged = grns.filter((g) => g.invoiceReceived === undefined);
  const invoiced = unflagged.length ? await liveInvoiceByGrn(unflagged.map((g) => g._id)) : new Map();
  return grns.filter((g) => !effectiveInvoiceReceived(g, invoiced));
};

/** Mongo filter for the 1.10 lists: YES = effectively received, NO = effectively not received. */
export const invoiceReceivedFilter = async (which) => {
  const invoiced = [...(await liveInvoiceByGrn()).keys()];
  if (which === 'YES') return { $or: [{ invoiceReceived: true }, { invoiceReceived: { $exists: false }, _id: { $in: invoiced } }] };
  return { $or: [{ invoiceReceived: false }, { invoiceReceived: { $exists: false }, _id: { $nin: invoiced } }] };
};
