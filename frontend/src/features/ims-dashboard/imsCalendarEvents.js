/**
 * IMS Calendar (full page, the Purchase Item Delivery Calendar layout) — the
 * events behind it, worked out from the data each IMS dashboard already loads.
 * Pure functions (node:test). The shapes match what the shared Dispatch month
 * grid / PDF expect (features/planning/CalendarGrid, utils/printDispatchCalendar).
 *
 *   Stock IMS: one event per stock movement; a day's card = one kind of
 *              movement (Vendor receipt, Stock out, Coil cut up, Produced …),
 *              its items merged, coloured In (teal) or Out (orange).
 *   Scrap:     one event per coil cut; a day's card = one location (Plant /
 *              Job work), coils merged, the total being the scrap kg.
 */
import dayjs from 'dayjs';
import { avgYieldOf, isCut, isIn, moveDay, moveQty } from './imsDashboardModel.js';

export const IN_COLOR = '#0f7b70';
export const OUT_COLOR = '#c4560d';
export const PLANT_COLOR = '#0f766e';
export const JOBWORK_COLOR = '#7c3aed';
export const LOCATION_LABEL = { PLG01: 'Plant (PLG01)', JW001: 'Job work (JW001)' };

const keyOfItem = (x) => String(x.skuId || x.skuCode || '');

/** Stock movements → calendar events. `labelOf(txnType)` names the card. */
export const movementEvents = (moves, labelOf = (t) => t) => (moves || []).filter((m) => moveDay(m)).map((m) => {
  const inbound = isIn(m);
  const qty = moveQty(m);
  return {
    id: String(m._id || `${m.movementNumber}-${keyOfItem(m)}`),
    dateKey: dayjs(moveDay(m)).format('YYYY-MM-DD'),
    date: moveDay(m),
    partyName: labelOf(m.txnType) || (inbound ? 'Stock in' : 'Stock out'),
    groupKey: `${inbound ? 'in' : 'out'}|${m.txnType || ''}`,
    eventType: inbound ? 'in' : 'out',
    status: 'PLANNED', isDelayed: false, delayDays: 0,
    soNumber: m.movementNumber,
    plannedQty: qty, actualQty: 0, pendingQty: 0,
    skus: [{ skuName: m.skuName || m.skuCode, skuCode: m.skuCode, plannedQty: qty, actualQty: 0, pendingQty: 0 }],
    raw: m,
  };
});

/** Coil cuts → calendar events (cut batches only; the total is scrap kg). */
export const cutEvents = (records) => (records || []).filter((r) => isCut(r) && r.scrapDate).map((r) => {
  const kg = Number(r.scrapKg) || 0;
  return {
    id: String(r._id || r.batchNo),
    dateKey: dayjs(r.scrapDate).format('YYYY-MM-DD'),
    date: r.scrapDate,
    partyName: LOCATION_LABEL[r.location] || r.location || 'Unknown location',
    groupKey: r.location || '—',
    eventType: r.location === 'JW001' ? 'jobwork' : 'plant',
    status: 'PLANNED', isDelayed: false, delayDays: 0,
    soNumber: r.batchNo,
    plannedQty: kg, actualQty: 0, pendingQty: 0,
    skus: [{ skuName: r.coilSkuName || r.coilSkuCode, skuCode: r.coilSkuCode, plannedQty: kg, actualQty: 0, pendingQty: 0 }],
    raw: r,
  };
});

export const EMPTY_CAL_FILTER = { direction: '', kind: '', item: '', search: '' };

/**
 * Stock: direction ('in' | 'out'), kind (a txnType), item (sku key), search.
 * Scrap: direction = location ('plant' | 'jobwork'), kind = disposition, item = coil code.
 */
export const filterCalendarEvents = (events, f, { scrap = false } = {}) => {
  const q = String(f.search || '').trim().toLowerCase();
  return events.filter((e) => {
    const r = e.raw || {};
    if (f.direction && e.eventType !== f.direction) return false;
    if (f.kind && (scrap ? r.disposition : r.txnType) !== f.kind) return false;
    if (f.item && (scrap ? r.coilSkuCode : keyOfItem(r)) !== f.item) return false;
    if (q) {
      const hay = scrap
        ? `${r.batchNo} ${r.coilSkuCode} ${r.coilSkuName} ${r.conversionNumber || ''}`
        : `${r.skuName} ${r.skuCode} ${r.movementNumber} ${r.refNumber || ''} ${r.batchNo || ''} ${r.partyName || ''} ${r.vendorName || ''}`;
      if (!hay.toLowerCase().includes(q)) return false;
    }
    return true;
  });
};

/** The events of one month, oldest first. */
export const monthEvents = (events, year, month) => {
  const start = new Date(year, month, 1).getTime();
  const end = new Date(year, month + 1, 1).getTime();
  return events.filter((e) => { const t = new Date(e.date).getTime(); return t >= start && t < end; })
    .sort((a, b) => new Date(a.date) - new Date(b.date) || String(a.partyName).localeCompare(String(b.partyName)));
};

/** Header figures for a month of stock movements. */
export const stockMonthStats = (events) => {
  const inQty = events.filter((e) => e.eventType === 'in').reduce((a, e) => a + e.plannedQty, 0);
  const outQty = events.filter((e) => e.eventType === 'out').reduce((a, e) => a + e.plannedQty, 0);
  return { movements: events.length, inQty, outQty, net: inQty - outQty, days: new Set(events.map((e) => e.dateKey)).size };
};

/** Header figures for a month of coil cuts. */
export const scrapMonthStats = (events) => {
  const raws = events.map((e) => e.raw);
  return {
    cuts: events.length,
    scrapKg: events.reduce((a, e) => a + e.plannedQty, 0),
    avgYield: avgYieldOf(raws),
    notChecked: raws.filter((r) => r.disposition === 'PENDING').length,
  };
};

/** Dropdown options: what happened (stock) and items, from the events present. */
export const kindOptions = (events, labelOf = (t) => t) => {
  const seen = new Map();
  events.forEach((e) => { const t = e.raw?.txnType; if (t && !seen.has(t)) seen.set(t, labelOf(t)); });
  return [...seen.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
};
export const itemOptions = (events, { scrap = false } = {}) => {
  const seen = new Map();
  events.forEach((e) => {
    const r = e.raw || {};
    const value = scrap ? r.coilSkuCode : keyOfItem(r);
    if (value && !seen.has(value)) seen.set(value, scrap ? (r.coilSkuName || r.coilSkuCode) : (r.skuName || r.skuCode));
  });
  return [...seen.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
};
