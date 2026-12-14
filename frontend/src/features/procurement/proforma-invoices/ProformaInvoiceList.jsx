import React, { useState, useRef } from 'react';
import { serialColumn } from '../components/serialNumber';
import { stepTimingColumns } from '../components/stepTimingColumns';
import {
  Box, Typography, Paper, TextField, InputAdornment, Button, MenuItem, Autocomplete,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, Plus, Eye, Pencil, Ban,
  FileDown, ReceiptText, Hourglass, BadgeCheck, Wallet, CircleSlash, Upload,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSnackbar } from 'notistack';
import {
  useGetProformaInvoicesQuery,
  useGetProformaInvoiceStatsQuery,
  useCancelProformaInvoiceMutation,
  useDeleteProformaInvoiceMutation,
} from '../../../store/api/procurementApi';
import { useGetPartiesQuery } from '../../../store/api/partyApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { PiStatusChip, PI_STATUSES, fmtINR, fmtDate } from './piMeta';
import ProformaInvoiceFormDrawer from './ProformaInvoiceFormDrawer';
import ProformaInvoiceApprovalDialog from './ProformaInvoiceApprovalDialog';
import ProformaInvoicePdfPreview from './ProformaInvoicePdfPreview';
import PfmsKpiCard from '../components/PfmsKpiCard';
import useStepOverdue from '../components/useStepOverdue';
import OverdueKpiCard, { OverdueBanner } from '../components/OverdueKpiCard';
import { useKpiFilter, listEmptyLabel } from '../components/useKpiFilter';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import RowQuickViewDialog from '../common/RowQuickViewDialog';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { usePermissions } from '../../../hooks/usePermission';
import useRecordDelete from '../components/useRecordDelete';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx, rowActionsWidth } from '../components/rowActionsColumn';
const sumQty = (items, key) => (items || []).reduce((s, it) => s + (Number(it[key]) || 0), 0);

const ProformaInvoiceList = () => {
  const navigate = useNavigate();
  const rowNav = useRowNavigation({ to: (r) => `/procurement/proforma-invoices/${r._id}?step=1.06` });
  const { enqueueSnackbar } = useSnackbar();

  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [vendorFilter, setVendorFilter] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // Any filter change returns to page 1 — a narrower result set can otherwise
  // leave the grid parked on a page that no longer exists.
  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // "Filters" covers Vendor, From and To — Status stays always visible
  // (it's the one field everyone filters by first on this screen).
  const secondaryCount = [vendorFilter, from, to].filter(Boolean).length;
  const clearSecondary = () => { setVendorFilter(null); setFrom(''); setTo(''); resetPage(); };
  // KPI cards filter by exactly what they count (proformaInvoice.service
  // getStats). There is no PI approval: "Pending" = not yet with Advance
  // Payment (a draft without its document) and not cancelled (a cancelled PI
  // keeps its approvalStatus); "Sent to Advance" = moved on to Step 1.7.
  const kpi = useKpiFilter({
    statusFilter, setStatusFilter, resetPage,
    defs: {
      total:     {},
      pending:   { params: { approvalStatus: 'PENDING', piStatus: PI_STATUSES.filter((s) => s !== 'CANCELLED').join(',') }, label: 'PENDING — NOT YET IN ADVANCE PAYMENT' },
      approved:  { params: { approvalStatus: 'APPROVED' }, label: 'SENT TO ADVANCE PAYMENT' },
      ready:     { status: 'READY_FOR_ADVANCE_PAYMENT' },
      cancelled: { status: 'CANCELLED' },
    },
  });
  // Overdue card: every PI form whose step is past its planned time (whole list).
  const od = useStepOverdue({ url: '/procurement/proforma-invoices', tag: 'ProformaInvoice' });
  const kpiCard = (k) => ({ active: kpi.isActive(k) && !od.active, onClick: () => { od.clear(); kpi.select(k); } });
  const anyFilterActive = Boolean(search || statusFilter || kpi.key || secondaryCount);
  const clearAll = () => { resetSearch(); setStatusFilter(''); kpi.clear(); clearSecondary(); };

  const [formOpen, setFormOpen] = useState(false);
  const [editPi, setEditPi] = useState(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [activePi, setActivePi] = useState(null);
  const menuRef = useRef(null); // the ⋮ menu — RowActionsMenu owns its open state
  const [quickRow, setQuickRow] = useState(null); // row whose quick view is open

  const queryArgs = {
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    sort: '-createdAt',
    search: search || undefined,
    vendorId: vendorFilter?._id || undefined,
    piStatus: statusFilter || undefined,
    ...kpi.params,
    ...(from ? { 'piDate[gte]': `${from}T00:00:00` } : {}),
    ...(to ? { 'piDate[lte]': `${to}T23:59:59` } : {}),
  };
  const { data, isLoading, isFetching, isError } = useGetProformaInvoicesQuery(queryArgs);
  const { data: statsRes } = useGetProformaInvoiceStatsQuery();
  const stats = statsRes?.data || {};
  const { data: partiesRes } = useGetPartiesQuery({ limit: 500, sort: 'name' });
  const [cancelPi] = useCancelProformaInvoiceMutation();

  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();

  const onView = (r) => { navigate(`/procurement/proforma-invoices/${r._id}?step=1.06`); closeMenu(); };
  const onEdit = (r) => { setEditPi(r); setFormOpen(true); closeMenu(); };
  const onApprove = (r) => { setActivePi(r); setApprovalOpen(true); closeMenu(); };
  const onPdf = (r) => { setActivePi(r); setPdfOpen(true); closeMenu(); };
  const onCancel = async (r) => {
    closeMenu();
    try { await cancelPi({ id: r._id }).unwrap(); enqueueSnackbar('PI cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // Delete — any status, with the step's delete permission (MD has all). The
  // server refuses while a later step rests on the record, and names it.
  const [removePi] = useDeleteProformaInvoiceMutation();
  const canDeleteRecord = usePermissions().can('procurement.deleteProformaInvoice');
  const del = useRecordDelete({
    type: 'PI', what: 'PI', numberOf: (r) => r.piNumber, remove: removePi,
    needsReason: (r) => !(['DRAFT', 'RECEIVED'].includes(r.piStatus) && r.approvalStatus !== 'APPROVED'),
    consequence: () => 'The PI is removed and its PO goes back to "no PI". Not allowed while an advance payment or vendor invoice uses it.',
  });

  const actionsFor = (r) => {
    const a = [{ key: 'view', label: 'View', icon: <Eye size={16} />, fn: () => onView(r) }];
    const editable = ['DRAFT', 'RECEIVED'].includes(r.piStatus) && r.approvalStatus !== 'APPROVED';
    if (editable) {
      a.push({ key: 'edit', label: 'Edit Draft', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      // An older PI (saved before "no PI approval") still waiting with its document.
      if (r.piDocument?.fileUrl) a.push({ key: 'approve', label: 'Send to Advance Payment', icon: <Wallet size={16} />, fn: () => onApprove(r) });
    }
    if (r.piStatus !== 'CANCELLED') {
      a.push({ key: 'cancel', label: 'Cancel', icon: <Ban size={16} />, fn: () => onCancel(r) });
    }
    // The document preview is always the last item.
    if (r.piDocument?.fileUrl) {
      a.push({ key: 'pdf', label: 'Download PI', icon: <FileDown size={16} />, fn: () => onPdf(r) });
    }
    if (canDeleteRecord) a.push(del.action(r));
    return a;
  };

  const columns = [
    serialColumn(),
    { field: 'piDate', headerName: 'PI DATE', width: 95,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'piNumber', headerName: 'PI NUMBER', width: 120,
      renderCell: (p) => <Typography variant="body2" fontWeight={700} color="primary.main">{p.value}</Typography> },
    { field: 'poNumber', headerName: 'PO NUMBER', width: 140,
      renderCell: (p) => <Typography variant="body2" fontWeight={600}>{p.value || '—'}</Typography> },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1, minWidth: 150,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    { field: 'description', headerName: 'DESCRIPTION', flex: 1, minWidth: 160, sortable: false,
      valueGetter: (_v, row) => {
        const items = row.items || [];
        if (!items.length) return '—';
        return items.length === 1 ? items[0].itemName : `${items[0].itemName} +${items.length - 1} more`;
      },
      renderCell: (p) => <Typography variant="body2" color="text.secondary" noWrap>{p.value}</Typography> },
    { field: 'qty', headerName: 'QTY', width: 75, align: 'right', headerAlign: 'right', sortable: false,
      valueGetter: (_v, row) => sumQty(row.items, 'quantity') },
    { field: 'receivedQty', headerName: 'RECEIVED', width: 90, align: 'right', headerAlign: 'right', sortable: false,
      valueGetter: (_v, row) => sumQty(row.items, 'receivedQty') },
    { field: 'balanceQty', headerName: 'BALANCE QTY', width: 105, align: 'right', headerAlign: 'right', sortable: false,
      valueGetter: (_v, row) => sumQty(row.items, 'balanceQty') },
    { field: 'totalValue', headerName: 'TOTAL VALUE', width: 120, align: 'right', headerAlign: 'right',
      renderCell: (p) => <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtINR(p.value)}</Typography> },
    { field: 'paidAmount', headerName: 'PAID', width: 100, align: 'right', headerAlign: 'right',
      renderCell: (p) => <Typography variant="body2" sx={{ color: '#0f766e', fontVariantNumeric: 'tabular-nums' }}>{fmtINR(p.value)}</Typography> },
    { field: 'balanceAmount', headerName: 'BALANCE AMT', width: 115, align: 'right', headerAlign: 'right',
      renderCell: (p) => <Typography variant="body2" sx={{ color: p.value > 0 ? '#b45309' : '#0f766e', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtINR(p.value)}</Typography> },
    { field: 'piStatus', headerName: 'STATUS', width: 150,
      renderCell: (p) => <PiStatusChip status={p.value} /> },
    ...stepTimingColumns(),
    // [the row's next step] [eye — quick view] [⋮ — View (the full page, also
    // the row click) and the rest]. Pinned to the right. The only next step
    // here is Upload PI, for a draft without its document: saved with it, the
    // PI goes to Advance Payment by itself (no PI approval, nothing to send).
    // A PI already holding its document moves on by itself — on save, and the
    // backend moves older ones at startup (sendWaitingPisToAdvance).
    rowActionsColumn((p) => {
      const r = p.row;
      const waiting = ['DRAFT', 'RECEIVED'].includes(r.piStatus) && r.approvalStatus !== 'APPROVED';
      const next = waiting && !r.piDocument?.fileUrl
        ? { label: 'Upload PI', icon: <Upload size={14} />, fn: () => onEdit(r), testId: 'pi-row-upload' }
        : null;
      return (
        <RowActionsCell rowId={r._id} label={r.piNumber}
          onQuickView={() => setQuickRow(r)} onMenu={(e) => openMenu(e, r)}>
          {next ? (
            <Button size="small" variant="contained" disableElevation startIcon={next.icon}
              onClick={(e) => { e.stopPropagation(); next.fn(); }}
              data-testid={next.testId} aria-label={`${next.label} ${r.piNumber}`}
              sx={{ px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
              {next.label}
            </Button>
          ) : null}
        </RowActionsCell>
      );
    // Room for the row's Upload PI button.
    }, { width: rowActionsWidth(104) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      {/* Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
        <Box>
          <Typography sx={pfmsTitleSx}>PI Forms ({stats.total || 0})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Step 1.6 · Proforma Invoice — save the vendor's PI with its document and it goes straight to Advance Payment (1.07)
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<Plus size={16} />} onClick={() => { setEditPi(null); setFormOpen(true); }}>
          New PI
        </Button>
      </Box>

      {/* KPIs */}
      <Box sx={pfmsKpiRowSx(5)}>
        <PfmsKpiCard icon={<ReceiptText size={20} />} label="Total PI"          value={stats.total}           color="#2563eb" {...kpiCard('total')} />
        <PfmsKpiCard icon={<Hourglass size={20} />}   label="Pending"           value={stats.pendingApproval} color="#b45309" {...kpiCard('pending')} />
        <PfmsKpiCard icon={<BadgeCheck size={20} />}  label="Sent to Advance"   value={stats.approved}        color="#0f766e" {...kpiCard('approved')} />
        <PfmsKpiCard icon={<Wallet size={20} />}      label="Ready For Payment" value={stats.readyForPayment} color="#16a34a" {...kpiCard('ready')} />
        <PfmsKpiCard icon={<CircleSlash size={20} />} label="Cancelled"         value={stats.cancelled}       color="#be123c" {...kpiCard('cancelled')} />
        <OverdueKpiCard od={od} onToggle={() => { od.toggle(); resetPage(); }} />
      </Box>

      {/* Filters — compact single row: Search + PI Status stay visible (the
          two fields most PI lookups start from); Vendor and the date range
          move into Filters, which only counts THOSE as active. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="pi-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="pi-search" size="small" fullWidth placeholder="Search PI / PO / vendor…"
                  value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 170, node: (
              <Box sx={{ flex: '0 1 170px', minWidth: 150 }}>
                <Typography component="label" htmlFor="pi-status" sx={pfmsFieldLabelSx}>PI Status</Typography>
                <TextField id="pi-status" size="small" select fullWidth value={kpi.menuValue}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => kpi.onMenuChange(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {kpi.menuOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                  {PI_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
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

      <OverdueBanner od={od} noun="PI forms" onClear={() => { od.clear(); resetPage(); }} />

      {/* Grid */}
      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid
          rows={od.active ? od.pageRows(paginationModel) : data?.data || []}
          columns={columns}
          getRowId={(r) => r._id}
          loading={od.active ? (od.isFetching && !od.rows.length) : isLoading || isFetching}
          localeText={{ noRowsLabel: od.active ? 'No overdue PI forms' : listEmptyLabel({ isError, filtered: anyFilterActive, empty: 'No proforma invoices yet' }) }}
          paginationMode="server"
          rowCount={od.active ? od.total : data?.meta?.total || 0}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps} {...rowActionsGridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          rowHeight={50}
          columnHeaderHeight={44}
          sx={[{ border: 0 }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      {/* Row actions */}
      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />
      {del.dialog}

      {/* Form + dialogs */}
      <ProformaInvoiceFormDrawer open={formOpen} pi={editPi} onClose={() => { setFormOpen(false); setEditPi(null); }} />
      <ProformaInvoiceApprovalDialog open={approvalOpen} pi={activePi} onClose={() => { setApprovalOpen(false); setActivePi(null); }} />
      <ProformaInvoicePdfPreview open={pdfOpen} pi={activePi} onClose={() => { setPdfOpen(false); setActivePi(null); }} />
      <RowQuickViewDialog open={Boolean(quickRow)} onClose={() => setQuickRow(null)}
        title="PI Details" number={quickRow?.piNumber}
        status={quickRow ? <PiStatusChip status={quickRow.piStatus} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow ? [
          { label: 'PI Date', value: fmtDate(quickRow.piDate) },
          { label: 'PO Number', value: quickRow.poNumber },
          { label: 'Qty', value: sumQty(quickRow.items, 'quantity') },
          { label: 'Received', value: sumQty(quickRow.items, 'receivedQty') },
          { label: 'Balance Qty', value: sumQty(quickRow.items, 'balanceQty') },
          { label: 'Total Value', value: fmtINR(quickRow.totalValue) },
          { label: 'Paid', value: fmtINR(quickRow.paidAmount) },
          { label: 'Balance Amt', value: fmtINR(quickRow.balanceAmount) },
          { label: 'Items', value: (quickRow.items || []).map((it) => it.itemName).filter(Boolean).join(', '), span: 2 },
        ] : []}
        openFullLabel="Open full PI" onOpenFull={quickRow ? () => onView(quickRow) : undefined} />
    </Box>
  );
};

export default ProformaInvoiceList;
