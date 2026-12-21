import Joi from 'joi';
import { PAGINATION } from '../../../config/constants.js';
import { INVOICE_STATUS } from './vendorInvoice.model.js';
import { INVOICE_WORKFLOW_KEYS } from './invoiceWorkflow.js';
import { ROUND_OFF_MODES } from './invoiceRoundOff.js';

const objectId = Joi.string().regex(/^[0-9a-fA-F]{24}$/);

// A list filter on one status, or several comma-separated (?status=A,B) for a
// KPI card that counts more than one — ApiFeatures.filter() turns a comma list
// into $in. Every value must still be a known status.
const statusList = (values) => Joi.string()
  .custom((v, helpers) => (v.split(',').every((s) => values.includes(s)) ? v : helpers.error('any.only')))
  .messages({ 'any.only': `{{#label}} must be one or more (comma-separated) of [${values.join(', ')}]` });

// Manual round off of the invoice total. Only the MODE is accepted from a client;
// a roundOffAmount / final total in the body is stripped and recomputed.
const roundOffMode = Joi.string().valid(...ROUND_OFF_MODES);

const docSchema = Joi.object({
  fileName:   Joi.string().trim().max(300).allow('', null),
  fileUrl:    Joi.string().trim().max(1000).allow('', null),
  fileType:   Joi.string().trim().max(120).allow('', null),
  uploadedAt: Joi.date().optional(),
});

// Line item — only the editable fields matter; quantities/amounts are
// re-derived server-side from the QC + PO, so the rest is accepted loosely.
const invoiceItem = Joi.object({
  _id:         Joi.string().optional(),
  // Source GRN/QC for this line (multi-GRN invoices).
  grnId:       objectId.allow('', null),
  qcId:        objectId.allow('', null),
  sourceQcId:  objectId.allow('', null), // alias accepted from older clients
  qcItemId:    objectId.allow('', null), // exact QC line (repeated SKUs within one GRN)
  grnItemId:   objectId.allow('', null),
  skuId:       objectId.allow('', null),
  skuCode:     Joi.string().trim().max(60).allow('', null),
  itemName:    Joi.string().trim().max(300).allow('', null),
  unit:        Joi.string().trim().max(30).allow('', null),
  receivedQty: Joi.number().min(0).default(0),
  acceptedQty: Joi.number().min(0).default(0),
  rejectedQty: Joi.number().min(0).default(0),
  invoiceQty:  Joi.number().min(0).default(0), // capped to acceptedQty in the service
  rate:        Joi.number().min(0).default(0),
  gstRate:     Joi.number().min(0).max(100).default(0),
  remarks:     Joi.string().trim().max(500).allow('', null),
  // computed fields accepted but recomputed server-side
  taxableAmount: Joi.number().optional(),
  gstAmount:     Joi.number().optional(),
  totalAmount:   Joi.number().optional(),
}).unknown(true);

export const createInvoiceSchema = Joi.object({
  // One QC (legacy) OR many QCs (multi-GRN). At least one is required.
  qcId:                objectId,
  qcIds:               Joi.array().items(objectId).min(1),
  invoiceNumber:       Joi.string().trim().min(1).max(120).required(),
  invoiceDate:         Joi.date().allow('', null),
  invoiceReceivedDate: Joi.date().optional(),
  items:               Joi.array().items(invoiceItem).optional(),
  invoiceAmount:       Joi.number().min(0).default(0), // recomputed from items when present
  roundOffMode:        roundOffMode,                   // the adjustment itself is always computed server-side
  taxableAmount:       Joi.number().min(0).default(0),
  gstAmount:           Joi.number().min(0).default(0),
  tdsAmount:           Joi.number().min(0).default(0),
  otherCharges:        Joi.number().default(0),
  invoiceDocument:     docSchema.default(null),
  debitNoteRequired:   Joi.boolean().default(false),
  debitNoteNumber:     Joi.string().trim().max(120).allow('', null),
  debitNoteAmount:     Joi.number().min(0).default(0),
  debitNoteReason:     Joi.string().trim().max(500).allow('', null),
  debitNoteDocument:   docSchema.default(null),
  remarks:             Joi.string().trim().max(1000).allow('', null),
}).or('qcId', 'qcIds');

export const updateInvoiceSchema = Joi.object({
  invoiceNumber:       Joi.string().trim().min(1).max(120),
  invoiceDate:         Joi.date().allow('', null),
  invoiceReceivedDate: Joi.date(),
  items:               Joi.array().items(invoiceItem),
  invoiceAmount:       Joi.number().min(0),
  roundOffMode:        roundOffMode,
  taxableAmount:       Joi.number().min(0),
  gstAmount:           Joi.number().min(0),
  tdsAmount:           Joi.number().min(0),
  otherCharges:        Joi.number(),
  invoiceDocument:     docSchema,
  debitNoteRequired:   Joi.boolean(),
  debitNoteNumber:     Joi.string().trim().max(120).allow('', null),
  debitNoteAmount:     Joi.number().min(0),
  debitNoteReason:     Joi.string().trim().max(500).allow('', null),
  debitNoteDocument:   docSchema,
  remarks:             Joi.string().trim().max(1000).allow('', null),
}).min(1);

export const approveInvoiceSchema = Joi.object({
  remarks: Joi.string().trim().max(1000).allow('', null),
});

export const rejectInvoiceSchema = Joi.object({
  remarks: Joi.string().trim().max(1000).allow('', null),
});

export const invoiceQuerySchema = Joi.object({
  page:          Joi.number().integer().min(1),
  limit:         Joi.number().integer().min(1).max(PAGINATION.MAX_LIMIT),
  sort:          Joi.string(),
  fields:        Joi.string(),
  search:        Joi.string().max(120),
  searchFields:  Joi.string(),
  vendorId:      objectId,
  qcId:          objectId,
  invoiceStatus: statusList(Object.values(INVOICE_STATUS)),
  workflow:      Joi.string().valid(...INVOICE_WORKFLOW_KEYS),
  populate:      Joi.string(),
  invoiceDate:   Joi.object().unknown(true),
}).unknown(true);

export const mongoIdParamSchema = Joi.object({
  id: Joi.string().regex(/^[0-9a-fA-F]{24}$/).required(),
});

// Read-only PI advance position (paid / allocated / available) for the invoice form.
export const advancePositionQuerySchema = Joi.object({
  piId:             Joi.string().regex(/^[0-9a-fA-F]{24}$/).required(),
  excludeInvoiceId: Joi.string().regex(/^[0-9a-fA-F]{24}$/).allow('', null),
});

export const qcIdParamSchema = Joi.object({
  qcId: Joi.string().regex(/^[0-9a-fA-F]{24}$/).required(),
});
