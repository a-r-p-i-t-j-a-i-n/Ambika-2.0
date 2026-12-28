/**
 * "Invoice Received" on a GRN — Purchase FMS Step 1.10.
 *
 * Step 1.10 is only a status: has the vendor's invoice reached us for this
 * delivery? It lives on the GRN (a GRN is what the vendor's invoice bills) and is
 * set either on the GRN form (Yes at GRN completion → 1.10 is done by itself) or
 * later by the 1.10 doer. It never creates a vendor invoice: the invoice (number,
 * date, copy, quantities, rates, GST) is entered at Step 1.11, Bill Passing.
 *
 * Stored in `invoiceReceived`: true (received), false (not received yet — 1.10 stays pending and 1.11 cannot start), or
 * absent on a GRN saved before this field. What an absent value means is READ, never written: see
 * grnInvoiceReceivedState.js (a live invoice already entered against the GRN = received, none = still waiting).
 *
 * Pure — no DB access.
 */

export const INVOICE_RECEIVED_VIA = {
  GRN: 'GRN',               // chosen on the GRN form, stamped when the GRN completed
  STEP_1_10: 'STEP_1_10',   // marked by the 1.10 doer
  CORRECTION: 'CORRECTION', // changed while correcting a completed GRN
};

/** The audit fields written together with `invoiceReceived: true`. */
export const invoiceReceivedStamp = (user, via, now = new Date()) => ({
  invoiceReceivedAt: now,
  invoiceReceivedById: user?._id || null,
  invoiceReceivedByName: user?.name || '',
  invoiceReceivedVia: via,
});

/** The audit fields cleared when a GRN goes back to "not received". */
export const INVOICE_RECEIVED_CLEARED = {
  invoiceReceivedAt: null, invoiceReceivedById: null, invoiceReceivedByName: '', invoiceReceivedVia: '',
};

export const INVOICE_NOT_RECEIVED_MESSAGE = 'The vendor invoice has not been marked as received for this GRN. '
  + 'Mark "Invoice Received" first (Step 1.10, or on the GRN).';
