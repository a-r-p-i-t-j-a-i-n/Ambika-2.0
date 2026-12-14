/**
 * Scrap dashboard — the O2D / Purchase Dashboard layout on Scrap's own data:
 * every coil cut (batch) with its scrap, yield, where it was cut and whether it
 * was checked, plus the scrap stock and Scrap In / Scrap Out.
 *
 *   KPI strip → Scrap check status (donut) | Scrap analysis (bars)
 *            → Quick Overview (latest cuts) | Coil cut calendar
 *            → every cut.
 *
 * Refreshes by itself after a coil cut, Scrap In / Scrap Out or a stock
 * correction (they clear its cache tags), every minute, and with Refresh.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import DashSkeleton from '../o2d-dashboard/components/DashSkeleton';
import {
  ClipboardCheck, Factory, Gauge, Hourglass, Layers, Recycle, RefreshCw, Scissors, TrendingDown, Truck, Warehouse,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetScrapImsBoardQuery } from '../../store/api/imsDashboardApi';
import { clock, STAGE_TIMES } from '../o2d-dashboard/dashboardModel';
import { SKU_COLORS, STAT_BG, T, WIDE } from '../o2d-dashboard/dashTheme';
import { fmtDate, fmtDateShort, fmtDateTime, fmtNum } from '../o2d-dashboard/format';
import {
  Bars, DashCard, DashHeader, DashPage, Donut, FilterBar, GhostButton, Insights, KpiTile, MiniDate, MiniSelect,
  OverviewItem, SplitRow, StatBox,
} from '../o2d-dashboard/components/DashUi';
import DashTable from '../o2d-dashboard/components/DashTable';
import TileStrip from '../o2d-dashboard/components/TileStrip';
import { CalendarGrid, CalendarNav } from '../o2d-dashboard/components/MonthCalendar';
import { dispositionToken, DISPOSITION_TOKENS, LOCATION_TOKENS, locationToken } from '../scrap-ims/scrapImsMeta';
import {
  coilOptions, EMPTY_SCRAP_FILTER, filterRecords, isCut, monthCuts, pctOf, SCRAP_MEASURES, scrapBars, scrapInsights,
  scrapKpis, scrapSplit,
} from './imsDashboardModel';
import { DayCutsDrawer } from './ImsDrawers';

const DISPOSITIONS = ['PENDING', 'DONE', 'JOB_WORK', 'REJECTED'];
const DISP_SUB = {
  PENDING: 'not physically verified — still in coil stock',
  DONE: 'weighed and accounted for in-house',
  JOB_WORK: 'stayed with the job worker',
  REJECTED: 'verification failed',
};
const FLAG_VIA = { inHouse: 'In-house (PLG01)', jobWork: 'Job work (JW001)', pending: 'Not checked', lowYield: 'Low yield (< 74%)', uncut: 'Recorded, not cut' };
const kg = (n) => `${fmtNum(n)} kg`;

const Chip = ({ color, bg, children }) => (
  <Box component="span" sx={{ fontSize: 11.5, fontWeight: 700, color, bgcolor: bg, px: 1, py: '3px', borderRadius: '6px', whiteSpace: 'nowrap' }}>
    {children}
  </Box>
);

const ScrapImsBoard = () => {
  const navigate = useNavigate();
  const { data, isLoading, isError, isFetching, refetch } = useGetScrapImsBoardQuery(undefined, {
    // Re-opening within 60 s shows the cached board instead of re-reading everything.
    pollingInterval: 60000, skipPollingIfUnfocused: true, refetchOnMountOrArgChange: 60, refetchOnFocus: true,
  });
  const now = useMemo(() => (data ? clock() : 0), [data]);
  const records = useMemo(() => data?.records || [], [data]);
  const moves = useMemo(() => data?.movements || [], [data]);

  const [f, setF] = useState(EMPTY_SCRAP_FILTER);
  const [via, setVia] = useState('All cuts');
  const [bar, setBar] = useState({ mode: 'coil', time: 'all', from: '', to: '', location: '', coil: '' });
  const [cal, setCal] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });
  const [openDay, setOpenDay] = useState(null);
  const tableRef = useRef(null);

  const kpis = useMemo(() => scrapKpis(records, data?.stock, moves), [records, data, moves]);
  const view = useMemo(() => filterRecords(records, f), [records, f]);
  const viewAnyDisp = useMemo(() => filterRecords(records, { ...f, disposition: '' }), [records, f]);
  const split = useMemo(() => scrapSplit(viewAnyDisp), [viewAnyDisp]);
  const insights = useMemo(() => scrapInsights(viewAnyDisp, scrapKpis(viewAnyDisp, data?.stock, moves)), [viewAnyDisp, data, moves]);
  const barRecords = useMemo(() => filterRecords(records, { ...f, coil: '', location: bar.location || f.location }), [records, f, bar.location]);
  const bars = useMemo(() => scrapBars(barRecords, bar, now), [barRecords, bar, now]);
  const latest = useMemo(() => [...view].sort((a, b) => new Date(b.scrapDate) - new Date(a.scrapDate)).slice(0, 14), [view]);
  const coils = useMemo(() => coilOptions(records), [records]);
  const byDay = useMemo(() => monthCuts(records, cal.year, cal.month), [records, cal]);
  const sno = useMemo(() => new Map(records.map((r, i) => [r._id, i + 1])), [records]);

  const scrollToList = () => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const apply = (next, label) => { setF(next); setVia(label); scrollToList(); };
  const reset = () => { setF(EMPTY_SCRAP_FILTER); setVia('All cuts'); };
  const toggleDisp = (d) => {
    const on = f.disposition === d && !f.kpi;
    apply({ ...f, disposition: on ? '' : d, kpi: '' }, on ? 'All cuts' : dispositionToken(d).label);
  };
  const toggleFlag = (k) => {
    const on = f.kpi === k;
    apply({ ...f, kpi: on ? '' : k, disposition: '' }, on ? 'All cuts' : FLAG_VIA[k]);
  };
  const toggleBar = (key) => {
    if (bar.mode === 'month') {
      const [y, m] = key.split('-').map(Number);
      setCal({ year: y, month: m - 1 });
      return;
    }
    const on = f.coil === key;
    const b = bars.find((x) => x.key === key);
    apply({ ...f, coil: on ? '' : key }, on ? 'All cuts' : `Coil ${b?.name || key}`);
  };
  const pickDay = (ts) => {
    const on = f.day === ts;
    setF({ ...f, day: on ? null : ts });
    setVia(on ? 'All cuts' : `Cut ${fmtDateShort(ts)}`);
    if (!on) setOpenDay(ts);
  };

  const header = (
    <DashHeader title="Scrap" subtitle={`Scrap IMS · coil cuts & scrap stock${data ? ` · updated ${fmtDateTime(data.loadedAt)}` : ''}`}>
      <GhostButton onClick={refetch}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <RefreshCw size={14} />
          {isFetching ? 'Refreshing…' : 'Refresh'}
        </Box>
      </GhostButton>
      {[
        { label: 'Scrap In', path: '/scrap-ims/scrap-in' },
        { label: 'Scrap Out', path: '/scrap-ims/scrap-out' },
        { label: 'Movements', path: '/scrap-ims/movements', primary: true },
      ].map((a) => (
        <Button key={a.label} size="small" variant={a.primary ? 'contained' : 'outlined'} disableElevation onClick={() => navigate(a.path)}
          sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px', fontSize: 12.5 }}>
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
          The Scrap dashboard could not be loaded right now.
        </Alert>
      </DashPage>
    );
  }

  const columns = [
    { key: 'sno', label: 'S.No.', width: 64, sortValue: (r) => sno.get(r._id), render: (r) => <Typography sx={{ fontSize: 13, color: T.muted }}>{sno.get(r._id)}</Typography>, csv: (r) => sno.get(r._id) },
    { key: 'date', label: 'Date', sortValue: (r) => new Date(r.scrapDate).getTime(), render: (r) => fmtDateShort(r.scrapDate), csv: (r) => fmtDate(r.scrapDate) },
    {
      key: 'batch', label: 'Batch / Coil', sortValue: (r) => r.batchNo || '',
      render: (r) => (
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: T.text, whiteSpace: 'nowrap' }}>{r.batchNo || '—'}</Typography>
          <Typography sx={{ fontSize: 12, color: T.text2 }}>{r.coilSkuName || r.coilSkuCode || '—'}</Typography>
        </Box>
      ),
      csv: (r) => r.batchNo,
    },
    { key: 'coil', label: 'Coil', hidden: true, csv: (r) => r.coilSkuCode },
    { key: 'conv', label: 'Cut no.', hidden: true, csv: (r) => r.conversionNumber || '' },
    { key: 'loc', label: 'Where', sortValue: (r) => r.location, render: (r) => { const t = locationToken(r.location); return <Chip color={t.color} bg={t.bg}>{t.short}</Chip>; }, csv: (r) => locationToken(r.location).label },
    { key: 'coilKg', label: 'Coil', align: 'right', sortValue: (r) => Number(r.coilWeightKg) || 0, render: (r) => kg(r.coilWeightKg), csv: (r) => r.coilWeightKg },
    { key: 'circKg', label: 'Circles', align: 'right', sortValue: (r) => Number(r.circlesWeightKg) || 0, render: (r) => (isCut(r) ? kg(r.circlesWeightKg) : '—'), csv: (r) => r.circlesWeightKg ?? '' },
    { key: 'scrapKg', label: 'Scrap', align: 'right', sortValue: (r) => Number(r.scrapKg) || 0, render: (r) => (isCut(r) ? kg(r.scrapKg) : '—'), csv: (r) => r.scrapKg ?? '' },
    { key: 'yield', label: 'Yield', align: 'right', sortValue: (r) => (r.yieldRatioPct == null ? null : Number(r.yieldRatioPct)), render: (r) => (r.yieldRatioPct == null ? '—' : `${r.yieldRatioPct}%`), csv: (r) => r.yieldRatioPct ?? '' },
    {
      key: 'disp', label: 'Checked?', sortValue: (r) => DISPOSITIONS.indexOf(r.disposition),
      render: (r) => (isCut(r) ? <Chip color={dispositionToken(r.disposition).color} bg={dispositionToken(r.disposition).bg}>{dispositionToken(r.disposition).label}</Chip> : <Chip color={T.text2} bg={T.surface3}>Not cut</Chip>),
      csv: (r) => (isCut(r) ? dispositionToken(r.disposition).label : 'Not cut'),
    },
  ];

  const dispRows = DISPOSITIONS
    .filter((d) => d !== 'REJECTED' || split.REJECTED)
    .map((d) => ({ d, title: `${split[d]} ${dispositionToken(d).label.toLowerCase()}`, sub: DISP_SUB[d], n: split[d] }));

  const eventsOf = (ts) => {
    const list = byDay.get(ts);
    if (!list) return [];
    const cut = list.filter(isCut);
    const pending = cut.filter((r) => r.disposition === 'PENDING').length;
    const kgSum = cut.reduce((a, r) => a + (Number(r.scrapKg) || 0), 0);
    // Short chips, so they fit a day cell (full wording in the tooltip): the
    // scrap kg, then how many cuts — or how many still wait for their check.
    const cuts = `${cut.length} ${cut.length === 1 ? 'cut' : 'cuts'}`;
    const detail = `${cuts} · ${fmtNum(kgSum)} kg scrap${pending ? ` · ${pending} not checked yet` : ''}`;
    const uncut = list.length - cut.length;
    return [
      cut.length ? { key: 'kg', label: `${fmtNum(kgSum)} kg`, title: detail, fg: '#b45309', bg: '#fef3c7' } : null,
      cut.length ? (pending
        ? { key: 'check', label: `${pending} to check`, title: detail, fg: DISPOSITION_TOKENS.PENDING.color, bg: '#fff7ed' }
        : { key: 'cuts', label: cuts, title: detail, fg: T.text2, bg: T.surface3 }) : null,
      uncut ? { key: 'uncut', label: `${uncut} uncut`, title: `${uncut} coil${uncut === 1 ? '' : 's'} recorded, not cut yet`, fg: T.text2, bg: T.surface3 } : null,
    ].filter(Boolean);
  };
  const monthList = [...byDay.values()].flat().filter(isCut);

  return (
    <DashPage>
      {header}

      {data.stockMessage && (
        <Alert severity="warning" sx={{ py: 0.25 }}>
          {`Scrap stock and Scrap In / Out are not available — ${String(data.stockMessage).trim().replace(/[.\s]*$/, '.')} The coil cuts below are complete.`}
        </Alert>
      )}
      {data.recordsCapped && (
        <Alert severity="info" sx={{ py: 0.25 }}>Only the latest 10,000 cut records are counted here. Cut History has the full list.</Alert>
      )}

      <TileStrip>
        <KpiTile tone="blue" icon={Layers} value={fmtNum(kpis.batches)} label="Coil Cuts"
          active={via === 'Coil Cuts'} onClick={() => { setF(EMPTY_SCRAP_FILTER); setVia('Coil Cuts'); scrollToList(); }} />
        <KpiTile tone="amber" icon={Recycle} value={kg(kpis.scrapKg)} label="Scrap Generated"
          active={via === 'Scrap Generated'} onClick={() => { setF(EMPTY_SCRAP_FILTER); setVia('Scrap Generated'); scrollToList(); }} />
        <KpiTile tone="teal" icon={Warehouse} value={data.stock ? kg(kpis.stockKg) : '—'} label="Scrap In Stock"
          onClick={() => navigate('/scrap-ims/movements')} />
        <KpiTile tone="green" icon={Factory} value={kg(kpis.inHouseKg)} label={LOCATION_TOKENS.PLG01.label}
          active={f.kpi === 'inHouse'} onClick={() => toggleFlag('inHouse')} />
        <KpiTile tone="violet" icon={Truck} value={kg(kpis.jobWorkKg)} label={LOCATION_TOKENS.JW001.label}
          active={f.kpi === 'jobWork'} onClick={() => toggleFlag('jobWork')} />
        <KpiTile tone="orange" icon={Hourglass} value={fmtNum(kpis.pending)} label="Not Checked"
          active={f.disposition === 'PENDING'} onClick={() => toggleDisp('PENDING')} />
        <KpiTile tone="green" icon={ClipboardCheck} value={fmtNum(kpis.verified)} label="Verified"
          active={f.disposition === 'DONE'} onClick={() => toggleDisp('DONE')} />
        <KpiTile tone="fuchsia" icon={Gauge} value={kpis.avgYield == null ? '—' : `${kpis.avgYield}%`} label="Average Yield"
          active={via === 'Average Yield'} onClick={() => { setF(EMPTY_SCRAP_FILTER); setVia('Average Yield'); scrollToList(); }} />
        <KpiTile tone="red" icon={TrendingDown} value={fmtNum(records.filter((r) => isCut(r) && r.yieldRatioPct != null && Number(r.yieldRatioPct) < 74).length)} label="Low Yield Cuts"
          active={f.kpi === 'lowYield'} onClick={() => toggleFlag('lowYield')} />
        <KpiTile tone="blue" icon={Scissors} value={fmtNum(kpis.uncut)} label="Recorded, Not Cut"
          active={f.kpi === 'uncut'} onClick={() => toggleFlag('uncut')} />
      </TileStrip>

      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.6fr)' } }}>
        <DashCard title="Scrap check status">
          {(big) => (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, justifyContent: 'space-between' }}>
              <Box sx={{ display: 'grid', gap: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1.05fr) minmax(0,1fr)' } }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  {dispRows.map((d) => (
                    <SplitRow
                      key={d.d}
                      big={big}
                      color={dispositionToken(d.d).color}
                      title={d.title}
                      sub={d.sub}
                      share={`${pctOf(d.n, split.total)}% of cuts`}
                      active={f.disposition === d.d}
                      onClick={() => toggleDisp(d.d)}
                    />
                  ))}
                </Box>
                <Donut
                  size={big ? 300 : 190}
                  centerLabel="Not checked"
                  centerValue={`${pctOf(split.PENDING, split.total)}%`}
                  highlight={f.disposition ? [f.disposition] : undefined}
                  onSegment={toggleDisp}
                  segments={DISPOSITIONS.map((d) => ({ key: d, label: dispositionToken(d).label, color: dispositionToken(d).color, value: split[d] }))}
                />
              </Box>
              <Insights
                big={big}
                lines={split.total ? insights : [records.length
                  ? 'No cuts in this view. Clear the filter or pick another tile.'
                  : 'No coils have been cut yet — cut one in Raw Material and its scrap appears here.']}
              />
            </Box>
          )}
        </DashCard>

        <DashCard
          title="Scrap analysis"
          actions={(
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', justifyContent: 'flex-end', ml: 'auto' }}>
              <MiniSelect label="Measure" value={bar.mode} onChange={(v) => setBar((s) => ({ ...s, mode: v }))} options={SCRAP_MEASURES} />
              <MiniSelect label="Time" value={bar.time} onChange={(v) => setBar((s) => ({ ...s, time: v }))} options={STAGE_TIMES} />
              {bar.time === 'custom' && (
                <>
                  <MiniDate label="From" value={bar.from} onChange={(v) => setBar((s) => ({ ...s, from: v }))} />
                  <MiniDate label="To" value={bar.to} onChange={(v) => setBar((s) => ({ ...s, to: v }))} />
                </>
              )}
              <MiniSelect label="Where" value={bar.location} onChange={(v) => setBar((s) => ({ ...s, location: v }))}
                options={[{ value: '', label: 'All locations' }, ...Object.entries(LOCATION_TOKENS).map(([value, t]) => ({ value, label: t.label }))]} />
              <MiniSelect label="Coil" value={bar.coil} onChange={(v) => setBar((s) => ({ ...s, coil: v }))}
                options={[{ value: '', label: 'All coils' }, ...coils]} sx={{ maxWidth: 160 }} />
            </Box>
          )}
        >
          {(big) => (
            <Bars
              bars={bars}
              colors={bar.coil ? [SKU_COLORS[0]] : SKU_COLORS}
              height={big ? '46vh' : 330}
              selected={bar.mode === 'month' || bar.coil ? `${cal.year}-${String(cal.month + 1).padStart(2, '0')}` : f.coil}
              onSelect={bar.coil ? (key) => { const [y, m] = key.split('-').map(Number); setCal({ year: y, month: m - 1 }); } : toggleBar}
              format={bar.mode === 'yield' ? (v) => `${v}%` : (v) => kg(v)}
              labelLines={0}
              emptyText={barRecords.length
                ? `No ${bar.coil ? 'cuts of this coil' : 'coils cut'} in this period.${bar.time === 'all' ? '' : ' Choose "All time" to look further back.'}`
                : 'No cuts in this view.'}
            />
          )}
        </DashCard>
      </Box>

      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: '1fr 1fr' } }}>
        <DashCard title="Quick Overview" sx={{ [WIDE]: { contain: 'size' } }}>
          {(big) => (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, minHeight: 0, flex: 1 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0,1fr))' }, gap: 0.75 }}>
                <StatBox big={big} label="Total cuts" value={kpis.batches} bg={STAT_BG.blue} active={via === 'Coil Cuts'}
                  onClick={() => { setF(EMPTY_SCRAP_FILTER); setVia('Coil Cuts'); scrollToList(); }} />
                <StatBox big={big} label="Verified" value={kpis.verified} bg={STAT_BG.green} active={f.disposition === 'DONE'} onClick={() => toggleDisp('DONE')} />
                <StatBox big={big} label="Not checked" value={kpis.pending} bg={STAT_BG.amber} active={f.disposition === 'PENDING'} onClick={() => toggleDisp('PENDING')} />
                <StatBox big={big} label="Job work" value={kpis.jobWork} bg={STAT_BG.grey} active={f.disposition === 'JOB_WORK'} onClick={() => toggleDisp('JOB_WORK')} />
              </Box>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: T.text2, letterSpacing: '0.04em', textTransform: 'uppercase', px: 0.75 }}>
                Latest cuts
              </Typography>
              <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 0.25, ...(big ? {} : { maxHeight: 320, [WIDE]: { maxHeight: 'none' } }) }}>
                {latest.length ? latest.map((r) => (
                  <OverviewItem
                    wrap
                    key={r._id}
                    big={big}
                    date={fmtDateShort(r.scrapDate)}
                    person={locationToken(r.location).short}
                    title={`${r.coilSkuName || r.coilSkuCode || '—'} · ${r.batchNo || '—'}`}
                    sub={isCut(r)
                      ? `${kg(r.scrapKg)} scrap · yield ${r.yieldRatioPct ?? '—'}% · ${locationToken(r.location).short} · ${dispositionToken(r.disposition).label}`
                      : `Recorded, not cut · ${kg(r.coilWeightKg)} coil · ${locationToken(r.location).short}`}
                    overdue={isCut(r) && r.disposition === 'PENDING'}
                    done={isCut(r) && r.disposition === 'DONE'}
                    onClick={() => navigate(`/scrap-ims/record/${r._id}`)}
                  />
                )) : <Typography sx={{ fontSize: 12.5, color: T.muted, p: 1 }}>No cuts in this view.</Typography>}
              </Box>
            </Box>
          )}
        </DashCard>

        <DashCard title="Coil cut calendar" onExpand={() => navigate(`/scrap-ims/calendar?month=${cal.year}-${String(cal.month + 1).padStart(2, '0')}`)} expandLabel="Open calendar"
          actions={<CalendarNav value={cal} onChange={setCal} showToday={false} sx={{ mx: 0, ml: 'auto' }} />}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <CalendarGrid value={cal} eventsOf={eventsOf} selectedDay={f.day} onDay={pickDay} />
            <Typography sx={{ fontSize: 11.5, color: T.text2, textAlign: 'center' }}>
              {monthList.length
                ? `This month: ${monthList.length} cuts · ${kg(monthList.reduce((a, r) => a + (Number(r.scrapKg) || 0), 0))} scrap — click a day to see it.`
                : 'No coils cut this month.'}
            </Typography>
          </Box>
        </DashCard>
      </Box>

      <Box ref={tableRef} sx={{ scrollMarginTop: 12 }}>
        <DashCard
          title="All cuts"
          expandable={false}
          actions={(
            <FilterBar chip={`${via} · ${view.length} ${view.length === 1 ? 'cut' : 'cuts'}`} onClear={reset}>
              <MiniSelect
                label="Checked"
                value={f.disposition}
                onChange={(v) => { setF({ ...f, disposition: v, kpi: '' }); setVia(v ? dispositionToken(v).label : 'All cuts'); }}
                options={[{ value: '', label: 'All checks' }, ...DISPOSITIONS.map((d) => ({ value: d, label: dispositionToken(d).label }))]}
              />
              <MiniSelect
                label="Where"
                value={f.location}
                onChange={(v) => { setF({ ...f, location: v }); setVia(v ? locationToken(v).label : 'All cuts'); }}
                options={[{ value: '', label: 'All locations' }, ...Object.entries(LOCATION_TOKENS).map(([value, t]) => ({ value, label: t.label }))]}
              />
              <MiniSelect
                label="Coil"
                value={f.coil}
                onChange={(v) => { setF({ ...f, coil: v }); setVia(v ? `Coil ${coils.find((c) => c.value === v)?.label || v}` : 'All cuts'); }}
                options={[{ value: '', label: 'All coils' }, ...coils]}
                sx={{ maxWidth: 150 }}
              />
            </FilterBar>
          )}
        >
          <DashTable
            columns={columns.filter((c) => !c.hidden)}
            csvColumns={columns}
            rows={view}
            rowKey={(r) => r._id}
            onRowClick={(r) => navigate(`/scrap-ims/record/${r._id}`)}
            searchText={(r) => `${r.batchNo} ${r.coilSkuCode} ${r.coilSkuName} ${r.conversionNumber || ''} ${r.location}`}
            searchPlaceholder="Search batch, coil or cut no.…"
            exportName="scrap-cuts"
            defaultSort={{ key: 'date', dir: 'desc' }}
            resetKey={JSON.stringify(f)}
            emptyText={records.length ? 'No cuts in this view.' : 'No coils cut yet.'}
          />
        </DashCard>
      </Box>

      <DayCutsDrawer day={openDay} records={openDay != null ? (byDay.get(openDay) || []) : []} onClose={() => setOpenDay(null)} />
    </DashPage>
  );
};

export default ScrapImsBoard;
