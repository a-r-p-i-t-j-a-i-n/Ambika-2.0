/**
 * The four IMS dashboards (O2D / Purchase Dashboard layout) — the numbers behind
 * every panel, worked out in the browser from one load so a tile, a donut slice,
 * a bar or a calendar day narrows every panel the same way. Pure functions, no
 * React (node:test).
 *
 *   Stock IMS (Consumables & Packaging · Raw Material · Finished Goods)
 *     items     — GET /<ims>/overview: one row per item with its live stock
 *                 status, on hand, in transit, cover, reorder point, value…
 *     movements — GET /<ims>/movements: every stock movement (IN / OUT).
 *   Scrap IMS
 *     records   — GET /scrap-ims/overview: one row per coil cut (batch).
 *     movements — GET /scrap-ims/movements: Scrap In / Scrap Out.
 *
 * Every figure is a count or a sum of those records — nothing is invented.
 */
import { stagePeriod, startOfDay } from '../o2d-dashboard/dashboardModel.js';

const ms = (d) => (d ? new Date(d).getTime() : null);
const num = (v) => Number(v) || 0;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fmtIn = (n) => Math.round(n).toLocaleString('en-IN');
export const pctOf = (n, d) => (d ? Math.round((n / d) * 100) : 0);

// ══ Stock IMS ═════════════════════════════════════════════════════════════

/** Live stock status (server) → the dashboard's four groups. */
export const STOCK_GROUP_OF = { OUT_OF_STOCK: 'OUT', REORDER: 'ACTION', LOW: 'ACTION', OK: 'OK', OVERSTOCK: 'OVER' };
export const groupOf = (item) => STOCK_GROUP_OF[item?.status] || 'OK';
const NEEDS_ACTION = ['OUT_OF_STOCK', 'REORDER', 'LOW'];

/** Movement direction: the ledger's movementType, else the sign of the change. */
export const isIn = (m) => (m.movementType ? m.movementType === 'IN' : num(m.qtyDelta) >= 0);
export const moveQty = (m) => Math.abs(num(m.quantity) || num(m.qtyDelta));
export const moveDay = (m) => m.movementDate || m.createdAt;
const itemKey = (x) => String(x.skuId || x.skuCode || '');

/** Tile figures (items from the overview, flows from the movements). */
export const stockKpis = (items, movements, now = Date.now()) => {
  const n = (pred) => items.filter(pred).length;
  const today = startOfDay(now);
  const since30 = today - 29 * 86400000;
  const flow = (pred) => movements.filter(pred).reduce((a, m) => a + moveQty(m), 0);
  const isToday = (m) => { const t = ms(moveDay(m)); return t != null && startOfDay(t) === today; };
  const in30 = (m) => { const t = ms(moveDay(m)); return t != null && t >= since30; };
  return {
    items: items.length,
    out: n((i) => i.status === 'OUT_OF_STOCK'),
    reorder: n((i) => i.status === 'REORDER'),
    low: n((i) => i.status === 'LOW'),
    ok: n((i) => i.status === 'OK'),
    over: n((i) => i.status === 'OVERSTOCK'),
    needAction: n((i) => NEEDS_ACTION.includes(i.status)),
    value: items.reduce((a, i) => a + num(i.stockValue), 0),
    onHand: items.reduce((a, i) => a + num(i.onHand), 0),
    inTransitItems: n((i) => num(i.inTransit) > 0),
    inTransitQty: items.reduce((a, i) => a + num(i.inTransit), 0),
    awaitingQc: n((i) => num(i.awaitingQc) > 0),
    booked: items.reduce((a, i) => a + num(i.booked), 0),
    inProduction: items.reduce((a, i) => a + num(i.inProduction), 0),
    suggestedValue: items.filter((i) => NEEDS_ACTION.includes(i.status))
      .reduce((a, i) => a + num(i.suggestedOrderQty ?? i.suggestedProduceQty) * num(i.rate || i.avgCost), 0),
    inToday: flow((m) => isIn(m) && isToday(m)),
    outToday: flow((m) => !isIn(m) && isToday(m)),
    in30: flow((m) => isIn(m) && in30(m)),
    out30: flow((m) => !isIn(m) && in30(m)),
    movesToday: movements.filter(isToday).length,
  };
};

export const EMPTY_STOCK_FILTER = { group: '', status: '', kpi: '', category: '', sku: '', day: null, daySkus: null };

/** Item flags behind the tiles that are not a stock status. */
export const STOCK_FLAGS = {
  inTransit: (i) => num(i.inTransit) > 0,
  awaitingQc: (i) => num(i.awaitingQc) > 0,
  needAction: (i) => NEEDS_ACTION.includes(i.status),
  booked: (i) => num(i.booked) > 0,
  inProduction: (i) => num(i.inProduction) > 0,
  valued: (i) => num(i.stockValue) > 0,
  coil: (i) => String(i.kind || i.itemType).toUpperCase() === 'COIL',
  circle: (i) => String(i.kind || i.itemType).toUpperCase() === 'CIRCLE',
  moved: () => true,
};

/**
 * Items in the current view.
 *   group  — OUT | ACTION | OK | OVER · status — one stock status
 *   kpi    — a tile flag (STOCK_FLAGS) · category · sku — that item
 *   day    — a calendar day: the items that moved that day (daySkus)
 */
export const filterItems = (items, f) => items.filter((i) =>
  (!f.group || groupOf(i) === f.group)
  && (!f.status || i.status === f.status)
  && (!f.kpi || (STOCK_FLAGS[f.kpi] ? STOCK_FLAGS[f.kpi](i) : true))
  && (!f.category || (i.category || 'Uncategorised') === f.category)
  && (!f.sku || itemKey(i) === f.sku)
  && (f.day == null || !Array.isArray(f.daySkus) || f.daySkus.includes(itemKey(i))));

export const stockSplit = (items) => {
  const n = (g) => items.filter((i) => groupOf(i) === g).length;
  return { total: items.length, out: n('OUT'), action: n('ACTION'), ok: n('OK'), over: n('OVER') };
};

/** "# …" lines under the donut. */
// Finished Goods are produced, not bought: `produce` switches the wording.
export const stockInsights = (items, kpis, { unitWord = 'items', produce = false } = {}) => {
  const lines = [];
  lines.push(kpis.out
    ? `${plural(kpis.out, 'item is', 'items are')} out of stock right now.`
    : `No ${unitWord} are out of stock.`);
  if (kpis.reorder + kpis.low) {
    lines.push(`${plural(kpis.reorder + kpis.low, 'item needs', 'items need')} ${produce ? 'producing' : 'buying'} (${kpis.reorder} ${produce ? 'to produce now' : 'to order now'}, ${kpis.low} running low)${kpis.suggestedValue ? ` — suggested ${produce ? 'production' : 'order'} value ₹${fmtIn(kpis.suggestedValue)}` : ''}.`);
  }
  const thin = items.filter((i) => (i.status === 'REORDER' || i.status === 'LOW') && i.daysCover != null && Number.isFinite(Number(i.daysCover)))
    .sort((a, b) => num(a.daysCover) - num(b.daysCover))[0];
  if (thin) lines.push(`Lowest cover: ${thin.skuName || thin.skuCode}, ${Math.max(0, Math.round(num(thin.daysCover)))} days left.`);
  if (kpis.over) lines.push(`${plural(kpis.over, 'item is', 'items are')} above the max level — hold off ${produce ? 'producing' : 'buying'}.`);
  if (produce && kpis.booked) lines.push(`${fmtIn(kpis.booked)} booked against customer orders; ${fmtIn(kpis.inProduction)} on the line.`);
  if (kpis.inTransitItems) lines.push(`${plural(kpis.inTransitItems, 'item has', 'items have')} stock on the way (${fmtIn(kpis.inTransitQty)} in transit).`);
  return lines;
};

export const STOCK_MEASURES = [
  { value: 'out', label: '1. Stock Out (issued)' },
  { value: 'in', label: '2. Stock In (received)' },
  { value: 'onhand', label: '3. On hand now' },
  { value: 'value', label: '4. Stock value ₹' },
];

/**
 * One item over time: its movements of one direction in the period, grouped by
 * day (period up to 14 days), week (up to ~3 months, Monday first) or month
 * (longer), oldest first, the latest 12 groups. Groups with nothing are left
 * out, and each bar is named by its date, so nothing reads as a zero day.
 */
const DAY = 86400000;
const bucketOf = (t, size) => {
  const d = new Date(t);
  if (size === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (size === 'day') return day;
  return day - ((new Date(day).getDay() + 6) % 7) * DAY;
};
const bucketName = (start, size) => {
  const d = new Date(start);
  if (size === 'month') return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  const label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  return size === 'week' ? `Week of ${label}` : label;
};
export const itemTrendBars = (movements, sku, opts, now = Date.now()) => {
  const wantIn = opts.mode === 'in';
  const mine = movements.filter((m) => itemKey(m) === sku && isIn(m) === wantIn && ms(moveDay(m)) != null);
  let [from, to] = stagePeriod(opts, now);
  const times = mine.map((m) => ms(moveDay(m)));
  if (!times.length) return { bars: [], size: 'day' };
  if (!Number.isFinite(from)) from = Math.min(...times);
  if (!Number.isFinite(to)) to = Math.max(...times) + DAY;
  const span = (to - from) / DAY;
  const size = span <= 14 ? 'day' : span <= 92 ? 'week' : 'month';
  const byKey = new Map();
  mine.forEach((m) => {
    const t = ms(moveDay(m));
    if (t < from || t >= to) return;
    const start = bucketOf(t, size);
    const bar = byKey.get(start) || { key: String(start), name: bucketName(start, size), value: 0, start };
    bar.value += moveQty(m);
    byKey.set(start, bar);
  });
  const bars = [...byKey.values()].sort((a, b) => a.start - b.start).slice(-12).map((b) => ({ key: b.key, name: b.name, value: b.value }));
  return { bars, size };
};

/**
 * Quantity (or value) by item, biggest first (top 10):
 *   out / in — movements of that direction dated in the period
 *   onhand / value — today's figure per item (the period does not apply)
 * With `opts.sku`: in / out show that item over time (itemTrendBars); on hand /
 * value are today's figures, so they show that one item.
 */
export const stockBars = (items, movements, opts, now = Date.now()) => {
  if (opts.sku && (opts.mode === 'in' || opts.mode === 'out')) return itemTrendBars(movements, opts.sku, opts, now).bars;
  const allowed = new Set(items.filter((i) => !opts.sku || itemKey(i) === opts.sku).map(itemKey));
  const byKey = new Map();
  const add = (key, name, value) => {
    if (!value || !allowed.has(key)) return;
    const bar = byKey.get(key) || { key, name, value: 0 };
    bar.value += value;
    byKey.set(key, bar);
  };
  if (opts.mode === 'onhand' || opts.mode === 'value') {
    items.forEach((i) => add(itemKey(i), i.skuName || i.skuCode, opts.mode === 'value' ? num(i.stockValue) : num(i.onHand)));
  } else {
    const [from, to] = stagePeriod(opts, now);
    const wantIn = opts.mode === 'in';
    movements.forEach((m) => {
      const t = ms(moveDay(m));
      if (t == null || t < from || t >= to || isIn(m) !== wantIn) return;
      add(itemKey(m), m.skuName || m.skuCode, moveQty(m));
    });
  }
  return [...byKey.values()].sort((a, b) => b.value - a.value).slice(0, 10);
};

export const stockBarsEmptyText = ({ mode, time, sku }, hasItems) => {
  if (!hasItems) return 'No items in this view.';
  if (sku && (mode === 'in' || mode === 'out')) {
    return `This item had no stock ${mode === 'in' ? 'received' : 'issued'} in this period.${time === 'all' ? '' : ' Choose "All time" to look further back.'}`;
  }
  if (mode === 'onhand') return 'Nothing on hand for the items in this view.';
  if (mode === 'value') return 'No stock value for the items in this view.';
  const all = time === 'all';
  return `No stock ${mode === 'in' ? 'received' : 'issued'} in this period.${all ? '' : ' Choose "All time" to look further back.'}`;
};

/** Items that need action first (least cover first), for Quick Overview. */
export const urgentItems = (items, limit = 14) => items
  .filter((i) => NEEDS_ACTION.includes(i.status))
  .sort((a, b) => (STATUS_RANK[a.status] - STATUS_RANK[b.status]) || (num(a.daysCover) - num(b.daysCover)))
  .slice(0, limit);
const STATUS_RANK = { OUT_OF_STOCK: 0, REORDER: 1, LOW: 2, OK: 3, OVERSTOCK: 4 };

/** Movements on each day of a month: day start → movements. */
export const monthMoves = (movements, year, month) => {
  const start = new Date(year, month, 1).getTime();
  const end = new Date(year, month + 1, 1).getTime();
  const byDay = new Map();
  movements.forEach((m) => {
    const t = ms(moveDay(m));
    if (t == null || t < start || t >= end) return;
    const day = startOfDay(t);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(m);
  });
  return byDay;
};

/** Per-day In / Out totals for a calendar cell. */
export const dayTotals = (moves) => moves.reduce((a, m) => {
  if (isIn(m)) { a.inQty += moveQty(m); a.inCount += 1; } else { a.outQty += moveQty(m); a.outCount += 1; }
  return a;
}, { inQty: 0, outQty: 0, inCount: 0, outCount: 0 });

export const categoryOptions = (items) => [...new Set(items.map((i) => i.category || 'Uncategorised'))]
  .sort((a, b) => a.localeCompare(b)).map((c) => ({ value: c, label: c }));

export const skuKeysOf = (moves) => [...new Set(moves.map(itemKey))];

// ══ Scrap IMS ═════════════════════════════════════════════════════════════

const kgOf = (r) => num(r.scrapKg);
const round2 = (n) => Math.round(n * 100) / 100;
export const avgYieldOf = (cuts) => {
  const withYield = cuts.filter((r) => r.yieldRatioPct != null);
  return withYield.length ? round2(withYield.reduce((a, r) => a + num(r.yieldRatioPct), 0) / withYield.length) : null;
};
export const isCut = (r) => (r.batchStatus || 'CUT') === 'CUT';

/** Tile figures for Scrap. */
export const scrapKpis = (records, stock, movements) => {
  const cut = records.filter(isCut);
  const sum = (list, pick) => list.reduce((a, r) => a + num(pick(r)), 0);
  return {
    batches: cut.length,
    scrapKg: sum(cut, kgOf),
    coilKg: sum(cut, (r) => r.coilWeightKg),
    circlesKg: sum(cut, (r) => r.circlesWeightKg),
    // Same figure as the Scrap pages: the plain average of each cut's yield %.
    avgYield: avgYieldOf(cut),
    inHouseKg: sum(cut.filter((r) => r.location === 'PLG01'), kgOf),
    jobWorkKg: sum(cut.filter((r) => r.location === 'JW001'), kgOf),
    pending: cut.filter((r) => r.disposition === 'PENDING').length,
    pendingKg: sum(cut.filter((r) => r.disposition === 'PENDING'), kgOf),
    verified: cut.filter((r) => r.disposition === 'DONE').length,
    rejected: cut.filter((r) => r.disposition === 'REJECTED').length,
    jobWork: cut.filter((r) => r.disposition === 'JOB_WORK').length,
    uncut: records.length - cut.length,
    stockKg: num(stock?.totalKg),
    stockKnown: stock != null,
    scrapOutKg: movements.filter((m) => !isIn(m)).reduce((a, m) => a + moveQty(m), 0),
    scrapInKg: movements.filter(isIn).reduce((a, m) => a + moveQty(m), 0),
  };
};

export const EMPTY_SCRAP_FILTER = { disposition: '', location: '', kpi: '', coil: '', day: null };

export const SCRAP_FLAGS = {
  inHouse: (r) => r.location === 'PLG01',
  jobWork: (r) => r.location === 'JW001',
  pending: (r) => r.disposition === 'PENDING',
  uncut: (r) => !isCut(r),
  lowYield: (r) => r.yieldRatioPct != null && num(r.yieldRatioPct) < 74, // below the sheet's amber line (YIELD_LOW_PCT)
};

export const filterRecords = (records, f) => records.filter((r) =>
  (!f.disposition || (isCut(r) && r.disposition === f.disposition))
  && (!f.location || r.location === f.location)
  && (!f.kpi || (SCRAP_FLAGS[f.kpi] ? SCRAP_FLAGS[f.kpi](r) : true))
  && (!f.coil || (r.coilSkuCode || '') === f.coil)
  && (f.day == null || startOfDay(ms(r.scrapDate)) === f.day));

/** Disposition split of the cuts in view (the Scrap donut). */
export const scrapSplit = (records) => {
  const cut = records.filter(isCut);
  const n = (d) => cut.filter((r) => r.disposition === d).length;
  return { total: cut.length, PENDING: n('PENDING'), DONE: n('DONE'), JOB_WORK: n('JOB_WORK'), REJECTED: n('REJECTED') };
};

export const scrapInsights = (records, kpis) => {
  const lines = [];
  lines.push(`${plural(kpis.batches, 'coil cut', 'coil cuts')} left ${fmtIn(kpis.scrapKg)} kg of scrap — average yield ${kpis.avgYield ?? '—'}%.`);
  if (kpis.pending) lines.push(`${plural(kpis.pending, 'batch is', 'batches are')} not verified yet (${fmtIn(kpis.pendingKg)} kg) — they do not leave coil stock until checked.`);
  lines.push(`In-house ${fmtIn(kpis.inHouseKg)} kg (held as stock) · job work ${fmtIn(kpis.jobWorkKg)} kg (stayed with the job worker).`);
  const worst = records.filter(isCut).filter((r) => r.yieldRatioPct != null).sort((a, b) => num(a.yieldRatioPct) - num(b.yieldRatioPct))[0];
  if (worst) lines.push(`Lowest yield: batch ${worst.batchNo || '—'} (${worst.coilSkuName || worst.coilSkuCode}) at ${worst.yieldRatioPct}%.`);
  if (kpis.stockKnown) lines.push(`Scrap stock on hand: ${fmtIn(kpis.stockKg)} kg.`);
  return lines;
};

export const SCRAP_MEASURES = [
  { value: 'coil', label: '1. Scrap kg by coil' },
  { value: 'month', label: '2. Scrap kg by month' },
  { value: 'yield', label: '3. Avg yield % by coil' },
];

export const scrapBars = (records, opts, now = Date.now()) => {
  const [from, to] = stagePeriod(opts, now);
  const inPeriod = (r) => { const t = ms(r.scrapDate); return t != null && t >= from && t < to; };
  const list = records.filter(isCut).filter(inPeriod).filter((r) => !opts.coil || r.coilSkuCode === opts.coil);
  // One coil picked: its scrap (or yield) month by month instead of one bar.
  const byMonth = opts.mode === 'month' || Boolean(opts.coil);
  const byKey = new Map();
  list.forEach((r) => {
    const key = byMonth ? String(r.scrapDate).slice(0, 7) : (r.coilSkuCode || '—');
    const name = byMonth
      ? new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
      : (r.coilSkuName || r.coilSkuCode || '—');
    const bar = byKey.get(key) || { key, name, value: 0, cuts: [] };
    bar.value += kgOf(r);
    bar.cuts.push(r);
    byKey.set(key, bar);
  });
  let bars = [...byKey.values()];
  if (opts.mode === 'yield') bars = bars.map((b) => ({ ...b, value: avgYieldOf(b.cuts) || 0 }));
  bars = byMonth ? bars.sort((a, b) => a.key.localeCompare(b.key)).slice(-12) : bars.sort((a, b) => b.value - a.value).slice(0, 10);
  return bars.map((b) => ({ key: b.key, name: b.name, value: round2(b.value) }));
};

/** Cuts on each day of a month (by scrap date): day start → records. */
export const monthCuts = (records, year, month) => {
  const start = new Date(year, month, 1).getTime();
  const end = new Date(year, month + 1, 1).getTime();
  const byDay = new Map();
  records.forEach((r) => {
    const t = ms(r.scrapDate);
    if (t == null || t < start || t >= end) return;
    const day = startOfDay(t);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(r);
  });
  return byDay;
};

export const coilOptions = (records) => {
  const seen = new Map();
  records.forEach((r) => { if (r.coilSkuCode && !seen.has(r.coilSkuCode)) seen.set(r.coilSkuCode, r.coilSkuName || r.coilSkuCode); });
  return [...seen.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
};
