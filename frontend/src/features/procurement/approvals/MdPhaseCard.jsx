import React from 'react';
import { Box, Typography, Tooltip } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Wallet } from 'lucide-react';
import { STEP_TONES } from '../../o2d-fms/components/O2dStepCard';
import { MD_VIEW_STATUS } from './mdApprovalMeta';

const INK = '#0f172a';
const SUB = '#64748b';

/**
 * One approval phase on the MD Approval screen (PO Approval, Bill Passing …),
 * as a small two-row card — the whole card is a toggle button that filters the table to
 * this phase:
 *
 *   [icon] 1.4  PO Approval
 *   ● 6 Pending                 43 Total
 *
 * The headline figure is the count in the selected status (or the phase total
 * when no status is selected); Pending is the one status the card spells out —
 * what still needs the MD. The helper text is the card's tooltip. The other
 * statuses live in the Overview cards and the table's own filters.
 */
const MdPhaseCard = ({ phase, counts = {}, statusFilter, active, onClick, toneName = 'blue', icon: Icon }) => {
  const tone = STEP_TONES[toneName] || STEP_TONES.blue;
  const headline = statusFilter ? counts[statusFilter.toLowerCase()] ?? 0 : counts.total ?? 0;
  const headlineLabel = statusFilter ? MD_VIEW_STATUS[statusFilter]?.label : 'Total';
  const label = `${phase.code} ${phase.label}`;
  return (
    <Box
      role="button" tabIndex={0} aria-pressed={!!active}
      aria-label={`${label}: ${headline} ${String(headlineLabel).toLowerCase()}`}
      data-testid={`md-phase-${phase.value}`} data-phase-card="" data-active={active ? 'true' : 'false'}
      title={active ? `Showing ${phase.label} — click again to show every phase` : `Show only ${phase.label}${phase.hint ? ` · ${phase.hint}` : ''}`}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      sx={{
        position: 'relative', minWidth: 0, boxSizing: 'border-box', cursor: 'pointer', outline: 'none',
        display: 'flex', flexDirection: 'column', gap: '3px',
        borderRadius: '8px', px: 1.25, py: 0.75, bgcolor: '#fff',
        border: `1px solid ${active ? tone.accent : tone.border}`,
        borderLeft: `4px solid ${tone.accent}`,
        boxShadow: active ? `0 0 0 2px ${alpha(tone.accent, 0.25)}` : 'none',
        backgroundColor: active ? tone.bg : '#fff',
        transition: 'box-shadow .15s, border-color .15s, background-color .15s',
        '&:hover': { borderColor: tone.accent, boxShadow: active ? `0 0 0 2px ${alpha(tone.accent, 0.25)}` : '0 2px 8px rgba(15,23,42,0.08)' },
        '&:focus-visible': { boxShadow: `0 0 0 3px ${alpha(tone.accent, 0.35)}` },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
        {Icon && <Box sx={{ color: tone.accent, display: 'flex', flexShrink: 0 }}><Icon size={15} strokeWidth={2} /></Box>}
        <Typography sx={{ fontSize: '0.68rem', fontWeight: 800, color: tone.accent, flexShrink: 0, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>
          {phase.code}
        </Typography>
        <Typography noWrap sx={{ fontSize: '0.8rem', fontWeight: 700, color: INK, minWidth: 0, flex: 1, lineHeight: 1.25 }}>{phase.label}</Typography>
        {phase.gatesPayment && (
          <Tooltip title="Payment waits for this MD approval">
            <Box component="span" data-testid={`md-phase-gate-${phase.value}`} sx={{ display: 'flex', color: '#b91c1c', flexShrink: 0 }}>
              <Wallet size={13} />
            </Box>
          </Tooltip>
        )}
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Box data-phase-count="pending" sx={{
          display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', lineHeight: 1.3, color: SUB,
          fontWeight: statusFilter === 'PENDING' ? 800 : 500, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
        }}>
          <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: MD_VIEW_STATUS.PENDING.color, opacity: counts.pending ? 1 : 0.35 }} />
          <Box component="span" sx={{ color: counts.pending ? INK : SUB, fontWeight: 700 }}>{counts.pending ?? 0}</Box> Pending
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
          <Typography data-phase-figure="" sx={{ fontSize: '1.1rem', fontWeight: 800, lineHeight: 1, color: INK, fontVariantNumeric: 'tabular-nums' }}>
            {headline}
          </Typography>
          <Typography sx={{ fontSize: '0.68rem', color: SUB, fontWeight: 600, lineHeight: 1 }}>{headlineLabel}</Typography>
        </Box>
      </Box>
    </Box>
  );
};

export default MdPhaseCard;
