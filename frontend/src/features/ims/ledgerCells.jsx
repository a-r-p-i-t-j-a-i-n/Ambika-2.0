// Small cells shared by the IMS Movement History ledgers (ledgerColumns.jsx).
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { O2D, moveToken, num } from './imsMeta';
import { FLUENT } from './imsFluent';

// ── pieces every ledger shares ──────────────────────────────────────────────
const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const textWrap = { whiteSpace: 'normal', overflowWrap: 'break-word' };

export const RecordedBy = ({ name }) => (name ? (
  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
    <Box sx={{
      width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0,
      fontSize: '0.6rem', fontWeight: 800, bgcolor: FLUENT.lavender.tint, color: FLUENT.lavender.accent, border: `1px solid ${FLUENT.lavender.border}`,
    }}>{initialsOf(name)}</Box>
    <Typography sx={{ ...textWrap, fontSize: '0.76rem', color: O2D.body }}>{name}</Typography>
  </Stack>
) : <Typography sx={{ fontSize: '0.72rem', color: O2D.faint }}>—</Typography>);

export const Dash = () => <Typography sx={{ fontSize: '0.72rem', color: O2D.faint }}>—</Typography>;


/** Signed quantity in the direction's colour, unit beside it. */
export const ChangeCell = ({ inbound, qty, unit, sub }) => {
  const t = moveToken(inbound ? 'IN' : 'OUT');
  return (
    <Box sx={{ whiteSpace: 'nowrap' }}>
      <Typography component="span" sx={{ fontSize: '0.88rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: t.color }}>
        {t.sign}{num(qty)}
      </Typography>
      {unit && <Typography component="span" sx={{ ml: 0.5, fontSize: '0.64rem', fontWeight: 700, color: O2D.faint }}>{unit}</Typography>}
      {sub && <Typography sx={{ fontSize: '0.66rem', fontWeight: 600, color: O2D.sub }}>{sub}</Typography>}
    </Box>
  );
};

