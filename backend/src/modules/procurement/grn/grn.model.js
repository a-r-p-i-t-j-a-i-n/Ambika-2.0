import mongoose from 'mongoose';
import { baseSchemaFields, baseSchemaOptions } from '../../../database/BaseSchema.js';
import { RM_RECEIVED_AT_LOCATIONS } from '../../inventory/inventoryStock.model.js';
import { INVENTORY_DESTINATION } from '../../skus/sku.model.js';

const { Schema, model } = mongoose;

/**
 * Goods Receipt Note — Purchase FMS Step 1.8 (Receive Material / GRN).
 *
 * The first inventory-impacting module. A GRN can only be raised for a PO that
 * is READY_FOR_GRN (follow-up done) AND whose advance payment is complete.
 * On COMPLETE it updates PO/PI received quantities, fixes each line's inventory
 * destination (from the SKU master), generates the Goods Receiving & Inspection
 * Report PDF and sets qcStatus PENDING for Incoming QC (Step 1.9). Usable stock
 * posts later, when that QC completes — see GRN_STOCK_POSTING_STAGE. GRNs
 * completed before that change posted stock here, and keep their movements.
 */

export const GRN_STATUS = {
  DRAFT:            'DRAFT',
  RECEIVED:         'RECEIVED',
  PARTIAL_RECEIVED: 'PARTIAL_RECEIVED',
  FULLY_RECEIVED:   'FULLY_RECEIVED',
  CANCELLED:        'CANCELLED',
};

export const HOW_ITEM_RECEIVED = {
  FULL_MATERIAL_RECEIVED: 'FULL_MATERIAL_RECEIVED',
  PARTIAL_RECEIVED:       'PARTIAL_RECEIVED',
  EXTRA_RECEIVED:         'EXTRA_RECEIVED',
  DAMAGED_RECEIVED:       'DAMAGED_RECEIVED',
};

export const GRN_QC_STATUS = {
  PENDING:  'PENDING',  // ready for Step 1.9 Incoming QC
  PASSED:   'PASSED',
  FAILED:   'FAILED',
  PARTIAL:  'PARTIAL',
};

/**
 * Which inventory module a GRN receives into — one per GRN.
 *   RM                    Raw Material IMS (coils / circles) — posts at "Received At"
 *   CONSUMABLE_PACKAGING  Consumable & Packaging IMS (and every other purchasable
 *                         non-RM type) — posts at the GRN's own store, as before
 * Finished Goods are produced in-house and never purchased (purchase-item-guard),
 * so they are not an option here.
 */
export const GRN_INVENTORY_TYPE = {
  RM: 'RM',
  CONSUMABLE_PACKAGING: 'CONSUMABLE_PACKAGING',
};
export const GRN_INVENTORY_TYPE_LABEL = {
  RM: 'Raw Material (RM)',
  CONSUMABLE_PACKAGING: 'Consumable & Packaging',
};

/**
 * When a GRN's stock reaches usable inventory — one value per GRN, stamped by
 * grnService.complete().
 *
 *   null / absent   LEGACY: completed before QC-gated posting existed. All
 *                   received lines were posted as GRN_IN at completion and
 *                   Incoming QC moves the rejected qty back out. Never reposted.
 *   QC_COMPLETION   nothing posts at GRN completion; each line's ACCEPTED qty
 *                   posts as GRN_IN when its Incoming QC completes (after the
 *                   MD has signed the GRN). Rejected / rework never enter stock.
 *
 * Absent is deliberately the legacy value, so no migration is needed and no
 * historical GRN can ever be read as "still has stock to post".
 */
export const GRN_STOCK_POSTING_STAGE = {
  QC_COMPLETION: 'QC_COMPLETION',
};

/**
 * Where one received line's stock stands (QC_COMPLETION GRNs only; null on
 * legacy GRNs and on drafts).
 *   AWAITING_QC  received, not yet usable — waiting for its Incoming QC
 *   POSTED       QC completed; the accepted qty was posted (movementId set)
 *   NOT_POSTED   QC completed with nothing accepted — nothing entered stock
 */
export const GRN_LINE_STOCK_STATUS = {
  AWAITING_QC: 'AWAITING_QC',
  POSTED: 'POSTED',
  NOT_POSTED: 'NOT_POSTED',
};

const grnDocumentSchema = new Schema({
  fileName:   { type: String, default: '' },
  fileUrl:    { type: String, default: '' },
  fileType:   { type: String, default: '' },
  uploadedAt: { type: Date, default: null },
}, { _id: false });

const grnItemSchema = new Schema({
  poItemId:   { type: Schema.Types.ObjectId }, // PO line _id (match-back)
  // Which PO this line belongs to (multi-PO GRN) — resolved server-side from
  // poItemId/skuCode against the selected POs, never trusted from the client.
  // Single-PO GRNs carry the one poId here too, same as the header's.
  poId:       { type: Schema.Types.ObjectId, ref: 'VendorPurchaseOrder', default: null },
  poNumber:   { type: String, trim: true, default: '' },
  skuId:      { type: Schema.Types.ObjectId, ref: 'SKU' },
  skuCode:    { type: String, trim: true, uppercase: true, default: '' },
  itemName:   { type: String, required: true, trim: true },
  unit:       { type: String, trim: true, default: 'Pcs' },

  orderedQty:            { type: Number, default: 0, min: 0 }, // PO line qty
  previouslyReceivedQty: { type: Number, default: 0, min: 0 }, // before this GRN
  pendingBeforeGrn:      { type: Number, default: 0, min: 0 }, // orderedQty - previouslyReceivedQty (read-only, PO-derived)
  invoiceQty:            { type: Number, default: 0, min: 0 }, // vendor invoice/challan qty
  receivedQty:           { type: Number, required: true, min: 0 }, // physically received now
  shortQty:              { type: Number, default: 0 },         // invoiceQty - receivedQty
  extraQty:              { type: Number, default: 0, min: 0 }, // received beyond pendingBeforeGrn
  pendingQty:            { type: Number, default: 0, min: 0 }, // orderedQty - total received (pending AFTER this GRN)

  rate:    { type: Number, default: 0, min: 0 }, // unit cost (PO/PI rate)
  amount:  { type: Number, default: 0, min: 0 }, // receivedQty × rate
  batchNo: { type: String, trim: true, default: '' },
  remarks: { type: String, trim: true, default: '' },
  // Material Receipt Type of THIS line (chosen per SKU on the GRN form). null
  // only on lines saved before it moved off the header — readers fall back to
  // the GRN's header howItemReceived for those (see lineReceiptType).
  howItemReceived: { type: String, enum: [...Object.values(HOW_ITEM_RECEIVED), null], default: null },
  // The user's explicit consent to receive this line beyond the PO's pending qty.
  // Server-normalised: only ever true while extraQty > 0 (see applyOverReceiptConsent).
  allowOverReceipt: { type: Boolean, default: false },

  // Set after stock posting (back-reference to the ledger row).
  movementId:     { type: Schema.Types.ObjectId, ref: 'InventoryMovement' },
  movementNumber: { type: String, trim: true, default: '' },

  // ── Inventory routing — derived by the server from the SKU master, never
  // taken from the client (grnItemSchema in grn.validation does not accept
  // them). Re-derived on every draft save and fixed at completion, so the
  // posting at QC uses the destination decided when the goods were received.
  itemTypeAtReceipt:    { type: String, trim: true, default: '' },
  inventoryDestination: { type: String, enum: [...Object.values(INVENTORY_DESTINATION), null], default: null },
  stockWarehouse:       { type: String, trim: true, default: '' }, // where the accepted qty posts

  // ── Purchase unit → stock unit (skus/unitConversion.js) ──────────────────
  // Set only when this line's `unit` is the SKU's Purchase Unit and differs
  // from its stock unit: 5 BOX at 1 BOX = 25 PCS → stockUnit PCS,
  // conversionFactor 25, stockQty 125. Derived by the server from the SKU
  // master like the routing above — re-derived on every draft save, FROZEN at
  // completion — and the factor the QC posting multiplies by. A later edit of
  // the SKU's factor never reaches a completed GRN. null = no conversion (1:1),
  // which is every line saved before this existed and every same-unit SKU.
  stockUnit:        { type: String, trim: true, default: null },
  conversionFactor: { type: Number, default: null },
  stockQty:         { type: Number, default: null }, // receivedQty × conversionFactor

  // ── QC-gated posting (see GRN_STOCK_POSTING_STAGE) — null on legacy GRNs ──
  stockStatus:   { type: String, enum: [...Object.values(GRN_LINE_STOCK_STATUS), null], default: null },
  postedQty:     { type: Number, default: 0, min: 0 },                         // accepted qty posted (line unit)
  postedStockQty: { type: Number, default: null },                             // the same, in the stock unit (converted lines only)
  postedQcId:    { type: Schema.Types.ObjectId, ref: 'IncomingQC', default: null },
  stockPostedAt: { type: Date, default: null },
}, { _id: true });

const grnSchema = new Schema({
  ...baseSchemaFields,

  grnNumber: { type: String, unique: true, trim: true, index: true }, // AGL/GRN-001/26-27
  uniqueId:  { type: String, trim: true, index: true },               // UID-1 (global)
  grnDate:   { type: Date, default: Date.now },

  // ── PO / PI / Indent linkage ──
  // poId is required UNLESS isWithoutPo is true — a GRN raised with no Purchase
  // Order at all (e.g. an emergency / walk-in receipt). See isWithoutPo below.
  // Multi-PO GRN: poId/poNumber are the PRIMARY (first selected) PO, kept for
  // every reader that only knows about one PO; poIds/poNumbers carry the full
  // set. Same pattern as indentId+indentIds on the PO model, or qcId+qcIds on
  // the Vendor Invoice. piId/indentId likewise mirror the primary PO only —
  // display/snapshot fields, not something GRN itself gates on.
  poId:         { type: Schema.Types.ObjectId, ref: 'VendorPurchaseOrder', default: null, index: true },
  poNumber:     { type: String, trim: true, index: true },
  poIds:        { type: [{ type: Schema.Types.ObjectId, ref: 'VendorPurchaseOrder' }], default: [] },
  poNumbers:    { type: [String], default: [] },
  piId:         { type: Schema.Types.ObjectId, ref: 'ProformaInvoice' },
  piNumber:     { type: String, trim: true, default: '' },
  indentId:     { type: Schema.Types.ObjectId, ref: 'PurchaseIndent' },
  indentNumber: { type: String, trim: true, default: '' },

  /**
   * A GRN raised with no Purchase Order behind it at all — vendor and items are
   * entered by hand instead of sourced from a PO. Every PO-derived figure
   * (orderedQty, previouslyReceivedQty, pendingQty, extraQty) is fixed at 0 for
   * such a GRN's lines, since there is nothing to compare the receipt against.
   * Kept as an explicit flag (rather than inferred from `!poId`) so intent is
   * never guessed from a null — the same pattern as the Follow-up module's
   * isActiveFollowUp.
   */
  isWithoutPo:  { type: Boolean, default: false, index: true },

  // ── Vendor snapshot ──
  vendorId:      { type: Schema.Types.ObjectId, ref: 'Party', index: true },
  vendorName:    { type: String, trim: true, default: '' },
  vendorGST:     { type: String, trim: true, default: '' },
  vendorAddress: { type: String, trim: true, default: '' },
  vendorPhone:   { type: String, trim: true, default: '' },

  // ── Receipt header ──
  challanNumber: { type: String, trim: true, default: '' },
  invoiceNumber: { type: String, trim: true, default: '' },
  invoiceDate:   { type: Date, default: null },
  /**
   * Step 1.10 "Invoice Received" Yes / No (see grnInvoiceReceived.js). Deliberately NO default: a GRN saved before
   * this field carries nothing and is never held back; the GRN form always sends Yes or No.
   */
  invoiceReceived:       { type: Boolean },
  invoiceReceivedAt:     { type: Date, default: null },
  invoiceReceivedById:   { type: Schema.Types.ObjectId, ref: 'User', default: null },
  invoiceReceivedByName: { type: String, trim: true, default: '' },
  invoiceReceivedVia:    { type: String, enum: ['', 'GRN', 'STEP_1_10', 'CORRECTION'], default: '' },

  vehicleNumber: { type: String, trim: true, default: '' },
  receivedBy:    { type: String, trim: true, default: '' },
  preparedBy:    { type: String, trim: true, default: '' },
  warehouse:     { type: String, trim: true, default: 'MAIN' }, // inventory default warehouse
  /**
   * Material Receipt Type is chosen PER LINE (items[].howItemReceived). This
   * header value is kept, never discarded: on GRNs saved before the move it is
   * the only value, and their lines read it as their own. On newer GRNs the
   * service derives it from the lines — the one type every line shares, or
   * null when the lines differ.
   */
  howItemReceived: { type: String, enum: [...Object.values(HOW_ITEM_RECEIVED), null], default: HOW_ITEM_RECEIVED.FULL_MATERIAL_RECEIVED },

  // ── Lines & totals ──
  items: { type: [grnItemSchema], default: [] },
  totalOrderedQty:  { type: Number, default: 0, min: 0 },
  totalInvoiceQty:  { type: Number, default: 0, min: 0 },
  totalReceivedQty: { type: Number, default: 0, min: 0 },
  totalShortQty:    { type: Number, default: 0 },
  totalValue:       { type: Number, default: 0, min: 0 },

  // ── Status & QC handoff ──
  grnStatus:   { type: String, enum: Object.values(GRN_STATUS), default: GRN_STATUS.DRAFT, index: true },
  qcStatus:    { type: String, enum: Object.values(GRN_QC_STATUS), default: GRN_QC_STATUS.PENDING, index: true },
  // Step 1.9 — Incoming QC linkage (additive). A multi-PO GRN gets one QC per
  // PO (see incomingQc.service.js) — qcId/qcNumber are the PRIMARY (earliest)
  // QC for back-compat; qcIds/qcNumbers carry every QC. A single-PO GRN has
  // exactly one, so these always stay in lockstep with qcId/qcNumber.
  qcId:          { type: Schema.Types.ObjectId, ref: 'IncomingQC', default: null },
  qcNumber:      { type: String, trim: true, default: '' },
  qcIds:         { type: [{ type: Schema.Types.ObjectId, ref: 'IncomingQC' }], default: [] },
  qcNumbers:     { type: [String], default: [] },
  qcCompletedAt: { type: Date, default: null },
  // Short-lived lock held while a QC for this GRN is being created or completed,
  // so two requests can never both create (or both complete) a QC for one GRN
  // (see incomingQc.service). Expires on its own, so a crash cannot strand it.
  qcLockAt:      { type: Date, default: null },
  // Completion claim + idempotency guard: flipped false→true by complete()
  // before anything is written. On a QC_COMPLETION GRN it means "receipt
  // finalised", not "stock is in inventory" — see stockPostingStage.
  stockPosted: { type: Boolean, default: false },

  /** See GRN_STOCK_POSTING_STAGE. null = legacy (posted at GRN completion). */
  stockPostingStage: { type: String, enum: [...Object.values(GRN_STOCK_POSTING_STAGE), null], default: null, index: true },

  /**
   * "Add to RM Stock" — LEGACY opt-in. On a legacy GRN (stockPostingStage null)
   * Raw Material / Circle lines posted ONLY when this was true; that record is
   * kept and never reinterpreted. A QC_COMPLETION GRN always routes its RM
   * lines to RM IMS, and complete() sets this to "has RM lines" so older
   * readers still read it truthfully.
   */
  addToRmStock: { type: Boolean, default: false },

  /**
   * LEGACY: the Inventory Type an operator chose by hand (one per GRN). Retired
   * — destinations are now derived per line from the SKU master. Kept read-only
   * so historical GRNs still show what was chosen; new GRNs leave it null.
   */
  inventoryType: { type: String, enum: [...Object.values(GRN_INVENTORY_TYPE), null], default: null },

  /**
   * "Received At" for the RM lines — where the material physically landed.
   *
   * The same two-value list and the same default the RM Stock In screen uses,
   * so there is ONE definition of this field (see RM_RECEIVED_AT_LOCATIONS).
   * It becomes the `warehouse` of the RM movements this GRN posts.
   *
   * Separate from `warehouse` above on purpose: that one is the GRN's own
   * store (MAIN) and still carries every non-RM line. Nothing maps one onto the
   * other. null until an RM-posting completion sets it, so no historical GRN
   * gains a location it never had.
   */
  rmReceivedAtLocation: { type: String, enum: [...RM_RECEIVED_AT_LOCATIONS, null], default: null },
  receivedAt:  { type: Date, default: null },
  completedAt: { type: Date, default: null },
  completedBy: { type: String, trim: true, default: '' },

  // ── Documents ──
  grnPdfUrl:        { type: String, trim: true, default: '' },
  grnPdfFileName:   { type: String, trim: true, default: '' },

  // ── MD Digital Approval (mirror of DocumentApproval — see modules/approvals) ──
  approvalStatus: {
    type: String,
    enum: ['NOT_REQUIRED', 'READY_FOR_MD_APPROVAL', 'MD_APPROVED'],
    default: 'NOT_REQUIRED',
    index: true,
  },
  challanDocument:  { type: grnDocumentSchema, default: () => ({}) },
  // GRN Proof — every uploaded file (several allowed). `challanDocument` above always mirrors the FIRST one so
  // older readers keep working; a GRN saved before this field has only `challanDocument` (see grnProofDocs.js).
  challanDocuments: { type: [grnDocumentSchema], default: [] },
  invoiceDocument:  { type: grnDocumentSchema, default: () => ({}) },

  remarks: { type: String, trim: true, default: '' },

  /**
   * Incoming QC typed on the combined GRN + QC form while this GRN is still a
   * DRAFT — a QC record can only exist once the GRN is completed, so until then
   * the entries are kept here (see grnQcSave.service). Storage only: no posting,
   * stock or approval rule reads it. Cleared once the QC records exist.
   *   [{ poId, qcDate, checkedByName, preparedBy, remarks, qcReportDocument,
   *      items: [{ lineKey, receivedQty, acceptedQty, rejectedQty, reworkQty, qcRemarks, … }] }]
   */
  qcDraft: { type: mongoose.Schema.Types.Mixed, default: null },
}, baseSchemaOptions);

grnSchema.index({ grnNumber: 'text', poNumber: 'text', vendorName: 'text', invoiceNumber: 'text', uniqueId: 'text' });
grnSchema.index({ vendorId: 1, grnStatus: 1 });
grnSchema.index({ grnDate: -1 });

const GoodsReceiptNote = model('GoodsReceiptNote', grnSchema);
export default GoodsReceiptNote;
