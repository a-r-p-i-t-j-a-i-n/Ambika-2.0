import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Box, Typography,
  CircularProgress, Stepper, Step, StepLabel, Alert, ToggleButtonGroup, ToggleButton, Switch, FormControlLabel,
} from '@mui/material';
import { PenTool, CheckCircle2, X, Upload, BadgeCheck, Eye } from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useSignDocumentMutation, usePreviewSignedDocumentMutation, useGetSignatureProfileQuery,
} from '../../../store/api/procurementApi';
import SignaturePad from './SignaturePad';
import SignatureUpload from './SignatureUpload';
import PdfViewerModal from '../common/PdfViewerModal';
import { SignatureBox, StampView, AuthorizationBlockPreview } from './SignatureStampPreview';
import { useProtectedImage, defaultAssetPath } from './signatureAssets';
import { PFMS } from '../pfmsTheme';
import useSigningLocation from './signingLocation/useSigningLocation';
import SigningLocationPreview from './signingLocation/SigningLocationPreview';

const STEPS = ['Signature & stamp', 'Preview & confirm'];
const METHODS = { DEFAULT: 'DEFAULT', DRAW: 'DRAW', UPLOAD: 'UPLOAD' };
const SIGNATURE_TYPE = { DEFAULT: 'DEFAULT', DRAW: 'DRAWN', UPLOAD: 'UPLOADED' };

/**
 * Generic MD sign-off dialog — driven purely by (documentType, documentId),
 * with zero document-specific logic. Reused for GRN, Bill Passing Voucher and
 * the PI advance sheet (and any future document type the engine registers).
 *
 * Signature: the DEFAULT one is preselected — the company's default signature
 * image, or, when none is uploaded, the "Digitally authorized <name>" box. The
 * MD can instead draw or upload a different signature for this one document
 * (SignaturePad / SignatureUpload share the {isEmpty, clear, toDataUrl} ref
 * contract and both produce a PNG data URL). Stamp: the company stamp is applied
 * by default (the uploaded one, else the built-in AGL stamp) and can be switched
 * off. Step 2 previews the block and can render the real PDF (nothing saved)
 * before the MD signs. The server re-checks that the signer is the MD.
 */
const SignDocumentDialog = ({ open, onClose, documentType, documentId, documentTitle }) => {
  const { enqueueSnackbar } = useSnackbar();
  const userName = useSelector((s) => s.auth.user?.name || '');
  const drawRef = useRef(null);
  const uploadRef = useRef(null);
  const [method, setMethod] = useState(METHODS.DEFAULT);
  const [includeStamp, setIncludeStamp] = useState(true);
  const [step, setStep] = useState(0);
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [pdfPreview, setPdfPreview] = useState(null);
  const [signDocument, { isLoading }] = useSignDocumentMutation();
  const [previewPdf, { isLoading: previewing }] = usePreviewSignedDocumentMutation();
  const { data: profileRes, isLoading: profileLoading } = useGetSignatureProfileQuery(undefined, { skip: !open });
  const profile = profileRes?.data || {};
  const defSig = useProtectedImage(open && profile.signature ? defaultAssetPath('signature') : '', profile.signature?.sha256);
  const defStamp = useProtectedImage(open && profile.stamp ? defaultAssetPath('stamp') : '', profile.stamp?.sha256);

  const activeRef = method === METHODS.DRAW ? drawRef : uploadRef;
  // The signing location is read only on the confirm step — a fresh fix, never earlier.
  const loc = useSigningLocation(open && step === 1, `${documentType}:${documentId}`);

  // Every opening starts clean (step 1, default signature, stamp on). Done while rendering — the same reset the
  // effect used to make after the render — so no setState runs inside an effect.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setStep(0); setSignatureDataUrl(''); setMethod(METHODS.DEFAULT); setIncludeStamp(true); }
  }
  useEffect(() => () => { if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url); }, [pdfPreview]);

  const handleMethodChange = (_e, next) => {
    if (!next) return; // ToggleButtonGroup fires null when clicking the already-selected option
    setMethod(next);
  };

  const handleNext = () => {
    if (method !== METHODS.DEFAULT) {
      if (activeRef.current?.isEmpty()) {
        enqueueSnackbar(
          method === METHODS.DRAW ? 'Please draw a signature first' : 'Please upload a signature image first',
          { variant: 'warning' },
        );
        return;
      }
      setSignatureDataUrl(activeRef.current.toDataUrl());
    } else setSignatureDataUrl('');
    setStep(1);
  };

  const body = () => ({
    documentType, documentId,
    signatureType: SIGNATURE_TYPE[method],
    ...(method === METHODS.DEFAULT ? {} : { signatureImageBase64: signatureDataUrl }),
    includeStamp,
    ...(loc.payload || {}),
  });

  const handlePreviewPdf = async () => {
    try {
      const blob = await previewPdf(body()).unwrap();
      setPdfPreview({ url: URL.createObjectURL(blob) });
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not render the preview', { variant: 'error' });
    }
  };

  const handleConfirmSign = async () => {
    if (isLoading) return; // one approval per click — never a second request in flight
    if (loc.stale()) {
      loc.refresh();
      enqueueSnackbar('Your location was refreshed — check it, then confirm again', { variant: 'info' });
      return;
    }
    try {
      await signDocument(body()).unwrap();
      enqueueSnackbar('Document signed — MD Approved', { variant: 'success' });
      onClose?.(true);
    } catch (err) {
      if (/signing location/i.test(err?.data?.message || '')) loc.refresh(); // expired / invalid location token
      enqueueSnackbar(err?.data?.message || 'Failed to sign document', { variant: 'error' });
    }
  };

  const signaturePreview = method === METHODS.DEFAULT
    ? { imageUrl: defSig.url, loading: defSig.loading, name: userName, designation: profile.designation }
    : { imageUrl: signatureDataUrl, name: userName, designation: profile.designation };
  // Which official stamp this document type prints — the backend's stampPolicy.js, served in the profile.
  const stampKind = profile.stampKinds?.[documentType] || null;
  const checkedStamp = stampKind === 'CHECKED';
  const stampPreview = {
    // An unmapped document type prints no stamp.
    none: !includeStamp || (!profileLoading && !stampKind),
    imageUrl: defStamp.url,
    loading: profileLoading || defStamp.loading,
    generated: profile.generatedStamp,
    checked: checkedStamp,
    idSuffix: 'sign',
  };

  return (
    <Dialog open={open} onClose={() => onClose?.(false)} maxWidth="sm" fullWidth data-testid="sign-document-dialog">
      <DialogTitle sx={{ fontWeight: 800 }}>
        Sign Document
        {documentTitle && <Typography component="span" sx={{ ml: 1, color: 'text.secondary', fontWeight: 600, fontSize: '0.85rem' }}>{documentTitle}</Typography>}
      </DialogTitle>
      <DialogContent dividers>
        <Stepper activeStep={step} sx={{ mb: 3 }}>
          {STEPS.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
        </Stepper>

        {step === 0 && (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              The signature and stamp are embedded permanently into the document's PDF once you sign.
            </Typography>
            <ToggleButtonGroup value={method} exclusive onChange={handleMethodChange} size="small" sx={{ mb: 2, flexWrap: { xs: 'wrap', sm: 'nowrap' } }} fullWidth>
              <ToggleButton value={METHODS.DEFAULT} data-testid="sign-method-default">
                <BadgeCheck size={15} style={{ marginRight: 6 }} /> Default
              </ToggleButton>
              <ToggleButton value={METHODS.DRAW} data-testid="sign-method-draw">
                <PenTool size={15} style={{ marginRight: 6 }} /> Draw Signature
              </ToggleButton>
              <ToggleButton value={METHODS.UPLOAD} data-testid="sign-method-upload">
                <Upload size={15} style={{ marginRight: 6 }} /> Upload Signature
              </ToggleButton>
            </ToggleButtonGroup>

            {method === METHODS.DEFAULT && (
              <Box data-testid="sign-default-panel" sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'flex-start' }}>
                {profileLoading ? <CircularProgress size={18} /> : (
                  <SignatureBox {...signaturePreview} width={260} testId="sign-default-preview" />
                )}
                <Typography sx={{ fontSize: '0.75rem', color: PFMS.sub }}>
                  {profile.signature
                    ? 'Your default signature (Company Settings → Signature & Stamp).'
                    : `No signature image is uploaded — the PDF prints "Digitally authorized ${userName}".`}
                </Typography>
              </Box>
            )}
            {method === METHODS.DRAW && <SignaturePad ref={drawRef} />}
            {method === METHODS.UPLOAD && <SignatureUpload ref={uploadRef} />}

            <Box sx={{ mt: 2.5, pt: 2, borderTop: `1px solid ${PFMS.line}`, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <StampView {...stampPreview} size={72} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <FormControlLabel
                  control={<Switch checked={includeStamp} onChange={(e) => setIncludeStamp(e.target.checked)} inputProps={{ 'data-testid': 'sign-include-stamp' }} />}
                  label={<Typography sx={{ fontSize: '0.85rem', fontWeight: 700 }}>{checkedStamp ? 'Apply "Checked" stamp' : 'Apply company stamp'}</Typography>}
                />
                <Typography sx={{ fontSize: '0.75rem', color: PFMS.sub }}>
                  {checkedStamp ? 'A green "CHECKED" stamp — this document is checked by the MD, not authorised for payment.' : profile.stamp ? 'The uploaded company stamp.' : 'No stamp image is uploaded — the built-in AGL stamp is used.'}
                </Typography>
              </Box>
            </Box>
          </Box>
        )}

        {step === 1 && (
          <Box>
            <Alert severity="warning" sx={{ mb: 2 }}>
              <Typography sx={{ fontWeight: 700, mb: 1 }}>Are you sure you want to sign this document?</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: '0.8rem', mb: 0.5 }}>Once signed:</Typography>
              <Box component="ul" sx={{ mt: 0, mb: 0, pl: 2.5 }}>
                <Typography component="li" variant="body2">This document will become officially approved.</Typography>
                <Typography component="li" variant="body2">The signature and stamp below will be permanently embedded into the PDF.</Typography>
                <Typography component="li" variant="body2">This action — and exactly which signature and stamp were used — is recorded in the audit trail.</Typography>
              </Box>
            </Alert>
            <Box sx={{ mb: 1.5 }}><SigningLocationPreview loc={loc} testId="sign-location" /></Box>
            <AuthorizationBlockPreview companyName={profile.companyName} stamp={stampPreview} signature={signaturePreview} testId="sign-confirm-preview" />
            <Button size="small" variant="outlined" sx={{ mt: 1.5 }} onClick={handlePreviewPdf} disabled={previewing}
              startIcon={previewing ? <CircularProgress size={14} /> : <Eye size={15} />} data-testid="sign-preview-pdf">
              Preview signed PDF
            </Button>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        {step === 0 && (
          <>
            <Button startIcon={<X size={16} />} onClick={() => onClose?.(false)}>Cancel</Button>
            <Button variant="contained" startIcon={<PenTool size={16} />} onClick={handleNext}>Continue</Button>
          </>
        )}
        {step === 1 && (
          <>
            <Button onClick={() => setStep(0)} disabled={isLoading}>Back</Button>
            <Button onClick={() => onClose?.(false)} disabled={isLoading}>Cancel</Button>
            <Button variant="contained" color="success"
              startIcon={isLoading ? <CircularProgress size={16} color="inherit" /> : <CheckCircle2 size={16} />}
              onClick={handleConfirmSign} disabled={isLoading || !loc.canConfirm} data-testid="sign-confirm">
              Sign Document
            </Button>
          </>
        )}
      </DialogActions>
      <PdfViewerModal open={Boolean(pdfPreview)} url={pdfPreview?.url} title={`${documentTitle || 'Document'} — preview (not signed yet)`}
        onClose={() => setPdfPreview(null)} />
    </Dialog>
  );
};

export default SignDocumentDialog;
