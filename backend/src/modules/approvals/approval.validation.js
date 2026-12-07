import Joi from 'joi';
import { APPROVAL_DOCUMENT_TYPE, APPROVAL_SIGNATURE_TYPE } from './approval.model.js';
import { APPROVAL_VIEW_STATUS } from './approval.policy.js';
import { APPROVAL_PHASE_KEYS } from './approvalPhases.js';

const objectId = Joi.string().regex(/^[0-9a-fA-F]{24}$/);

export const approvalParamSchema = Joi.object({
  documentType: Joi.string().valid(...Object.values(APPROVAL_DOCUMENT_TYPE)).required(),
  documentId:   objectId.required(),
});

export const approvalListQuerySchema = Joi.object({
  status:       Joi.string().valid(...Object.values(APPROVAL_VIEW_STATUS)).allow(''),
  documentType: Joi.string().valid(...Object.values(APPROVAL_DOCUMENT_TYPE)).allow(''),
  phase:        Joi.string().valid(...APPROVAL_PHASE_KEYS).allow(''),
  vendor:       Joi.string().trim().max(200).allow(''),
  from:         Joi.date().iso().allow('', null),
  to:           Joi.date().iso().allow('', null),
  search:       Joi.string().trim().max(200).allow(''),
  page:         Joi.number().integer().min(1).default(1),
  limit:        Joi.number().integer().min(1).max(200).default(25),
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
