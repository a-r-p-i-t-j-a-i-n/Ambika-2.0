// Pricing & Revenue › Item History Master
//
// What was bought, from whom, at what rate, and how it fared at QC — built from
// the EXISTING GRN, Incoming QC and Vendor records (read-only; see
// store/api/itemHistoryApi.js and ./itemHistoryModel.js). Three list views:
//   By item · By vendor · Receipt ledger
// An item or vendor opens as its own full page (?view=item&item=… /
// ?view=vendor&vendor=…), so the browser Back button returns to the list. A
// ledger row opens the receipt panel. Nothing on this page writes anything.
import React, { useMemo, useState, useCallback, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Drawer, Skeleton, Box } from '@mui/material';
import { useSnackbar } from 'notistack';
import { useGetItemHistorySourceQuery } from '../../../store/api/itemHistoryApi';
import {
  buildItemHistory, summarize, priceTrend, rejectBand, periodsFor, PERIOD_KEYS,
  inPeriod, monthBuckets, monthly, DAY,
} from './itemHistoryModel';
import { TrendChart, MonthBars, Donut, Insights } from './ihCharts';
import { IHM_CSS, KPI_TONES, MINI_TONES, TONE_COL, PAL, QC_COL, PANEL_TONES } from './ihStyles';
import SearchSelect from './SearchSelect';

// ── formatting ────────────────────────────────────────────────────────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtN = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const fmtR = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtINR = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
};
const fmtRs = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const fmtD = (d) => (d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pctTxt = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const pctNum = (x) => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
const pctShare = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const rtone = (p) => (p == null ? '' : p >= 0.08 ? 'tone-bad' : p >= 0.04 ? 'tone-warn' : 'tone-ok');
const rateAxis = (v) => `₹${v >= 100 ? Math.round(v).toLocaleString('en-IN') : Number(v).toFixed(1)}`;
const indexAxis = (v) => `${Math.round(v)}`;
const fmtCompact = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e7) return `${(v / 1e7).toFixed(1)}Cr`;
  if (Math.abs(v) >= 1e5) return `${(v / 1e5).toFixed(1)}L`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return fmtN(v);
};

// Charts on the item / vendor history pages: OFF by default, switched on by
// the user. The choice is remembered in this browser only (a viewing
// preference — nothing is saved to the server).
const CHARTS_KEY = 'itemHistoryMaster.detailCharts';
const readChartsPref = () => { try { return localStorage.getItem(CHARTS_KEY) === 'on'; } catch { return false; } };
const saveChartsPref = (v) => { try { localStorage.setItem(CHARTS_KEY, v ? 'on' : 'off'); } catch { /* storage off — still works for this visit */ } };

const QCM = { PASSED: ['QC passed', 'ok'], PENDING: ['QC pending', 'warn'], REJECTED: ['QC rejected', 'bad'] };
const QcPill = ({ q }) => <span className={`pill ${QCM[q][1]}`}>{QCM[q][0]}</span>;
const ReceiptPill = ({ r }) => (r === 'COMPLETE' ? <span className="pill info">Complete</span> : <span className="pill muted">Partial</span>);

const ITEM_TONE = { up: 'row-bad', down: 'row-ok', flat: 'row-info', none: 'row-idle' };
const BAND_TONE = { none: 'row-idle', high: 'row-bad', mid: 'row-warn', low: 'row-ok' };

// Plain names everywhere: "Current purchase price" = the latest purchase,
// "Previous purchase price" = the purchase just before it.
// Column names follow SKU Master (S.No · SKU Item Name · SKU Code · Type · Unit).
// `left` = numeric sort but text cell (vendor / item names next to the count).
const ALL_COLS = [
  { k: 'name', label: 'SKU Item Name' }, { k: 'code', label: 'SKU Code' }, { k: 'cat', label: 'Type' }, { k: 'uom', label: 'Unit' },
  { k: 'vendors', label: 'Vendor Name', num: true, left: true }, { k: 'count', label: 'Purchases', num: true },
  { k: 'acc', label: 'Total Quantity', num: true }, { k: 'value', label: 'Total Price', num: true },
  { k: 'prevRate', label: 'Previous Purchase Price', num: true, w: true }, { k: 'lastRate', label: 'Current Purchase Price', num: true, w: true },
  { k: 'pchg', label: 'Price Change', num: true }, { k: 'lastDate', label: 'Purchased On', num: true },
];
const ITEM_COLS = [
  { k: 'name', label: 'SKU Item Name' }, { k: 'code', label: 'SKU Code' }, { k: 'cat', label: 'Type' }, { k: 'uom', label: 'Unit' },
  { k: 'vendors', label: 'Vendor Name', num: true, left: true }, { k: 'count', label: 'Purchases', num: true },
  { k: 'acc', label: 'Total Quantity', num: true }, { k: 'value', label: 'Total Price', num: true },
  { k: 'prevRate', label: 'Previous Purchase Price', num: true, w: true }, { k: 'lastRate', label: 'Current Purchase Price', num: true, w: true },
  { k: 'lastDate', label: 'Purchased On', num: true },
];
const VENDOR_COLS = [
  { k: 'name', label: 'Vendor Name' }, { k: 'city', label: 'City' }, { k: 'cat', label: 'Type' },
  { k: 'items', label: 'SKU Items', num: true, left: true }, { k: 'count', label: 'Purchases', num: true },
  { k: 'value', label: 'Total Price', num: true }, { k: 'rejPct', label: 'QC Rejected', num: true },
  { k: 'lastDate', label: 'Purchased On', num: true },
];
const LEDGER_COLS = [
  { k: 'no', label: 'GRN No.' }, { k: 'date', label: 'Purchased On', num: true }, { k: 'poNo', label: 'PO No.' }, { k: 'invoice', label: 'Invoice No.' },
  { k: 'vname', label: 'Vendor Name' }, { k: 'iname', label: 'SKU Item Name' }, { k: 'poQty', label: 'PO Qty', num: true }, { k: 'received', label: 'Received Qty', num: true },
  { k: 'rejected', label: 'Rejected Qty', num: true }, { k: 'accepted', label: 'Total Quantity', num: true },
  { k: 'rate', label: 'Purchase Price', num: true }, { k: 'value', label: 'Total Price', num: true },
  { k: 'qc', label: 'QC Status' }, { k: 'receipt', label: 'Receipt' }, { k: 'receivedBy', label: 'Received By' },
];
// "Name" or "Name +2 more" — full list on hover.
const NamesCell = ({ names, noun }) => (names.length
  ? <span title={names.join(', ')}><span className="m">{names[0]}</span>{names.length > 1 && <span className="s more">+{names.length - 1} more {noun}</span>}</span>
  : '—');
const PurchCell = ({ n, last }) => (n ? <><b>{n}</b>{last && <span className="s" title="Latest GRN">{last}</span>}</> : '—');
const chgCell = (has, x) => (has ? <span className={x > 0.0001 ? 'up' : x < -0.0001 ? 'down' : ''}>{x > 0.0001 ? '▲ ' : x < -0.0001 ? '▼ ' : ''}{pctTxt(x)}</span> : '—');
const ACT_OPTS = [{ value: 'recv', label: 'Received in period' }, { value: 'none', label: 'No receipts in period' }];
const TREND_OPTS = [{ value: 'up', label: 'Price went up' }, { value: 'down', label: 'Price went down' }, { value: 'flat', label: 'Same price' }, { value: 'none', label: 'Not purchased' }];
const REJECT_OPTS = [{ value: 'low', label: 'Reject under 4%' }, { value: 'mid', label: 'Reject 4% to 8%' }, { value: 'high', label: 'Reject 8% and above' }, { value: 'none', label: 'Not purchased' }];
const LAST_OPTS = [{ value: 'recent', label: 'In last 30 days' }, { value: 'old', label: 'Older than 30 days' }, { value: 'none', label: 'Never received' }];
const RECEIPT_OPTS = [{ value: 'COMPLETE', label: 'Complete only' }, { value: 'PARTIAL', label: 'Partial only' }];
const QC_OPTS = [{ value: 'PASSED', label: 'QC passed' }, { value: 'PENDING', label: 'QC pending' }, { value: 'REJECTED', label: 'QC rejected' }];
const VIEWS = ['all', 'item', 'vendor', 'ledger'];

function sortRows(rows, sort, cols) {
  const c = cols.find((x) => x.k === sort.k) || cols[0];
  const get = (r) => { const v = r[c.k]; return v instanceof Date ? v.getTime() : v; };
  return rows.slice().sort((a, b) => {
    let x = get(a); let y = get(b);
    if (x == null) x = c.num ? -1e18 : '';
    if (y == null) y = c.num ? -1e18 : '';
    if (typeof x === 'string' || typeof y === 'string') return String(x).localeCompare(String(y)) * sort.d;
    return (x - y) * sort.d;
  });
}

const I_PATHS = {
  box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  truck: 'M3 7h11v9H3zM14 10h4l3 3v3h-7',
  doc: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6',
  wallet: 'M3 7h18v12H3zM3 7l12-4v4M16 13h2',
  clock: 'M12 6v6l4 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  warn: 'M12 3.5 2 20.5h20L12 3.5zM12 10v4.5M12 17.5h.01',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  pie: 'M21 12A9 9 0 1112 3v9zM14 3.3A9 9 0 0120.7 10H14z',
  bars: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  history: 'M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5M12 7v5l3 2',
  search: 'M11 4a7 7 0 110 14 7 7 0 010-14zM21 21l-4.3-4.3',
  dl: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  refresh: 'M21 12a9 9 0 11-2.6-6.4M21 4v5h-5',
  back: 'M15 18l-6-6 6-6',
  info: 'M12 8h.01M11 12h1v5h1M12 3a9 9 0 100 18 9 9 0 000-18z',
  x: 'M6 6l12 12M18 6L6 18',
  users: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8',
  range: 'M7 17l-4-4 4-4M17 7l4 4-4 4M3 13h18',
  cal: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
};
const Icon = ({ name, size = 15 }) => (
  <svg className="ic" viewBox="0 0 24 24" style={{ width: size, height: size }} aria-hidden="true"><path d={I_PATHS[name]} /></svg>
);

function SortHead({ cols, sort, onSort }) {
  return (
    <tr>
      <th className="pl sn-h">S.No</th>
      {cols.map((c) => (
        <th key={c.k} className={`${c.num && !c.left ? 'r' : ''}${c.w ? ' w' : ''}`}>
          <button type="button" className="sb" onClick={() => onSort(c)} aria-label={`Sort by ${c.label}`}>
            {c.label}<span className="ar">{sort.k === c.k ? (sort.d > 0 ? '▲' : '▼') : ''}</span>
          </button>
        </th>
      ))}
    </tr>
  );
}

function Legend({ items, right }) {
  return (
    <div className="legend-row">
      {items.map(([tone, label, n]) => (
        <span key={label}><i className="d" style={{ background: TONE_COL[tone] }} />{label}{n != null && <b> {n}</b>}</span>
      ))}
      <span className="grow">{right}</span>
    </div>
  );
}

// Rows per page: a preset, "All", or any number typed in (1–1000).
const PER_PRESETS = [10, 25, 50, 100];
const ALL_ROWS = 100000;
function RowsPer({ value, onChange, testId }) {
  const [custom, setCustom] = useState(!PER_PRESETS.includes(value) && value !== ALL_ROWS);
  const [txt, setTxt] = useState(String(value));
  return (
    <span className="rpp">
      <label htmlFor={testId}>Rows per page</label>
      <select
        id={testId} data-testid={testId} value={custom ? 'custom' : String(value)}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'custom') { setCustom(true); setTxt(String(value === ALL_ROWS ? 25 : value)); return; }
          setCustom(false); onChange(Number(v));
        }}
      >
        {PER_PRESETS.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={ALL_ROWS}>All</option>
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <input
          type="number" min={1} max={1000} value={txt} data-testid={`${testId}-custom`} aria-label="Custom rows per page"
          onChange={(e) => { setTxt(e.target.value); const n = Math.floor(Number(e.target.value)); if (n >= 1 && n <= 1000) onChange(n); }}
        />
      )}
    </span>
  );
}
const pageOf = (page, total, per) => Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / per)));
function Pager({ total, page, per, onPage, onPer, noun, testId }) {
  const pages = Math.max(1, Math.ceil(total / per));
  const start = (page - 1) * per;
  return (
    <div className="pager" data-testid={testId}>
      <span>{total ? `Showing ${start + 1}–${Math.min(start + per, total)} of ${total} ${noun}` : `0 ${noun}`}</span>
      {onPer && <RowsPer value={per} onChange={onPer} testId={`${testId}-per`} />}
      <span className="pg">
        <button type="button" disabled={page <= 1} onClick={() => onPage(1)} aria-label="First page">«</button>
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">‹ Prev</button>
        <span>Page {page} of {pages}</span>
        <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">Next ›</button>
        <button type="button" disabled={page >= pages} onClick={() => onPage(pages)} aria-label="Last page">»</button>
      </span>
    </div>
  );
}

// One standard card for every chart / table on the detail pages.
function Panel({ icon, tone = 'blue', title, sub, right, children, bodyClass = '', testId, id }) {
  return (
    <section className="panel" data-testid={testId} id={id}>
      <div className="ph">
        <span className="pi" style={{ background: PANEL_TONES[tone] || PANEL_TONES.blue }}><Icon name={icon} size={15} /></span>
        <div><h3>{title}</h3>{sub && <div className="sub">{sub}</div>}</div>
        {right && <div className="r">{right}</div>}
      </div>
      <div className={`pb ${bodyClass}`}>{children}</div>
    </section>
  );
}

// Detail-page stat cards — every one is a button that opens what it counts.
const MiniStats = ({ list }) => (
  <div className="minis" data-testid="ihm-minis">
    {list.map((m, i) => (
      <button
        type="button" key={m.l} className="mini" onClick={m.onClick} title={m.hint} data-testid={`ihm-mini-${i}`}
        style={{ '--mc': MINI_TONES[i % 6][0], '--mb': MINI_TONES[i % 6][1], '--mbd': MINI_TONES[i % 6][2], '--mg': MINI_TONES[i % 6][3], '--mk': MINI_TONES[i % 6][4] }}
      >
        <span className="mh"><span className="mi"><Icon name={m.icon} size={15} /></span><span className="l">{m.l}</span><span className="go" aria-hidden="true">›</span></span>
        <span className={`v ${m.cls || ''}`} title={String(m.v)}>{m.v}</span>
        {m.sub && <span className="sbt" title={m.sub}>{m.sub}</span>}
      </button>
    ))}
  </div>
);

const scrollToId = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.animate?.([{ boxShadow: '0 0 0 3px rgba(37,99,235,.5)' }, { boxShadow: '0 0 0 0 rgba(37,99,235,0)' }], { duration: 1400 });
};

const rowKeys = (fn) => ({
  tabIndex: 0,
  onClick: fn,
  onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } },
});

function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const EMPTY_A = { q: '', cat: '', vendor: '', trend: '', sort: { k: 'lastDate', d: -1 }, page: 1 };
const EMPTY_I = { q: '', cat: '', vendor: '', act: '', trend: '', sort: { k: 'value', d: -1 }, page: 1 };
const EMPTY_V = { q: '', cat: '', city: '', reject: '', last: '', sort: { k: 'value', d: -1 }, page: 1 };
const EMPTY_L = { from: '', to: '', item: '', vendor: '', qc: 'ALL', receipt: '', q: '' };
const on = (v) => (v ? ' on' : '');

export default function ItemHistoryMaster() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { enqueueSnackbar } = useSnackbar();
  const { data, isLoading, isFetching, isError, refetch } = useGetItemHistorySourceQuery();

  // "Today" ticks over without a reload.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const PERIODS = useMemo(() => periodsFor(now), [now]);
  const buckets = useMemo(() => monthBuckets(now), [now]);

  // Charts on/off for the item / vendor history pages.
  const [charts, setCharts] = useState(readChartsPref);
  const toggleCharts = () => {
    const next = !charts;
    setCharts(next);
    saveChartsPref(next);
    if (next) setTimeout(() => scrollToId('ihm-charts'), 80);
  };

  const model = useMemo(() => buildItemHistory(data || {}), [data]);
  const ITEM = useMemo(() => new Map(model.items.map((i) => [i.key, i])), [model]);
  const VEND = useMemo(() => new Map(model.vendors.map((v) => [v.id, v])), [model]);
  const vName = useCallback((id) => VEND.get(id)?.name || '—', [VEND]);
  const iName = useCallback((k) => ITEM.get(k)?.name || k, [ITEM]);

  // ── URL state: which list, and which item / vendor page is open ──────────
  const tab = VIEWS.includes(params.get('view')) ? params.get('view') : 'all';
  const itemSel = tab === 'item' ? params.get('item') : null;
  const vendorSel = tab === 'vendor' ? params.get('vendor') : null;
  const go = (next) => setParams(next, { replace: false });
  const toTop = () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); document.querySelector('main')?.scrollTo?.({ top: 0 }); } catch { /* ignore */ } };

  const [period, setPeriod] = useState('ytd');
  const [kpiActive, setKpiActive] = useState(null);
  const [A, setA] = useState(EMPTY_A);
  const [I, setI] = useState(EMPTY_I);
  const [V, setV] = useState(EMPTY_V);
  const [L, setL] = useState(EMPTY_L);
  const [lSort, setLSort] = useState({ k: 'date', d: -1 });
  const [lPage, setLPage] = useState(1);
  const [openId, setOpenId] = useState(null);
  const [hPage, setHPage] = useState(1);
  const [per, setPerState] = useState({ all: 25, item: 25, vendor: 25, ledger: 25, hist: 25 });
  const setPer = (k, n) => {
    setPerState((s) => ({ ...s, [k]: n }));
    if (k === 'all') setA((s) => ({ ...s, page: 1 }));
    else if (k === 'item') setI((s) => ({ ...s, page: 1 }));
    else if (k === 'vendor') setV((s) => ({ ...s, page: 1 }));
    else if (k === 'ledger') setLPage(1);
    else setHPage(1);
  };

  const from = PERIODS[period].from;
  const src = useMemo(() => inPeriod(model.receipts, from), [model, from]);
  const daysAgo = useCallback((d) => Math.round((now - d) / DAY), [now]);

  // ── By item ─────────────────────────────────────────────────────────────
  const allItemRows = useMemo(() => {
    const byItem = new Map();
    src.forEach((g) => { const a = byItem.get(g.item) || []; a.push(g); byItem.set(g.item, a); });
    return model.items.map((it) => {
      const list = byItem.get(it.key) || [];
      const s = summarize(list);
      const vids = new Set(list.map((g) => g.vendor));
      const vVal = new Map(); list.forEach((g) => vVal.set(g.vendor, (vVal.get(g.vendor) || 0) + g.value));
      const vnames = [...vVal.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => VEND.get(id)?.name || '—');
      return {
        key: it.key, code: it.code || '—', name: it.name, uom: it.uom, cat: it.cat, vids, vendors: vids.size, vnames, lastGrn: s.last ? s.last.no : '',
        count: s.count, acc: s.acc, value: s.value, lastRate: s.last ? s.last.rate : null, lastDate: s.last ? s.last.date : null,
        prevRate: s.prev ? s.prev.rate : null, pchg: s.prev ? s.prevChange : null, trend: priceTrend(s), change: s.change,
      };
    });
  }, [model, src, VEND]);
  const itemRows = useMemo(() => {
    const q = I.q.trim().toLowerCase();
    return allItemRows.filter((r) => (!q || `${r.name} ${r.code} ${r.cat} ${r.vnames.join(' ')}`.toLowerCase().includes(q))
      && (!I.cat || r.cat === I.cat)
      && (!I.vendor || r.vids.has(I.vendor))
      && (!I.act || (I.act === 'recv' ? r.count > 0 : r.count === 0))
      && (!I.trend || r.trend === I.trend));
  }, [allItemRows, I]);
  // "All" list — every item, latest purchase first.
  const allRows = useMemo(() => {
    const q = A.q.trim().toLowerCase();
    return allItemRows.filter((r) => (!q || `${r.name} ${r.code} ${r.cat} ${r.vnames.join(' ')}`.toLowerCase().includes(q))
      && (!A.cat || r.cat === A.cat)
      && (!A.vendor || r.vids.has(A.vendor))
      && (!A.trend || r.trend === A.trend));
  }, [allItemRows, A]);

  // ── By vendor ───────────────────────────────────────────────────────────
  const allVendorRows = useMemo(() => {
    const byV = new Map();
    src.forEach((g) => { const a = byV.get(g.vendor) || []; a.push(g); byV.set(g.vendor, a); });
    return model.vendors.map((v) => {
      const list = byV.get(v.id) || [];
      const s = summarize(list);
      const recent = !s.last ? 'none' : daysAgo(s.last.date) <= 30 ? 'recent' : 'old';
      const iVal = new Map(); list.forEach((g) => iVal.set(g.item, (iVal.get(g.item) || 0) + g.value));
      const inames = [...iVal.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => ITEM.get(k)?.name || k);
      return {
        id: v.id, name: v.name, city: v.city || '—', cat: v.cat, items: iVal.size, inames, lastGrn: s.last ? s.last.no : '',
        count: s.count, value: s.value, rejPct: s.count ? s.rejPct : null, lastDate: s.last ? s.last.date : null,
        band: rejectBand(s), recent,
      };
    });
  }, [model, src, daysAgo, ITEM]);
  const vendorRows = useMemo(() => {
    const q = V.q.trim().toLowerCase();
    return allVendorRows.filter((r) => (!q || `${r.name} ${r.city} ${r.cat}`.toLowerCase().includes(q))
      && (!V.cat || r.cat === V.cat) && (!V.city || r.city === V.city)
      && (!V.reject || r.band === V.reject) && (!V.last || r.recent === V.last));
  }, [allVendorRows, V]);

  // ── Ledger ──────────────────────────────────────────────────────────────
  const ledgerRows = useMemo(() => {
    const f = L.from ? new Date(`${L.from}T00:00:00`) : null;
    const t = L.to ? new Date(`${L.to}T23:59:59`) : null;
    const q = L.q.trim().toLowerCase();
    return src.filter((g) => {
      if (f && g.date < f) return false;
      if (t && g.date > t) return false;
      if (L.item && g.item !== L.item) return false;
      if (L.vendor && g.vendor !== L.vendor) return false;
      if (L.qc !== 'ALL' && g.qc !== L.qc) return false;
      if (L.receipt && g.receipt !== L.receipt) return false;
      if (q && ![g.no, g.poNo, g.invoice, vName(g.vendor), iName(g.item), g.item].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }).map((g) => ({ ...g, vname: vName(g.vendor), iname: iName(g.item) }));
  }, [src, L, vName, iName]);

  // ── Navigation ──────────────────────────────────────────────────────────
  const setTab = (t) => { setKpiActive(null); go({ view: t }); };
  const goItem = (key) => { setKpiActive(null); setOpenId(null); setHPage(1); go({ view: 'item', item: key }); toTop(); };
  const goVendor = (id) => { setKpiActive(null); setOpenId(null); setHPage(1); go({ view: 'vendor', vendor: id }); toTop(); };
  const goLedger = (f) => { setKpiActive(null); setL({ ...EMPTY_L, ...(f || {}) }); setLPage(1); go({ view: 'ledger' }); toTop(); };
  const backToList = (view) => { setKpiActive(null); go({ view }); toTop(); };

  const runKpi = (key) => {
    if (key === 'items') { setI(EMPTY_I); go({ view: 'item' }); }
    else if (key === 'vendors') { setV(EMPTY_V); go({ view: 'vendor' }); }
    else if (key === 'receipts') { setLSort({ k: 'date', d: -1 }); goLedger(); }
    else if (key === 'value') { setLSort({ k: 'value', d: -1 }); goLedger(); }
    else if (key === 'pending') { setLSort({ k: 'date', d: -1 }); goLedger({ qc: 'PENDING' }); }
    else if (key === 'rejected') { setLSort({ k: 'date', d: -1 }); goLedger({ qc: 'REJECTED' }); }
    setKpiActive(key);
  };
  const toggleSort = (cur, c) => (cur.k === c.k ? { k: c.k, d: -cur.d } : { k: c.k, d: c.num ? -1 : 1 });

  // ── KPIs ────────────────────────────────────────────────────────────────
  const kpis = useMemo(() => {
    const total = src.reduce((a, g) => a + g.value, 0);
    const pos = new Set(src.map((g) => g.poNo).filter((p) => p && p !== '—' && p !== 'Without PO')).size;
    return [
      { key: 'items', label: 'Items purchased', val: new Set(src.map((g) => g.item)).size, note: `of ${model.items.length} items`, icon: 'box' },
      { key: 'vendors', label: 'Vendors', val: new Set(src.map((g) => g.vendor)).size, note: `of ${model.vendors.length} vendors`, icon: 'truck' },
      { key: 'receipts', label: 'Purchases', val: src.length, note: `GRN lines · ${pos} POs`, icon: 'doc' },
      { key: 'value', label: 'Total price', val: fmtINR(total), note: 'total quantity × price', icon: 'wallet' },
      { key: 'pending', label: 'QC pending', val: src.filter((g) => g.qc === 'PENDING').length, note: 'waiting for QC', icon: 'clock' },
      { key: 'rejected', label: 'QC rejected', val: src.filter((g) => g.qc === 'REJECTED').length, note: 'some qty rejected', icon: 'warn' },
    ];
  }, [src, model]);

  // ── Export ──────────────────────────────────────────────────────────────
  const exportCurrent = () => {
    const stamp = iso(now);
    if (tab === 'all') {
      const rows = sortRows(allRows, A.sort, ALL_COLS);
      download(`item-history-all-items-${stamp}.csv`, [['S.No', 'SKU Item Name', 'SKU Code', 'Type', 'Unit', 'Vendor Name', 'Purchases', 'Latest GRN No.', 'Total Quantity', 'Total Price (INR)', 'Previous Purchase Price', 'Current Purchase Price', 'Price Change %', 'Purchased On']]
        .concat(rows.map((r, i) => [i + 1, r.name, r.code, r.cat, r.uom, r.vnames.join(', '), r.count, r.lastGrn, r.acc, Math.round(r.value), r.prevRate, r.lastRate, r.pchg == null ? '' : (r.pchg * 100).toFixed(1), r.lastDate ? iso(r.lastDate) : ''])));
      enqueueSnackbar(`Exported ${rows.length} items`, { variant: 'success' });
      return;
    }
    if (tab === 'item') {
      const rows = sortRows(itemRows, I.sort, ITEM_COLS);
      download(`item-history-items-${stamp}.csv`, [['S.No', 'SKU Item Name', 'SKU Code', 'Type', 'Unit', 'Vendor Name', 'Purchases', 'Latest GRN No.', 'Total Quantity', 'Total Price (INR)', 'Previous Purchase Price', 'Current Purchase Price', 'Purchased On', 'Price']]
        .concat(rows.map((r, i) => [i + 1, r.name, r.code, r.cat, r.uom, r.vnames.join(', '), r.count, r.lastGrn, r.acc, Math.round(r.value), r.prevRate, r.lastRate, r.lastDate ? iso(r.lastDate) : '', { up: 'Went up', down: 'Went down', flat: 'Same', none: 'Not purchased' }[r.trend]])));
      enqueueSnackbar(`Exported ${rows.length} items`, { variant: 'success' });
    } else if (tab === 'vendor') {
      const rows = sortRows(vendorRows, V.sort, VENDOR_COLS);
      download(`item-history-vendors-${stamp}.csv`, [['S.No', 'Vendor Name', 'City', 'Type', 'SKU Items', 'Purchases', 'Latest GRN No.', 'Total Price (INR)', 'QC Rejected %', 'Purchased On']]
        .concat(rows.map((r, i) => [i + 1, r.name, r.city, r.cat, r.inames.join(', '), r.count, r.lastGrn, Math.round(r.value), r.rejPct == null ? '' : (r.rejPct * 100).toFixed(1), r.lastDate ? iso(r.lastDate) : ''])));
      enqueueSnackbar(`Exported ${rows.length} vendors`, { variant: 'success' });
    } else {
      const rows = sortRows(ledgerRows, lSort, LEDGER_COLS);
      download(`item-history-receipts-${stamp}.csv`, [['S.No', 'GRN No.', 'Purchased On', 'PO No.', 'Invoice No.', 'Vendor Name', 'SKU Item Name', 'SKU Code', 'Unit', 'PO Qty', 'Received Qty', 'Rejected Qty', 'Total Quantity', 'Purchase Price', 'Total Price (INR)', 'QC Status', 'Receipt', 'Received By']]
        .concat(rows.map((r, i) => [i + 1, r.no, iso(r.date), r.poNo, r.invoice, r.vname, r.iname, ITEM.get(r.item)?.code || '', r.uom, r.poQty, r.received, r.rejected, r.accepted, r.rate, Math.round(r.value), r.qc, r.receipt, r.receivedBy])));
      enqueueSnackbar(`Exported ${rows.length} receipts`, { variant: 'success' });
    }
  };
  const exportReceipts = (list, name) => {
    download(`${name}-${iso(now)}.csv`, [['S.No', 'GRN No.', 'Purchased On', 'PO No.', 'Invoice No.', 'Vendor Name', 'SKU Item Name', 'SKU Code', 'Unit', 'PO Qty', 'Received Qty', 'Rejected Qty', 'Total Quantity', 'Purchase Price', 'Total Price (INR)', 'QC Status', 'Receipt', 'Received By']]
      .concat(list.slice().sort((a, b) => b.date - a.date).map((r, i) => [i + 1, r.no, iso(r.date), r.poNo, r.invoice, vName(r.vendor), iName(r.item), ITEM.get(r.item)?.code || '', r.uom, r.poQty, r.received, r.rejected, r.accepted, r.rate, Math.round(r.value), r.qc, r.receipt, r.receivedBy])));
    enqueueSnackbar(`Exported ${list.length} receipts`, { variant: 'success' });
  };

  // ── Shared bits ─────────────────────────────────────────────────────────
  const rrow = (g) => (
    <button type="button" key={g.id} className="rrow" onClick={() => setOpenId(g.id)}>
      <span className="d"><b>{g.date.getDate()}</b><span>{MON[g.date.getMonth()]}</span></span>
      <span className="t"><b>{g.no} · {vName(g.vendor)}</b><span>{iName(g.item)} · {fmtN(g.accepted)} {g.uom} accepted · {fmtR(g.rate)}</span></span>
      <span><QcPill q={g.qc} /></span>
    </button>
  );
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const itemCats = useMemo(() => uniq(model.items.map((i) => i.cat)), [model]);
  const vendCats = useMemo(() => uniq(model.vendors.map((v) => v.cat).filter((c) => c !== '—')), [model]);
  const vendCities = useMemo(() => uniq(model.vendors.map((v) => v.city)), [model]);
  const itemOpts = useMemo(() => model.items.map((i) => ({ value: i.key, label: i.code ? `${i.name} · ${i.code}` : i.name })), [model]);
  const vendorOpts = useMemo(() => model.vendors.map((v) => ({ value: v.id, label: v.name })), [model]);
  const vendorPickOpts = useMemo(() => model.vendors.map((v) => ({ value: v.id, label: v.city ? `${v.name} · ${v.city}` : v.name })), [model]);
  const itemCatOpts = useMemo(() => itemCats.map((c) => ({ value: c, label: c })), [itemCats]);
  const vendCatOpts = useMemo(() => vendCats.map((c) => ({ value: c, label: c })), [vendCats]);
  const cityOpts = useMemo(() => vendCities.map((c) => ({ value: c, label: c })), [vendCities]);

  const periodSelect = (
    <SearchSelect
      testId="ihm-period" width={250} value={period} label="Filter all views by period" allLabel="Year to date"
      options={PERIOD_KEYS.map((k) => ({ value: k, label: `Period: ${PERIODS[k].label}` }))}
      onChange={(v) => { setPeriod(v || 'ytd'); setLPage(1); setHPage(1); setA((s) => ({ ...s, page: 1 })); setI((s) => ({ ...s, page: 1 })); setV((s) => ({ ...s, page: 1 })); }}
    />
  );
  const refreshBtn = (
    <button type="button" className="btn" onClick={() => refetch()} disabled={isFetching} title="Reload from GRN and QC records">
      <Icon name="refresh" />{isFetching ? 'Refreshing…' : 'Refresh'}
    </button>
  );

  // Detail page header (breadcrumb + title + chips + actions).
  const detailHero = ({ view, icon, title, chips, actions }) => (
    <>
      <div className="ih-head">
        <div style={{ minWidth: 0 }}>
          <div className="crumb">
            <button type="button" onClick={() => backToList(view)}>Item History Master</button><span>›</span>
            <button type="button" onClick={() => backToList(view)}>{view === 'item' ? 'By item' : 'By vendor'}</button><span>›</span>
            <span style={{ color: '#0f1f4d' }}>{title}</span>
          </div>
        </div>
        <div className="hsp">{periodSelect}{refreshBtn}</div>
      </div>
      <div className="dhero" data-testid="ihm-detail-hero">
        <button type="button" className="btn ghost" onClick={() => backToList(view)} data-testid="ihm-detail-back">
          <Icon name="back" />{view === 'item' ? 'All items' : 'All vendors'}
        </button>
        <span className="av"><Icon name={icon} size={22} /></span>
        <div style={{ minWidth: 0 }}>
          <div className="dt">{title}</div>
          <div className="ds">{chips.filter(Boolean).map((c, i) => <span key={c} className={`chip ${i === 0 ? 't' : ''}`}>{c}</span>)}</div>
        </div>
        <div className="hsp">{actions}</div>
      </div>
    </>
  );

  const latestOf = (list) => list.slice().sort((a, b) => b.date - a.date)[0];
  const tableHead = (icon, title, sub) => (
    <div className="th">
      <span style={{ width: 30, height: 30, borderRadius: 9, display: 'grid', placeItems: 'center', color: '#fff', background: PANEL_TONES.blue, flex: 'none' }}><Icon name={icon} /></span>
      <h3>{title}</h3><span className="sub">{sub}</span>
    </div>
  );

  // Full purchase history — EVERY purchase on record (not limited by the
  // period), newest first. Price Change = this purchase vs the previous
  // purchase of the same item (keyFn picks what "same" means).
  const historyOf = (list, keyFn) => {
    const seen = new Map();
    return list.slice().sort((a, b) => a.date - b.date).map((g) => {
      const k = keyFn(g); const p = seen.get(k); seen.set(k, g.rate);
      return { g, chg: p != null && p > 0 ? (g.rate - p) / p : null };
    }).reverse();
  };
  const historyTable = ({ rows, mode, testId }) => {
    const hp = pageOf(hPage, rows.length, per.hist);
    const start = (hp - 1) * per.hist;
    const slice = rows.slice(start, start + per.hist);
    const tot = rows.reduce((a, { g }) => a + g.value, 0);
    return (
      <div className="card tcard" id="ihm-history" data-testid={testId}>
        {tableHead('history', 'Purchase history', `all ${rows.length} ${rows.length === 1 ? 'purchase' : 'purchases'} on record · total ${fmtINR(tot)} · newest first · click a row for its details`)}
        {rows.length ? (
          <div className="tw"><table>
            <thead><tr>
              <th className="pl sn-h">S.No</th><th className="pl">Purchased On</th><th className="pl">GRN No.</th><th className="pl">PO No.</th><th className="pl">Invoice No.</th>
              <th className="pl">{mode === 'item' ? 'Vendor Name' : 'SKU Item Name'}</th>
              <th className="pl r">PO Qty</th><th className="pl r">Received Qty</th><th className="pl r">Rejected Qty</th><th className="pl r" title="Accepted after QC">Total Quantity</th>
              <th className="pl r">Purchase Price</th><th className="pl r">Price Change</th><th className="pl r">Total Price</th>
              <th className="pl">QC Status</th><th className="pl">Receipt</th><th className="pl">Received By</th>
            </tr></thead>
            <tbody>{slice.map(({ g, chg }, n) => (
              <tr key={g.id} className="click" {...rowKeys(() => setOpenId(g.id))}>
                <td className="num sn">{start + n + 1}</td>
                <td>{fmtD(g.date)}</td>
                <td><span className="code">{g.no}</span></td>
                <td><span className="code">{g.poNo}</span></td>
                <td>{g.invoice || '—'}</td>
                <td>{mode === 'item'
                  ? <><span className="m">{vName(g.vendor)}</span><span className="s">{VEND.get(g.vendor)?.city || ''}</span></>
                  : <><span className="m">{iName(g.item)}</span><span className="s code">{ITEM.get(g.item)?.code || ''}</span></>}</td>
                <td className="r num">{g.poQty ? <>{fmtN(g.poQty)}<small>{g.uom}</small></> : '—'}</td>
                <td className="r num">{fmtN(g.received)}<small>{g.uom}</small></td>
                <td className={`r num ${g.rejected ? 'up' : ''}`}>{g.rejected ? <>{fmtN(g.rejected)}<small>{g.uom}</small></> : '—'}</td>
                <td className="r num">{fmtN(g.accepted)}<small>{g.uom}</small></td>
                <td className="r num"><b className="cur">{fmtR(g.rate)}</b></td>
                <td className="r num">{chgCell(chg != null, chg)}</td>
                <td className="r num">{fmtR(g.value)}</td>
                <td><QcPill q={g.qc} /></td>
                <td><ReceiptPill r={g.receipt} /></td>
                <td>{g.receivedBy || '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <div className="ih-empty">No purchases on record.</div>}
        {rows.length > 0 && <Pager testId="ihm-history-pager" total={rows.length} page={hp} per={per.hist} noun="purchases" onPage={setHPage} onPer={(n) => setPer('hist', n)} />}
      </div>
    );
  };
  const noPeriodNote = (
    <div className="note warn" data-testid="ihm-no-period">No purchases in {PERIODS[period].label.toLowerCase()} — the full history is below.</div>
  );

  // ── Charts (switch on / off) — below the purchase history ───────────────
  // Month bar i → ledger date range.
  const monthRange = (i) => {
    const [y, m] = buckets[i].key.split('-').map(Number);
    return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
  };
  const chartsSwitch = (
    <button
      type="button" role="switch" aria-checked={charts} className={`tgl${charts ? ' on' : ''}`} onClick={toggleCharts}
      data-testid="ihm-charts-toggle" title={charts ? 'Hide the charts' : 'Show charts & analysis'}
    >
      <span className="trk" aria-hidden="true" /><Icon name="bars" size={14} />Charts<span className="st">{charts ? 'ON' : 'OFF'}</span>
    </button>
  );
  const chartsSection = (body) => (charts ? (
    <div id="ihm-charts" data-testid="ihm-detail-charts">
      <div className="sec-title">
        Charts &amp; analysis · {PERIODS[period].label}
        <button type="button" className="btn" onClick={toggleCharts} data-testid="ihm-charts-hide">Hide charts</button>
      </div>
      {body || <div className="note warn" data-testid="ihm-charts-empty">No purchases in {PERIODS[period].label.toLowerCase()} to show in charts. Change the period above to see more.</div>}
    </div>
  ) : null);

  const itemCharts = (key, it, list, s) => {
    if (!s.count) return null;
    const vrows = [...new Set(list.map((g) => g.vendor))].map((vid) => {
      const vs = summarize(list.filter((g) => g.vendor === vid));
      return { vid, name: vName(vid), value: vs.value, last: vs.last.rate };
    }).sort((a, b) => b.value - a.value);
    const colorOf = (vid) => PAL[vrows.findIndex((v) => v.vid === vid) % PAL.length];
    const latest = latestOf(list);
    const top = vrows[0];
    const cheap = vrows.slice().sort((a, b) => a.last - b.last)[0];
    const dear = vrows.slice().sort((a, b) => b.last - a.last)[0];
    const insights = [
      { tone: 'info', t: 'Top vendor by total price', v: `${top.name} · ${pctShare(top.value, s.value)} of total`, onClick: () => goVendor(top.vid), hint: `Open ${top.name}` },
      { tone: 'ok', t: 'Lowest current price', v: `${cheap.name} · ${fmtR(cheap.last)} / ${it.uom}`, onClick: () => goVendor(cheap.vid), hint: `Open ${cheap.name}` },
      ...(dear !== cheap ? [{ tone: 'warn', t: 'Highest current price', v: `${dear.name} · ${fmtR(dear.last)} / ${it.uom}`, onClick: () => goVendor(dear.vid), hint: `Open ${dear.name}` }] : []),
      ...(s.count > 1 ? [{ tone: s.change > 0.0001 ? 'bad' : s.change < -0.0001 ? 'ok' : 'info', t: 'Price change in period', v: `${pctTxt(s.change)} · ${fmtR(s.first.rate)} → ${fmtR(s.last.rate)}`, onClick: () => scrollToId('ihm-trend'), hint: 'Show the price trend' }] : []),
      { tone: s.rejPct >= 0.08 ? 'bad' : s.rejPct >= 0.04 ? 'warn' : 'ok', t: 'QC rejected', v: `${pctNum(s.rejPct)} of purchases`, onClick: s.rejected ? () => goLedger({ item: key, qc: 'REJECTED' }) : undefined, hint: 'Open rejected receipts' },
      { tone: 'info', t: 'Average purchase size', v: `${fmtN(s.acc / s.count)} ${it.uom}`, onClick: () => goLedger({ item: key }), hint: 'Open all receipts' },
      ...(s.pending ? [{ tone: 'warn', t: 'Waiting for QC', v: `${s.pending} receipts`, onClick: () => goLedger({ item: key, qc: 'PENDING' }), hint: 'Open receipts waiting for QC' }] : []),
      { tone: 'info', t: 'Last purchased on', v: `${fmtD(s.last.date)} · ${daysAgo(s.last.date)} days ago`, onClick: () => setOpenId(latest.id), hint: 'Open the latest purchase' },
    ];
    return (
      <>
        <div className="dgrid g21">
          <Panel id="ihm-trend" testId="ihm-chart-trend" icon="trend" tone="teal" title="Price trend by vendor" sub={`₹ per ${it.uom || 'unit'} on each purchase · click a vendor under the chart to open it`}>
            <TrendChart yFmt={rateAxis} onSeries={goVendor} series={vrows.map((v) => ({ id: v.vid, name: v.name, color: colorOf(v.vid), pts: list.filter((g) => g.vendor === v.vid).sort((a, b) => a.date - b.date).map((g) => ({ x: g.date, y: g.rate, raw: `${fmtR(g.rate)} / ${it.uom}` })) }))} />
          </Panel>
          <Panel testId="ihm-chart-analysis" icon="bulb" tone="amber" title="Analysis" sub="Click a card to open the detail" bodyClass="scroll">
            <Insights list={insights} />
          </Panel>
        </div>
        <div className="dgrid g11">
          <Panel testId="ihm-chart-month" icon="bars" tone="blue" title="Total quantity by month" sub={`Last 12 months · ${it.uom || 'qty'} · click a month to open its receipts`}>
            <MonthBars gid="ihbar-item" vals={monthly(list, 'accepted', buckets)} labels={buckets.map((b) => b.label)} fmt={(v) => `${fmtN(v)} ${it.uom}`} short={fmtCompact} onBar={(i) => goLedger({ item: key, ...monthRange(i) })} />
          </Panel>
          <Panel testId="ihm-chart-share" icon="pie" tone="violet" title="Total price share by vendor" sub={`${PERIODS[period].label} · click to open a vendor`}>
            <Donut onSlice={goVendor} slices={vrows.map((v) => ({ id: v.vid, label: v.name, value: v.value, color: colorOf(v.vid) }))} fmt={fmtINR} />
          </Panel>
        </div>
      </>
    );
  };

  const vendorCharts = (id, list, s) => {
    if (!s.count) return null;
    const withVal = [...new Set(list.map((g) => g.item))].map((key) => {
      const il = list.filter((g) => g.item === key);
      const is = summarize(il);
      const it = ITEM.get(key) || { name: key, uom: '' };
      return { key, name: it.name, uom: it.uom, count: is.count, value: is.value, first: is.first ? is.first.rate : null, change: is.change, list: il };
    }).filter((r) => r.count).sort((a, b) => b.value - a.value);
    if (!withVal.length) return null;
    const colorOf = (key) => PAL[withVal.findIndex((r) => r.key === key) % PAL.length];
    const latest = latestOf(list);
    const up = withVal.filter((r) => r.change > 0.0001).length;
    const down = withVal.filter((r) => r.change < -0.0001).length;
    const insights = [
      { tone: 'info', t: 'Top item by total price', v: `${withVal[0].name} · ${pctShare(withVal[0].value, s.value)} of total`, onClick: () => goItem(withVal[0].key), hint: `Open ${withVal[0].name}` },
      { tone: up > down ? 'bad' : 'ok', t: 'Price direction', v: `${up} items up · ${down} down · ${withVal.length - up - down} same`, onClick: () => scrollToId('ihm-trend'), hint: 'Show the price index' },
      { tone: s.rejPct >= 0.08 ? 'bad' : s.rejPct >= 0.04 ? 'warn' : 'ok', t: 'QC rejected', v: `${pctNum(s.rejPct)} of purchases`, onClick: s.rejected ? () => goLedger({ vendor: id, qc: 'REJECTED' }) : undefined, hint: 'Open rejected receipts' },
      ...(s.pending ? [{ tone: 'warn', t: 'Waiting for QC', v: `${s.pending} receipts`, onClick: () => goLedger({ vendor: id, qc: 'PENDING' }), hint: 'Open receipts waiting for QC' }] : []),
      { tone: 'info', t: 'Average purchase price', v: fmtINR(s.value / s.count), onClick: () => { setLSort({ k: 'value', d: -1 }); goLedger({ vendor: id }); }, hint: 'Open receipts by price' },
      { tone: 'info', t: 'Last purchased on', v: `${fmtD(s.last.date)} · ${daysAgo(s.last.date)} days ago`, onClick: () => setOpenId(latest.id), hint: 'Open the latest purchase' },
    ];
    return (
      <>
        <div className="dgrid g21">
          <Panel id="ihm-trend" testId="ihm-chart-trend" icon="trend" tone="teal" title="Price index by item" sub="First purchase in the period = 100 · click an item under the chart to open it">
            <TrendChart yFmt={indexAxis} onSeries={goItem} series={withVal.filter((r) => r.first > 0).map((r) => ({ id: r.key, name: r.name, color: colorOf(r.key), pts: r.list.slice().sort((a, b) => a.date - b.date).map((g) => ({ x: g.date, y: (g.rate / r.first) * 100, raw: `${fmtR(g.rate)} / ${r.uom}` })) }))} />
          </Panel>
          <Panel testId="ihm-chart-analysis" icon="bulb" tone="amber" title="Analysis" sub="Click a card to open the detail" bodyClass="scroll">
            <Insights list={insights} />
          </Panel>
        </div>
        <div className="dgrid g11">
          <Panel testId="ihm-chart-month" icon="bars" tone="blue" title="Total price by month" sub="Last 12 months · ₹ · click a month to open its receipts">
            <MonthBars gid="ihbar-vendor" vals={monthly(list, 'value', buckets)} labels={buckets.map((b) => b.label)} fmt={fmtINR} short={fmtCompact} onBar={(i) => goLedger({ vendor: id, ...monthRange(i) })} />
          </Panel>
          <Panel testId="ihm-chart-share" icon="pie" tone="violet" title="Total price share by item" sub={`${PERIODS[period].label} · click to open an item`}>
            <Donut onSlice={goItem} slices={withVal.map((r) => ({ id: r.key, label: r.name, value: r.value, color: colorOf(r.key) }))} fmt={fmtINR} />
          </Panel>
        </div>
      </>
    );
  };

  // ── Item page (full page): numbers, then the whole purchase history ─────
  const renderItemPage = (key) => {
    const it = ITEM.get(key);
    if (!it) return <div className="card"><div className="ih-empty">This item is not in the receipts on record. <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => backToList('item')}>All items</button></div></div>;
    const list = src.filter((g) => g.item === key);
    const everything = model.receipts.filter((g) => g.item === key);
    const s = summarize(list);
    const vids = [...new Set(list.map((g) => g.vendor))];
    const hero = (
      detailHero({
        view: 'item', icon: 'box', title: it.name,
        chips: [it.code, it.cat, it.uom ? `UOM ${it.uom}` : '', PERIODS[period].label],
        actions: (
          <>
            {chartsSwitch}
            <button type="button" className="btn ghost" onClick={() => exportReceipts(everything, `item-${(it.code || 'item').toLowerCase()}-purchase-history`)} disabled={!everything.length}><Icon name="dl" />Export</button>
          </>
        ),
      })
    );
    const history = historyTable({ rows: historyOf(everything, () => key), mode: 'item', testId: 'ihm-item-history' });
    const chartsBlock = chartsSection(charts ? itemCharts(key, it, list, s) : null);
    if (!s.count) return <div data-testid="ihm-item-page">{hero}{noPeriodNote}{history}{chartsBlock}</div>;
    const latest = latestOf(list);
    const vnames = vids.map(vName);
    return (
      <div data-testid="ihm-item-page">
        {hero}
        <MiniStats list={[
          { l: 'Current price', v: fmtRs(s.last.rate), sub: `per ${it.uom || 'unit'} · ${fmtD(s.last.date)}`, icon: 'wallet', onClick: () => setOpenId(latest.id), hint: 'Open the latest purchase' },
          { l: 'Previous price', v: s.prev ? fmtRs(s.prev.rate) : '—', sub: s.prev ? `${pctTxt(s.prevChange)} change` : 'only one purchase', cls: s.prev ? (s.prevChange > 0.0001 ? 'tone-bad' : s.prevChange < -0.0001 ? 'tone-ok' : '') : '', icon: 'range', onClick: () => (s.prev ? setOpenId(s.prev.id) : scrollToId('ihm-history')), hint: s.prev ? 'Open the previous purchase' : 'Show the purchase history' },
          { l: 'Vendors', v: vids.length, sub: vnames.length > 1 ? `${vnames[0]} +${vnames.length - 1} more` : vnames[0], icon: 'users', onClick: () => (vids.length === 1 ? goVendor(vids[0]) : scrollToId('ihm-history')), hint: vids.length === 1 ? `Open ${vnames[0]}` : 'Show the purchase history' },
          { l: 'Purchases', v: s.count, sub: `${fmtN(s.acc)} ${it.uom} total quantity`, icon: 'doc', onClick: () => scrollToId('ihm-history'), hint: 'Show the purchase history' },
          { l: 'Total price', v: fmtINR(s.value), sub: 'total quantity × price', icon: 'wallet', onClick: () => { setLSort({ k: 'value', d: -1 }); goLedger({ item: key }); }, hint: 'Open receipts by price' },
          { l: 'QC rejected', v: s.rejected, sub: `${s.pending} waiting for QC`, cls: s.rejected ? 'tone-bad' : '', icon: 'warn', onClick: () => goLedger({ item: key, qc: 'REJECTED' }), hint: 'Open rejected receipts' },
        ]}
        />
        {history}
        {chartsBlock}
      </div>
    );
  };

  // ── Vendor page (full page): numbers, then the whole purchase history ───
  const renderVendorPage = (id) => {
    const v = VEND.get(id);
    if (!v) return <div className="card"><div className="ih-empty">This vendor is not on record. <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => backToList('vendor')}>All vendors</button></div></div>;
    const list = src.filter((g) => g.vendor === id);
    const everything = model.receipts.filter((g) => g.vendor === id);
    const s = summarize(list);
    const hero = (
      detailHero({
        view: 'vendor', icon: 'truck', title: v.name,
        chips: [v.cat !== '—' ? v.cat : '', v.city, v.contact, v.phone, PERIODS[period].label],
        actions: (
          <>
            {chartsSwitch}
            <button type="button" className="btn ghost" onClick={() => exportReceipts(everything, 'vendor-purchase-history')} disabled={!everything.length}><Icon name="dl" />Export</button>
          </>
        ),
      })
    );
    const history = historyTable({ rows: historyOf(everything, (g) => g.item), mode: 'vendor', testId: 'ihm-vendor-history' });
    const chartsBlock = chartsSection(charts ? vendorCharts(id, list, s) : null);
    if (!s.count) return <div data-testid="ihm-vendor-page">{hero}{noPeriodNote}{history}{chartsBlock}</div>;
    const latest = latestOf(list);
    return (
      <div data-testid="ihm-vendor-page">
        {hero}
        <MiniStats list={[
          { l: 'Items supplied', v: v.supplies.length, sub: `${new Set(list.map((g) => g.item)).size} in this period`, icon: 'box', onClick: () => scrollToId('ihm-history'), hint: 'Show the purchase history' },
          { l: 'Purchases', v: s.count, sub: 'GRN lines', icon: 'doc', onClick: () => scrollToId('ihm-history'), hint: 'Show the purchase history' },
          { l: 'Total price', v: fmtINR(s.value), sub: 'total quantity × price', icon: 'wallet', onClick: () => { setLSort({ k: 'value', d: -1 }); goLedger({ vendor: id }); }, hint: 'Open receipts by price' },
          { l: 'QC rejected', v: pctNum(s.rejPct), sub: `${s.rejected} rejected receipts`, cls: rtone(s.rejPct), icon: 'warn', onClick: () => goLedger({ vendor: id, qc: 'REJECTED' }), hint: 'Open rejected receipts' },
          { l: 'QC pending', v: s.pending, sub: 'waiting for QC', icon: 'clock', onClick: () => goLedger({ vendor: id, qc: 'PENDING' }), hint: 'Open receipts waiting for QC' },
          { l: 'Purchased on', v: fmtD(s.last.date), sub: `latest · ${daysAgo(s.last.date)} days ago`, icon: 'cal', onClick: () => setOpenId(latest.id), hint: 'Open the latest receipt' },
        ]}
        />
        {history}
        {chartsBlock}
      </div>
    );
  };

  // ── "All" — the whole picture for the period (every part is clickable) ──
  const shareSlices = (rows, idKey) => {
    const live = rows.filter((r) => r.count > 0).sort((a, b) => b.value - a.value);
    const top = live.slice(0, 7).map((r, i) => ({ id: r[idKey], label: r.name, value: r.value, color: PAL[i % PAL.length] }));
    const rest = live.slice(7).reduce((a, r) => a + r.value, 0);
    if (rest > 0) top.push({ label: `Others (${live.length - 7})`, value: rest, color: '#94a3b8' });
    return top;
  };
  const renderAllList = () => {
    const sorted = sortRows(allRows, A.sort, ALL_COLS);
    const ap = pageOf(A.page, sorted.length, per.all);
    const start = (ap - 1) * per.all;
    const slice = sorted.slice(start, start + per.all);
    const aDirty = A.q || A.cat || A.vendor || A.trend;
    const ac = count(allRows, (r) => ITEM_TONE[r.trend], ['row-bad', 'row-ok', 'row-info', 'row-idle']);
    return (
      <section className="card" data-testid="ihm-all-list">
        <div className="filters" data-testid="ihm-all-filters">
          <label className={`fld sq${on(A.q)}`} style={{ width: 230 }}><Icon name="search" /><input value={A.q} onChange={(e) => setA((s) => ({ ...s, q: e.target.value, page: 1 }))} placeholder="Search item name or SKU code" aria-label="Search all items" data-testid="ihm-all-search" /></label>
          <SearchSelect testId="ihm-f-acat" width={160} value={A.cat} onChange={(v) => setA((s) => ({ ...s, cat: v, page: 1 }))} allLabel="All types" options={itemCatOpts} />
          <SearchSelect testId="ihm-f-avendor" width={190} value={A.vendor} onChange={(v) => setA((s) => ({ ...s, vendor: v, page: 1 }))} allLabel="All vendors" options={vendorOpts} />
          <SearchSelect testId="ihm-f-atrend" width={170} value={A.trend} onChange={(v) => setA((s) => ({ ...s, trend: v, page: 1 }))} allLabel="Any price change" options={TREND_OPTS} />
          {aDirty && <button type="button" className="clear" onClick={() => setA((s) => ({ ...EMPTY_A, sort: s.sort }))}>Clear</button>}
        </div>
        <Legend items={[['row-bad', 'Price went up', ac['row-bad']], ['row-ok', 'Price went down', ac['row-ok']], ['row-info', 'Same price', ac['row-info']], ['row-idle', 'Not purchased in period', ac['row-idle']]]} right={`Showing ${allRows.length} of ${model.items.length} items · click a row to open`} />
        {allRows.length ? (
          <div className="tw"><table data-testid="ihm-all-table">
            <thead><SortHead cols={ALL_COLS} sort={A.sort} onSort={(c) => setA((s) => ({ ...s, sort: toggleSort(s.sort, c), page: 1 }))} /></thead>
            <tbody>{slice.map((r, n) => (
              <tr key={r.key} className="click" {...rowKeys(() => goItem(r.key))}>
                <td className="num sn">{start + n + 1}</td>
                <td><span className="m">{r.name}</span></td>
                <td><span className="code">{r.code}</span></td>
                <td><span className="cat" style={{ marginTop: 0 }}>{r.cat}</span></td>
                <td><span className="unit">{r.uom || '—'}</span></td>
                <td className="nm"><NamesCell names={r.vnames} noun="vendors" /></td>
                <td className="r num"><PurchCell n={r.count} last={r.lastGrn} /></td>
                <td className="r num">{r.count ? <>{fmtN(r.acc)}<small>{r.uom}</small></> : '—'}</td>
                <td className="r num">{r.count ? fmtINR(r.value) : '—'}</td>
                <td className="r num">{fmtR(r.prevRate)}</td>
                <td className="r num"><b className="cur">{fmtR(r.lastRate)}</b></td>
                <td className="r num">{chgCell(r.pchg != null, r.pchg)}</td>
                <td className="r">{fmtD(r.lastDate)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <div className="ih-empty">{model.items.length ? 'No items match these filters.' : 'No completed GRNs yet.'}</div>}
        {allRows.length > 0 && <Pager testId="ihm-all-pager" total={allRows.length} page={ap} per={per.all} noun="items" onPage={(p) => setA((s) => ({ ...s, page: p }))} onPer={(n) => setPer('all', n)} />}
      </section>
    );
  };
  const renderOverview = () => {
    const list = renderAllList();
    if (!src.length) {
      return <div data-testid="ihm-overview">{list}</div>;
    }
    const s = summarize(src);
    const topItems = allItemRows.filter((r) => r.count).sort((a, b) => b.value - a.value);
    const topVendors = allVendorRows.filter((r) => r.count).sort((a, b) => b.value - a.value);
    const rising = allItemRows.filter((r) => r.pchg != null && r.pchg > 0.0001).sort((a, b) => b.pchg - a.pchg)[0];
    const falling = allItemRows.filter((r) => r.pchg != null && r.pchg < -0.0001).sort((a, b) => a.pchg - b.pchg)[0];
    const worstQc = topVendors.filter((r) => r.rejPct > 0).sort((a, b) => b.rejPct - a.rejPct)[0];
    const latest = latestOf(src);
    const insights = [
      { tone: 'info', t: 'Top vendor by value', v: `${topVendors[0].name} · ${pctShare(topVendors[0].value, s.value)} of value`, onClick: () => goVendor(topVendors[0].id), hint: `Open ${topVendors[0].name}` },
      { tone: 'info', t: 'Top item by value', v: `${topItems[0].name} · ${pctShare(topItems[0].value, s.value)} of value`, onClick: () => goItem(topItems[0].key), hint: `Open ${topItems[0].name}` },
      ...(rising ? [{ tone: 'bad', t: 'Biggest price increase', v: `${rising.name} · ${pctTxt(rising.pchg)} vs previous purchase`, onClick: () => goItem(rising.key), hint: `Open ${rising.name}` }] : []),
      ...(falling ? [{ tone: 'ok', t: 'Biggest price drop', v: `${falling.name} · ${pctTxt(falling.pchg)} vs previous purchase`, onClick: () => goItem(falling.key), hint: `Open ${falling.name}` }] : []),
      { tone: s.rejPct >= 0.08 ? 'bad' : s.rejPct >= 0.04 ? 'warn' : 'ok', t: 'QC rejected', v: `${pctNum(s.rejPct)} of purchases · ${s.rejected} rejected`, onClick: s.rejected ? () => goLedger({ qc: 'REJECTED' }) : undefined, hint: 'Open rejected receipts' },
      ...(worstQc ? [{ tone: 'warn', t: 'Vendor with most QC rejects', v: `${worstQc.name} · ${pctNum(worstQc.rejPct)}`, onClick: () => goVendor(worstQc.id), hint: `Open ${worstQc.name}` }] : []),
      ...(s.pending ? [{ tone: 'warn', t: 'Waiting for QC', v: `${s.pending} receipts`, onClick: () => goLedger({ qc: 'PENDING' }), hint: 'Open receipts waiting for QC' }] : []),
      { tone: 'info', t: 'Last purchased on', v: `${fmtD(s.last.date)} · ${daysAgo(s.last.date)} days ago`, onClick: () => setOpenId(latest.id), hint: 'Open the latest receipt' },
    ];
    const qcSlices = ['PASSED', 'PENDING', 'REJECTED'].map((k) => ({ id: k, label: QCM[k][0], value: src.filter((x) => x.qc === k).length, color: QC_COL[k] })).filter((x) => x.value > 0);
    const recent = src.slice().sort((a, b) => b.date - a.date).slice(0, 8);
    return (
      <div data-testid="ihm-overview">
        {list}
        <Panel icon="list" tone="blue" title="Latest purchases" sub="click one for its details" bodyClass="flush" testId="ihm-all-latest" right={<button type="button" className="btn" onClick={() => goLedger()}>View all {src.length} ›</button>}>
          <div className="rgrid">{recent.map(rrow)}</div>
        </Panel>
        <div className="sec-title">Charts &amp; analysis</div>
        <div className="dgrid g11">
          <Panel icon="bulb" tone="amber" title="Analysis" sub="Click a card to open the detail" bodyClass="scroll">
            <Insights list={insights} />
          </Panel>
          <Panel icon="pie" tone="amber" title="QC status" sub="all purchases · click to open">
            <Donut onSlice={(qc) => goLedger({ qc })} slices={qcSlices} fmt={(n) => `${n} ${n === 1 ? 'receipt' : 'receipts'}`} />
          </Panel>
        </div>
        <div className="dgrid g11">
          <Panel icon="pie" tone="violet" title="Value share by vendor" sub={`${PERIODS[period].label} · click to open a vendor`}>
            <Donut onSlice={goVendor} slices={shareSlices(allVendorRows, 'id')} fmt={fmtINR} />
          </Panel>
          <Panel icon="pie" tone="blue" title="Value share by item" sub={`${PERIODS[period].label} · click to open an item`}>
            <Donut onSlice={goItem} slices={shareSlices(allItemRows, 'key')} fmt={fmtINR} />
          </Panel>
        </div>
      </div>
    );
  };

  // ── Receipt panel ───────────────────────────────────────────────────────
  const renderReceipt = () => {
    const g = model.receipts.find((x) => x.id === openId);
    if (!g) return null;
    const pair = model.receipts.filter((x) => x.vendor === g.vendor && x.item === g.item).sort((a, b) => a.date - b.date);
    const itemAll = model.receipts.filter((x) => x.item === g.item);
    const accTot = itemAll.reduce((a, x) => a + x.accepted, 0);
    const itemAvg = accTot ? itemAll.reduce((a, x) => a + x.rate * x.accepted, 0) / accTot : g.rate;
    const vAll = model.receipts.filter((x) => x.vendor === g.vendor);
    const vs = summarize(vAll);
    const qcSlices = ['PASSED', 'PENDING', 'REJECTED'].map((k) => ({ id: k, label: QCM[k][0], value: vAll.filter((x) => x.qc === k).length, color: QC_COL[k] })).filter((x) => x.value > 0);
    const idx = pair.indexOf(g);
    const prev = idx > 0 ? pair[idx - 1] : null;
    const diffAvg = itemAvg ? (g.rate - itemAvg) / itemAvg : 0;
    const rejShare = g.received ? g.rejected / g.received : 0;
    const poShare = g.poQty ? g.received / g.poQty : null;
    const out = [];
    if (diffAvg > 0.02) out.push({ tone: 'bad', t: 'Rate above item average', v: `${pctTxt(diffAvg)} vs weighted average ${fmtR(itemAvg)}` });
    else if (diffAvg < -0.02) out.push({ tone: 'ok', t: 'Rate below item average', v: `${pctTxt(diffAvg)} vs weighted average ${fmtR(itemAvg)}` });
    else out.push({ tone: 'info', t: 'Rate in line with item average', v: `${pctTxt(diffAvg)} vs weighted average ${fmtR(itemAvg)}` });
    if (poShare != null) {
      out.push(g.receipt === 'PARTIAL'
        ? { tone: 'warn', t: 'Partial receipt', v: `${pctNum(poShare)} of PO line qty in this receipt` }
        : { tone: 'ok', t: 'PO line qty received', v: `${pctNum(poShare)} of PO line qty in this receipt` });
    }
    out.push({ tone: rejShare >= 0.08 ? 'bad' : rejShare > 0 ? 'warn' : 'ok', t: 'Rejected at QC', v: `${pctNum(rejShare)} of received qty` });
    out.push({ tone: vs.rejPct >= 0.08 ? 'bad' : vs.rejPct >= 0.04 ? 'warn' : 'ok', t: 'Vendor QC reject (all items)', v: `${pctNum(vs.rejPct)} of ${vs.count} receipts`, onClick: () => goVendor(g.vendor), hint: 'Open the vendor page' });
    if (prev) out.push({ tone: 'info', t: 'Gap since previous receipt of this item', v: `${Math.round((g.date - prev.date) / DAY)} days · last time ${fmtR(prev.rate)}`, onClick: () => setOpenId(prev.id), hint: 'Open the previous receipt' });
    else out.push({ tone: 'info', t: 'First receipt of this item from this vendor', v: 'No earlier history on record' });
    if (g.qc === 'PENDING') out.push({ tone: 'warn', t: 'Awaiting QC', v: 'Not yet passed or rejected' });
    const v = VEND.get(g.vendor);
    return (
      <>
        <div className="drw-head">
          <div>
            <h3 id="ihm-drw-title">{g.no}</h3>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}><QcPill q={g.qc} /> <ReceiptPill r={g.receipt} /></div>
          </div>
          <button type="button" className="x" onClick={() => setOpenId(null)} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="drw-body">
          <dl className="kv">
            <div><dt>Purchase order</dt><dd><span className="code">{g.poNo}</span></dd></div>
            <div><dt>Received on</dt><dd>{fmtD(g.date)}</dd></div>
            <div><dt>Vendor</dt><dd>{vName(g.vendor)}</dd></div>
            <div><dt>City</dt><dd>{v?.city || '—'}</dd></div>
            <div><dt>Item</dt><dd>{iName(g.item)}</dd></div>
            <div><dt>Item code</dt><dd><span className="code">{ITEM.get(g.item)?.code || '—'}</span></dd></div>
            <div><dt>PO qty</dt><dd>{g.poQty ? `${fmtN(g.poQty)} ${g.uom}` : '—'}</dd></div>
            <div><dt>PO rate</dt><dd>{fmtR(g.rate)} / {g.uom}</dd></div>
            <div><dt>Received</dt><dd>{fmtN(g.received)} {g.uom}</dd></div>
            <div><dt>Rejected at QC</dt><dd>{g.rejected ? `${fmtN(g.rejected)} ${g.uom}` : '—'}</dd></div>
            <div><dt>Accepted</dt><dd>{fmtN(g.accepted)} {g.uom}</dd></div>
            <div><dt>Value</dt><dd>{fmtR(g.value)}</dd></div>
            <div><dt>Received by</dt><dd>{g.receivedBy || '—'}</dd></div>
            <div><dt>Vendor invoice</dt><dd>{g.invoice}</dd></div>
            {g.qcNumber && <div><dt>QC number</dt><dd><span className="code">{g.qcNumber}</span></dd></div>}
            {g.qcNumber && <div><dt>&nbsp;</dt><dd>&nbsp;</dd></div>}
          </dl>
          {g.remark && <div className="note warn">{g.remark}</div>}
          <div className="drw-box"><Panel icon="trend" tone="teal" title="Rate trend" sub="this vendor and item"><TrendChart height={200} yFmt={rateAxis} series={[{ name: vName(g.vendor), color: PAL[0], pts: pair.map((x) => ({ x: x.date, y: x.rate, raw: `${fmtR(x.rate)} / ${x.uom}` })) }]} /></Panel></div>
          <div className="drw-box"><Panel icon="pie" tone="violet" title="QC status" sub="all receipts from this vendor"><Donut height={190} onSlice={(qc) => { setOpenId(null); goLedger({ vendor: g.vendor, qc }); }} slices={qcSlices} fmt={(n) => `${n} ${n === 1 ? 'receipt' : 'receipts'}`} /></Panel></div>
          <div className="drw-box"><Panel icon="bulb" tone="amber" title="Analysis"><Insights list={out} /></Panel></div>
          <h4>Recent receipts of this item from {vName(g.vendor)}</h4>
          <div className="card" style={{ margin: 0 }}><div className="tw"><table>
            <thead><tr><th className="pl sn-h">S.No</th><th className="pl">GRN No.</th><th className="pl">Purchased On</th><th className="pl r">Total Quantity</th><th className="pl r">Purchase Price</th><th className="pl">QC Status</th></tr></thead>
            <tbody>{pair.slice().reverse().slice(0, 6).map((h, n) => (
              <tr key={h.id} className={`click${h.id === g.id ? ' row-cur' : ''}`} {...rowKeys(() => setOpenId(h.id))}>
                <td className="num sn">{n + 1}</td><td><span className="code">{h.no}</span></td><td>{fmtD(h.date)}</td><td className="r num">{fmtN(h.accepted)} {h.uom}</td><td className="r num">{fmtR(h.rate)}</td><td><QcPill q={h.qc} /></td>
              </tr>
            ))}</tbody>
          </table></div></div>
        </div>
        <div className="drw-foot">
          <button type="button" className="btn" onClick={() => goItem(g.item)}>Item history</button>
          <button type="button" className="btn" onClick={() => goVendor(g.vendor)}>Vendor history</button>
          <button type="button" className="btn pri" onClick={() => navigate(`/procurement/grns/${g.grnId}`)}>Open GRN</button>
        </div>
      </>
    );
  };

  // ── Render ──────────────────────────────────────────────────────────────
  const itemSorted = sortRows(itemRows, I.sort, ITEM_COLS);
  const iPage = pageOf(I.page, itemSorted.length, per.item);
  const itemSlice = itemSorted.slice((iPage - 1) * per.item, iPage * per.item);
  const vendorSorted = sortRows(vendorRows, V.sort, VENDOR_COLS);
  const vPage = pageOf(V.page, vendorSorted.length, per.vendor);
  const vendorSlice = vendorSorted.slice((vPage - 1) * per.vendor, vPage * per.vendor);
  const ledgerSorted = sortRows(ledgerRows, lSort, LEDGER_COLS);
  const lPages = Math.max(1, Math.ceil(ledgerSorted.length / per.ledger));
  const lPageSafe = Math.min(lPage, lPages);
  const ledgerSlice = ledgerSorted.slice((lPageSafe - 1) * per.ledger, lPageSafe * per.ledger);
  const count = (rows, toneOf, tones) => { const c = Object.fromEntries(tones.map((t) => [t, 0])); rows.forEach((r) => { c[toneOf(r)] += 1; }); return c; };
  const ic = count(itemRows, (r) => ITEM_TONE[r.trend], ['row-bad', 'row-ok', 'row-info', 'row-idle']);
  const vc = count(vendorRows, (r) => BAND_TONE[r.band], ['row-ok', 'row-warn', 'row-bad', 'row-idle']);
  const lc = count(ledgerRows, (r) => r.qc, ['PASSED', 'PENDING', 'REJECTED']);
  const iDirty = I.q || I.cat || I.vendor || I.act || I.trend;
  const vDirty = V.q || V.cat || V.city || V.reject || V.last;
  const lDirty = L.from || L.to || L.item || L.vendor || L.receipt || L.qc !== 'ALL' || L.q;
  const detail = !isLoading && !isError && (itemSel || vendorSel);

  const drawer = (
    <Drawer
      anchor="right" open={!!openId && !!model.receipts.find((x) => x.id === openId)} onClose={() => setOpenId(null)}
      PaperProps={{ sx: { width: { xs: '100%', sm: 600 } }, 'aria-labelledby': 'ihm-drw-title' }}
    >
      <div className="ihm" style={{ display: 'flex', flexDirection: 'column', height: '100%' }} data-testid="ihm-receipt-panel">
        {openId && renderReceipt()}
      </div>
    </Drawer>
  );

  // Full-page item / vendor view — no KPI tiles, tabs or list filters.
  if (detail) {
    return (
      <div className="ihm ihm-page" data-testid="item-history-master">
        <style>{IHM_CSS}</style>
        {itemSel ? renderItemPage(itemSel) : renderVendorPage(vendorSel)}
        {drawer}
      </div>
    );
  }

  return (
    <div className="ihm ihm-page" data-testid="item-history-master">
      <style>{IHM_CSS}</style>

      <div className="ih-head">
        <div className="ih-ttl">
          <div className="tic"><Icon name="history" size={20} /></div>
          <div>
            <h1>Item History Master <span className="live">LIVE DATA</span></h1>
            <p>Purchase prices of every item · {PERIODS[period].label}</p>
          </div>
        </div>
        <div className="hsp">
          {periodSelect}
          {refreshBtn}
          <button type="button" className="btn pri" onClick={exportCurrent} disabled={isLoading || isError} title="Export the current tab as CSV" data-testid="ihm-export">
            <Icon name="dl" />Export CSV
          </button>
        </div>
      </div>

      {data?.capped && <div className="note warn">Showing the first 10,000 records — narrow the period for a complete picture.</div>}

      {isLoading && (
        <Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', lg: 'repeat(6,1fr)' }, gap: 1.5, mb: 1.5 }}>
            {[0, 1, 2, 3, 4, 5].map((k) => <Skeleton key={k} variant="rounded" height={84} sx={{ borderRadius: '16px' }} />)}
          </Box>
          <Skeleton variant="rounded" height={420} sx={{ borderRadius: '16px' }} />
        </Box>
      )}
      {isError && !isLoading && (
        <div className="card"><div className="ih-empty">
          Could not load receipts. <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => refetch()}>Try again</button>
        </div></div>
      )}

      {!isLoading && !isError && (
        <>
          <div className="kpis">
            {kpis.map((t) => {
              const tone = KPI_TONES[t.key];
              return (
                <button
                  type="button" key={t.key} className={`kpi ${kpiActive === t.key ? 'on' : ''}`} data-testid={`ihm-kpi-${t.key}`}
                  onClick={() => runKpi(t.key)} aria-pressed={kpiActive === t.key} title={`Open ${t.label}`}
                  style={{ '--tb': tone[0], '--tbd': tone[1], '--tc': tone[3], '--tce': tone[4], '--tk': tone[5] }}
                >
                  <span className="ki"><Icon name={t.icon} size={18} /></span>
                  <span className="txt"><span className="kv">{t.val}</span><span className="kl">{t.label}</span><span className="kn">{t.note}</span></span>
                  <span className="arr" aria-hidden="true">›</span>
                </button>
              );
            })}
          </div>

          <div className="tabs" role="tablist" aria-label="Item history views">
            {[['all', 'All', null], ['item', 'By item', model.items.length], ['vendor', 'By vendor', model.vendors.length], ['ledger', 'Receipt ledger', src.length]].map(([k, label, n]) => (
              <button type="button" key={k} role="tab" className={`tab ${tab === k ? 'on' : ''}`} aria-selected={tab === k} data-testid={`ihm-tab-${k}`} onClick={() => setTab(k)}>
                {k === 'all' && <Icon name="list" size={14} />}{label}{n != null && <em>{n}</em>}
              </button>
            ))}
          </div>

          {/* ALL */}
          {tab === 'all' && renderOverview()}

          {/* BY ITEM */}
          {tab === 'item' && (
            <section className="card">
              <div className="filters" data-testid="ihm-item-filters">
                <SearchSelect testId="ihm-item-pick" width={210} value="" onChange={(v) => v && goItem(v)} allLabel="Open an item…" label="Open an item page" options={itemOpts} />
                <span className="fsep" />
                <label className={`fld sq${on(I.q)}`}><Icon name="search" /><input value={I.q} onChange={(e) => setI((s) => ({ ...s, q: e.target.value, page: 1 }))} placeholder="Search item name or SKU code" aria-label="Search items" /></label>
                <SearchSelect testId="ihm-f-icat" width={150} value={I.cat} onChange={(v) => setI((s) => ({ ...s, cat: v, page: 1 }))} allLabel="All types" options={itemCatOpts} />
                <SearchSelect testId="ihm-f-ivendor" width={185} value={I.vendor} onChange={(v) => setI((s) => ({ ...s, vendor: v, page: 1 }))} allLabel="All vendors" options={vendorOpts} />
                <SearchSelect testId="ihm-f-iact" width={160} value={I.act} onChange={(v) => setI((s) => ({ ...s, act: v, page: 1 }))} allLabel="All activity" options={ACT_OPTS} />
                <SearchSelect testId="ihm-f-itrend" width={170} value={I.trend} onChange={(v) => setI((s) => ({ ...s, trend: v, page: 1 }))} allLabel="Any price change" options={TREND_OPTS} />
                {iDirty && <button type="button" className="clear" onClick={() => setI((s) => ({ ...EMPTY_I, sort: s.sort }))}>Clear</button>}
              </div>
              <Legend items={[['row-bad', 'Price went up', ic['row-bad']], ['row-ok', 'Price went down', ic['row-ok']], ['row-info', 'Same price', ic['row-info']], ['row-idle', 'Not purchased in period', ic['row-idle']]]} right={`Showing ${itemRows.length} of ${model.items.length} items`} />
              {itemRows.length ? (
                <div className="tw"><table data-testid="ihm-item-table">
                  <thead><SortHead cols={ITEM_COLS} sort={I.sort} onSort={(c) => setI((s) => ({ ...s, sort: toggleSort(s.sort, c), page: 1 }))} /></thead>
                  <tbody>{itemSlice.map((r, n) => (
                    <tr key={r.key} className="click" {...rowKeys(() => goItem(r.key))}>
                      <td className="num sn">{(iPage - 1) * per.item + n + 1}</td>
                      <td><span className="m">{r.name}</span></td>
                      <td><span className="code">{r.code}</span></td>
                      <td><span className="cat" style={{ marginTop: 0 }}>{r.cat}</span></td>
                      <td><span className="unit">{r.uom || '—'}</span></td>
                      <td className="nm"><NamesCell names={r.vnames} noun="vendors" /></td>
                      <td className="r num"><PurchCell n={r.count} last={r.lastGrn} /></td>
                      <td className="r num">{r.count ? <>{fmtN(r.acc)}<small>{r.uom}</small></> : '—'}</td>
                      <td className="r num">{r.count ? fmtINR(r.value) : '—'}</td>
                      <td className="r num">{fmtR(r.prevRate)}</td>
                      <td className="r num"><b className="cur">{fmtR(r.lastRate)}</b></td>
                      <td className="r">{fmtD(r.lastDate)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <div className="ih-empty">{model.items.length ? 'No items match these filters.' : 'No completed GRNs yet.'}</div>}
              {itemRows.length > 0 && <Pager testId="ihm-item-pager" total={itemRows.length} page={iPage} per={per.item} noun="items" onPage={(p) => setI((s) => ({ ...s, page: p }))} onPer={(n) => setPer('item', n)} />}
            </section>
          )}

          {/* BY VENDOR */}
          {tab === 'vendor' && (
            <section className="card">
              <div className="filters" data-testid="ihm-vendor-filters">
                <SearchSelect testId="ihm-vendor-pick" width={210} value="" onChange={(v) => v && goVendor(v)} allLabel="Open a vendor…" label="Open a vendor page" options={vendorPickOpts} />
                <span className="fsep" />
                <label className={`fld sq${on(V.q)}`}><Icon name="search" /><input value={V.q} onChange={(e) => setV((s) => ({ ...s, q: e.target.value, page: 1 }))} placeholder="Search vendor name" aria-label="Search vendors" /></label>
                <SearchSelect testId="ihm-f-vcat" width={160} value={V.cat} onChange={(v) => setV((s) => ({ ...s, cat: v, page: 1 }))} allLabel="All types" options={vendCatOpts} />
                <SearchSelect testId="ihm-f-vcity" width={170} value={V.city} onChange={(v) => setV((s) => ({ ...s, city: v, page: 1 }))} allLabel="All cities" options={cityOpts} />
                <SearchSelect testId="ihm-f-vreject" width={170} value={V.reject} onChange={(v) => setV((s) => ({ ...s, reject: v, page: 1 }))} allLabel="All QC levels" options={REJECT_OPTS} />
                <SearchSelect testId="ihm-f-vlast" width={175} value={V.last} onChange={(v) => setV((s) => ({ ...s, last: v, page: 1 }))} allLabel="Any last received" options={LAST_OPTS} />
                {vDirty && <button type="button" className="clear" onClick={() => setV((s) => ({ ...EMPTY_V, sort: s.sort }))}>Clear</button>}
              </div>
              <Legend items={[['row-ok', 'QC reject under 4%', vc['row-ok']], ['row-warn', 'QC reject 4% to 8%', vc['row-warn']], ['row-bad', 'QC reject 8% and above', vc['row-bad']], ['row-idle', 'No receipts in period', vc['row-idle']]]} right={`Showing ${vendorRows.length} of ${model.vendors.length} vendors`} />
              {vendorRows.length ? (
                <div className="tw"><table data-testid="ihm-vendor-table">
                  <thead><SortHead cols={VENDOR_COLS} sort={V.sort} onSort={(c) => setV((s) => ({ ...s, sort: toggleSort(s.sort, c), page: 1 }))} /></thead>
                  <tbody>{vendorSlice.map((r, n) => (
                    <tr key={r.id} className="click" {...rowKeys(() => goVendor(r.id))}>
                      <td className="num sn">{(vPage - 1) * per.vendor + n + 1}</td>
                      <td><span className="m">{r.name}</span></td>
                      <td>{r.city}</td>
                      <td>{r.cat !== '—' ? <span className="cat" style={{ marginTop: 0 }}>{r.cat}</span> : '—'}</td>
                      <td className="nm"><NamesCell names={r.inames} noun="items" /></td>
                      <td className="r num"><PurchCell n={r.count} last={r.lastGrn} /></td>
                      <td className="r num">{r.count ? fmtINR(r.value) : '—'}</td>
                      <td className={`r num ${rtone(r.rejPct)}`}>{pctNum(r.rejPct)}</td>
                      <td className="r">{fmtD(r.lastDate)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <div className="ih-empty">No vendors match these filters.</div>}
              {vendorRows.length > 0 && <Pager testId="ihm-vendor-pager" total={vendorRows.length} page={vPage} per={per.vendor} noun="vendors" onPage={(p) => setV((s) => ({ ...s, page: p }))} onPer={(n) => setPer('vendor', n)} />}
            </section>
          )}

          {/* RECEIPT LEDGER */}
          {tab === 'ledger' && (
            <section className="card">
              <div className="filters" data-testid="ihm-ledger-filters">
                <label className={`fld dt${on(L.from)}`}>From <input type="date" value={L.from} onChange={(e) => { setL((s) => ({ ...s, from: e.target.value })); setLPage(1); setKpiActive(null); }} aria-label="From date" /></label>
                <label className={`fld dt${on(L.to)}`}>To <input type="date" value={L.to} max={iso(now)} onChange={(e) => { setL((s) => ({ ...s, to: e.target.value })); setLPage(1); setKpiActive(null); }} aria-label="To date" /></label>
                <span className="fsep" />
                <SearchSelect testId="ihm-f-litem" width={190} value={L.item} onChange={(v) => { setL((s) => ({ ...s, item: v })); setLPage(1); setKpiActive(null); }} allLabel="All items" options={itemOpts} />
                <SearchSelect testId="ihm-f-lvendor" width={190} value={L.vendor} onChange={(v) => { setL((s) => ({ ...s, vendor: v })); setLPage(1); setKpiActive(null); }} allLabel="All vendors" options={vendorOpts} />
                <SearchSelect testId="ihm-f-lreceipt" width={150} value={L.receipt} onChange={(v) => { setL((s) => ({ ...s, receipt: v })); setLPage(1); setKpiActive(null); }} allLabel="All receipts" options={RECEIPT_OPTS} />
                <SearchSelect testId="ihm-ledger-qc" width={150} value={L.qc === 'ALL' ? '' : L.qc} onChange={(v) => { setL((s) => ({ ...s, qc: v || 'ALL' })); setLPage(1); setKpiActive(null); }} allLabel="All QC status" options={QC_OPTS} />
                <label className={`fld sq${on(L.q)}`} style={{ width: 180 }}><Icon name="search" /><input value={L.q} onChange={(e) => { setL((s) => ({ ...s, q: e.target.value })); setLPage(1); setKpiActive(null); }} placeholder="GRN, PO, invoice, vendor, item" aria-label="Search receipts" /></label>
                {lDirty && <button type="button" className="clear" onClick={() => { setL(EMPTY_L); setLPage(1); setKpiActive(null); }}>Clear</button>}
              </div>
              <Legend items={[['row-ok', 'QC passed', lc.PASSED], ['row-warn', 'QC pending', lc.PENDING], ['row-bad', 'QC rejected', lc.REJECTED]]} right={`${ledgerRows.length} receipts · value ${fmtINR(ledgerRows.reduce((a, r) => a + r.value, 0))}`} />
              {ledgerSlice.length ? (
                <div className="tw"><table data-testid="ihm-ledger-table">
                  <thead><SortHead cols={LEDGER_COLS} sort={lSort} onSort={(c) => { setLSort((s) => toggleSort(s, c)); setLPage(1); }} /></thead>
                  <tbody>{ledgerSlice.map((r, n) => (
                    <tr key={r.id} className="click" {...rowKeys(() => setOpenId(r.id))}>
                      <td className="num sn">{(lPageSafe - 1) * per.ledger + n + 1}</td>
                      <td><span className="code">{r.no}</span></td>
                      <td className="r">{fmtD(r.date)}</td>
                      <td><span className="code">{r.poNo}</span></td>
                      <td>{r.invoice || '—'}</td>
                      <td><span className="m">{r.vname}</span><span className="s">{VEND.get(r.vendor)?.city || ''}</span></td>
                      <td><span className="m">{r.iname}</span><span className="s code">{ITEM.get(r.item)?.code || ''}</span></td>
                      <td className="r num">{r.poQty ? <>{fmtN(r.poQty)}<small>{r.uom}</small></> : '—'}</td>
                      <td className="r num">{fmtN(r.received)}<small>{r.uom}</small></td>
                      <td className={`r num ${r.rejected ? 'up' : ''}`}>{r.rejected ? <>{fmtN(r.rejected)}<small>{r.uom}</small></> : '—'}</td>
                      <td className="r num">{fmtN(r.accepted)}<small>{r.uom}</small></td>
                      <td className="r num"><b className="cur">{fmtR(r.rate)}</b></td>
                      <td className="r num">{fmtR(r.value)}</td>
                      <td><QcPill q={r.qc} /></td>
                      <td><ReceiptPill r={r.receipt} /></td>
                      <td>{r.receivedBy || '—'}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <div className="ih-empty">No receipts match these filters. Clear a filter or change the period to see more.</div>}
              <Pager testId="ihm-ledger-pager" total={ledgerSorted.length} page={lPageSafe} per={per.ledger} noun="receipts" onPage={setLPage} onPer={(n) => setPer('ledger', n)} />
            </section>
          )}
        </>
      )}

      {drawer}
    </div>
  );
}
