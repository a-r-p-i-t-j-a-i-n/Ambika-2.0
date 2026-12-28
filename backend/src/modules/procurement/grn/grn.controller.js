import asyncHandler from '../../../middleware/asyncHandler.js';
import { grnService } from './grn.service.js';
import { grnQcSaveService } from './grnQcSave.service.js';
import { attachStepTiming } from '../stepTiming.js';
import { ApiResponse } from '../../../utils/apiResponse.js';

export const grnController = {
  getAll: asyncHandler(async (req, res) => {
    const { docs: rows, pagination } = await grnService.getAll(req.query);
    // The 1.10 list (Invoice Received Yes / No) reads that step's timing; every other GRN list the GRN step's.
    const docs = await attachStepTiming(req.query.invoiceReceived ? 'GRN_INVOICE' : 'GRN', rows);
    res.json(ApiResponse.ok('GRNs retrieved', docs, pagination));
  }),

  getStats: asyncHandler(async (_req, res) => {
    const stats = await grnService.getStats();
    res.json(ApiResponse.ok('GRN stats', stats));
  }),

  getByPo: asyncHandler(async (req, res) => {
    const grns = await grnService.getByPo(req.params.poId);
    res.json(ApiResponse.ok('GRNs for PO', grns));
  }),

  getById: asyncHandler(async (req, res) => {
    const grn = await grnService.getById(req.params.id);
    res.json(ApiResponse.ok('GRN retrieved', grn));
  }),

  create: asyncHandler(async (req, res) => {
    const grn = await grnService.create(req.body, req.user);
    res.status(201).json(ApiResponse.created('GRN created', grn));
  }),

  // One Save on the combined GRN + Incoming QC form (draft, or complete both).
  saveWithQc: asyncHandler(async (req, res) => {
    const result = await grnQcSaveService.save(req.params.id || null, req.body, req.user);
    const msg = req.body.complete ? 'GRN and Incoming QC completed' : 'GRN and Incoming QC saved as draft';
    res.status(req.params.id ? 200 : 201).json(ApiResponse.ok(msg, result));
  }),

  // Preview the GRN PDF from current (unsaved) form data — streams the PDF, persists nothing.
  previewPdf: asyncHandler(async (req, res) => {
    const buffer = await grnService.previewPdf(req.body, req.user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="grn-preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  }),

  update: asyncHandler(async (req, res) => {
    const grn = await grnService.update(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('GRN updated', grn));
  }),

  remove: asyncHandler(async (req, res) => {
    const grn = await grnService.remove(req.params.id, req.user, { reason: req.body?.reason });
    res.json(ApiResponse.ok('GRN deleted', grn));
  }),

  // What correcting / deleting this GRN would touch (later steps, signature).
  changeCheck: asyncHandler(async (req, res) => {
    const check = await grnService.changeCheck(req.params.id);
    res.json(ApiResponse.ok('GRN change check', check));
  }),

  // Correct a completed GRN (procurement.editGrn).
  correct: asyncHandler(async (req, res) => {
    const grn = await grnService.correct(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('GRN corrected', grn));
  }),

  // Step 1.10 — the vendor invoice has arrived (a status only; no invoice record is made).
  markInvoiceReceived: asyncHandler(async (req, res) => {
    const grn = await grnService.markInvoiceReceived(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('Invoice marked as received', grn));
  }),

  complete: asyncHandler(async (req, res) => {
    const grn = await grnService.complete(req.params.id, req.body, req.user);
    // What actually happened, counted by the service rather than inferred by the
    // screen: nothing is stocked yet — the lines wait for MD signature + QC.
    const rm = grn.$locals?.rmSummary || null;
    const message = `GRN completed — ${rm?.awaitingQcLineCount || 0} line(s) awaiting QC. `
      + 'Stock posts after the MD signs the GRN and Incoming QC is completed.';
    res.json(ApiResponse.ok(message, { ...grn.toObject(), rmSummary: rm }));
  }),

  cancel: asyncHandler(async (req, res) => {
    const grn = await grnService.cancel(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok('GRN cancelled', grn));
  }),
};
