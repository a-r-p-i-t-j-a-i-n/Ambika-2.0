import test from 'node:test';
import assert from 'node:assert/strict';
import { rejectedFor, acceptedEditPatch, lineBalanced, qcTotals, mergeEnteredLines } from '../qcForm.js';

test('Rejected = Received − Accepted', () => {
  assert.equal(rejectedFor(50, 40), 10);
  assert.equal(rejectedFor(50, 50), 0);
  assert.equal(rejectedFor(50, 0), 50);
  assert.equal(rejectedFor('50', '40'), 10);
  assert.equal(rejectedFor(50, 45.5), 4.5);
  assert.equal(rejectedFor(0.3, 0.1), 0.2); // no float drift
});

test('Rejected is never negative or oversized', () => {
  assert.equal(rejectedFor(50, 60), 0);   // accepted above received
  assert.equal(rejectedFor(50, -5), 0);   // negative accepted
  assert.equal(rejectedFor(50, ''), 50);  // cleared field = nothing accepted
});

test('an Accepted edit carries the typed value and the recalculated Rejected', () => {
  const line = { receivedQty: 50, acceptedQty: 50, rejectedQty: 0, reworkQty: 0 };
  assert.deepEqual(acceptedEditPatch(line, '40'), { acceptedQty: '40', rejectedQty: 10 });
});

test('an Accepted edit re-splits a line that carried rework (rework cleared)', () => {
  const line = { receivedQty: 10, acceptedQty: 6, rejectedQty: 2, reworkQty: 2 };
  assert.deepEqual(acceptedEditPatch(line, '6'), { acceptedQty: '6', rejectedQty: 4, reworkQty: 0 });
});

test('lines calculate independently and stay balanced / flagged as before', () => {
  const a = { receivedQty: 50, acceptedQty: 40, rejectedQty: 0, reworkQty: 0 };
  const b = { receivedQty: 30, acceptedQty: 12, rejectedQty: 0, reworkQty: 0 };
  const lines = [a, b].map((l) => ({ ...l, ...acceptedEditPatch(l, l.acceptedQty) }));
  assert.deepEqual(lines.map((l) => l.rejectedQty), [10, 18]);
  assert.ok(lines.every(lineBalanced));
  assert.deepEqual(qcTotals(lines), { received: 80, accepted: 52, rejected: 28, rework: 0 });
  // over-accepted / negative: Rejected 0, line NOT balanced → Save stays refused
  assert.ok(!lineBalanced({ ...a, ...acceptedEditPatch(a, '60') }));
  assert.ok(!lineBalanced({ ...a, ...acceptedEditPatch(a, '-5') }));
});

test('a changed Received drops the typed split (line restarts all-accepted, Rejected 0)', () => {
  const grnLine = { poItemId: 'p1', receivedQty: 48, acceptedQty: 48, rejectedQty: 0, reworkQty: 0 };
  const entered = { p1: { receivedQty: 50, acceptedQty: 40, rejectedQty: 10, reworkQty: 0 } };
  const [merged] = mergeEnteredLines([grnLine], entered);
  assert.equal(merged.acceptedQty, 48);
  assert.equal(merged.rejectedQty, 0);
});
