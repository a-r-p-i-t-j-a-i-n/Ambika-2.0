import React, { useState, useRef, useMemo } from 'react';
import { serialColumn } from '../components/serialNumber';
import { stepTimingColumns } from '../components/stepTimingColumns';
import {
  Box, Typography, Paper, TextField, InputAdornment, Button, MenuItem, Tooltip,
  Autocomplete, Chip, Checkbox,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, Plus, Eye, Pencil, PackageCheck, Ban, FileDown,
  FileStack, PackageOpen, Boxes, Hourglass, Trash2, Lock, ClipboardCheck, Truck, ShoppingBag,
} from 'lucide-react';
import { usePermissions } from '../../../hooks/usePermission';
import { useNavigate } from 'react-router-dom';
import { useSnackbar } from 'notistack';
import {
  useGetGrnsQuery,
  useGetGrnStatsQuery,
  useCancelGrnMutation,
  useGetStepQueueQuery,
} from '../../../store/api/procurementApi';
import { useGetPartiesQuery } from '../../../store/api/partyApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { GrnStatusChip, GRN_STATUSES, fmtDate, isGrnDraft, isGrnCompleted } from './grnMeta';
import GrnQcStatusChip from './GrnQcStatusChip';
import { resolveGrnQcStage } from './grnQcStage';
import GrnFormDialog from './GrnFormDialog';
import GrnPdfPreview from './GrnPdfPreview';
import GrnDeleteDialog from './GrnDeleteDialog';
import PfmsKpiCard from '../components/PfmsKpiCard';
import useStepOverdue from '../components/useStepOverdue';
import OverdueKpiCard, { OverdueBanner } from '../components/OverdueKpiCard';
import { useKpiFilter, listEmptyLabel } from '../components/useKpiFilter';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import RowQuickViewDialog from '../common/RowQuickViewDialog';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx, rowActionsWidth } from '../components/rowActionsColumn';

// Status "Awaiting GRN": POs whose material is ready for goods receipt and that
// have no GRN yet — they come from the step's GRN queue, not from the GRNs.
const AWAITING = 'awaiting';
const actionBtnSx = { px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' };
const pendingChipSx = { fontWeight: 700, bgcolor: '#ffedd5', color: '#c2410c', border: '1px solid #fdba74' };
const blockedChipSx = { fontWeight: 700, bgcolor: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' };

// A queue row (backend stepQueue GRN) as a row of this table.
const toPendingRow = (q) => {
  const po = q.record || {};
  return {
    _id: `pending-${q._id}`,
    __pending: true,
    poId: q._id,
    poNumber: q.number,
    vendorName: q.vendorName,
    readyOn: q.date,
    amount: q.amount,
    canCreate: Boolean(q.action), // blocked: the follow-up still needs its Final Material Date
    statusLabel: q.statusLabel,
    itemCount: (po.items || []).length,
    stepTiming: po.stepTiming || null,
    record: po,
  };
};

// The row's next step — one button, the same place on every row.
const nextGrnStep = (r) => {
  if (r.__pending) return r.canCreate ? { key: 'create', label: 'Create GRN', icon: <PackageCheck size={14} />, testId: 'grn-row-create' } : null;
  if (isGrnDraft(r)) return { key: 'complete', label: 'Complete GRN', icon: <Pencil size={14} />, testId: 'grn-row-complete' };
  if (!isGrnCompleted(r)) return null; // cancelled
  const stage = resolveGrnQcStage(r).key;
  if (stage === 'QC_READY' || stage === 'QC_DRAFT') return { key: 'qc', label: 'Do QC', icon: <ClipboardCheck size={14} />, testId: 'grn-row-qc' };
  return { key: 'view', label: 'View GRN', icon: <Eye size={14} />, testId: 'grn-row-view' };
};

const GrnList = () => {
  const navigate = useNavigate();
  // A waiting PO's row opens the PO (it has no GRN page yet).
  const rowNav = useRowNavigation({ to: (r) => (r.__pending ? `/procurement/purchase-orders/${r.poId}?step=1.08` : `/procurement/grns/${r._id}?step=1.08`) });
  const { enqueueSnackbar } = useSnackbar();

  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [vendorFilter, setVendorFilter] = useState(null);
  const [poNumber, setPoNumber] = useState('');
  const [poTypeFilter, setPoTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // "Filters" covers Vendor, PO Number, PO Type and the date range — Status
  // stays always visible (the field most GRN lookups start from).
  const secondaryCount = [vendorFilter, poNumber, poTypeFilter, from, to].filter(Boolean).length;
  const clearSecondary = () => { setVendorFilter(null); setPoNumber(''); setPoTypeFilter(''); setFrom(''); setTo(''); resetPage(); };
  // KPI cards filter by exactly what they count (grn.service getStats).
  // Received Qty lists the completed GRNs it sums. Pending Qty is PO-line
  // quantity (ordered − received) over POs released to the vendor or partially
  // received (grn.service getStats), so it opens Purchase Orders on exactly
  // those POs.
  const kpi = useKpiFilter({
    statusFilter, setStatusFilter, resetPage,
    defs: {
      total: {},
      // Received Qty sums completed GRNs (grn.service POSTED_GRN_STATUSES).
      received: { status: 'RECEIVED,PARTIAL_RECEIVED,FULLY_RECEIVED', label: 'ALL COMPLETED GRNs' },
      partial: { status: 'PARTIAL_RECEIVED' },
      full: { status: 'FULLY_RECEIVED' },
    },
  });
  // Overdue card: every GRN whose step is past its planned time (whole list).
  const od = useStepOverdue({ url: '/procurement/grns', tag: 'Grn' });
  const awaitingOnly = statusFilter === AWAITING && !od.active;
  const kpiCard = (k) => ({ active: kpi.isActive(k) && !od.active && !awaitingOnly, onClick: () => { od.clear(); kpi.select(k); } });
  const awaitingCard = {
    active: awaitingOnly,
    onClick: () => { od.clear(); setStatusFilter(awaitingOnly ? '' : AWAITING); resetPage(); },
  };
  const anyFilterActive = Boolean(search || statusFilter || secondaryCount);
  const clearAll = () => { resetSearch(); setStatusFilter(''); clearSecondary(); };

  const [formOpen, setFormOpen] = useState(false);
  const [editGrn, setEditGrn] = useState(null);
  const [presetPo, setPresetPo] = useState(null); // a waiting PO's Create GRN
  const [presetPos, setPresetPos] = useState(null); // several ticked waiting POs → one GRN
  const [qcGrn, setQcGrn] = useState(null); // a completed GRN opened for its QC (Do QC)
  const menuRef = useRef(null); // the ⋮ menu — RowActionsMenu owns its open state
  const [quickRow, setQuickRow] = useState(null); // row whose quick view is open
  const [pdfGrn, setPdfGrn] = useState(null); // GRN whose PDF preview is open
  const [deleteTarget, setDeleteTarget] = useState(null);
  const { can } = usePermissions();
  const canDeleteGrn = can('procurement.deleteGrn');
  const canEditGrn = can('procurement.editGrn');

  const queryArgs = {
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    sort: '-createdAt',
    search: search || undefined,
    vendorId: vendorFilter?._id || undefined,
    poNumber: poNumber || undefined,
    isWithoutPo: poTypeFilter || undefined,
    grnStatus: (statusFilter !== AWAITING && statusFilter) || undefined,
    ...(from ? { 'grnDate[gte]': `${from}T00:00:00` } : {}),
    ...(to ? { 'grnDate[lte]': `${to}T23:59:59` } : {}),
  };
  const { data, isLoading, isFetching, isError } = useGetGrnsQuery(queryArgs, { skip: awaitingOnly });

  // POs ready for GRN with no GRN yet (follow-up done / Final Material Date
  // set) — listed on top of the table, each with Create GRN. Same search /
  // vendor / date filters (the date = the day it became ready).
  const { data: queueRes, isFetching: queueFetching } = useGetStepQueueQuery({
    queue: 'GRN', limit: 500,
    search: search || undefined,
    vendor: vendorFilter?.name || undefined,
    from: from || undefined,
    to: to || undefined,
  });
  const waitingTotal = queueRes?.data?.unfilteredTotal;
  // GET /procurement/step-queues/:queue → { data: { rows, unfilteredTotal, … } } (stepQueue.routes.js).
  const pendingRows = useMemo(() => (queueRes?.data?.rows || []).map(toPendingRow)
    .filter((r) => !poNumber || String(r.poNumber || '').toLowerCase().includes(poNumber.trim().toLowerCase())), [queueRes, poNumber]);
  // Not on a status / KPI / overdue view, a later page, or "Without PO" (a waiting row is always against a PO).
  const showPending = awaitingOnly
    || (!statusFilter && !od.active && poTypeFilter !== 'true' && paginationModel.page === 0);
  const rows = od.active ? od.pageRows(paginationModel)
    : awaitingOnly ? pendingRows
      : [...(showPending ? pendingRows : []), ...(data?.data || [])];
  const { data: statsRes } = useGetGrnStatsQuery();
  const stats = statsRes?.data || {};
  const { data: partiesRes } = useGetPartiesQuery({ limit: 500, sort: 'name' });
  const [cancelGrn] = useCancelGrnMutation();

  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();

  const onView = (r) => { navigate(`/procurement/grns/${r._id}?step=1.08`); closeMenu(); };
  const onEdit = (r) => { setEditGrn(r); setFormOpen(true); closeMenu(); };
  // In-app review of the GRN's PDF (signed copy once the MD approved) — Open in tab / Download live in the dialog.
  const onPdf = (r) => { setPdfGrn(r); closeMenu(); };
  const onCancel = async (r) => {
    closeMenu();
    try { await cancelGrn({ id: r._id }).unwrap(); enqueueSnackbar('GRN cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  const onDelete = (r) => { setDeleteTarget(r); closeMenu(); };
  const onCreateGrn = (r) => { setEditGrn(null); setPresetPos(null); setPresetPo(r.record); setFormOpen(true); closeMenu(); };

  // Tick boxes on waiting rows that show "Create GRN". One GRN holds POs of ONE
  // vendor only (grn.service create() refuses mixed vendors), so once a row is
  // ticked, other vendors' rows can't be ticked. Ticked rows that leave the
  // list (filtered out / GRN made) simply drop out of the selection.
  const [selectedPoIds, setSelectedPoIds] = useState(() => new Set());
  const vendorKeyOf = (r) => String(r.record?.vendorId || r.vendorName || '');
  const tickableRows = showPending ? pendingRows.filter((r) => r.canCreate) : []; // only waiting rows on screen
  const selectedRows = tickableRows.filter((r) => selectedPoIds.has(String(r.poId)));
  const selectedVendorKey = selectedRows.length ? vendorKeyOf(selectedRows[0]) : null;
  const canTick = (r) => !selectedVendorKey || vendorKeyOf(r) === selectedVendorKey;
  const toggleSelectPo = (id) => setSelectedPoIds((cur) => {
    const next = new Set(cur); const k = String(id);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const clearSelectedPos = () => setSelectedPoIds(new Set());
  const onCreateForSelected = () => {
    if (!selectedRows.length) return;
    setEditGrn(null);
    if (selectedRows.length === 1) { setPresetPos(null); setPresetPo(selectedRows[0].record); }
    else { setPresetPo(null); setPresetPos(selectedRows.map((r) => r.record)); }
    setFormOpen(true);
  };
  const onViewPo = (r) => { navigate(`/procurement/purchase-orders/${r.poId}`); closeMenu(); };
  const runNext = (r, key) => {
    if (key === 'create') onCreateGrn(r);
    else if (key === 'complete') onEdit(r);
    else if (key === 'qc') setQcGrn(r);
    else onView(r);
  };

  // DRAFT → Open GRN + QC | Cancel | Delete. A completed GRN is edited /
  // deleted only with procurement.editGrn / procurement.deleteGrn (MD has both).
  const actionsFor = (r) => {
    if (r.__pending) {
      return [
        { key: 'po', label: 'View PO', icon: <ShoppingBag size={16} />, fn: () => onViewPo(r) },
        ...(r.canCreate ? [{ key: 'create', label: 'Create GRN', icon: <PackageCheck size={16} />, fn: () => onCreateGrn(r) }] : []),
      ];
    }
    const a = [{ key: 'view', label: isGrnCompleted(r) && !canEditGrn ? 'View (read-only)' : 'View', icon: <Eye size={16} />, fn: () => onView(r) }];
    if (isGrnDraft(r)) {
      // One form for the GRN and its Incoming QC — saved and completed there.
      a.push({ key: 'edit', label: 'Open GRN + QC', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      a.push({ key: 'cancel', label: 'Cancel', icon: <Ban size={16} />, fn: () => onCancel(r) });
    }
    if (isGrnCompleted(r)) {
      if (canEditGrn) a.push({ key: 'edit', label: 'Edit GRN', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      a.push({ key: 'qc', label: 'Incoming QC', icon: <ClipboardCheck size={16} />, fn: () => { navigate(`/procurement/grns/${r._id}#qc`); closeMenu(); } });
    }
    if (r.grnPdfUrl) a.push({ key: 'pdf', label: 'View PDF', icon: <FileDown size={16} />, fn: () => onPdf(r) });
    if (canDeleteGrn && (isGrnDraft(r) || isGrnCompleted(r) || r.grnStatus === 'CANCELLED')) {
      a.push({ key: 'delete', label: isGrnDraft(r) ? 'Delete Draft' : 'Delete GRN', icon: <Trash2 size={16} />, fn: () => onDelete(r), danger: true });
    }
    return a;
  };

  const selectColumn = {
    field: '__select', headerName: '', width: 52, sortable: false, filterable: false, disableColumnMenu: true,
    renderCell: (p) => {
      const r = p.row;
      if (!r.__pending || !r.canCreate) return null;
      const blocked = !canTick(r);
      const box = (
        <Checkbox size="small" checked={selectedPoIds.has(String(r.poId))} disabled={blocked}
          onClick={(e) => e.stopPropagation()}
          onChange={() => toggleSelectPo(r.poId)}
          inputProps={{ 'aria-label': `Select ${r.poNumber} for GRN`, 'data-testid': 'grn-pending-select' }} />
      );
      return blocked
        ? <Tooltip title="One GRN is for one vendor — clear the selection to pick another vendor"><span>{box}</span></Tooltip>
        : box;
    },
  };

  const columns = [
    ...(tickableRows.length ? [selectColumn] : []),
    serialColumn(),
    { field: 'grnNumber', headerName: 'GRN NUMBER', width: 150,
      renderCell: (p) => (p.row.__pending
        ? <Typography variant="caption" sx={{ color: '#c2410c', fontWeight: 700 }}>No GRN yet</Typography>
        : <Typography variant="body2" fontWeight={700} color="primary.main">{p.value}</Typography>) },
    // A waiting PO shows the day it became ready for GRN.
    { field: 'grnDate', headerName: 'GRN DATE', width: 100,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.row.__pending ? p.row.readyOn : p.value)}</Typography> },
    { field: 'poNumber', headerName: 'PO NUMBER', width: 150, sortable: false,
      renderCell: (p) => {
        if (p.row.isWithoutPo) return <Chip size="small" variant="outlined" color="warning" label="Without PO" sx={{ fontWeight: 700 }} />;
        const nums = p.row.poNumbers?.length ? p.row.poNumbers : [p.value];
        const [first, ...rest] = nums.filter(Boolean);
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
            <Typography variant="body2" fontWeight={600} noWrap>{first || '—'}</Typography>
            {rest.length > 0 && <Chip size="small" label={`+${rest.length} more`} title={rest.join(', ')} sx={{ fontWeight: 700, height: 18 }} />}
          </Box>
        );
      } },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1, minWidth: 160,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    // GRN and QC are one step — the QC (done on the GRN page) shows beside its GRN,
    // early in the row so it stays on screen on a laptop-width grid. Same resolver
    // as the GRN page; the list has no QC record loaded, so a GRN whose QC is not
    // completed reads "QC Pending" — never "done".
    { field: 'qcStatus', headerName: 'QC', width: 170, sortable: false,
      renderCell: (p) => (p.row.__pending
        ? <Typography variant="caption" color="text.disabled">—</Typography>
        : <GrnQcStatusChip stage={resolveGrnQcStage(p.row)} />) },
    { field: 'items', headerName: 'ITEMS', width: 75, align: 'right', headerAlign: 'right', sortable: false,
      valueGetter: (_v, row) => (row.__pending ? row.itemCount : (row.items || []).length) },
    { field: 'totalInvoiceQty', headerName: 'INVOICE QTY', width: 110, align: 'right', headerAlign: 'right',
      renderCell: (p) => (p.row.__pending ? <Typography variant="caption" color="text.disabled">—</Typography> : p.value) },
    { field: 'totalReceivedQty', headerName: 'RECEIVED QTY', width: 115, align: 'right', headerAlign: 'right',
      renderCell: (p) => (p.row.__pending ? <Typography variant="caption" color="text.disabled">—</Typography>
        : <Typography variant="body2" sx={{ color: '#0f766e', fontWeight: 700 }}>{p.value}</Typography>) },
    { field: 'totalShortQty', headerName: 'SHORT QTY', width: 100, align: 'right', headerAlign: 'right',
      renderCell: (p) => (p.row.__pending ? <Typography variant="caption" color="text.disabled">—</Typography>
        : <Typography variant="body2" sx={{ color: p.value > 0 ? '#b45309' : 'text.secondary', fontWeight: p.value > 0 ? 700 : 400 }}>{p.value || 0}</Typography>) },
    { field: 'grnStatus', headerName: 'STATUS', width: 170,
      renderCell: (p) => (p.row.__pending ? (
        <Chip size="small" label={p.row.canCreate ? 'Awaiting GRN' : (p.row.statusLabel || 'Waiting')}
          title={p.row.statusLabel} sx={p.row.canCreate ? pendingChipSx : blockedChipSx} />
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <GrnStatusChip status={p.value} />
          {isGrnCompleted(p.row) && (
            <Tooltip title={p.row.stockPostingStage ? 'Completed — stock posts at QC. Read-only: cannot be edited or deleted.' : 'Completed — stock posted. Read-only: cannot be edited or deleted.'}>
              <Box component="span" sx={{ display: 'inline-flex', color: PFMS.faint }}><Lock size={14} /></Box>
            </Tooltip>
          )}
        </Box>
      )) },
    ...stepTimingColumns(),
    // Every row the same: [next step] [eye — quick view] [⋮ — more]. The next
    // step: Create GRN (a PO ready for it), Complete GRN (draft), Do QC (QC
    // pending), else View GRN. Pinned to the right.
    rowActionsColumn((p) => {
      const r = p.row;
      const next = nextGrnStep(r);
      const label = r.__pending ? r.poNumber : r.grnNumber;
      return (
        <RowActionsCell rowId={r._id} label={label}
          onQuickView={() => setQuickRow(r)} onMenu={(e) => openMenu(e, r)}>
          {next ? (
            <Button size="small" variant={next.key === 'view' ? 'outlined' : 'contained'} disableElevation startIcon={next.icon}
              onClick={(e) => { e.stopPropagation(); runNext(r, next.key); }}
              data-testid={next.testId} aria-label={`${next.label} ${label}`} sx={actionBtnSx}>
              {next.label}
            </Button>
          ) : null}
        </RowActionsCell>
      );
    // Room for the row's Create GRN / Complete GRN / Do QC / View GRN button.
    }, { width: rowActionsWidth(120) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      {/* Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
        <Box>
          {/* GRNs + POs ready for GRN with none yet — both are on the table. */}
          <Typography sx={pfmsTitleSx}>GRN ({(stats.total || 0) + (waitingTotal || 0)})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Step 1.08 · POs whose follow-up is done come here first (Create GRN) — receive the material, then do its QC on the same form
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<Plus size={16} />} onClick={() => { setEditGrn(null); setPresetPo(null); setFormOpen(true); }}>
          New GRN
        </Button>
      </Box>

      {/* KPIs */}
      <Box sx={pfmsKpiRowSx(6)}>
        <PfmsKpiCard icon={<FileStack size={20} />}   label="Total GRNs"       value={stats.total}           color="#2563eb" {...kpiCard('total')} />
        <PfmsKpiCard icon={<Truck size={20} />}       label="Awaiting GRN"     value={waitingTotal}          color="#c2410c" {...awaitingCard} />
        <PfmsKpiCard icon={<PackageOpen size={20} />}  label="Partial Received" value={stats.partialReceived} color="#c2410c" {...kpiCard('partial')} />
        <PfmsKpiCard icon={<PackageCheck size={20} />} label="Fully Received"   value={stats.fullyReceived}   color="#16a34a" {...kpiCard('full')} />
        <PfmsKpiCard icon={<Boxes size={20} />}        label="Received Qty"     value={stats.receivedQty}     color="#0f766e" {...kpiCard('received')} />
        <PfmsKpiCard icon={<Hourglass size={20} />}    label="Pending Qty"      value={stats.pendingQty}      color="#b45309"
          onClick={() => { od.clear(); navigate('/purchase-fms/purchase-orders?poStatus=RELEASED_TO_VENDOR,PARTIAL_RECEIVED'); }} />
        <OverdueKpiCard od={od} onToggle={() => { od.toggle(); resetPage(); }} />
      </Box>

      {/* Filters — Search + Status stay visible; Vendor, PO Number, PO Type
          and the date range move into Filters, which only counts those as
          active. PO Number stays a separate EXACT filter (not a duplicate of
          Search) — Search fuzzy-matches poNumber by substring, this isolates
          one PO's GRNs precisely even when PO numbers share a prefix. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="grn-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="grn-search" size="small" fullWidth placeholder="Search GRN / vendor / invoice…"
                  value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 160, node: (
              <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                <Typography component="label" htmlFor="grn-status" sx={pfmsFieldLabelSx}>Status</Typography>
                <TextField id="grn-status" size="small" select fullWidth value={statusFilter}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setStatusFilter)(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  <MenuItem value={AWAITING}>AWAITING GRN</MenuItem>
                  {kpi.menuOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                  {GRN_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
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
              key: 'poNumber', width: 150, active: Boolean(poNumber),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 130 }}>
                  <TextField size="small" fullWidth label="PO Number" value={poNumber} onChange={(e) => onFilterChange(setPoNumber)(e.target.value)} />
                </Box>
              ),
            },
            {
              key: 'poType', width: 150, active: Boolean(poTypeFilter),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 130 }}>
                  <TextField size="small" select fullWidth label="PO Type" value={poTypeFilter}
                    InputLabelProps={{ shrink: true }}
                    SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setPoTypeFilter)(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    <MenuItem value="false">Against PO</MenuItem>
                    <MenuItem value="true">Without PO</MenuItem>
                  </TextField>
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
                  <DateInputDDMMYYYY size="small" label="To" fullWidth value={to} onChange={onFilterChange(setTo)} sx={{ width: '100%' }} />
                </Box>
              ),
            },
          ]}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      <OverdueBanner od={od} noun="GRNs" onClear={() => { od.clear(); resetPage(); }} />

      {/* Grid */}
      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          getRowId={(r) => r._id}
          loading={od.active ? (od.isFetching && !od.rows.length)
            : awaitingOnly ? queueFetching && !pendingRows.length
              : isLoading || isFetching || (showPending && queueFetching && !queueRes)}
          localeText={{ noRowsLabel: od.active ? 'No overdue GRNs'
            : awaitingOnly ? 'No PO is waiting for its GRN'
              : listEmptyLabel({ isError, filtered: anyFilterActive, empty: 'No GRNs yet' }) }}
          paginationMode={awaitingOnly ? 'client' : 'server'}
          rowCount={awaitingOnly ? undefined : od.active ? od.total : data?.meta?.total || 0}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps} {...rowActionsGridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          rowHeight={50}
          columnHeaderHeight={44}
          getRowClassName={(p) => [rowNav.gridProps.getRowClassName?.(p), p.row.__pending ? 'grn-row-pending' : ''].filter(Boolean).join(' ')}
          sx={[{ border: 0, '& .grn-row-pending': { bgcolor: '#fff7ed' }, '& .grn-row-pending:hover': { bgcolor: '#ffedd5' } }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      {/* Ticked waiting POs: how many, and one Create GRN for all of them. */}
      {selectedRows.length > 0 && (
        <Paper elevation={8} data-testid="grn-pending-bulk-bar"
          sx={{
            position: 'sticky', bottom: 12, zIndex: 6, alignSelf: 'center', maxWidth: '100%',
            display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap',
            px: 2, py: 1.1, borderRadius: '12px', border: '1px solid #bfdbfe', bgcolor: '#fff',
          }}>
          <Chip color="primary" label={`${selectedRows.length} PO${selectedRows.length === 1 ? '' : 's'} selected`} sx={{ fontWeight: 800 }} data-testid="grn-pending-selected-count" />
          <Typography variant="body2" color="text.secondary">
            {selectedRows[0].vendorName || '1 vendor'} · one GRN
          </Typography>
          <Button variant="contained" startIcon={<Plus size={16} />} onClick={onCreateForSelected} data-testid="grn-pending-create-selected">
            Create GRN for {selectedRows.length} PO{selectedRows.length === 1 ? '' : 's'}
          </Button>
          <Button size="small" onClick={clearSelectedPos} data-testid="grn-pending-clear">Clear</Button>
        </Paper>
      )}

      {/* Row actions */}
      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />

      {/* Form + dialogs */}
      <GrnFormDialog open={formOpen} grn={editGrn} presetPo={editGrn ? null : presetPo} presetPos={editGrn ? null : presetPos} correct={isGrnCompleted(editGrn)} onClose={(_saved, created) => {
        setFormOpen(false); setEditGrn(null); setPresetPo(null); setPresetPos(null);
        if (created?._id) clearSelectedPos();
        // A new GRN opens on its page, where Complete, MD approval and the QC section sit together.
        if (created?._id && !editGrn) navigate(`/procurement/grns/${created._id}`);
      }} />
      {/* Do QC: the same GRN + QC form, the GRN held read-only and its QC open. */}
      <GrnFormDialog open={Boolean(qcGrn)} grn={qcGrn} onClose={() => setQcGrn(null)} />
      <GrnPdfPreview open={Boolean(pdfGrn)} grn={pdfGrn} onClose={() => setPdfGrn(null)} />
      <GrnDeleteDialog open={Boolean(deleteTarget)} grn={deleteTarget} onClose={() => setDeleteTarget(null)} />
      <RowQuickViewDialog open={Boolean(quickRow?.__pending)} onClose={() => setQuickRow(null)}
        title="Awaiting GRN" number={quickRow?.poNumber}
        status={quickRow?.__pending ? <Chip size="small" label={quickRow.canCreate ? 'Ready for GRN' : (quickRow.statusLabel || 'Waiting')} sx={quickRow.canCreate ? pendingChipSx : blockedChipSx} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow?.__pending ? [
          { label: 'PO Number', value: quickRow.poNumber },
          { label: 'Ready On', value: fmtDate(quickRow.readyOn) },
          { label: 'Items', value: quickRow.itemCount },
          { label: 'Status', value: quickRow.statusLabel },
        ] : []}
        openFullLabel={quickRow?.canCreate ? 'Create GRN' : 'Open the PO'}
        onOpenFull={quickRow?.__pending ? () => { const r = quickRow; setQuickRow(null); if (r.canCreate) onCreateGrn(r); else onViewPo(r); } : undefined} />
      <RowQuickViewDialog open={Boolean(quickRow) && !quickRow.__pending} onClose={() => setQuickRow(null)}
        title="GRN Details" number={quickRow?.grnNumber}
        status={quickRow ? <GrnStatusChip status={quickRow.grnStatus} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow ? [
          { label: 'GRN Date', value: fmtDate(quickRow.grnDate) },
          { label: 'PO Number', value: quickRow.isWithoutPo ? 'Without PO' : (quickRow.poNumbers?.length ? quickRow.poNumbers : [quickRow.poNumber]).filter(Boolean).join(', ') },
          { label: 'QC', value: <GrnQcStatusChip stage={resolveGrnQcStage(quickRow)} /> },
          { label: 'Items', value: (quickRow.items || []).length },
          { label: 'Invoice Qty', value: quickRow.totalInvoiceQty },
          { label: 'Received Qty', value: quickRow.totalReceivedQty },
          { label: 'Short Qty', value: quickRow.totalShortQty || 0 },
        ] : []}
        openFullLabel="Open full GRN" onOpenFull={quickRow ? () => onView(quickRow) : undefined} />
    </Box>
  );
};

export default GrnList;
