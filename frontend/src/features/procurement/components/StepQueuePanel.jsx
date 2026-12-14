import React, { Suspense, useState } from 'react';
import { Box, Typography } from '@mui/material';
import StepQueueGrid from './StepQueueGrid';
import { pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx } from '../pfmsTheme';

/**
 * The "Awaiting" view of a Purchase FMS step: title + StepQueueGrid + the
 * step's own create dialog for a queue row.
 *
 * `action` = { label, icon, Dialog, props(row) } — the step's existing create
 * dialog, opened from a row the server marked actionable, with that row's
 * record preset (e.g. FollowUpFormDrawer presetPo). Without `action` (or for a
 * row with no action) the row only opens its record. `label` / `icon` may
 * also be functions of the row (e.g. "MD Approve" on a PI waiting for the MD).
 *
 * `bulk` (optional) = StepQueueGrid's bulk options minus onCreate, plus
 * props(rows) → the same Dialog's props for all ticked rows at once.
 */
const StepQueuePanel = ({ queue, title, subtitle, total, action, gridProps, bulk }) => {
  const [activeRow, setActiveRow] = useState(null);
  // Ticked rows opened together: { props, clear } — clear() unticks after a save.
  const [bulkOpen, setBulkOpen] = useState(null);
  const Dialog = action?.Dialog;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, ...pfmsPageSx }}>
      <Box>
        <Typography sx={pfmsTitleSx}>{title} ({total ?? 0})</Typography>
        <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>{subtitle}</Typography>
      </Box>
      <StepQueueGrid
        queue={queue}
        {...gridProps}
        actionFor={(row) => (action && row.action ? {
          label: typeof action.label === 'function' ? action.label(row) : action.label,
          icon: typeof action.icon === 'function' ? action.icon(row) : action.icon,
          onClick: setActiveRow,
        } : null)}
        bulk={bulk && Dialog ? { ...bulk, onCreate: (rows, clear) => setBulkOpen({ props: bulk.props(rows), clear }) } : undefined}
      />
      {Dialog && (
        <Suspense fallback={null}>
          <Dialog open={Boolean(activeRow)} onClose={() => setActiveRow(null)} {...(activeRow ? action.props(activeRow) : {})} />
          {bulk && (
            <Dialog open={Boolean(bulkOpen)} {...(bulkOpen?.props || {})}
              onClose={(saved) => { if (saved) bulkOpen?.clear?.(); setBulkOpen(null); }} />
          )}
        </Suspense>
      )}
    </Box>
  );
};

export default StepQueuePanel;
