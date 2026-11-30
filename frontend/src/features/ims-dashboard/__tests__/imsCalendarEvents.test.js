/**
 * IMS Calendar page — movements / coil cuts as calendar events, filters and the
 * month figures. Plain node:test:
 *
 *   node --test src/features/ims-dashboard/__tests__/imsCalendarEvents.test.js
 *
 * The records are minimal test inputs for the rules (not app data).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_CAL_FILTER, cutEvents, filterCalendarEvents, itemOptions, kindOptions, monthEvents, movementEvents, scrapMonthStats, stockMonthStats,
} from '../imsCalendarEvents.js';

const moves = [
  { _id: 'm1', movementDate: '2026-11-10T10:00:00', skuId: 'a', skuCode: 'A', skuName: 'Tape', txnType: 'GRN_IN', movementType: 'IN', quantity: 50, movementNumber: 'MOV-1' },
  { _id: 'm2', movementDate: '2026-11-10T12:00:00', skuId: 'b', skuCode: 'B', skuName: 'Box', txnType: 'CONSUME_OUT', movementType: 'OUT', quantity: 7, movementNumber: 'MOV-2', refNumber: 'REQ-9' },
  { _id: 'm3', movementDate: '2026-11-21T09:00:00', skuId: 'a', skuCode: 'A', skuName: 'Tape', txnType: 'CONSUME_OUT', movementType: 'OUT', quantity: 3, movementNumber: 'MOV-3' },
  { _id: 'm4', movementDate: '2026-10-30T09:00:00', skuId: 'b', skuCode: 'B', skuName: 'Box', txnType: 'GRN_IN', movementType: 'IN', quantity: 100, movementNumber: 'MOV-4' },
];
const label = (t) => ({ GRN_IN: 'Vendor receipt', CONSUME_OUT: 'Stock out' }[t] || t);

test('movements become in / out events named by what happened', () => {
  const ev = movementEvents(moves, label);
  assert.equal(ev.length, 4);
  assert.deepEqual(ev.map((e) => e.eventType), ['in', 'out', 'out', 'in']);
  assert.equal(ev[0].partyName, 'Vendor receipt');
  assert.equal(ev[0].dateKey, '2026-11-10');
  assert.equal(ev[1].groupKey, 'out|CONSUME_OUT');
  assert.deepEqual(ev[1].skus, [{ skuName: 'Box', skuCode: 'B', plannedQty: 7, actualQty: 0, pendingQty: 0 }]);
});

test('month, filters and header figures', () => {
  const ev = movementEvents(moves, label);
  const nov = monthEvents(ev, 2026, 10);
  assert.deepEqual(nov.map((e) => e.id), ['m1', 'm2', 'm3']);
  assert.deepEqual(stockMonthStats(nov), { movements: 3, inQty: 50, outQty: 10, net: 40, days: 2 });
  const f = (x) => filterCalendarEvents(nov, { ...EMPTY_CAL_FILTER, ...x }).map((e) => e.id);
  assert.deepEqual(f({ direction: 'out' }), ['m2', 'm3']);
  assert.deepEqual(f({ kind: 'GRN_IN' }), ['m1']);
  assert.deepEqual(f({ item: 'a' }), ['m1', 'm3']);
  assert.deepEqual(f({ search: 'req-9' }), ['m2']);
  assert.deepEqual(kindOptions(ev, label).map((o) => o.label), ['Stock out', 'Vendor receipt']);
  assert.deepEqual(itemOptions(ev).map((o) => o.label), ['Box', 'Tape']);
});

test('coil cuts become one event per cut (uncut batches left out), kg = scrap', () => {
  const recs = [
    { _id: 'r1', scrapDate: '2026-11-05T06:00:00', location: 'PLG01', coilSkuCode: 'C7', coilSkuName: 'Cu 0.7', scrapKg: 75, yieldRatioPct: 85, disposition: 'PENDING', batchNo: 'B1' },
    { _id: 'r2', scrapDate: '2026-11-05T08:00:00', location: 'JW001', coilSkuCode: 'C8', coilSkuName: 'Cu 0.8', scrapKg: 300, yieldRatioPct: 70, disposition: 'JOB_WORK', batchNo: 'B2' },
    { _id: 'r3', scrapDate: '2026-11-06T08:00:00', location: 'PLG01', coilSkuCode: 'C7', batchStatus: 'UNCUT', disposition: 'PENDING', batchNo: 'B3' },
  ];
  const ev = cutEvents(recs);
  assert.deepEqual(ev.map((e) => [e.id, e.eventType, e.plannedQty]), [['r1', 'plant', 75], ['r2', 'jobwork', 300]]);
  assert.equal(ev[0].partyName, 'Plant (PLG01)');
  assert.deepEqual(scrapMonthStats(ev), { cuts: 2, scrapKg: 375, avgYield: 77.5, notChecked: 1 });
  const f = (x) => filterCalendarEvents(ev, { ...EMPTY_CAL_FILTER, ...x }, { scrap: true }).map((e) => e.id);
  assert.deepEqual(f({ direction: 'jobwork' }), ['r2']);
  assert.deepEqual(f({ kind: 'PENDING' }), ['r1']);
  assert.deepEqual(f({ item: 'C7' }), ['r1']);
  assert.deepEqual(f({ search: 'b2' }), ['r2']);
  assert.deepEqual(itemOptions(ev, { scrap: true }).map((o) => o.value), ['C7', 'C8']);
});
