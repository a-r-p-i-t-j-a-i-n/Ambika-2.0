import React from 'react';
import { Box } from '@mui/material';
import { PFMS } from '../pfmsTheme';
import { ROW_TONES, OVERDUE_TONE } from './pfmsPremiumGrid';

/** A small key for the row colours, shown above the table. */
const PfmsRowLegend = ({ tones = [], overdue = true, sx }) => (
  <Box data-testid="pfms-row-legend" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, ...sx }}>
    {tones.map(({ tone, label }) => (
      <Box key={tone} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, fontSize: '0.7rem', fontWeight: 600, color: PFMS.sub }}>
        <Box component="span" sx={{ width: 4, height: 12, borderRadius: 2, bgcolor: ROW_TONES[tone]?.edge }} />
        {label || ROW_TONES[tone]?.label}
      </Box>
    ))}
    {overdue && (
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, fontSize: '0.7rem', fontWeight: 600, color: PFMS.sub }}>
        <Box component="span" sx={{ width: 12, height: 12, borderRadius: '3px', bgcolor: OVERDUE_TONE.tint, border: `1px solid ${OVERDUE_TONE.edge}` }} />
        Overdue
      </Box>
    )}
  </Box>
);

export default PfmsRowLegend;
