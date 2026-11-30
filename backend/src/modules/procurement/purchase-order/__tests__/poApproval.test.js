import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  poMakerIds, canApprovePos, poApprovalBlock, makerCheckApplies, PO_APPROVE_FORBIDDEN, PO_MAKER_CHECKER_MESSAGE,
  NEW_VENDOR_APPROVE_FORBIDDEN,
} from '../poApproval.js';

const BUYER = { _id: 'b1', name: 'Buyer', role: 'EA', roles: ['PLANNER'] };
const EDITOR = { _id: 'e1', name: 'Editor', roles: ['PLANNER'] };
const APPROVER = { _id: 'a1', name: 'Approver', roles: ['PLANNER'] };
const MD = { _id: 'm1', name: 'MD', role: 'MD', roles: ['MD'] };
const EX_MD = { _id: 'x1', name: 'Ex MD', role: 'MD', roles: ['PLANNER'] }; // MD role removed, legacy field left behind
const PERM = new Set(['procurement.approve']);
const ROOT = new Set(['*']);
const NONE = new Set(['procurement.createPo']);

const po = {
  createdBy: { _id: 'b1', name: 'Buyer' }, // populated on list reads
  submittedById: 's1',
  activityTimeline: [
    { action: 'CREATE', actorId: 'b1' },
    { action: 'UPDATE', actorId: 'e1' },
    { action: 'SUBMIT', actorId: 's1' },
    { action: 'EMAIL_SENT', actorId: 'z1' }, // not preparing the PO
  ],
};

test('makers = creator, submitter and anyone who edited the draft', () => {
  assert.deepEqual([...poMakerIds(po)].sort(), ['b1', 'e1', 's1']);
  assert.deepEqual([...poMakerIds({ activityTimeline: [{ action: 'UPDATE_TERMS', actorId: 't1' }, { action: 'REVISE', actorId: 'r1' }] })].sort(), ['r1', 't1']);
  assert.equal(poMakerIds({}).size, 0); // legacy PO with no creator recorded
});

test('procurement.approve or root is needed to decide a PO', () => {
  assert.equal(canApprovePos(PERM), true);
  assert.equal(canApprovePos(ROOT), true);
  assert.equal(canApprovePos(NONE), false);
  assert.equal(canApprovePos(undefined), false);
  assert.deepEqual(poApprovalBlock(APPROVER, po, NONE), { status: 403, message: PO_APPROVE_FORBIDDEN });
});

test('maker-checker: the creator, an editor or the submitter cannot decide it', () => {
  for (const u of [BUYER, EDITOR, { _id: 's1', roles: ['PLANNER'] }]) {
    assert.deepEqual(poApprovalBlock(u, po, PERM), { status: 403, message: PO_MAKER_CHECKER_MESSAGE }, u._id);
  }
  assert.equal(poApprovalBlock(APPROVER, po, PERM), null);
});

test('the MD may decide a PO they prepared (as with Save PO Directly); a removed MD may not', () => {
  const mdPo = { ...po, createdBy: 'm1', activityTimeline: [{ action: 'CREATE', actorId: 'm1' }] };
  assert.equal(poApprovalBlock(MD, mdPo, ROOT), null);
  const exPo = { createdBy: 'x1', activityTimeline: [] };
  assert.deepEqual(poApprovalBlock(EX_MD, exPo, PERM), { status: 403, message: PO_MAKER_CHECKER_MESSAGE });
});

test('a PO Approval doer (Doer Assignment) may decide a PO without procurement.approve', () => {
  assert.equal(canApprovePos(NONE, { isApprovalDoer: true }), true);
  assert.equal(canApprovePos(undefined, { isApprovalDoer: true }), true);
  assert.equal(canApprovePos(NONE, { isApprovalDoer: false }), false);
  assert.equal(poApprovalBlock(APPROVER, po, NONE, { isApprovalDoer: true }), null);
  // Not a doer and no permission → still refused.
  assert.deepEqual(poApprovalBlock(APPROVER, po, NONE, { isApprovalDoer: false }), { status: 403, message: PO_APPROVE_FORBIDDEN });
});

test('a PO Approval doer may approve even a PO they prepared (Doer Assignment decides)', () => {
  for (const u of [BUYER, EDITOR, { _id: 's1', roles: ['PLANNER'] }]) {
    assert.equal(poApprovalBlock(u, po, NONE, { isApprovalDoer: true }), null, u._id);
    assert.equal(poApprovalBlock(u, po, PERM, { isApprovalDoer: true }), null, u._id); // doer who also holds the permission
    assert.equal(makerCheckApplies(u, { isApprovalDoer: true }), false, u._id);
  }
});

test('maker-checker still applies to someone approving only through procurement.approve', () => {
  for (const u of [BUYER, EDITOR, { _id: 's1', roles: ['PLANNER'] }]) {
    assert.deepEqual(poApprovalBlock(u, po, PERM, { isApprovalDoer: false }), { status: 403, message: PO_MAKER_CHECKER_MESSAGE }, u._id);
    assert.equal(makerCheckApplies(u), true, u._id);
  }
  assert.equal(makerCheckApplies(MD), false);
  assert.equal(makerCheckApplies(null), false);
});

// ── New-vendor POs (approvers/) combined with PO Approval doers ──────────────
test('a new-vendor PO: only a designated approver — a PO Approval doer or a permission holder is not enough', () => {
  assert.deepEqual(poApprovalBlock(APPROVER, po, NONE, { newVendor: true, designated: false, isApprovalDoer: true }),
    { status: 403, message: NEW_VENDOR_APPROVE_FORBIDDEN });
  assert.deepEqual(poApprovalBlock(APPROVER, po, PERM, { newVendor: true, designated: false }),
    { status: 403, message: NEW_VENDOR_APPROVE_FORBIDDEN });
  assert.equal(poApprovalBlock(APPROVER, po, NONE, { newVendor: true, designated: true }), null);
  assert.equal(poApprovalBlock(MD, po, ROOT, { newVendor: true, designated: true }), null);
});

test('a new-vendor PO keeps full maker-checker — even for a designated approver who is also a doer', () => {
  assert.deepEqual(poApprovalBlock(BUYER, po, NONE, { newVendor: true, designated: true, isApprovalDoer: true }),
    { status: 403, message: PO_MAKER_CHECKER_MESSAGE });
  const mdPo = { ...po, createdBy: 'm1', activityTimeline: [{ action: 'CREATE', actorId: 'm1' }] };
  assert.equal(poApprovalBlock(MD, mdPo, ROOT, { newVendor: true, designated: true }), null); // MD exempt
});

test('an ordinary PO ignores the designation: doer or permission decides, as before', () => {
  assert.equal(poApprovalBlock(BUYER, po, NONE, { newVendor: false, designated: false, isApprovalDoer: true }), null);
  assert.deepEqual(poApprovalBlock(APPROVER, po, NONE, { newVendor: false, designated: true, isApprovalDoer: false }),
    { status: 403, message: PO_APPROVE_FORBIDDEN });
});
