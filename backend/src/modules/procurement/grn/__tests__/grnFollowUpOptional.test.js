/**
 * The material Follow-up (Step 1.05) is OPTIONAL — it must never gate a GRN.
 * Pure / DB-less: the catalog filter is run through sift against POs in each
 * state, and the gate helper used by grn.service.create() is checked directly.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import sift from 'sift';

import { ENTITY_TYPES, getStep } from '../../../fms-doers/fmsCatalog.js';
import { followUpUnblocked } from '../../purchase-order/poPiRequired.js';

// The catalog source only exposes find(); capture the query it would run.
const grnFilter = () => {
  const step = getStep('PURCHASE', 'GRN');
  assert.ok(step, 'GRN catalog step');
  const model = ENTITY_TYPES.PO.model;
  const real = model.find;
  let q = null;
  model.find = (query) => { q = query; return { lean: () => [] }; };
  try { step.sources[0].find(); } finally { model.find = real; }
  const { isDeleted, ...filter } = q;
  return filter;
};

const released = {
  poStatus: 'RELEASED_TO_VENDOR', piRequired: false, piStatus: 'NOT_RECEIVED',
  advancePaymentStatus: 'NOT_STARTED', followUpStatus: 'PENDING', finalMaterialDate: null,
};

test('a released PO with NO follow-up and no Final Material Date is offered for GRN', () => {
  assert.ok(sift(grnFilter())(released));
  assert.ok(sift(grnFilter())({ ...released, followUpStatus: 'NOT_STARTED' }));
  assert.ok(sift(grnFilter())({ ...released, followUpStatus: 'IN_PROGRESS' }));
});

test('a follow-up that WAS done still works (READY_FOR_GRN is not required but not harmful)', () => {
  assert.ok(sift(grnFilter())({ ...released, followUpStatus: 'READY_FOR_GRN', finalMaterialDate: new Date() }));
});

test('PI Required = Yes keeps its order — no PI/advance yet, no GRN; any advance opens it', () => {
  const needsPi = { ...released, piRequired: true };
  assert.equal(followUpUnblocked(needsPi), false);
  assert.ok(!sift(grnFilter())(needsPi));
  assert.ok(sift(grnFilter())({ ...needsPi, piStatus: 'READY_FOR_ADVANCE_PAYMENT', advancePaymentStatus: 'PART_PAID' }));
  assert.ok(sift(grnFilter())({ ...needsPi, piStatus: 'PI_NOT_REQUIRED' }));
});

test('a PI still awaiting approval, or a PO not released / already fully received, is not offered', () => {
  assert.ok(!sift(grnFilter())({ ...released, piStatus: 'PI_RECEIVED' }));
  assert.ok(!sift(grnFilter())({ ...released, poStatus: 'APPROVED' }));
  assert.ok(!sift(grnFilter())({ ...released, poStatus: 'FULLY_RECEIVED' }));
  assert.ok(sift(grnFilter())({ ...released, poStatus: 'PARTIAL_RECEIVED' }));
});
