import asyncHandler from '../../../middleware/asyncHandler.js';
import { ApiResponse } from '../../../utils/apiResponse.js';
import { rateChangeService, RATE_APPROVER_PERMISSIONS } from './rateChange.service.js';
import { selfApprovalBlock } from './rateChange.rules.js';
import { canDecideAs } from '../approvers/purchaseApprovers.js';
import { newVendorPoApprovalService } from '../approvers/newVendorPoApproval.js';
import { approveForRelease } from '../purchase-order/poSendForRelease.js';

// The approval permissions, or being the MD / the purchase approver.
const canApprove = (req) => canDecideAs(req, RATE_APPROVER_PERMISSIONS);

// A refused decision that carries data (e.g. the current vendor rate after a
// stale-rate conflict) — the global error handler would drop it.
const withConflictData = (fn) => asyncHandler(async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err?.data && err.statusCode) {
      res.status(err.statusCode).json({ ...ApiResponse.fail(err.message), data: err.data });
      return;
    }
    throw err;
  }
});

export const rateChangeController = {
  list: asyncHandler(async (req, res) => {
    const data = await rateChangeService.list(req.query);
    res.json(ApiResponse.ok('Rate change requests', { ...data, canApprove: canApprove(req) }));
  }),

  getById: asyncHandler(async (req, res) => {
    const data = await rateChangeService.getById(req.params.id);
    const approver = canApprove(req);
    res.json(ApiResponse.ok('Rate change request', {
      ...data,
      canApprove: approver,
      // Why this user can't approve this one ('' = they can, when it is pending).
      approveBlock: approver ? selfApprovalBlock(req.user, data) : 'You do not have permission to approve rate changes',
    }));
  }),

  // New-vendor POs for the Purchase Approval page (the same list for every signed-in user; `canDecide` is per viewer).
  poApprovals: asyncHandler(async (req, res) => {
    const data = await newVendorPoApprovalService.list(req.query, req.user, req.userPermissions);
    res.json(ApiResponse.ok('New-vendor PO approvals', data));
  }),

  poApproval: asyncHandler(async (req, res) => {
    const data = await newVendorPoApprovalService.getById(req.params.id, req.user, req.userPermissions);
    res.json(ApiResponse.ok('New-vendor PO approval', data));
  }),

  history: asyncHandler(async (req, res) => {
    const data = await rateChangeService.history(req.query);
    res.json(ApiResponse.ok('Rate change history', data));
  }),

  vendorRate: asyncHandler(async (req, res) => {
    const data = await rateChangeService.vendorRate(req.query);
    res.json(ApiResponse.ok('Vendor rate', data));
  }),

  approve: withConflictData(async (req, res) => {
    const data = await rateChangeService.approve(req.params.id, req.body, req.user);
    // The PO that waited on this rate change goes on to release once nothing else holds it.
    if (data?.poId) await approveForRelease(data.poId, req.user);
    res.json(ApiResponse.ok(`Rate change ${data.requestNumber} approved — vendor rate and PO updated`, data));
  }),

  reject: withConflictData(async (req, res) => {
    const data = await rateChangeService.reject(req.params.id, req.body, req.user);
    res.json(ApiResponse.ok(`Rate change ${data.requestNumber} rejected`, data));
  }),
};
