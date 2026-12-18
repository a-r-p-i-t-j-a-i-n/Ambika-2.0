import React from 'react';
import { Box, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { STEP_TONES } from '../../o2d-fms/components/O2dStepCard';
import { PFMS } from '../pfmsTheme';

const BLUE = '#1d4ed8';

/**
 * One approval phase on the MD Approval screen, as a compact selector:
 *
 *   [icon]  PO Approval  (6)
 *
 * Only the pending count is shown — the other counts live in the list panel's
 * status tabs. The helper text is the card's tooltip. The selected card has a
 * blue border, a light-blue fill and a strong blue bottom edge.
 */
const MdPhaseCard = ({ phase, counts = {}, active, onClick, toneName = 'blue', icon: Icon }) => {
  const tone = STEP_TONES[toneName] || STEP_TONES.blue;
  const pending = counts.pending ?? 0;
  const label = `${phase.code} ${phase.label}`;
  return (
    <Box
      role="button" tabIndex={0} aria-pressed={!!active}
      aria-label={`${label}: ${pending} pending`}
      data-testid={`md-phase-${phase.value}`} data-phase-card="" data-active={active ? 'true' : 'false'}
      title={`${label}${phase.hint ? ` · ${phase.hint}` : ''}${phase.gatesPayment ? ' · payment waits for this approval' : ''}`}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      sx={{
        position: 'relative', minWidth: 0, boxSizing: 'border-box', cursor: 'pointer', outline: 'none',
        display: 'flex', alignItems: 'center', gap: 1, height: 46, px: 1.25,
        borderRadius: '10px', bgcolor: active ? '#eef4ff' : '#fff',
        border: `1px solid ${active ? BLUE : PFMS.line}`,
        borderBottom: `3px solid ${active ? BLUE : PFMS.line}`,
        transition: 'background-color .15s, border-color .15s',
        '&:hover': { bgcolor: active ? '#eef4ff' : '#f8fafc', borderColor: active ? BLUE : '#cbd5e1' },
        '&:focus-visible': { boxShadow: `0 0 0 3px ${alpha(BLUE, 0.35)}` },
      }}
    >
      {Icon && <Box sx={{ color: tone.accent, display: 'flex', flexShrink: 0 }}><Icon size={22} strokeWidth={1.8} /></Box>}
      <Typography noWrap sx={{ fontSize: '0.88rem', fontWeight: active ? 800 : 700, color: PFMS.ink, minWidth: 0, flex: 1 }}>
        {phase.label}
      </Typography>
      <Box data-phase-count="pending" title={`${pending} pending`} sx={{
        flexShrink: 0, minWidth: 28, height: 24, px: 0.75, borderRadius: '12px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        bgcolor: '#fef3c7', color: '#b45309', fontSize: '0.8rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums',
      }}>
        {pending}
      </Box>
    </Box>
  );
};

export default MdPhaseCard;
