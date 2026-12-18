/**
 * "Send for PO Release" — there is no separate PO approval step any more: a PO
 * sent from the PO form (or a saved draft sent later) is approved at once and
 * waits in Step 1.4 for release to the supplier. Two client rules still hold
 * it back, and it then waits as before:
 *   - a PO for a NEW vendor → the MD or the purchase approver decides it;
 *   - a line whose rate differs from the vendor's → its rate change must be
 *     approved first (Purchase Approval); once it is, the PO goes on by itself
 *     (rate-change controller calls this again).
 * Never throws: whatever holds the PO back, it stays submitted, as before.
 */
import VendorPurchaseOrder from './purchaseOrder.model.js';
import { purchaseOrderService } from './purchaseOrder.service.js';
import { isPoSubmitted } from './poSubmission.js';
import { logger } from '../../../utils/logger.js';

export const SEND_FOR_RELEASE_REMARKS = 'Sent for PO release — no separate PO approval step';

/** Approve a sent PO for release when nothing holds it back. Returns the PO as it stands now. */
/**
 * `loc` — { locationToken, locationSkipped, locationScope } — is honoured only when the MD sends the PO themself
 * (purchaseOrder.service approve(): an automatic approval records AUTOMATIC, never someone else's place).
 */
export const approveForRelease = async (poOrId, user, loc = {}) => {
  const po = poOrId && typeof poOrId === 'object' && poOrId._id
    ? poOrId
    : await VendorPurchaseOrder.findOne({ _id: poOrId, isDeleted: { $ne: true } }).lean();
  if (!po || po.approvalStatus !== 'DRAFT' || po.poStatus === 'CANCELLED' || !isPoSubmitted(po)) return po;
  try {
    const out = await purchaseOrderService.approve(
      po._id,
      { decision: 'APPROVED', remarks: SEND_FOR_RELEASE_REMARKS, locationToken: loc.locationToken, locationSkipped: loc.locationSkipped },
      user,
      { autoRelease: true, locationScope: loc.locationScope },
    );
    return out || po;
  } catch (err) {
    // A pending rate change (or a concurrent edit) keeps it waiting — nothing lost.
    logger.info(`[po] ${po.draftNumber || po._id} not approved for release yet — ${err.message}`);
    return po;
  }
};
