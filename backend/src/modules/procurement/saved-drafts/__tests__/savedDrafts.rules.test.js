import test from 'node:test';
import assert from 'node:assert/strict';
import sift from 'sift';

import { DRAFT_FILTERS, DRAFT_TYPE_KEYS, parseDraftTypes, itemsSummary, toDraftRow } from '../savedDrafts.rules.js';

const ID = (n) => `64b0000000000000000dd${String(n).padStart(3, '0')}`;
const USER = { _id: ID(900), name: 'Arpit Jain' };
const T = '2026-12-04T09:00:00.000Z';

test('only real drafts match: a submitted PO awaiting approval is not a draft', () => {
  const po = sift(DRAFT_FILTERS.PO);
  assert.ok(po({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED' }));
  assert.ok(!po({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED' }));
  assert.ok(!po({ approvalStatus: 'DRAFT', poStatus: 'DRAFT' })); // legacy = submitted
  assert.ok(!po({ approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED', isDeleted: true }));
});

test('indent drafts, held quotations, GRN / QC / voucher drafts', () => {
  assert.ok(sift(DRAFT_FILTERS.INDENT)({ approvalStatus: 'DRAFT' }));
  assert.ok(!sift(DRAFT_FILTERS.INDENT)({ approvalStatus: 'PENDING_APPROVAL' }));
  const hold = sift(DRAFT_FILTERS.QUOTE_HOLD);
  assert.ok(hold({ approvalStatus: 'APPROVED', overallStatus: 'QUOTE_RECEIVED', quoteComparativeStep: { hold: true } }));
  assert.ok(!hold({ approvalStatus: 'APPROVED', overallStatus: 'CLOSED', quoteComparativeStep: { hold: true } }));
  assert.ok(!hold({ approvalStatus: 'APPROVED', overallStatus: 'QUOTE_PENDING', quoteComparativeStep: { hold: false } }));
  assert.ok(sift(DRAFT_FILTERS.GRN)({ grnStatus: 'DRAFT' }));
  assert.ok(!sift(DRAFT_FILTERS.GRN)({ grnStatus: 'DRAFT', stockPosted: true }));
  assert.ok(sift(DRAFT_FILTERS.QC)({ qcStatus: 'IN_PROGRESS' }));
  assert.ok(!sift(DRAFT_FILTERS.QC)({ qcStatus: 'COMPLETED' }));
  assert.ok(sift(DRAFT_FILTERS.VOUCHER)({ voucherStatus: 'DRAFT' }));
  assert.ok(!sift(DRAFT_FILTERS.VOUCHER)({ voucherStatus: 'POSTED' }));
});

test('parseDraftTypes: known types only, all by default', () => {
  assert.deepEqual(parseDraftTypes('po, grn,PO'), ['PO', 'GRN']);
  assert.deepEqual(parseDraftTypes('nonsense'), DRAFT_TYPE_KEYS);
  assert.deepEqual(parseDraftTypes(undefined), DRAFT_TYPE_KEYS);
});

test('itemsSummary: first two names, then a count', () => {
  assert.equal(itemsSummary([{ itemName: 'A' }, { itemName: 'B' }, { itemName: 'C' }, { skuCode: 'D-1' }]), 'A, B +2 more');
  assert.equal(itemsSummary([]), '');
});

test('rows: one shape for every type, with the page that opens it', () => {
  const po = toDraftRow('PO', {
    _id: ID(1), draftNumber: 'DRAFT-007/26-27', vendorName: 'Steel Co', grandTotal: 1180, items: [{ itemName: 'Sheet' }],
    indentNumbers: ['Ind-35/26-27'], createdBy: USER, createdAt: T, updatedAt: T,
  });
  assert.equal(po.id, `PO:${ID(1)}`);
  assert.equal(po.number, 'DRAFT-007/26-27');
  assert.equal(po.amount, 1180);
  assert.equal(po.vendor, 'Steel Co');
  assert.equal(po.reference, 'Ind-35/26-27');
  assert.equal(po.createdByName, 'Arpit Jain');
  assert.equal(po.link, `/procurement/purchase-orders/${ID(1)}`);

  const held = toDraftRow('QUOTE_HOLD', {
    _id: ID(2), indentNumber: 'Ind-35/26-27',
    items: [{ _id: ID(11), itemName: 'Box' }, { _id: ID(12), itemName: 'Bearing' }, { _id: ID(13), itemName: 'DD Sheet' }],
    quoteComparativeStep: { hold: true, heldItemIds: [ID(13)], holdAt: T, holdBy: USER },
    createdBy: { _id: ID(901), name: 'Someone' }, updatedAt: T,
  });
  assert.equal(held.title, 'DD Sheet');
  assert.equal(held.itemCount, 1);
  assert.equal(held.createdByName, 'Arpit Jain'); // who put it on hold
  assert.match(held.note, /1 of 3 items/);

  const goodsQc = toDraftRow('QC', { _id: ID(3), qcNumber: 'QC-1', sourceType: 'GRN', grnId: ID(30), qcStatus: 'DRAFT' });
  assert.equal(goodsQc.link, `/procurement/grns/${ID(30)}#qc`);
  const serviceQc = toDraftRow('QC', { _id: ID(4), qcNumber: 'QC-2', sourceType: 'SERVICE', qcStatus: 'IN_PROGRESS' });
  assert.equal(serviceQc.link, `/procurement/incoming-qc/${ID(4)}`);

  const auto = toDraftRow('VOUCHER', {
    _id: ID(5), voucherNumber: 'PV-1', voucherType: 'PURCHASE', vendorName: 'Steel Co', netPayableAmount: 500,
    activityTimeline: [{ description: 'Purchase voucher prepared automatically on approval of invoice INV-1' }],
  });
  assert.equal(auto.note, 'Prepared automatically on invoice approval');
  assert.equal(auto.category, 'Purchase Voucher');
  assert.equal(toDraftRow('UNKNOWN', { _id: ID(6) }), null);
});
