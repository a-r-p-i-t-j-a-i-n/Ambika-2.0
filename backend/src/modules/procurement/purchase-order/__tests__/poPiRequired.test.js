import test from 'node:test';
import assert from 'node:assert/strict';
import sift from 'sift';

import {
  FOLLOW_UP_UNBLOCKED, followUpUnblocked, followUpBlockReason, piRequiredChangeBlock, poAdvanceStatusFor,
} from '../poPiRequired.js';

const released = { poNumber: 'AGL/PO-1', poStatus: 'RELEASED_TO_VENDOR', followUpStatus: 'NOT_STARTED', piStatus: 'NOT_RECEIVED' };

test('PI not required (default): the follow-up starts straight after release', () => {
  assert.equal(followUpUnblocked(released), true);
  assert.ok(sift(FOLLOW_UP_UNBLOCKED)(released));
  assert.ok(sift(FOLLOW_UP_UNBLOCKED)({ ...released, piRequired: false }));
  assert.equal(followUpBlockReason(released), '');
});

test('PI required: the follow-up waits for the PI and its advance', () => {
  for (const piStatus of ['NOT_RECEIVED', 'PI_RECEIVED', 'PI_APPROVED', 'READY_FOR_ADVANCE_PAYMENT']) {
    const po = { ...released, piRequired: true, piStatus };
    assert.equal(followUpUnblocked(po), false, piStatus);
    assert.ok(!sift(FOLLOW_UP_UNBLOCKED)(po), piStatus);
    assert.match(followUpBlockReason(po), /needs a PI first/);
  }
  // nothing paid yet → still waits
  const unpaid = { ...released, piRequired: true, piStatus: 'READY_FOR_ADVANCE_PAYMENT', advancePaymentStatus: 'NOT_STARTED' };
  assert.equal(followUpUnblocked(unpaid), false);
  assert.ok(!sift(FOLLOW_UP_UNBLOCKED)(unpaid));
  // any advance paid (even part), advance settled, or PI dropped after all → follow-up may start
  for (const po of [
    { ...released, piRequired: true, piStatus: 'READY_FOR_ADVANCE_PAYMENT', advancePaymentStatus: 'PART_PAID' },
    { ...released, piRequired: true, piStatus: 'PAYMENT_COMPLETED' },
    { ...released, piRequired: true, piStatus: 'PI_NOT_REQUIRED' },
    { ...released, piRequired: true, piStatus: 'PI_APPROVED', advancePaymentStatus: 'COMPLETED' },
  ]) {
    assert.equal(followUpUnblocked(po), true, po.piStatus);
    assert.ok(sift(FOLLOW_UP_UNBLOCKED)(po), po.piStatus);
  }
});

test('changing PI Required', () => {
  assert.equal(piRequiredChangeBlock({ ...released, poStatus: 'APPROVED' }, true), '');
  assert.equal(piRequiredChangeBlock(released, true), '');
  assert.equal(piRequiredChangeBlock({ ...released, piRequired: true }, false), '');
  // same value — nothing to block
  assert.equal(piRequiredChangeBlock({ ...released, piRequired: true }, true), '');
  // a PI exists → stays Yes
  assert.match(piRequiredChangeBlock({ ...released, piRequired: true, piStatus: 'PI_RECEIVED' }, false), /PI already exists/);
  // follow-up started → cannot become Yes
  assert.match(piRequiredChangeBlock({ ...released, followUpStatus: 'PENDING' }, true), /follow-up has already started/);
  // closed POs never change
  assert.match(piRequiredChangeBlock({ ...released, poStatus: 'CANCELLED' }, true), /cancelled/);
});

test("the PO's advance status follows its PI's advance — any amount paid counts", () => {
  assert.equal(poAdvanceStatusFor({ piStatus: 'READY_FOR_ADVANCE_PAYMENT', paidAmount: 0 }), 'NOT_STARTED');
  assert.equal(poAdvanceStatusFor({ piStatus: 'READY_FOR_ADVANCE_PAYMENT', paidAmount: 1 }), 'PART_PAID');
  assert.equal(poAdvanceStatusFor({ piStatus: 'PAYMENT_COMPLETED', paidAmount: 495.6 }), 'COMPLETED');
  // closed short after a part payment → settled
  assert.equal(poAdvanceStatusFor({ piStatus: 'PAYMENT_COMPLETED', paidAmount: 100 }), 'COMPLETED');
  assert.equal(poAdvanceStatusFor(null), 'NOT_STARTED');
});
