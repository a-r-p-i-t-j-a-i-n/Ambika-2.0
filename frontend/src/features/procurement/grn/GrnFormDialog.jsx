import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog, Box, Typography, TextField, Button, IconButton, Alert,
  Autocomplete, CircularProgress, Paper, Chip, MenuItem,
  Checkbox, FormControlLabel, ToggleButtonGroup, ToggleButton,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  Save, PackageCheck, FileText, Eye, ClipboardCheck, Lock,
  Plus, Trash2, ShoppingBag, Ban, FileDown, ExternalLink,
  Info, Check, ShoppingCart, Package, UploadCloud, CircleCheck, CircleAlert, Activity, Clock, X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSnackbar } from 'notistack';
import {
  useGetPurchaseOrdersQuery,
  useGetGrnByIdQuery,
  useGetIncomingQcsByGrnQuery,
  useSaveGrnWithQcMutation,
  useCompleteGrnMutation,
  useCorrectGrnMutation,
  useGetGrnChangeCheckQuery,
  usePreviewGrnPdfMutation,
} from '../../../store/api/procurementApi';
import { useUploadOrderDocumentMutation } from '../../../store/api/dispatchControlApi';
import { useGetVendorsQuery } from '../../../store/api/vendorApi';
import { useGetSkusQuery, useGetSkuLookupQuery } from '../../../store/api/skuApi';
import {
  conversionRule, purchaseUnitOf, reversedRuleWarning, sameUnit, skuConversion, stockEquivalent,
} from '../../../utils/unitConversion';
// The RM module's own classification of its SKUs (kind COIL / CIRCLE, derived
// from SKU.itemType). Reused rather than re-deriving "is this a coil?" here, so
// the form and the server can never disagree about what counts as RM.
import { useGetRmOverviewQuery } from '../../../store/api/rmImsApi';
import { fileHref } from '../indents/indentMeta';
import { fmtINR, HOW_ITEM_RECEIVED, howReceivedLabel, isGrnCompleted, grnProofDocsOf } from './grnMeta';
import { DEFAULT_HOW_ITEM_RECEIVED, lineReceiptType } from './grnReceiptType';
import { resolveGrnQcStage } from './grnQcStage';
import GrnQcStatusChip from './GrnQcStatusChip';
import { grnPoBlockReason } from './grnPoBlockReason';
import StatusChip from '../components/StatusChip';
import {
  pickGrnQc, emptyHeader, headerFromQc, linesFromGrn, mergeEnteredLines, lineKey, allLinesBalanced,
  lineBalanced, legacyLineDetail, expectedQcResult, qcTotals, acceptedEditPatch,
} from '../incoming-qc/qcForm';
import IncomingQCPdfPreview from '../incoming-qc/IncomingQCPdfPreview';
import { QcResultChip, fmtDate } from '../incoming-qc/qcMeta';
import { destinationOf, routingProblemOf, destinationText, DESTINATION_META } from './inventoryDestination';
import PdfPreviewSubmitModal from '../common/PdfPreviewSubmitModal';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import { PFMS, pfmsCardSx, pfmsNoSpinSx } from '../pfmsTheme';
import {
  PfmsFormDialog, FormDialogBody, FormSection, LabeledField,
  CellCaption, RemarksField, AttachmentListDrop, FormDialogFooter,
} from '../components/PfmsFormDialog';
import { useElementWidth } from '../components/useElementWidth';
// The SAME two values and default the RM Stock In screen uses, so "Received At"
// has one definition across both modules.
import { RECEIVED_AT_OPTIONS } from '../../rm-ims/receivedAt';

const ACCEPT = '.pdf,image/*';

/**
 * Create / edit a Goods Receipt Note (Step 1.8).
 * Only POs that are READY_FOR_GRN with an approved / paid / not-required PI are selectable —
 * no direct/standalone GRN. Lines + quantities auto-load from the PO.
 */
const todayStr = () => new Date().toISOString().slice(0, 10);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const SECTION = { p: 2, ...pfmsCardSx };
// The server's limit for the GRN's own remarks (grn.validation.js).
const REMARKS_MAX = 1000;

// A W/O PO line has no PO to source ordered/pending qty from — always 0/N-A,
// never fabricated. Only itemName + receivedQty are required (mirrors the
// server's grn.model.js grnItemSchema).
const emptyWopoItem = () => ({
  itemName: '', skuCode: '', skuId: '', unit: 'Pcs',
  orderedQty: 0, previouslyReceivedQty: 0, pendingBefore: 0,
  invoiceQty: '', receivedQty: '', rate: '', batchNo: '', remarks: '',
  howItemReceived: DEFAULT_HOW_ITEM_RECEIVED,
});

// ── The Material Receipt & Incoming QC table ─────────────────────────────────
// One row per line, left to right: the item (as on the PO), then its GRN
// columns under a "GRN" heading, then its Incoming QC columns under a "QC"
// heading — each heading with its own tick. The table scrolls sideways when the
// form is narrower than it, with the item (# and Description) pinned on the left.
// min = the narrowest the column gets (their sum is the table's min width);
// fr = its share of extra room (0 = fixed). `group`: item | grn | qc | end;
// `input`: an editable GRN field (held once the GRN is completed); `pin`: the
// left offset it stays at while the table scrolls.
const col = (key, head, min, fr, extra = {}) => ({ key, head, min, w: fr ? `minmax(${min}px,${fr}fr)` : `${min}px`, ...extra });
const NO_COL = col('no', '#', 36, 0, { center: true, group: 'item', pin: 0 });
const GRN_TAIL_COLS = [
  col('received', 'Received Qty', 84, 0.6, { center: true, input: true, group: 'grn' }),
  col('type', 'Material Receipt Type', 146, 1, { input: true, group: 'grn' }),
  col('batch', 'Batch No', 100, 0.9, { input: true, group: 'grn' }),
  col('remarks', 'Remarks', 110, 1, { input: true, group: 'grn' }),
];
const QC_COLS = [
  col('qcReceived', 'Received', 76, 0.5, { center: true, group: 'qc' }),
  col('accepted', 'Accepted', 88, 0.6, { center: true, group: 'qc' }),
  col('rejected', 'Rejected', 88, 0.6, { center: true, group: 'qc' }),
  // No per-line QC Remark or QC Status column (client request). A line's QC remark / status are still kept and
  // saved with the QC record — the status is worked out by the server from Received / Accepted / Rejected.
];
const PO_TABLE = [
  NO_COL,
  col('item', 'Description', 170, 2, { group: 'item', pin: 36 }),
  col('sku', 'SKU', 92, 0.8, { group: 'item' }),
  col('ordered', 'Ordered Qty', 78, 0.5, { center: true, group: 'grn' }),
  col('prev', 'Already Received', 84, 0.5, { center: true, group: 'grn' }),
  col('pending', 'Pending Qty', 80, 0.5, { center: true, group: 'grn' }),
  col('invoice', 'Invoice Qty', 88, 0.6, { center: true, input: true, group: 'grn' }),
  ...GRN_TAIL_COLS,
  ...QC_COLS,
];
const WOPO_TABLE = [
  NO_COL,
  col('item', 'Description / SKU', 200, 2.2, { input: true, group: 'item', pin: 36 }),
  col('unit', 'Unit', 80, 0.4, { input: true, group: 'grn' }),
  col('rate', 'Rate', 92, 0.5, { center: true, input: true, group: 'grn' }),
  ...GRN_TAIL_COLS,
  ...QC_COLS,
  col('remove', '', 48, 0, { center: true, group: 'end' }),
];
const CELL_LINE = '#e3e9f1';
// Below this width (the table card's own, which follows the sidebar, not the
// viewport) each line becomes a stacked card with captions.
const STACK_BELOW = 720;
// The date picker's own padding / icon trimmed so "05/12/2026" fits a ~170px column.
const DATE_SX = {
  '& .MuiOutlinedInput-root': { pr: 1 },
  '& .MuiInputBase-input': { pl: 1.25, pr: 0 },
  '& .MuiInputAdornment-root': { ml: 0 },
  '& .MuiInputAdornment-root .MuiIconButton-root': { p: 0.5 },
};
const QTY_INPUT = { min: 0, step: 0.01, style: { textAlign: 'center', fontWeight: 700, paddingLeft: 6, paddingRight: 6 } };

// The group headings' tints: the item, GRN (blue), QC (green).
const GROUP_TONE = {
  item: { bg: '#f4f7fb', fg: PFMS.ink },
  grn: { bg: '#eef4ff', fg: '#1d4ed8' },
  qc: { bg: '#ecf8f1', fg: '#047857' },
  end: { bg: '#f4f7fb', fg: PFMS.ink },
};

/**
 * The table's two head rows: the group headings (Item · GRN · QC — `groupHead`
 * renders each, with its tick), then the column names. Consecutive columns of
 * one group share a heading; the pinned item columns get their own so it stays
 * in view while the table scrolls sideways.
 */
const MaterialTableHead = ({ cols, template, groupHead }) => {
  const segs = [];
  cols.forEach((c) => {
    const key = c.pin != null ? 'pin' : c.group;
    const prev = segs[segs.length - 1];
    if (prev && prev.key === key) prev.cols.push(c);
    else segs.push({ key, group: c.group, cols: [c] });
  });
  // While the table scrolls sideways a heading's tick + label stays just right
  // of the pinned item columns (all at their minimum width once it scrolls).
  const pinW = cols.reduce((w, c) => w + (c.pin != null ? c.min : 0), 0);
  return (
    <>
      <Box sx={{ display: 'grid', gridTemplateColumns: template, borderBottom: `1px solid ${CELL_LINE}` }}>
        {segs.map((s, i) => {
          const tone = GROUP_TONE[s.group] || GROUP_TONE.item;
          return (
            <Box key={`${s.key}-${i}`} data-testid={`table-group-${s.key}`}
              sx={{
                gridColumn: `span ${s.cols.length}`, minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.75, px: 1, minHeight: 38,
                bgcolor: tone.bg, color: tone.fg, whiteSpace: 'nowrap', overflow: 'clip',
                ...(i === segs.length - 1 ? {} : { borderRight: `1px solid ${CELL_LINE}` }),
                ...(s.key === 'pin' ? { position: 'sticky', left: 0, zIndex: 3 } : {}),
              }}>
              {s.key === 'pin' ? groupHead(s) : (
                <Box sx={{ position: 'sticky', left: pinW + 8, display: 'flex', alignItems: 'center', gap: 0.75 }}>{groupHead(s)}</Box>
              )}
            </Box>
          );
        })}
      </Box>
      <Box aria-hidden sx={{ display: 'grid', gridTemplateColumns: template, bgcolor: '#f8fafc', borderBottom: `1px solid ${CELL_LINE}` }}>
        {cols.map((c) => (
          <Box key={c.key} sx={{
            minWidth: 0, px: 1.25, py: 1, display: 'flex', alignItems: 'center', justifyContent: c.center ? 'center' : 'flex-start', textAlign: c.center ? 'center' : 'left',
            ...(c.last ? {} : { borderRight: `1px solid ${CELL_LINE}` }),
            ...(c.pin != null ? { position: 'sticky', left: c.pin, zIndex: 2, bgcolor: '#f8fafc' } : {}),
          }}>
            <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, color: PFMS.ink, lineHeight: 1.25 }}>{c.head}</Typography>
          </Box>
        ))}
      </Box>
    </>
  );
};

/**
 * One cell of the table. Wide: a bordered table cell (its head names it; a
 * pinned one stays at its left offset while the table scrolls). Stacked: a
 * captioned field (`span` = its grid column there). `locked`: the GRN is
 * read-only — its editable fields are held, the QC's are not.
 */
const TCell = ({ col: c, wide, locked = false, span, children, sx, ...rest }) => (
  <Box data-col={c.key} {...rest} sx={{
    minWidth: 0,
    ...(wide ? {
      px: 1, py: 0.6, display: 'flex', flexDirection: 'column', justifyContent: 'center',
      alignItems: c.center ? 'center' : 'stretch', textAlign: c.center ? 'center' : 'left',
      ...(c.last ? {} : { borderRight: `1px solid ${CELL_LINE}` }),
      ...(c.pin != null ? { position: 'sticky', left: c.pin, zIndex: 1, bgcolor: PFMS.surface } : {}),
    } : { gridColumn: span }),
    ...(locked && c.input ? { pointerEvents: 'none', opacity: 0.7 } : {}),
    ...sx,
  }}>
    {!wide && c.head ? <CellCaption>{c.head}</CellCaption> : null}
    {children}
  </Box>
);

/** The GRN form's own header: a blue band with the title, the vendor (and what it receives against), GRN No., QC status and close. */
const GrnDialogHeader = ({ title, vendorName, vendorEmpty, vendorRefs = [], withoutPo, grnNumber, qcStage, onClose }) => (
  <Box sx={{
    flexShrink: 0, px: { xs: 2, md: 3 }, py: 1.6, display: 'flex', alignItems: 'center', gap: 1.75, flexWrap: 'wrap',
    background: 'linear-gradient(90deg, #0a46c4 0%, #1264e6 100%)', color: '#fff',
  }}>
    <Box sx={{ width: 42, height: 42, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.4)' }}>
      <FileText size={22} />
    </Box>
    <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
      <Typography component="h2" sx={{ fontWeight: 800, fontSize: '1.15rem', lineHeight: 1.25, color: '#fff' }}>{title}</Typography>
      <Box data-testid="grn-form-vendor-bar" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1, rowGap: 0.25, mt: 0.35 }}>
        <ShoppingCart size={15} style={{ flexShrink: 0 }} />
        <Typography sx={{ fontWeight: 700, fontSize: '0.88rem', color: '#fff', overflowWrap: 'anywhere', ...(vendorName ? {} : { fontStyle: 'italic', opacity: 0.85 }) }}>
          {vendorName || vendorEmpty}
        </Typography>
        {vendorRefs.map((r, i) => (
          <Typography key={i} component="span"
            sx={{ fontSize: '0.8rem', color: '#fff', opacity: 0.9, overflowWrap: 'anywhere', pl: 1, borderLeft: '1px solid rgba(255,255,255,0.45)' }}>
            {r.label ? `${r.label}: ` : ''}{r.value}
          </Typography>
        ))}
        {withoutPo && <Chip size="small" label="Without PO" sx={{ height: 20, fontWeight: 700, fontSize: '0.68rem', color: '#fff', bgcolor: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.45)' }} />}
      </Box>
    </Box>
    {/* GRN No. (system-generated on the first save) and the QC status — always in view. */}
    <Box title={grnNumber ? 'System-generated GRN No.' : 'The GRN No. is generated when this GRN is first saved'}
      sx={{ px: 1.5, py: 0.6, borderRadius: '8px', bgcolor: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.3)' }}>
      <Typography sx={{ fontSize: '0.6rem', fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', opacity: 0.85, color: '#fff' }}>GRN No.</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: '0.9rem', lineHeight: 1.3, color: '#fff', ...(grnNumber ? {} : { fontStyle: 'italic', fontWeight: 600, opacity: 0.9 }) }}>{grnNumber || 'Assigned on save'}</Typography>
    </Box>
    <Box data-testid="grn-form-qc-badge" title={qcStage.desc}
      sx={{ display: { xs: 'none', sm: 'block' }, px: 1.5, py: 0.6, borderRadius: '8px', bgcolor: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.3)' }}>
      <Typography sx={{ fontSize: '0.6rem', fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', opacity: 0.85, color: '#fff' }}>Incoming QC</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: '0.9rem', lineHeight: 1.3, color: '#fff' }}>{qcStage.label}</Typography>
    </Box>
    {/* Not "Close": the footer's Close / Cancel button owns that name. */}
    <IconButton aria-label="Dismiss dialog" title="Close" onClick={onClose} sx={{ color: '#fff' }}><X size={22} /></IconButton>
  </Box>
);

// The proof cards' tinted head strips: GRN (blue) and Incoming QC (green).
const PROOF_TONES = {
  blue: { head: '#eef4ff', fg: '#1d4ed8', border: '#dbe6fb' },
  green: { head: '#ecf8f1', fg: '#047857', border: '#cfeadb' },
};
/** A proof & remarks card: a tinted head strip, then the upload zone beside the remarks. */
const ProofCard = ({ tone = 'blue', icon, title, warn = false, children, ...rest }) => {
  const t = PROOF_TONES[tone] || PROOF_TONES.blue;
  return (
    <Paper elevation={0} {...rest} sx={{ ...pfmsCardSx, p: 0, borderRadius: '12px', overflow: 'hidden', borderColor: warn ? '#b45309' : t.border }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.1, bgcolor: t.head, color: t.fg, borderBottom: `1px solid ${t.border}` }}>
        {icon}
        <Typography component="h3" sx={{ fontWeight: 800, fontSize: '1rem', color: t.fg }}>{title}</Typography>
      </Box>
      <Box sx={{ p: 2 }}>{children}</Box>
    </Paper>
  );
};

// ── The details line: every GRN field, then the Incoming QC fields, on ONE line ──
// Left to right; it scrolls sideways only when the form is narrower than the
// fields' least widths (`w`, px). Each group is named by a tinted strip above it.
const LINE_GAP = 10;
const LINE_PAD = 10;
const DATE_W = 136;
/** The Invoice Received choice a saved GRN opens with (see the header state). */
const invoiceReceivedChoice = (grn) => (typeof grn.invoiceReceivedEffective === 'boolean' ? grn.invoiceReceivedEffective : grn.invoiceReceived === true) ? 'YES' : 'NO';
const TEXT_W = 104;
const LINE_TONES = {
  blue: { head: '#eef4ff', fg: '#1d4ed8', line: '#dbe6fb' },
  green: { head: '#ecf8f1', fg: '#047857', line: '#cfeadb' },
};
/** The least width of a group of the details line: its fields, the gaps and the padding. */
const lineGroupMin = (fields) => fields.reduce((s, fl) => s + (fl.w || TEXT_W), 0) + LINE_GAP * Math.max(fields.length - 1, 0) + LINE_PAD * 2;

/** One titled group of the details line — the GRN's, or one Incoming QC's. */
const DetailGroup = ({ tone = 'blue', icon, title, extra, fields, locked = false, first = false, ...rest }) => {
  const t = LINE_TONES[tone] || LINE_TONES.blue;
  const min = lineGroupMin(fields) + (first ? 0 : 1);
  return (
    <Box {...rest} sx={{ flex: `${min} 1 0px`, minWidth: min, display: 'flex', flexDirection: 'column', ...(first ? {} : { borderLeft: `1px solid ${PFMS.line}` }) }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, px: `${LINE_PAD + 2}px`, minHeight: 34, bgcolor: t.head, color: t.fg, borderBottom: `1px solid ${t.line}`, whiteSpace: 'nowrap', overflow: 'hidden' }}>
        {icon}
        <Typography component="h3" sx={{ fontWeight: 800, fontSize: '0.88rem', color: t.fg, flexShrink: 0 }}>{title}</Typography>
        {extra}
      </Box>
      <Box sx={{ flex: 1, display: 'flex', alignItems: 'flex-start', gap: `${LINE_GAP}px`, p: `${LINE_PAD}px`, '& .MuiInputBase-root': { fontSize: '0.88rem' }, ...(locked ? { pointerEvents: 'none', opacity: 0.75 } : {}) }}>
        {fields.map((fl) => (
          <LabeledField key={fl.key} label={fl.label} htmlFor={fl.htmlFor} id={fl.labelId}
            sx={{ flex: `${fl.w || TEXT_W} 1 0px`, minWidth: fl.w || TEXT_W, '& > label': { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }}>
            {fl.node}
          </LabeledField>
        ))}
      </Box>
    </Box>
  );
};

/** Label over a block (attachment / remarks), styled like the attachment's own label. */
const MiniLabel = ({ children, htmlFor }) => (
  <Typography component="label" htmlFor={htmlFor} sx={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: PFMS.ink, mb: 0.75 }}>
    {children}
  </Typography>
);


// Material Receipt Type of ONE material row — the same options and labels the
// GRN header dropdown used. The selected label wraps instead of being cut off
// in a narrow column. Its column head (or the row caption) names it.
const ReceiptTypeSelect = ({ value, onChange, error, lineKey: lk }) => (
  <TextField size="small" select fullWidth value={value || ''}
    onChange={(e) => onChange(e.target.value)} error={error} helperText={error ? 'Required' : undefined}
    SelectProps={{ SelectDisplayProps: {
      'data-testid': 'grn-line-receipt-type', 'data-line': lk, 'aria-label': 'Material Receipt Type', 'aria-labelledby': undefined,
      style: { whiteSpace: 'normal', lineHeight: 1.25, fontSize: '0.74rem', fontWeight: 700, paddingLeft: 8, paddingRight: 26 },
    } }}>
    {HOW_ITEM_RECEIVED.map((v) => <MenuItem key={v} value={v}>{howReceivedLabel(v)}</MenuItem>)}
  </TextField>
);

// A later step resting on a completed GRN, as the correction panel names it.
const LATER_STEP_LABEL = { QC: 'Incoming QC', INVOICE: 'Vendor Invoice' };
const laterStepText = (s) => (s.type === 'STOCK'
  ? `stock already posted (${s.count} entr${s.count === 1 ? 'y' : 'ies'})`
  : `${LATER_STEP_LABEL[s.type] || s.type} ${s.number || ''}`.trim());

// QC typed before this form saved QC with the GRN was kept on the device under
// this key; such a draft is still picked up once, then the server copy wins.
const localQcKey = (grnId) => `grnQcDraft:${grnId}`;
const readLocalQc = (grnId) => {
  try { return JSON.parse(localStorage.getItem(localQcKey(grnId)) || 'null') || {}; } catch { return {}; }
};
const clearLocalQc = (grnId) => { try { localStorage.removeItem(localQcKey(grnId)); } catch { /* storage unavailable */ } };
/** The proof files a QC record / kept QC draft carries: its list, else the one older document. */
const qcDocsOf = (r) => ((r?.qcReportDocuments?.length ? r.qcReportDocuments : (r?.qcReportDocument?.fileUrl ? [r.qcReportDocument] : [])))
  .filter((d) => d?.fileUrl).map((d) => ({ fileName: d.fileName || '', fileUrl: d.fileUrl, fileType: d.fileType || '' }));
const QC_PROOF_MAX = 10;
const GRN_PROOF_MAX = 10;
const QC_ENTERED = ['receivedQty', 'acceptedQty', 'rejectedQty', 'reworkQty', 'defectType', 'defectSeverity', 'qcRemarks'];
const pickQcEntered = (it) => Object.fromEntries(QC_ENTERED.map((f) => [f, it[f]]));

// `correct`: opened to correct a COMPLETED GRN (procurement.editGrn) rather than view it.
// presetPos: several same-vendor POs ticked on the GRN list → ONE multi-PO GRN
// (the same thing the PO picker below builds). presetPo stays the single-PO path.
const GrnFormDialog = ({ open, onClose, grn: grnProp = null, presetPo = null, presetPos = null, correct = false }) => {
  const { enqueueSnackbar } = useSnackbar();
  const navigate = useNavigate();
  // Editing: load the draft fresh — the server re-derives its "already received /
  // pending" figures against the PO's current state (a list row may be stale).
  const { data: freshGrnRes } = useGetGrnByIdQuery(grnProp?._id, { skip: !open || !grnProp?._id });
  const grn = grnProp ? (freshGrnRes?.data || grnProp) : null;
  // The server assigns the GRN No. when the draft is first saved (POST create).
  // After that first save the dialog stays open on the saved draft so the user
  // keeps seeing its real number, and further saves update it (never re-create).
  const [savedGrn, setSavedGrn] = useState(null);
  const current = grn || savedGrn;
  const isEdit = Boolean(current?._id);

  // The saved GRN as the server has it now (it moves on as the user completes it,
  // and QC is done — all without leaving this form).
  const { data: savedFreshRes } = useGetGrnByIdQuery(savedGrn?._id, { skip: !open || !savedGrn?._id || Boolean(grnProp) });
  const liveGrn = grnProp ? grn : (savedFreshRes?.data || savedGrn);
  const { data: qcRes } = useGetIncomingQcsByGrnQuery(liveGrn?._id, { skip: !open || !isGrnCompleted(liveGrn) });
  const qcStage = resolveGrnQcStage(liveGrn, pickGrnQc(qcRes?.data || []));
  // Once completed or MD-signed, the GRN is read-only for good —
  // the server refuses edits; here the fields stop accepting them and Save goes.
  // Correcting a completed GRN: its header always; its items only while no
  // later step (QC / invoice / stock) rests on them — the server decides, the
  // change check says which.
  // Correction mode is decided when the form OPENS. A draft completed from this very
  // form (Complete GRN + QC) stays in QC mode so the QC can be finished there, instead
  // of flipping into "Editing a completed GRN" because the parent's `correct` followed
  // the live record.
  const openKey = open ? (grnProp?._id || 'new') : null;
  const [opened, setOpened] = useState({ key: null, completed: false });
  if (opened.key !== openKey) setOpened({ key: openKey, completed: Boolean(grnProp && isGrnCompleted(grnProp)) });
  const startedCompleted = opened.key === openKey ? opened.completed : Boolean(grnProp && isGrnCompleted(grnProp));
  // Incoming QC with this GRN — ticked by default, each time the form opens. Unticked,
  // only the GRN is saved / completed and its QC waits in step 1.09 Incoming QC.
  const [qcChoice, setQcChoice] = useState({ key: null, on: true });
  const doQcPref = qcChoice.key === openKey ? qcChoice.on : true;
  const setDoQc = (on) => setQcChoice({ key: openKey, on });
  const correcting = Boolean(correct) && startedCompleted && isGrnCompleted(liveGrn);
  const { data: checkRes } = useGetGrnChangeCheckQuery(liveGrn?._id, { skip: !open || !correcting, refetchOnMountOrArgChange: true });
  const changeCheck = checkRes?.data || null;
  const itemsLocked = correcting && (!changeCheck || changeCheck.itemsLocked);
  const [reason, setReason] = useState('');
  const grnLocked = !correcting && Boolean(liveGrn?._id) && (isGrnCompleted(liveGrn) || liveGrn.approvalStatus === 'MD_APPROVED' || liveGrn.grnStatus === 'CANCELLED');

  // Brings a part of the form into view (e.g. the table, when a QC line does not balance).
  const bodyRef = useRef(null);
  const jumpTo = (id) => bodyRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // One or more compatible (same-vendor) POs — a GRN can now cover several at once.
  const [pos, setPos] = useState([]);
  // 'PO' | 'WITHOUT_PO' — chosen only when creating; an existing GRN's mode is
  // fixed by its own isWithoutPo and never switches mid-edit.
  const [mode, setMode] = useState('PO');
  const [wopoVendor, setWopoVendor] = useState(null);
  const [header, setHeader] = useState({
    grnDate: todayStr(), challanNumber: '', invoiceNumber: '', invoiceDate: '',
    // Step 1.10 "Invoice Received": YES | NO (default No). Yes at completion finishes Step 1.10 by itself.
    invoiceReceived: 'NO',
    vehicleNumber: '', receivedBy: '', preparedBy: '', remarks: '',
    // Where the Raw Material landed — asked for (and required) only when a Raw
    // Material line is received, and never pre-filled: it must be chosen.
    // Every line's inventory destination comes from its SKU master Item Type.
    rmReceivedAtLocation: '',
    // Vendor snapshot — only used (and only editable) for a W/O PO GRN; on a
    // PO-backed GRN this always mirrors the PO and is never sent by the form.
    vendorId: '', vendorName: '', vendorGST: '', vendorAddress: '', vendorPhone: '',
  });
  const [items, setItems] = useState([]);
  // GRN Proof — every uploaded file (several allowed, one list).
  const [docs, setDocs] = useState([]);
  // Incoming QC typed on this form, per QC (one per PO on a multi-PO GRN):
  // { [scopeKey]: { header, entered, doc } }. Only what the user changed — the
  // rest is seeded from the saved QC / the GRN's saved QC draft (see qcSeedFor).
  const [qcEdits, setQcEdits] = useState({});
  // The QC Date and the QC proof files are COMMON to every QC of the form (one per PO on
  // a multi-PO GRN): one value, applied to each QC record on save. null = not touched
  // yet → the saved value, else (QC Date) the GRN Date / (proof) none.
  const [qcDateEdit, setQcDateEdit] = useState(null);
  const [qcDocsEdit, setQcDocsEdit] = useState(null);
  // The Material Receipt card's width decides table vs stacked rows.
  const [itemsEl, setItemsEl] = useState(null);
  const itemsWidth = useElementWidth(itemsEl);
  const wide = itemsWidth >= STACK_BELOW;
  const stackCols = itemsWidth >= 560 ? 3 : 2;

  const isWithoutPo = isEdit ? Boolean(current?.isWithoutPo) : mode === 'WITHOUT_PO';

  // Vendor + SKU masters — only needed for the W/O PO manual-entry path.
  const { data: vendorsRes, isLoading: vendorsLoading } = useGetVendorsQuery(
    { limit: 500, sort: 'name' }, { skip: !open || !isWithoutPo },
  );
  const vendorOptions = vendorsRes?.data || [];
  const { data: skusRes } = useGetSkusQuery({ limit: 500, sort: 'name' }, { skip: !open || !isWithoutPo });
  const skuOptions = skusRes?.data || [];

  const applyWopoVendor = (v) => {
    setWopoVendor(v);
    setHeader((h) => ({
      ...h,
      vendorId: v?._id || '', vendorName: v?.name || '',
      vendorGST: v?.gstNo || '', vendorAddress: v?.location || v?.address || '', vendorPhone: v?.phone || '',
    }));
  };

  const handleModeChange = (_e, val) => {
    if (!val || val === mode || isEdit) return;
    setMode(val);
    setPos([]);
    setWopoVendor(null);
    setHeader((h) => ({ ...h, vendorId: '', vendorName: '', vendorGST: '', vendorAddress: '', vendorPhone: '' }));
    setItems(val === 'WITHOUT_PO' ? [emptyWopoItem()] : []);
  };

  const addWopoItem = () => setItems((cur) => [...cur, emptyWopoItem()]);
  const removeWopoItem = (idx) => setItems((cur) => cur.filter((_, i) => i !== idx));

  // GRN and its Incoming QC are saved together, by ONE request (grnQcSave.service).
  const [saveGrnWithQc, { isLoading: saving, originalArgs: saveArgs }] = useSaveGrnWithQcMutation();
  const [completeGrn, { isLoading: grnCompleting }] = useCompleteGrnMutation();
  // Save & Complete with QC unticked: the draft save, then the GRN's Complete.
  const [grnOnlyRun, setGrnOnlyRun] = useState(false);
  const completing = (saving && saveArgs?.complete === true) || grnOnlyRun;
  const [previewGrnPdf, { isLoading: previewing }] = usePreviewGrnPdfMutation();
  const [uploadDoc] = useUploadOrderDocumentMutation();
  const [uploading, setUploading] = useState(false);
  const [correctGrn, { isLoading: correctSaving }] = useCorrectGrnMutation();
  // QC proof uploads — ONE shared area for every QC of the form (one per PO on a multi-PO GRN).
  const [uploadQcDoc] = useUploadOrderDocumentMutation();
  const [qcUploadKey, setQcUploadKey] = useState(null);
  // A completed QC's report PDF, opened from its QC Details.
  const [qcPdf, setQcPdf] = useState(null);
  const busy = saving || grnCompleting || grnOnlyRun || previewing || uploading || correctSaving || qcUploadKey !== null;
  // 'correct' — the save the over-receipt consent is for.
  const [overReceiptFor, setOverReceiptFor] = useState(null);

  // GRN Proof: each picked file is uploaded once and joins the list.
  const handleUpload = async (files) => {
    const base = docs;
    const room = GRN_PROOF_MAX - base.length;
    if (files.length > room) enqueueSnackbar(`GRN proof takes at most ${GRN_PROOF_MAX} files`, { variant: 'warning' });
    setUploading(true);
    try {
      for (const f of files.slice(0, Math.max(room, 0))) {
        try {
          const res = await uploadDoc(f).unwrap();
          const d = res?.data || {};
          const added = { fileName: d.fileName || f.name, fileUrl: d.url, fileType: d.mimeType || f.type };
          setDocs((cur) => [...cur, added]);
          enqueueSnackbar('Attachment uploaded', { variant: 'success' });
        } catch (err) { enqueueSnackbar(err?.data?.message || 'Upload failed', { variant: 'error' }); }
      }
    } finally { setUploading(false); }
  };
  // The ONE QC proof area: each file is uploaded once and joins the common list that every
  // QC of this form (one per PO) references on save.
  const handleQcUpload = async (files) => {
    const base = commonQcDocs;
    const room = QC_PROOF_MAX - base.length;
    if (files.length > room) enqueueSnackbar(`QC proof takes at most ${QC_PROOF_MAX} files`, { variant: 'warning' });
    setQcUploadKey('common');
    try {
      for (const f of files.slice(0, Math.max(room, 0))) {
        try {
          const d = (await uploadQcDoc(f).unwrap())?.data || {};
          const added = { fileName: d.fileName || f.name, fileUrl: d.url, fileType: d.mimeType || f.type };
          setQcDocsEdit((cur) => [...(cur ?? base), added]);
          enqueueSnackbar('QC attachment uploaded', { variant: 'success' });
        } catch (err) { enqueueSnackbar(err?.data?.message || 'Upload failed', { variant: 'error' }); }
      }
    } finally { setQcUploadKey(null); }
  };

  // PDF preview-before-submit state.
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');

  // Released (or part-received) POs whose PI step is settled — no PI (PI is optional),
  // PI approved (the advance and its MD approval never hold GRN back), paid, or
  // marked Not Required: the server's PI_SETTLED_FOR_GRN (comma list → server $in).
  // The material Follow-up (Step 1.05) is OPTIONAL — a PO needs no follow-up and no
  // Final Material Date to be received. grnPoBlockReason is the one rule (also the
  // PI-Required order), mirroring the server's check in grn.service create().
  const { data: posRes, isLoading: posLoading } = useGetPurchaseOrdersQuery(
    { limit: 200, sort: '-releasedAt', poStatus: 'RELEASED_TO_VENDOR,PARTIAL_RECEIVED', piStatus: 'NOT_RECEIVED,PI_APPROVED,READY_FOR_ADVANCE_PAYMENT,PAYMENT_COMPLETED,PI_NOT_REQUIRED' },
    { skip: !open || isEdit },
  );
  const poOptions = (posRes?.data || []).filter((p) => !grnPoBlockReason(p));

  // A PO number typed in the picker that is not offered: look it up (any stage) and say WHY,
  // instead of a bare "no options" — e.g. a PO still waiting for its first Follow-up.
  const [poTyped, setPoTyped] = useState('');
  const poQuery = poTyped.trim();
  const missingTyped = poQuery.length >= 3
    && !poOptions.some((p) => `${p.poNumber} ${p.vendorName}`.toLowerCase().includes(poQuery.toLowerCase()));
  const { data: poLookupRes, isFetching: poLookupBusy } = useGetPurchaseOrdersQuery(
    { limit: 5, search: poQuery },
    { skip: !open || isEdit || !missingTyped },
  );
  const poNoOptionsText = (() => {
    if (!missingTyped) return 'No released PO is waiting for goods receipt.';
    if (poLookupBusy) return 'Checking…';
    const hit = (poLookupRes?.data || [])[0];
    return hit ? (grnPoBlockReason(hit) || `${hit.poNumber} is not ready for GRN.`) : `No PO matches "${poQuery}".`;
  })();

  // Lines for ONE PO, tagged with that PO's own identity so a multi-PO GRN
  // never loses which line came from where.
  const linesFromOnePo = (p) => (p?.items || [])
    .map((it) => {
      const pending = round2((it.quantity || 0) - (it.receivedQty || 0));
      return {
        // JSL PO lines keep the "Grade Width Finish" label in itemName and the
        // real description in itemDescription — the GRN shows the description
        // (older JSL lines without one keep the label). Server re-stamps it too.
        poItemId: it._id, poId: p._id, poNumber: p.poNumber,
        itemName: (p.poFormatType === 'JSL' && it.itemDescription?.trim()) || it.itemName, skuCode: it.skuCode || '', skuId: it.skuId || '',
        unit: it.unit || 'Pcs', orderedQty: it.quantity || 0, previouslyReceivedQty: it.receivedQty || 0,
        pendingBefore: pending, invoiceQty: pending, receivedQty: pending, rate: it.rate || 0, batchNo: '', remarks: '',
        howItemReceived: DEFAULT_HOW_ITEM_RECEIVED,
        allowOverReceipt: false,
      };
    })
    .filter((l) => l.pendingBefore > 0);

  // Lines across every selected PO, concatenated in selection order.
  const linesFromPos = (list) => (list || []).flatMap((p) => linesFromOnePo(p));

  useEffect(() => {
    if (!open) return;
    setSavedGrn(null);
    setReason('');
    setQcEdits({});
    setQcDateEdit(null);
    setQcDocsEdit(null);
    if (grn) {
      // A multi-PO GRN carries poIds/poNumbers; a legacy single-PO GRN only has
      // the primary poId/poNumber — both resolve to the same shape here.
      const grnPoIds = grn.poIds?.length ? grn.poIds : (grn.poId ? [grn.poId] : []);
      const grnPoNumbers = grn.poNumbers?.length ? grn.poNumbers : (grn.poNumber ? [grn.poNumber] : []);
      setPos(grn.isWithoutPo ? [] : grnPoIds.map((id, i) => ({ _id: id, poNumber: grnPoNumbers[i] || grn.poNumber, vendorName: grn.vendorName })));
      setMode(grn.isWithoutPo ? 'WITHOUT_PO' : 'PO');
      setWopoVendor(grn.isWithoutPo
        ? { _id: grn.vendorId, name: grn.vendorName, gstNo: grn.vendorGST, location: grn.vendorAddress, phone: grn.vendorPhone }
        : null);
      setHeader({
        grnDate: grn.grnDate ? grn.grnDate.slice(0, 10) : todayStr(),
        challanNumber: grn.challanNumber || '', invoiceNumber: grn.invoiceNumber || '',
        invoiceDate: grn.invoiceDate ? grn.invoiceDate.slice(0, 10) : '',
        // A GRN saved before the field reads by its invoices (the server's `invoiceReceivedEffective`): Yes with a valid invoice, else No.
        invoiceReceived: invoiceReceivedChoice(grn),
        vehicleNumber: grn.vehicleNumber || '', receivedBy: grn.receivedBy || '', preparedBy: grn.preparedBy || '',
        remarks: grn.remarks || '',
        rmReceivedAtLocation: grn.rmReceivedAtLocation || '',
        vendorId: grn.vendorId || '', vendorName: grn.vendorName || '', vendorGST: grn.vendorGST || '',
        vendorAddress: grn.vendorAddress || '', vendorPhone: grn.vendorPhone || '',
      });
      setDocs(grnProofDocsOf(grn));
      setItems((grn.items || []).map((it) => ({
        _id: it._id, poItemId: it.poItemId, poId: it.poId || grn.poId, poNumber: it.poNumber || grn.poNumber,
        itemName: it.itemName, skuCode: it.skuCode || '', skuId: it.skuId || '',
        unit: it.unit || 'Pcs', orderedQty: it.orderedQty, previouslyReceivedQty: it.previouslyReceivedQty,
        pendingBefore: round2((it.orderedQty || 0) - (it.previouslyReceivedQty || 0)),
        invoiceQty: it.invoiceQty, receivedQty: it.receivedQty, rate: it.rate, batchNo: it.batchNo || '', remarks: it.remarks || '',
        // The line's own type; a draft saved before the type moved onto lines
        // shows its header value on every row (and saves it per line).
        howItemReceived: lineReceiptType(it, grn) || DEFAULT_HOW_ITEM_RECEIVED,
        // Saved consent; setItem/buildPayload drop it while the line is not over pending.
        allowOverReceipt: it.allowOverReceipt === true,
      })));
    } else {
      setMode('PO');
      setHeader({
        grnDate: todayStr(), challanNumber: '', invoiceNumber: '', invoiceDate: '', invoiceReceived: 'NO', vehicleNumber: '', receivedBy: '', preparedBy: '',
        remarks: '', rmReceivedAtLocation: '',
        vendorId: '', vendorName: '', vendorGST: '', vendorAddress: '', vendorPhone: '',
      });
      setDocs([]);
      setWopoVendor(null);
      if (presetPos?.length) { setPos(presetPos); setItems(linesFromPos(presetPos)); }
      else if (presetPo) { setPos([presetPo]); setItems(linesFromOnePo(presetPo)); }
      else { setPos([]); setItems([]); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, grn, presetPo, presetPos]);

  // Changing the PO selection rebuilds the rows. A row whose PO line is still
  // selected keeps the Material Receipt Type chosen for it — matched by its own
  // PO + PO line, never by position, so one SKU's choice can't land on another.
  const applyPos = (list) => {
    setPos(list || []);
    setItems((cur) => {
      const typeByLine = new Map(cur.map((it) => [`${it.poId}|${it.poItemId}`, it.howItemReceived]));
      return linesFromPos(list).map((l) => {
        const kept = typeByLine.get(`${l.poId}|${l.poItemId}`);
        return kept ? { ...l, howItemReceived: kept } : l;
      });
    });
  };
  // Over-receipt consent only lives while the line exceeds its pending qty: the
  // moment Received Qty drops back within it the tick is cleared, so a later
  // increase must be confirmed afresh.
  const isOver = (it) => round2(it.receivedQty) > round2(it.pendingBefore);
  const setItem = (idx, patch) => setItems((cur) => cur.map((it, i) => {
    if (i !== idx) return it;
    const next = { ...it, ...patch };
    return isOver(next) ? next : { ...next, allowOverReceipt: false };
  }));

  const totals = useMemo(() => items.reduce((acc, it) => {
    const recv = round2(it.receivedQty);
    return {
      invoice: round2(acc.invoice + round2(it.invoiceQty)),
      received: round2(acc.received + recv),
      value: round2(acc.value + recv * round2(it.rate)),
    };
  }, { invoice: 0, received: 0, value: 0 }), [items]);

  const validItems = items.filter((it) => round2(it.receivedQty) > 0);

  // Group PO-sourced rows by their own PO, keeping the flat index for edits —
  // only rendered with a visible header when there's more than one PO.
  const itemGroups = useMemo(() => {
    const map = new Map();
    items.forEach((it, idx) => {
      const key = it.poId || it.poNumber || '—';
      if (!map.has(key)) map.set(key, { poNumber: it.poNumber || '—', rows: [] });
      map.get(key).rows.push({ it, idx });
    });
    return [...map.values()];
  }, [items]);

  // ── Coil / Circle need a batch number ──────────────────────────────────────
  // Only these two. Every other purchased item keeps Batch No optional. The
  // server enforces the same rule from the SKU master; this is the operator-
  // facing half so the asterisk and the block appear before they hit Save.
  const { data: rmRes } = useGetRmOverviewQuery({}, { skip: !open });
  const rmKindBySku = useMemo(() => {
    const m = new Map();
    (rmRes?.data || []).forEach((r) => m.set(String(r.skuId), r.kind === 'CIRCLE' ? 'Circle' : 'Coil'));
    return m;
  }, [rmRes]);
  /** 'Coil' | 'Circle' | '' — '' means "not RM", so leave the row alone. */
  const rmKindOf = (it) => rmKindBySku.get(String(it.skuId || '')) || '';

  // ── Inventory destination per line (display; the server decides) ───────────
  // Item Types of the lines' SKUs, so each row can show where its stock will
  // land before the GRN is saved. W/O PO picks already carry their Item Type.
  const lineSkuIds = useMemo(() => [...new Set(items.map((it) => String(it.skuId || '')).filter(Boolean))].sort(), [items]);
  const { data: lineSkusRes } = useGetSkuLookupQuery(
    { ids: lineSkuIds.join(','), limit: 2000 }, { skip: !open || !lineSkuIds.length },
  );
  const itemTypeBySku = useMemo(() => {
    const m = new Map();
    [...(lineSkusRes?.data || []), ...(skusRes?.data || [])].forEach((s) => s?._id && m.set(String(s._id), s.itemType));
    return m;
  }, [lineSkusRes, skusRes]);
  const itemTypeOf = (it) => itemTypeBySku.get(String(it.skuId || '')) || '';
  // Purchase unit → stock unit (display; the server stamps and freezes it):
  // "1 BOX = 25 PCS · stocks as 125 PCS" under a line received in BOX.
  const skuById = useMemo(() => {
    const m = new Map();
    [...(lineSkusRes?.data || []), ...(skusRes?.data || [])].forEach((s) => s?._id && m.set(String(s._id), s));
    return m;
  }, [lineSkusRes, skusRes]);
  const conversionHint = (it) => {
    const sku = skuById.get(String(it.skuId || ''));
    const rule = conversionRule(sku);
    if (!rule) return null;
    const eq = stockEquivalent(sku, it.unit, it.receivedQty);
    const c = skuConversion(sku);
    const reversed = reversedRuleWarning(sku);
    if (reversed) {
      return (
        <Typography variant="caption" data-testid="grn-line-conversion" sx={{ display: 'block', fontWeight: 700, color: '#b91c1c' }}>
          {reversed}
        </Typography>
      );
    }
    const compatible = !!eq || sameUnit(it.unit, c.stockUnit);
    return (
      <Typography variant="caption" data-testid="grn-line-conversion" data-line={`${it.poNumber || ''}|${it.skuCode || it.itemName}`}
        sx={{ display: 'block', fontWeight: 700, color: compatible ? '#0f766e' : '#b91c1c' }}>
        {compatible
          ? `${rule}${eq ? ` · stocks as ${eq.qty} ${eq.unit}` : ''}`
          : `${rule} — ${it.unit || 'this unit'} cannot be converted; use ${c.purchaseUnit} or ${c.stockUnit}`}
      </Typography>
    );
  };
  const isRmLine = (it) => !!rmKindOf(it) || destinationOf(itemTypeOf(it)) === 'RM_IMS';
  const hasRmLine = validItems.some(isRmLine);
  /** Destination chip for one row: where it goes, or why it cannot be received. */
  const destinationTag = (it) => {
    const t = itemTypeOf(it);
    const problem = routingProblemOf(t);
    const dest = destinationOf(t) || (rmKindOf(it) ? 'RM_IMS' : null);
    if (!problem && !dest) return null;
    const where = dest === 'RM_IMS' ? (header.rmReceivedAtLocation || 'Received At?') : 'MAIN';
    return (
      <Chip size="small" variant="outlined" data-testid="grn-line-destination"
        label={problem || `→ ${destinationText(dest, where)}`}
        color={problem ? 'error' : 'default'}
        sx={{ mt: 0.5, height: 20, fontSize: '0.68rem', fontWeight: 700, maxWidth: '100%',
          ...(problem ? {} : { color: DESTINATION_META[dest].color, borderColor: DESTINATION_META[dest].color }) }} />
    );
  };
  const batchMissing = (it) => !!rmKindOf(it) && !it.batchNo?.trim();

  // ── Incoming QC, on this same form ─────────────────────────────────────────
  // One QC per PO on a multi-PO GRN, else one. Its lines follow the GRN lines AS
  // TYPED here (nothing has to be saved first); the server re-anchors them on
  // the saved GRN and checks the split again when completing.
  const qcRecords = qcRes?.data || [];
  const qcScopes = useMemo(() => {
    const ids = liveGrn?.poIds?.length ? liveGrn.poIds.map(String) : pos.map((p) => String(p._id));
    const nums = liveGrn?.poNumbers?.length ? liveGrn.poNumbers : pos.map((p) => p.poNumber);
    return ids.length > 1
      ? ids.map((poId, i) => ({ key: poId, poId, poNumber: nums[i] || '' }))
      : [{ key: 'all', poId: null, poNumber: '' }];
  }, [liveGrn, pos]);
  const qcLinesOf = (scope) => linesFromGrn({ items }, scope.poId);
  const qcRecordOf = (scope) => pickGrnQc(qcRecords, scope.poId || undefined);
  const qcStageOf = (scope) => resolveGrnQcStage(liveGrn, qcRecordOf(scope));
  const QC_FINAL = ['QC_DONE', 'QC_DONE_LEGACY', 'CANCELLED'];
  const qcEditable = (scope) => !QC_FINAL.includes(qcStageOf(scope).key);

  /** Where a scope's QC starts from: its saved QC record, else the QC kept on the draft GRN, else this device (older drafts), else blank. */
  const qcSeedFor = (scope) => {
    const lines = qcLinesOf(scope);
    const rec = qcRecordOf(scope);
    if (rec && ['DRAFT', 'IN_PROGRESS'].includes(rec.qcStatus)) {
      const entered = {};
      lines.forEach((l) => {
        const qi = (rec.items || []).find((q) => l.grnItemId && String(q.grnItemId) === String(l.grnItemId));
        if (qi) entered[lineKey(l)] = { receivedQty: qi.receivedQty, acceptedQty: qi.acceptedQty, rejectedQty: qi.rejectedQty, reworkQty: qi.reworkQty, defectType: qi.defectType || '', defectSeverity: qi.defectSeverity || '', qcRemarks: qi.qcRemarks || '' };
      });
      return { header: headerFromQc(rec), entered, docs: qcDocsOf(rec) };
    }
    // A fresh QC has no date of its own ('' = follows the GRN Date, see commonQcDate).
    const kept = (liveGrn?.qcDraft || []).find((q) => (scope.poId ? String(q.poId) === String(scope.poId) : true));
    if (kept) {
      return {
        header: { ...emptyHeader(), qcDate: kept.qcDate ? String(kept.qcDate).slice(0, 10) : '', checkedByName: kept.checkedByName || '', preparedBy: kept.preparedBy || '', remarks: kept.remarks || '' },
        entered: Object.fromEntries((kept.items || []).map((it) => [it.lineKey, it])),
        docs: qcDocsOf(kept),
      };
    }
    const local = !scope.poId && liveGrn?._id ? readLocalQc(liveGrn._id) : {};
    return { header: { ...emptyHeader(), qcDate: '', ...(local.header || {}) }, entered: local.entered || {}, docs: qcDocsOf({ qcReportDocument: local.doc }) };
  };
  const qcOf = (scope) => qcEdits[scope.key] || qcSeedFor(scope);
  const setQc = (scope, patch) => setQcEdits((cur) => ({ ...cur, [scope.key]: { ...(cur[scope.key] || qcSeedFor(scope)), ...patch } }));
  const qcItemsOf = (scope) => mergeEnteredLines(qcLinesOf(scope), qcOf(scope).entered);
  const setQcItem = (scope, idx, patch) => {
    const line = qcItemsOf(scope)[idx];
    const entered = { ...qcOf(scope).entered, [lineKey(line)]: { ...pickQcEntered(line), ...patch } };
    setQc(scope, { entered });
  };
  const editableScopes = correcting ? [] : qcScopes.filter(qcEditable);
  const allQcDone = !correcting && Boolean(liveGrn?._id) && editableScopes.length === 0;
  // A completed GRN is open here for its QC (or the QC is done): QC stays ticked.
  const qcForced = grnLocked || allQcDone;
  const doQc = !correcting && (qcForced || doQcPref);
  // The QC Date. Each open QC starts from its own saved date (else the GRN Date, so a new QC
  // follows the GRN Date until edited). One date applies to ALL of them only when the user types
  // it into the common field; until then every QC keeps the date it already has — a draft saved
  // with different dates per PO (an older version of this form) is never rewritten silently.
  const seedQcDateOf = (s) => qcSeedFor(s).header.qcDate || header.grnDate || todayStr();
  const seedQcDates = editableScopes.map(seedQcDateOf);
  const qcDatesDiffer = !qcDateEdit && new Set(seedQcDates).size > 1;
  const commonQcDate = qcDateEdit || (qcDatesDiffer ? '' : (seedQcDates[0] || header.grnDate || todayStr()));
  const qcDateOf = (scope) => qcDateEdit || seedQcDateOf(scope);
  // The common QC proof: what the user changed, else the files saved on the open QC(s) —
  // the union (one entry per stored file), so per-PO files of an older draft are all kept.
  const commonQcDocs = qcDocsEdit ?? (() => {
    const seen = new Set();
    return editableScopes.flatMap((s) => qcSeedFor(s).docs).filter((d) => !seen.has(d.fileUrl) && seen.add(d.fileUrl));
  })();
  const qcPayload = () => editableScopes.map((scope) => {
    const q = qcOf(scope);
    return {
      poId: scope.poId || null,
      qcDate: qcDateOf(scope) || null,
      checkedByName: q.header.checkedByName || '', preparedBy: q.header.preparedBy || '', remarks: q.header.remarks || '',
      // The same stored files on every PO's QC (uploaded once); the single field mirrors the first.
      qcReportDocument: commonQcDocs[0] || null,
      qcReportDocuments: commonQcDocs,
      items: qcItemsOf(scope).map((l) => ({
        lineKey: lineKey(l), grnItemId: l.grnItemId ? String(l.grnItemId) : '', poItemId: l.poItemId ? String(l.poItemId) : '',
        itemName: l.itemName, receivedQty: round2(l.receivedQty),
        acceptedQty: Math.max(0, round2(l.acceptedQty)), rejectedQty: Math.max(0, round2(l.rejectedQty)), reworkQty: Math.max(0, round2(l.reworkQty)),
        defectType: l.defectType || '', defectSeverity: l.defectSeverity || '', qcRemarks: l.qcRemarks || '',
      })),
    };
  });
  const qcFooterTotals = qcTotals(editableScopes.flatMap(qcItemsOf));


  const validateForm = () => {
    if (isWithoutPo) {
      if (!header.vendorName?.trim()) { enqueueSnackbar('Select a vendor first', { variant: 'warning' }); return false; }
    } else if (!isEdit && pos.length === 0) { enqueueSnackbar('Select at least one eligible PO', { variant: 'warning' }); return false; }
    if (validItems.length === 0) { enqueueSnackbar('Enter a received quantity on at least one item', { variant: 'warning' }); return false; }
    if (isWithoutPo) {
      const noName = validItems.find((it) => !it.itemName?.trim());
      if (noName) { enqueueSnackbar('Every item needs a description', { variant: 'warning' }); return false; }
      // A free-typed (not picked from the SKU list) item is allowed on a draft;
      // complete() (server-side) requires every line to resolve to a real SKU.
    } else {
      // Extra-receive needs remarks (mirror backend rule). No "pending qty" exists
      // for a W/O PO line, so this never applies there.
      const extra = validItems.find((it) => round2(it.receivedQty) > round2(it.pendingBefore));
      if (extra && !(extra.remarks?.trim() || header.remarks.trim())) {
        enqueueSnackbar(`"${extra.itemName}" exceeds pending qty — write the reason in that line's Remarks column`, { variant: 'warning' }); return false;
      }
      const unconfirmed = validItems.find((it) => isOver(it) && !it.allowOverReceipt);
      if (unconfirmed) {
        enqueueSnackbar(`"${unconfirmed.itemName}" exceeds pending qty by ${round2(unconfirmed.receivedQty - unconfirmed.pendingBefore)} — tick Allow Over-Receipt on that line or reduce Received Qty`, { variant: 'warning' }); return false;
      }
    }
    // Coil / Circle must be identifiable by batch. Checked against the received
    // lines only — a row with nothing received is not a receipt. Independent of
    // "Add to RM Stock": a Coil GRN needs the batch either way.
    const noBatch = validItems.find(batchMissing);
    if (noBatch) {
      enqueueSnackbar(`Batch Number is required for ${rmKindOf(noBatch)}.`, { variant: 'warning' });
      return false;
    }
    // Every received row carries its own Material Receipt Type.
    const noReceiptType = validItems.find((it) => !it.howItemReceived);
    if (noReceiptType) {
      const sku = noReceiptType.skuCode ? ` (${noReceiptType.skuCode})` : '';
      enqueueSnackbar(`Select the Material Receipt Type for "${noReceiptType.itemName || 'item'}"${sku}`, { variant: 'warning' });
      return false;
    }
    // Lines the SKU master says cannot be received (the server refuses them too).
    const blocked = validItems.find((it) => routingProblemOf(itemTypeOf(it)));
    if (blocked) {
      enqueueSnackbar(`"${blocked.itemName}": ${routingProblemOf(itemTypeOf(blocked))}. Set its received qty to 0.`, { variant: 'warning' }); return false;
    }
    // Raw Material must say where it landed (its stock posts there) — chosen, never assumed.
    if (hasRmLine && !header.rmReceivedAtLocation) {
      enqueueSnackbar('Select Received At — this GRN has Raw Material lines', { variant: 'warning' }); return false;
    }
    return true;
  };

  const buildPayload = () => ({
    ...header,
    isWithoutPo,
    // Received At belongs to Raw Material only; every other line posts at the GRN's store.
    rmReceivedAtLocation: hasRmLine ? header.rmReceivedAtLocation : null,
    invoiceDate: header.invoiceDate || undefined,
    // Step 1.10 Yes / No as a boolean (a GRN with no PO has no vendor invoice step).
    invoiceReceived: isWithoutPo ? undefined : header.invoiceReceived === 'YES',
    // GRN Proof: the whole list (an empty list clears it); challanDocument stays the first file for older readers.
    challanDocuments: docs.map((d) => ({ fileName: d.fileName, fileUrl: d.fileUrl, fileType: d.fileType })),
    challanDocument: docs[0] ? { fileName: docs[0].fileName, fileUrl: docs[0].fileUrl, fileType: docs[0].fileType } : undefined,
    // A correction sends every stored line (a 0-qty line too) so unchanged
    // items read as unchanged; each line keeps its own id.
    items: (correcting ? items : validItems).map((it) => (isWithoutPo ? {
      _id: it._id || undefined,
      itemName: it.itemName.trim(), skuCode: it.skuCode?.trim() || '', skuId: it.skuId || undefined,
      unit: it.unit || 'Pcs', invoiceQty: round2(it.invoiceQty || it.receivedQty), receivedQty: round2(it.receivedQty),
      rate: round2(it.rate), batchNo: it.batchNo?.trim() || '', remarks: it.remarks?.trim() || '',
      howItemReceived: it.howItemReceived,
    } : {
      // poId isn't required by the server (it resolves each line's PO itself
      // from poItemId/skuCode), but passing it through keeps the preview PDF
      // and any client-side grouping accurate.
      _id: it._id || undefined,
      poItemId: it.poItemId, poId: it.poId || undefined, poNumber: it.poNumber || undefined,
      itemName: it.itemName.trim(), skuCode: it.skuCode?.trim() || '',
      skuId: it.skuId || undefined, unit: it.unit || 'Pcs',
      orderedQty: it.orderedQty, previouslyReceivedQty: it.previouslyReceivedQty,
      invoiceQty: round2(it.invoiceQty), receivedQty: round2(it.receivedQty),
      rate: round2(it.rate), batchNo: it.batchNo?.trim() || '', remarks: it.remarks?.trim() || '',
      howItemReceived: it.howItemReceived,
      allowOverReceipt: isOver(it) && it.allowOverReceipt === true,
    })),
  });

  /**
   * The one Save: GRN and Incoming QC together, in one request.
   *   complete = false  a draft of both — incomplete is fine; never posts stock
   *   complete = true   GRN completed + QC completed (accepted qty posts to
   *                     stock) — only once everything below checks out; the
   *                     server checks all of it again and decides
   */
  const saveAll = async (complete) => {
    if (!grnLocked && !validateForm()) return false;
    if (complete && doQc) {
      const empty = editableScopes.find((s) => qcItemsOf(s).length === 0);
      if (empty) { enqueueSnackbar('Enter a received quantity on at least one item — there is nothing to inspect', { variant: 'warning' }); return false; }
      const off = editableScopes.find((s) => !allLinesBalanced(qcItemsOf(s)));
      if (off) {
        enqueueSnackbar(`Incoming QC${off.poNumber ? ` (PO ${off.poNumber})` : ''}: Accepted + Rejected must equal Received on every line`, { variant: 'warning' });
        jumpTo('grn-form-items');
        return false;
      }
    }
    const payload = buildPayload();
    const grnBody = grnLocked ? null : (isEdit || isWithoutPo ? payload : { ...payload, poIds: pos.map((p) => p._id) });
    // QC unticked: the GRN alone — saved as a draft first (every GRN rule, the
    // same request as always), then completed through the GRN's own Complete.
    // Its QC then waits in step 1.09 Incoming QC.
    const grnOnly = complete && !doQc;
    if (grnOnly) setGrnOnlyRun(true);
    try {
      const res = await saveGrnWithQc({ id: current?._id, complete: complete && doQc, grn: grnBody, qcs: doQc ? qcPayload() : [] }).unwrap();
      const saved = res?.data?.grn;
      if (!grnProp && saved) setSavedGrn(saved);
      if (saved?._id) clearLocalQc(saved._id);
      setQcEdits({});
      const no = saved?.grnNumber || current?.grnNumber || '';
      if (grnOnly) {
        try {
          await completeGrn({
            id: saved?._id || current?._id,
            ...(hasRmLine && header.rmReceivedAtLocation ? { rmReceivedAtLocation: header.rmReceivedAtLocation } : {}),
          }).unwrap();
        } catch (err) {
          enqueueSnackbar(`GRN ${no} is saved as a draft but not completed — ${err?.data?.message || 'please try again'}`, { variant: 'error' });
          return false;
        }
        enqueueSnackbar(`GRN ${no} completed — its Incoming QC is pending in step 1.09`, { variant: 'success' });
        onClose?.(true);
        return true;
      }
      if (complete) {
        const done = (res?.data?.qcs || []).filter((q) => ['PASSED', 'PARTIAL', 'FAILED'].includes(q.qcStatus));
        const acc = done.reduce((s, q) => s + (Number(q.totalAccepted) || 0), 0);
        const rej = done.reduce((s, q) => s + (Number(q.totalRejected) || 0), 0);
        enqueueSnackbar(`GRN ${no} and Incoming QC completed — accepted ${acc} posted to stock${rej ? `, rejected ${rej} kept out` : ''}`, { variant: 'success' });
      } else if (doQc) {
        enqueueSnackbar(isEdit ? `GRN ${no} updated — draft saved with its QC` : `GRN ${no} created (draft) — GRN and QC saved`, { variant: 'success' });
      } else {
        enqueueSnackbar(isEdit ? `GRN ${no} updated — draft saved (QC later, in step 1.09)` : `GRN ${no} created (draft) — QC later, in step 1.09`, { variant: 'success' });
      }
      return true;
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Failed to save — nothing was completed', { variant: 'error' });
      return false;
    } finally {
      if (grnOnly) setGrnOnlyRun(false);
    }
  };

  // ── Save the correction of a completed GRN (procurement.editGrn). With the
  // items locked only the header goes, so nothing a later step uses can move.
  const runCorrect = async (allowOverReceipt) => {
    const payload = buildPayload();
    const body = itemsLocked
      ? {
        grnDate: header.grnDate, challanNumber: header.challanNumber, invoiceNumber: header.invoiceNumber,
        invoiceDate: header.invoiceDate || '', invoiceReceived: payload.invoiceReceived, vehicleNumber: header.vehicleNumber, receivedBy: header.receivedBy,
        preparedBy: header.preparedBy, remarks: header.remarks, challanDocument: payload.challanDocument, challanDocuments: payload.challanDocuments,
      }
      : { ...payload, invoiceDate: header.invoiceDate || '' };
    try {
      await correctGrn({ id: current._id, reason: reason.trim(), allowOverReceipt, ...body }).unwrap();
      enqueueSnackbar(`GRN ${current.grnNumber} corrected`, { variant: 'success' });
      onClose?.(true);
    } catch (err) {
      const msg = err?.data?.message || 'Failed to save the changes';
      // The server measures "pending" against today's PO; it asks for the same consent.
      if (err?.status === 409 && /over-receipt/i.test(msg) && !allowOverReceipt) { setOverReceiptFor('correct'); return; }
      enqueueSnackbar(msg, { variant: 'error' });
    }
  };

  const handleCorrect = () => {
    if (reason.trim().length < 3) { enqueueSnackbar('Give the reason for the change', { variant: 'warning' }); return; }
    if (!itemsLocked && !validateForm()) return;
    const hasExtra = !itemsLocked && !isWithoutPo && validItems.some((it) => isOver(it) && !it.allowOverReceipt);
    if (hasExtra) { setOverReceiptFor('correct'); return; }
    runCorrect(false);
  };

  // ── Preview PDF (no save): render the GRN from current form data on the server. ──
  const revokePreview = () => setPreviewUrl((u) => { if (u) URL.revokeObjectURL(u); return ''; });

  const handlePreview = async () => {
    if (!validateForm()) return;
    setPreviewError('');
    revokePreview();
    setPreviewOpen(true);
    try {
      const blob = await previewGrnPdf({
        ...buildPayload(),
        poIds: pos.map((p) => p._id),
        poNumber: pos[0]?.poNumber || undefined,
        grnNumber: current?.grnNumber || undefined,
      }).unwrap();
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setPreviewError(err?.data?.message || 'Failed to generate preview');
    }
  };

  const closePreview = () => { setPreviewOpen(false); setPreviewError(''); revokePreview(); };

  // The preview's own action is the same draft Save (GRN + QC).
  const confirmFromPreview = async () => { const ok = await saveAll(false); if (ok) closePreview(); };

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // Shown once, at the top: the vendor, and what this GRN receives against.
  const vendorName = isWithoutPo ? header.vendorName : (pos[0]?.vendorName || grn?.vendorName || '');
  const indentNumber = pos[0]?.indentNumber || grn?.indentNumber;
  const piNumber = pos[0]?.piNumber || grn?.piNumber;
  const vendorRefs = (isWithoutPo
    ? [header.vendorGST && { label: 'GST', value: header.vendorGST }, header.vendorAddress && { value: header.vendorAddress }, header.vendorPhone && { label: 'Ph', value: header.vendorPhone }]
    : [pos.length > 0 && { label: 'PO', value: pos.map((p) => p.poNumber).join(', ') }, indentNumber && { label: 'Indent', value: indentNumber }, piNumber && { label: 'PI', value: piNumber }]
  ).filter(Boolean);

  const closeForm = () => onClose?.(Boolean(savedGrn), savedGrn);
  const grnTitle = grn ? 'Edit GRN' : 'Create GRN';
  const setHeaderField = (key) => (e) => setHeader((h) => ({ ...h, [key]: e.target.value }));
  // Lines received beyond their PO's pending qty — named once above the table.
  const overLines = isWithoutPo ? [] : items.filter((it) => isOver(it));

  // ── Material Receipt & Incoming QC: ONE table, one row per line ────────────
  // Left to right: the item, its GRN columns, then its QC columns. The QC
  // columns are left out while correcting a completed GRN (that edits the GRN only).
  const showQc = !correcting;
  const tableCols = (isWithoutPo ? WOPO_TABLE : PO_TABLE)
    .filter((c) => (showQc || c.group !== 'qc') && (c.key !== 'remove' || !grnLocked))
    .map((c, i, arr) => ({ ...c, last: i === arr.length - 1 }));
  const colOf = Object.fromEntries(tableCols.map((c) => [c.key, c]));
  const template = tableCols.map((c) => c.w).join(' ');
  const tableMin = tableCols.reduce((s, c) => s + c.min, 0);
  // GRN and QC proof side by side once the form is wide enough (measured, so it follows the window).
  const twoUp = showQc && itemsWidth >= 860;
  const multiQc = qcScopes.length > 1;
  const lockSx = { pointerEvents: 'none', opacity: 0.75 };
  // QC unticked: its columns stay where they are, greyed — tick QC again to fill them in.
  const muteSx = { pointerEvents: 'none', opacity: 0.4 };

  // A GRN line's own QC line: its PO's QC on a multi-PO GRN (else the one QC),
  // matched by the key the QC lines are built with (qcForm.js linesFromGrn).
  const qcRefOf = (it) => {
    if (!showQc || !it) return null;
    const scope = multiQc ? qcScopes.find((s) => String(s.poId) === String(it.poId)) : qcScopes[0];
    if (!scope) return null;
    if (qcEditable(scope)) {
      const key = lineKey({ poItemId: it.poItemId || '', grnItemId: it._id, skuCode: it.skuCode || '', batchNo: it.batchNo || '', itemName: it.itemName });
      const lines = qcItemsOf(scope);
      const qi = lines.findIndex((l) => lineKey(l) === key);
      return qi >= 0 ? { scope, qi, line: lines[qi], editable: true } : null;
    }
    const line = (qcRecordOf(scope)?.items || []).find((q) => it._id && String(q.grnItemId) === String(it._id));
    return line ? { scope, line, editable: false } : null;
  };
  // Rework / defect an earlier QC form recorded on the line (kept, never dropped).
  const qcLineNote = (ref) => {
    const legacy = ref?.line ? legacyLineDetail(ref.line) : '';
    if (!legacy) return null;
    const redo = ref.editable && round2(ref.line.reworkQty) > 0;
    return (
      <Typography variant="caption" data-testid="qc-line-legacy" sx={{ display: 'block', fontWeight: 600, color: redo ? 'warning.dark' : PFMS.sub }}>
        {redo ? `Earlier QC recorded rework ${round2(ref.line.reworkQty)} — enter it as Accepted or Rejected` : `QC also recorded: ${legacy}`}
      </Typography>
    );
  };

  // ── The GRN / QC ticks — in the table's group headings (above the cards on a phone).
  // GRN is always saved; QC (ticked by default) can be left for step 1.09.
  const grnTick = (
    <FormControlLabel sx={{ m: 0, gap: 0.25 }} title="The GRN is always saved"
      control={(
        <Checkbox size="small" checked disabled sx={{ p: 0.5, '&.Mui-disabled': { color: '#1d4ed8' } }}
          inputProps={{ 'data-testid': 'grn-include', 'aria-label': 'Include GRN' }} />
      )}
      label={<Typography sx={{ fontWeight: 800, fontSize: '0.86rem', color: '#1d4ed8' }}>GRN</Typography>} />
  );
  const qcTickTitle = allQcDone ? 'The Incoming QC is completed'
    : grnLocked ? 'The GRN is completed — this form is open for its QC'
      : 'Untick to save only the GRN — its QC then waits in step 1.09 Incoming QC';
  const qcTick = (
    <FormControlLabel sx={{ m: 0, gap: 0.25 }} title={qcTickTitle}
      control={(
        <Checkbox size="small" checked={doQc} disabled={qcForced} onChange={(e) => setDoQc(e.target.checked)}
          sx={{ p: 0.5, color: '#047857', '&.Mui-checked': { color: '#047857' }, '&.Mui-disabled': { color: '#047857' } }}
          inputProps={{ 'data-testid': 'qc-include', 'aria-label': 'Include Incoming QC' }} />
      )}
      label={<Typography sx={{ fontWeight: 800, fontSize: '0.86rem', color: '#047857' }}>QC</Typography>} />
  );
  const groupNote = (text, color) => (
    <Typography sx={{ fontSize: '0.74rem', fontWeight: 600, color, opacity: 0.9, whiteSpace: 'nowrap' }}>{text}</Typography>
  );
  const groupHead = (s) => {
    if (s.key === 'pin') return <Typography sx={{ fontWeight: 800, fontSize: '0.8rem', color: PFMS.ink }}>Item</Typography>;
    if (s.group === 'grn') return <>{grnTick}{groupNote(grnLocked ? 'Goods Receipt · completed' : 'Goods Receipt', '#1d4ed8')}</>;
    if (s.group === 'qc') return <>{qcTick}{groupNote(doQc ? 'Incoming QC' : 'Later — step 1.09 Incoming QC', '#047857')}</>;
    return null;
  };
  // On a phone each line is a card: its GRN and QC fields under their own small heading.
  const stackHead = (group) => (wide ? null : (
    <Box key={`head-${group}`} sx={{ gridColumn: '1 / -1', pt: 0.75, borderTop: `1px dashed ${PFMS.line}` }}>
      <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.04em', color: GROUP_TONE[group].fg }}>
        {group === 'qc' ? (doQc ? 'QC' : 'QC — later, in step 1.09') : 'GRN'}
      </Typography>
    </Box>
  ));

  const qtyText = (v, color = PFMS.ink) => <Typography sx={{ fontWeight: 700, fontSize: '0.92rem', color }}>{round2(v)}</Typography>;
  const nothingReceived = <Typography sx={{ color: PFMS.faint, fontWeight: 700 }} title="Nothing received on this line — nothing to inspect">—</Typography>;

  // Accepted / Rejected of one line: an input while its QC is open, the value once completed, — when nothing was received.
  const qcQtyCell = (ref, key, c, label) => {
    if (!ref) return <TCell key={c.key} col={c} wide={wide}>{nothingReceived}</TCell>;
    const { line } = ref;
    if (!ref.editable) return <TCell key={c.key} col={c} wide={wide}>{qtyText(line[key])}</TCell>;
    // Rejected = Received − Accepted, per line: calculated and read-only. Entering
    // Accepted recalculates it (and re-splits a line still carrying an earlier
    // form's rework two-way: only that edit clears the rework).
    if (key === 'rejectedQty') {
      return (
        <TCell key={c.key} col={c} wide={wide} sx={doQc ? undefined : muteSx}>
          <TextField size="small" type="number" fullWidth value={line[key]} error={doQc && !lineBalanced(line)}
            sx={{ ...pfmsNoSpinSx, '& .MuiOutlinedInput-root': { bgcolor: '#f1f5f9' }, '& input': { cursor: 'default' } }} InputProps={{ readOnly: true }}
            inputProps={{ ...QTY_INPUT, tabIndex: -1, title: 'Calculated: Received − Accepted', 'data-testid': 'qc-rejected', 'aria-label': `${label} — ${line.itemName}` }} />
        </TCell>
      );
    }
    return (
      <TCell key={c.key} col={c} wide={wide} sx={doQc ? undefined : muteSx}>
        <TextField size="small" type="number" fullWidth value={line[key]} error={doQc && !lineBalanced(line)}
          onChange={(e) => setQcItem(ref.scope, ref.qi, acceptedEditPatch(line, e.target.value))}
          onWheel={(e) => e.target.blur()} sx={pfmsNoSpinSx}
          inputProps={{ ...QTY_INPUT, 'aria-label': `${label} — ${line.itemName}` }} />
      </TCell>
    );
  };

  const remarksSpan = stackCols === 3 ? 'span 2' : '1 / -1';
  // The QC side of a line: Received (as the GRN received it) · Accepted · Rejected.
  const qcCells = (ref) => {
    if (!showQc) return null;
    const off = ref?.editable && !doQc;
    return [
      stackHead('qc'),
      <TCell key="qcReceived" col={colOf.qcReceived} wide={wide} sx={off ? muteSx : undefined}>
        {ref ? (
          <Typography data-testid="qc-line-received" title="Received on this GRN — the quantity the QC inspects"
            sx={{ fontWeight: 800, fontSize: '0.92rem', color: '#1d4ed8' }}>{round2(ref.line.receivedQty)}</Typography>
        ) : nothingReceived}
      </TCell>,
      qcQtyCell(ref, 'acceptedQty', colOf.accepted, 'Accepted'),
      qcQtyCell(ref, 'rejectedQty', colOf.rejected, 'Rejected'),
    ];
  };

  // Only a line that really exceeds its pending qty can be over-received; the
  // tick is per line and is dropped as soon as Received Qty comes back within pending.
  // Its box stays in view at the left while the table scrolls sideways.
  const overReceiptBar = (it, idx, pending, extraQty) => (
    <Box data-testid="grn-over-receipt" data-line={`${it.poNumber || ''}|${it.skuCode || it.itemName}`}
      sx={{ gridColumn: '1 / -1', ...(wide ? { px: 1.25, pb: 1 } : {}), ...(grnLocked ? lockSx : {}) }}>
      <Box sx={{
        ...(wide ? { position: 'sticky', left: 8, width: 'fit-content', maxWidth: 'min(100%, 900px)' } : {}),
        display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1, py: 0.25, borderRadius: '8px',
        bgcolor: '#fdf3e7', border: '1px solid', borderColor: alpha('#b45309', 0.35),
      }}>
        <FormControlLabel sx={{ m: 0 }}
          control={<Checkbox size="small" checked={Boolean(it.allowOverReceipt)} inputProps={{ 'data-testid': 'grn-allow-over-receipt' }}
            onChange={(e) => setItem(idx, { allowOverReceipt: e.target.checked })} />}
          label={<Typography variant="body2" fontWeight={700} sx={{ color: PFMS.ink }}>Allow Over-Receipt</Typography>} />
        <Typography variant="caption" data-testid="grn-over-receipt-warning" sx={{ color: '#b45309', fontWeight: 700 }}>
          Warning: {it.itemName} — receiving {it.receivedQty} against {pending} pending — excess {extraQty} {it.unit || ''} over the PO.
          {it.allowOverReceipt ? '' : ' Tick to confirm, or reduce Received Qty.'}
        </Typography>
      </Box>
    </Box>
  );

  const lineSx = wide
    ? { display: 'grid', gridTemplateColumns: template, alignItems: 'stretch', borderBottom: `1px solid ${CELL_LINE}`, '&:last-of-type': { borderBottom: 0 } }
    : { display: 'grid', gridTemplateColumns: `repeat(${stackCols}, minmax(0,1fr))`, gap: 1.25, p: 1.5, borderRadius: '10px', border: `1px solid ${PFMS.line}`, bgcolor: PFMS.surface };
  const noCell = (idx) => (wide ? (
    <TCell key="no" col={colOf.no} wide><Typography sx={{ fontWeight: 600, fontSize: '0.88rem', color: PFMS.ink }}>{idx + 1}</Typography></TCell>
  ) : null);
  const itemCol = (idx) => (wide ? colOf.item : { ...colOf.item, head: `Item ${idx + 1}` });
  const typeCell = (it, idx) => (
    <TCell col={colOf.type} wide={wide} locked={grnLocked}>
      <ReceiptTypeSelect value={it.howItemReceived} lineKey={`${it.poNumber || ''}|${it.skuCode || it.itemName}`}
        error={!it.howItemReceived && round2(it.receivedQty) > 0}
        onChange={(v) => setItem(idx, { howItemReceived: v })} />
    </TCell>
  );
  const batchCell = (it, idx) => (
    <TCell col={{ ...colOf.batch, head: rmKindOf(it) ? 'Batch No *' : 'Batch No' }} wide={wide} locked={grnLocked}>
      <TextField size="small" fullWidth
        placeholder={rmKindOf(it) ? 'Required' : 'Batch no.'}
        value={it.batchNo}
        error={batchMissing(it) && round2(it.receivedQty) > 0}
        onChange={(e) => setItem(idx, { batchNo: e.target.value })}
        inputProps={{ 'aria-label': rmKindOf(it) ? 'Batch No *' : 'Batch No' }} />
    </TCell>
  );
  const remarksCell = (it, idx, extra) => (
    <TCell col={colOf.remarks} wide={wide} locked={grnLocked} span={remarksSpan}>
      <TextField size="small" fullWidth placeholder={extra ? 'Required' : 'Optional'} value={it.remarks}
        onChange={(e) => setItem(idx, { remarks: e.target.value })} error={extra && !it.remarks?.trim() && !header.remarks.trim()}
        inputProps={{ 'aria-label': 'Remarks' }} />
    </TCell>
  );

  // One PO line: # · Description · SKU | Ordered · Already Received · Pending · Invoice · Received ·
  // Receipt Type · Batch · Remarks | QC Received · Accepted · Rejected
  const poRow = (it, idx) => {
    const ref = qcRefOf(it);
    const pendingBefore = round2(it.pendingBefore);
    const recv = round2(it.receivedQty);
    const extra = recv > pendingBefore;
    const extraQty = extra ? round2(recv - pendingBefore) : 0;
    // Still to come after this GRN: PO 12, received 10 → 2.
    const pendingNow = round2(pendingBefore - recv);
    const line = `${it.poNumber || ''}|${it.skuCode || it.itemName}`;
    return (
      <Box key={idx} data-testid="grn-line" data-line={line} sx={lineSx}>
        {noCell(idx)}
        <TCell col={itemCol(idx)} wide={wide} span="1 / -1">
          <Typography sx={{ fontWeight: 600, fontSize: '0.9rem', color: PFMS.brand, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{it.itemName}</Typography>
          {conversionHint(it)}
          <Box>{destinationTag(it)}</Box>
          {qcLineNote(ref)}
        </TCell>
        <TCell col={colOf.sku} wide={wide}>
          <Typography sx={{ fontWeight: 700, fontSize: '0.84rem', color: PFMS.brand, overflowWrap: 'anywhere' }}>{it.skuCode || '—'}</Typography>
          <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }}>{it.unit}</Typography>
        </TCell>
        {stackHead('grn')}
        <TCell col={colOf.ordered} wide={wide}>{qtyText(it.orderedQty)}</TCell>
        <TCell col={colOf.prev} wide={wide}>{qtyText(it.previouslyReceivedQty)}</TCell>
        <TCell col={colOf.pending} wide={wide}>
          <Typography data-testid="grn-line-pending" title={`Pending before this GRN ${pendingBefore} − received now ${recv}`}
            sx={{ fontWeight: 800, fontSize: '0.92rem', color: extra ? '#b91c1c' : pendingNow > 0 ? '#c2410c' : '#047857' }}>
            {extra ? `+${extraQty}` : pendingNow}
          </Typography>
          {extra && <Typography sx={{ fontSize: '0.66rem', fontWeight: 700, color: '#b91c1c' }}>extra</Typography>}
        </TCell>
        <TCell col={colOf.invoice} wide={wide} locked={grnLocked}>
          <TextField size="small" type="number" fullWidth value={it.invoiceQty} sx={pfmsNoSpinSx}
            onChange={(e) => setItem(idx, { invoiceQty: e.target.value, receivedQty: e.target.value })} onWheel={(e) => e.target.blur()}
            inputProps={{ ...QTY_INPUT, 'aria-label': 'Invoice Qty' }} />
        </TCell>
        <TCell col={colOf.received} wide={wide} locked={grnLocked}>
          <TextField size="small" type="number" fullWidth value={it.receivedQty} error={extra} sx={pfmsNoSpinSx}
            onChange={(e) => setItem(idx, { receivedQty: e.target.value })} onWheel={(e) => e.target.blur()}
            inputProps={{ ...QTY_INPUT, 'aria-label': 'Received Qty' }} />
        </TCell>
        {typeCell(it, idx)}
        {batchCell(it, idx)}
        {remarksCell(it, idx, extra)}
        {qcCells(ref)}
        {extra && overReceiptBar(it, idx, pendingBefore, extraQty)}
      </Box>
    );
  };

  // One W/O PO line: # · Description / SKU | Unit · Rate · Received · Receipt Type · Batch · Remarks | QC … | remove
  const wopoRow = (it, idx) => {
    const ref = qcRefOf(it);
    const skuMatch = skuOptions.find((s) => s._id === it.skuId) || null;
    return (
      <Box key={idx} data-testid="grn-line" sx={lineSx}>
        {noCell(idx)}
        <TCell col={itemCol(idx)} wide={wide} locked={grnLocked} span="1 / -1">
          <Autocomplete
            freeSolo
            options={skuOptions}
            value={skuMatch || it.itemName}
            getOptionLabel={(o) => (typeof o === 'string' ? o : (o?.name || ''))}
            isOptionEqualToValue={(o, v) => o._id === v?._id}
            onChange={(_e, v) => {
              // The unit it is bought in: the SKU's Purchase Unit when it has one.
              if (v && typeof v === 'object') setItem(idx, { itemName: v.name, skuCode: v.code || '', skuId: v._id, unit: purchaseUnitOf(v) || 'Pcs' });
            }}
            onInputChange={(_e, v, reason) => { if (reason === 'input') setItem(idx, { itemName: v, skuId: '' }); }}
            renderInput={(params) => (
              <TextField {...params} size="small" placeholder="Pick a SKU or type a name *"
                inputProps={{ ...params.inputProps, 'aria-label': 'Description *' }} />
            )}
          />
          <Box>{destinationTag(it)}</Box>
          {conversionHint(it)}
          {qcLineNote(ref)}
        </TCell>
        {stackHead('grn')}
        <TCell col={colOf.unit} wide={wide} locked={grnLocked}>
          <TextField size="small" fullWidth value={it.unit} onChange={(e) => setItem(idx, { unit: e.target.value })} inputProps={{ 'aria-label': 'Unit' }} />
        </TCell>
        <TCell col={colOf.rate} wide={wide} locked={grnLocked}>
          <TextField size="small" type="number" fullWidth value={it.rate} sx={pfmsNoSpinSx}
            onChange={(e) => setItem(idx, { rate: e.target.value })} onWheel={(e) => e.target.blur()}
            inputProps={{ ...QTY_INPUT, 'aria-label': 'Rate' }} />
        </TCell>
        <TCell col={colOf.received} wide={wide} locked={grnLocked}>
          <TextField size="small" type="number" fullWidth value={it.receivedQty} sx={pfmsNoSpinSx}
            onChange={(e) => setItem(idx, { receivedQty: e.target.value })} onWheel={(e) => e.target.blur()}
            inputProps={{ ...QTY_INPUT, 'aria-label': 'Received Qty' }} />
        </TCell>
        {typeCell(it, idx)}
        {batchCell(it, idx)}
        {remarksCell(it, idx, false)}
        {qcCells(ref)}
        {colOf.remove && (
          <TCell key="remove" col={colOf.remove} wide={wide} span="1 / -1" sx={wide ? undefined : { display: 'flex', justifyContent: 'flex-end' }}>
            <IconButton size="small" color="error" aria-label={`Remove item ${idx + 1}`} title="Remove item"
              disabled={items.length <= 1} onClick={() => removeWopoItem(idx)}>
              <Trash2 size={16} />
            </IconButton>
          </TCell>
        )}
      </Box>
    );
  };

  // ── Incoming QC details and proof — per QC (one per PO on a multi-PO GRN) ──
  const scopeChip = (scope) => (
    <span data-testid="grn-qc-status"><GrnQcStatusChip stage={qcStageOf(scope)} /></span>
  );
  const scopeBlockSx = (i) => (i ? { mt: 1.75, pt: 1.75, borderTop: `1px dashed ${PFMS.line}` } : undefined);

  // A read-only value in the details line (a completed QC).
  const lineValue = (v) => (
    <Box sx={{ minHeight: 40, display: 'flex', alignItems: 'center' }}>
      <Typography sx={{ fontWeight: 700, fontSize: '0.88rem', color: PFMS.ink, whiteSpace: 'nowrap' }}>{v}</Typography>
    </Box>
  );
  // One QC's fields on the details line: inputs while it is open, the saved values once completed.
  // The QC Date is ONE value for every open QC of the form (see commonQcDate); `common`
  // marks the single group that stands for all the POs' open QCs.
  const qcFieldsOf = (scope, common = false) => {
    const stage = qcStageOf(scope);
    const rec = qcRecordOf(scope);
    if (qcEditable(scope)) {
      const fid = (x) => `qc-f-${x}-${common ? 'common' : scope.key}`;
      return [
        { key: 'qc-date', w: DATE_W, label: common ? 'QC Date (all POs)' : 'QC Date', htmlFor: fid('date'),
          node: (
            <Box data-testid={qcDatesDiffer ? 'qc-dates-differ' : undefined}
              title={qcDatesDiffer ? editableScopes.map((s) => `PO ${s.poNumber}: ${fmtDate(seedQcDateOf(s))}`).join(' · ') : undefined}>
              <DateInputDDMMYYYY id={fid('date')} fullWidth sx={DATE_SX} value={commonQcDate} onChange={(val) => setQcDateEdit(val)}
                helperText={qcDatesDiffer ? 'Differs by PO' : ''} />
            </Box>
          ) },
      ];
    }
    if (stage.key === 'QC_DONE' && rec) {
      return [
        { key: 'result', label: 'Result', node: <Box sx={{ minHeight: 40, display: 'flex', alignItems: 'center' }}><QcResultChip result={rec.overallResult} /></Box> },
        { key: 'qc-date', label: 'QC Date', node: lineValue(fmtDate(rec.qcDate)) },
        { key: 'done', label: 'Completed', node: lineValue(fmtDate(rec.completedAt)) },
      ];
    }
    const note = stage.key === 'QC_DONE_LEGACY'
      ? `QC ${liveGrn?.qcNumber || ''} completed ${fmtDate(liveGrn?.qcCompletedAt)} (recorded before QC was saved with the GRN).`
      : stage.desc;
    return [{ key: 'note', w: 260, label: 'Status', node: <Typography variant="body2" sx={{ color: PFMS.sub, pt: 0.5 }}>{note}</Typography> }];
  };
  // Beside a QC group's title: its status, and its QC No. once saved.
  const qcGroupExtra = (scope) => {
    const rec = qcRecordOf(scope);
    return (
      <>
        {scopeChip(scope)}
        {rec?.qcNumber && (
          <Typography title={qcStageOf(scope).key === 'QC_DRAFT' ? `Draft saved ${fmtDate(rec.updatedAt)}` : undefined}
            sx={{ fontSize: '0.74rem', fontWeight: 700, color: PFMS.sub }}>{rec.qcNumber}</Typography>
        )}
      </>
    );
  };

  const proofGridSx = { display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', alignItems: 'start' };
  // A completed QC's proof (read-only): every file it holds, older records their one document.
  const qcProofOf = (scope) => {
    const rec = qcRecordOf(scope);
    return (
      <Box sx={proofGridSx}>
        <AttachmentListDrop label="QC Report" readOnly hrefOf={fileHref} docs={qcDocsOf(rec)} fileTestId="qc-attachment" />
        <Box>
          {rec?._id && (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1.5 }}>
              {rec.qcPdfUrl && (
                <Button size="small" variant="outlined" startIcon={<FileDown size={14} />} onClick={() => setQcPdf(rec)}>QC Report</Button>
              )}
              <Button size="small" variant="text" startIcon={<ExternalLink size={14} />} onClick={() => navigate(`/procurement/incoming-qc/${rec._id}`)}>
                View full QC record
              </Button>
            </Box>
          )}
        </Box>
      </Box>
    );
  };
  // The ONE upload area for every open QC (one per PO on a multi-PO GRN): several files,
  // each uploaded once, the same files then saved on every PO's QC. Optional.
  const qcCommonProof = (
    <Box sx={proofGridSx}>
      <AttachmentListDrop label="Upload QC Report (Optional)" accept={ACCEPT} docs={commonQcDocs} max={QC_PROOF_MAX}
        uploading={qcUploadKey === 'common'} hrefOf={fileHref}
        onFiles={handleQcUpload} onRemove={(i) => setQcDocsEdit(commonQcDocs.filter((_, k) => k !== i))}
        onReject={() => enqueueSnackbar('Attach a PDF or an image', { variant: 'warning' })}
        inputProps={{ 'data-testid': 'qc-attachment-input' }} fileTestId="qc-attachment" />
    </Box>
  );

  // The footer's one line: what Save & Complete will do (or what still blocks it).
  const unbalanced = doQc ? editableScopes.flatMap(qcItemsOf).filter((l) => !lineBalanced(l)) : [];
  const legacyStock = Boolean(liveGrn?.stockPosted) && !liveGrn?.stockPostingStage && isGrnCompleted(liveGrn);
  const qcLines = editableScopes.flatMap(qcItemsOf);
  const footerText = correcting
    ? `Editing ${current?.grnNumber || 'the GRN'} — give the reason above, then Save Changes. Received ${totals.received} · ${fmtINR(totals.value)}.`
    : allQcDone
      ? `GRN ${current?.grnNumber || ''} and its Incoming QC are completed.`
      : !doQc
        ? 'QC unticked — Save & Complete completes the GRN only; its Incoming QC then waits in step 1.09, where the accepted quantity is posted to stock.'
      : !qcLines.length
        ? 'Ensure all details are correct before submitting — enter the received quantities; every received line is inspected in its Accepted / Rejected columns.'
        : unbalanced.length
          ? 'Accepted + Rejected must equal Received on every line before completing.'
          : legacyStock
            ? `Ensure all details are correct before submitting — this earlier GRN already added its stock, so rejected ${qcFooterTotals.rejected} move out of stock.`
            : `Ensure all details are correct before submitting — Save & Complete posts accepted ${qcFooterTotals.accepted} to stock${qcFooterTotals.rejected ? `; rejected ${qcFooterTotals.rejected} stays out` : ''}. Save as Draft keeps everything without posting.`;
  const footerShort = correcting
    ? 'Give the reason above, then Save Changes.'
    : allQcDone
      ? 'GRN and Incoming QC are completed.'
      : !doQc
        ? 'QC unticked — only the GRN is saved; do its QC later in step 1.09.'
      : unbalanced.length
        ? 'Accepted + Rejected must equal Received on every line.'
        : 'Ensure all details are correct before submitting.';
  // What Save & Complete will record for each open QC — once its lines add up.
  const expectedResults = !doQc ? [] : editableScopes
    .filter((s) => qcItemsOf(s).length > 0 && qcItemsOf(s).every(lineBalanced))
    .map((s) => ({ key: s.key, po: s.poNumber, result: expectedQcResult(qcItemsOf(s)) }));

  // ── 1 · Every GRN field, then each Incoming QC's, on ONE line ──
  const grnFields = [
    { key: 'grn-date', w: DATE_W, label: 'GRN Date', htmlFor: 'grn-f-date',
      node: <DateInputDDMMYYYY id="grn-f-date" fullWidth sx={DATE_SX} value={header.grnDate} disabled={grnLocked} onChange={(val) => setHeader((h) => ({ ...h, grnDate: val }))} /> },
    { key: 'challan', label: 'Challan No.', htmlFor: 'grn-f-challan',
      node: <TextField id="grn-f-challan" fullWidth placeholder="Challan no." value={header.challanNumber} onChange={setHeaderField('challanNumber')} /> },
    { key: 'invoice', label: 'Invoice No.', htmlFor: 'grn-f-invoice',
      node: <TextField id="grn-f-invoice" fullWidth placeholder="Invoice no." value={header.invoiceNumber} onChange={setHeaderField('invoiceNumber')} /> },
    { key: 'invoice-date', w: DATE_W, label: 'Invoice Date', htmlFor: 'grn-f-invoice-date',
      node: <DateInputDDMMYYYY id="grn-f-invoice-date" fullWidth sx={DATE_SX} value={header.invoiceDate} onChange={(val) => setHeader((h) => ({ ...h, invoiceDate: val }))} /> },
    // Step 1.10 — has the vendor's invoice reached us? Yes finishes Step 1.10 when the GRN completes; No leaves it
    // pending (the doer marks it later). The invoice itself (copy, number, quantities …) is entered at Step 1.11.
    ...(isWithoutPo ? [] : [{
      key: 'invoice-received', w: 128, label: 'Invoice Received', htmlFor: 'grn-f-invoice-received', labelId: 'grn-f-invoice-received-label',
      node: (
        <TextField id="grn-f-invoice-received" select fullWidth value={header.invoiceReceived} onChange={setHeaderField('invoiceReceived')}
          title="Yes = the vendor's invoice has arrived (Step 1.10 completes by itself). No = Step 1.10 stays pending until it is marked received."
          SelectProps={{ labelId: 'grn-f-invoice-received-label' }} inputProps={{ 'data-testid': 'grn-invoice-received' }}>
          <MenuItem value="YES">Yes</MenuItem>
          <MenuItem value="NO">No</MenuItem>
        </TextField>
      ),
    }]),
    { key: 'vehicle', label: 'Vehicle No.', htmlFor: 'grn-f-vehicle',
      node: <TextField id="grn-f-vehicle" fullWidth placeholder="Vehicle no." value={header.vehicleNumber} onChange={setHeaderField('vehicleNumber')} /> },
    { key: 'received-by', label: 'Received By', htmlFor: 'grn-f-received-by',
      node: <TextField id="grn-f-received-by" fullWidth placeholder="Name" value={header.receivedBy} onChange={setHeaderField('receivedBy')} /> },
    { key: 'prepared-by', label: 'Prepared By', htmlFor: 'grn-f-prepared-by',
      node: <TextField id="grn-f-prepared-by" fullWidth placeholder="Name" value={header.preparedBy} onChange={setHeaderField('preparedBy')} /> },
    // Inventory destination is automatic (each line's SKU master Item Type, shown on
    // the line); only Raw Material needs one more answer — where it physically landed.
    ...(hasRmLine ? [{
      key: 'received-at', w: 150, label: 'Received At *', htmlFor: 'grn-f-received-at', labelId: 'grn-f-received-at-label',
      node: (
        <TextField id="grn-f-received-at" select fullWidth required value={header.rmReceivedAtLocation}
          onChange={setHeaderField('rmReceivedAtLocation')} error={!header.rmReceivedAtLocation}
          title="Where the Raw Material physically landed — its RM stock posts here after QC."
          SelectProps={{ labelId: 'grn-f-received-at-label' }} inputProps={{ 'data-testid': 'grn-received-at' }}>
          {RECEIVED_AT_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
      ),
    }] : []),
  ];
  // Several open QCs (a multi-PO GRN) share ONE QC group — one QC Date for all of them; a QC
  // already completed keeps its own group (its saved result and date).
  const commonQc = showQc && editableScopes.length > 1;
  const qcGroups = !showQc ? [] : [
    ...(commonQc ? [{ scope: editableScopes[0], common: true, fields: qcFieldsOf(editableScopes[0], true) }] : []),
    ...qcScopes.filter((s) => !commonQc || !qcEditable(s)).map((scope) => ({ scope, common: false, fields: qcFieldsOf(scope) })),
  ];
  const qcLineMin = qcGroups.reduce((s, g) => s + lineGroupMin(g.fields) + 1, 0);
  const lineMin = lineGroupMin(grnFields) + qcLineMin;

  const totalsItems = [
    { label: 'Total Received', value: totals.received, color: PFMS.ink },
    ...(doQc ? [
      { label: 'Total Accepted', value: qcFooterTotals.accepted, color: '#047857' },
      { label: 'Total Rejected', value: qcFooterTotals.rejected, color: qcFooterTotals.rejected ? '#b91c1c' : PFMS.ink },
    ] : []),
    { label: 'Value', value: fmtINR(totals.value), color: PFMS.ink },
  ];

  return (
    <PfmsFormDialog overSidebar open={open} onClose={() => onClose?.(false)}>
      <GrnDialogHeader title={grnTitle} grnNumber={current?.grnNumber} qcStage={qcStage} onClose={closeForm}
        vendorName={vendorName} vendorRefs={vendorRefs} withoutPo={isWithoutPo}
        vendorEmpty={isWithoutPo ? 'No vendor yet — select one below' : 'No vendor yet — pick a PO below'} />

      {/* Body — GRN + QC details on one line, the one table, then GRN | QC proof (the vendor is in the header). */}
      <FormDialogBody ref={bodyRef} sx={{ bgcolor: '#f6f8fb' }}>
        {correcting && (
          <Paper elevation={0} data-testid="grn-correction-panel"
            sx={{ ...SECTION, borderColor: alpha('#d97706', 0.45), bgcolor: alpha('#f59e0b', 0.05) }}>
            <Typography sx={{ fontWeight: 800, color: '#92400e', mb: 0.5 }}>Editing a completed GRN</Typography>
            <Typography variant="body2" sx={{ color: '#475569' }}>
              {!changeCheck ? 'Checking what this GRN is linked to…'
                : itemsLocked
                  ? <>Items are locked — <b>{changeCheck.laterSteps.map(laterStepText).join(', ')}</b> already {changeCheck.laterSteps.length === 1 ? 'uses' : 'use'} them. Remove that first to change quantities. Dates, challan, invoice, vehicle, people and remarks can be corrected now.</>
                  : "Nothing after this GRN uses its items yet, so quantities can be corrected too — the PO's received and pending quantity follow."}
              {changeCheck?.mdSigned ? " The MD's signature is removed when you save — the MD signs the corrected GRN again." : ''}
            </Typography>
            <TextField label="Reason for the change *" size="small" fullWidth value={reason} sx={{ mt: 1.5, bgcolor: '#fff' }}
              onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong challan number entered"
              inputProps={{ maxLength: 500, 'data-testid': 'grn-correction-reason' }} />
          </Paper>
        )}

        {/* What this GRN receives against — chosen only while creating. */}
        {!isEdit && !presetPo && !presetPos?.length && (
          <FormSection icon={<ShoppingBag size={20} />} title="Receive Against">
            <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <ToggleButtonGroup exclusive size="small" value={mode} onChange={handleModeChange}
                sx={{ flexWrap: 'wrap', flexShrink: 0 }} data-testid="grn-mode-toggle">
                <ToggleButton value="PO" sx={{ textTransform: 'none', gap: 0.75, px: 1.5, minHeight: 40 }}>
                  <ShoppingBag size={15} /> Against Purchase Order
                </ToggleButton>
                <ToggleButton value="WITHOUT_PO" sx={{ textTransform: 'none', gap: 0.75, px: 1.5, minHeight: 40 }}>
                  <Ban size={15} /> Without PO (W/O PO)
                </ToggleButton>
              </ToggleButtonGroup>
              <Box sx={{ flex: '1 1 340px', minWidth: 0 }}>
                {isWithoutPo ? (
                  <Autocomplete
                    options={vendorOptions}
                    loading={vendorsLoading}
                    value={wopoVendor}
                    getOptionLabel={(o) => (o?.name || '')}
                    isOptionEqualToValue={(o, v) => o._id === v._id}
                    onChange={(_e, v) => applyWopoVendor(v)}
                    noOptionsText="No matching vendor"
                    renderInput={(params) => (
                      <TextField {...params} size="small" label="Vendor *" placeholder="Select from Vendor Master"
                        InputProps={{ ...params.InputProps, endAdornment: (<>{vendorsLoading ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</>) }} />
                    )}
                  />
                ) : (
                  <Autocomplete
                    multiple
                    options={poOptions}
                    loading={posLoading}
                    value={pos}
                    getOptionLabel={(o) => (o ? `${o.poNumber} — ${o.vendorName}` : '')}
                    isOptionEqualToValue={(o, v) => o._id === v._id}
                    // Once one PO is picked, only the same vendor's other POs stay
                    // selectable (server re-enforces this regardless).
                    getOptionDisabled={(o) => pos.length > 0 && pos[0].vendorId && o.vendorId
                      && String(o.vendorId) !== String(pos[0].vendorId)}
                    onChange={(_e, v) => applyPos(v)}
                    onInputChange={(_e, v, why) => { if (why !== 'reset') setPoTyped(v); }}
                    noOptionsText={poNoOptionsText}
                    renderInput={(params) => (
                      <TextField {...params} size="small" label="Purchase Order(s) *" placeholder="Released POs of one vendor"
                        helperText="Pick one or more compatible POs of the same vendor"
                        InputProps={{ ...params.InputProps, endAdornment: (<>{posLoading ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</>) }} />
                    )}
                  />
                )}
              </Box>
            </Box>
          </FormSection>
        )}

        {/* 1 · Details — every GRN field, then the Incoming QC fields, on ONE line (scrolls sideways when narrower). */}
        <Paper elevation={0} data-testid="grn-details-line" sx={{ ...pfmsCardSx, p: 0, borderRadius: '12px', overflow: 'hidden', flexShrink: 0 }}>
          <Box sx={{ overflowX: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'stretch', minWidth: lineMin }}>
              <DetailGroup first tone="blue" icon={<Package size={16} />} title="GRN Details" fields={grnFields} locked={grnLocked}
                data-testid="grn-form-grn-part" aria-disabled={grnLocked || undefined}
                extra={liveGrn?._id ? (
                  <Box data-testid="grn-form-saved-summary" sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: '0.78rem', color: PFMS.ink }}>{liveGrn.grnNumber}</Typography>
                    <StatusChip status={liveGrn.grnStatus} />
                    {grnLocked && <Chip size="small" variant="outlined" icon={<Lock size={12} />} label="Read-only" sx={{ fontWeight: 700, height: 22 }} />}
                  </Box>
                ) : null} />
              {showQc && (
                <Box data-testid="grn-form-qc-part" sx={{ display: 'flex', alignItems: 'stretch', flex: `${qcLineMin} 1 0px`, minWidth: qcLineMin }}>
                  {qcGroups.map(({ scope, common, fields }) => (
                    <DetailGroup key={common ? 'common' : scope.key} tone="green" icon={<ClipboardCheck size={16} />} fields={fields}
                      data-testid={common ? 'grn-qc-common-group' : undefined}
                      title={!common && multiQc ? `QC · PO ${scope.poNumber}` : 'Incoming QC'} locked={!doQc}
                      extra={doQc
                        ? (common
                          ? (new Set(editableScopes.map((s) => qcStageOf(s).key)).size === 1 ? scopeChip(scope) : null)
                          : qcGroupExtra(scope))
                        : <Chip size="small" label="Later — step 1.09" sx={{ height: 20, fontWeight: 700, fontSize: '0.68rem' }} />} />
                  ))}
                </Box>
              )}
            </Box>
          </Box>
        </Paper>

        {/* 2 · Each line once: what arrived, its QC split and QC status. */}
        <FormSection ref={setItemsEl} id="grn-form-items" data-testid="grn-form-items" aria-disabled={itemsLocked || undefined}
          icon={<Package size={22} />} title={showQc ? 'Material Receipts & Incoming QC' : 'Material Receipts'} tone="amber"
          badge={itemsLocked ? <Chip size="small" icon={<Lock size={12} />} label="Locked" variant="outlined" sx={{ fontWeight: 700, height: 22 }} /> : null}
          sx={{ borderRadius: '12px', scrollMarginTop: 8, ...(itemsLocked ? { pointerEvents: 'none', opacity: 0.7 } : {}) }}>
          {!isWithoutPo && items.length === 0 ? (
            <Typography sx={{ py: 2, fontSize: '0.86rem', color: PFMS.faint }}>
              {pos.length > 0 ? 'Nothing pending to receive on the selected PO(s).' : 'Select one or more eligible POs to load their items.'}
            </Typography>
          ) : (
            <>
              {/* Shown only while a line receives MORE than its PO's pending qty
                  (excess = received − pending > 0); each such line asks for its
                  own Allow Over-Receipt tick, which the server re-checks. */}
              {overLines.length > 0 && (
                <Alert severity="warning" data-testid="grn-over-receipt-summary" sx={{ mb: 1.5 }}>
                  <b>{overLines.length === 1 ? '1 line exceeds' : `${overLines.length} lines exceed`} its pending PO quantity</b> — tick Allow Over-Receipt on {overLines.length === 1 ? 'it' : 'each'} to save:
                  {overLines.map((it) => (
                    <Box key={`${it.poId}|${it.poItemId}`} component="span" sx={{ display: 'block', mt: 0.25 }}>
                      {it.itemName}{it.skuCode ? ` (${it.skuCode})` : ''}: pending {round2(it.pendingBefore)} · received {round2(it.receivedQty)} · excess {round2(it.receivedQty - it.pendingBefore)} {it.unit || ''}
                      {it.allowOverReceipt ? ' — allowed' : ''}
                    </Box>
                  ))}
                </Alert>
              )}
              {/* Scrolls sideways only when the form is narrower than the table. */}
              {!wide && showQc && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 1 }}>{grnTick}{qcTick}</Box>
              )}
              <Box sx={wide ? { overflowX: 'auto', borderRadius: '10px', border: `1px solid ${CELL_LINE}`, bgcolor: PFMS.surface } : undefined}>
                <Box sx={{ minWidth: wide ? tableMin : 0, display: 'flex', flexDirection: 'column', gap: wide ? 0 : 1 }}>
                  {wide && <MaterialTableHead cols={tableCols} template={template} groupHead={groupHead} />}
                  {isWithoutPo ? items.map(wopoRow) : itemGroups.map((g, gi) => (
                    <React.Fragment key={gi}>
                      {pos.length > 1 && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.6, bgcolor: '#f1f5fb', borderBottom: wide ? `1px solid ${CELL_LINE}` : 'none', borderRadius: wide ? 0 : '8px' }}>
                          <ShoppingBag size={13} color="#0b2545" />
                          <Typography variant="caption" sx={{ fontWeight: 800, color: PFMS.ink }}>PO {g.poNumber}</Typography>
                        </Box>
                      )}
                      {g.rows.map(({ it, idx }) => poRow(it, idx))}
                    </React.Fragment>
                  ))}
                </Box>
              </Box>
              {unbalanced.length > 0 && (
                <Alert severity="error" sx={{ mt: 1.5 }} data-testid="qc-balance">
                  Accepted + Rejected must equal Received for:{' '}
                  {unbalanced.map((l) => `${l.itemName} (${round2(l.acceptedQty)} + ${round2(l.rejectedQty)} ≠ ${round2(l.receivedQty)})`).join(', ')}
                </Alert>
              )}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', mt: 1.5 }}>
                {isWithoutPo && !grnLocked ? (
                  <Button variant="outlined" startIcon={<Plus size={16} />} onClick={addWopoItem} sx={{ fontWeight: 700 }}>Add Item</Button>
                ) : <span />}
                <Box data-testid="grn-totals" sx={{ display: 'flex', alignItems: 'center', columnGap: { xs: 2, md: 4 }, rowGap: 0.5, flexWrap: 'wrap', px: 2.5, py: 1.1, borderRadius: '10px', bgcolor: '#f4f7fb', border: `1px solid ${CELL_LINE}` }}>
                  {totalsItems.map((t) => (
                    <Typography key={t.label} component="span" sx={{ fontSize: '0.86rem', color: '#334155', whiteSpace: 'nowrap' }}>
                      {t.label}:
                      <Box component="b" sx={{ ml: 0.75, fontSize: '1rem', fontWeight: 800, color: t.color }}>{t.value}</Box>
                    </Typography>
                  ))}
                  {expectedResults.length > 0 && (
                    <Box data-testid="qc-expected-result" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap' }}
                      title="The QC result recorded when you Save & Complete">
                      <Typography component="span" sx={{ fontSize: '0.86rem', color: '#334155' }}>QC Result:</Typography>
                      {expectedResults.map((r) => (
                        <Box key={r.key} component="span" title={multiQc ? `PO ${r.po}` : undefined}><QcResultChip result={r.result} /></Box>
                      ))}
                    </Box>
                  )}
                </Box>
              </Box>
            </>
          )}
        </FormSection>

        {/* 3 · Proof and remarks — GRN | Incoming QC, side by side. */}
        <Box sx={{ display: 'grid', gap: 2, alignItems: 'stretch', gridTemplateColumns: twoUp ? 'repeat(2, minmax(0,1fr))' : 'minmax(0,1fr)' }}>
          <ProofCard tone="blue" icon={<UploadCloud size={20} />} title="GRN Proof" data-testid="grn-form-grn-proof">
            <Box sx={proofGridSx}>
              <AttachmentListDrop label={grnLocked ? 'Challan / Invoice Copy' : 'Upload PDF / Image'} accept={ACCEPT} docs={docs} max={GRN_PROOF_MAX}
                readOnly={grnLocked} uploading={uploading} hrefOf={fileHref}
                onFiles={handleUpload} onRemove={(i) => setDocs((cur) => cur.filter((_, k) => k !== i))}
                onReject={() => enqueueSnackbar('Attach a PDF or an image', { variant: 'warning' })}
                downloadable downloadTestId="grn-proof-download"
                inputProps={{ 'data-testid': 'grn-attachment-input' }} fileTestId="grn-attachment" />
            </Box>
          </ProofCard>
          {showQc && (
            <ProofCard tone="green" icon={<ClipboardCheck size={20} />} title="QC Proof" data-testid="grn-form-qc-proof">
              {!doQc && (
                <Typography data-testid="qc-later-note" sx={{ fontSize: '0.82rem', fontWeight: 600, color: PFMS.sub, mb: 1.25 }}>
                  QC unticked — the QC report is added when the QC is done in step 1.09 Incoming QC.
                </Typography>
              )}
              <Box sx={doQc ? undefined : muteSx}>
                {/* ONE upload area for all open QCs; a QC already completed keeps its own saved files, read-only. */}
                {editableScopes.length > 0 && (
                  <Box data-testid="grn-qc-common-proof">
                    {multiQc && editableScopes.length === 1 && <Typography sx={{ fontWeight: 800, fontSize: '0.8rem', color: PFMS.ink, mb: 1 }}>PO {editableScopes[0].poNumber}</Typography>}
                    {qcCommonProof}
                  </Box>
                )}
                {qcScopes.filter((s) => !qcEditable(s)).map((scope, i) => (
                  <Box key={scope.key} sx={scopeBlockSx(i + (editableScopes.length ? 1 : 0))}>
                    {multiQc && <Typography sx={{ fontWeight: 800, fontSize: '0.8rem', color: PFMS.ink, mb: 1 }}>PO {scope.poNumber}</Typography>}
                    {qcProofOf(scope)}
                  </Box>
                ))}
              </Box>
            </ProofCard>
          )}
        </Box>
      </FormDialogBody>

      {/* Footer — fixed. ONE Save path: a draft of GRN + QC, or both completed. */}
      <FormDialogFooter summary={(
        <Box title={footerText} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.9, borderRadius: '10px', bgcolor: '#f4f7fb', border: `1px solid ${CELL_LINE}` }}>
          <Info size={16} color="#2563eb" style={{ flexShrink: 0 }} />
          <Box data-testid="grn-qc-next" sx={{ fontSize: '0.8rem', color: unbalanced.length ? 'error.main' : '#334155', fontWeight: unbalanced.length ? 700 : 500 }}>{footerShort}</Box>
        </Box>
      )}>
        {/* Second arg = the draft created in this session, so the caller can open it. */}
        <Button variant="outlined" onClick={closeForm} disabled={busy}>
          {savedGrn || allQcDone ? 'Close' : 'Cancel'}
        </Button>
        {correcting && (
          <Button variant="contained" data-testid="grn-correction-save"
            startIcon={correctSaving ? <CircularProgress size={16} color="inherit" /> : <Save size={16} />}
            onClick={handleCorrect} disabled={busy || !changeCheck}>
            Save Changes
          </Button>
        )}
        {!grnLocked && !correcting && (
          <Button variant="outlined" startIcon={previewing ? <CircularProgress size={16} color="inherit" /> : <Eye size={16} />}
            onClick={handlePreview} disabled={busy}>
            Preview PDF
          </Button>
        )}
        {!correcting && !allQcDone && (
          <Button variant="outlined" data-testid="grn-save-draft"
            startIcon={saving && !completing ? <CircularProgress size={16} color="inherit" /> : <Save size={16} />}
            onClick={() => saveAll(false)} disabled={busy}
            title={doQc ? 'Saves the GRN and its QC as they are — nothing is completed and no stock is posted' : 'Saves the GRN as it is — nothing is completed'}>
            Save as Draft
          </Button>
        )}
        {!correcting && !allQcDone && (
          <Button variant="contained" data-testid="grn-save-complete"
            startIcon={completing ? <CircularProgress size={16} color="inherit" /> : <Check size={17} />}
            onClick={() => saveAll(true)} disabled={busy}
            title={doQc ? 'Saves, completes the GRN and completes its Incoming QC — accepted quantities are posted to stock' : 'Saves and completes the GRN only — its Incoming QC waits in step 1.09'}>
            {grnLocked ? 'Save & Complete QC' : doQc ? 'Save & Complete GRN + QC' : 'Save & Complete GRN'}
          </Button>
        )}
      </FormDialogFooter>

      {/* Over-receipt consent — mirrors the same checkbox/confirmation the
          separate "Complete GRN" dialog already asks for; the server
          re-validates this against the PO's live pending quantity regardless. */}
      <Dialog open={Boolean(overReceiptFor)} onClose={() => setOverReceiptFor(null)} maxWidth="xs" fullWidth>
        <Box sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 800, mb: 1 }}>Allow Over-Receipt?</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
            One or more items now receive more than their pending quantity. Saving counts the extra quantity as received on the PO — confirm this is intentional before continuing.
          </Typography>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
            <Button onClick={() => setOverReceiptFor(null)} disabled={busy}>Cancel</Button>
            <Button variant="contained" color="success" disabled={busy}
              startIcon={correctSaving ? <CircularProgress size={16} color="inherit" /> : <PackageCheck size={16} />}
              onClick={() => { setOverReceiptFor(null); runCorrect(true); }}>
              Allow &amp; Save
            </Button>
          </Box>
        </Box>
      </Dialog>

      <PdfPreviewSubmitModal
        open={previewOpen}
        title="Goods Receipt Note"
        docNumber={current?.grnNumber || ''}
        pdfUrl={previewUrl}
        loading={previewing}
        error={previewError}
        saving={saving}
        onClose={closePreview}
        onSaveDraft={confirmFromPreview}
        onApproveSubmit={confirmFromPreview}
        showSaveDraft={false}
        approveLabel="Save as Draft"
      />
      {qcPdf && <IncomingQCPdfPreview open qc={qcPdf} onClose={() => setQcPdf(null)} />}
    </PfmsFormDialog>
  );
};

export default GrnFormDialog;
