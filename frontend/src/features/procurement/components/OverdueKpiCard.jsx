import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { AlarmClock, X } from 'lucide-react';
import PfmsKpiCard from './PfmsKpiCard';

// Always rose, wherever it sits in the row (the row colours cards by position).
const ROSE = {
  '--card-bg': '#fff1f3', '--card-border': '#fbcfd8', '--card-accent': '#e11d48', '--card-ink': '#9f1239',
  '--card-ring': 'rgba(225,29,72,0.22)', '--card-focus': 'rgba(225,29,72,0.35)',
};

/**
 * The Overdue card of a Purchase FMS step (see useStepOverdue): how many of the
 * step's records are past their planned time and not done. Clicking it shows
 * just those records in the table; clicking again (or another card) clears it.
 */
const OverdueKpiCard = ({ od, onToggle }) => (
  <PfmsKpiCard
    icon={<AlarmClock size={18} />}
    label="Overdue"
    value={od.count}
    color="#e11d48"
    active={od.active}
    onClick={onToggle}
    style={ROSE}
    testId="kpi-overdue"
  />
);

/** Above the table while the Overdue card is on. */
export const OverdueBanner = ({ od, noun = 'records', onClear }) => (od.active ? (
  <Box data-testid="overdue-banner" sx={{
    display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1.5, py: 0.75,
    borderRadius: '10px', bgcolor: '#fff6f7', border: '1px solid #fbd5dc',
  }}>
    <AlarmClock size={15} color="#e11d48" />
    <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, color: '#9f1239' }}>
      {od.total} overdue {noun}
    </Typography>
    <Typography sx={{ fontSize: '0.74rem', color: '#be5a6f' }}>
      · planned time passed, step not done · most overdue first · the filters above don&apos;t apply here
    </Typography>
    <Button size="small" startIcon={<X size={14} />} onClick={onClear || od.clear}
      sx={{ ml: 'auto', color: '#9f1239', fontWeight: 700, textTransform: 'none', '&:hover': { bgcolor: '#ffe4e9' } }}>
      Show all
    </Button>
  </Box>
) : null);

export default OverdueKpiCard;
