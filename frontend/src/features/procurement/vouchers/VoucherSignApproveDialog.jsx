import React, { useEffect, useState } from 'react';
import {
  Dialog, Box, Typography, Button, IconButton, ToggleButtonGroup, ToggleButton, CircularProgress, Chip,
} from '@mui/material';
import { X, FileSignature, ExternalLink, FileText, ReceiptText, CheckCircle2, BadgeCheck, ListChecks } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useSelector } from 'react-redux';
import {
  useGenerateVoucherPdfMutation, usePostVoucherMutation, useCreateVoucherMutation, usePreviewVoucherPdfMutation, useSignDocumentMutation,
  usePreviewSignedDocumentMutation, useGetVendorInvoiceByIdQuery, useGetVoucherByIdQuery,
} from '../../../store/api/procurementApi';
import SignDocumentDialog from '../approvals/SignDocumentDialog';
import { isMdUser } from '../approvals/mdApprovalMeta';
import { resolveFileUrl } from '../../../utils/fileUrl';
import { fmtINR } from './voucherMeta';
import VoucherReviewDetails from './VoucherReviewDetails';
import { PFMS } from '../pfmsTheme';
import useSigningLocation from '../approvals/signingLocation/useSigningLocation';
import SigningLocationPreview from '../approvals/signingLocation/SigningLocationPreview';

const toggleSx = { textTransform: 'none', fontWeight: 700, px: 1.5, py: 0.5, gap: 0.75 };
const fileSrc = (url) => (url.startsWith('blob:') ? url : resolveFileUrl(url));

/**
 * Step 1.11 — Create Bill Passing Voucher: the REVIEW screen, shared by the
 * Awaiting Approval / Vouchers lists and My FMS Tasks (Doer Assignment). Opening
 * it changes nothing: it shows the voucher's details (vendor, PO, GRN, invoice,
 * items, calculations, deductions, net payable), its PDF and the vendor's
 * invoice copy; only the confirm button below posts. Below the document:
 *  · Approve — the MD: the company seal + the MD's saved (default) signature are
 *    applied automatically; anyone else: the voucher is approved and waits for
 *    the MD's seal & signature.
 *  · Sign & Approve (MD) — the MD sign dialog: saved signature, or draw / upload
 *    one, stamp on or off, PDF preview.
 * `voucher._pending` — an eligible invoice with NO voucher yet (Quick Action): the screen is built from
 * the invoice and nothing exists until the confirm button creates the voucher and posts it, once.
 * Approving posts the voucher, so it moves on to Tally Entry (1.12). Once the
 * MD has signed, the window shows the signed PDF. Mount it per voucher (key).
 */
const VoucherSignApproveDialog = ({ voucher, onClose }) => {
  const { enqueueSnackbar } = useSnackbar();
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const [generatePdf] = useGenerateVoucherPdfMutation();
  const [previewSigned] = usePreviewSignedDocumentMutation();
  const [postVoucher] = usePostVoucherMutation();
  const [signDocument] = useSignDocumentMutation();
  const [createVoucher] = useCreateVoucherMutation();
  const [previewNewPdf] = usePreviewVoucherPdfMutation(); // PDF of a voucher not created yet — saves nothing
  const [created, setCreated] = useState(null); // the voucher this screen created on confirm (pending mode)
  const pending = Boolean(voucher?._pending) && !created;
  const base = created || voucher;
  const vid = base?._id;
  const { data: invRes } = useGetVendorInvoiceByIdQuery(voucher?.invoiceId, { skip: !voucher?.invoiceId });
  const inv = invRes?.data || null;
  // Display copy: the stored voucher in full (a list row can omit item lines).
  // Approval logic below keeps reading the `voucher` prop, as before — a refetch
  // mid-approval must not flip it from draft to posted under the flow.
  const { data: vRes } = useGetVoucherByIdQuery(vid, { skip: !vid });
  const vd = { ...voucher, ...(created || {}), ...(vRes?.data || {}) };
  const invDoc = inv?.invoiceDocument?.fileUrl ? inv.invoiceDocument : (voucher?.invoiceDocument?.fileUrl ? voucher.invoiceDocument : null);

  const [pdfState, setPdf] = useState({ mode: '', url: '', error: '' });
  const [view, setView] = useState('details');
  const [pdfWanted, setPdfWanted] = useState(false); // the PDF is prepared when first looked at, not on open
  const [signOpen, setSignOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [postedHere, setPostedHere] = useState(false);
  const [signedHere, setSignedHere] = useState(false);

  const isDraft = (pending || base?.voucherStatus === 'DRAFT') && !postedHere;
  const signed = signedHere || base?.approvalStatus === 'MD_APPROVED';
  // signed → the stored signed PDF · the MD on a posted voucher → the PDF with
  // their seal & saved signature as approving will apply them · else → as it stands.
  const mode = signed ? 'signed' : (isMd && !isDraft ? 'preview' : 'plain');
  // The MD's "Approve" signs — read where from, only while this approval is open (the Sign & Approve dialog reads its own).
  const loc = useSigningLocation(isMd && !signed && !signOpen && !pending, `VOUCHER:${vid}`);

  useEffect(() => {
    if ((!vid && !pending) || !pdfWanted) return undefined;
    let live = true;
    let blobUrl = '';
    if (pending) {
      // Before creation: the layout of the voucher PDF from the invoice's data — no number, no signature, stamp or location.
      previewNewPdf({ invoiceId: voucher.invoiceId, voucherDate: voucher.voucherDate, remarks: voucher.remarks }).unwrap()
        .then((blob) => { if (!live) return; blobUrl = URL.createObjectURL(blob); setPdf({ mode, url: blobUrl, error: '' }); })
        .catch((e) => { if (live) setPdf({ mode, url: '', error: e?.data?.message || 'Could not prepare the voucher preview' }); });
      return () => { live = false; if (blobUrl) URL.revokeObjectURL(blobUrl); };
    }
    const plain = () => generatePdf({ id: vid }).unwrap()
      .then((r) => { if (live) setPdf({ mode, url: r?.data?.voucherPdfUrl || '', error: r?.data?.voucherPdfUrl ? '' : 'No PDF returned' }); })
      .catch((e) => { if (live) setPdf({ mode, url: '', error: e?.data?.message || 'Could not prepare the voucher PDF' }); });
    if (mode === 'preview') {
      previewSigned({ documentType: 'VOUCHER', documentId: vid, signatureType: 'DEFAULT', includeStamp: true }).unwrap()
        .then((blob) => {
          if (!live) return;
          blobUrl = URL.createObjectURL(blob);
          setPdf({ mode, url: blobUrl, error: '', preview: true });
        })
        .catch(() => { if (live) plain(); });
    } else plain();
    return () => { live = false; if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [vid, pending, voucher, mode, pdfWanted, generatePdf, previewSigned, previewNewPdf]);

  const pdf = pdfState.mode === mode ? pdfState : { url: '', error: '' };
  const no = base?.voucherNumber || '';
  const src = view === 'details' ? '' : view === 'invoice' ? (invDoc ? resolveFileUrl(invDoc) : '') : (pdf.url ? fileSrc(pdf.url) : '');
  const netPayable = vd.netPayableAmount ?? inv?.netPayableAmount;

  const post = async () => {
    if (!isDraft) return;
    await postVoucher({ id: vid }).unwrap();
    setPostedHere(true);
  };

  // Pending mode: ONE explicit confirm creates the voucher (the server refuses a second one for the
  // invoice) and posts it. If the post fails the created draft is kept — a retry never creates again.
  const confirmNew = async () => {
    if (busy) return;
    setBusy(true);
    try {
      let doc = created;
      if (!doc) {
        doc = (await createVoucher({ voucherType: 'PURCHASE', invoiceId: voucher.invoiceId, voucherDate: voucher.voucherDate || undefined }).unwrap())?.data;
        setCreated(doc);
      }
      await postVoucher({ id: doc._id }).unwrap();
      setPostedHere(true);
      if (isMd) enqueueSnackbar(`Voucher ${doc.voucherNumber} created and posted — approve or sign it below`, { variant: 'success' });
      else {
        enqueueSnackbar(`Voucher ${doc.voucherNumber} created — moved to Tally Entry (1.12). The MD's seal & signature follow on MD approval`, { variant: 'success' });
        onClose?.(true);
      }
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not create the voucher', { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // Pending mode: Save as Draft keeps the voucher as a draft (created, not posted) and stays on it for review.
  const saveDraft = async () => {
    if (busy || created) return;
    setBusy(true);
    try {
      const doc = (await createVoucher({ voucherType: 'PURCHASE', invoiceId: voucher.invoiceId, voucherDate: voucher.voucherDate || undefined }).unwrap())?.data;
      setCreated(doc);
      setView('details');
      enqueueSnackbar(`Voucher ${doc.voucherNumber} saved as a draft`, { variant: 'success' });
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not save the draft', { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  /** The MD signed — stay open on the signed PDF (seal + signature) so it can be checked. */
  const signedDone = (notify) => {
    setSignedHere(true);
    setView('voucher');
    setPdfWanted(true);
    if (notify) enqueueSnackbar(`Voucher ${no} approved — seal & signature applied. Moved to Tally Entry (1.12)`, { variant: 'success' });
  };

  // Approve: post the voucher (→ 1.12); the MD's approval also applies the seal + saved signature.
  // (posted is marked once the whole approval is through, so the preview isn't rendered in between)
  const approve = async () => {
    if (busy) return; // one approval per click
    if (isMd && loc.stale()) {
      loc.refresh();
      enqueueSnackbar('Your location was refreshed — check it, then approve again', { variant: 'info' });
      return;
    }
    setBusy(true);
    let posted = false;
    try {
      if (isDraft) { await postVoucher({ id: vid }).unwrap(); posted = true; }
      if (isMd) {
        await signDocument({ documentType: 'VOUCHER', documentId: vid, signatureType: 'DEFAULT', includeStamp: true, ...(loc.payload || {}) }).unwrap();
        signedDone(true);
      } else {
        enqueueSnackbar(`Voucher ${no} approved — moved to Tally Entry (1.12). The MD's seal & signature follow on MD approval`, { variant: 'success' });
        onClose?.(true);
      }
    } catch (err) {
      if (/signing location/i.test(err?.data?.message || '')) loc.refresh();
      enqueueSnackbar(err?.data?.message || 'Could not approve the voucher', { variant: 'error' });
    } finally {
      if (posted) setPostedHere(true);
      setBusy(false);
    }
  };

  // Sign & Approve: post (if still a draft), then the MD's sign dialog.
  const openSign = async () => {
    setBusy(true);
    try {
      await post();
      setSignOpen(true);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not approve the voucher', { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const confirmLabel = isMd && !pending ? 'Approve' : 'Confirm & Create Voucher';
  const note = pending
    ? 'Nothing is created until you confirm. Confirming creates this voucher and posts it to Tally Entry (1.12); Save as Draft keeps it as a draft. The PDF is a preview — no number, signature or stamp yet.'
    : signed
    ? 'MD approved — the seal and signature are on the voucher PDF. It is in Tally Entry (1.12).'
    : isMd
      ? 'Approve applies the company seal and your saved signature. Sign & Approve lets you draw or upload a signature instead.'
      : isDraft
        ? 'Nothing is created until you confirm. Confirming moves this voucher to Tally Entry (1.12); the MD\'s seal & signature are added on MD approval.'
        : 'Already approved — the MD\'s seal & signature are pending.';

  return (
    <Dialog open onClose={() => !busy && !signOpen && onClose?.(signed)} maxWidth="lg" fullWidth
      PaperProps={{ 'data-testid': 'voucher-approve-dialog', sx: { height: { xs: '100%', md: '92vh' }, display: 'flex', flexDirection: 'column', borderRadius: { xs: 0, md: '8px' }, overflow: 'hidden' } }}>
      <Box sx={{ flexShrink: 0, px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.5, borderTop: `4px solid ${PFMS.brand}`, borderBottom: `1px solid ${PFMS.line}` }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '8px', display: 'grid', placeItems: 'center', bgcolor: '#eef4ff', color: PFMS.brand, flexShrink: 0 }}><ReceiptText size={19} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontWeight: 800, fontSize: '1.02rem', color: PFMS.ink, lineHeight: 1.25 }}>
            {signed ? 'Purchase Voucher' : isDraft ? 'Review Bill Passing Voucher' : 'Approve Purchase Voucher'} {pending ? '(not created yet)' : no}
          </Typography>
          <Typography sx={{ fontSize: '0.74rem', color: PFMS.sub }} noWrap>
            Step 1.11 Passing Voucher · {voucher?.vendorName || '—'} · Invoice {voucher?.invoiceNumber || '—'} · Net payable {fmtINR(netPayable)}
          </Typography>
        </Box>
        <IconButton onClick={() => onClose?.(signed)} disabled={busy} aria-label="Close"><X size={20} /></IconButton>
      </Box>

      {/* The voucher PDF (default) — or the vendor's invoice copy, to check it against. */}
      <Box sx={{ flexShrink: 0, px: 1.5, py: 0.75, display: 'flex', alignItems: 'center', gap: 1, borderBottom: `1px solid ${PFMS.line}`, flexWrap: 'wrap' }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => { if (v) { setView(v); if (v === 'voucher') setPdfWanted(true); } }}>
          <ToggleButton value="details" sx={toggleSx} data-testid="view-voucher-details"><ListChecks size={15} /> Voucher Details</ToggleButton>
          <ToggleButton value="voucher" sx={toggleSx} data-testid="view-voucher-pdf"><ReceiptText size={15} /> Purchase Voucher PDF</ToggleButton>
          <ToggleButton value="invoice" sx={toggleSx} disabled={!invDoc} data-testid="view-invoice-copy"><FileText size={15} /> Vendor Invoice Copy</ToggleButton>
        </ToggleButtonGroup>
        {view === 'voucher' && (signed || pdf.preview) && (
          <Chip size="small" icon={<BadgeCheck size={14} />} data-testid="approve-pdf-state"
            label={signed ? 'Signed — seal & signature applied' : 'Preview — your seal & saved signature as approving applies them'}
            sx={{ fontWeight: 700, color: signed ? '#15803d' : '#b45309', bgcolor: signed ? '#f0fdf4' : '#fffbeb', '& .MuiChip-icon': { color: 'inherit' } }} />
        )}
        {src && (
          <Button size="small" startIcon={<ExternalLink size={14} />} href={src} target="_blank" rel="noopener" sx={{ ml: 'auto', fontWeight: 700, textTransform: 'none' }}>Open in new tab</Button>
        )}
      </Box>
      <Box sx={{ flex: '1 1 auto', minHeight: { xs: 380, md: 0 }, position: 'relative', bgcolor: PFMS.surfaceAlt }}>
        {view === 'details' ? (
          <Box sx={{ position: 'absolute', inset: 0, overflow: 'auto', p: { xs: 1, md: 2 } }}>
            <VoucherReviewDetails voucher={vd} invoice={inv} />
          </Box>
        ) : src ? (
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

      {/* Below the document: where the MD is signing from, then Approve, or Sign & Approve. */}
      {isMd && !signed && !signOpen && !pending && (
        <Box sx={{ flexShrink: 0, px: 2, pt: 1, borderTop: `1px solid ${PFMS.line}` }}><SigningLocationPreview loc={loc} testId="voucher-location" /></Box>
      )}
      <Box sx={{ flexShrink: 0, px: 2, py: 1.25, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', borderTop: `1px solid ${PFMS.line}` }}>
        <Typography sx={{ mr: 'auto', fontSize: '0.8rem', color: signed ? '#15803d' : PFMS.sub, fontWeight: signed ? 700 : 400 }}>{note}</Typography>
        {signed ? (
          <Button variant="contained" onClick={() => onClose?.(true)} data-testid="voucher-approve-close">Close</Button>
        ) : (
          <>
            <Button variant="outlined" onClick={() => onClose?.(false)} disabled={busy}>Cancel</Button>
            {pending && (
              <Button variant="outlined" onClick={saveDraft} disabled={busy} data-testid="voucher-save-draft">Save as Draft</Button>
            )}
            {(isDraft || isMd) && (
              <Button variant="outlined" color="success" onClick={pending ? confirmNew : approve} disabled={busy || (!pending && isMd && !loc.canConfirm)} data-testid="voucher-approve"
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <CheckCircle2 size={16} />}>{confirmLabel}</Button>
            )}
            {isMd && !pending && (
              <Button variant="contained" onClick={openSign} disabled={busy} data-testid="voucher-sign-and-approve"
                startIcon={<FileSignature size={16} />}>Sign &amp; Approve</Button>
            )}
          </>
        )}
      </Box>

      {/* Sign & Approve — the MD sign dialog (saved signature / draw / upload, stamp, preview). */}
      {isMd && !pending && (
        <SignDocumentDialog open={signOpen} documentType="VOUCHER" documentId={vid} documentTitle={no}
          onClose={(ok) => { setSignOpen(false); if (ok) signedDone(false); }} />
      )}
    </Dialog>
  );
};

export default VoucherSignApproveDialog;
