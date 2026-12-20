import React from 'react';
import { Box, Typography, CircularProgress } from '@mui/material';
import { STAMP_COLOR, fmtSlashDate } from './signatureAssets';
// The two official AGL stamps, the same files the PDFs print (backend src/assets/pdf/):
//   payment — purple "AUTHORIZED FOR PAYMENT": the default stamp of payment documents until one is uploaded
//   checked — green "CHECKED": PO / GRN / verification-only documents (never replaced by an upload)
import builtinStampUrl from '../../../assets/agl-payment-stamp.png';
import checkedStampUrl from '../../../assets/agl-checked-stamp.png';

/**
 * On-screen previews of the authorisation block the PDFs print
 * (backend modules/approvals/signatureBlock.pdf.js) — the same stamp, the same
 * "DIGITALLY AUTHORIZED" box — so the MD sees what will be applied before
 * signing or saving a new default.
 */

// Letters along an SVG arc path.
const ArcText = ({ id, d, text, size, color = STAMP_COLOR }) => (
  <>
    <defs><path id={id} d={d} /></defs>
    <text fill={color} fontFamily="Helvetica, Arial, sans-serif" fontWeight="700" fontSize={size} letterSpacing="0.6">
      <textPath href={`#${id}`} startOffset="50%" textAnchor="middle">{text}</textPath>
    </text>
  </>
);

/** The vector stamp documents were signed with before the built-in AGL stamp image. */
export const GeneratedStamp = ({ size = 96, top = '', bottom = '', band = ['AUTHORIZED FOR', 'PAYMENT'], idSuffix = 'x', color = STAMP_COLOR }) => {
  const r = 40; const c = 50; const tr = r - 6.5;
  const lines = (Array.isArray(band) ? band : [band]).filter(Boolean);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`Company stamp: ${top} ${lines.join(' ')} ${bottom}`} data-testid="generated-stamp">
      <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray="3 1.6" />
      <circle cx={c} cy={c} r={r - 13} fill="none" stroke={color} strokeWidth="0.8" />
      <ArcText id={`st-top-${idSuffix}`} d={`M ${c - tr} ${c} A ${tr} ${tr} 0 0 1 ${c + tr} ${c}`} text={top} size={6} color={color} />
      <ArcText id={`st-bot-${idSuffix}`} d={`M ${c - tr} ${c} A ${tr} ${tr} 0 0 0 ${c + tr} ${c}`} text={bottom} size={6} color={color} />
      <g transform={`rotate(-7 ${c} ${c})`}>
        <rect x={c - r - 3} y={c - (lines.length > 1 ? 12.4 : 8.4)} width={r * 2 + 6} height={lines.length > 1 ? 24.8 : 16.8} rx="2.5" fill={color} />
        {lines.length > 1 ? (
          <>
            <text x={c} y={c - 2.2} textAnchor="middle" fill="#fff" fontFamily="Helvetica, Arial, sans-serif" fontWeight="700" fontSize="7.6">{lines[0]}</text>
            <text x={c} y={c + 8.4} textAnchor="middle" fill="#fff" fontFamily="Helvetica, Arial, sans-serif" fontWeight="700" fontSize="10.4">{lines[1]}</text>
          </>
        ) : (
          <text x={c} y={c + 3} textAnchor="middle" fill="#fff" fontFamily="Helvetica, Arial, sans-serif" fontWeight="700" fontSize="8.8">{lines[0]}</text>
        )}
      </g>
    </svg>
  );
};

/** The signature box: an image over name + date, or the "DIGITALLY AUTHORIZED" box. */
export const SignatureBox = ({ imageUrl, loading, name, designation, date = new Date(), width = 220, testId = 'signature-box' }) => (
  <Box data-testid={testId} sx={{
    width, maxWidth: '100%', minHeight: 64, boxSizing: 'border-box', borderRadius: '4px', px: 1, py: 0.75,
    border: '1px dashed #9CC3EE', bgcolor: '#F2F7FD', textAlign: 'center',
    display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
  }}>
    {loading ? <CircularProgress size={18} /> : imageUrl ? (
      <>
        <Box component="img" src={imageUrl} alt="Signature" sx={{ maxWidth: '100%', maxHeight: 34, objectFit: 'contain' }} />
        <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, fontStyle: 'italic', color: '#1A5FA8', lineHeight: 1.2 }}>{name || '—'}</Typography>
      </>
    ) : (
      <>
        <Typography sx={{ fontSize: '0.55rem', fontWeight: 700, letterSpacing: '0.12em', color: '#A09D97' }}>DIGITALLY AUTHORIZED</Typography>
        <Typography sx={{ fontSize: '0.95rem', fontWeight: 800, fontStyle: 'italic', color: '#1A5FA8', lineHeight: 1.25 }}>{name || '—'}</Typography>
      </>
    )}
    <Typography sx={{ fontSize: '0.58rem', color: '#A09D97' }}>{[fmtSlashDate(date), designation].filter(Boolean).join('  ·  ')}</Typography>
  </Box>
);

/**
 * Stamp image, else the built-in AGL stamp. `none` shows nothing (signed without
 * a stamp); `legacyGenerated` draws the vector stamp older documents were signed with.
 */
export const StampView = ({ imageUrl, loading, generated, size = 96, none = false, idSuffix, legacyGenerated = false, checked = false }) => {
  // A document the MD only checks (a GRN): the official green CHECKED image, never the company's payment stamp.
  if (checked && !none) return <Box component="img" src={checkedStampUrl} alt="CHECKED stamp" data-testid="checked-stamp" sx={{ width: size, height: size, objectFit: 'contain' }} />;
  if (none) return <Box sx={{ width: size, height: size, display: 'grid', placeItems: 'center' }}><Typography sx={{ fontSize: '0.7rem', color: '#94a3b8' }}>No stamp</Typography></Box>;
  if (loading) return <Box sx={{ width: size, height: size, display: 'grid', placeItems: 'center' }}><CircularProgress size={18} /></Box>;
  if (imageUrl) return <Box component="img" src={imageUrl} alt="Company stamp" data-testid="stamp-image" sx={{ width: size, height: size, objectFit: 'contain' }} />;
  if (legacyGenerated) return <GeneratedStamp size={size} {...generated} idSuffix={idSuffix} />;
  return <Box component="img" src={builtinStampUrl} alt="AGL company stamp (built-in)" data-testid="builtin-stamp" sx={{ width: size, height: size, objectFit: "contain" }} />;
};

/** The whole block — stamp left, "For <company>" + signature box right — as on the PDF. */
export const AuthorizationBlockPreview = ({ companyName, stamp, signature, testId = 'authorization-preview' }) => (
  <Box data-testid={testId} sx={{
    display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap',
    border: '1px solid #EDEBE5', borderRadius: '8px', bgcolor: '#fff', p: 1.5,
  }}>
    <Box>
      {!stamp.none && <Typography sx={{ fontSize: '0.56rem', fontWeight: 700, letterSpacing: '0.1em', color: '#A09D97', mb: 0.5 }}>AUTHORIZATION STAMP</Typography>}
      <StampView {...stamp} />
    </Box>
    <Box sx={{ minWidth: 0, flex: '0 1 230px' }}>
      <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A2744', mb: 0.5 }}>For {companyName || 'the company'}</Typography>
      <SignatureBox {...signature} width="100%" />
      <Box sx={{ borderTop: '1px solid #D6DCE5', mt: 1.25, pt: 0.25, textAlign: 'right' }}>
        <Typography sx={{ fontSize: '0.68rem', color: '#636158' }}>Authorized Signatory</Typography>
      </Box>
    </Box>
  </Box>
);
