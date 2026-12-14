/**
 * Consumables & Packaging · Raw Material · Finished Goods dashboard — the O2D /
 * Purchase Dashboard layout on each IMS's own live stock:
 *
 *   KPI strip → Stock health (donut) | Movement analysis (bars)
 *            → Quick Overview (what to act on) | Stock movement calendar
 *            → every item.
 *
 * A tile, a donut slice, a bar or a calendar day narrows every panel the same
 * way. The data is the module's existing overview + movement lists; the query
 * refreshes by itself after any Stock In / Stock Out / GRN / conversion /
 * production / dispatch / correction (they all clear its cache tags), every
 * minute while the tab is in view, and with the Refresh button.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import DashSkeleton from '../o2d-dashboard/components/DashSkeleton';
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Boxes, CircleCheck, CircleDashed, ClipboardList, Disc3, Factory,
  FlaskConical, IndianRupee, PackageX, RefreshCw, Truck, TrendingDown, Warehouse,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetStockImsBoardQuery } from '../../store/api/imsDashboardApi';
import { clock, STAGE_TIMES, startOfDay } from '../o2d-dashboard/dashboardModel';
import { SKU_COLORS, STAT_BG, T, WIDE } from '../o2d-dashboard/dashTheme';
import { fmtDateShort, fmtDateTime, fmtMoney, fmtNum } from '../o2d-dashboard/format';
import {
  Bars, DashCard, DashHeader, DashPage, Donut, FilterBar, GhostButton, Insights, KpiTile, MiniDate, MiniSelect,
  OverviewItem, SplitRow, StatBox,
} from '../o2d-dashboard/components/DashUi';
import DashTable from '../o2d-dashboard/components/DashTable';
import TileStrip from '../o2d-dashboard/components/TileStrip';
import { CalendarGrid, CalendarNav } from '../o2d-dashboard/components/MonthCalendar';
import { MOVE_TOKENS, STOCK_ORDER, stockToken } from '../ims/imsTheme';
import {
  categoryOptions, dayTotals, EMPTY_STOCK_FILTER, filterItems, groupOf, monthMoves, pctOf, skuKeysOf, STOCK_MEASURES,
  stockBars, stockBarsEmptyText, stockInsights, stockKpis, stockSplit, urgentItems,
} from './imsDashboardModel';
import { DayMovesDrawer, ItemDrawer } from './ImsDrawers';
import { IMS_CONFIG } from './imsDashboardConfig';

// The four stock groups (donut + rows), in the IMS colours.
const GROUPS = [
  { g: 'OUT', color: stockToken('OUT_OF_STOCK').color, label: 'Out of stock' },
  { g: 'ACTION', color: stockToken('REORDER').color, label: 'Needs action' },
  { g: 'OK', color: stockToken('OK').color, label: 'Healthy' },
  { g: 'OVER', color: stockToken('OVERSTOCK').color, label: 'Overstocked' },
];
const GROUP_VIA = { OUT: 'Out of stock', ACTION: 'Needs action', OK: 'Healthy', OVER: 'Overstocked' };
const STATUS_VIA = { OUT_OF_STOCK: 'Out of stock', REORDER: 'Order now', LOW: 'Running low', OK: 'Healthy', OVERSTOCK: 'Overstocked' };

const Pill = ({ status, label }) => {
  const t = stockToken(status);
  return (
    <Box component="span" sx={{ fontSize: 11.5, fontWeight: 700, color: t.color, bgcolor: t.bg, px: 1, py: '3px', borderRadius: '6px', whiteSpace: 'nowrap' }}>
      {label || t.label}
    </Box>
  );
};

const coverText = (i) => (i.daysCover == null || !Number.isFinite(Number(i.daysCover)) ? '—' : `${fmtNum(i.daysCover)} d`);

const StockImsDashboard = ({ module }) => {
  const cfg = IMS_CONFIG[module];
  const navigate = useNavigate();
  const { data, isLoading, isError, isFetching, refetch } = useGetStockImsBoardQuery(module, {
    // Re-opening within 60 s shows the cached board instead of re-reading every
    // movement again (the 60 s poll and any stock action's tags keep it current).
    pollingInterval: 60000, skipPollingIfUnfocused: true, refetchOnMountOrArgChange: 60, refetchOnFocus: true,
  });
  // "Now" moves with each refresh, so "today" stays right.
  const now = useMemo(() => (data ? clock() : 0), [data]);
  const items = useMemo(() => data?.items || [], [data]);
  const moves = useMemo(() => data?.movements || [], [data]);

  const [f, setF] = useState(EMPTY_STOCK_FILTER);
  const [via, setVia] = useState('All items');
  const [bar, setBar] = useState({ mode: 'out', time: 'monthly', from: '', to: '', category: '', sku: '' });
  const [cal, setCal] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });
  const [openItem, setOpenItem] = useState(null);
  const [openDay, setOpenDay] = useState(null);
  const tableRef = useRef(null);

  const kpis = useMemo(() => stockKpis(items, moves, now), [items, moves, now]);
  const view = useMemo(() => filterItems(items, f), [items, f]);
  // The donut always counts every group in view (the picked one stays highlighted).
  const viewAnyGroup = useMemo(() => filterItems(items, { ...f, group: '', status: '' }), [items, f]);
  const split = useMemo(() => stockSplit(viewAnyGroup), [viewAnyGroup]);
  const insights = useMemo(() => stockInsights(viewAnyGroup, stockKpis(viewAnyGroup, moves, now), { unitWord: cfg.itemWord, produce: cfg.produce }), [viewAnyGroup, moves, now, cfg]);
  const barItems = useMemo(() => filterItems(items, { ...f, sku: '', category: bar.category || f.category }), [items, f, bar.category]);
  const bars = useMemo(() => stockBars(barItems, moves, bar, now), [barItems, moves, bar, now]);
  // The SKU picker lists the items in the chosen category, by name.
  const skuOptions = useMemo(() => [...barItems]
    .sort((a, b) => String(a.skuName || a.skuCode).localeCompare(String(b.skuName || b.skuCode)))
    .map((i) => ({ value: String(i.skuId || i.skuCode), label: i.skuName || i.skuCode })), [barItems]);
  const skuTrend = Boolean(bar.sku) && (bar.mode === 'in' || bar.mode === 'out');
  const urgent = useMemo(() => urgentItems(view), [view]);
  const categories = useMemo(() => categoryOptions(items), [items]);
  const byDay = useMemo(() => monthMoves(moves, cal.year, cal.month), [moves, cal]);
  const sno = useMemo(() => new Map(items.map((i, n) => [String(i.skuId || i.skuCode), n + 1])), [items]);
  const itemsByKey = useMemo(() => new Map(items.map((i) => [String(i.skuId || i.skuCode), i])), [items]);

  // ── Filters (each scrolls down to the items it picked) ──
  const scrollToList = () => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const apply = (next, label) => { setF(next); setVia(label); scrollToList(); };
  const reset = () => { setF(EMPTY_STOCK_FILTER); setVia('All items'); };
  const toggleGroup = (g) => {
    const on = f.group === g && !f.kpi && !f.status;
    apply({ ...f, group: on ? '' : g, status: '', kpi: '' }, on ? 'All items' : GROUP_VIA[g]);
  };
  const toggleStatus = (s) => {
    const on = f.status === s;
    apply({ ...f, status: on ? '' : s, group: '', kpi: '' }, on ? 'All items' : STATUS_VIA[s]);
  };
  const toggleKpi = (k, label) => {
    const on = f.kpi === k;
    apply({ ...f, kpi: on ? '' : k, group: '', status: '' }, on ? 'All items' : label);
  };
  const toggleSku = (key) => {
    const on = f.sku === key;
    const b = bars.find((x) => x.key === key);
    apply({ ...f, sku: on ? '' : key }, on ? 'All items' : `Item ${b?.name || key}`);
  };
  const pickDay = (ts) => {
    const on = f.day === ts;
    const list = byDay.get(ts) || [];
    setF({ ...f, day: on ? null : ts, daySkus: on ? null : skuKeysOf(list) });
    setVia(on ? 'All items' : `Moved ${fmtDateShort(ts)}`);
    if (!on) setOpenDay(ts);
  };
  const todayMoves = () => {
    const ts = startOfDay(now);
    const d = new Date(ts);
    setCal({ year: d.getFullYear(), month: d.getMonth() });
    const list = moves.filter((m) => startOfDay(new Date(m.movementDate || m.createdAt).getTime()) === ts);
    setF({ ...EMPTY_STOCK_FILTER, day: ts, daySkus: skuKeysOf(list) });
    setVia(`Moved ${fmtDateShort(ts)}`);
    setOpenDay(ts);
  };

  const header = (
    <DashHeader title={cfg.title} subtitle={`${cfg.subtitle}${data ? ` · updated ${fmtDateTime(data.loadedAt)}` : ''}`}>
      <GhostButton onClick={refetch}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <RefreshCw size={14} />
          {isFetching ? 'Refreshing…' : 'Refresh'}
        </Box>
      </GhostButton>
      {cfg.actions.map((a) => (
        <Button
          key={a.label}
          size="small"
          variant={a.primary ? 'contained' : 'outlined'}
          disableElevation
          onClick={() => navigate(a.path)}
          sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px', fontSize: 12.5 }}
        >
          {a.label}
        </Button>
      ))}
    </DashHeader>
  );

  if (isLoading || (!data && !isError)) {
    return <DashPage>{header}<DashSkeleton /></DashPage>;
  }
  if (isError) {
    return (
      <DashPage>
        {header}
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={refetch}>Try again</Button>}>
          The {cfg.title} dashboard could not be loaded right now.
        </Alert>
      </DashPage>
    );
  }

  const unitOf = (i) => i.unit || '';
  const columns = [
    { key: 'sno', label: 'S.No.', width: 64, sortValue: (i) => sno.get(String(i.skuId || i.skuCode)), render: (i) => <Typography sx={{ fontSize: 13, color: T.muted }}>{sno.get(String(i.skuId || i.skuCode))}</Typography>, csv: (i) => sno.get(String(i.skuId || i.skuCode)) },
    {
      key: 'item', label: cfg.itemLabel, sortValue: (i) => i.skuName || i.skuCode,
      render: (i) => (
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: T.text }}>{i.skuName || i.skuCode}</Typography>
          <Typography sx={{ fontSize: 12, color: T.text2 }}>{[i.skuCode, cfg.showKind ? i.kind : null].filter(Boolean).join(' · ')}</Typography>
        </Box>
      ),
      csv: (i) => i.skuName,
    },
    { key: 'code', label: 'Code', hidden: true, csv: (i) => i.skuCode },
    { key: 'cat', label: 'Category', sortValue: (i) => i.category || '', render: (i) => i.category || '—', csv: (i) => i.category || '' },
    { key: 'onhand', label: 'On hand', align: 'right', sortValue: (i) => Number(i.onHand) || 0, render: (i) => `${fmtNum(i.onHand)} ${unitOf(i)}`, csv: (i) => i.onHand },
    cfg.produce
      ? { key: 'booked', label: 'Booked', align: 'right', sortValue: (i) => Number(i.booked) || 0, render: (i) => fmtNum(i.booked), csv: (i) => i.booked }
      : { key: 'transit', label: 'In transit', align: 'right', sortValue: (i) => Number(i.inTransit) || 0, render: (i) => fmtNum(i.inTransit), csv: (i) => i.inTransit },
    { key: 'reorder', label: 'Reorder at', align: 'right', sortValue: (i) => Number(i.reorderPoint) || 0, render: (i) => fmtNum(i.reorderPoint), csv: (i) => i.reorderPoint },
    { key: 'cover', label: 'Cover', align: 'right', sortValue: (i) => (i.daysCover == null ? null : Number(i.daysCover)), render: coverText, csv: (i) => i.daysCover ?? '' },
    { key: 'value', label: 'Value', align: 'right', sortValue: (i) => Number(i.stockValue) || 0, render: (i) => fmtMoney(i.stockValue), csv: (i) => Math.round(Number(i.stockValue) || 0) },
    { key: 'status', label: 'Status', sortValue: (i) => STOCK_ORDER.indexOf(i.status), render: (i) => <Pill status={i.status} />, csv: (i) => stockToken(i.status).label },
  ];

  const groupRows = [
    { g: 'OUT', title: `${split.out} out of stock`, sub: 'nothing on hand', n: split.out },
    { g: 'ACTION', title: `${split.action} need action`, sub: cfg.produce ? 'at reorder point or running low — produce' : 'at reorder point or running low — buy', n: split.action },
    { g: 'OK', title: `${split.ok} healthy`, sub: 'comfortably above reorder point', n: split.ok },
    { g: 'OVER', title: `${split.over} overstocked`, sub: 'above the max level', n: split.over },
  ];

  const statusOptions = [{ value: '', label: 'All status' }, ...STOCK_ORDER.map((s) => ({ value: s, label: STATUS_VIA[s] }))];
  const eventsOf = (ts) => {
    const list = byDay.get(ts);
    if (!list) return [];
    const t = dayTotals(list);
    return [
      t.inCount ? { key: 'in', label: `In ${fmtNum(t.inQty)}`, title: `${t.inCount} stock in · ${fmtNum(t.inQty)}`, fg: MOVE_TOKENS.IN.color, bg: MOVE_TOKENS.IN.bg } : null,
      t.outCount ? { key: 'out', label: `Out ${fmtNum(t.outQty)}`, title: `${t.outCount} stock out · ${fmtNum(t.outQty)}`, fg: MOVE_TOKENS.OUT.color, bg: MOVE_TOKENS.OUT.bg } : null,
    ].filter(Boolean);
  };
  const monthTotals = dayTotals([...byDay.values()].flat());

  return (
    <DashPage>
      {header}

      {data.movementsCapped && (
        <Alert severity="info" sx={{ py: 0.25 }}>Only the latest 10,000 stock movements are counted on this dashboard. The Movements page has the full history.</Alert>
      )}

      {/* ── KPI tiles ── */}
      <TileStrip>
        <KpiTile tone="blue" icon={Boxes} value={fmtNum(kpis.items)} label={cfg.totalLabel}
          active={via === cfg.totalLabel} onClick={() => { setF(EMPTY_STOCK_FILTER); setVia(cfg.totalLabel); scrollToList(); }} />
        {cfg.extraTiles.includes('coil') && (
          <KpiTile tone="teal" icon={Disc3} value={fmtNum(items.filter((i) => String(i.kind || i.itemType).toUpperCase() === 'COIL').length)} label="Coils"
            active={f.kpi === 'coil'} onClick={() => toggleKpi('coil', 'Coils')} />
        )}
        {cfg.extraTiles.includes('circle') && (
          <KpiTile tone="violet" icon={CircleDashed} value={fmtNum(items.filter((i) => String(i.kind || i.itemType).toUpperCase() === 'CIRCLE').length)} label="Circles"
            active={f.kpi === 'circle'} onClick={() => toggleKpi('circle', 'Circles')} />
        )}
        <KpiTile tone="red" icon={PackageX} value={fmtNum(kpis.out)} label="Out of Stock"
          active={f.status === 'OUT_OF_STOCK'} onClick={() => toggleStatus('OUT_OF_STOCK')} />
        <KpiTile tone="orange" icon={AlertTriangle} value={fmtNum(kpis.reorder)} label={cfg.produce ? 'Produce Now' : 'Order Now'}
          active={f.status === 'REORDER'} onClick={() => toggleStatus('REORDER')} />
        <KpiTile tone="amber" icon={TrendingDown} value={fmtNum(kpis.low)} label="Running Low"
          active={f.status === 'LOW'} onClick={() => toggleStatus('LOW')} />
        <KpiTile tone="green" icon={CircleCheck} value={fmtNum(kpis.ok)} label="Healthy"
          active={f.status === 'OK'} onClick={() => toggleStatus('OK')} />
        <KpiTile tone="violet" icon={Warehouse} value={fmtNum(kpis.over)} label="Overstocked"
          active={f.status === 'OVERSTOCK'} onClick={() => toggleStatus('OVERSTOCK')} />
        <KpiTile tone="teal" icon={IndianRupee} value={fmtMoney(kpis.value)} label="Stock Value"
          active={f.kpi === 'valued'} onClick={() => toggleKpi('valued', 'Items with stock value')} />
        {cfg.produce ? (
          <>
            <KpiTile tone="fuchsia" icon={ClipboardList} value={fmtNum(kpis.booked)} label="Booked (orders)"
              active={f.kpi === 'booked'} onClick={() => toggleKpi('booked', 'Booked on orders')} />
            <KpiTile tone="blue" icon={Factory} value={fmtNum(kpis.inProduction)} label="In Production"
              active={f.kpi === 'inProduction'} onClick={() => toggleKpi('inProduction', 'In production')} />
          </>
        ) : (
          <>
            <KpiTile tone="blue" icon={Truck} value={fmtNum(kpis.inTransitItems)} label="Items In Transit"
              active={f.kpi === 'inTransit'} onClick={() => toggleKpi('inTransit', 'Items in transit')} />
            <KpiTile tone="fuchsia" icon={FlaskConical} value={fmtNum(kpis.awaitingQc)} label="Awaiting QC"
              active={f.kpi === 'awaitingQc'} onClick={() => toggleKpi('awaitingQc', 'Awaiting QC')} />
          </>
        )}
        <KpiTile tone="green" icon={ArrowDownToLine} value={fmtNum(kpis.inToday)} label={cfg.inTodayLabel}
          active={f.day === startOfDay(now) && f.day != null} onClick={todayMoves} />
        <KpiTile tone="orange" icon={ArrowUpFromLine} value={fmtNum(kpis.outToday)} label={cfg.outTodayLabel}
          active={f.day === startOfDay(now) && f.day != null} onClick={todayMoves} />
      </TileStrip>

      {/* ── Stock health | Movement analysis ── */}
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.6fr)' } }}>
        <DashCard title="Stock health">
          {(big) => (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, justifyContent: 'space-between' }}>
              <Box sx={{ display: 'grid', gap: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1.05fr) minmax(0,1fr)' } }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  {groupRows.map((d) => (
                    <SplitRow
                      key={d.g}
                      big={big}
                      color={GROUPS.find((x) => x.g === d.g).color}
                      title={d.title}
                      sub={d.sub}
                      share={`${pctOf(d.n, split.total)}% of items`}
                      active={f.group === d.g}
                      onClick={() => toggleGroup(d.g)}
                    />
                  ))}
                </Box>
                <Donut
                  size={big ? 300 : 190}
                  centerLabel="Need action"
                  centerValue={`${pctOf(split.out + split.action, split.total)}%`}
                  highlight={f.group ? [f.group] : (f.status ? [groupOf({ status: f.status })] : undefined)}
                  onSegment={toggleGroup}
                  segments={GROUPS.map((x) => ({
                    key: x.g, label: x.label, color: x.color,
                    value: { OUT: split.out, ACTION: split.action, OK: split.ok, OVER: split.over }[x.g],
                  }))}
                />
              </Box>
              <Insights
                big={big}
                lines={split.total ? insights : [items.length
                  ? 'No items in this view. Clear the filter or pick another tile.'
                  : `No ${cfg.itemWord} are tracked yet — add them in the item master and they will appear here.`]}
              />
            </Box>
          )}
        </DashCard>

        <DashCard
          title="Movement analysis"
          actions={(
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', justifyContent: 'flex-end', ml: 'auto' }}>
              <MiniSelect label="Measure" value={bar.mode} onChange={(v) => setBar((s) => ({ ...s, mode: v }))}
                options={STOCK_MEASURES.map((o) => ({ ...o, label: o.label.replace('Stock Out (issued)', cfg.outMeasure).replace('Stock In (received)', cfg.inMeasure) }))} />
              {(bar.mode === 'in' || bar.mode === 'out') && (
                <MiniSelect label="Time" value={bar.time} onChange={(v) => setBar((s) => ({ ...s, time: v }))} options={STAGE_TIMES} />
              )}
              {(bar.mode === 'in' || bar.mode === 'out') && bar.time === 'custom' && (
                <>
                  <MiniDate label="From" value={bar.from} onChange={(v) => setBar((s) => ({ ...s, from: v }))} />
                  <MiniDate label="To" value={bar.to} onChange={(v) => setBar((s) => ({ ...s, to: v }))} />
                </>
              )}
              <MiniSelect label="Category" value={bar.category} onChange={(v) => setBar((s) => ({ ...s, category: v, sku: '' }))}
                options={[{ value: '', label: 'All categories' }, ...categories]} sx={{ maxWidth: 150 }} />
              <MiniSelect label="SKU" value={bar.sku} onChange={(v) => setBar((s) => ({ ...s, sku: v }))}
                options={[{ value: '', label: 'All items' }, ...skuOptions]} sx={{ maxWidth: 170 }} />
            </Box>
          )}
        >
          {(big) => (
            <Bars
              bars={bars}
              colors={skuTrend ? [SKU_COLORS[0]] : SKU_COLORS}
              height={big ? '46vh' : 330}
              selected={skuTrend ? undefined : f.sku}
              onSelect={skuTrend ? undefined : toggleSku}
              format={bar.mode === 'value' ? fmtMoney : fmtNum}
              labelLines={0}
              emptyText={stockBarsEmptyText(bar, barItems.length > 0)}
            />
          )}
        </DashCard>
      </Box>

      {/* ── Quick Overview | Stock movement calendar ── */}
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: '1fr 1fr' } }}>
        <DashCard title="Quick Overview" sx={{ [WIDE]: { contain: 'size' } }}>
          {(big) => (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, minHeight: 0, flex: 1 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0,1fr))' }, gap: 0.75 }}>
                <StatBox big={big} label="Total" value={kpis.items} bg={STAT_BG.blue} active={via === cfg.totalLabel}
                  onClick={() => { setF(EMPTY_STOCK_FILTER); setVia(cfg.totalLabel); scrollToList(); }} />
                <StatBox big={big} label="Healthy" value={kpis.ok} bg={STAT_BG.green} active={f.status === 'OK'} onClick={() => toggleStatus('OK')} />
                <StatBox big={big} label="Need action" value={kpis.needAction} bg={STAT_BG.amber} active={f.kpi === 'needAction'} onClick={() => toggleKpi('needAction', 'Needs action')} />
                <StatBox big={big} label="Out of stock" value={kpis.out} bg={STAT_BG.pink} active={f.status === 'OUT_OF_STOCK'} onClick={() => toggleStatus('OUT_OF_STOCK')} />
              </Box>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: T.text2, letterSpacing: '0.04em', textTransform: 'uppercase', px: 0.75 }}>
                {cfg.produce ? 'Produce next' : 'Buy next'} — least cover first
              </Typography>
              <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 0.25, ...(big ? {} : { maxHeight: 320, [WIDE]: { maxHeight: 'none' } }) }}>
                {urgent.length ? urgent.map((i) => (
                  <OverviewItem
                    wrap
                    key={String(i.skuId || i.skuCode)}
                    big={big}
                    date={i.status === 'OUT_OF_STOCK' ? 'Out now' : (coverText(i) === '—' ? '—' : `${coverText(i)} left`)}
                    person={i.vendorName || i.category || i.skuName}
                    title={i.skuName || i.skuCode}
                    sub={`${stockToken(i.status).label} · ${fmtNum(i.onHand)} ${unitOf(i)} on hand · reorder at ${fmtNum(i.reorderPoint)}${Number(i.suggestedOrderQty ?? i.suggestedProduceQty) > 0 ? ` · ${cfg.produce ? 'produce' : 'order'} ${fmtNum(i.suggestedOrderQty ?? i.suggestedProduceQty)}` : ''}`}
                    overdue={i.status === 'OUT_OF_STOCK'}
                    onClick={() => setOpenItem(i)}
                  />
                )) : (
                  <Typography sx={{ fontSize: 12.5, color: T.muted, p: 1 }}>
                    {items.length ? `Nothing to ${cfg.produce ? 'produce' : 'buy'} in this view — every item is above its reorder point.` : `No ${cfg.itemWord} tracked yet.`}
                  </Typography>
                )}
              </Box>
            </Box>
          )}
        </DashCard>

        <DashCard title="Stock movement calendar" onExpand={() => navigate(`${cfg.base}/calendar?month=${cal.year}-${String(cal.month + 1).padStart(2, '0')}`)} expandLabel="Open calendar"
          actions={<CalendarNav value={cal} onChange={setCal} showToday={false} sx={{ mx: 0, ml: 'auto' }} />}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <CalendarGrid value={cal} eventsOf={eventsOf} selectedDay={f.day} onDay={pickDay} />
            <Typography sx={{ fontSize: 11.5, color: T.text2, textAlign: 'center' }}>
              {monthTotals.inCount + monthTotals.outCount
                ? `This month: ${monthTotals.inCount} in (${fmtNum(monthTotals.inQty)}) · ${monthTotals.outCount} out (${fmtNum(monthTotals.outQty)}) — click a day to see it.`
                : 'No stock moved this month.'}
            </Typography>
          </Box>
        </DashCard>
      </Box>

      {/* ── All items ── */}
      <Box ref={tableRef} sx={{ scrollMarginTop: 12 }}>
        <DashCard
          title={cfg.tableTitle}
          expandable={false}
          actions={(
            <FilterBar chip={`${via} · ${view.length} ${view.length === 1 ? 'item' : 'items'}`} onClear={reset}>
              <MiniSelect
                label="Status"
                value={f.status}
                onChange={(v) => { setF({ ...f, status: v, group: '', kpi: '' }); setVia(v ? STATUS_VIA[v] : 'All items'); }}
                options={statusOptions}
              />
              <MiniSelect
                label="Category"
                value={f.category}
                onChange={(v) => { setF({ ...f, category: v }); setVia(v ? `Category ${v}` : 'All items'); }}
                options={[{ value: '', label: 'All categories' }, ...categories]}
                sx={{ maxWidth: 150 }}
              />
            </FilterBar>
          )}
        >
          <DashTable
            columns={columns.filter((c) => !c.hidden)}
            csvColumns={columns}
            rows={view}
            rowKey={(i) => String(i.skuId || i.skuCode)}
            onRowClick={setOpenItem}
            searchText={(i) => `${i.skuName} ${i.skuCode} ${i.category || ''} ${i.vendorName || ''}`}
            searchPlaceholder="Search item, code or category…"
            exportName={cfg.exportName}
            defaultSort={{ key: 'status', dir: 'asc' }}
            resetKey={JSON.stringify(f)}
            emptyText={items.length ? 'No items in this view.' : `No ${cfg.itemWord} tracked yet.`}
          />
        </DashCard>
      </Box>

      <ItemDrawer item={openItem} moves={moves} cfg={cfg} onClose={() => setOpenItem(null)} />
      <DayMovesDrawer
        day={openDay}
        moves={openDay != null ? (byDay.get(openDay) || moves.filter((m) => startOfDay(new Date(m.movementDate || m.createdAt).getTime()) === openDay)) : []}
        cfg={cfg}
        onOpenItem={(m) => { const it = itemsByKey.get(String(m.skuId || m.skuCode)); setOpenDay(null); if (it) setOpenItem(it); }}
        onClose={() => setOpenDay(null)}
      />
    </DashPage>
  );
};

export default StockImsDashboard;
