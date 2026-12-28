import React, { useState } from 'react';
import { Box, Typography, Button, CircularProgress } from '@mui/material';
import { FileText, ExternalLink, Download } from 'lucide-react';
import { fileHref } from '../indents/indentMeta';
import { PFMS } from '../pfmsTheme';
import { downloadStoredFile } from '../../../utils/downloadStoredFile';

const DownloadButton = ({ doc, testId }) => {
  const [busy, setBusy] = useState(false);
  return (
    <Button size="small" data-testid={testId} disabled={busy}
      startIcon={busy ? <CircularProgress size={12} /> : <Download size={13} />}
      onClick={async () => { setBusy(true); try { await downloadStoredFile(doc); } finally { setBusy(false); } }}>
      Download
    </Button>
  );
};

/**
 * Every proof file, read-only, each with its own View and Download — shared by the GRN page's QC section,
 * the QC Details page and (testIdPrefix="grn") the GRN page's GRN Proof, so all list files the same way.
 */
const QcProofFiles = ({ docs = [], label = 'QC Report / Photo', compact = false, testIdPrefix = 'qc' }) => {
  const list = docs.filter((d) => d?.fileUrl);
  if (!list.length) return null;
  return (
    <Box data-testid={`${testIdPrefix}-proof-files`}>
      {label && (
        <Typography sx={compact
          ? { fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', color: PFMS.sub, mb: 0.5 }
          : { fontSize: '0.82rem', fontWeight: 700, color: PFMS.ink, mb: 0.75 }}>{label}</Typography>
      )}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        {list.map((d, i) => (
          <Box key={`${d.fileUrl}|${i}`} data-testid={`${testIdPrefix}-attachment`}
            sx={{ display: 'flex', alignItems: 'center', gap: 1, p: compact ? 0.75 : 1.25, border: `1px solid ${PFMS.line}`, borderRadius: '10px', bgcolor: PFMS.surface, flexWrap: 'wrap' }}>
            <FileText size={16} color={PFMS.brand} />
            <Typography sx={{ flex: '1 1 160px', minWidth: 0, fontSize: '0.86rem', color: PFMS.ink, overflowWrap: 'anywhere' }}>{d.fileName || 'QC file'}</Typography>
            <Button size="small" data-testid={`${testIdPrefix}-proof-view`} startIcon={<ExternalLink size={13} />} href={fileHref(d.fileUrl)} target="_blank" rel="noopener">View</Button>
            <DownloadButton doc={d} testId={`${testIdPrefix}-proof-download`} />
          </Box>
        ))}
      </Box>
    </Box>
  );
};

export default QcProofFiles;
