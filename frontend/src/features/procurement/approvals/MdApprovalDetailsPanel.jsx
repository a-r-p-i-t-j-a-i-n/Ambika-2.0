import React, { useState } from 'react';
import { Box, Typography, Button, IconButton, Tooltip, Alert, CircularProgress, Skeleton } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import {
  FileText, Maximize2, X, TriangleAlert, Eye, ClipboardCheck, ExternalLink, FileX2, ShieldCheck, Wallet, FileSignature,
} from 'lucide-react';
import {
  useGetGrnByIdQuery, useGetVoucherByIdQuery, useGetProformaInvoiceByIdQuery, useGetPurchaseOrderQuery,
} from '../../../store/api/procurementApi';
import PdfViewerModal from '../common/PdfViewerModal';
import PurchaseOrderApprovalDialog from '../purchase-orders/PurchaseOrderApprovalDialog';
import PurchaseOrderPdfPreview from '../purchase-orders/PurchaseOrderPdfPreview';
import { PFMS } from '../pfmsTheme';
import { fmtDate, fmtTime } from './approvalMeta';
import { fmtINR, isEngineRow, isMdUser } from './mdApprovalMeta';
import { fmtAdjustment } from '../vendor-invoices/invoiceRoundOff';
import { useSelector } from 'react-redux';
import MdViewStatusChip, { MdReviewStatusChip } from './MdViewStatusChip';
import { resolveFileUrl } from '../../../utils/fileUrl';
import StatusChip from '../components/StatusChip';
import useEngineReview from './useEngineReview';
import EngineReviewDialogs from './EngineReviewDialogs';
import { expenseTypeOf, expenseTypeMeta } from '../vouchers/voucherMeta';

const TEAL = '#0f766e';

// Details heading per phase.
const DETAILS_TITLE = {
  PO_APPROVAL: 'Purchase Order Details',
  RATE_CHANGE: 'Rate / Unit Change Details',
  ADVANCE_PAYMENT: 'Advance Payment Details',
  GRN: 'GRN & QC Details',
  VENDOR_INVOICE: 'Vendor Invoice Details',
  BILL_PASSING: 'Voucher Details',
};
const AMOUNT_LABEL = {
  PO_APPROVAL: 'Grand Total', RATE_CHANGE: 'Line Value', ADVANCE_PAYMENT: 'PI Amount',
  GRN: 'Amount', VENDOR_INVOICE: 'Invoice Amount', BILL_PASSING: 'Payable',
};
const DATE_LABEL = {
  PO_APPROVAL: 'PO date', RATE_CHANGE: 'Requested on', ADVANCE_PAYMENT: 'PI date',
  GRN: 'GRN date', VENDOR_INVOICE: 'Invoice date', BILL_PASSING: 'Voucher date',
};
const DOC_LABEL = {
  PO_APPROVAL: 'Purchase order', ADVANCE_PAYMENT: 'Proforma invoice', GRN: 'GRN document', BILL_PASSING: 'Purchase voucher',
};
const RC_TYPE_LABEL = { RATE: 'Rate', UNIT: 'Unit', RATE_UNIT: 'Rate + Unit' };

/** One "label : value" line of the details list. Empty values are not rendered. */
const InfoRow = ({ label, value, strong = true }) => {
  if (value === undefined || value === null || value === '' || value === false) return null;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(96px, 38%) 12px minmax(0, 1fr)', alignItems: 'baseline', py: 0.55, borderBottom: `1px solid ${PFMS.lineSoft}` }}>
      <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>{label}</Typography>
      <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>:</Typography>
      <Typography component="div" sx={{ fontSize: '0.84rem', fontWeight: strong ? 700 : 500, color: PFMS.ink, wordBreak: 'break-word' }}>{value}</Typography>
    </Box>
  );
};

const stamp = (d) => (d ? `${fmtDate(d)} ${fmtTime(d)}`.trim() : '');
const join = (...parts) => parts.flat().filter(Boolean).join(' · ');
const sumQty = (items, key) => {
  const has = (items || []).some((it) => it[key] != null);
  return has ? items.reduce((s, it) => s + (Number(it[key]) || 0), 0) : null;
};

/** Phase-specific extra rows, from the record's own query (never from another row's data). */
const useExtraRows = (row) => {
  const id = row.documentId;
  const grn = useGetGrnByIdQuery(id, { skip: row.documentType !== 'GRN' });
  const voucher = useGetVoucherByIdQuery(id, { skip: row.documentType !== 'VOUCHER' });
  const pi = useGetProformaInvoiceByIdQuery(id, { skip: row.documentType !== 'PROFORMA_INVOICE' });
  const po = useGetPurchaseOrderQuery(id, { skip: row.source !== 'PO' });

  if (row.source === 'RATE_CHANGE') {
    const unitChange = row.changeType === 'UNIT' || row.changeType === 'RATE_UNIT';
    const rateChange = row.changeType !== 'UNIT';
    const diff = rateChange && row.oldRate != null && row.requestedRate != null ? Number(row.requestedRate) - Number(row.oldRate) : null;
    return {
      loading: false, doc: null,
      rows: [
        ['Item / SKU', row.itemName], ['PO reference', row.poRef], ['Change type', RC_TYPE_LABEL[row.changeType]],
        rateChange && ['Existing rate', row.oldRate == null ? '' : fmtINR(row.oldRate)],
        rateChange && ['Proposed rate', row.requestedRate == null ? '' : `${fmtINR(row.requestedRate)}${row.newUnit || row.unit ? ` / ${row.newUnit || row.unit}` : ''}`],
        diff != null && ['Difference', `${diff >= 0 ? '+' : '−'}${fmtINR(Math.abs(diff))}`],
        unitChange && ['Existing unit', row.oldUnit], unitChange && ['Proposed unit', row.newUnit || row.unit],
      ].filter(Boolean),
    };
  }
  if (row.source === 'PO') {
    const p = po.data?.data;
    return {
      loading: po.isFetching && !p, po: p, doc: null,
      rows: p ? [
        ['PO number', p.poNumber || p.draftNumber], ['Items', (p.items || []).length ? String((p.items || []).length) : ''],
        ['Payment terms', p.paymentTerms], ['Expected delivery', p.expectedDeliveryDate ? fmtDate(p.expectedDeliveryDate) : ''],
        ['Grand total', p.grandTotal != null ? fmtINR(p.grandTotal) : ''],
      ] : [],
      lines: p?.items || [],
    };
  }
  if (row.documentType === 'VOUCHER') {
    const v = voucher.data?.data;
    if (!v) return { loading: voucher.isFetching, rows: [] };
    const expense = v.voucherType === 'EXPENSE';
    const direct = v.voucherType === 'DIRECT_PURCHASE';
    return {
      loading: false,
      rows: [
        direct && ['Voucher type', 'Direct Purchase'],
        expense && ['Expense type', expenseTypeMeta(expenseTypeOf(v)).label],
        ['Invoice number', expense ? v.expenseInvoiceNo : join(v.invoiceNumber, v.invoiceDate ? fmtDate(v.invoiceDate) : '')],
        ['PO / GRN', join(v.poNumber, v.grnNumbers)],
        !expense && !direct && ['Invoice amount', v.invoiceAmount != null ? fmtINR(v.invoiceAmount) : ''],
        !expense && !direct && Number(v.roundOffAmount) !== 0 && v.roundOffAmount != null && ['Round off (incl.)', fmtAdjustment(v.roundOffAmount)],
        !expense && !direct && Number(v.advancePaid) > 0 && ['Advance adjusted', fmtINR(v.advancePaid)],
        !expense && !direct && Number(v.debitNoteAmount) > 0 && ['Debit note', fmtINR(v.debitNoteAmount)],
        ['Paid', v.paidAmount != null ? fmtINR(v.paidAmount) : ''], ['Balance', v.balanceAmount != null ? fmtINR(v.balanceAmount) : ''],
        ['Payment terms / due', join(v.paymentTerms, v.dueDate ? fmtDate(v.dueDate) : '')],
      ].filter(Boolean),
      tally: v.tallyEntryStatus,
    };
  }
  if (row.documentType === 'GRN') {
    const g = grn.data?.data;
    if (!g) return { loading: grn.isFetching, rows: [] };
    const items = (g.items || []).filter((it) => Number(it.receivedQty) > 0);
    const received = sumQty(items, 'receivedQty'), accepted = sumQty(items, 'acceptedQty'), rejected = sumQty(items, 'rejectedQty');
    return {
      loading: false,
      rows: [
        ['PO reference', (g.poNumbers?.length ? g.poNumbers : [g.poNumber]).filter(Boolean).join(', ')],
        ['Invoice / challan', g.invoiceNumber],
        received != null && ['Received qty', String(received)],
        accepted != null && ['Accepted qty', String(accepted)],
        rejected != null && ['Rejected qty', String(rejected)],
        ['GRN status', String(g.grnStatus || '').replace(/_/g, ' ')], ['QC status', g.qcStatus],
      ].filter(Boolean),
    };
  }
  if (row.documentType === 'PROFORMA_INVOICE') {
    const p = pi.data?.data;
    if (!p) return { loading: pi.isFetching, rows: [] };
    return {
      loading: false, vendorPiUrl: p.piDocument?.fileUrl, vendorPiTitle: `${p.piNumber} — vendor PI document`,
      rows: [
        ['PO / Indent', join(p.poNumber, p.indentNumber)],
        ['PI approved by', p.approvedBy ? `${p.approvedBy} · ${fmtDate(p.approvedAt)}` : ''],
        ['Advance paid', p.paidAmount != null ? fmtINR(p.paidAmount) : ''], ['Outstanding balance', p.balanceAmount != null ? fmtINR(p.balanceAmount) : ''],
      ].filter(Boolean),
    };
  }
  return { loading: false, rows: [] };
};

/**
 * Right-hand panel of the MD Approval split view: the selected approval's summary,
 * details, documents and its one primary action. Every action goes through the
 * existing approval paths (PurchaseOrderApprovalDialog, the engine's review →
 * sign flow, the Purchase Approval page) — selecting a row never mutates anything.
 * The parent keys this component by row id, so nothing carries over between rows.
 */
const MdApprovalDetailsPanel = ({ row, onExpand, onClose }) => {
  const navigate = useNavigate();
  const isMdUserNow = useSelector((s) => isMdUser(s.auth.user));
  const engine = isEngineRow(row);
  const review = useEngineReview(row, true);
  const extra = useExtraRows(row);
  const [poDialog, setPoDialog] = useState(false);
  const [poPdf, setPoPdf] = useState(false);
  const [vendorPdf, setVendorPdf] = useState(null);

  const status = engine
    ? (review.pending ? 'PENDING' : row.approvalStatus === 'PENDING' ? 'APPROVED' : row.approvalStatus)
    : row.approvalStatus;
  const pending = status === 'PENDING';
  // MD Review & Sign (purchase orders the system approved): its own track, beside the approval status.
  const reviewPending = row.source === 'PO' && row.reviewStatus === 'PENDING_REVIEW';
  const reviewed = row.source === 'PO' && row.reviewStatus === 'REVIEWED';

  // Warning / information banner — per the existing business rules of each approval.
  let banner = null;
  if (engine && row.gatesPayment && pending) {
    banner = { severity: 'warning', icon: TriangleAlert, text: 'Payment on hold until approval.' };
  } else if (engine && row.gatesPayment && !pending && status === 'APPROVED') {
    banner = { severity: 'success', icon: Wallet, text: 'MD approved — payment can be processed.' };
  } else if (engine && !row.gatesPayment && pending) {
    banner = { severity: 'info', icon: ShieldCheck, text: `Recorded for audit only — the ${row.module} workflow is not held back while this is pending.` };
  } else if (row.source === 'RATE_CHANGE' && pending) {
    banner = { severity: 'warning', icon: TriangleAlert, text: 'The PO cannot be approved until this change is decided.' };
  } else if (reviewPending) {
    banner = {
      severity: 'info', icon: ShieldCheck,
      text: 'Approved automatically — no approval is needed from you and nothing is held back. Review & Sign adds your signature, stamp and location.',
    };
  } else if (reviewed) {
    banner = {
      severity: 'success', icon: ShieldCheck,
      text: `Reviewed & signed${row.reviewedByName ? ` by ${row.reviewedByName}` : ''}.${row.releasedBeforeReview ? ' It had already gone to the vendor — that copy is unchanged; the signed PDF is a separate version.' : ''}`,
    };
  } else if (row.source === 'PO' && pending) {
    banner = { severity: 'info', icon: ShieldCheck, text: 'Decided by the PO approvers or the MD. A new-vendor PO needs the MD or the purchase approver.' };
  } else if (row.source === 'VENDOR_INVOICE' && pending) {
    banner = { severity: 'info', icon: ShieldCheck, text: 'Decided by the invoice approvers — shown here for visibility.' };
  }

  // The one primary action (same decision path as before; label per path).
  let primary = null;
  if (pending && row.source === 'PO') {
    primary = { label: 'Review & Approve', icon: ClipboardCheck, testId: 'md-po-approve', onClick: () => setPoDialog(true) };
  } else if (reviewPending && isMdUserNow) {
    // The same review screen, in its sign-only mode: the PO is already approved, so there is nothing to approve or reject.
    primary = { label: 'Review & Sign', icon: FileSignature, testId: 'md-po-review-sign', onClick: () => setPoDialog(true) };
  } else if (pending && engine && isMdUserNow) {
    primary = review.reviewAndApprove
      ? { label: 'Review & Approve', icon: ClipboardCheck, testId: 'md-review-approve', onClick: review.openReview }
      : { label: 'Review & Approve', icon: ClipboardCheck, testId: 'md-approve', onClick: () => review.setSignOpen(true) };
  } else if (pending && row.source === 'RATE_CHANGE') {
    primary = { label: 'Review & Decide', icon: ExternalLink, testId: 'md-row-decide', onClick: () => navigate(row.detailPath) };
  }

  const pdfUrl = engine ? review.pdfUrl : null;
  const poRecord = extra.po;
  const docLabel = DOC_LABEL[row.phase];
  const decidedLabel = status === 'REJECTED' ? 'Rejected by' : 'Approved by';
  const signedBy = engine && review.signed && (review.approval?.signedByName || row.signedByName)
    ? `${review.approval?.signedByName || row.signedByName} · ${fmtDate(review.approval?.signedAt || row.signedAt)}` : '';
  const decidedBy = signedBy || (row.decidedByName ? `${row.decidedByName}${row.decidedAt ? ` · ${stamp(row.decidedAt)}` : ''}` : '');

  return (
    <Box data-testid="md-details-panel" data-row-id={row._id} data-phase={row.phase} sx={{ display: 'flex', flexDirection: 'column', flex: 1, height: '100%', minHeight: 0 }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 2, py: 1, borderBottom: `1px solid ${PFMS.line}` }}>
        <Box sx={{ color: '#1d4ed8', display: 'flex' }}><FileText size={22} /></Box>
        <Typography component="h2" sx={{ flex: 1, fontSize: '1.05rem', fontWeight: 800, color: PFMS.ink }} data-testid="md-details-title">
          {DETAILS_TITLE[row.phase] || 'Approval Details'}
        </Typography>
        <Tooltip title="Expand details">
          <IconButton size="small" onClick={onExpand} aria-label="Expand details" data-testid="md-details-expand"
            sx={{ border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
            <Maximize2 size={16} />
          </IconButton>
        </Tooltip>
        {onClose && (
          <IconButton size="small" onClick={onClose} aria-label="Close details" data-testid="md-details-close"><X size={18} /></IconButton>
        )}
      </Box>

      {/* Scrollable body */}
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, pb: 1 }} data-testid="md-details-scroll">
        {/* Vendor & amount */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.25, flexWrap: 'wrap' }}>
          <Box sx={{ minWidth: 0, flex: '1 1 160px', pr: 2, borderRight: { sm: `1px solid ${PFMS.line}` } }}>
            <Typography sx={{ fontSize: '1.05rem', fontWeight: 800, color: PFMS.ink, lineHeight: 1.25, wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} data-testid="md-details-vendor">
              {row.vendorName || '—'}
            </Typography>
            <Typography sx={{ fontSize: '0.86rem', color: PFMS.sub, wordBreak: 'break-all' }} data-testid="md-details-ref">{row.documentNumber || '—'}</Typography>
          </Box>
          <Box sx={{ flex: '0 1 auto' }}>
            <Typography sx={{ fontSize: '0.78rem', color: PFMS.sub }}>{AMOUNT_LABEL[row.phase] || 'Amount'}</Typography>
            <Typography sx={{ fontSize: '1.4rem', fontWeight: 800, color: '#1d4ed8', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-all' }} data-testid="md-details-amount">
              {fmtINR(row.amount)}
            </Typography>
          </Box>
          <Box sx={{ ml: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.5 }}>
            <MdViewStatusChip status={status} />
            {row.reviewStatus && <MdReviewStatusChip status={row.reviewStatus} />}
          </Box>
        </Box>

        {banner && (
          <Alert severity={banner.severity} icon={<banner.icon size={18} />} data-testid="md-details-banner"
            sx={{ borderRadius: '8px', py: 0, fontWeight: 600, fontSize: '0.82rem', alignItems: 'center', '& .MuiAlert-message': { py: 0.6 }, '& .MuiAlert-icon': { py: 0.75 } }}>
            {banner.text}
          </Alert>
        )}

        {/* Label : value list */}
        <Box sx={{ mt: 1 }} data-testid="md-details-rows">
          <InfoRow label={DATE_LABEL[row.phase] ? DATE_LABEL[row.phase].replace(/^./, (c) => c.toUpperCase()) : 'Date'} value={fmtDate(row.documentDate || row.requestedAt)} />
          <InfoRow label="Requested by" value={join(row.requestedByName, stamp(row.requestedAt))} />
          {extra.loading ? (
            <Box sx={{ py: 1 }}><Skeleton height={22} /><Skeleton height={22} /><Skeleton height={22} /></Box>
          ) : extra.rows.map(([label, value]) => <InfoRow key={label} label={label} value={value} />)}
          {extra.tally && (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(96px, 38%) 12px minmax(0, 1fr)', alignItems: 'center', py: 0.75, borderBottom: `1px solid ${PFMS.lineSoft}` }}>
              <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>Tally status</Typography>
              <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>:</Typography>
              <Box><StatusChip status={extra.tally} /></Box>
            </Box>
          )}
          <InfoRow label="Workflow status" value={row.workflowLabel} />
          {reviewPending && <InfoRow label="MD review" value="Pending — approved automatically" />}
          {reviewed && <InfoRow label="MD review" value={join(`Reviewed & signed${row.reviewedByName ? ` by ${row.reviewedByName}` : ''}`, stamp(row.reviewedAt))} />}
          {!pending && <InfoRow label={decidedLabel} value={decidedBy} />}
          {!pending && <InfoRow label="Remarks" value={row.decisionRemarks} strong={false} />}
        </Box>
        {extra.lines?.length > 0 && (
          <Box sx={{ mt: 1.5, border: `1px solid ${PFMS.line}`, borderRadius: '8px', overflow: 'hidden' }} data-testid="md-details-lines">
            {extra.lines.map((it, i) => (
              <Box key={it._id || i} sx={{ display: 'flex', gap: 1, px: 1.25, py: 0.75, borderTop: i ? `1px solid ${PFMS.lineSoft}` : 0, fontSize: '0.78rem' }}>
                <Box sx={{ flex: 1, minWidth: 0, fontWeight: 600, wordBreak: 'break-word' }}>{it.itemName || it.skuCode || '—'}</Box>
                <Box sx={{ color: PFMS.sub, whiteSpace: 'nowrap' }}>{it.quantity} {it.unit} × {fmtINR(it.rate)}</Box>
                <Box sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtINR(it.totalAmount)}</Box>
              </Box>
            ))}
          </Box>
        )}

        {/* Documents */}
        {docLabel && (
          <Box sx={{ mt: 1.25, display: 'flex', flexDirection: 'column', gap: 0.75 }} data-testid="md-details-documents">
            <DocRow label={row.source === 'PO' && row.releasedBeforeReview ? `${docLabel} (as released to the vendor)` : docLabel}
              disabled={row.source === 'PO' ? !poRecord?.poPdfUrl : !pdfUrl}
              missing={row.source === 'PO' ? (poRecord ? `PDF opens in ${reviewPending ? 'Review & Sign' : 'Review & Approve'}` : '') : (review.apLoading ? '' : 'No PDF yet')}
              onView={() => {
                if (row.source === 'PO') setPoPdf(true);
                else review.setPdf({ url: pdfUrl, title: `${row.documentNumber}${review.signed ? ' — signed' : ''}` });
              }} />
            {reviewed && row.reviewedPdfUrl && (
              <DocRow label={row.releasedBeforeReview ? 'MD-reviewed PDF (signed · separate version)' : 'MD-reviewed PDF (signed)'}
                onView={() => setVendorPdf({ url: resolveFileUrl(row.reviewedPdfUrl), title: `${row.documentNumber} — MD reviewed & signed` })} />
            )}
            {extra.vendorPiUrl && (
              <DocRow label="Vendor PI document" onView={() => setVendorPdf({ url: extra.vendorPiUrl, title: extra.vendorPiTitle })} />
            )}
          </Box>
        )}
      </Box>

      {/* Actions */}
      <Box sx={{ px: 2, py: 1.25, flexShrink: 0, borderTop: `1px solid ${PFMS.lineSoft}`, display: 'flex', alignItems: 'center', gap: 1 }}>
        {primary && (
          <Button variant="contained" size="medium" startIcon={review.approving ? <CircularProgress size={18} color="inherit" /> : <primary.icon size={18} />}
            disabled={review.approving} data-testid={primary.testId} onClick={primary.onClick}
            sx={{ bgcolor: TEAL, backgroundImage: 'none', boxShadow: 'none', '&:hover': { bgcolor: '#115e59', backgroundImage: 'none', boxShadow: 'none' }, minHeight: 42, flex: 1, fontWeight: 800, fontSize: '0.95rem', textTransform: 'none', borderRadius: '8px' }}>
            {primary.label}
          </Button>
        )}
        {primary ? (
          <Tooltip title="Open full document">
            <IconButton onClick={() => navigate(row.detailPath)} aria-label="Open full document" data-testid="md-open-record"
              sx={{ width: 42, height: 42, border: `1px solid ${PFMS.line}`, borderRadius: '8px', color: '#1d4ed8' }}>
              <ExternalLink size={18} />
            </IconButton>
          </Tooltip>
        ) : (
          <Button fullWidth variant="outlined" startIcon={<ExternalLink size={16} />} onClick={() => navigate(row.detailPath)}
            data-testid="md-open-record" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }}>
            Open full document
          </Button>
        )}
      </Box>

      {engine && <EngineReviewDialogs row={row} review={review} />}
      {row.source === 'PO' && (
        <>
          <PurchaseOrderApprovalDialog open={poDialog} po={{ _id: row.documentId }} mode={reviewPending ? 'review' : 'approve'} onClose={() => setPoDialog(false)} />
          <PurchaseOrderPdfPreview open={poPdf} po={poRecord} onClose={() => setPoPdf(false)} />
        </>
      )}
      <PdfViewerModal open={Boolean(vendorPdf)} url={vendorPdf?.url} title={vendorPdf?.title} onClose={() => setVendorPdf(null)} />
    </Box>
  );
};

const DocRow = ({ label, onView, disabled, missing }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, py: 0.6, border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
    <Box sx={{ color: '#dc2626', display: 'flex' }}>{disabled ? <FileX2 size={22} color={PFMS.faint} /> : <FileText size={22} />}</Box>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography sx={{ fontSize: '0.92rem', fontWeight: 600, color: PFMS.ink }}>{label}</Typography>
      {disabled && missing && <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }}>{missing}</Typography>}
    </Box>
    <Button size="small" variant="outlined" startIcon={<Eye size={15} />} disabled={disabled} onClick={onView}
      aria-label={`View ${label}`} sx={{ textTransform: 'none', fontWeight: 700 }}>
      View
    </Button>
  </Box>
);

export default MdApprovalDetailsPanel;
