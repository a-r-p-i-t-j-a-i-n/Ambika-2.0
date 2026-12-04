import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Typography, Table, TableHead, TableBody, TableRow, TableCell } from '@mui/material';
import RowQuickViewDialog from '../common/RowQuickViewDialog';
import { ApprovalChip, itemRef } from './indentMeta';
import { PFMS, pfmsTableHeadSx } from '../pfmsTheme';

const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}) : '');
const qtyOf = (v) => (v || v === 0 ? v : '—');

// Light, mild tones for each item's decision.
const DECISION = {
  APPROVED: { label: 'Approved', fg: '#047857', bg: '#ecfdf5', bd: '#a7f3d0' },
  REJECTED: { label: 'Rejected', fg: '#b91c1c', bg: '#fef2f2', bd: '#fecaca' },
  PENDING: { label: 'Pending', fg: '#b45309', bg: '#fffbeb', bd: '#fde68a' },
};
const DecisionPill = ({ status }) => {
  const d = DECISION[status] || DECISION.PENDING;
  return (
    <Box component="span" sx={{
      display: 'inline-flex', alignItems: 'center', px: 1, py: '1px', borderRadius: '999px',
      fontSize: '0.7rem', fontWeight: 700, color: d.fg, bgcolor: d.bg, border: `1px solid ${d.bd}`, whiteSpace: 'nowrap',
    }}>
      {d.label}
    </Box>
  );
};

/**
 * Indent approval (Step 1.1A), read-only: who decided, when, the remarks, and
 * each item's decision with its quantities and any rejection reason. Built
 * from the list row itself — no extra request. Opened by the row's Approval
 * button once the indent has been decided (a pending one opens the existing
 * Approve / Reject dialog instead).
 */
const IndentApprovalViewDialog = ({ indent, onClose }) => {
  const navigate = useNavigate();
  const items = indent
    ? (indent.items?.length ? indent.items : (indent.productNameRevised ? [{
      itemName: indent.productNameRevised, skuCode: indent.skuCode, quantity: indent.quantity, unit: indent.unit,
      revisedQuantity: indent.revisedQuantity, approvedQuantity: indent.approvedQuantity,
    }] : []))
    : [];
  const approval = indent?.approval || {};
  // An item's decision — the backend's isItemApprovalEffective rule: an item
  // decided on its own (APPROVED / REJECTED) is trusted; an older item that
  // never got its own decision follows the indent's.
  const decisionOf = (it) => {
    if (it.approvalStatus === 'APPROVED' || it.approvalStatus === 'REJECTED') return it.approvalStatus;
    if (indent?.approvalStatus === 'APPROVED' || indent?.approvalStatus === 'REJECTED') return indent.approvalStatus;
    return 'PENDING';
  };
  const decidedItems = items.filter((it) => decisionOf(it) === 'APPROVED').length;
  const rejectedItems = items.filter((it) => decisionOf(it) === 'REJECTED').length;
  const showReason = items.some((it) => it.rejectionReason);

  return (
    <RowQuickViewDialog
      open={Boolean(indent)}
      onClose={onClose}
      title="Indent Approval"
      number={indent?.indentNumber}
      status={indent?.approvalStatus ? <ApprovalChip status={indent.approvalStatus} /> : null}
      subtitle={indent ? [indent.department, indent.raisedBy].filter(Boolean).join(' · ') : ''}
      fields={indent ? [
        { label: 'Decided By', value: approval.approvedBy || '—' },
        { label: 'Decided On', value: fmtDateTime(approval.approvedAt) || '—' },
        { label: 'Items Approved', value: `${decidedItems} of ${items.length}` },
        { label: 'Items Rejected', value: rejectedItems },
        { label: 'Approved Qty', value: qtyOf(indent.approvedQuantity) },
        { label: 'Remarks', value: approval.remarks || '—' },
      ] : []}
      openFullLabel="Open full indent"
      onOpenFull={indent ? () => navigate(`/procurement/indents/${indent._id}`) : undefined}
    >
      {items.length > 0 && (
        <Box sx={{ mt: 2, border: `1px solid ${PFMS.line}`, borderRadius: '8px', overflowX: 'auto' }}>
          <Table size="small" sx={{ minWidth: 560 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={pfmsTableHeadSx}>Item Ref</TableCell>
                <TableCell sx={pfmsTableHeadSx}>Item</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Qty</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Revised</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Approved</TableCell>
                <TableCell sx={pfmsTableHeadSx}>Decision</TableCell>
                {showReason && <TableCell sx={pfmsTableHeadSx}>Reason</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((it, i) => (
                <TableRow key={it._id || i}>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 700, color: 'primary.main' }}>{itemRef(indent.indentNumber, it, i)}</TableCell>
                  <TableCell><Typography variant="body2" sx={{ color: PFMS.ink, fontWeight: 600 }}>{it.itemName || '—'}</Typography></TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: PFMS.ink }}>
                    {qtyOf(it.quantity)} {it.unit || ''}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: PFMS.ink }}>{qtyOf(it.revisedQuantity)}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0f766e' }}>{qtyOf(it.approvedQuantity)}</TableCell>
                  <TableCell><DecisionPill status={decisionOf(it)} /></TableCell>
                  {showReason && <TableCell sx={{ color: PFMS.sub, fontSize: '0.78rem' }}>{it.rejectionReason || '—'}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </RowQuickViewDialog>
  );
};

export default IndentApprovalViewDialog;
