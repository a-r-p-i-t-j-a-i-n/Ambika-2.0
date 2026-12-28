import React, { useState } from 'react';
import { Box, Typography, Paper, TextField, InputAdornment } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetGrnsQuery } from '../../../store/api/procurementApi';
import { serialColumn } from '../components/serialNumber';
import StatusChip from '../components/StatusChip';
import { stepTimingColumns } from '../components/stepTimingColumns';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx } from '../components/rowActionsColumn';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx } from '../pfmsTheme';
import { fmtDate } from '../grn/grnMeta';

const VIA = { GRN: 'On the GRN', STEP_1_10: 'Step 1.10', CORRECTION: 'GRN correction', EXISTING_INVOICE: 'Invoice on file' };

/**
 * Step 1.10 records — the GRNs whose vendor invoice has been marked as received (Yes on the GRN form, or marked here
 * later). Only a status: the invoices themselves are entered at Step 1.11 and listed under Vendor Invoices & Payments.
 */
const InvoiceReceivedList = () => {
  const navigate = useNavigate();
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search] = useDebouncedSearch('');
  // The hub's 1.10 card reads { page: 1, limit: 1, invoiceReceived: 'YES' } — the same endpoint and filter.
  const { data, isLoading, isFetching } = useGetGrnsQuery({
    page: paginationModel.page + 1, limit: paginationModel.pageSize, sort: '-invoiceReceivedAt', invoiceReceived: 'YES', search: search || undefined,
  });
  const rows = data?.data || [];
  const total = data?.meta?.total || 0;

  const columns = [
    serialColumn(),
    { field: 'grnNumber', headerName: 'GRN No', width: 160, sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={700} color="primary.main" noWrap>{p.value || '—'}</Typography> },
    { field: 'invoiceReceived', headerName: 'Invoice Received', width: 150, sortable: false,
      renderCell: () => <StatusChip status="COMPLETED" label="Yes" tone="green" /> },
    { field: 'poNumber', headerName: 'PO No', width: 150, sortable: false,
      valueGetter: (_v, r) => (r.poNumbers?.length ? r.poNumbers.join(', ') : r.poNumber) || '—',
      renderCell: (p) => <Typography variant="body2" noWrap>{p.value}</Typography> },
    { field: 'vendorName', headerName: 'Vendor', flex: 1, minWidth: 160, sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    { field: 'invoiceNumber', headerName: 'Vendor Invoice No', width: 150, sortable: false,
      renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }} noWrap>{p.value || '—'}</Typography> },
    { field: 'grnDate', headerName: 'GRN Date', width: 110, sortable: false, renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }}>{fmtDate(p.value)}</Typography> },
    { field: 'invoiceReceivedVia', headerName: 'Marked', width: 130, sortable: false,
      renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }} noWrap>{VIA[p.value] || '—'}</Typography> },
    ...stepTimingColumns(),
    rowActionsColumn(() => null, { width: 60 }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, ...pfmsPageSx }}>
      <Box>
        <Typography sx={pfmsTitleSx}>Vendor Invoice — Step 1.10 ({total})</Typography>
        <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
          GRNs whose vendor invoice has been received. This step is only the status — the invoice is entered at Step 1.11, Bill Passing. Not received yet? See Awaiting Invoice.
        </Typography>
      </Box>
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <TextField size="small" placeholder="Search GRN, PO, vendor" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} sx={{ minWidth: 280 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} /></InputAdornment> }} inputProps={{ 'data-testid': 'invoice-received-search' }} />
      </Paper>
      <Paper sx={{ ...pfmsCardSx, minHeight: 320, overflow: 'hidden' }}>
        <DataGrid rows={rows} columns={columns} getRowId={(r) => r._id} loading={isLoading || isFetching}
          paginationMode="server" rowCount={total} paginationModel={paginationModel} onPaginationModelChange={setPaginationModel}
          pageSizeOptions={[10, 25, 50]} disableRowSelectionOnClick rowHeight={50} columnHeaderHeight={44}
          {...rowActionsGridProps}
          onRowClick={(p) => navigate(`/procurement/grns/${p.row._id}?step=1.08`)}
          localeText={{ noRowsLabel: 'No GRN has its invoice marked as received yet' }}
          sx={[{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' } }, rowActionsGridSx]} />
      </Paper>
    </Box>
  );
};

export default InvoiceReceivedList;
