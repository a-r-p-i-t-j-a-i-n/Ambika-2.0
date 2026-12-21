/**
 * "PI Required?" on a PO (Step 1.4) — decides the order of the steps after
 * release. Pure rules, no DB access.
 *
 *   No  (default)  Release → 1.08 GRN → 1.09 QC …   (1.05 Follow-up is OPTIONAL, any time)
 *   Yes            Release → 1.06 PI → 1.07 Advance Payment → 1.08 GRN → 1.09 QC …
 *                  (1.05 Follow-up is OPTIONAL; it never gates the GRN)
 *
 * With Yes the Follow-up waits until an advance has been paid — ANY amount: a
 * part payment is enough (the PO's advancePaymentStatus PART_PAID / COMPLETED,
 * kept by the Advance Payment module), or the PI was marked Not Required after
 * all. The rest of the advance can still be paid while the follow-up runs.
 */

/** PI statuses that end the PI → Advance stage of a PI-required PO. */
export const PI_STAGE_DONE = ['PAYMENT_COMPLETED', 'PI_NOT_REQUIRED'];

/** PO advancePaymentStatus values that let the Follow-up start (some advance paid, or none needed). */
export const ADVANCE_PAID = ['PART_PAID', 'COMPLETED', 'NOT_REQUIRED'];

/**
 * The PO's advancePaymentStatus for its PI as it now stands: nothing paid →
 * NOT_STARTED, some paid → PART_PAID, settled (paid up or closed short) → COMPLETED.
 */
export const poAdvanceStatusFor = (pi) => {
  if (!(Number(pi?.paidAmount) > 0)) return 'NOT_STARTED';
  return pi?.piStatus === 'PAYMENT_COMPLETED' ? 'COMPLETED' : 'PART_PAID';
};

/** Mongo filter part: POs whose Follow-up may start (PI not required, or its advance settled). */
export const FOLLOW_UP_UNBLOCKED = {
  $or: [
    { piRequired: { $ne: true } },
    { piStatus: { $in: PI_STAGE_DONE } },
    { advancePaymentStatus: { $in: ADVANCE_PAID } },
  ],
};

/** Whether a PO's Follow-up may start now. */
export const followUpUnblocked = (po) => po?.piRequired !== true
  || PI_STAGE_DONE.includes(po?.piStatus)
  || ADVANCE_PAID.includes(po?.advancePaymentStatus);

/** Why the Follow-up cannot start yet ('' = it can). */
export const followUpBlockReason = (po) => (followUpUnblocked(po)
  ? ''
  : `${po?.poNumber || 'This PO'} needs a PI first — its follow-up starts once the PI is received and an advance payment (any amount) is recorded (Steps 1.06 → 1.07)`);

const CLOSED_PO = ['CANCELLED', 'CLOSED', 'FULLY_RECEIVED'];
// A PI that exists (any status but "none yet" / explicitly not required).
const PI_STARTED = (s) => Boolean(s) && !['NOT_RECEIVED', 'PI_NOT_REQUIRED'].includes(s);

/**
 * Why "PI Required?" cannot be changed to `next` on `po` ('' = it can).
 *   - never on a cancelled / closed / fully received PO;
 *   - to No: not once a PI exists for it;
 *   - to Yes: not once the follow-up has started (the PI stage comes before it).
 */
export const piRequiredChangeBlock = (po, next) => {
  if (!po) return 'Purchase Order not found';
  if (CLOSED_PO.includes(po.poStatus)) return `PO ${po.poNumber || po.draftNumber || ''} is ${String(po.poStatus).toLowerCase().replace(/_/g, ' ')} — PI Required can no longer change`.replace('PO  ', 'PO ');
  if (Boolean(po.piRequired) === Boolean(next)) return '';
  if (!next && PI_STARTED(po.piStatus)) return 'A PI already exists for this PO — it stays "PI Required: Yes"';
  if (next && po.followUpStatus && po.followUpStatus !== 'NOT_STARTED') return 'The material follow-up has already started for this PO — the PI stage comes before it, so it cannot be switched to Yes now';
  return '';
};
