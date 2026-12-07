import test from 'node:test';
import assert from 'node:assert/strict';

import {
  goesToAdvance, sendToAdvanceBlock, advanceFields, LEFT_WAITING_FILTER, AUTO_SENDER,
} from '../piAdvanceRule.js';

const doc = { piDocument: { fileUrl: 'https://files/pi.pdf' } };

test('a PI saved with its document goes straight to Advance Payment — no approval', () => {
  assert.equal(goesToAdvance({ ...doc, piStatus: 'RECEIVED', approvalStatus: 'PENDING' }), true);
  assert.equal(goesToAdvance({ ...doc, piStatus: 'DRAFT', approvalStatus: 'PENDING' }), true);
  // an older PI that was rejected under the old approval step can still go on
  assert.equal(goesToAdvance({ ...doc, piStatus: 'RECEIVED', approvalStatus: 'REJECTED' }), true);
});

test('without the document, or once moved on / cancelled, it does not', () => {
  assert.equal(goesToAdvance({ piStatus: 'DRAFT', approvalStatus: 'PENDING' }), false);
  assert.equal(goesToAdvance({ piDocument: { fileUrl: '' }, piStatus: 'DRAFT', approvalStatus: 'PENDING' }), false);
  assert.equal(goesToAdvance({ ...doc, piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvalStatus: 'APPROVED' }), false);
  assert.equal(goesToAdvance({ ...doc, piStatus: 'CANCELLED', approvalStatus: 'PENDING' }), false);
});

test('send-to-advance refusals and the fields it sets', () => {
  assert.equal(sendToAdvanceBlock({ ...doc, piStatus: 'RECEIVED', approvalStatus: 'PENDING' }), '');
  assert.match(sendToAdvanceBlock({ piStatus: 'DRAFT', approvalStatus: 'PENDING' }), /Upload the PI document/);
  assert.match(sendToAdvanceBlock({ ...doc, piStatus: 'CANCELLED' }), /cancelled/);
  assert.match(sendToAdvanceBlock({ ...doc, piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvalStatus: 'APPROVED' }), /already/);
  const at = new Date('2026-12-05T10:00:00Z');
  assert.deepEqual(advanceFields({ _id: 'u1', name: 'Arpit' }, at), {
    approvalStatus: 'APPROVED', piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvedBy: 'Arpit', approvedById: 'u1', approvedAt: at,
  });
});

// A tiny matcher for the operators LEFT_WAITING_FILTER uses ($ne / $in / $nin / equality, dotted paths).
const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
const matches = (o, filter) => Object.entries(filter).every(([path, cond]) => {
  const v = get(o, path);
  if (cond && typeof cond === 'object') {
    if ('$ne' in cond) return v !== cond.$ne;
    if ('$in' in cond) return cond.$in.includes(v);
    if ('$nin' in cond) return !cond.$nin.includes(v ?? null);
  }
  return v === cond;
});

test('startup catch-up picks only PIs left waiting with their document', () => {
  const waiting = { ...doc, piStatus: 'RECEIVED', approvalStatus: 'PENDING' };
  assert.equal(matches(waiting, LEFT_WAITING_FILTER), true);
  assert.equal(matches({ ...waiting, piStatus: 'DRAFT' }, LEFT_WAITING_FILTER), true);
  // left alone: no document, rejected, already moved on, cancelled, deleted
  assert.equal(matches({ piStatus: 'DRAFT', approvalStatus: 'PENDING' }, LEFT_WAITING_FILTER), false);
  assert.equal(matches({ piDocument: { fileUrl: '' }, piStatus: 'DRAFT', approvalStatus: 'PENDING' }, LEFT_WAITING_FILTER), false);
  assert.equal(matches({ ...waiting, approvalStatus: 'REJECTED' }, LEFT_WAITING_FILTER), false);
  assert.equal(matches({ ...doc, piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvalStatus: 'APPROVED' }, LEFT_WAITING_FILTER), false);
  assert.equal(matches({ ...waiting, piStatus: 'CANCELLED' }, LEFT_WAITING_FILTER), false);
  assert.equal(matches({ ...waiting, isDeleted: true }, LEFT_WAITING_FILTER), false);
  // everything it picks is something saving would send on anyway
  assert.equal(goesToAdvance(waiting), true);
  assert.equal(advanceFields(AUTO_SENDER).approvedBy, 'Auto — PI document on file');
});
