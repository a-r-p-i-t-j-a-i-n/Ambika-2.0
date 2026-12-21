import asyncHandler from '../../middleware/asyncHandler.js';
import { approvalService } from './approval.service.js';
import { signatureAssetsService } from './signatureAssets.service.js';
import { ApiResponse } from '../../utils/apiResponse.js';

export const approvalController = {
  list: asyncHandler(async (req, res) => {
    const { docs, pagination, summary, phases, vendors } = await approvalService.list(req.query);
    res.json(ApiResponse.ok('Approvals retrieved', { rows: docs, summary, phases, vendors }, pagination));
  }),

  signatureProfile: asyncHandler(async (req, res) => {
    res.json(ApiResponse.ok('Signature profile', await approvalService.signatureProfile(req.user)));
  }),

  // A version a document was signed with (audit). Never cached by the browser.
  signatureAssetImage: asyncHandler(async (req, res) => {
    const { data, mimeType } = await signatureAssetsService.getImage(req.params.versionId);
    res.set({ 'Content-Type': mimeType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(data);
  }),

  resolveLocation: asyncHandler(async (req, res) => {
    res.json(ApiResponse.ok('Signing location', await approvalService.resolveLocation(req.body, req.user)));
  }),

  previewSigned: asyncHandler(async (req, res) => {
    const { documentType, documentId } = req.params;
    const { buffer, fileName } = await approvalService.previewSigned({ documentType, documentId, ...req.body }, req.user);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  }),

  getByDocument: asyncHandler(async (req, res) => {
    const { documentType, documentId } = req.params;
    const row = await approvalService.getByDocument(documentType, documentId);
    res.json(ApiResponse.ok(row ? 'Approval retrieved' : 'No approval record yet', row || null));
  }),

  sign: asyncHandler(async (req, res) => {
    const { documentType, documentId } = req.params;
    const row = await approvalService.sign({ documentType, documentId, ...req.body }, req.user);
    res.json(ApiResponse.ok('Document signed — MD Approved', row));
  }),

  replaceSignature: asyncHandler(async (req, res) => {
    const { documentType, documentId } = req.params;
    const row = await approvalService.replaceSignature({ documentType, documentId, ...req.body }, req.user);
    res.json(ApiResponse.ok('Signature replaced', row));
  }),

  removeSignature: asyncHandler(async (req, res) => {
    const { documentType, documentId } = req.params;
    const row = await approvalService.removeSignature({ documentType, documentId, ...req.body }, req.user);
    res.json(ApiResponse.ok('Signature removed', row));
  }),
};
