/**
 * Vendor Purchase Order routes (Purchase FMS — Step 1.4).
 * Base path: /api/v1/procurement/purchase-orders
 */
import { Router } from 'express';
import { protect } from '../../../middleware/auth.middleware.js';
import { attachUserPermissions, requirePermission } from '../../../middleware/permission.middleware.js';
import validate from '../../../middleware/validate.js';
import { requireApprovalRole } from '../../approvals/approval.middleware.js';
import { purchaseOrderController as c } from './purchaseOrder.controller.js';
import {
  createPoSchema,
  createFromItemsSchema,
  setItemVendorSchema,
  revisePoSchema,
  previewPoSchema,
  updatePoSchema,
  updatePoTermsSchema,
  approvePoSchema,
  approvalPreviewSchema,
  reviewSignSchema,
  submitPoSchema,
  releasePoSchema,
  bulkReleasePoSchema,
  releasePreviewSchema,
  cancelPoSchema,
  piNotRequiredSchema,
  piRequiredSchema,
  poQuerySchema,
  mongoIdParamSchema,
} from './purchaseOrder.validation.js';

const router = Router();
router.use(protect);

router.route('/')
  .get(validate(poQuerySchema, 'query'), c.getAll)
  // saveMode DIRECT ("Save PO Directly") is MD-only — enforced in the controller.
  .post(validate(createPoSchema), c.create);

// Item-wise PO from the New PO form's "Approved Item(s)" picker (one vendor,
// hand-picked approved items; source indents derived server-side).
router.post('/create-from-items', validate(createFromItemsSchema), c.createFromItems);

// Preview a PO PDF from draft form data — no DB save.
router.post('/preview-pdf', validate(previewPoSchema), c.previewPdf);

router.get('/stats', c.getStats);

// Default Terms & Conditions per PO format, for the PO form (edited in Company Settings).
router.get('/terms-defaults', c.getTermsDefaults);

// Global approved-item picker (all PO-creatable indents) for the New PO form's
// Approved Item(s) dropdown. Declared before '/:id' so it isn't shadowed.
router.get('/approved-items', c.getAllApprovedItems);
// Pending for PO — fix the vendor for one approved item (quotation not required),
// or confirm the approved vendor of an older approved quotation.
router.patch('/approved-items/vendor', validate(setItemVendorSchema), c.setItemVendor);

// Bulk release multiple approved, not-yet-released POs — declared before
// '/:id' routes so it isn't shadowed.
router.post('/bulk-release', validate(bulkReleasePoSchema), c.bulkRelease);

// Read-only preview of the recipients/subject/attachment a bulk release would
// send — no DB writes, no emails sent. Declared before '/:id' for the same reason.
router.post('/release-preview', validate(releasePreviewSchema), c.getReleasePreview);

router.route('/:id')
  .get(validate(mongoIdParamSchema, 'params'), c.getById)
  .patch(validate(mongoIdParamSchema, 'params'), validate(updatePoSchema), c.update)
  .delete(requirePermission('procurement.deletePurchaseOrder'), validate(mongoIdParamSchema, 'params'), c.remove);

router.post('/:id/pdf', validate(mongoIdParamSchema, 'params'), c.generatePdf);
// Approver's review PDF (Step 1.4A): the saved PO with the signature + stamp it
// gets on approval — signed only for someone who may decide it. No DB write.
router.post('/:id/approval-preview-pdf',
  attachUserPermissions,
  validate(mongoIdParamSchema, 'params'),
  validate(approvalPreviewSchema),
  c.approvalPreviewPdf);
// Terms & Conditions only — nothing else on the PO changes (MD-only once approved).
router.patch('/:id/terms', validate(mongoIdParamSchema, 'params'), validate(updatePoTermsSchema), c.updateTerms);
// Draft → submitted for approval (poSubmission.js). Approval stays a separate step.
router.post('/:id/submit', validate(mongoIdParamSchema, 'params'), validate(submitPoSchema), c.submit);
// Approve / reject — decided entirely in the service, because who may decide
// depends on the PO itself (poApproval.js):
//   - a NEW-vendor PO: only the MD or the designated purchase approver;
//   - any other PO: procurement.approve (MD always) OR a doer of the PO Approval
//     step in Doer Assignment.
// It also applies maker-checker. No permission gate here: a route gate would
// turn away PO Approval doers before the service could recognise them.
router.post('/:id/approve',
  attachUserPermissions,
  validate(mongoIdParamSchema, 'params'),
  validate(approvePoSchema),
  c.approve);
// MD Review & Sign of a PO the system approved (not an approval: it changes no status, releases nothing).
// MD-only on the role itself — the same hard identity gate as signing a GRN / voucher — and again in the service.
router.post('/:id/md-review/sign',
  requireApprovalRole('MD'),
  validate(mongoIdParamSchema, 'params'),
  validate(reviewSignSchema),
  c.reviewSign);
router.post('/:id/release', validate(mongoIdParamSchema, 'params'), validate(releasePoSchema), c.release);
router.post('/:id/cancel',  validate(mongoIdParamSchema, 'params'), validate(cancelPoSchema), c.cancel);
router.post('/:id/revise',  validate(mongoIdParamSchema, 'params'), validate(revisePoSchema), c.revise);

// "PI Required?" (Yes/No) — chooses the steps after release (poPiRequired.js).
router.patch('/:id/pi-required', validate(mongoIdParamSchema, 'params'), validate(piRequiredSchema), c.setPiRequired);

// PI is optional but never silently skipped — gated on procurement approval rights.
router.post('/:id/pi-not-required',
  requirePermission('procurement.markPiNotRequired', 'procurement.approve'),
  validate(mongoIdParamSchema, 'params'),
  validate(piNotRequiredSchema),
  c.piNotRequired);

export default router;
