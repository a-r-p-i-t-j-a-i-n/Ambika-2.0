/**
 * Shared meta for the MD Approval screen (GET /approvals).
 *
 * MD identity mirrors the backend's `requireApprovalRole('MD')`: the legacy
 * single `role` field OR the v2 `roles[]` array. Deliberately NOT `isRoot` —
 * root access can be granted as a permission, but approving cannot. Gating
 * here is a UX courtesy; the server is authoritative.
 */
export const isMdUser = (user) => user?.role === 'MD' || (Array.isArray(user?.roles) && user.roles.includes('MD'));

// Approval status on the screen — tracked independently of the document's workflow.
export const MD_VIEW_STATUS = {
  PENDING:   { label: 'Pending',   tone: 'amber', color: '#b45309' },
  APPROVED:  { label: 'Approved',  tone: 'blue',  color: '#1d4ed8' },
  REJECTED:  { label: 'Rejected',  tone: 'red',   color: '#be123c' },
  COMPLETED: { label: 'Completed', tone: 'green', color: '#15803d' },
};
export const MD_VIEW_STATUSES = Object.keys(MD_VIEW_STATUS);

/**
 * MD REVIEW is not MD APPROVAL. A normal PO the system approved needs no approval from the MD, but is queued for his
 * Review & Sign. It is a track of its own, shown beside the approval status and counted separately, so a pending
 * review never reads as a pending approval. Same keys as the backend (approvals/approvalPhases.js REVIEW).
 */
export const MD_REVIEW_STATUS = {
  PENDING_REVIEW: { label: 'Pending Review',    tone: 'indigo', color: '#4338ca', chipBg: '#e0e7ff' },
  REVIEWED:       { label: 'Reviewed & Signed', tone: 'green',  color: '#15803d', chipBg: '#dcfce7' },
};
export const isReviewStatus = (key) => Boolean(MD_REVIEW_STATUS[key]);

/**
 * The approval phases of Purchase FMS — same keys, order and names as the
 * backend (modules/approvals/approvalPhases.js), which also sends the counts.
 * `hint` is the card's one-line explanation of who decides / what waits.
 */
export const MD_APPROVAL_PHASES = [
  { value: 'PO_APPROVAL',     label: 'PO Approval',             code: '1.4',  hint: 'Submitted purchase orders' },
  { value: 'RATE_CHANGE',     label: 'Rate / Unit Change',      code: '1.4',  hint: 'PO rate ≠ vendor rate' },
  { value: 'ADVANCE_PAYMENT', label: 'Advance Payments',        code: '1.7',  hint: 'MD sign-off · gates advance', gatesPayment: true },
  { value: 'GRN',             label: 'GRN & QC',                code: '1.8',  hint: 'MD sign-off · audit only' },
  { value: 'BILL_PASSING',    label: 'Bill Passing / Voucher',  code: '1.11', hint: 'MD sign-off · gates Final Payment', gatesPayment: true },
];
export const MD_PHASE_BY_KEY = Object.fromEntries(MD_APPROVAL_PHASES.map((p) => [p.value, p]));

// Kept for older imports: the engine-backed modules.
export const MD_APPROVAL_MODULES = MD_APPROVAL_PHASES;

/** Rows from the MD's own sign-off engine (GRN / voucher / PI) vs read from PO / invoice / rate-change records. */
export const isEngineRow = (row) => row?.source ? row.source === 'ENGINE' : Boolean(row?.documentType);

export const fmtINR = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A PI whose advance payment is waiting for the MD's signature. */
export const piWaitsForMd = (pi) => pi?.mdApprovalStatus === 'READY_FOR_MD_APPROVAL';

/**
 * The MD Approval drawer's row (the GET /approvals row shape) built from a PI,
 * so the advance-payment screens open the same review → sign → approve the MD
 * Approval page uses. The drawer reads the approval itself for its PDF,
 * history and signed state; these fields only fill its header and summary.
 */
export const piApprovalRow = (pi) => {
  const approved = pi?.mdApprovalStatus === 'MD_APPROVED';
  return {
    documentType: 'PROFORMA_INVOICE',
    documentId: pi?._id,
    documentNumber: pi?.piNumber || '',
    documentLabel: 'Proforma Invoice',
    module: 'Advance Payments',
    vendorName: pi?.vendorName || '',
    amount: Number(pi?.totalValue) || 0,
    documentDate: pi?.piDate || null,
    workflowLabel: Number(pi?.paidAmount) > 0 ? 'Advance Partly Paid' : 'Advance Payment Pending',
    gatesPayment: true,
    engineStatus: approved ? 'APPROVED' : 'PENDING',
    approvalStatus: approved ? 'APPROVED' : 'PENDING',
    detailPath: `/procurement/proforma-invoices/${pi?._id}`,
    unsignedPdfUrl: pi?.mdApprovalPdfUrl || '',
  };
};
