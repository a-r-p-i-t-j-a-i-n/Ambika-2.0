import React, { useMemo, useRef, useState } from 'react';
import { Box, Typography, Paper, TextField, InputAdornment, Button, Chip, MenuItem } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { Search, ClipboardCheck, Pencil, Eye, Hourglass, CircleCheck, CircleAlert, XCircle, FileDown, PackageCheck, FilePen } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetIncomingQcsQuery, useGetIncomingQcStatsQuery, useGetStepQueueQuery } from '../../../store/api/procurementApi';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { serialColumn } from '../components/serialNumber';
import PfmsKpiCard from '../components/PfmsKpiCard';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx, rowActionsWidth } from '../components/rowActionsColumn';
import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import { resolveFileUrl } from '../../../utils/fileUrl';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, pfmsKpiRowSx, ALL_WHEN_UNSET } from '../pfmsTheme';
import { QcStatusChip, fmtDate } from './qcMeta';
import { round2 } from './qcForm';
import GrnFormDialog from '../grn/GrnFormDialog';

/**
 * Step 1.09 · Incoming QC — the QC of each received PO, in one simple list.
 *
 * On top: GRNs whose QC is still to do (the step's INCOMING_QC queue — received
 * GRNs with QC pending or drafted, and internal-service indents), each with
 * Do QC / Edit QC. That opens the same GRN + QC form as the GRN step, with the
 * GRN held read-only and its QC open. Below: the QC records themselves (a
 * completed QC is read-only — its stock is already posted — so it has View).
 * The full QC register (cancel, delete, service QCs) is the step's other tab.
 */
const AWAITING = 'awaiting';
const STATUS_OPTIONS = [
  { value: AWAITING, label: 'AWAITING QC' },
  { value: 'DRAFT,IN_PROGRESS', label: 'QC DRAFT' },
  { value: 'PASSED,FAILED,PARTIAL', label: 'QC COMPLETED' },
  { value: 'PASSED', label: 'PASSED' },
  { value: 'PARTIAL', label: 'PARTIAL' },
  { value: 'FAILED', label: 'FAILED' },
  { value: 'CANCELLED', label: 'CANCELLED' },
];
const DRAFT_STATUSES = ['DRAFT', 'IN_PROGRESS'];
const actionBtnSx = { px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' };
const awaitingChipSx = { fontWeight: 700, bgcolor: '#ffedd5', color: '#c2410c', border: '1px solid #fdba74' };
const draftChipSx = { fontWeight: 700, bgcolor: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe' };
const dash = <Typography variant="caption" color="text.disabled">—</Typography>;

// A queue row (backend stepQueue INCOMING_QC) as a row of this table.
const toPendingRow = (q) => {
  const g = q.record || {};
  const isGrn = q.entityType !== 'INDENT';
  return {
    _id: `pending-${q._id}`,
    __pending: true,
    isGrn,
    started: q.state === 'IN_PROGRESS',
    sourceId: q._id,
    grnNumber: isGrn ? q.number : '',
    indentNumber: isGrn ? '' : q.number,
    poNumbers: isGrn ? (g.poNumbers?.length ? g.poNumbers : [g.poNumber]).filter(Boolean) : [],
    isWithoutPo: Boolean(g.isWithoutPo),
    vendorName: q.vendorName,
    date: q.date,
    totalReceived: isGrn ? round2((g.items || []).reduce((s, it) => s + (Number(it.receivedQty) || 0), 0)) : null,
    statusLabel: q.statusLabel,
    link: q.link,
    record: g,
  };
};

const QcByPoList = () => {
  const navigate = useNavigate();
  const rowNav = useRowNavigation({
    to: (r) => (r.__pending ? (r.isGrn ? `/procurement/grns/${r.sourceId}?step=1.09` : r.link) : `/procurement/incoming-qc/${r._id}`),
  });
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search] = useDebouncedSearch('');
  const [statusFilter, setStatusFilter] = useState('');
  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const pickStatus = (v) => { setStatusFilter((cur) => (cur === v ? '' : v)); resetPage(); };
  const awaitingOnly = statusFilter === AWAITING;

  // What waits for its QC — always the first rows of the first page (not under a status filter).
  const { data: queueRes, isFetching: queueFetching } = useGetStepQueueQuery({ queue: 'INCOMING_QC', limit: 500, search: search || undefined });
  const waitingTotal = queueRes?.data?.unfilteredTotal;
  const pendingRows = useMemo(() => (queueRes?.data?.rows || []).map(toPendingRow), [queueRes]);
  const showPending = awaitingOnly || (!statusFilter && paginationModel.page === 0);

  const { data, isLoading, isFetching, isError } = useGetIncomingQcsQuery({
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    sort: '-createdAt',
    search: search || undefined,
    qcStatus: (!awaitingOnly && statusFilter) || undefined,
  }, { skip: awaitingOnly });
  // A GRN's draft QC already shows as that GRN's waiting row (Edit QC) — listed once.
  const pendingGrnIds = useMemo(() => new Set(pendingRows.filter((r) => r.isGrn).map((r) => String(r.sourceId))), [pendingRows]);
  const records = (data?.data || []).filter((q) => !(showPending && DRAFT_STATUSES.includes(q.qcStatus) && q.grnId && pendingGrnIds.has(String(q.grnId))));
  const rows = awaitingOnly ? pendingRows : [...(showPending ? pendingRows : []), ...records];

  const { data: statsRes } = useGetIncomingQcStatsQuery();
  const stats = statsRes?.data || {};
  const completed = (stats.passed || 0) + (stats.partial || 0) + (stats.failed || 0);

  // The GRN + QC form, opened on a GRN for its QC.
  const [qcGrn, setQcGrn] = useState(null);
  const menuRef = useRef(null);
  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();
  const openQc = (r) => {
    closeMenu();
    if (r.__pending) {
      if (r.isGrn) setQcGrn(r.record);
      else navigate(r.link);
    } else if (r.grnId && DRAFT_STATUSES.includes(r.qcStatus)) setQcGrn({ _id: r.grnId });
    else navigate(`/procurement/incoming-qc/${r._id}`);
  };

  // The row's one button: Do QC (nothing entered yet) · Edit QC (a draft) · View (completed / cancelled).
  const nextOf = (r) => {
    if (r.__pending) {
      if (!r.isGrn) return { label: 'Open', icon: <ClipboardCheck size={14} />, testId: 'qc-row-open', contained: true };
      return r.started
        ? { label: 'Edit QC', icon: <Pencil size={14} />, testId: 'qc-row-edit', contained: true }
        : { label: 'Do QC', icon: <ClipboardCheck size={14} />, testId: 'qc-row-do', contained: true };
    }
    if (DRAFT_STATUSES.includes(r.qcStatus)) return { label: 'Edit QC', icon: <Pencil size={14} />, testId: 'qc-row-edit', contained: true };
    return { label: 'View', icon: <Eye size={14} />, testId: 'qc-row-view', contained: false };
  };

  const actionsFor = (r) => {
    const a = [];
    if (!r.__pending) a.push({ key: 'view', label: 'View QC record', icon: <Eye size={16} />, fn: () => { closeMenu(); navigate(`/procurement/incoming-qc/${r._id}`); } });
    const grnId = r.__pending ? (r.isGrn ? r.sourceId : null) : r.grnId;
    if (grnId) a.push({ key: 'grn', label: 'Open GRN', icon: <PackageCheck size={16} />, fn: () => { closeMenu(); navigate(`/procurement/grns/${grnId}`); } });
    if (r.qcPdfUrl) a.push({ key: 'pdf', label: 'Download QC Report', icon: <FileDown size={16} />, fn: () => { closeMenu(); window.open(resolveFileUrl(r.qcPdfUrl), '_blank'); } });
    if (r.__pending && !r.isGrn) a.push({ key: 'open', label: 'Open indent', icon: <ClipboardCheck size={16} />, fn: () => openQc(r) });
    return a;
  };

  const qty = (v, color) => (v == null ? dash : <Typography variant="body2" sx={{ fontWeight: 700, color: color || PFMS.ink }}>{v}</Typography>);
  const columns = [
    serialColumn(),
    { field: 'poNumber', headerName: 'PO NUMBER', width: 128, sortable: false,
      renderCell: (p) => {
        const r = p.row;
        if (r.__pending && !r.isGrn) return <Chip size="small" variant="outlined" label="Internal service" sx={{ fontWeight: 700 }} />;
        if (r.isWithoutPo || (!r.__pending && r.grnId && !r.poNumber)) return <Chip size="small" variant="outlined" color="warning" label="Without PO" sx={{ fontWeight: 700 }} />;
        const nums = r.__pending ? r.poNumbers : [r.poNumber].filter(Boolean);
        const [first, ...rest] = nums;
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} color="primary.main" noWrap>{first || '—'}</Typography>
            {rest.length > 0 && <Chip size="small" label={`+${rest.length}`} title={rest.join(', ')} sx={{ fontWeight: 700, height: 18 }} />}
          </Box>
        );
      } },
    { field: 'grnNumber', headerName: 'GRN / INDENT', width: 115, sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.row.grnNumber || p.row.indentNumber || '—'}</Typography> },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1, minWidth: 100,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    { field: 'qcNumber', headerName: 'QC NO / DATE', width: 112, sortable: false,
      renderCell: (p) => (p.row.__pending ? dash : (
        <Box sx={{ minWidth: 0, lineHeight: 1.2 }}>
          <Typography variant="body2" fontWeight={600} noWrap sx={{ lineHeight: 1.25 }}>{p.value}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', lineHeight: 1.2 }}>{fmtDate(p.row.qcDate)}</Typography>
        </Box>
      )) },
    { field: 'totalReceived', headerName: 'RECEIVED', width: 84, align: 'right', headerAlign: 'right', sortable: false,
      renderCell: (p) => qty(p.value, '#1d4ed8') },
    { field: 'totalAccepted', headerName: 'ACCEPTED', width: 84, align: 'right', headerAlign: 'right', sortable: false,
      renderCell: (p) => (p.row.__pending ? dash : qty(p.value, '#047857')) },
    { field: 'totalRejected', headerName: 'REJECTED', width: 84, align: 'right', headerAlign: 'right', sortable: false,
      renderCell: (p) => (p.row.__pending ? dash : qty(p.value, p.value > 0 ? '#be123c' : PFMS.sub)) },
    { field: 'qcStatus', headerName: 'QC STATUS', width: 108, sortable: false,
      renderCell: (p) => (p.row.__pending
        ? <Chip size="small" label={p.row.started ? 'QC Draft' : 'Awaiting QC'} title={p.row.statusLabel} sx={p.row.started ? draftChipSx : awaitingChipSx} />
        : <QcStatusChip status={p.value} />) },
    rowActionsColumn((p) => {
      const r = p.row;
      const next = nextOf(r);
      const label = r.grnNumber || r.indentNumber || r.qcNumber;
      return (
        <RowActionsCell rowId={r._id} label={label} onMenu={(e) => openMenu(e, r)}>
          <Button size="small" variant={next.contained ? 'contained' : 'outlined'} disableElevation startIcon={next.icon}
            onClick={(e) => { e.stopPropagation(); openQc(r); }} data-testid={next.testId}
            aria-label={`${next.label} ${label}`} sx={actionBtnSx}>
            {next.label}
          </Button>
        </RowActionsCell>
      );
    }, { width: rowActionsWidth(96) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      <Box>
        <Typography sx={pfmsTitleSx}>Incoming QC ({(waitingTotal || 0) + completed})</Typography>
        <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
          Step 1.09 · The QC of each received PO — Do QC / Edit QC opens the GRN + QC form (Accepted + Rejected = Received); accepted material posts to stock when the QC is completed
        </Typography>
      </Box>

      <Box sx={pfmsKpiRowSx(5)}>
        <PfmsKpiCard icon={<Hourglass size={20} />} label="Awaiting QC" value={waitingTotal} color="#c2410c" active={awaitingOnly} onClick={() => pickStatus(AWAITING)} testId="qc-kpi-awaiting" />
        <PfmsKpiCard icon={<FilePen size={20} />} label="QC Drafts" value={stats.pending} color="#4338ca" active={statusFilter === 'DRAFT,IN_PROGRESS'} onClick={() => pickStatus('DRAFT,IN_PROGRESS')} />
        <PfmsKpiCard icon={<CircleCheck size={20} />} label="Passed" value={stats.passed} color="#16a34a" active={statusFilter === 'PASSED'} onClick={() => pickStatus('PASSED')} />
        <PfmsKpiCard icon={<CircleAlert size={20} />} label="Partial" value={stats.partial} color="#b45309" active={statusFilter === 'PARTIAL'} onClick={() => pickStatus('PARTIAL')} />
        <PfmsKpiCard icon={<XCircle size={20} />} label="Failed" value={stats.failed} color="#be123c" active={statusFilter === 'FAILED'} onClick={() => pickStatus('FAILED')} />
      </Box>

      <Paper sx={{ ...pfmsCardSx, p: 1.25, display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
          <Typography component="label" htmlFor="qc-step-search" sx={pfmsFieldLabelSx}>Search</Typography>
          <TextField id="qc-step-search" size="small" fullWidth placeholder="Search QC / GRN / PO / vendor…"
            value={searchInput} onChange={(e) => { setSearchInput(e.target.value); resetPage(); }}
            InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
        </Box>
        <Box sx={{ flex: '0 1 200px', minWidth: 160 }}>
          <Typography component="label" htmlFor="qc-step-status" sx={pfmsFieldLabelSx}>Status</Typography>
          <TextField id="qc-step-status" size="small" select fullWidth value={statusFilter} SelectProps={ALL_WHEN_UNSET}
            onChange={(e) => { setStatusFilter(e.target.value); resetPage(); }}>
            <MenuItem value="">All</MenuItem>
            {STATUS_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
        </Box>
      </Paper>

      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          getRowId={(r) => r._id}
          loading={awaitingOnly ? queueFetching && !pendingRows.length : isLoading || isFetching || (showPending && queueFetching && !queueRes)}
          localeText={{ noRowsLabel: awaitingOnly ? 'Nothing is waiting for QC' : isError ? 'Could not load the QC records' : 'No QC yet' }}
          paginationMode={awaitingOnly ? 'client' : 'server'}
          rowCount={awaitingOnly ? undefined : data?.meta?.total || 0}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps} {...rowActionsGridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          rowHeight={50}
          columnHeaderHeight={44}
          getRowClassName={(p) => [rowNav.gridProps.getRowClassName?.(p), p.row.__pending ? 'qc-row-pending' : ''].filter(Boolean).join(' ')}
          sx={[{ border: 0, '& .qc-row-pending': { bgcolor: '#fff7ed' }, '& .qc-row-pending:hover': { bgcolor: '#ffedd5' } }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />
      <GrnFormDialog open={Boolean(qcGrn)} grn={qcGrn} onClose={() => setQcGrn(null)} />
    </Box>
  );
};

export default QcByPoList;
