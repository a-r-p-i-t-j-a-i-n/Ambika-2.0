// Item History Master — pure, read-only model.
//
// Builds a "receipt ledger" (one row per received GRN line) out of the EXISTING
// records, worked out in the browser:
//   • GRNs          GET /procurement/grns            (completed receipts only)
//   • Incoming QC   GET /procurement/incoming-qc     (completed QC → accepted / rejected qty)
//   • Vendors       GET /vendors                     (city / contact / phone)
// Nothing here writes anything. Value = accepted qty × the GRN line's rate (PO / PI rate).

export const DAY = 864e5;

// GRN statuses that mean "goods physically received" (drafts / cancelled are not receipts).
export const RECEIVED_GRN_STATUSES = ['RECEIVED', 'PARTIAL_RECEIVED', 'FULLY_RECEIVED'];
// Incoming QC statuses that carry a final accepted / rejected split.
export const DONE_QC_STATUSES = ['PASSED', 'FAILED', 'PARTIAL'];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// "RAW_MATERIAL" → "Raw material"
export const categoryLabel = (itemType) => {
  const t = String(itemType || '').trim();
  if (!t) return 'Other';
  const s = t.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// One "item" = one SKU in one unit. The same SKU bought in BOX and in PCS has
// rates that cannot be compared (₹250 / BOX vs ₹9 / PCS), so they are kept apart.
export const itemKeyOf = (line) => {
  const code = String(line?.skuCode || '').trim().toUpperCase();
  const unit = String(line?.unit || '').trim().toUpperCase();
  const base = code || `name:${String(line?.itemName || '').trim().toLowerCase()}`;
  return unit ? `${base}|${unit}` : base;
};
export const vendorKeyOf = (vendorId, vendorName) => (
  vendorId ? String(vendorId) : `name:${String(vendorName || '').trim().toLowerCase()}`
);

// ── Periods (every view is scoped to one) ──────────────────────────────────
export const periodsFor = (now = new Date()) => {
  const today = startOfDay(now);
  const y = today.getFullYear();
  const fyStartYear = today.getMonth() >= 3 ? y : y - 1; // Indian FY: 1 Apr
  return {
    ytd: { label: `Year to date (${y})`, from: new Date(y, 0, 1) },
    fy:  { label: `Financial year ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`, from: new Date(fyStartYear, 3, 1) },
    d90: { label: 'Last 90 days', from: new Date(today.getTime() - 90 * DAY) },
    d30: { label: 'Last 30 days', from: new Date(today.getTime() - 30 * DAY) },
    all: { label: 'All time', from: null },
  };
};
export const PERIOD_KEYS = ['ytd', 'fy', 'd90', 'd30', 'all'];

// ── Build the receipt ledger ───────────────────────────────────────────────
// QC lines are matched to GRN lines by grnItemId; legacy QC lines without one
// fall back to the same GRN + SKU code.
const qcIndex = (qcs = []) => {
  const byLine = new Map();
  const add = (key, it, qc) => {
    const cur = byLine.get(key) || { accepted: 0, rejected: 0, rework: 0, remark: '', qcNumber: '', qcDate: null };
    cur.accepted += num(it.acceptedQty);
    cur.rejected += num(it.rejectedQty);
    cur.rework += num(it.reworkQty);
    if (!cur.remark) cur.remark = it.qcRemarks || it.defectType || '';
    if (!cur.qcNumber) cur.qcNumber = qc.qcNumber || '';
    if (!cur.qcDate && qc.qcDate) cur.qcDate = new Date(qc.qcDate);
    byLine.set(key, cur);
  };
  qcs.forEach((qc) => {
    if (!DONE_QC_STATUSES.includes(qc?.qcStatus) || !qc.grnId) return;
    (qc.items || []).forEach((it) => {
      if (it.grnItemId) add(`${qc.grnId}|${it.grnItemId}`, it, qc);
      else if (it.skuCode) add(`${qc.grnId}|code:${String(it.skuCode).toUpperCase()}`, it, qc);
    });
  });
  return byLine;
};

const legacyQc = (grnQcStatus) => {
  if (grnQcStatus === 'PASSED') return 'PASSED';
  if (grnQcStatus === 'FAILED' || grnQcStatus === 'PARTIAL') return 'REJECTED';
  return 'PENDING';
};

export function buildItemHistory({ grns = [], qcs = [], vendors = [] } = {}) {
  const qcByLine = qcIndex(qcs);
  const receipts = [];
  const items = new Map();
  const vend = new Map();

  vendors.forEach((v) => {
    if (!v?._id) return;
    vend.set(String(v._id), {
      id: String(v._id),
      name: v.name || '—',
      city: v.location || v.state || '',
      contact: v.contactPerson || '',
      phone: v.phone || '',
      supplies: new Set(),
      catCount: new Map(),
    });
  });

  grns.forEach((g) => {
    if (!g || g.isDeleted || !RECEIVED_GRN_STATUSES.includes(g.grnStatus)) return;
    const date = new Date(g.grnDate || g.receivedAt || g.completedAt || g.createdAt);
    if (Number.isNaN(date.getTime())) return;
    const vKey = vendorKeyOf(g.vendorId, g.vendorName);
    if (!vend.has(vKey)) {
      vend.set(vKey, { id: vKey, name: g.vendorName || '—', city: '', contact: '', phone: g.vendorPhone || '', supplies: new Set(), catCount: new Map() });
    }
    const v = vend.get(vKey);
    if (v.name === '—' && g.vendorName) v.name = g.vendorName;

    (g.items || []).forEach((ln, idx) => {
      const received = num(ln.receivedQty);
      if (received <= 0) return;
      const key = itemKeyOf(ln);
      const cat = categoryLabel(ln.itemTypeAtReceipt);
      if (!items.has(key)) {
        items.set(key, { key, code: String(ln.skuCode || '').toUpperCase(), name: ln.itemName || ln.skuCode || '—', uom: ln.unit || '', cat });
      } else if (items.get(key).cat === 'Other' && cat !== 'Other') {
        items.get(key).cat = cat;
      }
      v.supplies.add(key);
      v.catCount.set(cat, (v.catCount.get(cat) || 0) + 1);

      const qc = (ln._id && qcByLine.get(`${g._id}|${ln._id}`))
        || (ln.skuCode && qcByLine.get(`${g._id}|code:${String(ln.skuCode).toUpperCase()}`))
        || null;
      let qcStatus; let rejected = 0; let accepted = received;
      if (qc) {
        rejected = qc.rejected;
        accepted = Math.max(0, qc.accepted);
        qcStatus = rejected > 0 ? 'REJECTED' : 'PASSED';
      } else {
        qcStatus = legacyQc(g.qcStatus);
      }
      const rate = num(ln.rate);
      const type = ln.howItemReceived || g.howItemReceived;
      const partial = type === 'PARTIAL_RECEIVED' || num(ln.pendingQty) > 0;
      receipts.push({
        id: `${g._id}|${ln._id || idx}`,
        grnId: String(g._id),
        no: g.grnNumber || '—',
        date,
        poNo: ln.poNumber || g.poNumber || (g.isWithoutPo ? 'Without PO' : '—'),
        vendor: vKey,
        item: key,
        uom: ln.unit || '',
        poQty: num(ln.orderedQty),
        received,
        rejected,
        accepted,
        rework: qc ? qc.rework : 0,
        rate,
        value: round2(accepted * rate),
        qc: qcStatus,
        receipt: partial ? 'PARTIAL' : 'COMPLETE',
        receivedBy: g.receivedBy || g.preparedBy || '',
        invoice: g.invoiceNumber || g.challanNumber || '—',
        qcNumber: qc?.qcNumber || '',
        remark: ln.remarks || qc?.remark || '',
      });
    });
  });

  receipts.sort((a, b) => a.date - b.date || a.no.localeCompare(b.no));
  const vendorList = [...vend.values()].map((v) => {
    const top = [...v.catCount.entries()].sort((a, b) => b[1] - a[1])[0];
    return { id: v.id, name: v.name, city: v.city, contact: v.contact, phone: v.phone, cat: top ? top[0] : '—', supplies: [...v.supplies] };
  }).sort((a, b) => a.name.localeCompare(b.name));
  // A SKU received in more than one unit shows its unit in the name, e.g. "Gloves (PCS)".
  const unitsPerBase = new Map();
  items.forEach((it) => { const b = it.key.split('|')[0]; unitsPerBase.set(b, (unitsPerBase.get(b) || 0) + 1); });
  items.forEach((it) => { if (unitsPerBase.get(it.key.split('|')[0]) > 1 && it.uom) it.name = `${it.name} (${it.uom})`; });
  const itemList = [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { receipts, items: itemList, vendors: vendorList };
}

// ── Aggregation helpers (same rules as the approved layout) ────────────────
export function summarize(list) {
  const s = { count: list.length, recv: 0, rej: 0, acc: 0, value: 0, pending: 0, rejected: 0, first: null, last: null, prev: null, prevChange: 0, minRate: null, maxRate: null, rejPct: 0, change: 0 };
  list.forEach((g) => {
    s.recv += g.received; s.rej += g.rejected; s.acc += g.accepted; s.value += g.value;
    if (g.qc === 'PENDING') s.pending += 1;
    if (g.qc === 'REJECTED') s.rejected += 1;
  });
  if (list.length) {
    const sorted = list.slice().sort((a, b) => a.date - b.date);
    s.first = sorted[0]; s.last = sorted[sorted.length - 1];
    const rates = list.map((g) => g.rate).filter((r) => r > 0);
    s.minRate = rates.length ? Math.min(...rates) : null;
    s.maxRate = rates.length ? Math.max(...rates) : null;
    s.rejPct = s.rejected / list.length;
    s.change = list.length > 1 && s.first.rate > 0 ? (s.last.rate - s.first.rate) / s.first.rate : 0;
    // Previous purchase = the receipt just before the latest one.
    s.prev = sorted.length > 1 ? sorted[sorted.length - 2] : null;
    s.prevChange = s.prev && s.prev.rate > 0 ? (s.last.rate - s.prev.rate) / s.prev.rate : 0;
  }
  return s;
}

// Current vs previous purchase price → 'up' | 'down' | 'flat' | 'none'.
export const priceTrend = (s) => (!s.count ? 'none' : !s.prev ? 'flat' : s.prevChange > 0.0001 ? 'up' : s.prevChange < -0.0001 ? 'down' : 'flat');

export const trendOf = (s) => (!s.count ? 'none' : s.count < 2 ? 'flat' : s.change > 0.0001 ? 'up' : s.change < -0.0001 ? 'down' : 'flat');
export const rejectBand = (s) => (!s.count ? 'none' : s.rejPct >= 0.08 ? 'high' : s.rejPct >= 0.04 ? 'mid' : 'low');

// Last 12 calendar months ending with the month of `now` → [{ key, label }]
export const monthBuckets = (now = new Date()) => {
  const out = [];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: `${MON[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` });
  }
  return out;
};
export const monthly = (list, field, buckets) => {
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  const v = new Array(buckets.length).fill(0);
  list.forEach((g) => {
    const i = idx.get(`${g.date.getFullYear()}-${g.date.getMonth()}`);
    if (i != null) v[i] += g[field];
  });
  return v;
};

export const inPeriod = (receipts, from) => (from ? receipts.filter((g) => g.date >= from) : receipts);
