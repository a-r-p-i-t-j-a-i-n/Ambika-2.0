import React, { useState, useRef } from 'react';
import { serialColumn } from '../components/serialNumber';
import { stepTimingColumns } from '../components/stepTimingColumns';
import {
  Box, Typography, Paper, TextField, InputAdornment, Button, MenuItem, Autocomplete, Alert,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, Plus, Eye, Pencil, Send, Ban, FileDown,
  Banknote, FileStack, Coins, CheckCheck, Wallet,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  useGetVouchersQuery,
  useGetVoucherStatsQuery,
  useDeleteVoucherMutation,
  useGenerateVoucherPdfMutation,
} from '../../../store/api/procurementApi';
import { useGetPartiesQuery } from '../../../store/api/partyApi';
import { useGetVendorsQuery } from '../../../store/api/vendorApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { VoucherStatusChip, VoucherTypeChip, VOUCHER_STATUSES, VOUCHER_TYPES, EXPENSE_CATEGORIES, PAYMENT_MODES, fmtINR, fmtDate, expenseTypeOf, expenseTypeMeta } from './voucherMeta';
import VoucherFormDialog from './VoucherFormDialog';
import VoucherSignApproveDialog from './VoucherSignApproveDialog';
import VoucherPdfPreview from './VoucherPdfPreview';
import { useSnackbar } from 'notistack';
import { useSelector } from 'react-redux';
import { isMdUser } from '../approvals/mdApprovalMeta';
import PfmsKpiCard from '../components/PfmsKpiCard';
import PurchaseFmsStepper from '../components/PurchaseFmsStepper';
import { PURCHASE_FMS_STEPS } from '../PurchaseFmsHub';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import RowQuickViewDialog from '../common/RowQuickViewDialog';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { usePermissions } from '../../../hooks/usePermission';
import useRecordDelete from '../components/useRecordDelete';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx, rowActionsWidth } from '../components/rowActionsColumn';
// This standalone page (also reachable outside the Purchase FMS hub, e.g. for
// Expense vouchers, which have no invoice) still belongs under the hub's
// unified "Vendor Invoices & Payments" step — show the same step rail here
// for workflow context/navigation, same as pages opened through the hub.
const PFMS_STEP_INDEX = PURCHASE_FMS_STEPS.findIndex((s) => s.slug === 'payment-vouchers');

// `embedded`: shown as Purchase FMS step 1.11 — the hub draws the step rail.
const VoucherList = ({ embedded = false }) => {
  const navigate = useNavigate();
  const rowNav = useRowNavigation({ to: (r) => `/procurement/vouchers/${r._id}` });
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [vendorFilter, setVendorFilter] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // Opened from Final Payments › "Pending Amount" (?finalPaymentStatus=PART_PAYMENT):
  // exactly the part-paid vouchers whose balance that card sums
  // (finalPayment.service getStats). Only that value is honoured; clearing it
  // drops the parameter and shows every voucher again.
  const [params, setParams] = useSearchParams();
  const partPaidOnly = params.get('finalPaymentStatus') === 'PART_PAYMENT';
  const clearPartPaid = () => {
    const next = new URLSearchParams(params);
    next.delete('finalPaymentStatus');
    setParams(next, { replace: true });
    resetPage();
  };

  // "Filters" covers Vendor, Type, Category, Payment Mode and the date range —
  // Status stays always visible.
  const secondaryCount = [vendorFilter, typeFilter, categoryFilter, modeFilter, from, to].filter(Boolean).length;
  const clearSecondary = () => {
    setVendorFilter(null); setTypeFilter(''); setCategoryFilter(''); setModeFilter(''); setFrom(''); setTo(''); resetPage();
  };
  const anyFilterActive = Boolean(search || statusFilter || secondaryCount || partPaidOnly);
  const clearAll = () => { resetSearch(); setStatusFilter(''); clearSecondary(); if (partPaidOnly) clearPartPaid(); };

  const [formOpen, setFormOpen] = useState(false);
  const [editVoucher, setEditVoucher] = useState(null);
  const menuRef = useRef(null); // the ⋮ menu — RowActionsMenu owns its open state
  const [quickRow, setQuickRow] = useState(null); // row whose quick view is open

  const queryArgs = {
    page: paginationModel.page + 1, limit: paginationModel.pageSize, sort: '-createdAt',
    search: search || undefined, vendorId: vendorFilter?._id || undefined, voucherStatus: statusFilter || undefined,
    voucherType: typeFilter || undefined, expenseCategory: categoryFilter || undefined,
    // No dedicated Joi rule for paymentMode in the list schema, but it's
    // `.unknown(true)` and paymentMode is a real, indexed enum field on the
    // model — ApiFeatures.filter() exact-matches it with no backend change.
    paymentMode: modeFilter || undefined,
    // finalPaymentStatus: no dedicated Joi rule either; a real, indexed enum
    // field on the voucher model — exact-matched by ApiFeatures.filter().
    finalPaymentStatus: partPaidOnly ? 'PART_PAYMENT' : undefined,
    ...(from ? { 'voucherDate[gte]': `${from}T00:00:00` } : {}), ...(to ? { 'voucherDate[lte]': `${to}T23:59:59` } : {}),
  };
  const { data, isLoading, isFetching } = useGetVouchersQuery(queryArgs);
  const { data: statsRes } = useGetVoucherStatsQuery();
  const stats = statsRes?.data || {};
  const { data: partiesRes } = useGetPartiesQuery({ limit: 500, sort: 'name' });
  // Vouchers carry Vendor Master ids (PO / Direct Purchase) or Party ids
  // (expense bills) — the Vendor filter offers both, once each.
  const { data: vendorsRes } = useGetVendorsQuery({ limit: 1000, sort: 'name' });
  const vendorFilterOptions = React.useMemo(() => {
    const byId = new Map();
    [...(vendorsRes?.data || []), ...(partiesRes?.data || [])].forEach((o) => { if (o?._id && !byId.has(o._id)) byId.set(o._id, o); });
    return [...byId.values()].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [vendorsRes, partiesRes]);

  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();
  const onView = (r) => { navigate(`/procurement/vouchers/${r._id}`); closeMenu(); };
  // Sign & Approve (step 1.11): a draft voucher, or — for the MD — a posted one not signed yet.
  const isMd = useSelector((st) => isMdUser(st.auth.user));
  const [signVoucher, setSignVoucher] = useState(null);
  const canSign = (r) => r.voucherStatus === 'DRAFT' || (isMd && r.voucherStatus === 'POSTED' && r.approvalStatus === 'READY_FOR_MD_APPROVAL');
  // View PDF (⋮): prepare the voucher's PDF the way the voucher page's Preview does — it never
  // signs or changes the voucher (an MD-approved one returns its signed PDF untouched) — then show it.
  const { enqueueSnackbar } = useSnackbar();
  const [generatePdf] = useGenerateVoucherPdfMutation();
  const [pdfVoucher, setPdfVoucher] = useState(null);
  const onPdf = async (r) => {
    closeMenu();
    try {
      const res = (await generatePdf({ id: r._id }).unwrap())?.data || {};
      setPdfVoucher({ ...r, voucherPdfUrl: res.voucherPdfUrl || r.voucherPdfUrl, voucherPdfFileName: res.voucherPdfFileName || r.voucherPdfFileName });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Could not prepare the voucher PDF', { variant: 'error' }); }
  };
  const onEdit = (r) => { setEditVoucher(r); setFormOpen(true); closeMenu(); };

  // Delete — any status, with the step's delete permission (MD has all). The
  // server refuses while a later step rests on the record, and names it.
  const [removeVoucher] = useDeleteVoucherMutation();
  const canDeleteRecord = usePermissions().can('procurement.deleteVoucher');
  const del = useRecordDelete({
    type: 'VOUCHER', what: 'Voucher', numberOf: (r) => r.voucherNumber, remove: removeVoucher,
    needsReason: (r) => r.voucherStatus !== 'DRAFT',
    consequence: () => 'The voucher is removed and its invoice can get a new voucher. Not allowed while a tally entry or final payment uses it.',
  });

  const actionsFor = (r) => {
    const a = [{ key: 'view', label: 'View', icon: <Eye size={16} />, fn: () => onView(r) }];
    if (r.voucherStatus === 'DRAFT') {
      a.push({ key: 'edit', label: 'Edit', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      a.push({ key: 'post', label: 'Post Voucher', icon: <Send size={16} />, fn: () => onView(r) });
      a.push({ key: 'cancel', label: 'Cancel', icon: <Ban size={16} />, fn: () => onView(r) });
    }
    if (r.voucherStatus !== 'CANCELLED') a.push({ key: 'pdf', label: 'View PDF', icon: <FileDown size={16} />, fn: () => onPdf(r) });
    if (canDeleteRecord) a.push(del.action(r));
    return a;
  };

  const columns = [
    serialColumn(),
    { field: 'voucherNumber', headerName: 'VOUCHER NO', width: 145, renderCell: (p) => <Typography variant="body2" fontWeight={700} color="primary.main">{p.value}</Typography> },
    { field: 'voucherType', headerName: 'TYPE', width: 80, sortable: false, renderCell: (p) => <VoucherTypeChip type={p.value} /> },
    { field: 'voucherDate', headerName: 'DATE', width: 95, renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'invoiceNumber', headerName: 'INVOICE / CATEGORY', width: 160, sortable: false,
      // Expense against a PO / GRN: the category plus that document.
      valueGetter: (_v, row) => (row.voucherType === 'EXPENSE'
        ? [row.expenseCategory || '—', row.poNumber, ...(row.grnNumbers || [])].filter(Boolean).join(' · ')
        : row.voucherType === 'DIRECT_PURCHASE'
          ? `Direct · ${row.invoiceNumber || '—'}`
          : (row.invoiceNumber || '—')),
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value}</Typography> },
    { field: 'poNumber', headerName: 'PO NO', width: 125, renderCell: (p) => <Typography variant="body2" color="text.secondary" noWrap>{p.value || '—'}</Typography> },
    { field: 'grnNumbers', headerName: 'GRN NO', width: 135, sortable: false, valueGetter: (v) => (v || []).join(', ') || '—' },
    { field: 'vendorName', headerName: 'VENDOR / PARTY', flex: 1, minWidth: 150, renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    { field: 'invoiceAmount', headerName: 'INVOICE AMT', width: 115, align: 'right', headerAlign: 'right', renderCell: (p) => fmtINR(p.value) },
    { field: 'netPayableAmount', headerName: 'NET PAYABLE', width: 120, align: 'right', headerAlign: 'right', renderCell: (p) => fmtINR(p.value) },
    { field: 'paidAmount', headerName: 'PAID', width: 110, align: 'right', headerAlign: 'right', renderCell: (p) => <Typography variant="body2" fontWeight={700} sx={{ color: '#16a34a' }}>{fmtINR(p.value)}</Typography> },
    { field: 'balanceAmount', headerName: 'BALANCE', width: 110, align: 'right', headerAlign: 'right', renderCell: (p) => <Typography variant="body2" sx={{ color: p.value > 0 ? '#b45309' : '#16a34a', fontWeight: 600 }}>{fmtINR(p.value)}</Typography> },
    { field: 'voucherStatus', headerName: 'STATUS', width: 150, renderCell: (p) => <VoucherStatusChip status={p.value} /> },
    ...stepTimingColumns(),
    // Eye = quick view (popup, the list stays put); ⋮ holds View (the full page,
    // also the row click) and the row's other actions. Pinned to the right.
    rowActionsColumn((p) => (
      <RowActionsCell rowId={p.row._id} label={p.row.voucherNumber}
        onQuickView={() => setQuickRow(p.row)} onMenu={(e) => openMenu(e, p.row)}>
        {canSign(p.row) && (
          <Button size="small" variant="contained" disableElevation startIcon={<Send size={14} />}
            data-testid="voucher-sign-approve" aria-label={`${p.row.voucherStatus === 'DRAFT' ? 'Create Bill Passing Voucher' : 'Sign & Approve'} ${p.row.voucherNumber}`}
            onClick={(e) => { e.stopPropagation(); setSignVoucher(p.row); }}
            sx={{ px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>{p.row.voucherStatus === 'DRAFT' ? 'Create Bill Passing Voucher' : 'Sign & Approve'}</Button>
        )}
      </RowActionsCell>
    ), { width: rowActionsWidth(205) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
        <Box sx={{ flex: '1 1 0', minWidth: 0, maxWidth: 820 }}>
          <Typography sx={pfmsTitleSx}>All Payment Vouchers ({stats.total || 0})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>Every payment voucher in one place: purchase vouchers prepared from approved vendor invoices, plus Expense and Direct Purchase vouchers that have no invoice. Review & Post here, then Tally and payment</Typography>
        </Box>
        <Button variant="contained" startIcon={<Plus size={16} />} onClick={() => { setEditVoucher(null); setFormOpen(true); }}
          sx={{ whiteSpace: 'nowrap', minWidth: 'max-content', flexShrink: 0, height: 36, px: 1.75, borderRadius: 1.5, fontSize: '0.8125rem', fontWeight: 600, textTransform: 'none' }}>New Voucher</Button>
      </Box>

      {!embedded && (
        <PurchaseFmsStepper
          steps={PURCHASE_FMS_STEPS}
          activeIndex={PFMS_STEP_INDEX}
          onStepClick={(slug) => navigate(`/purchase-fms/${slug}`)}
        />
      )}

      {/* KPI row = the shared Purchase / O2D card strip (same cards). */}
      <Box sx={pfmsKpiRowSx(5)}>
        <PfmsKpiCard icon={<FileStack size={20} />} label="Total"          value={stats.total}         color="#2563eb" />
        <PfmsKpiCard icon={<Send size={20} />}      label="Posted"         value={stats.posted}        color="#0ea5e9" />
        <PfmsKpiCard icon={<Coins size={20} />}     label="Partially Paid" value={stats.partiallyPaid} color="#b45309" />
        <PfmsKpiCard icon={<CheckCheck size={20} />} label="Fully Paid"     value={stats.fullyPaid}     color="#16a34a" />
        <PfmsKpiCard icon={<Wallet size={20} />}    label="Outstanding"    value={fmtINR(stats.outstanding)} color="#dc2626" />
      </Box>

      {partPaidOnly && (
        <Alert severity="info" data-testid="vo-part-paid-filter"
          action={<Button color="inherit" size="small" onClick={clearPartPaid}>Show all vouchers</Button>}>
          Showing part-paid vouchers awaiting final payment — their Balance adds up to Final Payments › Pending Amount.
        </Alert>
      )}

      {/* Filters — Search + Status stay visible; Vendor, Type (+ its
          type-gated Category), Payment Mode and the date range move into
          Filters, which only counts those as active. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="vo-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="vo-search" size="small" fullWidth placeholder="Search voucher / invoice / vendor…"
                  value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 160, node: (
              <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                <Typography component="label" htmlFor="vo-status" sx={pfmsFieldLabelSx}>Status</Typography>
                <TextField id="vo-status" size="small" select fullWidth value={statusFilter}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setStatusFilter)(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {VOUCHER_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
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
                    options={vendorFilterOptions}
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
              key: 'type', width: 150, active: Boolean(typeFilter),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 130 }}>
                  <TextField size="small" select fullWidth label="Type" value={typeFilter}
                    InputLabelProps={{ shrink: true }}
                    SelectProps={ALL_WHEN_UNSET}
                    onChange={(e) => { onFilterChange(setTypeFilter)(e.target.value); if (e.target.value !== 'EXPENSE') setCategoryFilter(''); }}>
                    <MenuItem value="">All</MenuItem>
                    {VOUCHER_TYPES.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
                  </TextField>
                </Box>
              ),
            },
            // Category is gated on Type === EXPENSE — when not applicable it is
            // simply absent from `items`, not just visually hidden, so the
            // adaptive fit calculation never reserves space for a field that
            // can't be set right now (matches the old FilterPopover behaviour,
            // which also only rendered it conditionally).
            typeFilter === 'EXPENSE' && {
              key: 'category', width: 160, active: Boolean(categoryFilter),
              node: (
                <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                  <TextField size="small" select fullWidth label="Category" value={categoryFilter}
                    InputLabelProps={{ shrink: true }}
                    SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setCategoryFilter)(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    {EXPENSE_CATEGORIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                  </TextField>
                </Box>
              ),
            },
            {
              key: 'mode', width: 160, active: Boolean(modeFilter),
              node: (
                <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                  <TextField size="small" select fullWidth label="Payment Mode" value={modeFilter}
                    InputLabelProps={{ shrink: true }}
                    SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setModeFilter)(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    {PAYMENT_MODES.map((m) => <MenuItem key={m} value={m}>{m.replace(/_/g, ' ')}</MenuItem>)}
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
          ].filter(Boolean)}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid rows={data?.data || []} columns={columns} getRowId={(r) => r._id} loading={isLoading || isFetching}
          paginationMode="server" rowCount={data?.meta?.total || 0} paginationModel={paginationModel} onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps} {...rowActionsGridProps} pageSizeOptions={[10, 25, 50, 100]} disableRowSelectionOnClick
          rowHeight={50} columnHeaderHeight={44} sx={[{ border: 0 }, rowNavigationGridSx, rowActionsGridSx]} />
      </Paper>

      {signVoucher && <VoucherSignApproveDialog key={signVoucher._id} voucher={signVoucher} onClose={() => setSignVoucher(null)} />}
      <VoucherPdfPreview open={Boolean(pdfVoucher)} voucher={pdfVoucher} onClose={() => setPdfVoucher(null)} />
      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />
      {del.dialog}

      <VoucherFormDialog open={formOpen} voucher={editVoucher} onClose={() => { setFormOpen(false); setEditVoucher(null); }} />
      <RowQuickViewDialog open={Boolean(quickRow)} onClose={() => setQuickRow(null)}
        title="Voucher Details" number={quickRow?.voucherNumber}
        status={quickRow ? <VoucherStatusChip status={quickRow.voucherStatus} /> : null}
        subtitle={quickRow?.vendorName}
        fields={quickRow ? [
          { label: 'Type', value: <VoucherTypeChip type={quickRow.voucherType} /> },
          { label: 'Date', value: fmtDate(quickRow.voucherDate) },
          { label: quickRow.voucherType === 'EXPENSE' ? 'Category' : 'Invoice', value: quickRow.voucherType === 'EXPENSE' ? quickRow.expenseCategory : quickRow.invoiceNumber },
          ...(quickRow.voucherType === 'EXPENSE' ? [{ label: 'Expense Type', value: expenseTypeMeta(expenseTypeOf(quickRow)).label }] : []),
          ...(quickRow.voucherType === 'DIRECT_PURCHASE' ? [
            { label: 'Reference', value: 'Direct purchase — no Indent / PO / GRN' },
            { label: 'Items', value: String((quickRow.items || []).length) },
          ] : []),
          { label: 'Net Payable', value: fmtINR(quickRow.netPayableAmount) },
          { label: 'Paid', value: fmtINR(quickRow.paidAmount) },
          { label: 'Balance', value: fmtINR(quickRow.balanceAmount) },
        ] : []}
        openFullLabel="Open full voucher" onOpenFull={quickRow ? () => onView(quickRow) : undefined} />
    </Box>
  );
};

export default VoucherList;
