/**
 * "PI Required?" Yes / No on a PO (Step 1.4), changeable right in a row.
 *   No  (default)  Release → Follow-up (1.05) → GRN → QC
 *   Yes            Release → PI (1.06) → Advance Payment (1.07) → Follow-up (1.05) → GRN → QC
 * The server decides whether it may still change (poPiRequired.js) and says why not.
 */
import React from 'react';
import { TextField, MenuItem, Tooltip, CircularProgress, Box } from '@mui/material';
import { useSnackbar } from 'notistack';
import { useSetPoPiRequiredMutation } from '../../../store/api/procurementApi';
import { poDisplayNumber } from './poMeta';

const CLOSED = ['CANCELLED', 'CLOSED', 'FULLY_RECEIVED'];
const FLOW = {
  no: 'After release: Follow-up (1.05) → GRN → QC',
  yes: 'After release: PI (1.06) → Advance Payment (1.07, any amount) → Follow-up (1.05) → GRN → QC',
};

const PiRequiredSelect = ({ po, width = 92 }) => {
  const { enqueueSnackbar } = useSnackbar();
  const [setPiRequired, { isLoading }] = useSetPoPiRequiredMutation();
  if (!po?._id) return null;
  const value = po.piRequired ? 'yes' : 'no';
  const closed = CLOSED.includes(po.poStatus);

  const onChange = async (e) => {
    const next = e.target.value === 'yes';
    if (next === Boolean(po.piRequired)) return;
    try {
      await setPiRequired({ id: po._id, piRequired: next }).unwrap();
      enqueueSnackbar(`${poDisplayNumber(po)} — PI Required: ${next ? 'Yes' : 'No'}`, { variant: 'success' });
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not change PI Required', { variant: 'error' });
    }
  };

  return (
    <Tooltip title={closed ? 'This PO is closed — PI Required can no longer change' : FLOW[value]} placement="top">
      {/* Clicks here never open the row. */}
      <Box onClick={(e) => e.stopPropagation()} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
        <TextField
          select
          size="small"
          value={value}
          onChange={onChange}
          disabled={closed || isLoading}
          inputProps={{ 'aria-label': `PI Required for ${poDisplayNumber(po)}`, 'data-testid': 'po-pi-required' }}
          sx={{
            width,
            '& .MuiSelect-select': { py: '5px', fontSize: '0.8rem', fontWeight: 700, color: value === 'yes' ? '#b45309' : 'text.secondary' },
          }}
        >
          <MenuItem value="no">No</MenuItem>
          <MenuItem value="yes">Yes</MenuItem>
        </TextField>
        {isLoading ? <CircularProgress size={14} /> : null}
      </Box>
    </Tooltip>
  );
};

export default PiRequiredSelect;
