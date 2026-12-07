import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog, Box, Typography, Button, IconButton, ToggleButtonGroup, ToggleButton, CircularProgress,
} from '@mui/material';
import { X, FileSignature, PenTool, Upload, ExternalLink, FileText, ReceiptText, CheckCircle2 } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useSelector } from 'react-redux';
import {
  useGenerateVoucherPdfMutation, usePostVoucherMutation, useSignDocumentMutation, useGetVendorInvoiceByIdQuery,
} from '../../../store/api/procurementApi';
import SignaturePad from '../approvals/SignaturePad';
import SignatureUpload from '../approvals/SignatureUpload';
import { isMdUser } from '../approvals/mdApprovalMeta';
import { resolveFileUrl } from '../../../utils/fileUrl';
import { fmtINR } from './voucherMeta';
import { PFMS } from '../pfmsTheme';

const toggleSx = { textTransform: 'none', fontWeight: 700, px: 1.5, py: 0.5, gap: 0.75 };

/**
 * Step 1.11 — Approve a voucher. Opens on the purchase voucher PDF (the vendor's
 * invoice copy one click away). Below it: Approve, or Sign & Approve (the MD:
 * sign — draw or upload — then approve). Approving posts the voucher, so it moves
 * on to Tally Entry (1.12); the MD's signature goes on its PDF. Mount it per
 * voucher (key) — its state starts fresh each time.
 */
const VoucherSignApproveDialog = ({ voucher, onClose }) => {
  const { enqueueSnackbar } = useSnackbar();
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const [generatePdf] = useGenerateVoucherPdfMutation();
  const [postVoucher] = usePostVoucherMutation();
  const [signDocument] = useSignDocumentMutation();
  const vid = voucher?._id;
  const { data: invRes } = useGetVendorInvoiceByIdQuery(voucher?.invoiceId, { skip: !voucher?.invoiceId });
  const inv = invRes?.data || null;
  const invDoc = inv?.invoiceDocument?.fileUrl ? inv.invoiceDocument : (voucher?.invoiceDocument?.fileUrl ? voucher.invoiceDocument : null);

  const [pdf, setPdf] = useState({ url: '', error: '' });
  const [view, setView] = useState('voucher');
  const [signOpen, setSignOpen] = useState(false);
  const [method, setMethod] = useState('DRAW');
  const [busy, setBusy] = useState(false);
  const [postedHere, setPostedHere] = useState(false);
  const drawRef = useRef(null);
  const uploadRef = useRef(null);

  // The purchase voucher PDF as it stands — the same render the voucher page previews.
  useEffect(() => {
    if (!vid) return undefined;
    let live = true;
    generatePdf({ id: vid }).unwrap()
      .then((r) => { if (live) setPdf({ url: r?.data?.voucherPdfUrl || '', error: r?.data?.voucherPdfUrl ? '' : 'No PDF returned' }); })
      .catch((e) => { if (live) setPdf({ url: '', error: e?.data?.message || 'Could not prepare the voucher PDF' }); });
    return () => { live = false; };
  }, [vid, generatePdf]);

  const isDraft = voucher?.voucherStatus === 'DRAFT' && !postedHere;
  const no = voucher?.voucherNumber || '';
  const src = view === 'invoice' ? (invDoc ? resolveFileUrl(invDoc) : '') : (pdf.url ? resolveFileUrl(pdf.url) : '');
  const netPayable = voucher?.netPayableAmount ?? inv?.netPayableAmount;

  // Approve = post the voucher (it moves on to 1.12); with a signature, the MD also signs it.
  const run = async (signature, signatureType) => {
    setBusy(true);
    try {
      if (isDraft) { await postVoucher({ id: vid }).unwrap(); setPostedHere(true); }
      if (signature) await signDocument({ documentType: 'VOUCHER', documentId: vid, signatureImageBase64: signature, signatureType }).unwrap();
      enqueueSnackbar(`Voucher ${no} ${signature ? 'signed & approved' : 'approved'} — moved to Tally Entry (1.12)`, { variant: 'success' });
      onClose?.(true);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not approve the voucher', { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const signAndApprove = () => {
    const ref = method === 'DRAW' ? drawRef : uploadRef;
    if (!ref.current || ref.current.isEmpty()) {
      enqueueSnackbar(method === 'DRAW' ? 'Please draw your signature first' : 'Please upload your signature image first', { variant: 'warning' });
      return;
    }
    run(ref.current.toDataUrl(), method === 'DRAW' ? 'DRAWN' : 'UPLOADED');
  };

  return (
    <Dialog open onClose={() => !busy && onClose?.(false)} maxWidth="lg" fullWidth
      PaperProps={{ 'data-testid': 'voucher-approve-dialog', sx: { height: { xs: '100%', md: '92vh' }, display: 'flex', flexDirection: 'column', borderRadius: { xs: 0, md: '8px' }, overflow: 'hidden' } }}>
      <Box sx={{ flexShrink: 0, px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.5, borderTop: `4px solid ${PFMS.brand}`, borderBottom: `1px solid ${PFMS.line}` }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '8px', display: 'grid', placeItems: 'center', bgcolor: '#eef4ff', color: PFMS.brand, flexShrink: 0 }}><ReceiptText size={19} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontWeight: 800, fontSize: '1.02rem', color: PFMS.ink, lineHeight: 1.25 }}>Approve Purchase Voucher {no}</Typography>
          <Typography sx={{ fontSize: '0.74rem', color: PFMS.sub }} noWrap>
            Step 1.11 Passing Voucher · {voucher?.vendorName || '—'} · Invoice {voucher?.invoiceNumber || '—'} · Net payable {fmtINR(netPayable)}
          </Typography>
        </Box>
        <IconButton onClick={() => onClose?.(false)} disabled={busy} aria-label="Close"><X size={20} /></IconButton>
      </Box>

      {/* The voucher PDF (default) — or the vendor's invoice copy, to check it against. */}
      <Box sx={{ flexShrink: 0, px: 1.5, py: 0.75, display: 'flex', alignItems: 'center', gap: 1, borderBottom: `1px solid ${PFMS.line}` }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)}>
          <ToggleButton value="voucher" sx={toggleSx} data-testid="view-voucher-pdf"><ReceiptText size={15} /> Purchase Voucher PDF</ToggleButton>
          <ToggleButton value="invoice" sx={toggleSx} disabled={!invDoc} data-testid="view-invoice-copy"><FileText size={15} /> Vendor Invoice Copy</ToggleButton>
        </ToggleButtonGroup>
        {src && (
          <Button size="small" startIcon={<ExternalLink size={14} />} href={src} target="_blank" rel="noopener" sx={{ ml: 'auto', fontWeight: 700, textTransform: 'none' }}>Open in new tab</Button>
        )}
      </Box>
      <Box sx={{ flex: '1 1 auto', minHeight: { xs: 380, md: 0 }, position: 'relative', bgcolor: PFMS.surfaceAlt }}>
        {src ? (
          <Box component="iframe" key={src} src={src} title={view === 'invoice' ? 'Vendor invoice copy' : `Purchase voucher ${no}`} data-testid="approve-preview"
            sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, bgcolor: '#525659' }} />
        ) : (
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', p: 3, textAlign: 'center' }}>
            {view === 'voucher' && !pdf.error
              ? <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: PFMS.sub }}><CircularProgress size={18} /> Preparing the voucher PDF…</Box>
              : <Typography sx={{ color: PFMS.sub }}>{view === 'voucher' ? pdf.error : 'No vendor invoice copy on file'}</Typography>}
          </Box>
        )}
      </Box>

      {/* Below the document: Approve, or Sign & Approve. */}
      <Box sx={{ flexShrink: 0, px: 2, py: 1.25, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', borderTop: `1px solid ${PFMS.line}` }}>
        <Typography sx={{ mr: 'auto', fontSize: '0.8rem', color: PFMS.sub }}>
          {isDraft ? 'Approving moves this voucher to Tally Entry (1.12).' : 'Already approved — the MD signature is pending.'}
        </Typography>
        <Button variant="outlined" onClick={() => onClose?.(false)} disabled={busy}>Cancel</Button>
        {isDraft && (
          <Button variant="outlined" color="success" onClick={() => run('', '')} disabled={busy} data-testid="voucher-approve"
            startIcon={busy && !signOpen ? <CircularProgress size={16} color="inherit" /> : <CheckCircle2 size={16} />}>Approve</Button>
        )}
        {isMd && (
          <Button variant="contained" onClick={() => setSignOpen(true)} disabled={busy} data-testid="voucher-sign-and-approve"
            startIcon={<FileSignature size={16} />}>Sign &amp; Approve</Button>
        )}
      </Box>

      {/* Sign & Approve — sign (draw or upload), then approve. */}
      <Dialog open={signOpen} onClose={() => !busy && setSignOpen(false)} maxWidth="sm" PaperProps={{ 'data-testid': 'voucher-sign-box', sx: { borderRadius: '8px' } }}>
        <Box sx={{ px: 2.5, pt: 2, pb: 1 }}>
          <Typography sx={{ fontWeight: 800, fontSize: '1rem', color: PFMS.ink }}>Sign &amp; Approve — {no}</Typography>
          <Typography sx={{ fontSize: '0.78rem', color: PFMS.sub, mb: 1.25 }}>Your signature goes on the voucher PDF; the voucher then moves to Tally Entry (1.12).</Typography>
          <ToggleButtonGroup size="small" exclusive value={method} onChange={(_e, v) => v && setMethod(v)} sx={{ mb: 1 }}>
            <ToggleButton value="DRAW" sx={toggleSx}><PenTool size={15} /> Draw</ToggleButton>
            <ToggleButton value="UPLOAD" sx={toggleSx}><Upload size={15} /> Upload</ToggleButton>
          </ToggleButtonGroup>
          {method === 'DRAW' ? <SignaturePad ref={drawRef} /> : <SignatureUpload ref={uploadRef} />}
        </Box>
        <Box sx={{ px: 2.5, py: 1.5, display: 'flex', justifyContent: 'flex-end', gap: 1.5 }}>
          <Button variant="outlined" onClick={() => setSignOpen(false)} disabled={busy}>Back</Button>
          <Button variant="contained" onClick={signAndApprove} disabled={busy} data-testid="voucher-sign-confirm"
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <FileSignature size={16} />}>Sign &amp; Approve</Button>
        </Box>
      </Dialog>
    </Dialog>
  );
};

export default VoucherSignApproveDialog;
