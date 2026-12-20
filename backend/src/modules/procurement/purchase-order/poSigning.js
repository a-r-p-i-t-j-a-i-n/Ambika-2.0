import { SIGNING_LOCATION_STATUS } from '../../../common/geo/signingLocation.js';

/**
 * Approving a PO is not the same event as the MD signing it.
 *
 * A PO is approved WITHOUT an MD signing event when the system approves it as part of creating it: the buyer's
 * (or the MD's) Send for PO Release, the MD's Save PO Directly, or the automatic release once a rate change is
 * approved. Those approvals are recorded with the AUTOMATIC signing status (purchaseOrder.service approve()).
 *
 * There are two ways a PO then carries the MD's signature, signing location and the official CHECKED stamp:
 *
 *   1. MD APPROVAL — an explicit approver decision on a PO awaiting approval (new vendor, rate change). The approval
 *      itself is the signing event (approval.signatory / approval.signingLocation).
 *   2. MD REVIEW & SIGN — a normal, automatically approved PO needs no approval from the MD, but is queued for his
 *      review (mdReview.status PENDING). When he reviews and signs it, that is a separate, later event kept on
 *      `mdReview` (reviewer, time, signing location, signatory images, the reviewed PDF). The operational approval
 *      (approvalStatus, approval.*, poNumber, release) is never touched by it, and pending review blocks nothing.
 *
 * A PO approved before the signing location existed carries no signing status at all and keeps printing as it
 * always did (historical documents are not reinterpreted); it has no mdReview, so it is never queued for review.
 */
export const PO_REVIEW_STATUS = Object.freeze({ PENDING: 'PENDING', SIGNED: 'SIGNED' });

export const poIsApproved = (po) => po?.approvalStatus === 'APPROVED';

/** True when this PO's approval was applied by the system, not signed by someone at a device. */
export const poApprovedWithoutSigning = (po) => (
  poIsApproved(po) && po?.approval?.signingLocation?.status === SIGNING_LOCATION_STATUS.AUTOMATIC
);

/** The MD has reviewed and signed this (automatically approved) PO. */
export const poReviewSigned = (po) => poIsApproved(po) && po?.mdReview?.status === PO_REVIEW_STATUS.SIGNED;

/**
 * An automatically approved PO still waiting for the MD's Review & Sign. A cancelled PO has nothing left to
 * review. This never gates anything: it only decides what the MD's review queue lists.
 */
export const poAwaitsMdReview = (po) => (
  poIsApproved(po) && po?.mdReview?.status === PO_REVIEW_STATUS.PENDING && po?.poStatus !== 'CANCELLED'
);

/** True when the PO's PDF must carry the signature, the official stamp and (when stored) the signing city. */
export const poCarriesSignature = (po) => poIsApproved(po) && (!poApprovedWithoutSigning(po) || poReviewSigned(po));

/**
 * The signing event a PO's PDF prints: the MD's review when that is what signed it, otherwise the approval itself.
 * { decidedBy, decidedAt, signingLocation, signatory, reviewed }
 */
export const poSigningEvent = (po) => {
  if (poApprovedWithoutSigning(po) && poReviewSigned(po)) {
    const r = po.mdReview;
    return { decidedBy: r.reviewedBy || '', decidedAt: r.reviewedAt || null, signingLocation: r.signingLocation, signatory: r.signatory, reviewed: true };
  }
  const a = po?.approval || {};
  return { decidedBy: a.decidedBy || '', decidedAt: a.decidedAt || null, signingLocation: a.signingLocation, signatory: a.signatory, reviewed: false };
};
