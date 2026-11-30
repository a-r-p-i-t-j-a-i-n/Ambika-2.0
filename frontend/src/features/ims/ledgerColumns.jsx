/**
 * Movement History columns — the standard cell renderers every IMS ledger uses
 * (see MovementLedger.jsx). Each column: { key, label, hint, align, sx, render(m) }.
 */
import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { ChangeCell, Dash, RecordedBy } from './ledgerCells';
import dayjs from 'dayjs';
import { MoveChip, O2D, num } from './imsMeta';
import { FLUENT } from './imsFluent';

const textWrap = { whiteSpace: 'normal', overflowWrap: 'break-word' };
const pill = (tone) => ({
  height: 22, fontSize: '0.66rem', fontWeight: 700, borderRadius: '6px',
  bgcolor: FLUENT[tone].tint, border: `1px solid ${FLUENT[tone].border}`, color: FLUENT[tone].ink,
});

/**
 * Standard columns. Each: { key, label, hint, align, width, render(m) }.
 * Pages pick the ones they need, and may add their own in the same shape.
 */
export const ledgerCol = {
  date: (hint) => ({
    key: 'date', label: 'Date', hint, render: (m) => (
      <Box sx={{ whiteSpace: 'nowrap' }}>
        <Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color: O2D.ink }}>{m.movementDate ? dayjs(m.movementDate).format('DD MMM YYYY') : '—'}</Typography>
        <Typography sx={{ fontSize: '0.66rem', color: O2D.faint }}>{dayjs(m.createdAt || m.movementDate).format('ddd · HH:mm')}</Typography>
      </Box>
    ),
  }),
  moveNo: (hint) => ({
    key: 'moveNo', label: 'Movement no', hint, render: (m) => (m.movementNumber ? (
      <Box component="span" sx={{
        px: 0.75, py: 0.25, borderRadius: '6px', fontFamily: 'ui-monospace, monospace', fontSize: '0.7rem', fontWeight: 700, whiteSpace: 'nowrap',
        color: FLUENT.grey.ink, bgcolor: FLUENT.grey.tint, border: `1px solid ${FLUENT.grey.border}`,
      }}>{m.movementNumber}</Box>
    ) : <Dash />),
  }),
  /** Item name (wraps between words), code under it, optional chip (e.g. Coil / Circle). */
  item: (hint, { label = 'Item', badge } = {}) => ({
    key: 'item', label, hint, sx: { minWidth: 160, maxWidth: 280 }, render: (m) => (
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ ...textWrap, fontSize: '0.8rem', fontWeight: 700, color: O2D.ink, lineHeight: 1.3 }}>{m.skuName || '—'}</Typography>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
          <Typography sx={{ fontSize: '0.66rem', color: O2D.sub, fontFamily: 'ui-monospace, monospace' }}>{m.skuCode}</Typography>
          {badge ? badge(m) : null}
        </Stack>
      </Box>
    ),
  }),
  what: (hint, render) => ({
    key: 'what', label: 'What happened', hint, render: render || ((m) => <MoveChip movementType={m.movementType} txnType={m.txnType} />),
  }),
  change: (hint, { inbound = (m) => m.movementType === 'IN', sub } = {}) => ({
    key: 'change', label: 'Change', hint, align: 'right', render: (m) => <ChangeCell inbound={inbound(m)} qty={m.quantity} unit={m.unit} sub={sub?.(m)} />,
  }),
  balance: (hint) => ({
    key: 'balance', label: 'Balance after', hint, align: 'right', render: (m) => (
      <Typography sx={{ fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: O2D.ink, whiteSpace: 'nowrap' }}>{num(m.balanceAfter)}</Typography>
    ),
  }),
  batch: (hint) => ({
    key: 'batch', label: 'Batch', hint, render: (m) => (m.batchNo ? <Chip size="small" label={m.batchNo} sx={pill('blue')} /> : <Dash />),
  }),
  reference: (hint, { label = 'Reference' } = {}) => ({
    key: 'reference', label, hint, sx: { maxWidth: 200 }, render: (m) => {
      const ref = m.refNumber || m.poNumber || '';
      const party = m.vendorName || m.partyName || '';
      if (!ref && !party) return <Dash />;
      return (
        <Box>
          {ref && <Typography sx={{ ...textWrap, fontSize: '0.75rem', fontWeight: 600, color: O2D.body }}>{ref}</Typography>}
          {party && <Typography sx={{ ...textWrap, fontSize: '0.68rem', color: O2D.sub }}>{party}</Typography>}
        </Box>
      );
    },
  }),
  by: (hint) => ({ key: 'by', label: 'Recorded by', hint, sx: { minWidth: 120, maxWidth: 200 }, render: (m) => <RecordedBy name={m.performedByName} /> }),
  notes: (hint) => ({
    key: 'notes', label: 'Notes', hint, sx: { minWidth: 130, maxWidth: 260 },
    render: (m) => (m.remarks ? <Typography sx={{ ...textWrap, fontSize: '0.73rem', color: O2D.sub }}>{m.remarks}</Typography> : <Dash />),
  }),
};

export const ledgerFieldSx = { '& .MuiInputBase-root': { height: 40, bgcolor: O2D.surface, borderRadius: '8px', fontSize: '0.8rem' } };
