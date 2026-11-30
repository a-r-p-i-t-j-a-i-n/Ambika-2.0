/**
 * Who may approve / reject a submitted PO — mirrors backend
 * purchase-order/poApproval.js. The server enforces it (route + service); this
 * only decides whether Approve / Reject is offered and what the screen says.
 *
 *   Approver       procurement.approve (the MD's root role always has it), OR a
 *                  doer / buddy of the PO's PO Approval task — Doer Assignment
 *                  decides who approves POs (useMyPoApprovalIds).
 *   New vendor     a PO for a NEW vendor (po.newVendorApproval.isRequired) only
 *                  the MD or the purchase approver may decide: they do it in
 *                  Purchase Approval (the server knows who the purchase approver
 *                  is; this screen only points there). Doers do not reach it.
 *   Maker-checker  whoever created, edited or submitted the PO cannot decide it;
 *                  the MD is exempt (as with "Save PO Directly"), and so are the
 *                  PO's own PO Approval doers (Doer Assignment decides).
 */
import { isMdForDirectSave } from './poDirectSave';

export const PO_APPROVE_PERMISSION = 'procurement.approve';
const MAKER_ACTIONS = ['CREATE', 'UPDATE', 'UPDATE_TERMS', 'SUBMIT', 'REVISE'];
const idOf = (v) => (v && typeof v === 'object' && v._id ? String(v._id) : (v ? String(v) : ''));

/** Ids of everyone who prepared the PO. */
export const poMakerIds = (po) => {
  const ids = new Set();
  [po?.createdBy, po?.submittedById].map(idOf).filter(Boolean).forEach((id) => ids.add(id));
  (po?.activityTimeline || []).forEach((t) => {
    if (MAKER_ACTIONS.includes(t?.action) && t?.actorId) ids.add(idOf(t.actorId));
  });
  return ids;
};

/**
 * Why `user` may not decide `po` ('' = they may). `can` = usePermissions().can.
 * `isApprovalDoer` — the PO is in the user's own PO Approval tasks.
 */
export const poApprovalBlockReason = (po, user, can, { isApprovalDoer = false } = {}) => {
  // A new-vendor PO goes to the MD / purchase approver only — whatever else applies.
  if (po?.newVendorApproval?.isRequired === true && !isMdForDirectSave(user)) {
    return 'This is a new-vendor PO — the MD or the purchase approver decides it in Purchase Approval (New Vendor POs).';
  }
  if (!isApprovalDoer && !can?.(PO_APPROVE_PERMISSION)) {
    return 'Waiting for an approver — you are not a PO Approval doer and do not have PO approval permission.';
  }
  // A PO Approval doer may approve even a PO they prepared (Doer Assignment
  // decides; the server applies the same rule — poApproval.js makerCheckApplies).
  if (!isApprovalDoer && user?._id && !isMdForDirectSave(user) && poMakerIds(po).has(String(user._id))) {
    return 'Waiting for another approver — you prepared this PO, so you cannot approve or reject it yourself.';
  }
  return '';
};
