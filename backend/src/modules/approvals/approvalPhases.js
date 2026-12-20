/**
 * MD Approval dashboard — the approval PHASES of Purchase FMS and how each
 * record is classified. Pure: no database (unit-tested on its own).
 *
 * Every approval the dashboard lists is a REAL record that already exists —
 * nothing is copied into a second approval store:
 *
 *   phase            step   record                        who decides (existing rules)
 *   PO_APPROVAL      1.4    VendorPurchaseOrder           PO approvers / MD; new-vendor POs: MD or purchase approver
 *   RATE_CHANGE      1.4    RateChangeRequest             MD or purchase approver (+ rate-change approvers)
 *   ADVANCE_PAYMENT  1.7    DocumentApproval PROFORMA_INVOICE   MD sign-off — gates the advance payment
 *   GRN              1.8    DocumentApproval GRN          MD sign-off — recorded only, never blocks QC
 *   BILL_PASSING     1.11   DocumentApproval VOUCHER      MD sign-off — gates the Final Payment (1.13)
 *
 * Vendor invoices (1.10) are not an approval here: saving one in 1.10 prepares
 * its voucher, and the MD reviews, signs & approves that voucher in 1.11.
 *
 * Final Payment (1.13) has no approval of its own: its only approval is the
 * Bill Passing Voucher's MD sign-off, so it is not a separate phase.
 *
 * Each record lands in exactly one phase and exactly one status:
 *   PENDING    awaiting the decision
 *   APPROVED   approved, the record's own workflow is still running
 *   REJECTED   rejected (PO, vendor invoice, rate change — the MD engine has no reject)
 *   COMPLETED  approved and the record's workflow is closed
 * Records that left the approval path without a decision (a submitted PO
 * cancelled before approval, a rate change withdrawn) are not approvals any
 * more and are not listed.
 */

export const APPROVAL_PHASES = [
  { key: 'PO_APPROVAL',     label: 'PO Approval',             code: '1.4',  source: 'PO',             gatesPayment: false },
  { key: 'RATE_CHANGE',     label: 'Rate / Unit Change',      code: '1.4',  source: 'RATE_CHANGE',    gatesPayment: false },
  { key: 'ADVANCE_PAYMENT', label: 'Advance Payments',        code: '1.7',  source: 'ENGINE', documentType: 'PROFORMA_INVOICE', gatesPayment: true },
  { key: 'GRN',             label: 'GRN & QC',                code: '1.8',  source: 'ENGINE', documentType: 'GRN',              gatesPayment: false },
  { key: 'BILL_PASSING',    label: 'Bill Passing / Voucher',  code: '1.11', source: 'ENGINE', documentType: 'VOUCHER',          gatesPayment: true },
];

export const APPROVAL_PHASE_KEYS = APPROVAL_PHASES.map((p) => p.key);
export const PHASE_BY_KEY = Object.fromEntries(APPROVAL_PHASES.map((p) => [p.key, p]));
export const ENGINE_PHASE_BY_TYPE = Object.fromEntries(
  APPROVAL_PHASES.filter((p) => p.documentType).map((p) => [p.documentType, p.key]),
);

export const VIEW = { PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED', COMPLETED: 'COMPLETED' };

/**
 * MD REVIEW is not MD APPROVAL. A normal PO the system approved needs no approval from the MD, but is queued for his
 * Review & Sign (purchase-order/poSigning.js: mdReview). It is tracked beside the approval status — the row keeps its
 * APPROVED / COMPLETED approval status — and is counted separately, so a pending review never reads as a pending approval.
 *   PENDING_REVIEW   approved by the system, waiting for the MD to review and sign
 *   REVIEWED         the MD has reviewed and signed it
 */
export const REVIEW = { PENDING: 'PENDING_REVIEW', DONE: 'REVIEWED' };
export const REVIEW_STATUSES = Object.values(REVIEW);

export const phaseOfRow = (row) => row?.phase || ENGINE_PHASE_BY_TYPE[row?.documentType] || null;

// ── Purchase Orders ──────────────────────────────────────────────────────────
const PO_CLOSED = ['FULLY_RECEIVED', 'CLOSED', 'CANCELLED'];
const PO_WORKFLOW_LABEL = {
  APPROVED: 'Approved · Not released',
  RELEASED_TO_VENDOR: 'Released to vendor',
  PARTIAL_RECEIVED: 'Partially received',
  FULLY_RECEIVED: 'Fully received',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled after approval',
};

/**
 * The MD-review state of a PO row, or null when the PO is not in the review track: a PO approved by an approver's own
 * signing decision, a PO approved before reviews existed, or one cancelled before it was reviewed.
 */
export const classifyPoReview = (po) => {
  if (po?.approvalStatus !== 'APPROVED') return null;
  if (po.mdReview?.status === 'SIGNED') return REVIEW.DONE;
  if (po.mdReview?.status === 'PENDING' && po.poStatus !== 'CANCELLED') return REVIEW.PENDING;
  return null;
};

/** A missing submissionStatus is a PO from before submission existed — submitted. */
const poSubmitted = (po) => po?.submissionStatus !== 'NOT_SUBMITTED';

export const classifyPo = (po) => {
  if (!po) return null;
  if (po.approvalStatus === 'APPROVED') {
    const closed = PO_CLOSED.includes(po.poStatus);
    return {
      approvalStatus: closed ? VIEW.COMPLETED : VIEW.APPROVED,
      workflowLabel: PO_WORKFLOW_LABEL[po.poStatus] || 'Approved',
      workflowCompleted: closed,
    };
  }
  if (po.approvalStatus === 'REJECTED') return { approvalStatus: VIEW.REJECTED, workflowLabel: 'Rejected', workflowCompleted: true };
  // DRAFT: only a submitted, live draft waits for approval; a working copy or a
  // cancelled draft is not in the approval queue.
  if (po.approvalStatus === 'DRAFT' && poSubmitted(po) && po.poStatus !== 'CANCELLED') {
    return {
      approvalStatus: VIEW.PENDING,
      workflowLabel: po.newVendorApproval?.isRequired ? 'Awaiting approval · New vendor' : 'Awaiting approval',
      workflowCompleted: false,
    };
  }
  return null;
};

// ── Vendor invoices — the same buckets as the Vendor Invoices list's own cards ─
export const classifyInvoice = (inv) => {
  switch (inv?.invoiceStatus) {
    case 'DRAFT':             return { approvalStatus: VIEW.PENDING, workflowLabel: 'Awaiting invoice document', workflowCompleted: false };
    case 'RECEIVED':          return { approvalStatus: VIEW.PENDING, workflowLabel: 'Awaiting approval', workflowCompleted: false };
    case 'APPROVED':
    case 'PAYMENT_PENDING':   return { approvalStatus: VIEW.APPROVED, workflowLabel: 'Approved · Payment pending', workflowCompleted: false };
    case 'PAYMENT_COMPLETED': return { approvalStatus: VIEW.COMPLETED, workflowLabel: 'Paid', workflowCompleted: true };
    case 'REJECTED':          return { approvalStatus: VIEW.REJECTED, workflowLabel: 'Rejected', workflowCompleted: true };
    default:                  return null;
  }
};

// ── Rate / unit change requests — the decision IS the change, so no COMPLETED ─
export const RATE_CHANGE_LABEL = { RATE: 'Rate Change', UNIT: 'Unit Change', RATE_UNIT: 'Rate + Unit Change' };
export const classifyRateChange = (rc) => {
  switch (rc?.status) {
    case 'PENDING':  return { approvalStatus: VIEW.PENDING, workflowLabel: 'Awaiting decision · PO on hold', workflowCompleted: false };
    case 'APPROVED': return { approvalStatus: VIEW.APPROVED, workflowLabel: 'Vendor rate updated', workflowCompleted: true };
    case 'REJECTED': return { approvalStatus: VIEW.REJECTED, workflowLabel: 'Rejected · Vendor rate kept', workflowCompleted: true };
    default:         return null; // WITHDRAWN — no longer an approval
  }
};

const emptyCounts = () => ({ total: 0, pending: 0, approved: 0, rejected: 0, completed: 0, pendingReview: 0, reviewed: 0 });
const bump = (c, status, review) => {
  c.total += 1;
  if (review === REVIEW.PENDING) c.pendingReview += 1;
  else if (review === REVIEW.DONE) c.reviewed += 1;
  if (status === VIEW.PENDING) c.pending += 1;
  else if (status === VIEW.APPROVED) c.approved += 1;
  else if (status === VIEW.REJECTED) c.rejected += 1;
  else if (status === VIEW.COMPLETED) c.completed += 1;
};

/** One card per phase, in step order, with its counts by status (zeros included). */
export const summarizeByPhase = (rows) => {
  const by = Object.fromEntries(APPROVAL_PHASES.map((p) => [p.key, emptyCounts()]));
  for (const r of rows) {
    const key = phaseOfRow(r);
    if (by[key]) bump(by[key], r.approvalStatus, r.reviewStatus);
  }
  return APPROVAL_PHASES.map((p) => ({
    key: p.key, label: p.label, code: p.code, gatesPayment: p.gatesPayment, ...by[p.key],
  }));
};
