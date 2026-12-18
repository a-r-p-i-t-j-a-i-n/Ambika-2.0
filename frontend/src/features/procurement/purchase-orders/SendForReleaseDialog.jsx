import React from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box, CircularProgress } from '@mui/material';
import { Send } from 'lucide-react';
import { useSnackbar } from 'notistack';
import useSigningLocation from '../approvals/signingLocation/useSigningLocation';
import SigningLocationPreview from '../approvals/signingLocation/SigningLocationPreview';

/**
 * The MD's own "Send for PO Release" from a saved draft. Sending applies the company signature and stamp
 * for the MD, so — like every MD signing — it shows where they are signing from first. (For anyone else the
 * send is an automatic approval with no confirmation and no location: see purchaseOrder.service approve().)
 * `onConfirm(payload)` receives { locationToken } | { locationSkipped }.
 */
const SendForReleaseDialog = ({ open, po, busy = false, onConfirm, onClose }) => {
  const { enqueueSnackbar } = useSnackbar();
  const loc = useSigningLocation(open && Boolean(po?._id), `PO:${po?._id}`);
  const confirm = () => {
    if (busy) return;
    if (loc.stale()) {
      loc.refresh();
      enqueueSnackbar('Your location was refreshed — check it, then confirm again', { variant: 'info' });
      return;
    }
    onConfirm(loc.payload || {});
  };
  return (
    <Dialog open={open} onClose={() => !busy && onClose?.()} maxWidth="xs" fullWidth data-testid="po-send-dialog">
      <DialogTitle sx={{ fontWeight: 800 }}>Send for PO Release</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          {po?.draftNumber || po?.poNumber || 'This PO'} is approved as it is sent and waits in Step 1.04 to be released.
          Your signature and the company stamp are applied.
        </Typography>
        <Box><SigningLocationPreview loc={loc} testId="send-location" /></Box>
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        <Button onClick={() => onClose?.()} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={confirm} disabled={busy || !loc.canConfirm} data-testid="po-send-confirm"
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <Send size={16} />}>
          Confirm &amp; Send
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default SendForReleaseDialog;
