/**
 * Purchase → Item Delivery Calendar (full page) — the Dispatch Calendar page
 * (planning/DispatchCalendar.jsx) on Purchase Dashboard data: the same header
 * with month figures, the same toolbar (month picker, Calendar | List, search,
 * filters, Export PDF), the same legend line and the same month grid (shared
 * CalendarMonthGrid). Opened from the Purchase Dashboard's calendar card (⤢),
 * on `?month=YYYY-MM`. Read-only.
 *
 * One card = one vendor's day per status: Scheduled (released PO lines still to
 * receive, on the expected delivery date) or Delivered (fully received, on the
 * GRN date), items merged.
 */
import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Popover, Skeleton,
  Stack, TextField, ToggleButton, ToggleButtonGroup, Typography, alpha,
} from '@mui/material';
import {
  ArrowLeft, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FileDown, LayoutGrid, List as ListIcon, Search, X,
} from 'lucide-react';
import { enqueueSnackbar } from 'notistack';
import dayjs from 'dayjs';
import { useGetPurchaseDashboardDataQuery } from '../../store/api/purchaseDashboardApi';
import { groupDayByParty } from '../../utils/dispatchCalendarGrouping';
import { O2D } from '../o2d-fms/o2dTheme';
import { CalendarLegend, CalendarMonthGrid } from '../planning/CalendarGrid';
import { monthGridDays } from '../planning/calendarGridUtils';
import { fmtDate } from '../o2d-dashboard/format';
import { startOfDay } from '../o2d-dashboard/dashboardModel';
import {
  buildDeliveryEvents, buildPurchaseBoard, deliveryItemOptions, deliveryVendorOptions, filterDeliveryEvents, monthEventsByDay,
} from './purchaseDashboardModel';
import { DELIVERED_COLOR, downloadDeliveryPdf, previewDeliveryPdf, toCalendarEvents } from './deliveryCalendarPdf';
import { DeliveryList } from './ItemDeliveryCalendar';
import { ItemDayDrawer } from './PurchaseDrawers';

// The Dispatch Calendar's colours.
const NAVY = '#0b2545';
const BRAND = '#1d4ed8';
const BRAND_DK = '#1e3a8a';
const GRID = O2D.line;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS_LABEL = { SCHEDULED: 'Scheduled', DELIVERED: 'Delivered' };
const num = (n) => Number(n || 0).toLocaleString('en-IN');

const ItemDeliveryCalendarPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { data, isLoading, isError, error, refetch } = useGetPurchaseDashboardDataQuery(undefined, { refetchOnMountOrArgChange: 30 });

  const [cursor, setCursor] = useState(() => {
    const asked = dayjs(`${searchParams.get('month') || ''}-01`);
    return asked.isValid() ? asked.startOf('month') : dayjs().startOf('month');
  });
  const [viewMode, setViewMode] = useState('calendar');
  const [statusFilter, setStatusFilter] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [search, setSearch] = useState('');
  const [pickerEl, setPickerEl] = useState(null);
  const [pickerYear, setPickerYear] = useState(dayjs().year());
  const [exportAnchor, setExportAnchor] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [dayOpen, setDayOpen] = useState(null);

  const openPicker = (e) => { setPickerYear(cursor.year()); setPickerEl(e.currentTarget); };
  const pickMonth = (mIdx) => { setCursor(dayjs().year(pickerYear).month(mIdx).startOf('month')); setPickerEl(null); };

  const allEvents = useMemo(() => (data ? buildDeliveryEvents(data) : []), [data]);
  const indentsById = useMemo(() => new Map((data ? buildPurchaseBoard(data).rows : []).map((r) => [r.id, r])), [data]);
  const items = useMemo(() => deliveryItemOptions(allEvents), [allEvents]);
  const vendors = useMemo(() => deliveryVendorOptions(allEvents), [allEvents]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return filterDeliveryEvents(allEvents, { status: statusFilter, item: itemFilter, vendor: vendorFilter })
      .filter((e) => !q || `${e.item} ${e.sku} ${e.vendor} ${e.poNumber}`.toLowerCase().includes(q));
  }, [allEvents, statusFilter, itemFilter, vendorFilter, search]);
  const byDay = useMemo(() => monthEventsByDay(shown, cursor.year(), cursor.month()), [shown, cursor]);
  const monthList = useMemo(() => [...byDay.values()].flat()
    .sort((a, b) => new Date(a.date) - new Date(b.date) || a.vendor.localeCompare(b.vendor)), [byDay]);
  const groupedByDate = useMemo(() => {
    const m = new Map();
    toCalendarEvents(shown).forEach((e) => { if (!m.has(e.dateKey)) m.set(e.dateKey, []); m.get(e.dateKey).push(e); });
    return new Map([...m.entries()].map(([k, list]) => [k, groupDayByParty(list)]));
  }, [shown]);
  const gridDays = useMemo(() => monthGridDays(cursor), [cursor]);

  // This-month roll-up for the header (as the Dispatch page's).
  const monthStats = useMemo(() => {
    const today = dayjs().startOf('day').valueOf();
    const scheduled = monthList.filter((e) => e.status === 'SCHEDULED');
    return {
      entries: monthList.length,
      scheduled: scheduled.reduce((s, e) => s + e.qty, 0),
      delivered: monthList.filter((e) => e.status === 'DELIVERED').reduce((s, e) => s + e.qty, 0),
      pastDue: scheduled.filter((e) => startOfDay(new Date(e.date).getTime()) < today).length,
    };
  }, [monthList]);

  const itemLabel = items.find((o) => o.value === itemFilter)?.label;
  const vendorLabel = vendors.find((o) => o.value === vendorFilter)?.label;
  const hasActiveFilters = Boolean(statusFilter || itemFilter || vendorFilter || search.trim());
  const clearFilters = () => { setStatusFilter(''); setItemFilter(''); setVendorFilter(''); setSearch(''); };
  const exportPayload = () => ({
    year: cursor.year(),
    month: cursor.month(),
    events: monthList,
    search: search.trim(),
    filters: [['Status', STATUS_LABEL[statusFilter] || 'All'], ['Item', itemLabel || 'All'], ['Vendor', vendorLabel || 'All']],
  });
  const handleExportPdf = () => previewDeliveryPdf(exportPayload());
  const handleDownloadPdf = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const ok = await downloadDeliveryPdf(exportPayload());
      if (ok) enqueueSnackbar('PDF downloaded.', { variant: 'success' });
    } finally {
      setDownloading(false);
    }
  };

  const today = dayjs();
  const denied = isError && error?.status === 403;

  return (
    <Box sx={{ p: { xs: 1, sm: 1.5 }, minHeight: '100vh', bgcolor: O2D.canvas }}>
      {/* ── Header (clean, no background) ── */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}
        sx={{ mb: 1.25, px: 0.5 }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <IconButton size="small" aria-label="Back to Purchase Dashboard" title="Back to Purchase Dashboard" onClick={() => navigate('/purchase/dashboard')} sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
            <ArrowLeft size={17} />
          </IconButton>
          <Box sx={{ width: 38, height: 38, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: alpha(BRAND, 0.1), color: BRAND, border: `1px solid ${alpha(BRAND, 0.2)}` }}>
            <CalendarDays size={20} />
          </Box>
          <Box>
            <Typography sx={{ fontSize: { xs: '1.05rem', sm: '1.15rem' }, fontWeight: 800, lineHeight: 1.1, color: O2D.ink }}>Item Delivery Calendar</Typography>
            <Typography sx={{ color: 'text.secondary', fontSize: '0.76rem', display: { xs: 'none', sm: 'block' } }}>
              Scheduled and delivered PO items by date — Purchase Dashboard data.
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={2.5} sx={{ pr: 0.5 }}>
          {[
            { k: 'Events', v: monthStats.entries, c: O2D.ink },
            { k: 'Scheduled qty', v: num(monthStats.scheduled), c: '#1d4ed8' },
            { k: 'Delivered qty', v: num(monthStats.delivered), c: '#15803d' },
            { k: 'Past due', v: monthStats.pastDue, c: monthStats.pastDue > 0 ? '#dc2626' : O2D.faint },
          ].map((s) => (
            <Box key={s.k} sx={{ textAlign: 'right', display: { xs: s.k === 'Events' ? 'block' : 'none', sm: 'block' } }}>
              <Typography sx={{ fontSize: '1rem', fontWeight: 800, lineHeight: 1, color: s.c }}>{s.v}</Typography>
              <Typography sx={{ fontSize: '0.58rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{s.k}</Typography>
            </Box>
          ))}
        </Stack>
      </Stack>

      <Paper elevation={0} sx={{ borderRadius: '8px', overflow: 'hidden', border: `1px solid ${GRID}`, bgcolor: O2D.surface }}>
        {/* ── Toolbar: month nav · filters ── */}
        {/* Wraps onto a second line when the controls do not fit (e.g. 1280px with
            the sidebar open) instead of squeezing the month nav under the view
            toggle and pushing Export PDF off the edge. */}
        <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ px: { xs: 1.25, sm: 1.5 }, py: 0.75, flexWrap: 'wrap', rowGap: 0.75, borderBottom: `1px solid ${GRID}` }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
            <IconButton size="small" aria-label="Previous month" onClick={() => setCursor((c) => c.subtract(1, 'month'))} sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
              <ChevronLeft size={17} />
            </IconButton>
            <Button
              onClick={openPicker}
              endIcon={<ChevronDown size={15} />}
              sx={{ fontWeight: 800, fontSize: '0.88rem', minWidth: 124, flexShrink: 0, color: BRAND_DK, textTransform: 'none',
                '&:hover': { bgcolor: alpha(BRAND, 0.06) } }}
            >
              {cursor.format('MMMM YYYY')}
            </Button>
            <IconButton size="small" aria-label="Next month" onClick={() => setCursor((c) => c.add(1, 'month'))} sx={{ border: `1px solid ${GRID}`, color: BRAND }}>
              <ChevronRight size={17} />
            </IconButton>
            <Popover
              open={Boolean(pickerEl)} anchorEl={pickerEl} onClose={() => setPickerEl(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
              transformOrigin={{ vertical: 'top', horizontal: 'center' }}
              PaperProps={{ sx: { p: 1.5, borderRadius: '8px', width: 260, border: `1px solid ${GRID}` } }}
            >
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <IconButton size="small" onClick={() => setPickerYear((y) => y - 1)} sx={{ color: BRAND }}><ChevronLeft size={18} /></IconButton>
                <Typography sx={{ fontWeight: 800, fontSize: '1rem', color: BRAND_DK }}>{pickerYear}</Typography>
                <IconButton size="small" onClick={() => setPickerYear((y) => y + 1)} sx={{ color: BRAND }}><ChevronRight size={18} /></IconButton>
              </Stack>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 0.75 }}>
                {MONTHS.map((mLabel, i) => {
                  const isActive = cursor.year() === pickerYear && cursor.month() === i;
                  return (
                    <Button
                      key={mLabel} onClick={() => pickMonth(i)}
                      variant={isActive ? 'contained' : 'text'} size="small"
                      sx={{ minWidth: 0, py: 0.6, fontWeight: 700, textTransform: 'none',
                        color: isActive ? '#fff' : BRAND_DK,
                        bgcolor: isActive ? BRAND : 'transparent',
                        '&:hover': { bgcolor: isActive ? BRAND_DK : alpha(BRAND, 0.08) } }}
                    >
                      {mLabel}
                    </Button>
                  );
                })}
              </Box>
            </Popover>
          </Stack>

          {/* Calendar ⇄ List view toggle — same data + filters, two ways to read it. */}
          <ToggleButtonGroup size="small" exclusive value={viewMode} onChange={(_, v) => v && setViewMode(v)}
            sx={{ ml: 0.5, flexShrink: 0, '& .MuiToggleButton-root': { px: 1, py: 0.4, textTransform: 'none', fontWeight: 700, fontSize: '0.74rem', color: O2D.body, borderColor: GRID, '&.Mui-selected': { bgcolor: alpha(BRAND, 0.12), color: BRAND_DK, '&:hover': { bgcolor: alpha(BRAND, 0.18) } } } }}>
            <ToggleButton value="calendar"><LayoutGrid size={14} style={{ marginRight: 5 }} />Calendar</ToggleButton>
            <ToggleButton value="list"><ListIcon size={14} style={{ marginRight: 5 }} />List</ToggleButton>
          </ToggleButtonGroup>

          <Box sx={{ flex: 1 }} />

          <TextField
            size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item / PO…"
            sx={{ width: { xs: '100%', sm: 150 }, flexShrink: 1, minWidth: 110, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' } }}
            InputProps={{ startAdornment: <Search size={14} style={{ marginRight: 6 }} /> }}
          />
          <TextField select size="small" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            inputProps={{ 'aria-label': 'Status' }}
            sx={{ width: 128, flexShrink: 0, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' } }}
            SelectProps={{ displayEmpty: true, renderValue: (v) => STATUS_LABEL[v] || 'All statuses' }}>
            <MenuItem value="">All statuses</MenuItem>
            <MenuItem value="SCHEDULED">Scheduled</MenuItem>
            <MenuItem value="DELIVERED">Delivered</MenuItem>
          </TextField>
          <TextField select size="small" value={itemFilter} onChange={(e) => setItemFilter(e.target.value)}
            inputProps={{ 'aria-label': 'Item' }}
            sx={{ width: 132, flexShrink: 0, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' } }}
            SelectProps={{ displayEmpty: true, renderValue: (v) => (v ? itemLabel : 'All items') }}>
            <MenuItem value="">All items</MenuItem>
            {items.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}
            inputProps={{ 'aria-label': 'Vendor' }}
            sx={{ width: 118, flexShrink: 0, '& .MuiInputBase-root': { height: 32, fontSize: '0.78rem' } }}
            SelectProps={{ displayEmpty: true, renderValue: (v) => (v ? vendorLabel : 'All vendors') }}>
            <MenuItem value="">All vendors</MenuItem>
            {vendors.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          {hasActiveFilters && (
            <Button size="small" variant="text" startIcon={<X size={14} />} onClick={clearFilters} sx={{ height: 32, fontWeight: 700, textTransform: 'none', flexShrink: 0, minWidth: 0, px: 1 }}>
              Clear
            </Button>
          )}
          {/* One export entry point — asks download or preview. */}
          <Button size="small" variant="contained" disabled={downloading}
            startIcon={downloading ? <CircularProgress size={13} color="inherit" /> : <Download size={15} />}
            endIcon={<ChevronDown size={13} />}
            onClick={(e) => setExportAnchor(e.currentTarget)}
            sx={{ height: 32, fontWeight: 800, whiteSpace: 'nowrap', textTransform: 'none', flexShrink: 0, borderRadius: '6px', px: 1.5, ml: 'auto' }}>
            {downloading ? 'Preparing…' : 'Export PDF'}
          </Button>
          <Menu
            anchorEl={exportAnchor} open={Boolean(exportAnchor)} onClose={() => setExportAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { mt: 0.5, minWidth: 268, borderRadius: '8px', border: `1px solid ${GRID}` } } }}>
            <Typography sx={{ px: 1.75, pt: 1, pb: 0.75, fontSize: '0.6rem', fontWeight: 800, color: O2D.faint, letterSpacing: '0.08em' }}>
              CALENDAR VIEW · {monthStats.entries} EVENT{monthStats.entries === 1 ? '' : 'S'}
            </Typography>
            <MenuItem onClick={() => { setExportAnchor(null); handleDownloadPdf(); }} sx={{ py: 0.9 }}>
              <ListItemIcon sx={{ minWidth: 30, color: BRAND }}><FileDown size={16} /></ListItemIcon>
              <ListItemText
                primary="Download PDF"
                secondary="Saves the file straight to your Downloads"
                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY }}
                secondaryTypographyProps={{ fontSize: '0.66rem', color: O2D.sub }} />
            </MenuItem>
            <MenuItem onClick={() => { setExportAnchor(null); handleExportPdf(); }} sx={{ py: 0.9 }}>
              <ListItemIcon sx={{ minWidth: 30, color: BRAND }}><Eye size={16} /></ListItemIcon>
              <ListItemText
                primary="Preview"
                secondary="Opens a tab — print or save from there"
                primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY }}
                secondaryTypographyProps={{ fontSize: '0.66rem', color: O2D.sub }} />
            </MenuItem>
            {hasActiveFilters && (
              <Typography sx={{ px: 1.75, pt: 0.5, pb: 1, fontSize: '0.64rem', color: O2D.sub, maxWidth: 268 }}>
                Filters applied: <b style={{ color: BRAND_DK }}>{[STATUS_LABEL[statusFilter], itemLabel, vendorLabel, search.trim() && `“${search.trim()}”`].filter(Boolean).join(' · ')}</b>
              </Typography>
            )}
          </Menu>
        </Stack>

        <CalendarLegend
          types={[{ label: 'Scheduled', color: BRAND }, { label: 'Delivered', color: DELIVERED_COLOR }]}
          note="One card = one vendor's day · items merged"
        />

        {isLoading ? (
          <Box sx={{ p: 2 }}><Skeleton variant="rounded" height={460} /></Box>
        ) : denied ? (
          <Alert severity="info" sx={{ m: 1.5 }}>The Item Delivery Calendar shows the whole company&apos;s POs — it opens for MD / Admin and Purchase doer managers.</Alert>
        ) : isError ? (
          <Alert severity="error" sx={{ m: 1.5 }} action={<Button color="inherit" size="small" onClick={refetch}>Try again</Button>}>The Purchase data could not be loaded right now.</Alert>
        ) : viewMode === 'list' ? (
          <Box sx={{ p: { xs: 1, sm: 1.5 } }}>
            <DeliveryList events={monthList} page />
          </Box>
        ) : (
          <CalendarMonthGrid
            gridDays={gridDays}
            cursor={cursor}
            today={today}
            groupedByDate={groupedByDate}
            weekCols="repeat(7, 1fr)"
            metaOf={(g) => ({ color: g.eventType === 'delivered' ? DELIVERED_COLOR : BRAND })}
            tagOf={(g) => (g.eventType === 'delivered' ? 'DEL' : 'SCH')}
            totalSuffix=""
            cardTitle={(g) => `${g.partyName} · ${g.orderCount} PO${g.orderCount > 1 ? 's' : ''} · ${num(g.totalQty)} · ${g.eventType === 'delivered' ? 'Delivered' : 'Scheduled'}`}
            onOpenDay={(key) => setDayOpen(dayjs(key).startOf('day').valueOf())}
          />
        )}
      </Paper>

      <ItemDayDrawer
        day={dayOpen}
        title={dayOpen != null ? `Item deliveries · ${fmtDate(dayOpen)}` : ''}
        events={dayOpen != null ? (byDay.get(dayOpen) || []) : []}
        indentsById={indentsById}
        onOpenIndent={(r) => { setDayOpen(null); navigate(`/procurement/indents/${r.id}`); }}
        onClose={() => setDayOpen(null)}
      />
    </Box>
  );
};

export default ItemDeliveryCalendarPage;
