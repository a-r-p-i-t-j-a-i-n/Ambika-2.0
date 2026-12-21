import mongoose from 'mongoose';
import { baseSchemaFields, baseSchemaOptions } from '../../../database/BaseSchema.js';
import { signingLocationSchema } from '../../../common/geo/signingLocation.js';
import { PO_SUBMISSION_STATUS } from './poSubmission.js';

const { Schema, model } = mongoose;

/**
 * Vendor Purchase Order — Purchase FMS Step 1.4
 * "Create PO & Release To Supplier / Storekeeper".
 *
 * NOTE on naming: the mongoose model 'PurchaseOrder' is already taken by the
 * legacy CUSTOMER PO (modules/purchase-orders). This is the procurement-side
 * vendor PO, so it registers as 'VendorPurchaseOrder' (collection
 * `vendorpurchaseorders`) while the API path stays /procurement/purchase-orders.
 *
 * A PO can only be created from an Indent whose quotation is approved
 * (overallStatus QUOTATION_APPROVED / PO_READY). Party = Vendor.
 */

export const PO_APPROVAL_STATUS = {
  DRAFT:    'DRAFT',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
};

export const PO_RELEASE_STATUS = {
  NOT_RELEASED: 'NOT_RELEASED',
  RELEASED:     'RELEASED',
};

// Step 1.5 — material follow-up tracking on the PO (additive).
export const PO_FOLLOWUP_STATUS = {
  NOT_STARTED:   'NOT_STARTED',
  PENDING:       'PENDING',
  IN_PROGRESS:   'IN_PROGRESS',
  READY_FOR_GRN: 'READY_FOR_GRN',
  CLOSED:        'CLOSED',
};

// Step 1.6 — proforma-invoice tracking on the PO (additive).
export const PO_PI_STATUS = {
  NOT_RECEIVED:              'NOT_RECEIVED',
  PI_RECEIVED:               'PI_RECEIVED',
  PI_APPROVED:               'PI_APPROVED',
  READY_FOR_ADVANCE_PAYMENT: 'READY_FOR_ADVANCE_PAYMENT',
  PAYMENT_COMPLETED:         'PAYMENT_COMPLETED', // Step 1.7
  PI_NOT_REQUIRED:           'PI_NOT_REQUIRED',   // PI optional — explicitly skipped (audited)
};

// Advance payment lifecycle (independent of PI presence).
export const PO_ADVANCE_PAYMENT_STATUS = {
  NOT_STARTED:  'NOT_STARTED',
  PART_PAID:    'PART_PAID',    // some advance paid, balance still due — the follow-up may start (poPiRequired.js)
  COMPLETED:    'COMPLETED',
  NOT_REQUIRED: 'NOT_REQUIRED', // set when PI is marked Not Required
};

export const PO_STATUS = {
  DRAFT:              'DRAFT',
  APPROVED:           'APPROVED',
  RELEASED_TO_VENDOR: 'RELEASED_TO_VENDOR',
  PARTIAL_RECEIVED:   'PARTIAL_RECEIVED',   // set by future GRN module
  FULLY_RECEIVED:     'FULLY_RECEIVED',     // set by future GRN module
  CANCELLED:          'CANCELLED',
  CLOSED:             'CLOSED',
};

// PO format — JSL (steel grade/width/finish + discount pricing) vs OTHER (normal).
export const PO_FORMAT_TYPE = {
  JSL:   'JSL',
  OTHER: 'OTHER',
};

// Origin of a PO line's rate (OTHER format).
export const PO_RATE_SOURCE = {
  VENDOR_MASTER:      'VENDOR_MASTER',      // auto-filled from the vendor catalog
  APPROVED_QUOTATION: 'APPROVED_QUOTATION', // negotiated in the approved quotation
  MANUAL:             'MANUAL',             // typed / changed by the user on the PO
};

const poItemSchema = new Schema({
  // Source-indent linkage per line — a multi-indent PO carries items from several
  // indents, so each row records where it came from. Single-indent POs simply
  // repeat the PO's own indent here.
  indentId:      { type: Schema.Types.ObjectId, ref: 'PurchaseIndent' },
  indentNumber:  { type: String, trim: true, default: '' },

  // OTHER-format fields (also used as the canonical description/rate for JSL so
  // downstream GRN/inventory keep working).
  itemName:      { type: String, trim: true, default: '' }, // not required — JSL items use grade/width/finish
  skuCode:       { type: String, trim: true, uppercase: true, default: '' },
  skuId:         { type: Schema.Types.ObjectId, ref: 'SKU' },
  // Source indent line-item linkage (item-level PO traceability). A PO line traces
  // back to the exact indent item it was raised for; older POs leave this null and
  // fall back to skuCode matching.
  indentItemId:  { type: Schema.Types.ObjectId, default: null },
  // Display-only item reference snapshot (e.g. Ind-50.1/26-27) — server-stamped
  // from the source indent item's line number so the PO, its PDF and downstream
  // traces show exactly which indent item the line came from.
  indentItemDisplayNumber: { type: String, trim: true, default: '' },
  hsn:           { type: String, trim: true, default: '' }, // auto-filled from Vendor Master
  quantity:      { type: Number, required: true, min: 0 },
  unit:          { type: String, trim: true, default: 'Pcs' },
  rate:          { type: Number, default: 0, min: 0 },
  gstRate:       { type: Number, default: 0, min: 0, max: 100 },
  // Where this line's rate came from (as the form reports it). A rate that
  // differs from the vendor's Vendor Master rate never reaches the Vendor Master
  // from the PO: it goes to Rate Change Approvals (procurement/rate-change).
  rateSource:    { type: String, enum: [...Object.values(PO_RATE_SOURCE), ''], default: '' },
  // Rate change approval (server-stamped on save). fetchedRate = the vendor's
  // Vendor Master rate when the line was saved (null = the vendor has none).
  // rateChangeStatus '' = the line uses the vendor rate (or older PO).
  fetchedRate:             { type: Number, default: null },
  rateChangeRequestId:     { type: Schema.Types.ObjectId, ref: 'RateChangeRequest', default: null },
  rateChangeRequestNumber: { type: String, trim: true, default: '' },
  rateChangeStatus:        { type: String, enum: ['', 'PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'], default: '' },
  taxableAmount: { type: Number, default: 0, min: 0 }, // qty × rate (server-computed)
  taxAmount:     { type: Number, default: 0, min: 0 }, // taxable × gst% (server-computed)
  totalAmount:   { type: Number, default: 0, min: 0 },

  // JSL-format fields (additive — empty/zero for OTHER items).
  // itemName for JSL is repurposed as the "Grade Width Finish" label (used across
  // PO display); itemDescription preserves the real item description sourced from
  // the indent, so GRN (and anything else needing the true description) doesn't
  // have to parse it back out of that label.
  itemDescription: { type: String, trim: true, default: '' },
  grade:           { type: String, trim: true, default: '' },
  width:           { type: String, trim: true, default: '' },
  finish:          { type: String, trim: true, default: '' },
  baseRate:        { type: Number, default: 0, min: 0 },
  upfrontDiscount: { type: Number, default: 0, min: 0 },
  bonanzaDiscount: { type: Number, default: 0, min: 0 },
  finalPrice:      { type: Number, default: 0 }, // baseRate − upfront − bonanza (server-computed)
  value:           { type: Number, default: 0 }, // quantity × finalPrice (server-computed)

  // Future GRN linkage
  receivedQty:   { type: Number, default: 0, min: 0 },
  pendingQty:    { type: Number, default: 0, min: 0 },
}, { _id: true });

const vendorPurchaseOrderSchema = new Schema({
  ...baseSchemaFields,

  // ── Header ──
  // poNumber is assigned only on approval (generateVendorPoNumber) so the final
  // sequence follows approval order, not draft-creation order — sparse because
  // many DRAFT POs simultaneously have no poNumber yet.
  poNumber: { type: String, unique: true, sparse: true, trim: true, index: true }, // auto: AGL/PO-001/26-27
  // Temporary reference assigned at draft creation (generateVendorPoDraftNumber)
  // — never consumes the final poNumber sequence.
  draftNumber: { type: String, trim: true, default: '', index: true }, // e.g. DRAFT-001/26-27
  poDate:   { type: Date, default: Date.now },

  // PO format / layout. Existing records default to OTHER.
  poFormatType: { type: String, enum: Object.values(PO_FORMAT_TYPE), default: PO_FORMAT_TYPE.OTHER },

  // Indent linkage (mandatory — POs are never standalone).
  // indentId / indentNumber hold the PRIMARY (first) indent for backward
  // compatibility; indentIds / indentNumbers hold every indent a multi-indent PO
  // draws items from (a single-indent PO has one entry each).
  indentId:     { type: Schema.Types.ObjectId, ref: 'PurchaseIndent', required: true, index: true },
  indentNumber: { type: String, trim: true, index: true },
  indentIds:    { type: [{ type: Schema.Types.ObjectId, ref: 'PurchaseIndent' }], default: [], index: true },
  indentNumbers:{ type: [{ type: String, trim: true }], default: [] },

  // Vendor reference — polymorphic by design: NEW POs store a Vendor-master id,
  // legacy POs store a Party id. Resolved via resolveVendor() in the service, so
  // this is intentionally never populated (no static `ref`). The vendor* fields
  // below are snapshotted at PO time so the PO stays immutable history either way.
  vendorId:      { type: Schema.Types.ObjectId, required: true, index: true },
  vendorName:    { type: String, trim: true, default: '' },
  vendorGST:     { type: String, trim: true, uppercase: true, default: '' },
  vendorPAN:     { type: String, trim: true, uppercase: true, default: '' },
  vendorAddress: { type: String, trim: true, default: '' },
  vendorEmail:   { type: String, trim: true, lowercase: true, default: '' },
  vendorPhone:   { type: String, trim: true, default: '' },

  // Commercial terms
  deliveryTerms: { type: String, trim: true, default: '' },
  paymentTerms:  { type: String, trim: true, default: '' },
  leadTime:      { type: String, trim: true, default: '' },   // e.g. "7 days"
  // Calendar days from poDate to expectedDeliveryDate (poLeadTime.js); leadTime
  // is its printed text. null on POs saved before this field existed.
  leadTimeDays:  { type: Number, min: 0, default: null },
  creditPeriod:  { type: Number, default: 0, min: 0 },        // days
  // Terms & Conditions printed on this PO's PDF (see poTerms.js). No default on
  // purpose: a PO saved before this field existed has none and keeps printing
  // its Remarks, as it always did.
  termsAndConditions: { type: String, trim: true },

  // ── Lines & totals ──
  items: { type: [poItemSchema], default: [] },
  totalTaxableValue: { type: Number, default: 0, min: 0 },
  totalGSTAmount:    { type: Number, default: 0, min: 0 },
  grandTotal:        { type: Number, default: 0, min: 0 },

  // ── Workflow ──
  approvalStatus: { type: String, enum: Object.values(PO_APPROVAL_STATUS), default: PO_APPROVAL_STATUS.DRAFT, index: true },
  releaseStatus:  { type: String, enum: Object.values(PO_RELEASE_STATUS), default: PO_RELEASE_STATUS.NOT_RELEASED, index: true },
  poStatus:       { type: String, enum: Object.values(PO_STATUS), default: PO_STATUS.DRAFT, index: true },
  // Draft working copy vs submitted for approval (poSubmission.js). No default:
  // a PO saved before this field existed was already in the approval queue, so a
  // missing value reads as SUBMITTED.
  submissionStatus: { type: String, enum: Object.values(PO_SUBMISSION_STATUS), index: true },
  submittedAt:      { type: Date, default: null },
  submittedById:    { type: Schema.Types.ObjectId, ref: 'User', default: null },
  submittedBy:      { type: String, trim: true, default: '' },
  // New-vendor rule (approvers/newVendorRule.js), stamped when the draft is saved /
  // submitted. No defaults: a PO saved before the rule has none. isRequired = the
  // PO may only be decided by the MD or the purchase approver (poApproval.js);
  // vendorCreatedAt = the Vendor Master record's creation date it was judged on.
  newVendorApproval: {
    isRequired:      { type: Boolean },
    reason:          { type: String, trim: true },
    vendorCreatedAt: { type: Date },
    evaluatedAt:     { type: Date },
  },
  approval: {
    decidedBy:   { type: String, trim: true, default: '' },
    decidedById: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt:   { type: Date, default: null },
    remarks:     { type: String, trim: true, default: '' },
    // Where the approver was when approving (city only; common/geo/signingLocation.js). Per approval,
    // fixed at the moment of approval — the PDF always prints this, wherever it is opened from.
    signingLocation: { type: signingLocationSchema(), default: undefined },
    // Signature / stamp images applied by this approval (immutable versions —
    // approvals/signatureAsset.model.js). The PDF of an approved PO prints these,
    // never later defaults. Absent on POs approved before it existed.
    signatory: {
      recordedAt:       { type: Date },
      signatureAssetId: { type: Schema.Types.ObjectId, ref: 'SignatureAssetVersion' },
      signatureSha256:  { type: String, trim: true },
      stampAssetId:     { type: Schema.Types.ObjectId, ref: 'SignatureAssetVersion' },
      stampSha256:      { type: String, trim: true },
    },
  },

  // ── MD review (poSigning.js) ──
  // A normal PO the system approved needs no approval from the MD, but is queued for his Review & Sign. This is
  // its own state — it never changes approvalStatus / poStatus / approval.* and blocks nothing. No defaults: it
  // is set only when a PO is approved by the system (purchaseOrder.service approve()), so every PO approved
  // before this existed has none and is not queued. signingLocation / signatory are the MD's OWN, taken at the
  // review; approval.signingLocation stays AUTOMATIC as recorded.
  mdReview: {
    status:      { type: String, enum: ['PENDING', 'SIGNED'] },
    requestedAt: { type: Date },
    reviewedBy:     { type: String, trim: true },
    reviewedById:   { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt:     { type: Date },
    remarks:        { type: String, trim: true },
    signingLocation: { type: signingLocationSchema(), default: undefined },
    signatory: {
      recordedAt:       { type: Date },
      signatureAssetId: { type: Schema.Types.ObjectId, ref: 'SignatureAssetVersion' },
      signatureSha256:  { type: String, trim: true },
      stampAssetId:     { type: Schema.Types.ObjectId, ref: 'SignatureAssetVersion' },
      stampSha256:      { type: String, trim: true },
    },
    // True when the PO had already gone to the vendor when it was signed: the released copy is kept as it was
    // sent (poPdfUrl), and the signed PDF below is a separate, clearly labelled version.
    afterRelease:         { type: Boolean },
    reviewedPdfUrl:       { type: String, trim: true },
    reviewedPdfFileName:  { type: String, trim: true },
  },

  // ── Release information ──
  releasedBy:              { type: String, trim: true, default: '' },
  releasedById:            { type: Schema.Types.ObjectId, ref: 'User' },
  releasedAt:              { type: Date, default: null },
  supplierEmailSent:       { type: Boolean, default: false },
  supplierEmailSentAt:     { type: Date, default: null },
  supplierAcknowledgement: { type: String, trim: true, default: '' },

  // ── Document storage ──
  poPdfUrl:      { type: String, trim: true, default: '' },
  poPdfFileName: { type: String, trim: true, default: '' },

  // ── Step 1.5 — material follow-up linkage (additive) ──
  followUpStatus:       { type: String, enum: Object.values(PO_FOLLOWUP_STATUS), default: PO_FOLLOWUP_STATUS.NOT_STARTED, index: true },
  readyForGrnAt:        { type: Date, default: null },
  finalMaterialDate:    { type: Date, default: null }, // confirmed delivery date (optional; from the follow-up) — does NOT gate GRN
  // Short-lived lock held while a GRN against this PO is being completed, so two
  // GRNs can never both receive the same remaining quantity (see grn.service).
  grnPostingLockAt:     { type: Date, default: null },
  expectedDeliveryDate: { type: Date, default: null }, // poDate + leadTimeDays (legacy fallback: releasedAt + leadTime)

  // ── Step 1.4 — "PI Required?" (poPiRequired.js): No = Release → Follow-up → GRN; Yes = Release →
  // PI (1.06) → Advance (1.07) → Follow-up (1.05) → GRN. Set on the PO list / Bulk Release.
  piRequired:   { type: Boolean, default: false, index: true },

  // ── Step 1.6 — proforma invoice linkage (additive) ──
  piStatus:     { type: String, enum: Object.values(PO_PI_STATUS), default: PO_PI_STATUS.NOT_RECEIVED, index: true },
  piId:         { type: Schema.Types.ObjectId, ref: 'ProformaInvoice', default: null },
  piNumber:     { type: String, trim: true, default: '' },
  piReceivedAt: { type: Date, default: null },

  // ── Step 1.7 — advance payment lifecycle ──
  advancePaymentStatus: { type: String, enum: Object.values(PO_ADVANCE_PAYMENT_STATUS), default: PO_ADVANCE_PAYMENT_STATUS.NOT_STARTED, index: true },

  // ── Revision linkage (created via "Revise PO" on a cancelled PO) ──
  // The new PO points back to the cancelled one it was revised from; the cancelled
  // PO itself is never mutated (the "revised as" link is resolved by query).
  revisedFromPoId:     { type: Schema.Types.ObjectId, ref: 'VendorPurchaseOrder', default: null, index: true },
  revisedFromPoNumber: { type: String, trim: true, default: '' },
  revisionNo:          { type: Number, default: 0 }, // 0 = original, 1 = first revision, …

  // ── PI Not Required — full audit trail (kept forever) ──
  piNotRequiredReason:  { type: String, trim: true, default: '' },
  piNotRequiredRemarks: { type: String, trim: true, default: '' },
  piNotRequiredBy:      { type: Schema.Types.ObjectId, ref: 'User', default: null },
  piNotRequiredByName:  { type: String, trim: true, default: '' },
  piNotRequiredAt:      { type: Date, default: null },

}, baseSchemaOptions);

// ── Indexes ──────────────────────────────────────────────────
vendorPurchaseOrderSchema.index({ poNumber: 'text', indentNumber: 'text', vendorName: 'text' });
vendorPurchaseOrderSchema.index({ vendorId: 1, poStatus: 1 });
vendorPurchaseOrderSchema.index({ poDate: -1 });

const VendorPurchaseOrder = model('VendorPurchaseOrder', vendorPurchaseOrderSchema);
export default VendorPurchaseOrder;
