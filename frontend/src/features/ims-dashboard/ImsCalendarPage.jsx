/**
 * IMS → Calendar (full page) for Consumables & Packaging, Raw Material,
 * Finished Goods and Scrap — the Purchase Item Delivery Calendar / Dispatch
 * Calendar layout on each store's own data: header with the month's figures,
 * toolbar (month picker, Calendar | List, search, filters, Export PDF), legend,
 * the shared month grid and the day panel. Opened from the dashboard's calendar
 * card (⤢) on `?month=YYYY-MM`. Read-only — same data the dashboard loads.
 */
import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Popover, Skeleton,
  Stack, TextField, ToggleButton, ToggleButtonGroup, Typography, alpha,
} from '@mui/material';
import {
  ArrowLeft, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FileDown, LayoutGrid, List as ListIcon, Recycle, Search, X,
} from 'lucide-react';
import { enqueueSnackbar } from 'notistack';
import dayjs from 'dayjs';
import { useGetScrapImsBoardQuery, useGetStockImsBoardQuery } from '../../store/api/imsDashboardApi';
import { groupDayByParty } from '../../utils/dispatchCalendarGrouping';
import { O2D } from '../o2d-fms/o2dTheme';
import { CalendarLegend, CalendarMonthGrid } from '../planning/CalendarGrid';
import { monthGridDays } from '../planning/calendarGridUtils';
import { txnLabel } from '../ims/imsTheme';
import { MovementLedger } from '../ims/MovementLedger';
import { ledgerCol } from '../ims/ledgerColumns';
import { dispositionToken, locationToken } from '../scrap-ims/scrapImsMeta';
import { startOfDay } from '../o2d-dashboard/dashboardModel';
import {
  EMPTY_CAL_FILTER, IN_COLOR, JOBWORK_COLOR, OUT_COLOR, PLANT_COLOR, cutEvents, filterCalendarEvents, itemOptions, kindOptions,
  monthEvents, movementEvents, scrapMonthStats, stockMonthStats,
} from './imsCalendarEvents';
import { downloadImsCalendarPdf, previewImsCalendarPdf } from './imsCalendarPdf';
import { DayCutsDrawer, DayMovesDrawer } from './ImsDrawers';
import { IMS_CONFIG } from './imsDashboardConfig';

const NAVY = '#0b2545';
const BRAND = '#1d4ed8';
const BRAND_DK = '#1e3a8a';
const GRID = O2D.line;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const fieldSx = (w) => ({ width: w, flexShrink: 0, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' }, '& .MuiSelect-select': { whiteSpace: 'nowrap' } });

const SCRAP_CFG = { base: '/scrap-ims', title: 'Scrap', store: 'Scrap' };
const DISPOSITIONS = ['PENDING', 'DONE', 'JOB_WORK', 'REJECTED'];

const ImsCalendarPage = ({ module }) => {
  const scrap = module === 'scrap';
  const cfg = scrap ? SCRAP_CFG : IMS_CONFIG[module];
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Same board data as the dashboard — reused if it was loaded in the last 60 s.
  const stockQ = useGetStockImsBoardQuery(module, { skip: scrap, refetchOnMountOrArgChange: 60 });
  const scrapQ = useGetScrapImsBoardQuery(undefined, { skip: !scrap, refetchOnMountOrArgChange: 60 });
  const { data, isLoading, isError, refetch } = scrap ? scrapQ : stockQ;

  const [cursor, setCursor] = useState(() => {
    const asked = dayjs(`${searchParams.get('month') || ''}-01`);
    return asked.isValid() ? asked.startOf('month') : dayjs().startOf('month');
  });
  const [viewMode, setViewMode] = useState('calendar');
  const [f, setF] = useState(EMPTY_CAL_FILTER);
  const [pickerEl, setPickerEl] = useState(null);
  const [pickerYear, setPickerYear] = useState(dayjs().year());
  const [exportAnchor, setExportAnchor] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [dayOpen, setDayOpen] = useState(null);

  const allEvents = useMemo(() => {
    if (!data) return [];
    return scrap ? cutEvents(data.records) : movementEvents(data.movements, txnLabel);
  }, [data, scrap]);
  const kinds = useMemo(() => (scrap
    ? DISPOSITIONS.map((d) => ({ value: d, label: dispositionToken(d).label }))
    : kindOptions(allEvents, txnLabel)), [allEvents, scrap]);
  const items = useMemo(() => itemOptions(allEvents, { scrap }), [allEvents, scrap]);
  const shown = useMemo(() => filterCalendarEvents(allEvents, f, { scrap }), [allEvents, f, scrap]);
  const inMonth = useMemo(() => monthEvents(shown, cursor.year(), cursor.month()), [shown, cursor]);
  const groupedByDate = useMemo(() => {
    const m = new Map();
    inMonth.forEach((e) => { if (!m.has(e.dateKey)) m.set(e.dateKey, []); m.get(e.dateKey).push(e); });
    return new Map([...m.entries()].map(([k, list]) => [k, groupDayByParty(list)]));
  }, [inMonth]);
  const gridDays = useMemo(() => monthGridDays(cursor), [cursor]);
  const stats = useMemo(() => (scrap ? scrapMonthStats(inMonth) : stockMonthStats(inMonth)), [inMonth, scrap]);

  const dirOptions = scrap
    ? [{ value: 'plant', label: 'Plant (PLG01)' }, { value: 'jobwork', label: 'Job work (JW001)' }]
    : [{ value: 'in', label: 'Only coming in' }, { value: 'out', label: 'Only going out' }];
  const labelOf = (list, v, all) => (v ? list.find((o) => o.value === v)?.label || v : all);
  const dirLabel = labelOf(dirOptions, f.direction, scrap ? 'All locations' : 'In and out');
  const kindLabel = labelOf(kinds, f.kind, scrap ? 'All checks' : 'Everything');
  const itemLabel = labelOf(items, f.item, scrap ? 'All coils' : 'All items');
  const hasFilters = Boolean(f.direction || f.kind || f.item || f.search.trim());
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));

  const pdfTitle = `${cfg.title} Calendar`;
  const exportPayload = () => ({
    title: pdfTitle, store: scrap ? 'Scrap' : cfg.title, year: cursor.year(), month: cursor.month(), events: inMonth,
    filters: [['', dirLabel], ['', kindLabel], ['', itemLabel]], search: f.search.trim(),
    emptyCellText: scrap ? 'No cut' : 'No movement',
  });
  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const ok = await downloadImsCalendarPdf(exportPayload());
      if (ok) enqueueSnackbar('PDF downloaded.', { variant: 'success' });
    } finally { setDownloading(false); }
  };

  const today = dayjs();
  const headerStats = scrap ? [
    { k: 'Coil cuts', v: num(stats.cuts), c: O2D.ink },
    { k: 'Scrap kg', v: num(stats.scrapKg), c: '#b45309' },
    { k: 'Avg yield', v: stats.avgYield == null ? '—' : `${stats.avgYield}%`, c: '#0f7a2f' },
    { k: 'Not checked', v: num(stats.notChecked), c: stats.notChecked ? '#dc2626' : O2D.faint },
  ] : [
    { k: 'Movements', v: num(stats.movements), c: O2D.ink },
    { k: 'In qty', v: num(stats.inQty), c: IN_COLOR },
    { k: 'Out qty', v: num(stats.outQty), c: OUT_COLOR },
    { k: 'Net', v: `${stats.net >= 0 ? '+' : '−'}${num(Math.abs(stats.net))}`, c: stats.net >= 0 ? IN_COLOR : OUT_COLOR },
  ];

  const dayEvents = dayOpen != null ? inMonth.filter((e) => startOfDay(new Date(e.date).getTime()) === dayOpen) : [];
  const listRows = inMonth.map((e) => e.raw);

  return (
    <Box sx={{ p: { xs: 1, sm: 1.5 }, minHeight: '100vh', bgcolor: O2D.canvas }}>
      {/* ── Header ── */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mb: 1.25, px: 0.5 }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <IconButton size="small" aria-label={`Back to ${cfg.title} dashboard`} title={`Back to ${cfg.title} dashboard`} onClick={() => navigate(cfg.base)}
            sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
            <ArrowLeft size={17} />
          </IconButton>
          <Box sx={{ width: 38, height: 38, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: alpha(BRAND, 0.1), color: BRAND, border: `1px solid ${alpha(BRAND, 0.2)}` }}>
            {scrap ? <Recycle size={20} /> : <CalendarDays size={20} />}
          </Box>
          <Box>
            <Typography component="h1" sx={{ fontSize: { xs: '1.05rem', sm: '1.15rem' }, fontWeight: 800, lineHeight: 1.1, color: O2D.ink }}>{pdfTitle}</Typography>
            <Typography sx={{ color: 'text.secondary', fontSize: '0.76rem', display: { xs: 'none', sm: 'block' } }}>
              {scrap ? 'Every coil cut by date — where it was cut and the scrap it left.' : 'Every stock movement by date — what came in and what went out.'}
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={2.5} sx={{ pr: 0.5 }}>
          {headerStats.map((s, i) => (
            <Box key={s.k} sx={{ textAlign: 'right', display: { xs: i === 0 ? 'block' : 'none', sm: 'block' } }}>
              <Typography sx={{ fontSize: '1rem', fontWeight: 800, lineHeight: 1, color: s.c }}>{s.v}</Typography>
              <Typography sx={{ fontSize: '0.58rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{s.k}</Typography>
            </Box>
          ))}
        </Stack>
      </Stack>

      <Paper elevation={0} sx={{ borderRadius: '8px', overflow: 'hidden', border: `1px solid ${GRID}`, bgcolor: O2D.surface }}>
        {/* ── Toolbar ── */}
        <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ px: { xs: 1.25, sm: 1.5 }, py: 0.75, flexWrap: 'wrap', rowGap: 0.75, borderBottom: `1px solid ${GRID}` }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
            <IconButton size="small" aria-label="Previous month" onClick={() => setCursor((c) => c.subtract(1, 'month'))} sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
              <ChevronLeft size={17} />
            </IconButton>
            <Button onClick={(e) => { setPickerYear(cursor.year()); setPickerEl(e.currentTarget); }} endIcon={<ChevronDown size={15} />}
              sx={{ fontWeight: 800, fontSize: '0.88rem', minWidth: 124, flexShrink: 0, color: BRAND_DK, textTransform: 'none', '&:hover': { bgcolor: alpha(BRAND, 0.06) } }}>
              {cursor.format('MMMM YYYY')}
            </Button>
            <IconButton size="small" aria-label="Next month" onClick={() => setCursor((c) => c.add(1, 'month'))} sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
              <ChevronRight size={17} />
            </IconButton>
            <Popover open={Boolean(pickerEl)} anchorEl={pickerEl} onClose={() => setPickerEl(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} transformOrigin={{ vertical: 'top', horizontal: 'center' }}
              PaperProps={{ sx: { p: 1.5, borderRadius: '8px', width: 260, border: `1px solid ${GRID}` } }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <IconButton size="small" aria-label="Previous year" onClick={() => setPickerYear((y) => y - 1)} sx={{ color: BRAND }}><ChevronLeft size={18} /></IconButton>
                <Typography sx={{ fontWeight: 800, fontSize: '1rem', color: BRAND_DK }}>{pickerYear}</Typography>
                <IconButton size="small" aria-label="Next year" onClick={() => setPickerYear((y) => y + 1)} sx={{ color: BRAND }}><ChevronRight size={18} /></IconButton>
              </Stack>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 0.75 }}>
                {MONTHS.map((mLabel, i) => {
                  const active = cursor.year() === pickerYear && cursor.month() === i;
                  return (
                    <Button key={mLabel} size="small" variant={active ? 'contained' : 'text'}
                      onClick={() => { setCursor(dayjs().year(pickerYear).month(i).startOf('month')); setPickerEl(null); }}
                      sx={{ minWidth: 0, py: 0.6, fontWeight: 700, textTransform: 'none', color: active ? '#fff' : BRAND_DK, bgcolor: active ? BRAND : 'transparent', '&:hover': { bgcolor: active ? BRAND_DK : alpha(BRAND, 0.08) } }}>
                      {mLabel}
                    </Button>
                  );
                })}
              </Box>
            </Popover>
          </Stack>

          <ToggleButtonGroup size="small" exclusive value={viewMode} onChange={(_, v) => v && setViewMode(v)}
            sx={{ ml: 0.5, flexShrink: 0, '& .MuiToggleButton-root': { px: 1, py: 0.4, textTransform: 'none', fontWeight: 700, fontSize: '0.74rem', color: O2D.body, borderColor: GRID, '&.Mui-selected': { bgcolor: alpha(BRAND, 0.12), color: BRAND_DK, '&:hover': { bgcolor: alpha(BRAND, 0.18) } } } }}>
            <ToggleButton value="calendar"><LayoutGrid size={14} style={{ marginRight: 5 }} />Calendar</ToggleButton>
            <ToggleButton value="list"><ListIcon size={14} style={{ marginRight: 5 }} />List</ToggleButton>
          </ToggleButtonGroup>

          <Box sx={{ flex: 1 }} />

          <TextField size="small" value={f.search} onChange={(e) => set('search', e.target.value)}
            placeholder={scrap ? 'Search batch…' : 'Search item…'}
            sx={{ width: { xs: '100%', sm: 150 }, flexShrink: 1, minWidth: 110, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' } }}
            InputProps={{ startAdornment: <Search size={14} style={{ marginRight: 6 }} /> }} />
          <TextField select size="small" value={f.direction} onChange={(e) => set('direction', e.target.value)} inputProps={{ 'aria-label': scrap ? 'Location' : 'Direction' }}
            sx={fieldSx(scrap ? 132 : 118)} SelectProps={{ displayEmpty: true, renderValue: () => dirLabel }}>
            <MenuItem value="">{scrap ? 'All locations' : 'In and out'}</MenuItem>
            {dirOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" value={f.kind} onChange={(e) => set('kind', e.target.value)} inputProps={{ 'aria-label': scrap ? 'Checked' : 'What happened' }}
            sx={fieldSx(scrap ? 118 : 128)} SelectProps={{ displayEmpty: true, renderValue: () => kindLabel }}>
            <MenuItem value="">{scrap ? 'All checks' : 'Everything'}</MenuItem>
            {kinds.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" value={f.item} onChange={(e) => set('item', e.target.value)} inputProps={{ 'aria-label': scrap ? 'Coil' : 'Item' }}
            sx={fieldSx(124)} SelectProps={{ displayEmpty: true, renderValue: () => itemLabel, MenuProps: { PaperProps: { sx: { maxHeight: 360 } } } }}>
            <MenuItem value="">{scrap ? 'All coils' : 'All items'}</MenuItem>
            {items.map((o) => <MenuItem key={o.value} value={o.value} sx={{ whiteSpace: 'normal', maxWidth: 320 }}>{o.label}</MenuItem>)}
          </TextField>
          {hasFilters && (
            <Button size="small" variant="text" startIcon={<X size={14} />} onClick={() => setF(EMPTY_CAL_FILTER)}
              sx={{ height: 32, fontWeight: 700, textTransform: 'none', flexShrink: 0, minWidth: 0, px: 1 }}>
              Clear
            </Button>
          )}
          <Button size="small" variant="contained" disabled={downloading || !data}
            startIcon={downloading ? <CircularProgress size={13} color="inherit" /> : <Download size={15} />} endIcon={<ChevronDown size={13} />}
            onClick={(e) => setExportAnchor(e.currentTarget)}
            sx={{ height: 32, fontWeight: 800, whiteSpace: 'nowrap', textTransform: 'none', flexShrink: 0, borderRadius: '6px', px: 1.5, ml: 'auto' }}>
            {downloading ? 'Preparing…' : 'Export PDF'}
          </Button>
          <Menu anchorEl={exportAnchor} open={Boolean(exportAnchor)} onClose={() => setExportAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { mt: 0.5, minWidth: 268, borderRadius: '8px', border: `1px solid ${GRID}` } } }}>
            <Typography sx={{ px: 1.75, pt: 1, pb: 0.75, fontSize: '0.6rem', fontWeight: 800, color: O2D.faint, letterSpacing: '0.08em' }}>
              {cursor.format('MMMM YYYY').toUpperCase()} · {inMonth.length} {scrap ? 'CUT' : 'MOVEMENT'}{inMonth.length === 1 ? '' : 'S'}
            </Typography>
            <MenuItem onClick={() => { setExportAnchor(null); handleDownload(); }} sx={{ py: 0.9 }}>
              <ListItemIcon sx={{ minWidth: 30, color: BRAND }}><FileDown size={16} /></ListItemIcon>
              <ListItemText primary="Download PDF" secondary="Saves the file straight to your Downloads"
                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY }} secondaryTypographyProps={{ fontSize: '0.66rem', color: O2D.sub }} />
            </MenuItem>
            <MenuItem onClick={() => { setExportAnchor(null); previewImsCalendarPdf(exportPayload()); }} sx={{ py: 0.9 }}>
              <ListItemIcon sx={{ minWidth: 30, color: BRAND }}><Eye size={16} /></ListItemIcon>
              <ListItemText primary="Preview" secondary="Opens a tab — print or save from there"
                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY }} secondaryTypographyProps={{ fontSize: '0.66rem', color: O2D.sub }} />
            </MenuItem>
            {hasFilters && (
              <Typography sx={{ px: 1.75, pt: 0.5, pb: 1, fontSize: '0.64rem', color: O2D.sub, maxWidth: 268 }}>
                Filters applied: <b style={{ color: BRAND_DK }}>{[f.direction && dirLabel, f.kind && kindLabel, f.item && itemLabel, f.search.trim() && `“${f.search.trim()}”`].filter(Boolean).join(' · ')}</b>
              </Typography>
            )}
          </Menu>
        </Stack>

        <CalendarLegend
          types={scrap
            ? [{ label: 'Plant (PLG01)', color: PLANT_COLOR }, { label: 'Job work (JW001)', color: JOBWORK_COLOR }]
            : [{ label: 'Stock in', color: IN_COLOR }, { label: 'Stock out', color: OUT_COLOR }]}
          note={scrap ? 'One card = one location’s day · coils merged · total = scrap kg' : 'One card = one kind of movement in a day · items merged'}
        />

        {isLoading || (!data && !isError) ? (
          <Box sx={{ p: 2 }}><Skeleton variant="rounded" height={460} /></Box>
        ) : isError ? (
          <Alert severity="error" sx={{ m: 1.5 }} action={<Button color="inherit" size="small" onClick={refetch}>Try again</Button>}>
            The {cfg.title} data could not be loaded right now.
          </Alert>
        ) : viewMode === 'list' ? (
          <Box sx={{ p: { xs: 1, sm: 1.5 } }}>
            {scrap ? (
              <MovementLedger
                icon={Recycle} title={`Coil cuts · ${cursor.format('MMMM YYYY')}`} subtitle="Oldest first — every coil cut this month with the scrap it left."
                rows={listRows} inboundOf={() => true} rowKey={(r) => r._id} minWidth={980} testId="ims-calendar-list"
                onRowClick={(r) => navigate(`/scrap-ims/record/${r._id}`)}
                emptyTitle="No coils cut this month" emptyHint="Pick another month or clear the filters."
                columns={[
                  { key: 'date', label: 'Date', render: (r) => <Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color: O2D.ink, whiteSpace: 'nowrap' }}>{dayjs(r.scrapDate).format('DD MMM YYYY')}</Typography> },
                  { key: 'batch', label: 'Batch / Coil', sx: { minWidth: 180 }, render: (r) => (<Box><Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color: O2D.ink }}>{r.batchNo || '—'}</Typography><Typography sx={{ fontSize: '0.68rem', color: O2D.sub }}>{r.coilSkuName || r.coilSkuCode}</Typography></Box>) },
                  { key: 'where', label: 'Where', render: (r) => { const t = locationToken(r.location); return <Chip size="small" label={t.short} sx={{ height: 22, fontWeight: 700, fontSize: '0.68rem', bgcolor: t.bg, color: t.color, border: `1px solid ${t.border}` }} />; } },
                  { key: 'coil', label: 'Coil', align: 'right', render: (r) => `${num(r.coilWeightKg)} kg` },
                  { key: 'circles', label: 'Circles', align: 'right', render: (r) => `${num(r.circlesWeightKg)} kg` },
                  { key: 'scrap', label: 'Scrap', align: 'right', render: (r) => <Typography sx={{ fontSize: '0.84rem', fontWeight: 800, color: '#b45309' }}>{num(r.scrapKg)} kg</Typography> },
                  { key: 'yield', label: 'Yield', align: 'right', render: (r) => (r.yieldRatioPct == null ? '—' : `${r.yieldRatioPct}%`) },
                  { key: 'checked', label: 'Checked?', render: (r) => { const t = dispositionToken(r.disposition); return <Chip size="small" label={t.label} sx={{ height: 22, fontWeight: 700, fontSize: '0.68rem', bgcolor: t.bg, color: t.color, border: `1px solid ${t.border}` }} />; } },
                ]}
              />
            ) : (
              <MovementLedger
                title={`Movements · ${cursor.format('MMMM YYYY')}`} subtitle="Oldest first — every item in or out this month, with the balance it left."
                inCount={inMonth.filter((e) => e.eventType === 'in').length} outCount={inMonth.filter((e) => e.eventType === 'out').length}
                rows={listRows} testId="ims-calendar-list"
                onRowClick={(m) => m.skuId && navigate(`${cfg.base}/item/${m.skuId}`)}
                emptyTitle="No stock moved this month" emptyHint="Pick another month or clear the filters."
                columns={[ledgerCol.date(), ledgerCol.moveNo(), ledgerCol.item(), ledgerCol.what(), ledgerCol.change(), ledgerCol.balance(), ledgerCol.reference(), ledgerCol.by()]}
              />
            )}
          </Box>
        ) : (
          <CalendarMonthGrid
            gridDays={gridDays} cursor={cursor} today={today} groupedByDate={groupedByDate} weekCols="repeat(7, 1fr)"
            metaOf={(g) => ({ color: { in: IN_COLOR, out: OUT_COLOR, plant: PLANT_COLOR, jobwork: JOBWORK_COLOR }[g.eventType] || BRAND })}
            tagOf={(g) => ({ in: 'IN', out: 'OUT', plant: 'PLANT', jobwork: 'JW' }[g.eventType] || '')}
            totalSuffix={scrap ? ' kg' : ''}
            partyLabel={(n) => n}
            moreNoun={scrap ? ['location', 'locations'] : ['kind', 'kinds']}
            cardTitle={(g) => `${g.partyName} · ${g.orderCount} ${scrap ? 'cut' : 'movement'}${g.orderCount > 1 ? 's' : ''} · ${num(g.totalQty)}${scrap ? ' kg scrap' : ''}`}
            onOpenDay={(key) => setDayOpen(dayjs(key).startOf('day').valueOf())}
          />
        )}
      </Paper>

      {scrap ? (
        <DayCutsDrawer day={dayOpen} records={dayEvents.map((e) => e.raw)} onClose={() => setDayOpen(null)} />
      ) : (
        <DayMovesDrawer
          day={dayOpen} moves={dayEvents.map((e) => e.raw)} cfg={cfg}
          onOpenItem={(m) => { setDayOpen(null); if (m.skuId) navigate(`${cfg.base}/item/${m.skuId}`); }}
          onClose={() => setDayOpen(null)}
        />
      )}
    </Box>
  );
};

export default ImsCalendarPage;
