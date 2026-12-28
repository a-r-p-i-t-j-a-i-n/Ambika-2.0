import React, { Suspense, useState } from 'react';
import { Box, Tabs, Tab, Paper, Typography, Button, Chip } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useSnackbar } from 'notistack';
import { Banknote, FileSignature, CheckCircle2, Wand2 } from 'lucide-react';
import PfmsStepSkeleton from '../components/PfmsStepSkeleton';
import { useGetVoucherStatsQuery, useApproveVendorInvoiceMutation } from '../../../store/api/procurementApi';
import { pfmsStepTabsSx, pfmsUnderStepTabsStyle, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx } from '../pfmsTheme';
import { AWAITING_VIEW, opensOnQueue } from '../components/stepQueueView';
import { fmtINR, fmtDate } from '../vendor-invoices/invoiceMeta';
import { serialColumn } from '../components/serialNumber';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx } from '../components/rowActionsColumn';
import { lazyWithRetry } from '../../../utils/lazyWithRetry';
import { isMdUser } from '../approvals/mdApprovalMeta';
import VoucherFormDialog from './VoucherFormDialog';
import VendorInvoiceFormDialog from '../vendor-invoices/VendorInvoiceFormDialog';
import { voucherFromInvoice } from './voucherFromInvoice';
import VoucherSignApproveDialog from './VoucherSignApproveDialog';
import { useVoucherApprovalQueue, APPROVAL_STAGES } from './voucherApprovalQueue';

const VoucherList = lazyWithRetry(() => import('./VoucherList'));

const btnSx = { px: 1.25, py: 0.25, minHeight: 30, fontSize: '0.75rem', fontWeight: 700, whiteSpace: 'nowrap' };
// The long "Create Bill Passing Voucher" label wraps onto two lines so the action column stays narrow
// (the table fits 1366px without a sideways scroll).
const createBtnSx = { ...btnSx, whiteSpace: 'normal', textAlign: 'left', lineHeight: 1.15, py: 0.4, px: 1, maxWidth: 148, minHeight: 38 };
// Cell text wraps (up to two lines in the 50px row) instead of being cut off or widening the table.
const wrapSx = { lineHeight: 1.2, whiteSpace: 'normal', overflowWrap: 'anywhere' };

const AwaitingApprovalList = () => {
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const { rows, total, isLoading, isFetching } = useVoucherApprovalQueue();
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [signVoucher, setSignVoucher] = useState(null); // the voucher in the Sign & Approve window
  const [createFor, setCreateFor] = useState(null); // an approved invoice with no voucher → Create Voucher
  const [invoiceFor, setInvoiceFor] = useState(null); // a received GRN → enter the vendor invoice (its voucher is prepared on save)
  const [approveInvoice] = useApproveVendorInvoiceMutation();
  const [preparing, setPreparing] = useState(null);

  // An invoice not approved yet: approving it prepares its voucher — then straight to Sign & Approve.
  const prepare = async (inv) => {
    setPreparing(inv._id);
    try {
      const res = (await approveInvoice({ id: inv._id }).unwrap())?.data || {};
      if (res.preparedVoucher?._id) setSignVoucher(voucherFromInvoice(inv, res.preparedVoucher));
      else enqueueSnackbar(`Invoice ${inv.invoiceNumber} approved, but its voucher could not be prepared${res.voucherPrepareError ? ` (${res.voucherPrepareError})` : ''} — use Create Voucher`, { variant: 'warning' });
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not prepare the voucher', { variant: 'error' });
    } finally {
      setPreparing(null);
    }
  };

  const actionOf = (r) => {
    if (r.kind === 'grn') {
      return (
        <Button size="small" variant="contained" disableElevation sx={btnSx} data-testid="grn-create-voucher" startIcon={<Banknote size={14} />}
          aria-label={`Create Voucher ${r.grnNumbers.join(', ')}`}
          onClick={(e) => { e.stopPropagation(); setInvoiceFor(r.record); }}>Create Voucher</Button>
      );
    }
    if (r.kind === 'voucher') {
      if (r.stage === 'MD' && !isMd) return <Chip size="small" label="Waiting for MD" sx={{ fontWeight: 700, bgcolor: '#fffbeb', color: '#b45309' }} />;
      return (
        <Button size="small" variant="contained" disableElevation sx={r.stage === 'MD' ? btnSx : createBtnSx} data-testid="voucher-approve-row"
          startIcon={r.stage === 'MD' ? <FileSignature size={14} /> : <CheckCircle2 size={14} />}
          aria-label={`${r.stage === 'MD' ? 'Sign & Approve' : 'Create Bill Passing Voucher'} ${r.voucherNumber}`}
          onClick={(e) => { e.stopPropagation(); setSignVoucher(r.record); }}>
          {r.stage === 'MD' ? 'Sign & Approve' : 'Create Bill Passing Voucher'}
        </Button>
      );
    }
    if (r.stage === 'INVOICE') {
      return (
        <Button size="small" variant="contained" color="secondary" disableElevation sx={btnSx} data-testid="voucher-prepare"
          startIcon={<Wand2 size={14} />} disabled={preparing === r.record._id}
          onClick={(e) => { e.stopPropagation(); prepare(r.record); }}>Prepare Voucher</Button>
      );
    }
    return (
      <Button size="small" variant="contained" disableElevation sx={btnSx} data-testid="create-voucher" startIcon={<Banknote size={14} />}
        onClick={(e) => { e.stopPropagation(); setCreateFor(r.record); }}>Create Voucher</Button>
    );
  };

  const columns = [
    serialColumn(),
    { field: 'voucherNumber', headerName: 'VOUCHER NO', flex: 1, minWidth: 110, renderCell: (p) => (p.value
      ? <Typography variant="body2" fontWeight={700} color="primary.main" sx={wrapSx}>{p.value}</Typography>
      : <Typography variant="body2" color="text.disabled">—</Typography>) },
    { field: 'invoiceNumber', headerName: 'INVOICE NO', flex: 0.8, minWidth: 92, renderCell: (p) => <Typography variant="body2" fontWeight={600} sx={wrapSx}>{p.value || '—'}</Typography> },
    { field: 'date', headerName: 'DATE', width: 88, renderCell: (p) => fmtDate(p.value) },
    { field: 'poNumber', headerName: 'PO NO', flex: 1, minWidth: 96, renderCell: (p) => <Typography variant="body2" sx={wrapSx}>{p.value || '—'}</Typography> },
    { field: 'grnNumbers', headerName: 'GRN NO', flex: 1, minWidth: 96, sortable: false, valueGetter: (v) => (v || []).join(', ') || '—', renderCell: (p) => <Typography variant="body2" sx={wrapSx}>{p.value}</Typography> },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1.2, minWidth: 82, renderCell: (p) => <Typography variant="body2" fontWeight={600} sx={wrapSx}>{p.value || '—'}</Typography> },
    { field: 'amount', headerName: 'NET PAYABLE', width: 112, align: 'right', headerAlign: 'right', renderCell: (p) => p.value == null
      ? <Typography variant="body2" color="text.disabled">—</Typography>
      : <Typography variant="body2" fontWeight={700} sx={{ color: '#b45309' }}>{fmtINR(p.value)}</Typography> },
    { field: 'stage', headerName: 'STATUS', flex: 1.3, minWidth: 150, sortable: false, renderCell: (p) => {
      const s = APPROVAL_STAGES[p.value];
      return <Chip size="small" label={s.label} sx={{ fontWeight: 700, color: s.color, bgcolor: s.bg, border: `1px solid ${s.color}33`, height: 'auto', py: 0.25, '& .MuiChip-label': { whiteSpace: 'normal', lineHeight: 1.15, fontSize: '0.72rem', px: 1 } }} />;
    } },
    rowActionsColumn((p) => actionOf(p.row), { headerName: 'ACTIONS', width: 172, align: 'center', headerAlign: 'center' }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      <Box>
        <Typography sx={pfmsTitleSx}>Awaiting Bill Passing Voucher — Step 1.11 ({total ?? 0})</Typography>
        <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
          A GRN whose vendor invoice is received (Step 1.10) can have its voucher created here: enter the vendor invoice (copy, number, date, quantities, rates, GST, deductions) and its voucher is prepared from it. Create Bill Passing Voucher opens a review of the voucher — details, PDF and the vendor&apos;s invoice copy — and creates it only when you confirm (the MD: Approve, or Sign &amp; Approve). Next: Tally Entry (1.12)
        </Typography>
      </Box>
      <Paper sx={{ ...pfmsCardSx, minHeight: 360, overflow: 'hidden' }}>
        <DataGrid rows={rows} columns={columns} getRowId={(r) => r._id} loading={isLoading || isFetching}
          paginationModel={paginationModel} onPaginationModelChange={setPaginationModel}
          pageSizeOptions={[10, 25, 50]} disableRowSelectionOnClick rowHeight={50} columnHeaderHeight={44}
          {...rowActionsGridProps}
          onRowClick={(p) => navigate(p.row.kind === 'voucher' ? `/procurement/vouchers/${p.row.record._id}` : p.row.kind === 'grn' ? `/procurement/grns/${p.row.record.grnId}` : `/procurement/vendor-invoices/${p.row.record._id}`)}
          localeText={{ noRowsLabel: 'Nothing is waiting for approval' }}
          sx={[{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' },
            // The shared grid theme ellipsises a one-line value; here it wraps (2 lines max) so nothing is hidden.
            '& .MuiDataGrid-cell > .MuiTypography-root': { whiteSpace: 'normal', textOverflow: 'clip' },
            // The last header's resize handle (24px, right edge) poked 5px past the grid and made it scroll sideways on its own.
            '& .MuiDataGrid-columnHeader[data-field="__actions"] .MuiDataGrid-columnSeparator': { display: 'none' } }, rowActionsGridSx]} />
      </Paper>
      {signVoucher && <VoucherSignApproveDialog key={signVoucher._id} voucher={signVoucher} onClose={() => setSignVoucher(null)} />}
      {invoiceFor && (
        <VendorInvoiceFormDialog open presetQc={invoiceFor}
          onClose={(saved, result) => {
            setInvoiceFor(null);
            // The invoice's voucher was prepared on save — straight to its review, where it is confirmed.
            if (saved && result?.preparedVoucher?._id) setSignVoucher(voucherFromInvoice(result.invoice || {}, result.preparedVoucher));
          }} />
      )}
      <VoucherFormDialog open={Boolean(createFor)} presetInvoice={createFor} onClose={() => setCreateFor(null)} />
    </Box>
  );
};

/**
 * Step 1.11 — Passing Voucher. "Awaiting Voucher" = the vouchers to create, approve or Sign &
 * Approve (plus any invoice whose voucher is not prepared yet); "Vouchers" =
 * every payment voucher. Opens on Awaiting Voucher while something waits.
 */
const VoucherStep = () => {
  const [params, setParams] = useSearchParams();
  const { total: waiting } = useVoucherApprovalQueue();
  const { data: stats } = useGetVoucherStatsQuery();
  const explicit = params.get('view');
  const view = explicit === AWAITING_VIEW || (!explicit && opensOnQueue({ waiting, ownTotal: stats?.data?.total, preferQueue: true })) ? AWAITING_VIEW : 'records';
  return (
    <Box>
      <Box sx={{ px: { xs: 1.5, md: 3 } }}>
        <Tabs value={view} onChange={(_e, v) => setParams({ view: v }, { replace: true })} variant="scrollable" allowScrollButtonsMobile sx={pfmsStepTabsSx}>
          <Tab value="records" label="Vouchers" />
          <Tab value={AWAITING_VIEW} label={`Awaiting Voucher${waiting === undefined ? '' : ` (${waiting})`}`} data-testid="queue-tab-VOUCHER_APPROVAL" />
        </Tabs>
      </Box>
      <Box style={pfmsUnderStepTabsStyle}>
        {view === AWAITING_VIEW
          ? <AwaitingApprovalList />
          : <Suspense fallback={<PfmsStepSkeleton />}><VoucherList embedded /></Suspense>}
      </Box>
    </Box>
  );
};

export default VoucherStep;
