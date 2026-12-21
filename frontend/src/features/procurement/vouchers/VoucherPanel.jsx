import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import { useSelector } from 'react-redux';
import {
  Box, Typography, Button, CircularProgress, Chip, Link,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField,
  Table, TableHead, TableBody, TableRow, TableCell,
} from '@mui/material';
import {
  ArrowLeft, Pencil, Send, Ban, Banknote, Building2, FileText, ReceiptText,
  FileSpreadsheet, Wallet, Info, Download, Eye, ArrowRight, PenTool,
} from 'lucide-react';
import { alpha } from '@mui/material/styles';
import { useSnackbar } from 'notistack';
import {
  useGetVoucherByIdQuery,
  usePostVoucherMutation,
  useCancelVoucherMutation,
  useGenerateVoucherPdfMutation,
  useGetTallyEntriesByVoucherQuery,
  useGetFinalPaymentsByVoucherQuery,
} from '../../../store/api/procurementApi';
import { VoucherStatusChip, VoucherTypeChip, fmtINR, fmtDate, expenseTypeOf, expenseTypeMeta } from './voucherMeta';
import { fmtAdjustment } from '../vendor-invoices/invoiceRoundOff';
import { resolveFileUrl } from '../../../utils/fileUrl';
import StatusChip from '../components/StatusChip';
import { PFMS } from '../pfmsTheme';
import VoucherFormDialog from './VoucherFormDialog';
import VoucherPdfPreview from './VoucherPdfPreview';
import TallyEntryFormDialog from '../tally-entry/TallyEntryFormDialog';
import { TallyStatusChip, CHECKLIST_TOTAL, checklistProgress } from '../tally-entry/tallyMeta';
import FinalPaymentFormDialog from '../final-payments/FinalPaymentFormDialog';
import { PaymentStatusChip } from '../final-payments/paymentMeta';
import NextStepBanner from '../components/NextStepBanner';
import MdApprovalCard from '../approvals/MdApprovalCard';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep, useGoToPfmsStep } from '../components/usePfmsViewingStep';

const scrollToId = (elId) => document.getElementById(elId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

// ── Same spacing/typography scale as the other Purchase FMS detail pages. ──
const SECTION_GAP = 2;

const Field = ({ label, value, sx }) => (
  <Box sx={{ minWidth: 0, ...sx }}>
    <Typography sx={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: PFMS.sub, mb: 0.4 }}>{label}</Typography>
    {/* div, not p: several values are chips */}
    <Typography component="div" sx={{ fontSize: '0.86rem', fontWeight: 600, color: PFMS.ink, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{value ?? '—'}</Typography>
  </Box>
);

// Explicit column counts per breakpoint (not auto-fill, which leaves a lone
// field on its own row): 2 in a half-width card, more when full width.
const FieldGrid = ({ cols, children }) => (
  <Box sx={{
    display: 'grid', gap: 2,
    gridTemplateColumns: Object.fromEntries(Object.entries(cols).map(([bp, n]) => [bp, `repeat(${n}, minmax(0, 1fr))`])),
  }}>
    {children}
  </Box>
);
const HALF_CARD_COLS = { xs: 2, md: 4, lg: 2, xl: 4 };
const FULL_ROW = { gridColumn: '1 / -1' };

// The MD approval area inside the details card: drawn like a details
// section, but hidden while the approval card renders nothing (:empty).
const MD_SECTION_SX = {
  mt: 2, pt: 1.75, borderTop: `1px dashed ${PFMS.line}`, minWidth: 0,
  '&:empty': { display: 'none' },
  '& > .MuiPaper-root': { border: 'none', boxShadow: 'none', p: 0, m: 0, bgcolor: 'transparent', borderRadius: 0 },
};
// Embedded (inside the Vendor Invoice details card / an FMS task dialog): the
// voucher's own details card is drawn flat — no card inside a card.
const EMBEDDED_FLAT_SX = {
  '& [data-testid="voucher-details-card"]': { border: 'none', p: 0, bgcolor: 'transparent', borderRadius: 0 },
};

/**
 * All Voucher (Step 1.11) business logic and UI, as a standalone panel.
 * Shared by the standalone `/procurement/vouchers/:id` route (VoucherDetail)
 * and the embedded "Payment Voucher" section on the Vendor Invoice detail
 * page — one implementation, so the two surfaces can never drift apart.
 *
 * `embedded` trims only navigation chrome that would be redundant inside
 * another page (back button, the invoice-detail stepper already shown by the
 * host page, and the "View Invoice" link back to the page the user is
 * already on). All voucher actions, lifecycle state and cards are identical
 * in both contexts — only valid-for-current-status actions are ever shown,
 * same as before this component existed.
 */
const VoucherPanel = ({
  voucherId,
  embedded = false,
  showBackButton = !embedded,
  // Kept for callers; the step progress now lives in the Activity history.
  // eslint-disable-next-line no-unused-vars
  showWorkflowStepper = !embedded,
  showInvoiceLink = !embedded,
  backTo = '/purchase-fms/payment-vouchers',
  notFoundMessage = 'Voucher not found',
  // Where the Next Step card goes when this panel sits inside another page
  // (Vendor Invoice): a sticky slot at the bottom of THAT page, so the card
  // stays pinned to the screen bottom there too. Without a slot the card is
  // rendered here, as before. `stickyNextStep={false}` keeps it in place
  // (used when the host page shows its own Next Step card).
  nextStepSlot = null,
  stickyNextStep = true,
}) => {
  const navigate = useNavigate();
  const goBack = useSmartBack(backTo);
  const { enqueueSnackbar } = useSnackbar();
  const { data, isLoading } = useGetVoucherByIdQuery(voucherId, { skip: !voucherId });
  const v = data?.data;
  const isMd = useSelector((s) => s.auth.isRoot);

  const [formOpen, setFormOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);
  const [previewVoucher, setPreviewVoucher] = useState(null);
  // Set when the MD opened the PDF via "Review & Sign": the preview's Sign
  // button calls it (opens the MD Approval card's sign dialog).
  const [previewSign, setPreviewSign] = useState(null);

  const [postVoucher, { isLoading: posting }] = usePostVoucherMutation();
  const [cancelVoucher, { isLoading: cancelling }] = useCancelVoucherMutation();
  const [generatePdf, { isLoading: pdfLoading }] = useGenerateVoucherPdfMutation();

  const [cancelRemarks, setCancelRemarks] = useState('');

  const [tallyFormOpen, setTallyFormOpen] = useState(false);
  const [paymentFormOpen, setPaymentFormOpen] = useState(false);

  const posted = v && ['POSTED', 'PARTIALLY_PAID', 'FULLY_PAID', 'SHORT_CLOSED'].includes(v.voucherStatus);
  const { data: tallyRes } = useGetTallyEntriesByVoucherQuery(voucherId, { skip: !posted });
  const tallyEntry = (tallyRes?.data || [])[0] || null;
  const tallyCompleted = v?.tallyEntryStatus === 'COMPLETED';
  const { data: payRes } = useGetFinalPaymentsByVoucherQuery(voucherId, { skip: !tallyCompleted });
  const payments = (payRes?.data || []).filter((x) => x.paymentStatus !== 'CANCELLED');
  const totalPaid = payments.reduce((s, x) => s + Number(x.paidAmount || 0), 0);
  const lastPayment = payments[0] || null;
  // Step 1.11 — the voucher. Its Tally (1.12) and Final Payment (1.13) parts
  // show only when the page is opened on those steps (?step=1.12 / 1.13);
  // embedded (Vendor Invoice page) it is always 1.11.
  const viewStep = usePfmsViewingStep(embedded ? [11, 11] : [11, 13], 11);
  const goToStep = useGoToPfmsStep();
  // The MD approval card is on 1.11 (and 1.13, which waits for it).
  const goToMdApproval = () => (viewStep === 12 ? goToStep(11, 'voucher-md-approval') : scrollToId('voucher-md-approval'));
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');

  if (!voucherId) return null;

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress /></Box>;
  if (!v) {
    return (
      <Box sx={{ p: embedded ? 2 : 4, textAlign: 'center' }}>
        <Typography variant="h6">{notFoundMessage}</Typography>
        {showBackButton && <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate(backTo)}>Back to list</Button>}
      </Box>
    );
  }

  const isDraft = v.voucherStatus === 'DRAFT';
  const isExpense = v.voucherType === 'EXPENSE';
  const isDirect = v.voucherType === 'DIRECT_PURCHASE';
  // MD-signed vouchers are locked — editing/cancelling/posting is blocked here
  // (mirrors the backend guard in voucher.service.js).
  const isLocked = v.approvalStatus === 'MD_APPROVED';

  const doDownloadPdf = async () => {
    try {
      const url = (await generatePdf({ id: v._id }).unwrap())?.data?.voucherPdfUrl;
      if (url) window.open(resolveFileUrl(url), '_blank', 'noopener');
      else enqueueSnackbar('PDF not available', { variant: 'warning' });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to generate PDF', { variant: 'error' }); }
  };

  // Preview must work before MD signature too. The voucher's own `voucherPdfUrl`
  // is only populated once a PDF has actually been generated (via Download, or
  // by the MD-signing step) — an unsigned voucher previewed for the first time
  // would otherwise show "not available", which looks like preview requires a
  // signature. Generating first (same call Download makes) fixes that; the
  // backend's generatePdf is safe to call pre-signature — it never signs, never
  // changes approval/financial state, and for an already MD-approved voucher it
  // just returns the existing signed PDF untouched instead of re-rendering it.
  // `opts.onSign` — opened from the MD Approval card's "Review & Sign": the
  // preview then carries a Sign Document button (a plain click passes an event).
  const doPreviewPdf = async (opts) => {
    const onSign = typeof opts?.onSign === 'function' ? opts.onSign : null;
    try {
      const res = await generatePdf({ id: v._id }).unwrap();
      setPreviewVoucher({
        ...v,
        voucherPdfUrl: res?.data?.voucherPdfUrl || v.voucherPdfUrl,
        voucherPdfFileName: res?.data?.voucherPdfFileName || v.voucherPdfFileName,
      });
      setPreviewSign(() => onSign); // a function in state needs the updater form
      setPdfPreviewOpen(true);
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to generate PDF', { variant: 'error' }); }
  };

  // Step 1.11 = passing / approval only (no payment). Moves DRAFT → POSTED so the
  // Tally Entry can be raised; payment is recorded later in Step 1.13.
  const doApprove = async () => {
    try {
      await postVoucher({ id: v._id }).unwrap();
      enqueueSnackbar('Voucher posted — pending final payment', { variant: 'success' });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to post voucher', { variant: 'error' }); }
  };

  const doCancel = async () => {
    try {
      await cancelVoucher({ id: v._id, remarks: cancelRemarks.trim() || undefined }).unwrap();
      enqueueSnackbar('Voucher cancelled', { variant: 'info' });
      setCancelOpen(false);
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const mdRequired = posted && v.approvalStatus === 'READY_FOR_MD_APPROVAL';
  // MD approval never holds the Tally Entry back — it gates the Final Payment
  // only, and requires EXACTLY approvalStatus === 'MD_APPROVED' there. This
  // must match the backend's own hard gate (finalPayment.service.js create())
  // and the Final Payment card's disabled check further down. NOT_REQUIRED is
  // NOT a stand-in for MD_APPROVED (see approvalSetupStuck below).
  const mdCleared = v.approvalStatus === 'MD_APPROVED';
  // post() always calls the approval engine's ensureReady() to move a voucher
  // from its NOT_REQUIRED default to READY_FOR_MD_APPROVAL. That call builds
  // and stores the unsigned approval PDF, and is deliberately non-fatal — if
  // it throws (e.g. a PDF-generation or file-storage failure), posting still
  // succeeds but approvalStatus is left stuck at NOT_REQUIRED forever, with
  // no automatic retry. The MD Approval card has nothing to show in this
  // state (no DocumentApproval row exists yet to sign), so without this
  // branch the voucher would silently show no next step at all.
  const approvalSetupStuck = posted && v.approvalStatus === 'NOT_REQUIRED';
  const nextStep = (() => {
    if (v.voucherStatus === 'CANCELLED') return null;
    if (isDraft && !isLocked) {
      return { tone: 'info', title: 'Next: review and post this voucher',
        desc: 'Check the amounts, then post. Posting passes the voucher for MD approval and enables the Tally Entry — no payment is recorded here.',
        primary: { label: 'Review & Post Voucher', icon: <Send size={16} />, onClick: doApprove, loading: posting },
        secondary: { label: 'Edit', onClick: () => setFormOpen(true) } };
    }
    // MD approval is tracked on its own and does not hold the Tally Entry back.
    if (posted && !tallyEntry) {
      return { tone: 'success', title: 'Next: record the Tally Entry (Step 1.12)',
        desc: mdCleared ? 'MD approved. Record the purchase entry in Tally to enable Final Payment.'
          : 'MD approval is tracked separately and does not hold the Tally Entry back — only the Final Payment waits for it.',
        primary: { label: 'Create Tally Entry', icon: <FileSpreadsheet size={16} />, onClick: () => setTallyFormOpen(true) },
        ...(mdRequired ? { secondary: { label: 'Go to MD Approval', onClick: goToMdApproval } } : {}) };
    }
    if (tallyEntry && tallyEntry.tallyEntryStatus === 'PENDING') {
      return { tone: 'info', title: 'Tally Entry raised — complete it to enable Final Payment',
        desc: 'Finish the Tally Entry checklist on its own page.',
        primary: { label: 'View Tally Entry', icon: <FileSpreadsheet size={16} />, onClick: () => navigate(`/procurement/tally-entries/${tallyEntry._id}`) } };
    }
    if (tallyCompleted && Number(v.balanceAmount) > 0 && approvalSetupStuck) {
      return { tone: 'error', title: 'MD approval could not be prepared for this voucher',
        desc: 'The voucher posted successfully, but setting it up for MD approval failed (likely while generating its approval PDF). Final Payment needs MD approval, so it cannot be made until this is resolved — contact an administrator.' };
    }
    if (tallyCompleted && Number(v.balanceAmount) > 0 && !mdCleared) {
      return { tone: 'warn', title: 'Tally complete — payment waits for MD approval',
        desc: `Final Payment (1.13) is the one step that needs the Managing Director's approval. Balance of ${fmtINR(v.balanceAmount)} is pending.`,
        primary: { label: 'Go to MD Approval', icon: <ArrowRight size={16} />, onClick: goToMdApproval } };
    }
    if (tallyCompleted && Number(v.balanceAmount) > 0) {
      return { tone: 'success', title: 'Tally complete — next: record the Final Payment (Step 1.13)',
        desc: `Balance of ${fmtINR(v.balanceAmount)} is pending.`,
        primary: { label: 'Make Payment', icon: <Wallet size={16} />, onClick: () => setPaymentFormOpen(true) } };
    }
    if (['FULLY_PAID', 'SHORT_CLOSED'].includes(v.voucherStatus)) {
      return { tone: 'success', title: 'Workflow complete — voucher fully settled',
        desc: 'No further action is needed for this voucher.' };
    }
    return null;
  })();

  // Paid / Balance — tiles in the Financials group (they were the totals band).
  const paidTile = { label: 'Paid', value: <Box component="span" sx={{ color: '#16a34a' }}>{fmtINR(v.paidAmount)}</Box> };
  const balanceTile = { label: 'Balance', value: <Box component="span" sx={{ color: v.balanceAmount > 0 ? '#b45309' : '#16a34a' }}>{fmtINR(v.balanceAmount)}</Box> };
  const invoiceFileButton = v.invoiceDocument?.fileUrl ? (
    <Button size="small" variant="outlined" startIcon={<FileText size={15} />} href={resolveFileUrl(v.invoiceDocument.fileUrl)} target="_blank" rel="noopener">View Invoice File</Button>
  ) : null;

  return (
    <Box>
      {/* Header — number, type + status pills, the step being viewed (on its
          own page), and every voucher action. Embedded (Vendor Invoice page,
          FMS task) it has no back button and no "viewing Step" — the host
          page already says where the user is. */}
      <PfmsDetailHeader
        onBack={showBackButton ? goBack : undefined}
        icon={<Banknote size={20} />}
        title={v.voucherNumber}
        subject={isExpense ? (v.partyName || v.vendorName || '—') : (v.vendorName || '—')}
        step={embedded ? undefined : viewStep}
        chips={(
          <>
            <VoucherTypeChip type={v.voucherType} />
            <VoucherStatusChip status={v.voucherStatus} />
          </>
        )}
        actions={(
          <>
            <Button variant="outlined" startIcon={pdfLoading ? <CircularProgress size={16} /> : <Eye size={16} />} onClick={doPreviewPdf} disabled={pdfLoading}>{isLocked ? 'View Signed PDF' : 'Preview PDF'}</Button>
            <Button variant="outlined" startIcon={pdfLoading ? <CircularProgress size={16} /> : <Download size={16} />} onClick={doDownloadPdf} disabled={pdfLoading}>Download PDF</Button>
            {showInvoiceLink && v.invoiceId && <Button variant="outlined" startIcon={<ReceiptText size={16} />} onClick={() => navigate(`/procurement/vendor-invoices/${v.invoiceId}`)}>View Invoice</Button>}
            {isDraft && !isLocked && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {isDraft && !isLocked && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={() => setCancelOpen(true)}>Cancel</Button>}
            {/* The voucher's later steps have their own pages. */}
            {tallyEntry && <Button variant="outlined" startIcon={<FileSpreadsheet size={16} />} onClick={() => navigate(`/procurement/tally-entries/${tallyEntry._id}`)} data-testid="voucher-view-tally">Tally Entry (1.12)</Button>}
            {payments.length > 0 && <Button variant="outlined" startIcon={<Wallet size={16} />} onClick={() => navigate(`/procurement/final-payments/${lastPayment._id}`)} data-testid="voucher-view-payments">Payments (1.13)</Button>}
            {isDraft && !isLocked && <Button variant="contained" color="success" startIcon={posting ? <CircularProgress size={16} color="inherit" /> : <Send size={16} />} onClick={doApprove} disabled={posting}>Review & Post Voucher</Button>}
          </>
        )}
      />

      {/* Only two cards (client request): Voucher details → Activity history.
          Purchased items, MD approval, Tally (1.12) and Final Payment (1.13)
          are sections of the details card. Embedded (Vendor Invoice page /
          FMS task) the details are drawn flat and there is no history here —
          the host page's history already runs up to Step 1.11. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP, ...(embedded ? EMBEDDED_FLAT_SX : {}) }}>
        <PfmsDetailsCard
          icon={<Building2 size={18} />}
          title="Voucher details"
          testId="voucher-details-card"
          sections={[{
            key: 'voucher',
            groups: [
              {
                key: 'voucher', label: 'Voucher', tone: 'blue', tiles: [
                  { label: 'Status', value: <VoucherStatusChip status={v.voucherStatus} /> },
                  { label: 'Voucher Date', value: fmtDate(v.voucherDate) },
                  {
                    label: 'Payment Status',
                    value: v.finalPaymentStatus && v.finalPaymentStatus !== 'PENDING'
                      ? <PaymentStatusChip status={v.finalPaymentStatus} />
                      : <StatusChip status="PENDING" label="Pending Final Payment" />,
                  },
                  ...(v.remarks ? [{ label: 'Remarks', value: v.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'linkage', label: isExpense ? 'Expense & party' : isDirect ? 'Vendor & invoice' : 'Vendor & linkage', tone: 'teal',
                tiles: isDirect ? [
                  // No Indent / PO / GRN rows: none exist for a direct purchase.
                  { label: 'Type', value: <Chip size="small" label="Direct Purchase — no Indent / PO / GRN" sx={{ fontWeight: 700, maxWidth: '100%' }} data-testid="voucher-direct-purchase" />, wide: true },
                  { label: 'Vendor', value: v.vendorName || '—' },
                  { label: 'Vendor Invoice No', value: v.invoiceNumber || '—' },
                  { label: 'Invoice Date', value: fmtDate(v.invoiceDate) },
                  { label: 'Payment Terms', value: v.paymentTerms || '—' },
                  { label: 'Due Date', value: fmtDate(v.dueDate) },
                  { label: 'Stock', value: 'Not posted (financial voucher)', wide: true },
                  ...(v.invoiceDocument?.fileUrl ? [{ label: 'Invoice File', value: invoiceFileButton }] : []),
                ] : isExpense ? [
                  { label: 'Expense Type', value: <Chip size="small" label={expenseTypeMeta(expenseTypeOf(v)).label} sx={{ fontWeight: 700, maxWidth: '100%' }} data-testid="voucher-expense-type" />, wide: true },
                  ...(expenseTypeOf(v) === 'AGAINST_PO' ? [{
                    label: 'Purchase Order',
                    value: v.poId
                      ? <Link component="button" type="button" onClick={() => navigate(`/procurement/purchase-orders/${v.poId}`)} sx={{ fontWeight: 700 }}>{v.poNumber || '—'}</Link>
                      : (v.poNumber || '—'),
                  }] : []),
                  ...(expenseTypeOf(v) === 'AGAINST_GRN' ? [{
                    label: 'GRN',
                    value: v.grnId
                      ? <Link component="button" type="button" onClick={() => navigate(`/procurement/grns/${v.grnId}`)} sx={{ fontWeight: 700 }}>{(v.grnNumbers || []).join(', ') || '—'}</Link>
                      : ((v.grnNumbers || []).join(', ') || '—'),
                  }] : []),
                  { label: 'Party', value: v.partyName || v.vendorName || '—' },
                  ...(v.vendorId ? [{ label: 'Vendor (Master)', value: v.vendorName || '—' }] : []),
                  { label: 'Category', value: v.expenseCategory || '—' },
                  { label: 'Vendor Bill/Invoice No', value: v.expenseInvoiceNo || '—' },
                  { label: 'Bill Date', value: fmtDate(v.expenseInvoiceDate) },
                  { label: 'Payment Terms', value: v.paymentTerms || '—' },
                  { label: 'Due Date', value: fmtDate(v.dueDate) },
                  ...(v.invoiceDocument?.fileUrl ? [{ label: 'Invoice File', value: invoiceFileButton }] : []),
                ] : [
                  { label: 'Vendor', value: v.vendorName || '—' },
                  { label: 'Invoice', value: v.invoiceNumber || '—' },
                  { label: 'PO', value: v.poNumber || '—' },
                  { label: `GRN${(v.grnNumbers || []).length > 1 ? 's' : ''}`, value: (v.grnNumbers || []).join(', ') || '—', wide: true },
                ],
              },
              {
                key: 'financials', label: 'Financials', tone: 'green',
                tiles: isDirect ? [
                  { label: 'Sub Total', value: fmtINR(v.grossAmount) },
                  { label: 'Discount (−)', value: fmtINR(v.discountTotal) },
                  { label: 'Taxable', value: fmtINR(v.taxableAmount) },
                  { label: 'Total Tax', value: fmtINR(v.taxAmount) },
                  { label: 'Grand Total', value: <Box component="span" data-testid="voucher-grand-total">{fmtINR(v.netPayableAmount)}</Box> },
                  paidTile, balanceTile,
                ] : isExpense ? [
                  { label: 'Basic Value', value: fmtINR(v.basicValue) },
                  { label: 'Freight', value: fmtINR(v.freightCharges) },
                  { label: 'Packing & Fwd', value: fmtINR(v.packingForwardingCharges) },
                  { label: 'Other Charges', value: fmtINR(v.otherCharges) },
                  ...(v.gstRatePercent ? [
                    { label: 'Taxable Amount', value: fmtINR(v.taxableAmount) },
                    { label: `GST @ ${v.gstRatePercent}%`, value: fmtINR(v.taxAmount) },
                  ] : [{ label: 'Tax Amount', value: fmtINR(v.taxAmount) }]),
                  { label: 'TCS (+)', value: fmtINR(v.tcsAmount) },
                  { label: 'TDS (−)', value: fmtINR(v.tdsAmount) },
                  { label: 'Advance (−)', value: fmtINR(v.advanceAmount) },
                  paidTile, balanceTile,
                ] : [
                  { label: 'Invoice Amount', value: fmtINR(v.invoiceAmount) },
                  ...(Number(v.roundOffAmount) ? [{ label: 'Round Off (incl.)', value: fmtAdjustment(v.roundOffAmount) }] : []),
                  { label: 'Advance', value: fmtINR(v.advancePaid) },
                  { label: 'Debit Note', value: fmtINR(v.debitNoteAmount) },
                  { label: 'Net Payable', value: fmtINR(v.netPayableAmount) },
                  paidTile, balanceTile,
                ],
              },
            // Only the viewed step (client request).
            ].filter(() => viewStep === 11),
          }]}
        >
          {viewStep === 11 && (
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 1.25, mt: 1.5, borderRadius: '8px', bgcolor: alpha('#1d4ed8', 0.05) }}>
            <Info size={16} color="#1d4ed8" style={{ marginTop: 2, flexShrink: 0 }} />
            <Typography variant="body2" color="text.secondary">
              This step only passes / approves the voucher — no payment is recorded here.
              The actual vendor payment will be recorded in <b>Step 1.13 — Final Payment</b>.
            </Typography>
          </Box>
          )}

        {viewStep === 11 && isDirect && (
          <PfmsDetailsSection icon={<FileText size={16} />} title={`Purchased Items (${(v.items || []).length})`}>
            <Box sx={{ overflowX: 'auto', border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
              <Table size="small" data-testid="voucher-items-table" sx={{ minWidth: 820 }}>
                <TableHead>
                  <TableRow>
                    {['#', 'Item', 'SKU Code', 'Description', 'Qty', 'Unit', 'Rate', 'Discount', 'GST %', 'Tax', 'Line Total'].map((h, i) => (
                      <TableCell key={h} sx={{ fontWeight: 700, fontSize: '0.72rem' }} align={i >= 4 && i !== 5 ? 'right' : 'left'}>{h}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(v.items || []).map((it, i) => (
                    <TableRow key={it._id || i}>
                      <TableCell sx={{ fontSize: '0.8rem' }}>{i + 1}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem', fontWeight: 600 }}>{it.itemName}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }}>{it.skuCode || '—'}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem', overflowWrap: 'anywhere' }}>{it.description || '—'}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }} align="right">{it.quantity}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }}>{it.unit || '—'}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }} align="right">{fmtINR(it.rate)}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }} align="right">{it.discountAmount ? fmtINR(it.discountAmount) : '—'}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }} align="right">{it.gstRate}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem' }} align="right">{fmtINR(it.taxAmount)}</TableCell>
                      <TableCell sx={{ fontSize: '0.8rem', fontWeight: 700 }} align="right">{fmtINR(it.lineTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </PfmsDetailsSection>
        )}

          {/* MD Digital Approval & Signature. :empty — the card renders nothing
              until the voucher is ready for MD approval; don't leave a gap. */}
          {(viewStep === 11 || viewStep === 13) && (
          <Box id="voucher-md-approval" sx={MD_SECTION_SX}>
            <MdApprovalCard
              documentType="VOUCHER"
              documentId={v._id}
              documentTitle={v.voucherNumber}
              isMd={isMd}
              onPreviewPdf={doPreviewPdf}
              skip={v.approvalStatus === 'NOT_REQUIRED'}
              dense
              combinedSign
            />
          </Box>
          )}

        {/* Tally (1.12) / Final Payment (1.13) — each only on its own step
            (their actions are also in the Next Step card on 1.11). */}
        <Box>
          {/* Step 1.12 — Purchase Entry in Tally */}
          {viewStep === 12 && (
          <PfmsDetailsSection icon={<FileSpreadsheet size={16} />} title="Purchase Entry in Tally (1.12)" testId="voucher-tally-section">
            {tallyEntry ? (
              <FieldGrid cols={HALF_CARD_COLS}>
                <Field label="Entry No" value={tallyEntry.entryNumber} />
                <Field label="Status" value={<TallyStatusChip status={tallyEntry.tallyEntryStatus} />} />
                <Field label="Checklist" value={`${checklistProgress(tallyEntry.checklist)}/${CHECKLIST_TOTAL}`} />
                <Field label="Actual Date" value={fmtDate(tallyEntry.actualAt)} />
                <Box sx={FULL_ROW}>
                  <Button size="small" variant="outlined" startIcon={<FileSpreadsheet size={15} />} onClick={() => navigate(`/procurement/tally-entries/${tallyEntry._id}`)}>View Tally Entry</Button>
                </Box>
              </FieldGrid>
            ) : (
              <Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  {!posted ? 'Post the voucher first to enable a Tally Entry.'
                    : 'No Tally Entry yet. Record the purchase entry to enable final payment.'}
                </Typography>
                <Button size="small" variant="contained" startIcon={<FileSpreadsheet size={15} />}
                  disabled={!posted} onClick={() => setTallyFormOpen(true)}>Create Tally Entry</Button>
              </Box>
            )}
          </PfmsDetailsSection>
          )}

          {/* Step 1.13 — Make Payment */}
          {viewStep === 13 && (
          <PfmsDetailsSection icon={<Wallet size={16} />} title="Final Payment (1.13)" testId="voucher-payment-section">
            <FieldGrid cols={HALF_CARD_COLS}>
              <Field label="Payment Status" value={v.finalPaymentStatus && v.finalPaymentStatus !== 'PENDING' ? <PaymentStatusChip status={v.finalPaymentStatus} /> : 'Pending'} />
              <Field label="Paid Amount" value={fmtINR(totalPaid)} />
              <Field label="Pending Amount" value={fmtINR(v.balanceAmount)} />
              <Field label="Last Payment" value={fmtDate(lastPayment?.paymentDate || v.lastPaymentDate)} />
              <Box sx={FULL_ROW}>
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                  <Button size="small" variant="contained" color="success" startIcon={<Wallet size={15} />}
                    disabled={!tallyCompleted || !mdCleared || Number(v.balanceAmount) <= 0} onClick={() => setPaymentFormOpen(true)}>Make Payment</Button>
                  {payments.length > 0 && <Button size="small" variant="outlined" onClick={() => navigate(`/procurement/final-payments/${lastPayment._id}`)}>View Payments</Button>}
                </Box>
                {!tallyCompleted && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Complete the Tally Entry before making payment.</Typography>}
                {tallyCompleted && !mdCleared && Number(v.balanceAmount) > 0 && <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'warning.dark' }}>Payment unlocks once the MD approves this voucher.</Typography>}
              </Box>
            </FieldGrid>
          </PfmsDetailsSection>
          )}
        </Box>

        {/* Opened from an FMS task: that task's context + the way back to
            My FMS Tasks (unchanged component, only in that case; not when
            embedded — the host page handles it). */}
        {fromTask && !embedded ? (
          <PfmsDetailsSection>
            <FmsDoerCard entityType="VOUCHER" entityId={voucherId} />
          </PfmsDetailsSection>
        ) : null}
        </PfmsDetailsCard>

        {!embedded ? (
          <PfmsActivityHistory
            entityType="VOUCHER" taskEntityType="VOUCHER" entityId={v._id} record={v}
            upTo={viewStep}
            viewDone={viewStep === 11 ? !!posted : viewStep === 12 ? (tallyCompleted || undefined) : (['FULLY_PAID', 'SHORT_CLOSED'].includes(v.voucherStatus) || undefined)}
          />
        ) : null}
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      {/* The portal sits in a fragment: MUI Box's children prop-type does not
          accept a bare portal object (dev-only warning). */}
      {nextStepSlot
        ? <>{createPortal(<NextStepBanner step={nextStep} sticky={false} />, nextStepSlot)}</>
        : <NextStepBanner step={nextStep} sticky={stickyNextStep} />}

      <VoucherFormDialog open={formOpen} voucher={v} onClose={() => setFormOpen(false)} />
      <VoucherPdfPreview
        open={pdfPreviewOpen}
        voucher={previewVoucher || v}
        onClose={() => { setPdfPreviewOpen(false); setPreviewVoucher(null); setPreviewSign(null); }}
        action={previewSign && (
          <Button variant="contained" color="success" startIcon={<PenTool size={15} />} data-testid="voucher-preview-sign"
            onClick={() => { const sign = previewSign; setPdfPreviewOpen(false); setPreviewVoucher(null); setPreviewSign(null); sign(); }}>
            Sign Document
          </Button>
        )}
      />
      <TallyEntryFormDialog open={tallyFormOpen} presetVoucher={v} onClose={() => setTallyFormOpen(false)} />
      <FinalPaymentFormDialog open={paymentFormOpen} presetVoucher={v} onClose={() => setPaymentFormOpen(false)} />

      {/* Cancel dialog */}
      <Dialog open={cancelOpen} onClose={() => setCancelOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Cancel Voucher</DialogTitle>
        <DialogContent dividers>
          <TextField fullWidth size="small" multiline minRows={2} label="Reason (optional)" value={cancelRemarks} onChange={(e) => setCancelRemarks(e.target.value)} />
        </DialogContent>
        <DialogActions sx={{ p: 2, gap: 1 }}>
          <Button onClick={() => setCancelOpen(false)} disabled={cancelling}>Back</Button>
          <Button variant="contained" color="error" onClick={doCancel} disabled={cancelling} startIcon={cancelling ? <CircularProgress size={16} color="inherit" /> : <Ban size={16} />}>Cancel Voucher</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default VoucherPanel;
