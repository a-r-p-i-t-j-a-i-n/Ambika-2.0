import React, { useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Box, Typography, Alert, Stack, CircularProgress, Divider,
} from '@mui/material';
import { Upload, Trash2, PenTool, Check, X, Signature, Stamp, RotateCcw } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useGetSignatureProfileQuery } from '../../../store/api/procurementApi';
import { useUploadCompanyPdfAssetMutation, useRemoveCompanyPdfAssetMutation } from '../../../store/api/pricingApi';
import SignaturePad from './SignaturePad';
import { AuthorizationBlockPreview, SignatureBox, StampView } from './SignatureStampPreview';
import { useProtectedImage, defaultAssetPath } from './signatureAssets';
import { PFMS } from '../pfmsTheme';

const MAX_BYTES = 1024 * 1024; // the server's limit (pricing/company-pdf-assets.js)
const ACCEPT = ['image/png', 'image/jpeg'];

const dataUrlToFile = async (dataUrl, name) => new File([await (await fetch(dataUrl)).blob()], name, { type: 'image/png' });

/**
 * Large scans (e.g. a 1254 px stamp PNG of 1.3 MB) are scaled down in the
 * browser to fit the 1 MB limit — the user sees the scaled result before saving.
 */
const fitImage = async (file) => {
  if (file.size <= MAX_BYTES) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    for (const max of [1200, 900, 700, 500]) {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * k); canvas.height = Math.round(img.naturalHeight * k);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9));
      if (blob && blob.size <= MAX_BYTES) return new File([blob], file.name.replace(/\.\w+$/, file.type === 'image/jpeg' ? '.jpg' : '.png'), { type: blob.type });
    }
    return null;
  } finally { URL.revokeObjectURL(url); }
};

/** One slot (signature / stamp): current default, or a staged replacement awaiting Save. */
const AssetSlot = ({ kind, title, icon, current, staged, onStage, onDraw, onRemove, busy, fallbackText, preview }) => {
  const inputRef = useRef(null);
  return (
    <Box data-testid={`md-asset-${kind}`} sx={{ border: `1px solid ${PFMS.line}`, borderRadius: '8px', p: 1.5, flex: 1, minWidth: 0 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        {React.createElement(icon, { size: 16, color: PFMS.sub })}
        <Typography sx={{ fontWeight: 700, fontSize: '0.88rem' }}>{title}</Typography>
        {staged && <Typography sx={{ fontSize: '0.7rem', fontWeight: 800, color: '#b45309' }} data-testid={`md-asset-${kind}-staged`}>NOT SAVED</Typography>}
      </Stack>
      <Box sx={{ minHeight: 100, display: 'grid', placeItems: 'center', bgcolor: '#fafaf8', borderRadius: '6px', mb: 1 }}>{preview}</Box>
      <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub, mb: 1, wordBreak: 'break-word' }} data-testid={`md-asset-${kind}-meta`}>
        {staged ? `${staged.file.name} · ${Math.max(1, Math.round(staged.file.size / 1024))} KB — preview, not saved yet`
          : current ? `${current.fileName || 'image'} · ${current.width}×${current.height}px · uploaded ${current.uploadedAt ? new Date(current.uploadedAt).toLocaleDateString('en-IN') : ''}${current.uploadedByName ? ` by ${current.uploadedByName}` : ''}`
            : fallbackText}
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg" hidden data-testid={`md-asset-${kind}-input`}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onStage(f); }} />
        <Button size="small" variant="outlined" startIcon={<Upload size={14} />} disabled={busy} onClick={() => inputRef.current?.click()}
          data-testid={`md-asset-${kind}-upload`}>
          {current ? 'Replace' : 'Upload'}
        </Button>
        {onDraw && (
          <Button size="small" variant="outlined" startIcon={<PenTool size={14} />} disabled={busy} onClick={onDraw} data-testid={`md-asset-${kind}-draw`}>Draw</Button>
        )}
        {current && !staged && (
          <Button size="small" color="error" startIcon={<Trash2 size={14} />} disabled={busy} onClick={onRemove} data-testid={`md-asset-${kind}-remove`}>
            Use built-in
          </Button>
        )}
      </Stack>
    </Box>
  );
};

/**
 * Signature & Stamp — the DEFAULT authorised signature and company stamp
 * (the same images Company Settings holds). Every change is previewed first
 * and only applied on Save; documents signed earlier keep the exact images
 * they were signed with (the server keeps every version). The MD or a
 * settings.edit holder can change them — the server enforces it.
 */
const MdSignatureStampDialog = ({ open, onClose }) => {
  const { enqueueSnackbar } = useSnackbar();
  const userName = useSelector((s) => s.auth.user?.name || '');
  const { data, isLoading, isError } = useGetSignatureProfileQuery(undefined, { skip: !open });
  const profile = data?.data || {};
  const [upload, { isLoading: uploading }] = useUploadCompanyPdfAssetMutation();
  const [remove, { isLoading: removing }] = useRemoveCompanyPdfAssetMutation();
  const [staged, setStaged] = useState({});      // kind → { file, url }
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [drawing, setDrawing] = useState(false);
  const padRef = useRef(null);
  const busy = uploading || removing;

  const curSig = useProtectedImage(open && profile.signature ? defaultAssetPath('signature') : '', profile.signature?.sha256);
  const curStamp = useProtectedImage(open && profile.stamp ? defaultAssetPath('stamp') : '', profile.stamp?.sha256);

  // Closing drops anything staged but not saved.
  const handleClose = () => {
    Object.values(staged).forEach((s) => URL.revokeObjectURL(s.url));
    setStaged({}); setDrawing(false); setConfirmRemove(null);
    onClose();
  };

  const stage = async (kind, raw) => {
    if (!ACCEPT.includes(raw.type)) { enqueueSnackbar('Only PNG or JPEG images are accepted.', { variant: 'error' }); return; }
    const file = await fitImage(raw);
    if (!file) { enqueueSnackbar('This image is too large even after scaling — please use a smaller file.', { variant: 'error' }); return; }
    setStaged((s) => { if (s[kind]) URL.revokeObjectURL(s[kind].url); return { ...s, [kind]: { file, url: URL.createObjectURL(file) } }; });
  };
  const discard = (kind) => setStaged((s) => { if (s[kind]) URL.revokeObjectURL(s[kind].url); const n = { ...s }; delete n[kind]; return n; });

  const saveAll = async () => {
    try {
      for (const kind of Object.keys(staged)) {
        await upload({ kind, file: staged[kind].file }).unwrap();
      }
      enqueueSnackbar('Default signature & stamp saved — new approvals use them; signed documents are unchanged', { variant: 'success' });
      setStaged({});
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not save the image', { variant: 'error' });
    }
  };

  const doRemove = async () => {
    try {
      await remove(confirmRemove).unwrap();
      enqueueSnackbar(confirmRemove === 'stamp' ? 'Stamp removed — the built-in AGL stamp is used from now on' : 'Signature removed — the "Digitally authorized" box is used from now on', { variant: 'success' });
      setConfirmRemove(null);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not remove the image', { variant: 'error' });
    }
  };

  const finishDrawing = async () => {
    if (padRef.current?.isEmpty()) { enqueueSnackbar('Please draw a signature first', { variant: 'warning' }); return; }
    await stage('signature', await dataUrlToFile(padRef.current.toDataUrl(), 'drawn-signature.png'));
    setDrawing(false);
  };

  const sigView = staged.signature
    ? { imageUrl: staged.signature.url }
    : { imageUrl: curSig.url, loading: curSig.loading };
  const stampView = staged.stamp
    ? { imageUrl: staged.stamp.url }
    : { imageUrl: curStamp.url, loading: curStamp.loading, generated: profile.generatedStamp };
  const dirty = Object.keys(staged).length > 0;

  return (
    <Dialog open={open} onClose={() => !busy && handleClose()} maxWidth="md" fullWidth data-testid="md-signature-stamp-dialog">
      <DialogTitle sx={{ fontWeight: 800 }}>Signature &amp; Stamp</DialogTitle>
      <DialogContent dividers>
        {isLoading && <Box sx={{ py: 4, display: 'grid', placeItems: 'center' }}><CircularProgress size={24} /></Box>}
        {isError && <Alert severity="error">You don't have access to the signature and stamp settings.</Alert>}
        {!isLoading && !isError && (
          <>
            <Typography sx={{ fontSize: '0.82rem', color: PFMS.sub, mb: 1.5 }}>
              The default authorised signature and company stamp: applied when the MD signs a GRN, Bill Passing Voucher or PI
              advance sheet with “Default”, and printed on approved Purchase Orders. Documents already signed or approved keep
              the exact signature and stamp they were signed with.
            </Typography>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
              <AssetSlot
                kind="signature" title="Authorised signature" icon={Signature} current={profile.signature} staged={staged.signature}
                onStage={(f) => stage('signature', f)} onDraw={() => setDrawing(true)} onRemove={() => setConfirmRemove('signature')} busy={busy}
                fallbackText={'Built-in: the "Digitally authorized <name>" box (no image).'}
                preview={<SignatureBox {...sigView} name={userName} designation={profile.designation} width={240} testId="md-asset-signature-preview" />}
              />
              <AssetSlot
                kind="stamp" title="Company stamp" icon={Stamp} current={profile.stamp} staged={staged.stamp}
                onStage={(f) => stage('stamp', f)} onRemove={() => setConfirmRemove('stamp')} busy={busy}
                fallbackText="Built-in: the AGL company stamp."
                preview={<StampView {...stampView} size={96} idSuffix="mgr" />}
              />
            </Stack>

            {drawing && (
              <Box sx={{ mt: 1.5, p: 1.5, border: `1px dashed ${PFMS.line}`, borderRadius: '8px' }} data-testid="md-asset-draw-panel">
                <SignaturePad ref={padRef} />
                <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                  <Button size="small" onClick={() => setDrawing(false)}>Cancel</Button>
                  <Button size="small" variant="contained" onClick={finishDrawing} data-testid="md-asset-draw-done">Use this signature</Button>
                </Stack>
              </Box>
            )}

            <Divider sx={{ my: 2 }} />
            <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: PFMS.sub, mb: 1 }}>
              {dirty ? 'Preview — not saved yet' : 'As it prints on the PDF'}
            </Typography>
            <AuthorizationBlockPreview companyName={profile.companyName} stamp={{ ...stampView, idSuffix: 'mgr2' }}
              signature={{ ...sigView, name: userName, designation: profile.designation }} testId="md-asset-block-preview" />

            {confirmRemove && (
              <Alert severity="warning" sx={{ mt: 2 }} data-testid="md-asset-remove-confirm"
                action={(
                  <Stack direction="row" spacing={1}>
                    <Button size="small" color="inherit" onClick={() => setConfirmRemove(null)} disabled={removing}>Keep</Button>
                    <Button size="small" color="error" variant="contained" onClick={doRemove} disabled={removing} data-testid="md-asset-remove-yes">Remove</Button>
                  </Stack>
                )}>
                Remove the uploaded {confirmRemove}? New approvals then use the built-in {confirmRemove === 'stamp' ? 'AGL stamp' : '"Digitally authorized" box'}.
                Signed documents keep theirs. It can be restored from the Recycle Bin.
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1, flexWrap: 'wrap' }}>
        {dirty && Object.keys(staged).map((k) => (
          <Button key={k} size="small" startIcon={<RotateCcw size={14} />} onClick={() => discard(k)} disabled={busy} data-testid={`md-asset-${k}-discard`}>
            Discard new {k}
          </Button>
        ))}
        <Box sx={{ flex: 1 }} />
        <Button startIcon={<X size={16} />} onClick={handleClose} disabled={busy}>Close</Button>
        <Button variant="contained" startIcon={uploading ? <CircularProgress size={14} color="inherit" /> : <Check size={16} />}
          disabled={!dirty || busy} onClick={saveAll} data-testid="md-asset-save">
          Save as default
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default MdSignatureStampDialog;
