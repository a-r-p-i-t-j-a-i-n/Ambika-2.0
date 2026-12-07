/**
 * Saved Drafts (Purchase FMS) — every unfinished, saved piece of Purchase work in
 * one list: what counts as a draft per record type, and the one row shape the
 * page shows for all of them. Pure: no DB access (savedDrafts.service queries).
 *
 *   INDENT      Purchase Indent saved as draft (not submitted for approval)
 *   QUOTE_HOLD  Receive Quote 1.02 — items left on hold, waiting to be resumed
 *   PO          Purchase Order saved as draft (not submitted for approval)
 *   GRN         GRN saved as draft (stock not posted)
 *   QC          Incoming QC saved, not completed
 *   VOUCHER     Voucher saved as draft (not posted) — purchase / expense / direct purchase
 */

export const DRAFT_TYPES = [
  { key: 'INDENT',     label: 'Purchase Indent', step: '1.01' },
  { key: 'QUOTE_HOLD', label: 'Quotation on Hold', step: '1.02' },
  { key: 'PO',         label: 'Purchase Order', step: '1.04' },
  { key: 'GRN',        label: 'GRN', step: '1.08' },
  { key: 'QC',         label: 'Incoming QC', step: '1.09' },
  { key: 'VOUCHER',    label: 'Voucher', step: '1.11' },
];
export const DRAFT_TYPE_KEYS = DRAFT_TYPES.map((t) => t.key);

const NOT_DELETED = { isDeleted: { $ne: true } };

/** Mongo filter for the drafts of each type. */
export const DRAFT_FILTERS = {
  INDENT:     { ...NOT_DELETED, approvalStatus: 'DRAFT' },
  QUOTE_HOLD: { ...NOT_DELETED, approvalStatus: 'APPROVED', 'quoteComparativeStep.hold': true, overallStatus: { $ne: 'CLOSED' } },
  // Saved as draft and never submitted — a submitted PO awaiting approval is not a draft.
  PO:         { ...NOT_DELETED, approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED' },
  GRN:        { ...NOT_DELETED, grnStatus: 'DRAFT', stockPosted: { $ne: true } },
  QC:         { ...NOT_DELETED, qcStatus: { $in: ['DRAFT', 'IN_PROGRESS'] } },
  VOUCHER:    { ...NOT_DELETED, voucherStatus: 'DRAFT' },
};

/** Parse `?types=PO,GRN` → known keys (all when none given / none valid). */
export const parseDraftTypes = (raw) => {
  const asked = String(raw || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const known = asked.filter((t) => DRAFT_TYPE_KEYS.includes(t));
  return known.length ? [...new Set(known)] : [...DRAFT_TYPE_KEYS];
};

const nameOf = (u) => (u && typeof u === 'object' ? (u.name || '') : '');
const idOf = (u) => (u && typeof u === 'object' ? String(u._id || '') : (u ? String(u) : ''));
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** "Bearing - 08, DD Sheet +2 more" — the first two item names. */
export const itemsSummary = (items = []) => {
  const names = (items || []).map((i) => i?.itemName || i?.productName || i?.skuCode).filter(Boolean);
  if (!names.length) return '';
  return names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '');
};

const REQUEST_TYPE_LABEL = { MATERIAL_PURCHASE: 'Material', INTERNAL_SERVICE: 'Internal Service' };
const VOUCHER_TYPE_LABEL = { PURCHASE: 'Purchase Voucher', EXPENSE: 'Expense Voucher', DIRECT_PURCHASE: 'Direct Purchase' };
const QC_STATUS_LABEL = { DRAFT: 'Draft', IN_PROGRESS: 'In progress' };

const base = (type, d) => ({
  id: `${type}:${String(d._id)}`,
  type,
  recordId: String(d._id),
  createdById: idOf(d.createdBy),
  createdByName: nameOf(d.createdBy),
  updatedByName: nameOf(d.updatedBy),
  createdAt: d.createdAt || null,
  updatedAt: d.updatedAt || d.createdAt || null,
  amount: null,
  vendor: '',
  reference: '',
  category: '',
  note: '',
});

/** One list row for draft document `d` of `type` (a lean doc, createdBy/updatedBy populated with name). */
export const toDraftRow = (type, d) => {
  const row = base(type, d);
  switch (type) {
    case 'INDENT':
      return {
        ...row,
        number: d.indentNumber || 'Draft indent',
        title: itemsSummary(d.items),
        itemCount: (d.items || []).length,
        reference: d.department || '',
        category: REQUEST_TYPE_LABEL[d.requestType] || '',
        note: d.raisedBy ? `Raised by ${d.raisedBy}` : '',
        link: `/procurement/indents/${d._id}`,
      };
    case 'QUOTE_HOLD': {
      const step = d.quoteComparativeStep || {};
      const held = new Set((step.heldItemIds || []).map(String));
      const heldItems = (d.items || []).filter((it) => held.has(String(it._id)));
      return {
        ...row,
        number: d.indentNumber || 'Indent',
        title: itemsSummary(heldItems) || `${held.size} item${held.size === 1 ? '' : 's'}`,
        itemCount: held.size,
        reference: d.department || '',
        category: 'On hold at 1.02',
        note: `${held.size} of ${(d.items || []).length} item${(d.items || []).length === 1 ? '' : 's'} waiting at Receive Quote`,
        // Who put it on hold, and when.
        createdById: idOf(step.holdBy) || row.createdById,
        createdByName: nameOf(step.holdBy) || row.createdByName,
        createdAt: step.holdAt || row.updatedAt,
        link: `/procurement/indents/${d._id}`,
      };
    }
    case 'PO':
      return {
        ...row,
        number: d.draftNumber || 'Draft PO',
        title: itemsSummary(d.items),
        itemCount: (d.items || []).length,
        vendor: d.vendorName || '',
        reference: (d.indentNumbers?.length ? d.indentNumbers : [d.indentNumber]).filter(Boolean).join(', '),
        amount: num(d.grandTotal),
        category: d.poFormatType ? `${d.poFormatType} format` : '',
        link: `/procurement/purchase-orders/${d._id}`,
      };
    case 'GRN':
      return {
        ...row,
        number: d.grnNumber || 'Draft GRN',
        title: itemsSummary(d.items),
        itemCount: (d.items || []).length,
        vendor: d.vendorName || '',
        reference: (d.poNumbers?.length ? d.poNumbers : [d.poNumber]).filter(Boolean).join(', ') || (d.isWithoutPo ? 'Without PO' : ''),
        amount: num(d.totalValue),
        category: d.invoiceNumber ? `Invoice ${d.invoiceNumber}` : '',
        link: `/procurement/grns/${d._id}`,
      };
    case 'QC':
      return {
        ...row,
        number: d.qcNumber || 'Draft QC',
        title: itemsSummary(d.items),
        itemCount: (d.items || []).length,
        vendor: d.vendorName || '',
        reference: [d.grnNumber, d.poNumber].filter(Boolean).join(' · '),
        category: d.sourceType === 'SERVICE' ? 'Service QC' : 'Goods QC',
        note: QC_STATUS_LABEL[d.qcStatus] || '',
        // A goods QC is filled on its GRN's page.
        link: d.sourceType !== 'SERVICE' && d.grnId ? `/procurement/grns/${d.grnId}#qc` : `/procurement/incoming-qc/${d._id}`,
      };
    case 'VOUCHER': {
      const auto = /prepared automatically/i.test(d.activityTimeline?.[0]?.description || '');
      return {
        ...row,
        number: d.voucherNumber || 'Draft voucher',
        title: d.voucherType === 'EXPENSE'
          ? (d.expenseCategory || 'Expense')
          : (itemsSummary(d.items) || (d.invoiceNumber ? `Invoice ${d.invoiceNumber}` : '')),
        itemCount: (d.items || []).length,
        vendor: d.vendorName || d.partyName || '',
        reference: d.invoiceNumber || d.expenseInvoiceNo || d.poNumber || '',
        amount: num(d.netPayableAmount ?? d.totalAmountPayable),
        category: VOUCHER_TYPE_LABEL[d.voucherType] || '',
        note: auto ? 'Prepared automatically on invoice approval' : '',
        link: `/procurement/vouchers/${d._id}`,
      };
    }
    default:
      return null;
  }
};
