/**
 * Item History Master model — plain node:test:
 *   node --test src/features/pricing/itemHistory/__tests__/itemHistoryModel.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildItemHistory, summarize, trendOf, priceTrend, rejectBand, periodsFor, monthBuckets, monthly, inPeriod,
} from '../itemHistoryModel.js';

const grn = (id, date, vendorId, items, extra = {}) => ({
  _id: id, grnNumber: `GRN-${id}`, grnDate: date, grnStatus: 'FULLY_RECEIVED', qcStatus: 'PENDING',
  vendorId, vendorName: `Vendor ${vendorId}`, poNumber: `PO-${id}`, items, ...extra,
});
const line = (id, code, qty, rate, extra = {}) => ({
  _id: id, skuCode: code, itemName: `Item ${code}`, unit: 'kg', orderedQty: qty, receivedQty: qty, rate,
  itemTypeAtReceipt: 'RAW_MATERIAL', ...extra,
});

test('only received GRNs become receipts; drafts / cancelled / zero-qty lines are skipped', () => {
  const m = buildItemHistory({
    grns: [
      grn('g1', '2026-03-01', 'v1', [line('l1', 'A', 10, 100), line('l0', 'B', 0, 5)]),
      grn('g2', '2026-03-02', 'v1', [line('l2', 'A', 10, 100)], { grnStatus: 'DRAFT' }),
      grn('g3', '2026-03-03', 'v1', [line('l3', 'A', 10, 100)], { grnStatus: 'CANCELLED' }),
    ],
  });
  assert.equal(m.receipts.length, 1);
  assert.equal(m.receipts[0].value, 1000);
  assert.equal(m.items.length, 1);
  assert.equal(m.items[0].cat, 'Raw material');
});

test('completed QC sets accepted / rejected and QC status per line (by grnItemId, then SKU code)', () => {
  const m = buildItemHistory({
    grns: [
      grn('g1', '2026-03-01', 'v1', [line('l1', 'A', 10, 100), line('l2', 'B', 20, 5)]),
      grn('g2', '2026-03-05', 'v2', [line('l3', 'A', 8, 110)]),
    ],
    qcs: [
      { grnId: 'g1', qcStatus: 'PARTIAL', qcNumber: 'QC-1', items: [{ grnItemId: 'l1', acceptedQty: 8, rejectedQty: 2 }] },
      { grnId: 'g1', qcStatus: 'PASSED', items: [{ skuCode: 'b', acceptedQty: 20, rejectedQty: 0 }] },
      { grnId: 'g2', qcStatus: 'DRAFT', items: [{ grnItemId: 'l3', acceptedQty: 0, rejectedQty: 8 }] }, // not final → ignored
    ],
  });
  const byLine = Object.fromEntries(m.receipts.map((r) => [r.id, r]));
  assert.deepEqual([byLine['g1|l1'].qc, byLine['g1|l1'].accepted, byLine['g1|l1'].rejected, byLine['g1|l1'].value], ['REJECTED', 8, 2, 800]);
  assert.equal(byLine['g1|l1'].qcNumber, 'QC-1');
  assert.deepEqual([byLine['g1|l2'].qc, byLine['g1|l2'].accepted], ['PASSED', 20]);
  assert.deepEqual([byLine['g2|l3'].qc, byLine['g2|l3'].accepted, byLine['g2|l3'].value], ['PENDING', 8, 880]);
});

test('legacy GRN qcStatus is used when no QC line matches', () => {
  const m = buildItemHistory({ grns: [grn('g1', '2026-03-01', 'v1', [line('l1', 'A', 10, 1)], { qcStatus: 'PASSED' })] });
  assert.equal(m.receipts[0].qc, 'PASSED');
});

test('vendors: master details are used, GRN-only vendors are still listed', () => {
  const m = buildItemHistory({
    grns: [grn('g1', '2026-03-01', 'v1', [line('l1', 'A', 10, 1)]), grn('g2', '2026-03-01', null, [line('l2', 'C', 1, 1)], { vendorName: 'Walk-in' })],
    vendors: [{ _id: 'v1', name: 'Jindal', location: 'Rajkot', contactPerson: 'Mehul', phone: '99' }, { _id: 'v9', name: 'Idle Co' }],
  });
  const v1 = m.vendors.find((v) => v.id === 'v1');
  assert.deepEqual([v1.name, v1.city, v1.contact, v1.cat, v1.supplies], ['Jindal', 'Rajkot', 'Mehul', 'Raw material', ['A|KG']]);
  assert.ok(m.vendors.find((v) => v.name === 'Idle Co'));
  assert.ok(m.vendors.find((v) => v.name === 'Walk-in'));
});

test('partial receipt from line type or pending qty', () => {
  const m = buildItemHistory({
    grns: [grn('g1', '2026-03-01', 'v1', [line('l1', 'A', 10, 1, { pendingQty: 5 }), line('l2', 'B', 10, 1, { howItemReceived: 'PARTIAL_RECEIVED' }), line('l3', 'C', 10, 1)])],
  });
  assert.deepEqual(m.receipts.map((r) => r.receipt), ['PARTIAL', 'PARTIAL', 'COMPLETE']);
});

test('summarize / trend / reject band', () => {
  const rows = [
    { date: new Date('2026-01-01'), rate: 100, received: 10, rejected: 0, accepted: 10, value: 1000, qc: 'PASSED' },
    { date: new Date('2026-02-01'), rate: 110, received: 10, rejected: 1, accepted: 9, value: 990, qc: 'REJECTED' },
  ];
  const s = summarize(rows);
  assert.equal(s.count, 2);
  assert.equal(Math.round(s.change * 1000), 100);
  assert.equal(trendOf(s), 'up');
  assert.equal(rejectBand(s), 'high');
  assert.equal(trendOf(summarize([])), 'none');
});

test('current vs previous purchase price', () => {
  const r = (d, rate) => ({ date: new Date(d), rate, received: 1, rejected: 0, accepted: 1, value: rate, qc: 'PASSED' });
  // Out of order on purpose: previous = the one just before the latest.
  const s = summarize([r('2026-03-01', 120), r('2026-01-01', 100), r('2026-02-01', 130)]);
  assert.equal(s.last.rate, 120);
  assert.equal(s.prev.rate, 130);
  assert.equal(Math.round(s.prevChange * 10000), -769);
  assert.equal(priceTrend(s), 'down');
  assert.equal(trendOf(s), 'up'); // first → last is still up
  const one = summarize([r('2026-01-01', 100)]);
  assert.equal(one.prev, null);
  assert.equal(priceTrend(one), 'flat');
  assert.equal(priceTrend(summarize([])), 'none');
});

test('periods, month buckets and period filter', () => {
  const now = new Date(2026, 11, 4);
  const p = periodsFor(now);
  assert.equal(p.ytd.from.getTime(), new Date(2026, 0, 1).getTime());
  assert.equal(p.fy.from.getTime(), new Date(2026, 3, 1).getTime());
  assert.equal(p.all.from, null);
  const b = monthBuckets(now);
  assert.equal(b.length, 12);
  assert.equal(b[11].label, 'Dec 26');
  const rows = [{ date: new Date(2026, 11, 1), accepted: 5 }, { date: new Date(2025, 0, 1), accepted: 9 }];
  assert.equal(monthly(rows, 'accepted', b)[11], 5);
  assert.equal(inPeriod(rows, p.ytd.from).length, 1);
  assert.equal(inPeriod(rows, null).length, 2);
});

test('the same SKU in two units is two items (rates are not mixed)', () => {
  const m = buildItemHistory({
    grns: [grn('g1', '2026-03-01', 'v1', [line('l1', 'G', 5, 250, { unit: 'BOX' }), line('l2', 'G', 40, 9, { unit: 'PCS' }), line('l3', 'H', 1, 1)])],
  });
  assert.equal(m.items.length, 3);
  assert.deepEqual(m.items.filter((i) => i.code === 'G').map((i) => i.name).sort(), ['Item G (BOX)', 'Item G (PCS)']);
  assert.equal(m.items.find((i) => i.code === 'H').name, 'Item H');
  assert.equal(new Set(m.receipts.map((r) => r.item)).size, 3);
});
