/**
 * IMS dashboards — tile figures, the page-wide filters, bars and calendars for
 * the stock IMS (Consumables & Packaging · Raw Material · Finished Goods) and
 * Scrap. Plain node:test:
 *
 *   node --test src/features/ims-dashboard/__tests__/imsDashboardModel.test.js
 *
 * The records below are minimal test inputs for the rules (not app data).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  avgYieldOf, categoryOptions, coilOptions, itemTrendBars, dayTotals, EMPTY_SCRAP_FILTER, EMPTY_STOCK_FILTER, filterItems, filterRecords,
  groupOf, monthCuts, monthMoves, scrapBars, scrapInsights, scrapKpis, scrapSplit, skuKeysOf, stockBars, stockBarsEmptyText,
  stockInsights, stockKpis, stockSplit, urgentItems,
} from '../imsDashboardModel.js';

const NOW = new Date('2026-11-20T10:00:00').getTime();
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

const items = [
  { skuId: 'a', skuName: 'Tape', category: 'Packing', status: 'OUT_OF_STOCK', onHand: 0, stockValue: 0, daysCover: 0, suggestedOrderQty: 10, rate: 5 },
  { skuId: 'b', skuName: 'Box', category: 'Packing', status: 'REORDER', onHand: 4, stockValue: 40, daysCover: 2, suggestedOrderQty: 20, rate: 10, inTransit: 6 },
  { skuId: 'c', skuName: 'Oil', category: 'Lubes', status: 'LOW', onHand: 9, stockValue: 90, daysCover: 6, awaitingQc: 2 },
  { skuId: 'd', skuName: 'Glove', category: 'Safety', status: 'OK', onHand: 50, stockValue: 500, daysCover: 40 },
  { skuId: 'e', skuName: 'Rag', status: 'OVERSTOCK', onHand: 900, stockValue: 900, daysCover: 300, kind: 'COIL' },
];
const moves = [
  { skuId: 'd', skuName: 'Glove', movementType: 'OUT', quantity: 5, movementDate: iso(NOW - 2 * 3600000) },
  { skuId: 'd', skuName: 'Glove', movementType: 'IN', quantity: 20, movementDate: iso(NOW - 3 * DAY) },
  { skuId: 'b', skuName: 'Box', movementType: 'OUT', quantity: 7, movementDate: iso(NOW - 3 * DAY) },
  { skuId: 'c', skuName: 'Oil', qtyDelta: -3, quantity: 3, movementDate: iso(NOW - 60 * DAY) },
];

test('stock groups follow the live status', () => {
  assert.deepEqual(items.map(groupOf), ['OUT', 'ACTION', 'ACTION', 'OK', 'OVER']);
  assert.deepEqual(stockSplit(items), { total: 5, out: 1, action: 2, ok: 1, over: 1 });
});

test('stock tiles count items and sum flows', () => {
  const k = stockKpis(items, moves, NOW);
  assert.equal(k.items, 5);
  assert.equal(k.out, 1);
  assert.equal(k.reorder, 1);
  assert.equal(k.low, 1);
  assert.equal(k.needAction, 3);
  assert.equal(k.value, 1530);
  assert.equal(k.inTransitItems, 1);
  assert.equal(k.awaitingQc, 1);
  assert.equal(k.suggestedValue, 10 * 5 + 20 * 10);
  assert.equal(k.outToday, 5);
  assert.equal(k.inToday, 0);
  assert.equal(k.out30, 12); // the 60-day-old issue is outside 30 days
  assert.equal(k.in30, 20);
  assert.equal(k.movesToday, 1);
});

test('filters narrow by group, tile flag, category, item and calendar day', () => {
  const names = (f) => filterItems(items, { ...EMPTY_STOCK_FILTER, ...f }).map((i) => i.skuId);
  assert.deepEqual(names({}), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(names({ group: 'ACTION' }), ['b', 'c']);
  assert.deepEqual(names({ status: 'LOW' }), ['c']);
  assert.deepEqual(names({ kpi: 'inTransit' }), ['b']);
  assert.deepEqual(names({ kpi: 'needAction' }), ['a', 'b', 'c']);
  assert.deepEqual(names({ kpi: 'coil' }), ['e']);
  assert.deepEqual(names({ category: 'Uncategorised' }), ['e']);
  assert.deepEqual(names({ sku: 'd' }), ['d']);
  assert.deepEqual(names({ day: 1, daySkus: ['b', 'd'] }), ['b', 'd']);
});

test('insights speak to what is out, what to buy and what is over', () => {
  const lines = stockInsights(items, stockKpis(items, moves, NOW));
  assert.match(lines[0], /1 item is out of stock/);
  assert.match(lines[1], /2 items need buying \(1 to order now, 1 running low\) — suggested order value ₹250/);
  assert.match(lines[2], /Lowest cover: Box, 2 days/);
  assert.ok(lines.some((l) => /1 item is above the max level/.test(l)));
  assert.ok(lines.some((l) => /1 item has stock on the way \(6 in transit\)/.test(l)));
  assert.match(stockInsights([], stockKpis([], [], NOW))[0], /No items are out of stock/);
});

test('bars: issued / received in the period, on hand and value now', () => {
  const all = { time: 'all', from: '', to: '' };
  assert.deepEqual(stockBars(items, moves, { ...all, mode: 'out' }, NOW).map((b) => [b.key, b.value]), [['b', 7], ['d', 5], ['c', 3]]);
  assert.deepEqual(stockBars(items, moves, { ...all, mode: 'in' }, NOW).map((b) => [b.key, b.value]), [['d', 20]]);
  assert.deepEqual(stockBars(items, moves, { ...all, mode: 'value' }, NOW)[0], { key: 'e', name: 'Rag', value: 900 });
  // only items still in view get a bar
  assert.deepEqual(stockBars(items.filter((i) => i.skuId === 'd'), moves, { ...all, mode: 'out' }, NOW).map((b) => b.key), ['d']);
  assert.match(stockBarsEmptyText({ mode: 'in', time: 'monthly' }, true), /No stock received in this period\. Choose "All time"/);
  assert.equal(stockBarsEmptyText({ mode: 'out', time: 'all' }, false), 'No items in this view.');
});

test('urgent list: out of stock first, then least cover', () => {
  assert.deepEqual(urgentItems(items).map((i) => i.skuId), ['a', 'b', 'c']);
});

test('movement calendar groups by day and totals in / out', () => {
  const d = new Date(NOW);
  const byDay = monthMoves(moves, d.getFullYear(), d.getMonth());
  assert.equal(byDay.size, 2); // today and 3 days ago (the 60-day one is another month)
  const three = [...byDay.values()].find((list) => list.length === 2);
  assert.deepEqual(dayTotals(three), { inQty: 20, outQty: 7, inCount: 1, outCount: 1 });
  assert.deepEqual(skuKeysOf(three).sort(), ['b', 'd']);
  assert.deepEqual(categoryOptions(items).map((o) => o.value), ['Lubes', 'Packing', 'Safety', 'Uncategorised']);
});

// ── Scrap ──
const cuts = [
  { _id: 1, batchNo: 'B1', scrapDate: iso(NOW - DAY), location: 'PLG01', coilSkuCode: 'C8', coilSkuName: 'Cu 0.8', coilWeightKg: 500, circlesWeightKg: 425, scrapKg: 75, yieldRatioPct: 85, disposition: 'PENDING', batchStatus: 'CUT' },
  { _id: 2, batchNo: 'B2', scrapDate: iso(NOW - 40 * DAY), location: 'JW001', coilSkuCode: 'C8', coilSkuName: 'Cu 0.8', coilWeightKg: 1000, circlesWeightKg: 700, scrapKg: 300, yieldRatioPct: 70, disposition: 'JOB_WORK', batchStatus: 'CUT' },
  { _id: 3, batchNo: 'B3', scrapDate: iso(NOW - DAY), location: 'PLG01', coilSkuCode: 'C7', coilSkuName: 'Cu 0.7', coilWeightKg: 200, circlesWeightKg: 190, scrapKg: 10, yieldRatioPct: 95, disposition: 'DONE', batchStatus: 'CUT' },
  { _id: 4, batchNo: 'B4', scrapDate: iso(NOW), location: 'PLG01', coilSkuCode: 'C7', coilWeightKg: 300, disposition: 'PENDING', batchStatus: 'UNCUT' },
];
const scrapMoves = [
  { movementType: 'IN', quantity: 75 }, { movementType: 'IN', quantity: 10 }, { movementType: 'OUT', quantity: 40 },
];

test('scrap tiles: cuts only, yield is the average of each cut (as the Scrap pages)', () => {
  const k = scrapKpis(cuts, { totalKg: 45 }, scrapMoves);
  assert.equal(k.batches, 3);
  assert.equal(k.scrapKg, 385);
  assert.equal(k.avgYield, 83.33);
  assert.equal(k.inHouseKg, 85);
  assert.equal(k.jobWorkKg, 300);
  assert.equal(k.pending, 1); // the uncut batch is not counted as a pending cut
  assert.equal(k.pendingKg, 75);
  assert.equal(k.verified, 1);
  assert.equal(k.uncut, 1);
  assert.equal(k.stockKg, 45);
  assert.equal(k.scrapInKg, 85);
  assert.equal(k.scrapOutKg, 40);
  assert.equal(avgYieldOf([]), null);
});

test('scrap filters, donut split and insights', () => {
  const ids = (f) => filterRecords(cuts, { ...EMPTY_SCRAP_FILTER, ...f }).map((r) => r._id);
  assert.deepEqual(ids({ disposition: 'PENDING' }), [1]); // the uncut batch is not a cut waiting for a check
  assert.deepEqual(ids({ location: 'JW001' }), [2]);
  assert.deepEqual(ids({ kpi: 'lowYield' }), [2]);
  assert.deepEqual(ids({ coil: 'C7' }), [3, 4]);
  const day = new Date(NOW - DAY); day.setHours(0, 0, 0, 0);
  assert.deepEqual(ids({ day: day.getTime() }), [1, 3]);
  assert.deepEqual(scrapSplit(cuts), { total: 3, PENDING: 1, DONE: 1, JOB_WORK: 1, REJECTED: 0 });
  const lines = scrapInsights(cuts, scrapKpis(cuts, { totalKg: 45 }, scrapMoves));
  assert.match(lines[0], /3 coil cuts left 385 kg of scrap — average yield 83\.33%/);
  assert.match(lines[1], /1 batch is not verified yet \(75 kg\)/);
  assert.ok(lines.some((l) => /Lowest yield: batch B2/.test(l)));
});

test('scrap bars by coil, month and yield; calendar of cuts', () => {
  const all = { time: 'all', from: '', to: '' };
  assert.deepEqual(scrapBars(cuts, { ...all, mode: 'coil' }, NOW).map((b) => [b.key, b.value]), [['C8', 375], ['C7', 10]]);
  assert.deepEqual(scrapBars(cuts, { ...all, mode: 'yield' }, NOW).map((b) => [b.key, b.value]), [['C7', 95], ['C8', 77.5]]);
  assert.equal(scrapBars(cuts, { ...all, mode: 'month' }, NOW).length, 2);
  const d = new Date(NOW);
  const byDay = monthCuts(cuts, d.getFullYear(), d.getMonth());
  assert.equal([...byDay.values()].flat().length, 3); // B2 is in October
  assert.deepEqual(coilOptions(cuts).map((o) => o.value), ['C7', 'C8']);
});

test('scrap stock not set up: no stock figure is claimed', () => {
  const k = scrapKpis(cuts, null, []);
  assert.equal(k.stockKnown, false);
  assert.ok(!scrapInsights(cuts, k).some((l) => /Scrap stock on hand/.test(l)));
  assert.ok(scrapInsights(cuts, scrapKpis(cuts, { totalKg: 45 }, [])).some((l) => /Scrap stock on hand: 45 kg/.test(l)));
});

test('one SKU picked: in / out over time, by day / week / month; on hand shows that item', () => {
  const NOW2 = new Date('2026-11-28T10:00:00').getTime();
  const mv = [
    { skuId: 'x', skuName: 'Cone', movementType: 'OUT', quantity: 5, movementDate: '2026-11-03T10:00:00' },
    { skuId: 'x', skuName: 'Cone', movementType: 'OUT', quantity: 7, movementDate: '2026-11-03T15:00:00' },
    { skuId: 'x', skuName: 'Cone', movementType: 'OUT', quantity: 4, movementDate: '2026-11-20T10:00:00' },
    { skuId: 'x', skuName: 'Cone', movementType: 'IN', quantity: 50, movementDate: '2026-11-20T10:00:00' },
    { skuId: 'x', skuName: 'Cone', movementType: 'OUT', quantity: 9, movementDate: '2026-06-10T10:00:00' },
    { skuId: 'y', skuName: 'Bag', movementType: 'OUT', quantity: 99, movementDate: '2026-11-03T10:00:00' },
  ];
  const its = [{ skuId: 'x', skuName: 'Cone', onHand: 30, stockValue: 300 }, { skuId: 'y', skuName: 'Bag', onHand: 10, stockValue: 50 }];
  // this month (Nov) → ~30 days → by week
  const week = itemTrendBars(mv, 'x', { mode: 'out', time: 'monthly' }, NOW2);
  assert.equal(week.size, 'week');
  assert.deepEqual(week.bars.map((b) => [b.name, b.value]), [['Week of 02 Nov', 12], ['Week of 16 Nov', 4]]);
  // this week → by day
  const day = itemTrendBars(mv, 'x', { mode: 'in', time: 'weekly' }, new Date('2026-11-21T10:00:00').getTime());
  assert.equal(day.size, 'day');
  assert.deepEqual(day.bars.map((b) => b.value), [50]);
  // all time (Jun → Nov) → by month
  const month = itemTrendBars(mv, 'x', { mode: 'out', time: 'all' }, NOW2);
  assert.equal(month.size, 'month');
  assert.deepEqual(month.bars.map((b) => b.value), [9, 16]);
  // through stockBars
  assert.deepEqual(stockBars(its, mv, { mode: 'out', time: 'all', sku: 'x' }, NOW2).map((b) => b.value), [9, 16]);
  assert.deepEqual(stockBars(its, mv, { mode: 'onhand', time: 'all', sku: 'x' }, NOW2), [{ key: 'x', name: 'Cone', value: 30 }]);
  assert.match(stockBarsEmptyText({ mode: 'in', time: 'weekly', sku: 'y' }, true), /This item had no stock received/);
});

test('one coil picked: its scrap and yield month by month', () => {
  const recs = [
    { scrapDate: '2026-10-05T06:00:00', coilSkuCode: 'C8', coilSkuName: 'Cu 0.8', scrapKg: 100, yieldRatioPct: 80, batchStatus: 'CUT' },
    { scrapDate: '2026-11-05T06:00:00', coilSkuCode: 'C8', coilSkuName: 'Cu 0.8', scrapKg: 50, yieldRatioPct: 90, batchStatus: 'CUT' },
    { scrapDate: '2026-11-06T06:00:00', coilSkuCode: 'C7', coilSkuName: 'Cu 0.7', scrapKg: 999, yieldRatioPct: 60, batchStatus: 'CUT' },
  ];
  assert.deepEqual(scrapBars(recs, { mode: 'coil', time: 'all', coil: 'C8' }).map((b) => [b.key, b.value]), [['2026-10', 100], ['2026-11', 50]]);
  assert.deepEqual(scrapBars(recs, { mode: 'yield', time: 'all', coil: 'C8' }).map((b) => b.value), [80, 90]);
  assert.deepEqual(scrapBars(recs, { mode: 'coil', time: 'all' }).map((b) => b.key), ['C7', 'C8']);
});
