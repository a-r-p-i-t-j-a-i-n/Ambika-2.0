/**
 * Who may approve / reject a submitted PO (PO Approval, doer step 1.4A).
 *
 *   Approver      procurement.approve (via a role, a grant or a Delegation Suite
 *                 session) — the MD's root role always has it — OR being a doer
 *                 of the PO Approval step: Doer Assignment decides who approves
 *                 POs, so the people it names (main doers + buddies, on the PO's
 *                 open task or in the step setup) may approve without the
 *                 permission (fms-doers/fmsStepDoer.js). Checked in
 *                 purchaseOrder.service approve().
 *   Maker-checker the people who prepared the PO cannot decide it: whoever
 *                 created it, submitted it, or edited the draft (lines, terms).
 *                 The MD is exempt — the MD's "Save PO Directly" already
 *                 creates and approves in one step (poDirectSave.js), and the
 *                 same MD exemption applies to rate changes (rateChange.rules.js).
 *                 PO Approval doers are exempt too (makerCheckApplies): the
 *                 people Doer Assignment names may approve any waiting PO.
 *
 * Pure: no DB access.
 */
import { isMdForDirectSave } from './poDirectSave.js';

export const PO_APPROVE_PERMISSION = 'procurement.approve';
const ROOT_PERMISSION = '*';

/** The Purchase FMS step whose doers may approve POs (fms-doers/fmsCatalog.js). */
export const PO_APPROVAL_STEP = Object.freeze({ fmsKey: 'PURCHASE', stepKey: 'PO_APPROVAL', entityType: 'PO' });

/** Timeline actions by which a user takes part in preparing the PO. */
export const PO_MAKER_ACTIONS = ['CREATE', 'UPDATE', 'UPDATE_TERMS', 'SUBMIT', 'REVISE'];

export const PO_APPROVE_FORBIDDEN = 'You cannot approve or reject purchase orders — you are not a PO Approval doer (FMS → Doer Assignment) and do not have PO approval permission (procurement.approve)';
// A PO for a NEW vendor (approvers/newVendorRule.js) is decided by the MD or the
// purchase approver only — neither procurement.approve nor being a PO Approval
// doer reaches it.
export const NEW_VENDOR_APPROVE_FORBIDDEN = 'This PO is for a new vendor — only the MD or the purchase approver can approve or reject it';
export const PO_MAKER_CHECKER_MESSAGE = 'You prepared this PO (created, edited or submitted it) — another approver has to approve or reject it';

const idOf = (v) => (v && typeof v === 'object' && v._id ? String(v._id) : (v ? String(v) : ''));

/** Ids of everyone who prepared the PO. */
export const poMakerIds = (po) => {
  const ids = new Set();
  [po?.createdBy, po?.submittedById].map(idOf).filter(Boolean).forEach((id) => ids.add(id));
  (po?.activityTimeline || []).forEach((t) => {
    if (PO_MAKER_ACTIONS.includes(t?.action) && t?.actorId) ids.add(idOf(t.actorId));
  });
  return ids;
};

/** Whether a permission set allows deciding a PO. */
const hasApprovePermission = (permissions) => Boolean(permissions
  && (permissions.has(ROOT_PERMISSION) || permissions.has(PO_APPROVE_PERMISSION)));

/**
 * Whether the maker-checker rule (the PO's own makers cannot decide it) applies
 * to `user`. It does not for the MD, nor for a doer of the PO Approval step:
 * Doer Assignment names who approves POs, and a person named there may approve
 * any PO waiting on that step — including one they prepared (client decision).
 * It still applies to someone who decides only through procurement.approve.
 */
export const makerCheckApplies = (user, { isApprovalDoer = false } = {}) =>
  Boolean(user?._id) && !isMdForDirectSave(user) && !isApprovalDoer;

/**
 * Whether someone may decide POs: the permission, or (`isApprovalDoer`) being
 * a doer of the PO Approval step.
 */
export const canApprovePos = (permissions, { isApprovalDoer = false } = {}) =>
  Boolean(isApprovalDoer) || hasApprovePermission(permissions);

/**
 * Why `user` (holding `permissions`) may not approve / reject `po` (null = they may).
 * Returns { status, message } for the refusal.
 *   newVendor       the PO needs the new-vendor approval (poNeedsNewVendorApproval)
 *   designated      `user` is the MD or the purchase approver (isDesignatedApprover)
 *   isApprovalDoer  `user` is a doer of this PO's PO Approval step (Doer Assignment)
 * A new-vendor PO is decided by a designated approver ONLY, with maker-checker
 * (the MD excepted). Every other PO by anyone holding procurement.approve or
 * named a PO Approval doer; doers may decide even a PO they prepared.
 */
export const poApprovalBlock = (user, po, permissions, { newVendor = false, designated = false, isApprovalDoer = false } = {}) => {
  if (newVendor) {
    if (!designated) return { status: 403, message: NEW_VENDOR_APPROVE_FORBIDDEN };
  } else if (!canApprovePos(permissions, { isApprovalDoer })) {
    return { status: 403, message: PO_APPROVE_FORBIDDEN };
  }
  // The doer exemption is for ordinary POs only — a new-vendor PO keeps full maker-checker.
  if (makerCheckApplies(user, { isApprovalDoer: !newVendor && isApprovalDoer }) && poMakerIds(po).has(String(user._id))) {
    return { status: 403, message: PO_MAKER_CHECKER_MESSAGE };
  }
  return null;
};
