import React, { useState } from 'react';
import {
  Box, Typography, Paper, Table, TableHead, TableBody, TableRow, TableCell, Button, Chip, CircularProgress,
} from '@mui/material';
import { CheckCircle2, FileCheck2 } from 'lucide-react';
import { useGetPurchaseOrdersQuery } from '../../../store/api/procurementApi';
import PurchaseOrderApprovalDialog from '../purchase-orders/PurchaseOrderApprovalDialog';
import { poDisplayNumber } from '../purchase-orders/poMeta';
import { PFMS, pfmsCardSx } from '../pfmsTheme';
import { fmtDate } from './approvalMeta';
import { fmtINR } from './mdApprovalMeta';

// Submitted drafts waiting in PO Approval — the same filter as Purchase Orders'
// "Awaiting Approval" card (fms-doers/fmsCatalog.js PO_APPROVAL).
const AWAITING = { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED', sort: '-createdAt', page: 1, limit: 100 };

/**
 * PO Approval on the MD Approval screen: every PO waiting for approval, each
 * with Approve / Reject — the MD can decide any PO (root access; the server
 * re-checks), alongside the PO Approval doers who see them in My FMS Tasks.
 * Opens the same approval dialog as Purchase Orders and My FMS Tasks.
 */
const MdPoApprovals = () => {
  const { data, isLoading, isFetching } = useGetPurchaseOrdersQuery(AWAITING, { refetchOnMountOrArgChange: true });
  const [active, setActive] = useState(null);
  const pos = data?.data || [];
  const head = { fontSize: '0.7rem', fontWeight: 700, color: PFMS.sub, textTransform: 'uppercase', letterSpacing: 0.3, py: 1 };
  const cell = { fontSize: '0.8rem', py: 0.75 };

  return (
    <Paper sx={{ ...pfmsCardSx, p: 0, overflow: 'hidden' }} data-testid="md-po-approvals">
      <Box sx={{ px: 2, py: 1.25, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', borderBottom: pos.length ? `1px solid ${PFMS.line}` : 'none' }}>
        <FileCheck2 size={18} color="#b45309" />
        <Typography sx={{ fontWeight: 700, fontSize: '0.92rem', color: 'primary.main' }}>PO Approval</Typography>
        <Chip size="small" label={isLoading ? '…' : pos.length}
          sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: pos.length ? '#fef3c7' : '#f1f5f9', color: pos.length ? '#b45309' : PFMS.sub }} />
        <Typography sx={{ fontSize: '0.75rem', color: PFMS.sub, flex: '1 1 220px' }}>
          {pos.length
            ? 'Purchase orders submitted and waiting for approval — approve or reject them here.'
            : 'No purchase order is waiting for approval.'}
        </Typography>
        {isFetching && !isLoading && <CircularProgress size={14} />}
      </Box>

      {pos.length > 0 && (
        <Box sx={{ overflowX: 'auto', maxHeight: 320 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={head}>PO</TableCell>
                <TableCell sx={head}>Vendor</TableCell>
                <TableCell sx={head} align="right">Grand Total</TableCell>
                <TableCell sx={head}>Created By</TableCell>
                <TableCell sx={head}>PO Date</TableCell>
                <TableCell sx={head} align="right">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pos.map((po) => (
                <TableRow key={po._id} hover sx={{ cursor: 'pointer' }} onClick={() => setActive(po)}>
                  <TableCell sx={{ ...cell, fontWeight: 700, color: 'primary.main', whiteSpace: 'nowrap' }}>{poDisplayNumber(po)}</TableCell>
                  <TableCell sx={{ ...cell, maxWidth: 260 }}>
                    <Typography noWrap sx={{ fontSize: '0.8rem' }}>{po.vendorName || po.vendorId?.name || '—'}</Typography>
                  </TableCell>
                  <TableCell sx={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap' }} align="right">{fmtINR(po.grandTotal)}</TableCell>
                  <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{po.createdBy?.name || '—'}</TableCell>
                  <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{fmtDate(po.poDate)}</TableCell>
                  <TableCell sx={cell} align="right">
                    <Button size="small" variant="contained" color="success" startIcon={<CheckCircle2 size={14} />}
                      sx={{ whiteSpace: 'nowrap' }} data-testid="md-po-approve"
                      onClick={(e) => { e.stopPropagation(); setActive(po); }}>
                      Approve / Reject
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      <PurchaseOrderApprovalDialog open={Boolean(active)} po={active} onClose={() => setActive(null)} />
    </Paper>
  );
};

export default MdPoApprovals;
