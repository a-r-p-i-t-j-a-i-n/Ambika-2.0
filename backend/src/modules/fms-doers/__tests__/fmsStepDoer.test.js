/**
 * Who counts as a doer of a step (fmsStepDoer.isDoerOf) — pure, no DB.
 *   node --test src/modules/fms-doers/__tests__/fmsStepDoer.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDoerOf } from '../fmsStepDoer.js';

const AARTI = '64b000000000000000000001';
const ARPIT = '64b000000000000000000002';
const OTHER = '64b000000000000000000003';
const oid = (s) => ({ toString: () => s }); // ObjectId-like

test('main doers and buddies on the open task count', () => {
  const task = { assignedDoerIds: [oid(ARPIT), oid(AARTI)], buddyIds: [oid(OTHER)] };
  assert.equal(isDoerOf({ task }, AARTI), true);
  assert.equal(isDoerOf({ task }, OTHER), true); // buddy
  assert.equal(isDoerOf({ task }, '64b000000000000000000009'), false);
});

test('legacy task with only assignedDoerId, and populated users', () => {
  assert.equal(isDoerOf({ task: { assignedDoerId: oid(AARTI) } }, AARTI), true);
  assert.equal(isDoerOf({ task: { assignedDoerIds: [{ _id: oid(AARTI), name: 'Aarti' }] } }, AARTI), true);
});

test('the step setup counts too (a change saved without "update pending items")', () => {
  const plan = { doerUserIds: [oid(ARPIT), oid(AARTI)], backupUserIds: [] };
  const oldTask = { assignedDoerIds: [oid(ARPIT)] };
  assert.equal(isDoerOf({ task: oldTask, plan }, AARTI), true);
  assert.equal(isDoerOf({ plan: { doerUserId: oid(AARTI) } }, AARTI), true); // legacy single doer
  assert.equal(isDoerOf({ plan: { doerUserIds: [], backupUserIds: [oid(OTHER)] } }, OTHER), true); // buddy
});

test('nobody / nothing → not a doer', () => {
  assert.equal(isDoerOf({}, AARTI), false);
  assert.equal(isDoerOf({ task: { assignedDoerIds: [oid(AARTI)] } }, null), false);
  assert.equal(isDoerOf({ task: null, plan: null }, AARTI), false);
});
