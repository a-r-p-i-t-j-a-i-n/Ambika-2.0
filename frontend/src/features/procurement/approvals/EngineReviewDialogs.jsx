import React from 'react';
import { Button, CircularProgress } from '@mui/material';
import { CheckCircle2, PenTool } from 'lucide-react';
import SignDocumentDialog from './SignDocumentDialog';
import PdfViewerModal from '../common/PdfViewerModal';
import SigningLocationPreview from './signingLocation/SigningLocationPreview';

/** The sign dialog + PDF viewer that go with useEngineReview. */
const EngineReviewDialogs = ({ row, review }) => {
  const { isMd, pending, signOpen, setSignOpen, pdf, setPdf, approving, approveWithDefault, loc } = review;
  return (
    <>
      <SignDocumentDialog open={signOpen} documentType={row.documentType} documentId={row.documentId}
        documentTitle={row.documentNumber} onClose={() => setSignOpen(false)} />
      <PdfViewerModal
        open={Boolean(pdf)} url={pdf?.url} title={pdf?.title} loading={Boolean(pdf?.loading)} onClose={() => setPdf(null)}
        notice={pdf?.sign && pending && isMd ? <SigningLocationPreview loc={loc} testId="review-location" /> : null}
        action={pdf?.sign && pending && isMd ? (
          <>
            <Button variant="outlined" color="success" startIcon={approving ? <CircularProgress size={15} color="inherit" /> : <CheckCircle2 size={15} />}
              data-testid="md-preview-approve-default" disabled={approving || Boolean(pdf?.loading) || !loc.canConfirm} onClick={approveWithDefault}>
              Approve
            </Button>
            <Button variant="contained" color="success" startIcon={<PenTool size={15} />} data-testid="md-preview-approve"
              disabled={approving} onClick={() => { setPdf(null); setSignOpen(true); }}>
              Sign &amp; Approve
            </Button>
          </>
        ) : null}
      />
    </>
  );
};


export default EngineReviewDialogs;
