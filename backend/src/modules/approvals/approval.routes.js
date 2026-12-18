/**
 * Generic Digital Approval & Signature routes (Purchase FMS).
 * Base path: /api/v1/approvals
 *
 * Reused across every registered document type (see approval.registry.js) —
 * `:documentType` is validated against the APPROVAL_DOCUMENT_TYPE enum, so a
 * new document type never needs its own route file, only its own adapter
 * registration in that document's own service module.
 */
import { Router } from 'express';
import { protect } from '../../middleware/auth.middleware.js';
import validate from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/permission.middleware.js';
import { requireApprovalRole, requireApprovalRoleOr } from './approval.middleware.js';
import { approvalController as c } from './approval.controller.js';
import {
  approvalParamSchema,
  approvalListQuerySchema,
  signDocumentSchema,
  previewSignatureSchema,
  replaceSignatureSchema,
  removeSignatureSchema,
  signatureAssetParamSchema,
  resolveLocationSchema,
} from './approval.validation.js';

const router = Router();
router.use(protect);

// Who may see / change the default signature & stamp: the MD, or whoever may
// already change them in Company Settings (settings.edit).
const mdOrSettingsEditor = requireApprovalRoleOr('MD', requirePermission('settings.edit'));

// MD Approval screen — every tracked approval with its document's summary.
// MD-only, like signing: it is the MD's own work queue.
router.get('/',
  requireApprovalRole('MD'), validate(approvalListQuerySchema, 'query'), c.list);

// Default signature & stamp (metadata) — before /:documentType/:documentId.
router.get('/signature-profile', mdOrSettingsEditor, c.signatureProfile);
router.get('/signature-assets/:versionId/image',
  mdOrSettingsEditor, validate(signatureAssetParamSchema, 'params'), c.signatureAssetImage);

// Signing location: browser position → city + a signed token for the sign request. Stores
// nothing. Any signed-in user — PO approvers who are not the MD sign too; the sign /
// approve endpoints keep their own role checks.
router.post('/resolve-location', validate(resolveLocationSchema), c.resolveLocation);

router.get('/:documentType/:documentId',
  validate(approvalParamSchema, 'params'), c.getByDocument);

// The signed PDF as it WOULD be — nothing stored. MD-only, like signing.
router.post('/:documentType/:documentId/preview',
  validate(approvalParamSchema, 'params'), validate(previewSignatureSchema),
  requireApprovalRole('MD'), c.previewSigned);

// v1: single approval level (MD) for every registered document type, so the
// role is hardcoded here. A future multi-level chain would look up the
// document's current level instead of a static role.
router.post('/:documentType/:documentId/sign',
  validate(approvalParamSchema, 'params'), validate(signDocumentSchema),
  requireApprovalRole('MD'), c.sign);

router.post('/:documentType/:documentId/replace',
  validate(approvalParamSchema, 'params'), validate(replaceSignatureSchema),
  requireApprovalRole('MD'), c.replaceSignature);

router.post('/:documentType/:documentId/remove',
  validate(approvalParamSchema, 'params'), validate(removeSignatureSchema),
  requireApprovalRole('MD'), c.removeSignature);

export default router;
