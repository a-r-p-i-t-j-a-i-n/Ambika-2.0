import Joi from 'joi';
import { APPROVAL_DOCUMENT_TYPE, APPROVAL_SIGNATURE_TYPE } from './approval.model.js';
import { APPROVAL_VIEW_STATUS } from './approval.policy.js';
import { APPROVAL_PHASE_KEYS, REVIEW_STATUSES } from './approvalPhases.js';

const objectId = Joi.string().regex(/^[0-9a-fA-F]{24}$/);

export const approvalParamSchema = Joi.object({
  documentType: Joi.string().valid(...Object.values(APPROVAL_DOCUMENT_TYPE)).required(),
  documentId:   objectId.required(),
});

export const approvalListQuerySchema = Joi.object({
  status:       Joi.string().valid(...Object.values(APPROVAL_VIEW_STATUS)).allow(''),
  // MD Review & Sign track (approvalPhases.js REVIEW) — a PO queue beside the approval status.
  review:       Joi.string().valid(...REVIEW_STATUSES).allow(''),
  documentType: Joi.string().valid(...Object.values(APPROVAL_DOCUMENT_TYPE)).allow(''),
  phase:        Joi.string().valid(...APPROVAL_PHASE_KEYS).allow(''),
  vendor:       Joi.string().trim().max(200).allow(''),
  from:         Joi.date().iso().allow('', null),
  to:           Joi.date().iso().allow('', null),
  search:       Joi.string().trim().max(200).allow(''),
  page:         Joi.number().integer().min(1).default(1),
  limit:        Joi.number().integer().min(1).max(200).default(25),
});

// The signing location: a token from POST /approvals/resolve-location (the city is
// server-resolved, never taken from the client), or an explicit choice to go on without one.
export const signingLocationFields = {
  locationToken: Joi.string().trim().max(1500).allow('', null),
  locationSkipped: Joi.boolean().default(false),
};

export const resolveLocationSchema = Joi.object({
  latitude:  Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
  accuracy:  Joi.number().min(0).max(1e7).allow(null),
  // The signing event this location is for (`GRN:<id>`, `PO:<id>`, `PO:new`) — the token is only valid there.
  scope:     Joi.string().trim().max(80).allow('', null),
});

// DRAWN / UPLOADED carry the image (a PNG data URL, normalised client-side);
// DEFAULT uses the company's default signature and sends none.
const signatureFields = {
  signatureType: Joi.string().valid(...Object.values(APPROVAL_SIGNATURE_TYPE)).default(APPROVAL_SIGNATURE_TYPE.DRAWN),
  signatureImageBase64: Joi.when('signatureType', {
    is: APPROVAL_SIGNATURE_TYPE.DEFAULT,
    then: Joi.any().strip(),
    otherwise: Joi.string().max(4 * 1024 * 1024).required(),
  }),
  // Print the company stamp (the uploaded one, or the generated stamp).
  includeStamp: Joi.boolean().default(true),
  ...signingLocationFields,
};

export const signDocumentSchema = Joi.object({
  ...signatureFields,
  remarks: Joi.string().trim().max(500).allow('', null),
});

export const previewSignatureSchema = Joi.object(signatureFields);

export const replaceSignatureSchema = Joi.object({
  ...signatureFields,
  reason: Joi.string().trim().min(1).max(500).required(),
});

export const signatureAssetParamSchema = Joi.object({ versionId: objectId.required() });

export const removeSignatureSchema = Joi.object({
  reason: Joi.string().trim().min(1).max(500).required(),
});
