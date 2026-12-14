import React, { useState, useMemo, useRef } from 'react';
import { serialColumn } from '../components/serialNumber';
import { stepTimingColumns } from '../components/stepTimingColumns';
import {
  Box, Typography, Paper, TextField, InputAdornment, MenuItem, Button, Tooltip,
  Autocomplete, FormControlLabel, Switch, Chip,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, Eye, Pencil,
  PackageCheck, PhoneCall, Hourglass, BadgeCheck, AlarmClock, Plus, PhoneOutgoing,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  useGetFollowUpsQuery,
  useGetFollowUpStatsQuery,
  useDeleteFollowUpMutation,
  useGetStepQueueQuery,
} from '../../../store/api/procurementApi';
import { useGetPartiesQuery } from '../../../store/api/partyApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { FuStatusChip, FuTypeChip, FOLLOWUP_STATUSES, FU_STATUS_LABEL, fmtDate, fmtDelay, isDelayed } from './fuMeta';
import FollowUpFormDrawer from './FollowUpFormDrawer';
import FollowUpDoneDialog from './FollowUpDoneDialog';
import FollowUpReadyForGrnDialog from './FollowUpReadyForGrnDialog';
import PfmsKpiCard from '../components/PfmsKpiCard';
import useStepOverdue from '../components/useStepOverdue';
import OverdueKpiCard, { OverdueBanner } from '../components/OverdueKpiCard';
import { useKpiFilter, listEmptyLabel } from '../components/useKpiFilter';
import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import RowQuickViewDialog from '../common/RowQuickViewDialog';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { usePermissions } from '../../../hooks/usePermission';
import useRecordDelete from '../components/useRecordDelete';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx, rowActionsWidth } from '../components/rowActionsColumn';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

// Status "Awaiting first follow-up": released POs with no follow-up yet (they
// come from the step's FOLLOW_UP queue, not from the follow-up records).
const AWAITING = 'awaiting';
const ACTIVE = ['PENDING', 'RESCHEDULED'];
const actionBtnSx = { px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' };

// A queue row (backend stepQueue FOLLOW_UP) as a row of this table.
const toPendingRow = (q) => {
  const po = q.record || {};
  const items = po.items || [];
  const pendingQty = items.reduce((s, it) => s + Math.max(0, (it.quantity || 0) - (it.receivedQty || 0)), 0);
  const units = [...new Set(items.map((it) => it.unit).filter(Boolean))];
  return {
    _id: `pending-${q._id}`,
    __pending: true,
    poId: q._id,
    poNumber: q.number,
    vendorName: q.vendorName,
    indentNumber: po.indentNumber || '',
    expectedDeliveryDate: q.dueDate || po.expectedDeliveryDate || null,
    releasedAt: q.date,
    pendingQty: items.length ? Math.round(pendingQty * 100) / 100 : null,
    pendingQtyUnit: units.length === 1 ? units[0] : '',
    stepTiming: po.stepTiming || null,
    record: po,
  };
};

const FollowUpList = () => {
  const navigate = useNavigate();

  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [vendorFilter, setVendorFilter] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [delayedOnly, setDelayedOnly] = useState(false);

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // "Filters" covers Vendor, the date range and the Delayed-only toggle —
  // Status stays always visible. It names whichever card is active (Pending =
  // PENDING + RESCHEDULED, Delayed = the Delayed-only toggle) and choosing one
  // of those there selects the card, so card, dropdown and toggle agree.
  const secondaryCount = [vendorFilter, from, to, delayedOnly].filter(Boolean).length;
  const clearSecondary = () => { setVendorFilter(null); setFrom(''); setTo(''); setDelayedOnly(false); resetPage(); };
  // KPI cards filter by exactly what they count (followUp.service getStats).
  // Pending = PENDING + RESCHEDULED (the list API takes the comma list);
  // Delayed is the existing Delayed-only toggle.
  const kpi = useKpiFilter({
    statusFilter, setStatusFilter, resetPage,
    defs: {
      total:   {},
      pending: { params: { followUpStatus: 'PENDING,RESCHEDULED' }, label: 'PENDING + NEXT FOLLOW-UP SET' },
      done:    { status: 'DONE' },
      ready:   { status: 'READY_FOR_GRN' },
    },
  });
  // Overdue card: every follow-up whose step is past its planned time (whole list).
  const od = useStepOverdue({ url: '/procurement/follow-ups', tag: 'FollowUp' });
  const kpiCard = (k) => ({
    active: !delayedOnly && kpi.isActive(k) && !od.active,
    onClick: () => { od.clear(); setDelayedOnly(false); kpi.select(k); },
  });
  const delayedCard = {
    active: delayedOnly && !od.active,
    onClick: () => { od.clear(); kpi.clear();setStatusFilter(''); onFilterChange(setDelayedOnly)(!delayedOnly); },
  };
  const awaitingOnly = statusFilter === AWAITING && !delayedOnly && !od.active;
  const awaitingCard = {
    active: awaitingOnly,
    onClick: () => { od.clear(); kpi.clear(); setDelayedOnly(false); setStatusFilter(awaitingOnly ? '' : AWAITING); resetPage(); },
  };
  const DELAYED_OPTION = 'delayed';
  const statusMenuValue = delayedOnly ? DELAYED_OPTION : kpi.menuValue;
  const onStatusMenuChange = (value) => {
    if (value === DELAYED_OPTION) { kpi.clear(); onFilterChange(setDelayedOnly)(true); return; }
    setDelayedOnly(false);
    kpi.onMenuChange(value);
  };
  const anyFilterActive = Boolean(search || statusFilter || kpi.key || secondaryCount);
  const clearAll = () => { resetSearch(); setStatusFilter(''); kpi.clear(); clearSecondary(); };

  const [formOpen, setFormOpen] = useState(false);
  const [editFu, setEditFu] = useState(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [readyOpen, setReadyOpen] = useState(false);
  const [activeFu, setActiveFu] = useState(null);
  const [presetPo, setPresetPo] = useState(null); // a waiting PO's Update Follow-up
  // A waiting PO's row opens the PO (it has no follow-up page yet).
  const rowNav = useRowNavigation({
    // A PO still waiting for its follow-up opens on Step 1.05 of the PO page.
    to: (r) => (r.__pending ? `/procurement/purchase-orders/${r.poId}?step=1.05` : `/procurement/follow-ups/${r._id}`),
  });
  const menuRef = useRef(null); // the ⋮ menu — RowActionsMenu owns its open state
  const [quickRow, setQuickRow] = useState(null); // row whose quick view is open

  const queryArgs = useMemo(() => ({
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    sort: '-createdAt',
    search: search || undefined,
    vendorId: vendorFilter?._id || undefined,
    // Delayed = pending/rescheduled with plannedAt already past.
    followUpStatus: delayedOnly ? 'PENDING,RESCHEDULED' : ((statusFilter !== AWAITING && statusFilter) || undefined),
    ...(delayedOnly ? { 'plannedAt[lte]': new Date().toISOString() } : {}),
    ...(from ? { 'plannedAt[gte]': `${from}T00:00:00` } : {}),
    ...(to && !delayedOnly ? { 'plannedAt[lte]': `${to}T23:59:59` } : {}),
    ...(delayedOnly ? {} : kpi.params),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kpi.params is derived from kpi.key
  }), [paginationModel, search, vendorFilter, statusFilter, from, to, delayedOnly, kpi.key]);

  const { data, isLoading, isFetching, isError } = useGetFollowUpsQuery(queryArgs, { skip: awaitingOnly });
  const { data: statsRes } = useGetFollowUpStatsQuery();
  const stats = statsRes?.data || {};

  // Released POs with no follow-up yet (PO released with PI Required: No, or
  // its PI + advance done) — listed on top of the table, newest released
  // first, each with Update Follow-up. Same search / vendor / date filters
  // (the date = the day it was released).
  const { data: queueRes, isFetching: queueFetching } = useGetStepQueueQuery({
    queue: 'FOLLOW_UP', limit: 500,
    search: search || undefined,
    vendor: vendorFilter?.name || undefined,
    from: from || undefined,
    to: to || undefined,
  });
  const waitingTotal = queueRes?.data?.unfilteredTotal;
  // GET /procurement/step-queues/:queue → { data: { rows, unfilteredTotal, … } } (stepQueue.routes.js).
  const pendingRows = useMemo(() => (queueRes?.data?.rows || []).map(toPendingRow), [queueRes]);
  const showPending = awaitingOnly
    || (!statusFilter && !kpi.key && !delayedOnly && !od.active && paginationModel.page === 0);
  const rows = od.active ? od.pageRows(paginationModel)
    : awaitingOnly ? pendingRows
      : [...(showPending ? pendingRows : []), ...(data?.data || [])];
  const { data: partiesRes } = useGetPartiesQuery({ limit: 500, sort: 'name' });

  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();

  const onView = (r) => { navigate(`/procurement/follow-ups/${r._id}`); closeMenu(); };
  const onEdit = (r) => { setEditFu(r); setFormOpen(true); closeMenu(); };
  const onDone = (r) => { setActiveFu(r); setDoneOpen(true); closeMenu(); };
  const onReady = (r) => { setActiveFu(r); setReadyOpen(true); closeMenu(); };
  // Waiting PO → Update Follow-up with the PO picked: logs its first follow-up.
  const onFirstFollowUp = (r) => { setActiveFu(null); setPresetPo(r.record); setDoneOpen(true); closeMenu(); };
  const onViewPo = (r) => { navigate(`/procurement/purchase-orders/${r.poId}`); closeMenu(); };

  // Delete — any status, with the step's delete permission (MD has all). The
  // server refuses while a later step rests on the record, and names it.
  const [removeFollowUp] = useDeleteFollowUpMutation();
  const canDeleteRecord = usePermissions().can('procurement.deleteFollowUp');
  const del = useRecordDelete({
    type: 'FOLLOW_UP', what: 'Follow-up', numberOf: (r) => r.followUpNumber, remove: removeFollowUp,
    needsReason: (r) => !['PENDING', 'RESCHEDULED'].includes(r.followUpStatus),
    consequence: (r) => (['PENDING', 'RESCHEDULED'].includes(r.followUpStatus) ? 'The follow-up is removed.' : 'The follow-up is removed and its PO goes back to awaiting follow-up. Not allowed while a GRN on that PO uses it.'),
  });

  const actionsFor = (r) => {
    // A waiting PO has no follow-up record yet: its PO, and its first follow-up.
    if (r.__pending) {
      return [
        { key: 'view', label: 'View PO', icon: <Eye size={16} />, fn: () => onViewPo(r) },
        { key: 'first', label: 'Update Follow-up', icon: <PhoneOutgoing size={16} />, fn: () => onFirstFollowUp(r) },
      ];
    }
    const a = [{ key: 'view', label: 'View', icon: <Eye size={16} />, fn: () => onView(r) }];
    const isActive = ['PENDING', 'RESCHEDULED'].includes(r.followUpStatus);
    if (isActive) {
      a.push({ key: 'edit', label: 'Edit Pending', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      // One action for every cycle — its outcome (next date / final date) decides what happens.
      a.push({ key: 'done', label: 'Update Follow-up', icon: <PhoneOutgoing size={16} />, fn: () => onDone(r) });
    }
    // Ready For GRN only once delivery is confirmed via a Final Material Date.
    if (r.followUpStatus === 'DONE' && r.finalMaterialDate) {
      a.push({ key: 'ready', label: 'Mark Ready For GRN', icon: <PackageCheck size={16} />, fn: () => onReady(r) });
    }
    if (canDeleteRecord) a.push(del.action(r));
    return a;
  };

  const columns = [
    serialColumn(),
    { field: 'followUpNumber', headerName: 'FOLLOW-UP NO', width: 125,
      renderCell: (p) => (p.row.__pending
        ? <Chip size="small" color="warning" variant="outlined" label="Not started" title="Released — no follow-up logged yet" sx={{ fontWeight: 700 }} />
        : <Typography variant="body2" fontWeight={700} color="primary.main">{p.value}</Typography>) },
    { field: 'poNumber', headerName: 'PO NUMBER', width: 140,
      renderCell: (p) => <Typography variant="body2" fontWeight={600}>{p.value || '—'}</Typography> },
    { field: 'expectedDeliveryDate', headerName: 'EXPECTED DELIVERY', width: 140,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'pendingQty', headerName: 'PENDING QTY', width: 115, type: 'number', sortable: false,
      renderCell: (p) => (p.value == null
        ? <Typography variant="caption" color="text.disabled">—</Typography>
        : <Typography variant="body2" fontWeight={700} color={p.value > 0 ? 'warning.main' : 'success.main'}>
            {p.value}{p.row.pendingQtyUnit ? ` ${p.row.pendingQtyUnit}` : ''}
          </Typography>) },
    { field: 'lastFollowUpAt', headerName: 'LAST FOLLOW-UP', width: 125, sortable: false,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'indentNumber', headerName: 'INDENT NO', width: 110,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{p.value || '—'}</Typography> },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1, minWidth: 160,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    ...stepTimingColumns(),
    { field: 'followUpStatus', headerName: 'STATUS', width: 160,
      renderCell: (p) => (p.row.__pending
        ? <Chip size="small" label="Awaiting 1st follow-up" sx={{ fontWeight: 700, bgcolor: '#ffedd5', color: '#c2410c', border: '1px solid #fdba74' }} />
        : <FuStatusChip status={p.value} />) },
    // Next contact: the saved next date, else (while active) the planned date;
    // a waiting PO: the step's planned date for its first follow-up.
    { field: 'nextFollowUpDate', headerName: 'NEXT FOLLOW-UP', width: 130,
      renderCell: (p) => {
        const active = ['PENDING', 'RESCHEDULED'].includes(p.row.followUpStatus);
        const next = p.row.__pending ? p.row.stepTiming?.plannedAt : (p.value || (active ? p.row.plannedAt : null));
        return (
          <Typography variant="body2" sx={{ color: isDelayed(p.row) ? 'error.main' : 'text.secondary', fontWeight: isDelayed(p.row) ? 700 : 400 }}>
            {fmtDate(next)}
          </Typography>
        );
      } },
    { field: 'contactPerson', headerName: 'CONTACT', width: 140, sortable: false,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, lineHeight: 1.2 }}>
          <Typography variant="body2" noWrap>{p.value || '—'}</Typography>
          {p.row.vendorPhone ? <Typography variant="caption" color="text.secondary" noWrap>{p.row.vendorPhone}</Typography> : null}
        </Box>
      ) },
    { field: 'remarks', headerName: 'REMARKS', flex: 1, minWidth: 160, sortable: false,
      renderCell: (p) => (
        <Tooltip title={p.value || ''} disableHoverListener={!p.value}>
          <Typography variant="body2" color="text.secondary" noWrap>{p.value || '—'}</Typography>
        </Tooltip>
      ) },
    { field: 'finalMaterialDate', headerName: 'FINAL MATERIAL', width: 125,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'timeDelayMinutes', headerName: 'TIME DELAY', width: 110, sortable: false,
      renderCell: (p) => (p.row.actualAt
        ? <Chip size="small" label={fmtDelay(p.value)} color={p.value > 0 ? 'warning' : 'success'} variant="outlined" sx={{ fontWeight: 700 }} />
        : <Typography variant="caption" color="text.disabled">—</Typography>) },
    { field: 'followUpType', headerName: 'TYPE', width: 105,
      renderCell: (p) => (p.row.__pending ? <Typography variant="caption" color="text.disabled">—</Typography> : <FuTypeChip type={p.value} />) },
    // Every row the same: [Update Follow-up] [eye — quick view] [⋮ — more].
    // Update Follow-up shows while there is a follow-up to log — a waiting PO
    // (its first one) or an active follow-up. Pinned to the right.
    rowActionsColumn((p) => {
      const pending = Boolean(p.row.__pending);
      const label = pending ? p.row.poNumber : p.row.followUpNumber;
      return (
        <RowActionsCell rowId={p.row._id} label={label}
          onQuickView={() => setQuickRow(p.row)} onMenu={(e) => openMenu(e, p.row)}>
          {pending || ACTIVE.includes(p.row.followUpStatus) ? (
            <Button size="small" variant="contained" disableElevation startIcon={<PhoneOutgoing size={14} />}
              onClick={(e) => { e.stopPropagation(); if (pending) onFirstFollowUp(p.row); else onDone(p.row); }}
              data-testid={pending ? 'fu-pending-update' : 'fu-row-update'} aria-label={`Update follow-up for ${label}`}
              sx={actionBtnSx}>
              Update Follow-up
            </Button>
          ) : null}
        </RowActionsCell>
      );
    // Room for the row's Update Follow-up button.
    }, { width: rowActionsWidth(124) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      {/* Header — follow-ups can be started here for any released PO, or from
          a Purchase Order's detail page; both use the same create rules.
          "Add Follow-up" opens the Update Follow-up form with a PO picker. */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
        <Box>
          {/* Follow-ups + released POs still waiting for their first one — both are on the table. */}
          <Typography sx={pfmsTitleSx}>Follow-ups ({(stats.total || 0) + (waitingTotal || 0)})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Step 1.5 · Every released PO, newest first — follow up with the vendor (Update Follow-up) until the material is ready for GRN
          </Typography>
        </Box>
        <Button variant="contained" disableElevation startIcon={<Plus size={17} />}
          onClick={() => { setActiveFu(null); setDoneOpen(true); }}
          sx={{ fontWeight: 700, borderRadius: '8px', whiteSpace: 'nowrap' }}>
          Add Follow-up
        </Button>
      </Box>

      {/* KPIs */}
      <Box sx={pfmsKpiRowSx(6)}>
        <PfmsKpiCard icon={<PhoneOutgoing size={20} />} label="Awaiting 1st Follow-up" value={waitingTotal} color="#c2410c" {...awaitingCard} />
        <PfmsKpiCard icon={<PhoneCall size={20} />}   label="Total Follow-ups" value={stats.total}       color="#2563eb" {...kpiCard('total')} />
        <PfmsKpiCard icon={<Hourglass size={20} />}   label="Pending"          value={stats.pending}     color="#b45309" {...kpiCard('pending')} />
        <PfmsKpiCard icon={<BadgeCheck size={20} />}  label="Done"             value={stats.done}        color="#0f766e" {...kpiCard('done')} />
        <PfmsKpiCard icon={<AlarmClock size={20} />}  label="Delayed"          value={stats.delayed}     color="#be123c" {...delayedCard} />
        <PfmsKpiCard icon={<PackageCheck size={20} />} label="Ready For GRN"   value={stats.readyForGrn} color="#16a34a" {...kpiCard('ready')} />
        <OverdueKpiCard od={od} onToggle={() => { od.toggle(); resetPage(); }} />
      </Box>

      {/* Filters — Search + Status stay visible (Status disables while
          Delayed-only is on, same as before — that toggle implies its own
          status set); Vendor, the date range and the toggle move into
          Filters, which only counts those as active. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="fu-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="fu-search" size="small" fullWidth placeholder="Search FU / PO / vendor…"
                  value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 160, node: (
              <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                <Typography component="label" htmlFor="fu-status" sx={pfmsFieldLabelSx}>Status</Typography>
                <TextField id="fu-status" size="small" select fullWidth value={statusMenuValue}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => onStatusMenuChange(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  <MenuItem value={AWAITING}>AWAITING FIRST FOLLOW-UP</MenuItem>
                  {kpi.menuOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                  <MenuItem value={DELAYED_OPTION}>DELAYED (PAST PLANNED DATE)</MenuItem>
                  {FOLLOWUP_STATUSES.map((s) => <MenuItem key={s} value={s}>{(FU_STATUS_LABEL[s] || s).replace(/_/g, ' ').toUpperCase()}</MenuItem>)}
                </TextField>
              </Box>
            ) },
          ]}
          items={[
            {
              key: 'vendor', width: 200, active: Boolean(vendorFilter),
              node: (
                <Box sx={{ flex: '0 1 200px', minWidth: 180 }}>
                  <Autocomplete
                    size="small" fullWidth
                    options={partiesRes?.data || []}
                    value={vendorFilter}
                    getOptionLabel={(o) => o?.name || ''}
                    isOptionEqualToValue={(o, v) => o._id === v._id}
                    onChange={(_e, v) => onFilterChange(setVendorFilter)(v)}
                    renderInput={(params) => <TextField {...params} label="Vendor" />}
                  />
                </Box>
              ),
            },
            {
              key: 'from', width: 150, active: Boolean(from),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 132 }}>
                  <DateInputDDMMYYYY size="small" label="From" fullWidth value={from} onChange={onFilterChange(setFrom)} sx={{ width: '100%' }} />
                </Box>
              ),
            },
            {
              key: 'to', width: 150, active: Boolean(to),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 132 }}>
                  <DateInputDDMMYYYY size="small" label="To" fullWidth value={to} onChange={onFilterChange(setTo)} disabled={delayedOnly} sx={{ width: '100%' }} />
                </Box>
              ),
            },
            {
              key: 'delayedOnly', width: 150, active: delayedOnly,
              node: (
                <Box sx={{ flex: '0 0 150px', minWidth: 140, pb: 0.5 }}>
                  <FormControlLabel
                    control={<Switch size="small" checked={delayedOnly} onChange={(e) => { if (e.target.checked) kpi.clear(); onFilterChange(setDelayedOnly)(e.target.checked); }} />}
                    label={<Typography variant="caption" fontWeight={700}>Delayed only</Typography>}
                    sx={{ ml: 0 }}
                  />
                </Box>
              ),
            },
          ]}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      <OverdueBanner od={od} noun="follow-ups" onClear={() => { od.clear(); resetPage(); }} />

      {/* Grid */}
      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          getRowId={(r) => r._id}
          loading={od.active ? (od.isFetching && !od.rows.length)
            : awaitingOnly ? queueFetching && !pendingRows.length
              : isLoading || isFetching || (showPending && queueFetching && !queueRes)}
          localeText={{ noRowsLabel: od.active ? 'No overdue follow-ups'
            : awaitingOnly ? 'No released PO is waiting for its first follow-up'
              : listEmptyLabel({ isError, filtered: anyFilterActive, empty: 'No released POs to follow up yet' }) }}
          // Awaiting only: the waiting POs (all on hand) are paged here; follow-ups by the server.
          paginationMode={awaitingOnly ? 'client' : 'server'}
          rowCount={awaitingOnly ? undefined : od.active ? od.total : data?.meta?.total || 0}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          // Row click opens Follow-up Details (a waiting PO: the PO); Update Follow-up is on the row.
          {...rowNav.gridProps} {...rowActionsGridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          // Secondary fields stay available from the column menu.
          initialState={{ columns: { columnVisibilityModel: {
            indentNumber: false, finalMaterialDate: false,
          } } }}
          rowHeight={50}
          columnHeaderHeight={44}
          getRowClassName={(p) => [rowNav.gridProps.getRowClassName?.(p), p.row.__pending ? 'fu-row-pending' : ''].filter(Boolean).join(' ')}
          sx={[{ border: 0, '& .fu-row-pending': { bgcolor: '#fff7ed' }, '& .fu-row-pending:hover': { bgcolor: '#ffedd5' } }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      {/* Row actions */}
      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />
      {del.dialog}

      {/* Form + dialogs */}
      <FollowUpFormDrawer open={formOpen} followUp={editFu} onClose={() => { setFormOpen(false); setEditFu(null); }} />
      <FollowUpDoneDialog open={doneOpen} followUp={activeFu} presetPo={presetPo}
        onClose={() => { setDoneOpen(false); setActiveFu(null); setPresetPo(null); }} />
      <FollowUpReadyForGrnDialog open={readyOpen} followUp={activeFu} onClose={() => { setReadyOpen(false); setActiveFu(null); }} />
      {/* Eye on a waiting PO: the PO and what its first follow-up is about. */}
      <RowQuickViewDialog open={Boolean(quickRow?.__pending)} onClose={() => setQuickRow(null)}
        title="Awaiting First Follow-up" number={quickRow?.poNumber}
        status={quickRow?.__pending ? <Chip size="small" label="Not started" sx={{ fontWeight: 700, bgcolor: '#ffedd5', color: '#c2410c', border: '1px solid #fdba74' }} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow?.__pending ? [
          { label: 'PO Number', value: quickRow.poNumber },
          { label: 'Indent No', value: quickRow.indentNumber },
          { label: 'Released', value: fmtDate(quickRow.releasedAt) },
          { label: 'Expected Delivery', value: fmtDate(quickRow.expectedDeliveryDate) },
          { label: 'Pending Qty', value: quickRow.pendingQty == null ? '' : `${quickRow.pendingQty}${quickRow.pendingQtyUnit ? ` ${quickRow.pendingQtyUnit}` : ''}` },
          { label: 'Planned Date', value: fmtDate(quickRow.stepTiming?.plannedAt) },
          { label: 'Assigned Doer', value: quickRow.stepTiming?.assignedDoerName },
          { label: 'Items', value: (quickRow.record?.items || []).map((it) => `${it.itemName || it.skuCode || 'Item'} — ${it.quantity ?? ''} ${it.unit || ''}`.trim()).join(', '), span: 2 },
        ] : []}
        openFullLabel="Open the PO" onOpenFull={quickRow?.__pending ? () => { const r = quickRow; setQuickRow(null); onViewPo(r); } : undefined} />
      <RowQuickViewDialog open={Boolean(quickRow) && !quickRow.__pending} onClose={() => setQuickRow(null)}
        title="Follow-up Details" number={quickRow?.followUpNumber}
        status={quickRow ? <FuStatusChip status={quickRow.followUpStatus} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow && !quickRow.__pending ? [
          { label: 'PO Number', value: quickRow.poNumber },
          { label: 'Indent No', value: quickRow.indentNumber },
          { label: 'Type', value: <FuTypeChip type={quickRow.followUpType} /> },
          { label: 'Expected Delivery', value: fmtDate(quickRow.expectedDeliveryDate) },
          { label: 'Pending Qty', value: quickRow.pendingQty == null ? '' : `${quickRow.pendingQty}${quickRow.pendingQtyUnit ? ` ${quickRow.pendingQtyUnit}` : ''}` },
          { label: 'Last Follow-up', value: fmtDate(quickRow.lastFollowUpAt) },
          { label: 'Next Follow-up', value: fmtDate(quickRow.nextFollowUpDate || (['PENDING', 'RESCHEDULED'].includes(quickRow.followUpStatus) ? quickRow.plannedAt : null)) },
          { label: 'Final Material', value: fmtDate(quickRow.finalMaterialDate) },
          { label: 'Contact', value: [quickRow.contactPerson, quickRow.vendorPhone].filter(Boolean).join(' · ') },
          { label: 'Remarks', value: quickRow.remarks, span: 2 },
        ] : []}
        openFullLabel="Open full follow-up" onOpenFull={quickRow ? () => onView(quickRow) : undefined} />
    </Box>
  );
};

export default FollowUpList;
