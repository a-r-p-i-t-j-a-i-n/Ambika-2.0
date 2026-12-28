import React, { useState } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, Typography, CircularProgress } from '@mui/material';
import { ReceiptText } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useMarkGrnInvoiceReceivedMutation } from '../../../store/api/procurementApi';

/**
 * Step 1.10 — "Invoice Received: Yes". Only a status on the GRN: nothing is created here. The vendor's invoice itself
 * (number, date, copy, quantities, rates, GST) is entered at Step 1.11, Bill Passing, once this says Yes.
 *
 *   <MarkInvoiceReceivedDialog open grn={row} onClose={(saved) => …} />
 * `grn` needs only `_id` and `grnNumber` (a queue row's record, a GRN, a task's GRN all do).
 */
const MarkInvoiceReceivedDialog = ({ open, onClose, grn }) => {
  const { enqueueSnackbar } = useSnackbar();
  const [markReceived, { isLoading }] = useMarkGrnInvoiceReceivedMutation();
  const [remarks, setRemarks] = useState('');

  const close = (saved = false) => { setRemarks(''); onClose?.(saved); };
  const submit = async () => {
    try {
      await markReceived({ id: grn._id, remarks: remarks.trim() || undefined }).unwrap();
      enqueueSnackbar(`Invoice marked as received for ${grn.grnNumber || 'the GRN'} — Bill Passing (1.11) can start`, { variant: 'success' });
      close(true);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not mark the invoice as received', { variant: 'error' });
    }
  };

  return (
    <Dialog open={Boolean(open && grn)} onClose={isLoading ? undefined : () => close(false)} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
        <ReceiptText size={20} /> Invoice Received — {grn?.grnNumber || 'GRN'}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          Mark that the vendor&apos;s invoice for this GRN has arrived. This only records the status — the invoice
          (number, date, copy, quantities, rates, GST) is entered at Step 1.11, Bill Passing.
        </Typography>
        <TextField label="Remarks (optional)" size="small" fullWidth value={remarks} onChange={(e) => setRemarks(e.target.value)}
          inputProps={{ maxLength: 500, 'data-testid': 'invoice-received-remarks' }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => close(false)} disabled={isLoading}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={submit} disabled={isLoading} data-testid="invoice-received-confirm"
          startIcon={isLoading ? <CircularProgress size={14} color="inherit" /> : null}>
          Mark Invoice Received
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default MarkInvoiceReceivedDialog;
