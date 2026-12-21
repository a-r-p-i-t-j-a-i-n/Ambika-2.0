/**
 * MD Approval dashboard phases — classification of every approval record into
 * exactly one phase + status, and the per-phase counts. Pure, no database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_PHASES, ENGINE_PHASE_BY_TYPE, classifyPo, classifyPoReview, classifyInvoice, classifyRateChange, summarizeByPhase, phaseOfRow, REVIEW,
} from '../approvalPhases.js';
import { summarizeApprovalRows, scopeApprovalRows, sortApprovalRows } from '../approval.policy.js';

test('phases are the Purchase FMS approval steps, in step order, each engine type mapped once', () => {
  assert.deepEqual(APPROVAL_PHASES.map((p) => p.key), ['PO_APPROVAL', 'RATE_CHANGE', 'ADVANCE_PAYMENT', 'GRN', 'BILL_PASSING']);
  assert.deepEqual(ENGINE_PHASE_BY_TYPE, { PROFORMA_INVOICE: 'ADVANCE_PAYMENT', GRN: 'GRN', VOUCHER: 'BILL_PASSING' });
  assert.deepEqual(APPROVAL_PHASES.filter((p) => p.gatesPayment).map((p) => p.key), ['ADVANCE_PAYMENT', 'BILL_PASSING']);
});

test('PO: submitted draft = Pending; working copy / cancelled draft = not an approval', () => {
  assert.equal(classifyPo({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED' }).approvalStatus, 'PENDING');
  assert.equal(classifyPo({ approvalStatus: 'DRAFT', poStatus: 'DRAFT' }).approvalStatus, 'PENDING', 'missing submissionStatus = legacy = submitted');
  assert.equal(classifyPo({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED' }), null);
  assert.equal(classifyPo({ approvalStatus: 'DRAFT', poStatus: 'CANCELLED', submissionStatus: 'SUBMITTED' }), null);
  assert.match(classifyPo({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', newVendorApproval: { isRequired: true } }).workflowLabel, /New vendor/);
});

test('PO: approved = Approved while open, Completed once received / closed / cancelled; rejected = Rejected', () => {
  for (const s of ['APPROVED', 'RELEASED_TO_VENDOR', 'PARTIAL_RECEIVED']) assert.equal(classifyPo({ approvalStatus: 'APPROVED', poStatus: s }).approvalStatus, 'APPROVED', s);
  for (const s of ['FULLY_RECEIVED', 'CLOSED', 'CANCELLED']) assert.equal(classifyPo({ approvalStatus: 'APPROVED', poStatus: s }).approvalStatus, 'COMPLETED', s);
  assert.equal(classifyPo({ approvalStatus: 'REJECTED', poStatus: 'DRAFT' }).approvalStatus, 'REJECTED');
});

test('vendor invoice: the Vendor Invoices list buckets', () => {
  const s = (invoiceStatus) => classifyInvoice({ invoiceStatus })?.approvalStatus;
  assert.equal(s('DRAFT'), 'PENDING');
  assert.equal(s('RECEIVED'), 'PENDING');
  assert.equal(s('APPROVED'), 'APPROVED');
  assert.equal(s('PAYMENT_PENDING'), 'APPROVED');
  assert.equal(s('PAYMENT_COMPLETED'), 'COMPLETED');
  assert.equal(s('REJECTED'), 'REJECTED');
  assert.equal(s('???'), undefined);
});

test('rate change: pending / approved / rejected; withdrawn is not an approval', () => {
  assert.equal(classifyRateChange({ status: 'PENDING' }).approvalStatus, 'PENDING');
  assert.equal(classifyRateChange({ status: 'APPROVED' }).approvalStatus, 'APPROVED');
  assert.equal(classifyRateChange({ status: 'REJECTED' }).approvalStatus, 'REJECTED');
  assert.equal(classifyRateChange({ status: 'WITHDRAWN' }), null);
});

const rows = [
  { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'PENDING', vendorName: 'Avani', documentNumber: 'PO-1', requestedAt: '2026-12-01' },
  { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'REJECTED', vendorName: 'Beta', documentNumber: 'PO-2', requestedAt: '2026-12-01' },
  { phase: 'RATE_CHANGE', source: 'RATE_CHANGE', approvalStatus: 'APPROVED', vendorName: 'Avani', documentNumber: 'RC-1', requestedAt: '2026-12-02' },
  { documentType: 'GRN', source: 'ENGINE', phase: 'GRN', approvalStatus: 'PENDING', vendorName: 'Avani', documentNumber: 'GRN-1', requestedAt: '2026-12-02' },
  { documentType: 'VOUCHER', source: 'ENGINE', phase: 'BILL_PASSING', approvalStatus: 'PENDING', gatesPayment: true, vendorName: 'Beta', documentNumber: 'PV-1', requestedAt: '2026-12-03' },
  { documentType: 'VOUCHER', source: 'ENGINE', phase: 'BILL_PASSING', approvalStatus: 'COMPLETED', gatesPayment: true, vendorName: 'Avani', documentNumber: 'PV-0', requestedAt: '2026-11-03' },
];

test('per-phase counts: every phase present, each row counted once, totals add up to the overall summary', () => {
  const phases = summarizeByPhase(rows);
  assert.equal(phases.length, 5);
  const by = Object.fromEntries(phases.map((p) => [p.key, p]));
  assert.deepEqual(
    [by.PO_APPROVAL.total, by.PO_APPROVAL.pending, by.PO_APPROVAL.rejected],
    [2, 1, 1],
  );
  assert.equal(by.ADVANCE_PAYMENT.total, 0);
  assert.deepEqual([by.BILL_PASSING.pending, by.BILL_PASSING.completed], [1, 1]);
  const overall = summarizeApprovalRows(rows);
  for (const k of ['total', 'pending', 'approved', 'rejected', 'completed']) {
    assert.equal(phases.reduce((s, p) => s + p[k], 0), overall[k], k);
  }
  assert.equal(overall.paymentBlocked, 1);
  assert.equal(overall.mdSignPending, 2, 'GRN + voucher; the pending PO is not an MD sign-off');
});

test('phase scope + phaseOfRow (engine rows without a phase fall back to their document type)', () => {
  assert.deepEqual(scopeApprovalRows(rows, { phase: 'BILL_PASSING' }).map((r) => r.documentNumber), ['PV-1', 'PV-0']);
  assert.deepEqual(scopeApprovalRows(rows, { phase: 'PO_APPROVAL', vendor: 'Avani' }).map((r) => r.documentNumber), ['PO-1']);
  assert.equal(phaseOfRow({ documentType: 'PROFORMA_INVOICE' }), 'ADVANCE_PAYMENT');
});

// ── MD Review & Sign — a track beside approval, never mixed into it ─────────────────────────────────────────────
test('review: only a system-approved PO is in the review track; cancelled-before-review, legacy and approver-signed are not', () => {
  const approved = { approvalStatus: 'APPROVED', poStatus: 'APPROVED' };
  assert.equal(classifyPoReview({ ...approved, mdReview: { status: 'PENDING' } }), REVIEW.PENDING);
  assert.equal(classifyPoReview({ ...approved, mdReview: { status: 'SIGNED' } }), REVIEW.DONE);
  assert.equal(classifyPoReview({ ...approved, poStatus: 'RELEASED_TO_VENDOR', mdReview: { status: 'PENDING' } }), REVIEW.PENDING, 'release does not take it out of the queue');
  assert.equal(classifyPoReview({ ...approved }), null, 'a PO approved before reviews existed is never enrolled');
  assert.equal(classifyPoReview({ ...approved, approval: { signingLocation: { status: 'AUTOMATIC' } } }), null, 'AUTOMATIC alone (historic) is not enrolment');
  assert.equal(classifyPoReview({ ...approved, poStatus: 'CANCELLED', mdReview: { status: 'PENDING' } }), null);
  assert.equal(classifyPoReview({ ...approved, poStatus: 'CANCELLED', mdReview: { status: 'SIGNED' } }), REVIEW.DONE, 'history stays');
  assert.equal(classifyPoReview({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', mdReview: { status: 'PENDING' } }), null);
  // The operational approval status is untouched by the review state.
  assert.equal(classifyPo({ ...approved, mdReview: { status: 'PENDING' } }).approvalStatus, 'APPROVED');
});

test('review counts are separate from the approval counts, and each PO is counted once', () => {
  const rs = [
    { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'APPROVED', reviewStatus: 'PENDING_REVIEW', documentNumber: 'PO-A', requestedAt: '2026-12-10' },
    { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'APPROVED', reviewStatus: 'REVIEWED', documentNumber: 'PO-B', requestedAt: '2026-12-09' },
    { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'PENDING', documentNumber: 'PO-C', requestedAt: '2026-12-11' },
    { phase: 'PO_APPROVAL', source: 'PO', approvalStatus: 'APPROVED', documentNumber: 'PO-D', requestedAt: '2026-12-01' },
  ];
  const po = summarizeByPhase(rs).find((p) => p.key === 'PO_APPROVAL');
  assert.deepEqual([po.total, po.pending, po.approved, po.pendingReview, po.reviewed], [4, 1, 3, 1, 1]);
  const overall = summarizeApprovalRows(rs);
  assert.deepEqual([overall.pending, overall.pendingReview, overall.reviewed, overall.mdSignPending], [1, 1, 1, 0], 'a pending review is not a pending approval');
  // Waiting-for-the-MD rows (approval or review) sort first, oldest first.
  assert.deepEqual(sortApprovalRows(rs).map((r) => r.documentNumber), ['PO-A', 'PO-C', 'PO-B', 'PO-D']);
});
