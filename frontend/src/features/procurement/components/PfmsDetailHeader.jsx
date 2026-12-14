import React from 'react';
import { Box, Typography, IconButton, Tooltip } from '@mui/material';
import { ArrowLeft } from 'lucide-react';
import { alpha } from '@mui/material/styles';
import { PFMS } from '../pfmsTheme';
import { stepCode, stepName } from './pfmsDetailModel';

/**
 * Header of every Purchase FMS detail page:
 *
 *   [←] [icon]  Ind-41/26-27  [Approved] [Quotation approved]          [actions]
 *               Purchase FMS · FlyWheel · viewing Step 1.02 · Quote comparative
 *
 * `chips` are the record's status pills (unchanged components), `subject` the
 * product / vendor the record is about, `step` the viewed step number
 * (usePfmsViewingStep) and `stepLabel` an optional name for it (defaults to
 * the catalogue name). `actions` are the buttons the old hero carried.
 */
const PfmsDetailHeader = ({ onBack, icon, title, chips, subject, step, stepLabel, actions, children }) => (
  <Box data-testid="pfms-detail-header" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
    {onBack ? (
      <Tooltip title="Back">
        <IconButton onClick={onBack} aria-label="Back" sx={{ bgcolor: PFMS.surface, border: `1px solid ${PFMS.line}`, width: 38, height: 38 }}>
          <ArrowLeft size={18} />
        </IconButton>
      </Tooltip>
    ) : null}
    {icon ? (
      <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha('#2563eb', 0.1), color: 'primary.main', flexShrink: 0 }}>
        {icon}
      </Box>
    ) : null}
    <Box sx={{ minWidth: 0, flex: '1 1 260px' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography component="h1" sx={{ fontSize: '1.15rem', fontWeight: 800, color: PFMS.ink, letterSpacing: '-0.01em' }}>{title}</Typography>
        {chips}
      </Box>
      <Typography variant="body2" data-testid="pfms-detail-subtitle" sx={{ color: PFMS.sub, fontWeight: 600, fontSize: '0.8rem', mt: 0.25 }}>
        Purchase FMS
        {subject ? <> · {subject}</> : null}
        {step ? (
          <> · viewing <Box component="span" sx={{ color: 'primary.main', fontWeight: 800 }}>Step {stepCode(step)}</Box> · {stepLabel || stepName(step)}</>
        ) : null}
      </Typography>
      {children}
    </Box>
    {actions ? (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', ml: { xs: 0, sm: 'auto' } }}>{actions}</Box>
    ) : null}
  </Box>
);

export default PfmsDetailHeader;
