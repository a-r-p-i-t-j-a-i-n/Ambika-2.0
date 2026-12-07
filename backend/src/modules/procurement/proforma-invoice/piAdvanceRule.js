/**
 * Step 1.6 → 1.7 without a PI approval. Pure rules, no DB.
 *
 * A PI goes to Advance Payment (Step 1.7) as soon as it is saved with the
 * vendor's PI document — on create, or when the document is added to a draft.
 * There is no Approve / Reject step for the PI itself; the advance payment
 * keeps its own MD approval (advancePayment.service.js).
 *
 * The PI's approval fields are still filled (approvalStatus APPROVED,
 * approvedAt / approvedBy = when and by whom it was sent on), because the
 * advance payment, GRN, vendor invoice and step-timing code read them.
 */

/** Whether saving `pi` (as it now stands) sends it to Advance Payment. */
export const goesToAdvance = (pi) => Boolean(pi?.piDocument?.fileUrl)
  && ['DRAFT', 'RECEIVED'].includes(pi?.piStatus)
  && pi?.approvalStatus !== 'APPROVED';

/** Why a PI cannot be sent to Advance Payment now ('' = it can). */
export const sendToAdvanceBlock = (pi) => {
  if (!pi) return 'Proforma Invoice not found';
  if (pi.piStatus === 'CANCELLED') return 'This PI is cancelled';
  if (pi.approvalStatus === 'APPROVED') return 'This PI is already with Advance Payment';
  if (!pi.piDocument?.fileUrl) return 'Upload the PI document first — the PI then goes to Advance Payment';
  return '';
};

/** The fields that send a PI to Advance Payment (set by `user`, now). */
export const advanceFields = (user, at = new Date()) => ({
  approvalStatus: 'APPROVED',
  piStatus: 'READY_FOR_ADVANCE_PAYMENT',
  approvedBy: user?.name || '',
  approvedById: user?._id,
  approvedAt: at,
});

export const ADVANCE_NOTE = 'PI received — sent to Advance Payment (Step 1.07)';

/**
 * PIs saved with their document before this rule existed, still waiting at
 * Step 1.6 for the approval that no longer exists. Only these are moved on at
 * startup (proformaInvoice.service.js sendWaitingPisToAdvance): never a
 * rejected, cancelled, deleted or document-less PI.
 */
export const LEFT_WAITING_FILTER = Object.freeze({
  isDeleted: { $ne: true },
  piStatus: { $in: ['DRAFT', 'RECEIVED'] },
  approvalStatus: 'PENDING',
  'piDocument.fileUrl': { $nin: ['', null] },
});

/** Who "sent" a PI moved on by that catch-up (no user is signed in then). */
export const AUTO_SENDER = Object.freeze({ name: 'Auto — PI document on file' });
