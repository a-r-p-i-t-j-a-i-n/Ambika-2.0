import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useSnackbar } from 'notistack';
import { useGetApprovalQuery, usePreviewSignedDocumentMutation, useSignDocumentMutation } from '../../../store/api/procurementApi';
import { isMdUser, isEngineRow } from './mdApprovalMeta';
import useSigningLocation from './signingLocation/useSigningLocation';

/**
 * The MD sign-off of an engine row (GRN / voucher / PI): the approval record, its
 * PDF and the review → approve / sign handlers. Shared by the drawer and the
 * MD Approval split view's details panel, so both approve through one path.
 */
const useEngineReview = (row, open = Boolean(row)) => {
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const [signOpen, setSignOpen] = useState(false);
  const [pdf, setPdf] = useState(null);

  const { data: apRes, isFetching: apLoading } = useGetApprovalQuery(
    { documentType: row?.documentType, documentId: row?.documentId },
    { skip: !open || !row || !isEngineRow(row) },
  );
  const approval = apRes?.data;
  const signed = approval ? approval.status === 'APPROVED' : row?.engineStatus === 'APPROVED';
  const pending = !signed;
  const pdfUrl = signed ? (approval?.signedPdfUrl || row?.signedPdfUrl) : (approval?.unsignedPdfUrl || row?.unsignedPdfUrl);
  // Passing Voucher / GRN: the MD gets ONE "Review & Approve" — the document's
  // current PDF with the MD's seal & saved signature as approving applies them
  // (nothing saved), with "Approve" (applies them) and "Sign & Approve" (the sign
  // dialog: draw / upload, stamp on or off). No preview → the stored PDF, then
  // straight to signing. PI keeps View PDF + Approve.
  const { enqueueSnackbar } = useSnackbar();
  const [previewSigned] = usePreviewSignedDocumentMutation();
  const [signDocument, { isLoading: approving }] = useSignDocumentMutation();
  const reviewAndApprove = ['VOUCHER', 'GRN'].includes(row?.documentType) && pending && isMd;
  useEffect(() => () => { if (pdf?.blob) URL.revokeObjectURL(pdf.url); }, [pdf]);
  // Where the MD is when pressing Approve in the review PDF — read only while that review is open.
  const loc = useSigningLocation(Boolean(pdf?.sign) && pending && isMd, `${row?.documentType}:${row?.documentId}`);
  const openReview = async () => {
    const title = `${row.documentNumber} — review, then approve`;
    setPdf({ url: '', loading: true, title, sign: true });
    try {
      const blob = await previewSigned({ documentType: row.documentType, documentId: row.documentId, signatureType: 'DEFAULT', includeStamp: true }).unwrap();
      setPdf({ url: URL.createObjectURL(blob), blob: true, title: `${row.documentNumber} — with your seal & signature (preview), then approve`, sign: true });
    } catch (err) {
      // The required stamp is unavailable (503): say so — the stored PDF below is shown unstamped, and signing is refused until it is back.
      if (err?.status === 503 && err?.data?.message) enqueueSnackbar(err.data.message, { variant: 'error' });
      if (pdfUrl) setPdf({ url: pdfUrl, title, sign: true });
      else { setPdf(null); setSignOpen(true); }
    }
  };
  // Approve from the review: the company seal + the MD's saved signature.
  const approveWithDefault = async () => {
    if (approving) return; // one approval per click
    if (loc.stale()) {
      loc.refresh();
      enqueueSnackbar('Your location was refreshed — check it, then approve again', { variant: 'info' });
      return;
    }
    try {
      await signDocument({ documentType: row.documentType, documentId: row.documentId, signatureType: 'DEFAULT', includeStamp: true, ...(loc.payload || {}) }).unwrap();
      enqueueSnackbar(`${row.documentNumber} approved — seal & signature applied`, { variant: 'success' });
      setPdf(null);
    } catch (err) {
      if (/signing location/i.test(err?.data?.message || '')) loc.refresh();
      enqueueSnackbar(err?.data?.message || 'Could not approve the document', { variant: 'error' });
    }
  };
  return {
    isMd, signOpen, setSignOpen, pdf, setPdf, approval, apLoading, signed, pending, pdfUrl,
    approving, reviewAndApprove, openReview, approveWithDefault, loc,
  };
};


export default useEngineReview;
