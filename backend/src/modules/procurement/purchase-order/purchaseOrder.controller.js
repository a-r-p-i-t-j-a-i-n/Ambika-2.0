import asyncHandler from '../../../middleware/asyncHandler.js';
import { purchaseOrderService } from './purchaseOrder.service.js';
import { isMdForDirectSave, DIRECT_SAVE_MD_ONLY } from './poDirectSave.js';
import { buildSigningMetadata } from '../../../common/geo/signingLocation.js';
import { attachStepTiming } from '../stepTiming.js';
import { rateChangeService } from '../rate-change/rateChange.service.js';
import { newVendorPoApprovalService } from '../approvers/newVendorPoApproval.js';
import { loadPoTermsDefaults } from '../../pricing/company-pdf-assets.js';
import { ApiResponse, AppError } from '../../../utils/apiResponse.js';
import { logger } from '../../../utils/logger.js';
import { approveForRelease } from './poSendForRelease.js';

// "Save PO Directly" is the MD's action only — checked against the
// authenticated user record (req.user), never a client-sent role. Everyone else
// saves a draft and it goes through PO Approval.
const assertDirectSaveAllowed = (req) => {
  if (req.body.saveMode === 'DIRECT' && !isMdForDirectSave(req.user)) {
    throw new AppError(DIRECT_SAVE_MD_ONLY, 403);
  }
};

// The MD's signing location for a PO that is about to be signed by this very request (a direct save, or the MD's
// own Send for PO Release). Anyone else's is ignored: an employee's device is never the MD's signing place.
// `PO:new` — the PO does not exist yet; the token was taken in the review dialog for the PO(s) about to be created.
const PO_NEW = 'PO:new';
const locationOf = (req, scope) => (isMdForDirectSave(req.user) && (req.body.locationToken || req.body.locationSkipped)
  ? { locationToken: req.body.locationToken, locationSkipped: req.body.locationSkipped, locationScope: scope }
  : {});
// Refuse a bad / expired token BEFORE anything is created, so a stale dialog never leaves a half-done PO behind.
const assertLocationUsable = (req, scope) => {
  const loc = locationOf(req, scope);
  if (loc.locationToken || loc.locationSkipped) buildSigningMetadata(loc, req.user, { scope });
};

// Direct save = the normal draft create followed by the existing approve() path,
// so the final poNumber, indent sync and activity log match a manual approval.
// If the approval step fails the draft still stands (approve it from PO detail).
const approveIfDirect = async (req, po) => {
  if (req.body.saveMode !== 'DIRECT') return po;
  try {
    // The MD's own rate changes on this PO are approved in the same step (the
    // MD may approve their own; vendor rate + PO line together, as usual).
    await rateChangeService.approveOwnForDirectSave(po._id, req.user);
    return await purchaseOrderService.approve(po._id, {
      decision: 'APPROVED',
      remarks: 'Saved directly by the MD — no separate approval step',
      ...locationOf(req, PO_NEW),
    }, req.user, { locationScope: PO_NEW });
  } catch (err) {
    logger.error(`[po] direct save approval failed for ${po.draftNumber}: ${err.message}`);
    return po;
  }
};

const createdMessage = (po) => {
  if (po.approvalStatus === 'APPROVED') return `Purchase order ${po.poNumber} created — ready for release`;
  return po.submissionStatus === 'NOT_SUBMITTED'
    ? 'Purchase order saved as draft'
    : 'Purchase order sent — it waits for approval first (new vendor, or a rate change to approve)';
};
// A sent PO's outcome, for update / submit.
const sentMessage = (po) => (po.approvalStatus === 'APPROVED'
  ? `Purchase order ${po.poNumber || ''} sent for release`.replace('  ', ' ')
  : 'Purchase order sent — it waits for approval first (new vendor, or a rate change to approve)');

export const purchaseOrderController = {
  getAll: asyncHandler(async (req, res) => {
    const { docs: rows, pagination } = await purchaseOrderService.getAll(req.query);
    const docs = await attachStepTiming('PO', rows);
    res.json(ApiResponse.ok('Purchase orders retrieved', docs, pagination));
  }),

  getStats: asyncHandler(async (_req, res) => {
    const stats = await purchaseOrderService.getStats();
    res.json(ApiResponse.ok('Purchase order stats', stats));
  }),

  getById: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.getById(req.params.id);
    res.json(ApiResponse.ok('Purchase order retrieved', po));
  }),

  // Global approved-item picker for the New PO form (all PO-creatable indents).
  getAllApprovedItems: asyncHandler(async (_req, res) => {
    const data = await purchaseOrderService.getAllApprovedItems();
    res.json(ApiResponse.ok('Approved items retrieved', data));
  }),

  setItemVendor: asyncHandler(async (req, res) => {
    const data = await purchaseOrderService.setItemVendor(req.body, req.user);
    res.json(ApiResponse.ok('Item vendor saved', data));
  }),

  createFromItems: asyncHandler(async (req, res) => {
    assertDirectSaveAllowed(req);
    assertLocationUsable(req, PO_NEW);
    const draft = await purchaseOrderService.createFromItems(req.body, req.user);
    // Sent (not saved as draft) → approved for release at once, unless held back.
    const po = await approveForRelease(await approveIfDirect(req, draft), req.user, locationOf(req, PO_NEW));
    // A submitted PO for a NEW vendor is announced to the MD and the purchase approver.
    await newVendorPoApprovalService.notifyApprovers(po, req.user);
    res.status(201).json(ApiResponse.created(createdMessage(po), po));
  }),

  create: asyncHandler(async (req, res) => {
    assertDirectSaveAllowed(req);
    assertLocationUsable(req, PO_NEW);
    const draft = await purchaseOrderService.create(req.body, req.user);
    const po = await approveForRelease(await approveIfDirect(req, draft), req.user, locationOf(req, PO_NEW));
    await newVendorPoApprovalService.notifyApprovers(po, req.user);
    res.status(201).json(ApiResponse.created(createdMessage(po), po));
  }),

  // Render a temporary PO PDF from form data — no DB save. Returns a raw PDF buffer.
  previewPdf: asyncHandler(async (req, res) => {
    const buffer = await purchaseOrderService.previewPdf(req.body);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="po-preview.pdf"');
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  }),

  // Generate/refresh the PDF for a saved PO on demand (same generatePdf() the
  // release flow already uses) — lets a PO be previewed before it's released.
  generatePdf: asyncHandler(async (req, res) => {
    const result = await purchaseOrderService.generatePdf(req.params.id);
    res.json(ApiResponse.ok('Purchase order PDF generated', result));
  }),

  update: asyncHandler(async (req, res) => {
    if (req.body.submit === true) assertLocationUsable(req, `PO:${req.params.id}`);
    const updated = await purchaseOrderService.update(req.params.id, req.body, req.user);
    const po = req.body.submit === true ? await approveForRelease(updated, req.user, locationOf(req, `PO:${req.params.id}`)) : updated;
    await newVendorPoApprovalService.notifyApprovers(po, req.user);
    res.json(ApiResponse.ok(req.body.submit === true ? sentMessage(po) : 'Purchase order updated', po));
  }),

  // Send a saved draft for PO release — approved at once unless a new vendor or a
  // pending rate change holds it back (poSendForRelease.js).
  submit: asyncHandler(async (req, res) => {
    assertLocationUsable(req, `PO:${req.params.id}`);
    const sent = await purchaseOrderService.submit(req.params.id, req.user);
    const po = await approveForRelease(sent, req.user, locationOf(req, `PO:${req.params.id}`));
    await newVendorPoApprovalService.notifyApprovers(po, req.user);
    res.json(ApiResponse.ok(sentMessage(po), po));
  }),

  // Terms & Conditions only. An approved (unreleased) PO's terms are the MD's
  // to change — the same strict MD check as "Save PO Directly".
  updateTerms: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.updateTerms(req.params.id, req.body, req.user, {
      canEditApproved: isMdForDirectSave(req.user),
    });
    res.json(ApiResponse.ok('Terms & Conditions saved', po));
  }),

  // Default Terms & Conditions per PO format ({ JSL, OTHER }) for the PO form.
  getTermsDefaults: asyncHandler(async (_req, res) => {
    res.json(ApiResponse.ok('Default PO terms', await loadPoTermsDefaults()));
  }),

  remove: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.remove(req.params.id, req.user, { reason: req.body?.reason });
    res.json(ApiResponse.ok('Purchase order deleted', po));
  }),

  // The approver's review PDF: the saved PO as approving it would print it
  // (signature + stamp) — signed only for someone who may decide it. No DB write.
  approvalPreviewPdf: asyncHandler(async (req, res) => {
    const { buffer, signed } = await purchaseOrderService.approvalPreviewPdf(req.params.id, req.user, { permissions: req.userPermissions, ...req.body });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="po-approval-preview.pdf"');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Signature-Preview', signed ? 'applied' : 'withheld');
    res.setHeader('Access-Control-Expose-Headers', 'X-Signature-Preview');
    res.send(buffer);
  }),

  approve: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.approve(req.params.id, req.body, req.user, { permissions: req.userPermissions });
    res.json(ApiResponse.ok(`Purchase order ${req.body.decision === 'REJECTED' ? 'rejected' : 'approved'}`, po));
  }),

  release: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.release(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('Purchase order released to vendor', po));
  }),

  bulkRelease: asyncHandler(async (req, res) => {
    const result = await purchaseOrderService.bulkRelease(req.body, req.user);
    res.json(ApiResponse.ok(`${result.released} of ${result.total} PO(s) released`, result));
  }),

  getReleasePreview: asyncHandler(async (req, res) => {
    const data = await purchaseOrderService.getReleasePreview(req.body);
    res.json(ApiResponse.ok('Release preview', data));
  }),

  setPiRequired: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.setPiRequired(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok(`PI Required: ${po.piRequired ? 'Yes' : 'No'}`, po));
  }),

  piNotRequired: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.markPiNotRequired(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('PI marked as Not Required', po));
  }),

  cancel: asyncHandler(async (req, res) => {
    const po = await purchaseOrderService.cancel(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('Purchase order cancelled', po));
  }),

  // Revise a cancelled PO → new draft PO (linked back via revisedFromPoId).
  revise: asyncHandler(async (req, res) => {
    // A revision is always saved as a draft, even by the MD.
    assertDirectSaveAllowed(req);
    if (req.body.saveMode === 'DIRECT') {
      throw new AppError('A revised PO is always saved as a draft — approve it in PO Approval', 400);
    }
    assertLocationUsable(req, PO_NEW);
    const revised = await purchaseOrderService.revise(req.params.id, req.body, req.user);
    // Sent (not saved as draft) → approved for release, unless held back (poSendForRelease.js).
    const po = await approveForRelease(revised, req.user, locationOf(req, PO_NEW));
    await newVendorPoApprovalService.notifyApprovers(po, req.user);
    res.status(201).json(ApiResponse.created('Revised purchase order created', po));
  }),
};
