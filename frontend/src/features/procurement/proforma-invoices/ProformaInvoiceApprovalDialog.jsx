import React, { useState, useEffect } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField,
  Box, Typography, CircularProgress, Alert,
} from '@mui/material';
import { Wallet } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useApproveProformaInvoiceMutation } from '../../../store/api/procurementApi';
import { fmtINR } from './piMeta';
import { PFMS } from '../pfmsTheme';

/**
 * Send a PI to Advance Payment (Step 1.7). There is no PI approval: a PI
 * saved with its document goes there by itself (backend piAdvanceRule.js).
 * This is only for a PI saved before that change that is still waiting —
 * the document is required (backend enforces). A wrong PI is cancelled, not
 * rejected.
 */
const ProformaInvoiceApprovalDialog = ({ open, onClose, pi }) => {
  const { enqueueSnackbar } = useSnackbar();
  const [remarks, setRemarks] = useState('');
  const [sendPi, { isLoading: busy }] = useApproveProformaInvoiceMutation();

  useEffect(() => { if (open) setRemarks(''); }, [open]);

  const hasDocument = Boolean(pi?.piDocument?.fileUrl);

  const handleSend = async () => {
    try {
      await sendPi({ id: pi._id, remarks: remarks.trim() }).unwrap();
      enqueueSnackbar(`${pi?.piNumber || 'PI'} sent to Advance Payment (Step 1.07)`, { variant: 'success' });
      onClose?.(true);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not send the PI to Advance Payment', { variant: 'error' });
    }
  };

  return (
    <Dialog open={open} onClose={() => onClose?.(false)} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>
        Send to Advance Payment
        {pi?.piNumber && <Typography component="span" sx={{ ml: 1, color: 'text.secondary', fontWeight: 600, fontSize: '0.85rem' }}>{pi.piNumber}</Typography>}
      </DialogTitle>
      <DialogContent dividers>
        <Box sx={{ mb: 2, p: 1.5, borderRadius: '10px', bgcolor: PFMS.surfaceAlt }}>
          <Typography variant="body2" fontWeight={700}>{pi?.vendorName}</Typography>
          <Typography variant="caption" color="text.secondary">
            PO {pi?.poNumber || '—'} · {pi?.items?.length || 0} item(s) · {fmtINR(pi?.totalValue)}
          </Typography>
        </Box>
        {hasDocument ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            The PI goes to Step 1.07 Advance Payment, where the advance is recorded (after the MD&apos;s approval of the payment).
          </Typography>
        ) : (
          <Alert severity="warning" sx={{ mb: 2 }}>
            No PI document uploaded yet — upload it (Edit PI); the PI then goes to Advance Payment by itself.
          </Alert>
        )}
        <TextField label="Remarks (optional)" fullWidth multiline minRows={2} value={remarks}
          onChange={(e) => setRemarks(e.target.value)} />
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        <Button onClick={() => onClose?.(false)} disabled={busy}>Cancel</Button>
        <Button color="primary" variant="contained" disableElevation
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <Wallet size={16} />}
          onClick={handleSend} disabled={busy || !hasDocument} data-testid="pi-send-to-advance">
          Send to Advance Payment
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default ProformaInvoiceApprovalDialog;
