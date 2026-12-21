// Why a Purchase Order is NOT offered in the GRN form's PO picker / cannot take a GRN ('' = it can).
// Mirrors grn.service.js create(): released (or already receiving), PI settled,
// PI-Required order kept, not closed. The material Follow-up (Step 1.05) is
// OPTIONAL — it never gates a GRN and no Final Material Date is needed.

// Same list as the server's PI_SETTLED_FOR_GRN.
const PI_SETTLED = ['NOT_RECEIVED', 'PI_NOT_REQUIRED', 'PI_APPROVED', 'READY_FOR_ADVANCE_PAYMENT', 'PAYMENT_COMPLETED'];
// Same as poPiRequired.js (PI_STAGE_DONE / ADVANCE_PAID): PI Required = Yes opens the next step once an advance is paid.
const PI_STAGE_DONE = ['PAYMENT_COMPLETED', 'PI_NOT_REQUIRED'];
const ADVANCE_PAID = ['PART_PAID', 'COMPLETED', 'NOT_REQUIRED'];

export const grnPoBlockReason = (po) => {
  if (!po) return '';
  const no = po.poNumber || 'This PO';
  if (po.poStatus === 'CANCELLED') return `${no} is cancelled.`;
  if (po.poStatus === 'FULLY_RECEIVED') return `${no} is already fully received.`;
  if (po.poStatus === 'CLOSED') return `${no} is closed.`;
  if (po.approvalStatus !== 'APPROVED') return `${no} is not approved yet.`;
  if (!['RELEASED_TO_VENDOR', 'PARTIAL_RECEIVED'].includes(po.poStatus)) {
    return `${no} is not released to the vendor yet.`;
  }
  if (!PI_SETTLED.includes(po.piStatus)) return `${no}'s PI (${po.piNumber || 'PI'}) is still waiting for approval (Step 1.06).`;
  if (po.piRequired === true && !PI_STAGE_DONE.includes(po.piStatus) && !ADVANCE_PAID.includes(po.advancePaymentStatus)) {
    return `${no} is marked "PI Required: Yes" — record its PI (Step 1.06) and an advance payment, any amount (Step 1.07), before the GRN.`;
  }
  return '';
};
