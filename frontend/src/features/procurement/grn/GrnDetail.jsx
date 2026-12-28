import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import { useSelector } from 'react-redux';
import {
  Box, Typography, Button, CircularProgress, Chip,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
} from '@mui/material';
import {
  ArrowLeft, Pencil, PackageCheck, Ban, Boxes, FileText, ShoppingBag,
  ReceiptText, FileDown, Trash2, Lock,
} from 'lucide-react';
import { usePermissions } from '../../../hooks/usePermission';
import { alpha } from '@mui/material/styles';
import { useSnackbar } from 'notistack';
import {
  useGetGrnByIdQuery,
  useCancelGrnMutation,
  useGetInventoryMovementsByRefQuery,
  useGetIncomingQcsByGrnQuery,
  useGetVendorInvoicesByQcQuery,
} from '../../../store/api/procurementApi';
import { GrnStatusChip, howReceivedLabel, fmtINR, fmtDate, isGrnDraft, isGrnCompleted, grnProofDocsOf } from './grnMeta';
import { lineReceiptType, receiptTypeSummaryLabel } from './grnReceiptType';
import GrnFormDialog from './GrnFormDialog';
import GrnDeleteDialog from './GrnDeleteDialog';
import GrnPdfPreview from './GrnPdfPreview';
import { GrnQcSections } from './GrnQcSection';
import GrnQcStatusChip from './GrnQcStatusChip';
import { inventoryTypeLabel } from './inventoryType';
import { destinationText } from './inventoryDestination';

/** Where a QC-gated line's stock stands (legacy lines have no status). */
const STOCK_STATUS = {
  AWAITING_QC: { label: 'Awaiting QC', color: '#b45309' },
  POSTED: { label: 'Posted', color: '#0f766e' },
  NOT_POSTED: { label: 'Not posted', color: '#64748b' },
};
import { resolveGrnQcStage } from './grnQcStage';
import { pickGrnQc } from '../incoming-qc/qcForm';
import QcProofFiles from '../incoming-qc/QcProofFiles';
import VendorInvoiceFormDialog from '../vendor-invoices/VendorInvoiceFormDialog';
import MarkInvoiceReceivedDialog from './MarkInvoiceReceivedDialog';
import MdApprovalCard from '../approvals/MdApprovalCard';
import { ClipboardCheck, Paperclip } from 'lucide-react';
import NextStepBanner from '../components/NextStepBanner';
import { PFMS, pfmsPageSx, pfmsTableHeadSx } from '../pfmsTheme';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';
import { frozenRule, frozenStockText } from '../../../utils/unitConversion';

// Vertical rhythm between header → details card → history.
const SECTION_GAP = 2;

// The GRN page covers 1.08 (the GRN) and 1.09 (its Incoming QC).
const GRN_RANGE = [8, 9];

// Material Receipt table. Headings may wrap (bottom-aligned so the row stays
// even); numeric columns get a floor so a heading never breaks into a
// one-word-per-line tower, and identifiers (PO, SKU, movement) stay on one
// line. Remarks wraps inside a capped width — as a noWrap cell its full text
// used to set the table's minimum width and squeeze every other column.
// 16 columns: 12px cell padding instead of 16 lets the whole table fit at 1920.
const receiptTableSx = { '& .MuiTableCell-root': { px: 1.5 } };
const headSx = { ...pfmsTableHeadSx, whiteSpace: 'normal', lineHeight: 1.3, verticalAlign: 'bottom' };
const numCellSx = { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const NUM_COLS = [
  ['Ordered', 72], ['Already Received', 88], ['Pending Before GRN', 88], ['Invoice', 72],
  ['Received', 76], ['Short', 64], ['Pending After GRN', 88],
];

const scrollToId = (elId) => document.getElementById(elId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

const GrnDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/grn');
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading } = useGetGrnByIdQuery(id);
  const grn = data?.data;
  const [cancelGrn] = useCancelGrnMutation();
  const isMd = useSelector((s) => s.auth.isRoot);
  const { can } = usePermissions();
  const canDeleteGrn = can('procurement.deleteGrn');
  const canEditGrn = can('procurement.editGrn');

  const isCompleted = grn && isGrnCompleted(grn);
  const proofDocs = grnProofDocsOf(grn);
  const { data: movRes } = useGetInventoryMovementsByRefQuery({ refType: 'GRN', refId: id }, { skip: !isCompleted });
  const movements = movRes?.data || [];
  // The GRN's QC records — the open draft (to resume) or the completed QC. The
  // GRN itself only learns its qcId on completion, so drafts are found here.
  const { data: qcRes } = useGetIncomingQcsByGrnQuery(id, { skip: !isCompleted });
  const qc = pickGrnQc(qcRes?.data || []);
  const qcPassed = qc && ['PASSED', 'PARTIAL'].includes(qc.qcStatus);
  const { data: invByQcRes } = useGetVendorInvoicesByQcQuery(qc?._id, { skip: !qcPassed || !qc?._id });
  const existingInvoice = (invByQcRes?.data || [])[0] || null;

  const [formOpen, setFormOpen] = useState(false);
  // The GRN + QC form opened to enter / finish the Incoming QC (not a correction).
  const [qcFormOpen, setQcFormOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [receivedOpen, setReceivedOpen] = useState(false); // Step 1.10 — mark the vendor invoice as received
  // false = the vendor invoice has not arrived (Step 1.10 pending); true / absent (older GRNs) = nothing holds Bill Passing back.
  const invoiceNotReceived = (typeof grn?.invoiceReceivedEffective === 'boolean' ? grn.invoiceReceivedEffective : grn?.invoiceReceived !== false) === false;

  // Links into the QC (e.g. from the PO page or the QC list) use #qc.
  const { hash } = useLocation();
  const loaded = Boolean(grn);
  useEffect(() => {
    if (hash !== '#qc' || !loaded) return undefined;
    const t = setTimeout(() => scrollToId('grn-qc-section'), 300);
    return () => clearTimeout(t);
  }, [hash, loaded]);
  // The step this page shows: the step list the user came from (?step=), else
  // 1.09 when opened on the QC (#qc) or once the GRN is completed (its QC is
  // pending / done), else 1.08.
  const viewStep = usePfmsViewingStep(GRN_RANGE, hash === '#qc' || isCompleted ? 9 : 8);
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!grn) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">GRN not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/grn')}>Back to list</Button>
      </Box>
    );
  }

  // Draft = editable / deletable / completable. Once completed (receipt final)
  // the GRN is read-only for good — the server enforces the same rule.
  const isDraft = isGrnDraft(grn);
  // MD-signed GRNs are locked — editing/cancelling is blocked here (mirrors the
  // backend guard in grn.service.js) even if grnStatus were somehow still DRAFT.
  const isLocked = grn.approvalStatus === 'MD_APPROVED';
  const handleCancel = async () => {
    try { await cancelGrn({ id: grn._id }).unwrap(); enqueueSnackbar('GRN cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const qcStage = resolveGrnQcStage(grn, qc);
  const nextStep = (() => {
    if (isDraft) {
      return { tone: 'info', title: 'Next action: finish the GRN and its Incoming QC',
        desc: 'Both are entered on one GRN + QC form and completed by one Save; accepted quantities are posted to stock when the QC is completed.',
        primary: { label: 'Open GRN + QC form', icon: <PackageCheck size={16} />, onClick: () => setFormOpen(true) } };
    }
    if (qcStage.key === 'CANCELLED') return null;
    if (qcStage.key === 'QC_DRAFT') {
      return { tone: 'info', title: `QC draft ${qc.qcNumber} saved — finish the inspection below`,
        desc: 'Record accepted / rejected / rework quantities and complete the QC.',
        primary: { label: 'Resume QC', icon: <ClipboardCheck size={16} />, onClick: () => setQcFormOpen(true) } };
    }
    if (qcStage.key === 'QC_READY') {
      return { tone: 'success', title: 'Goods received — next: Incoming QC (section B)',
        desc: grn.approvalStatus === 'MD_APPROVED'
          ? 'Inspect the received material and record the QC result in section B.'
          : 'Inspect the received material and record the QC result in section B. MD approval of this GRN is tracked separately and does not hold the QC back.',
        primary: { label: 'Start QC', icon: <ClipboardCheck size={16} />, onClick: () => setQcFormOpen(true) },
        secondary: grn.poId ? { label: 'View PO', onClick: () => navigate(`/procurement/purchase-orders/${grn.poId}`) } : null };
    }
    if (qcStage.key === 'QC_DONE') {
      // Vendor Invoice pricing (rate/GST) comes from the PO line — a W/O PO GRN
      // has none, so invoicing is not yet supported for it (see
      // vendorInvoiceService.loadAndValidateQcs). Said plainly rather than
      // letting the user open the invoice form and hit a server error.
      if (grn.isWithoutPo) {
        return { tone: 'info', title: 'QC complete — Vendor Invoice is not yet supported for a W/O PO GRN',
          desc: 'Invoice pricing is sourced from the Purchase Order line, and this GRN has none. Contact an administrator if this material still needs to be invoiced.',
          secondary: { label: 'View QC', onClick: () => navigate(`/procurement/incoming-qc/${qc._id}`) } };
      }
      // Preset the invoice creation flow from this QC — same pattern as
      // Incoming QC Detail's own "Create Invoice" entry point, rather than
      // dropping the user onto the generic Vendor Invoices list.
      if (existingInvoice) {
        return { tone: 'success', title: 'Vendor Invoice recorded — track payment & accounting',
          desc: 'Follow it through approval and the payment voucher in Vendor Invoices & Payments.',
          primary: { label: 'View Invoice', icon: <ReceiptText size={16} />, onClick: () => navigate(`/procurement/vendor-invoices/${existingInvoice._id}`) },
          secondary: { label: 'View QC', onClick: () => navigate(`/procurement/incoming-qc/${qc._id}`) } };
      }
      if (invoiceNotReceived) {
        return { tone: 'info', title: 'QC complete — waiting for the vendor invoice (Step 1.10)',
          desc: 'Mark Invoice Received once the vendor’s invoice arrives. Bill Passing (Step 1.11) starts after that — the invoice itself is entered there.',
          primary: { label: 'Mark Invoice Received', icon: <ReceiptText size={16} />, onClick: () => setReceivedOpen(true) },
          secondary: { label: 'View QC', onClick: () => navigate(`/procurement/incoming-qc/${qc._id}`) } };
      }
      return { tone: 'success', title: 'QC complete — next: Bill Passing Voucher (Step 1.11)',
        desc: 'Enter the vendor’s tax invoice for the accepted material — its voucher is prepared from it.',
        primary: { label: 'Create Voucher', icon: <ReceiptText size={16} />, onClick: () => setInvoiceOpen(true) },
        secondary: { label: 'View QC', onClick: () => navigate(`/procurement/incoming-qc/${qc._id}`) } };
    }
    if (qcStage.key === 'QC_DONE_LEGACY') {
      const qcId = grn.qcId;
      return { tone: 'success', title: 'QC complete — next: Bill Passing Voucher (Step 1.11)',
        desc: 'Enter the vendor’s tax invoice to proceed to payment & accounting.',
        primary: { label: 'Go to Vendor Invoices', icon: <ReceiptText size={16} />, onClick: () => navigate('/purchase-fms/vendor-invoices') },
        secondary: qcId ? { label: 'View QC', onClick: () => navigate(`/procurement/incoming-qc/${qcId}`) } : null };
    }
    return null;
  })();

  // Whether the viewed step is finished (for the history's step status):
  // 1.08 once the GRN is completed, 1.09 once its QC is completed.
  const viewDone = viewStep === 9 ? ['QC_DONE', 'QC_DONE_LEGACY'].includes(qcStage.key) : Boolean(isCompleted);

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status pills, the step being viewed, and the GRN's actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<PackageCheck size={20} />}
        title={grn.grnNumber}
        subject={grn.vendorName}
        step={viewStep}
        chips={(
          <>
            {grn.uniqueId && <Chip size="small" variant="outlined" label={grn.uniqueId} sx={{ fontWeight: 700 }} />}
            <GrnStatusChip status={grn.grnStatus} />
            <span data-testid="grn-hero-qc-status"><GrnQcStatusChip stage={qcStage} /></span>
            {isCompleted && (
              <Chip size="small" variant="outlined" icon={<Lock size={13} />} label="Completed · Read-only"
                title="Stock has been posted — this GRN can no longer be edited or deleted"
                sx={{ fontWeight: 700, color: PFMS.sub, borderColor: PFMS.line, '& .MuiChip-icon': { color: PFMS.sub } }} />
            )}
            {grn.isWithoutPo && (
              <Chip size="small" variant="outlined" color="warning" label="Without PO" sx={{ fontWeight: 700 }} />
            )}
          </>
        )}
        actions={(
          <>
            {(grn.poIds?.length ? grn.poIds : (grn.poId ? [grn.poId] : [])).map((pid, i) => (
              <Button key={pid} variant="outlined" startIcon={<ShoppingBag size={16} />} onClick={() => navigate(`/procurement/purchase-orders/${pid}`)}>
                View PO{(grn.poNumbers?.length > 1) ? ` ${grn.poNumbers[i] || ''}` : ''}
              </Button>
            ))}
            {isDraft && !isLocked && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {grn.grnPdfUrl && <Button variant="outlined" startIcon={<FileDown size={16} />} onClick={() => setPdfOpen(true)}>{isLocked ? 'View Signed PDF' : 'GRN PDF'}</Button>}
            {isDraft && !isLocked && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={handleCancel}>Cancel</Button>}
            {isDraft && !isLocked && canDeleteGrn && <Button variant="outlined" color="error" startIcon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>Delete</Button>}
            {/* A completed GRN: corrected / deleted with procurement.editGrn / deleteGrn (MD has both). */}
            {isCompleted && canEditGrn && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit GRN</Button>}
            {(isCompleted || grn.grnStatus === 'CANCELLED') && canDeleteGrn && <Button variant="outlined" color="error" startIcon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>Delete GRN</Button>}
          </>
        )}
      />

      {/* Only two cards (client request): GRN details → Activity history.
          Material receipt, inventory updates, MD approval and the Incoming QC
          (where the QC is done) are sections inside the details card — same
          content, buttons and anchors (#qc → grn-qc-section). */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<FileText size={18} />}
          title="GRN details"
          sections={[{
            key: 'grn',
            groups: [
              {
                key: 'grn', label: 'GRN', tone: 'blue', tiles: [
                  { label: 'GRN Date', value: fmtDate(grn.grnDate) },
                  { label: 'Unique Id', value: grn.uniqueId || '—' },
                  { label: 'Material Receipt Type', value: receiptTypeSummaryLabel(grn) },
                  { label: 'Challan No', value: grn.challanNumber || '—' },
                  { label: 'Invoice No', value: grn.invoiceNumber || '—' },
                  { label: 'Invoice Date', value: fmtDate(grn.invoiceDate) },
                  ...(grn.isWithoutPo ? [] : [{ label: 'Invoice Received', value: invoiceNotReceived ? 'No — pending (Step 1.10)' : (grn.invoiceReceivedEffective ?? grn.invoiceReceived) === true ? `Yes${grn.invoiceReceivedAt ? ` · ${fmtDate(grn.invoiceReceivedAt)}` : ''}` : '—' }]),
                  { label: 'Vehicle No', value: grn.vehicleNumber || '—' },
                  { label: 'Completed At', value: fmtDate(grn.completedAt) },
                  ...(grn.remarks ? [{ label: 'Remarks', value: grn.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'receipt', label: 'Receipt & stock', tone: 'amber', tiles: [
                  { label: 'Received By', value: grn.receivedBy || '—' },
                  { label: 'Prepared By', value: grn.preparedBy || '—' },
                  // Warehouse is the GRN's own store (MAIN); Received At is where
                  // the Raw Material landed, and is what the RM movement uses.
                  { label: 'Warehouse', value: grn.warehouse || 'MAIN' },
                  // GRNs completed before automatic routing keep showing the manual
                  // choice they were posted under — never reinterpreted. Every other
                  // GRN routes each line from its SKU master and posts after QC.
                  isGrnCompleted(grn) && !grn.stockPostingStage
                    ? { label: 'Inventory Type (earlier GRN)', value: grn.inventoryType
                      ? inventoryTypeLabel(grn.inventoryType)
                      : `— (Add to RM Stock: ${grn.addToRmStock ? 'Yes' : 'No'})` }
                    : { label: 'Stock Posting', value: 'After QC · destination per line from SKU master', wide: true },
                  { label: 'Received At', value: grn.rmReceivedAtLocation || '—' },
                ],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
                  { label: 'Vendor', value: grn.vendorName || '—' },
                  { label: 'GST', value: grn.vendorGST || '—' },
                  { label: 'Phone', value: grn.vendorPhone || '—' },
                  { label: 'Address', value: grn.vendorAddress || '—', wide: true },
                ],
              },
              {
                key: 'link', label: 'PO · PI · Indent', tone: 'purple', tiles: [
                  { label: `PO Number${(grn.poNumbers?.length || 0) > 1 ? 's' : ''}`,
                    value: grn.isWithoutPo ? 'Without PO' : ((grn.poNumbers?.length ? grn.poNumbers : [grn.poNumber]).filter(Boolean).join(', ') || '—') },
                  { label: 'PI Number', value: grn.piId
                    ? <Box component="span" sx={{ color: 'primary.main', cursor: 'pointer', fontWeight: 700 }} onClick={() => navigate(`/procurement/proforma-invoices/${grn.piId}`)}>{grn.piNumber || 'View PI'}</Box>
                    : (grn.piNumber || '—') },
                  { label: 'Indent', value: grn.indentNumber || '—' },
                ],
              },
              {
                key: 'qty', label: 'Quantity & value', tone: 'green', tiles: [
                  { label: 'Received Qty', value: grn.totalReceivedQty },
                  { label: 'Receipt Value', value: fmtINR(grn.totalValue) },
                ],
              },
            // Only the viewed step (client request): every tile above is the
            // goods receipt (1.08); on 1.09 the card shows the Incoming QC.
            ].filter(() => viewStep === 8),
          }]}
        >
        {/* Material receipt table — scrolls sideways inside the card when
            narrower than its columns; the page itself never scrolls. */}
        {viewStep === 8 && (
        <PfmsDetailsSection icon={<ReceiptText size={16} />} title={`Material Receipt (${grn.items?.length || 0})`} testId="grn-material-receipt-section">
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={receiptTableSx}>
              <TableHead>
                <TableRow>
                  <TableCell sx={headSx}>#</TableCell>
                  {(grn.poNumbers?.length || 0) > 1 && <TableCell sx={headSx}>PO</TableCell>}
                  <TableCell sx={{ ...headSx, minWidth: 160 }}>Description</TableCell>
                  <TableCell sx={headSx}>SKU</TableCell>
                  {NUM_COLS.map(([h, w]) => <TableCell key={h} align="right" sx={{ ...headSx, minWidth: w }}>{h}</TableCell>)}
                  <TableCell sx={{ ...headSx, minWidth: 120 }}>Receipt Type</TableCell>
                  <TableCell sx={headSx}>Item Status</TableCell>
                  <TableCell sx={{ ...headSx, minWidth: 120 }}>Batch</TableCell>
                  <TableCell sx={{ ...headSx, minWidth: 130 }}>Stock</TableCell>
                  <TableCell sx={{ ...headSx, minWidth: 130 }}>Remarks</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(grn.items || []).map((it, i) => {
                  // Legacy GRNs predate the persisted pendingBeforeGrn field — derive
                  // it the same way the backend does so old records stay readable.
                  const pendingBeforeGrn = it.pendingBeforeGrn ?? Math.max(0, (it.orderedQty || 0) - (it.previouslyReceivedQty || 0));
                  // Item-wise receipt status, derived from this line's own pending/extra
                  // qty (never from the PO or GRN as a whole) — an item is only "Fully
                  // Received" once ITS pending-after-GRN qty is zero.
                  // A W/O PO line has no PO to compare against — ordered/already
                  // received/pending are not applicable, never fabricated as 0.
                  const itemStatus = grn.isWithoutPo
                    ? { label: 'Received', color: '#0f766e' }
                    : (it.extraQty || 0) > 0
                      ? { label: 'Extra Received', color: '#c2410c' }
                      : (it.pendingQty || 0) > 0
                        ? { label: 'Partially Received', color: '#b45309' }
                        : { label: 'Fully Received', color: '#0f766e' };
                  return (
                    <TableRow key={it._id || i} hover>
                      <TableCell>{i + 1}</TableCell>
                      {(grn.poNumbers?.length || 0) > 1 && (
                        <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2" color="text.secondary">{it.poNumber || '—'}</Typography></TableCell>
                      )}
                      <TableCell sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{it.itemName}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2" color="primary.main" fontWeight={700}>{it.skuCode || '—'}</Typography></TableCell>
                      <TableCell align="right" sx={numCellSx}>{grn.isWithoutPo ? 'N/A' : it.orderedQty}</TableCell>
                      <TableCell align="right" sx={numCellSx}>{grn.isWithoutPo ? 'N/A' : (it.previouslyReceivedQty || 0)}</TableCell>
                      <TableCell align="right" sx={{ ...numCellSx, fontWeight: 700, color: pendingBeforeGrn > 0 ? '#b45309' : '#0f766e' }}>{grn.isWithoutPo ? 'N/A' : pendingBeforeGrn}</TableCell>
                      <TableCell align="right" sx={numCellSx}>{it.invoiceQty}</TableCell>
                      <TableCell align="right" sx={{ ...numCellSx, color: '#0f766e', fontWeight: 700 }}>{it.receivedQty}</TableCell>
                      <TableCell align="right" sx={{ ...numCellSx, color: it.shortQty > 0 ? '#b45309' : 'text.secondary' }}>{it.shortQty || 0}</TableCell>
                      <TableCell align="right" sx={{ ...numCellSx, color: it.pendingQty > 0 ? '#b45309' : '#0f766e' }}>{grn.isWithoutPo ? 'N/A' : (it.pendingQty || 0)}</TableCell>
                      <TableCell data-testid="grn-line-receipt-type-value">{howReceivedLabel(lineReceiptType(it, grn))}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Chip size="small" label={itemStatus.label} sx={{ fontWeight: 700, color: itemStatus.color, bgcolor: alpha(itemStatus.color, 0.1) }} />
                      </TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>{it.batchNo || '—'}</TableCell>
                      <TableCell data-testid="grn-line-stock">
                        {it.inventoryDestination && (
                          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>
                            {destinationText(it.inventoryDestination, it.stockWarehouse)}
                          </Typography>
                        )}
                        {/* Received in the SKU's purchase unit: the rule frozen on this line
                            and what the received qty stocks as. */}
                        {frozenRule(it) && (
                          <Typography variant="caption" data-testid="grn-line-conversion" sx={{ display: 'block', fontWeight: 700, color: '#0f766e', whiteSpace: 'nowrap' }}>
                            {frozenRule(it)} · {it.receivedQty} {it.unit} {frozenStockText(it, it.receivedQty)}
                          </Typography>
                        )}
                        {STOCK_STATUS[it.stockStatus] && (
                          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, color: STOCK_STATUS[it.stockStatus].color }}>
                            {STOCK_STATUS[it.stockStatus].label}{it.stockStatus === 'POSTED' ? ` ${it.postedQty}` : ''}
                            {it.stockStatus === 'POSTED' && it.postedStockQty != null ? ` ${it.unit} = ${it.postedStockQty} ${it.stockUnit}` : ''}
                          </Typography>
                        )}
                        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{it.movementNumber || (it.inventoryDestination ? '' : '—')}</Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 280 }}><Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{it.remarks || '—'}</Typography></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </PfmsDetailsSection>
        )}

        {/* GRN Proof — every file uploaded with the GRN (older GRNs: their one attachment), each with View + Download. */}
        {viewStep === 8 && proofDocs.length > 0 && (
          <PfmsDetailsSection icon={<Paperclip size={16} />} title={`GRN Proof (${proofDocs.length})`} testId="grn-proof-section">
            <QcProofFiles docs={proofDocs} label="" testIdPrefix="grn" />
          </PfmsDetailsSection>
        )}

        {/* Inventory updates (traceability) — Step 1.08 */}
        {viewStep === 8 && isCompleted && (
          <PfmsDetailsSection icon={<Boxes size={16} />} title={`Inventory Updates (${movements.length})`} testId="grn-inventory-section">
            {movements.length ? (
              <TableContainer sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={headSx}>Movement No</TableCell>
                      <TableCell sx={headSx}>SKU</TableCell>
                      <TableCell sx={headSx}>Txn</TableCell>
                      <TableCell align="right" sx={headSx}>Qty In</TableCell>
                      <TableCell align="right" sx={headSx}>Balance After</TableCell>
                      <TableCell sx={headSx}>Warehouse</TableCell>
                      <TableCell sx={headSx}>Batch</TableCell>
                      <TableCell align="right" sx={headSx}>Unit Cost</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {movements.map((m) => (
                      <TableRow key={m._id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2" fontWeight={700} color="primary.main">{m.movementNumber}</Typography></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{m.skuCode || m.skuName || '—'}</TableCell>
                        <TableCell><Chip size="small" color="success" variant="outlined" label={m.txnType} sx={{ fontWeight: 700 }} /></TableCell>
                        <TableCell align="right" sx={{ ...numCellSx, color: '#0f766e', fontWeight: 700 }}>
                          +{m.quantity}{m.conversionFactor ? ` ${m.unit}` : ''}
                          {m.conversionFactor ? (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                              {m.enteredQty} {m.enteredUom} × {m.conversionFactor}
                            </Typography>
                          ) : null}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCellSx, fontWeight: 700 }}>{m.balanceAfter}</TableCell>
                        <TableCell>{m.warehouse}</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{m.batchNo || '—'}</TableCell>
                        <TableCell align="right" sx={numCellSx}>{Number(m.unitCost || 0).toFixed(2)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Typography variant="body2" color="text.disabled">{grn.stockPostingStage ? 'Nothing posted yet — accepted quantities are posted when the MD has signed and Incoming QC is completed.' : 'No stock movements found for this GRN.'}</Typography>
            )}
          </PfmsDetailsSection>
        )}

        {/* MD Digital Approval & Signature — Step 1.08, and always while it
            waits for the MD, so the decision is never hidden. */}
        {isCompleted && (viewStep === 8 || grn.approvalStatus === 'READY_FOR_MD_APPROVAL') && (
          <Box id="grn-md-approval" sx={{ scrollMarginTop: 80 }}>
          <PfmsDetailsSection>
            <MdApprovalCard
              documentType="GRN"
              documentId={grn._id}
              documentTitle={grn.grnNumber}
              isMd={isMd}
              onPreviewPdf={() => setPdfOpen(true)}
              skip={grn.approvalStatus === 'NOT_REQUIRED'}
            />
          </PfmsDetailsSection>
          </Box>
        )}

        {/* Step 1.9 Incoming QC, directly under the GRN — where the QC is done. */}
        {viewStep === 9 && (
        <PfmsDetailsSection icon={<ClipboardCheck size={16} />} title="Incoming QC · Step 1.09" testId="grn-incoming-qc-section">
          <GrnQcSections grn={grn} />
        </PfmsDetailsSection>
        )}

        {/* Opened from an FMS task: that task's context + the way back to
            My FMS Tasks (unchanged component, only in that case). */}
        {fromTask ? (
          <PfmsDetailsSection>
            <FmsDoerCard entityType="GRN" entityId={id} />
          </PfmsDetailsSection>
        ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="GRN" taskEntityType="GRN" entityId={id} record={grn}
          upTo={viewStep} viewDone={viewDone}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      {/* Dialogs */}
      <GrnFormDialog open={formOpen} grn={grn} correct={isCompleted} onClose={() => setFormOpen(false)} />
      <GrnFormDialog open={qcFormOpen} grn={grn} onClose={() => setQcFormOpen(false)} />
      <GrnDeleteDialog open={deleteOpen} grn={grn}
        onClose={(deleted) => { setDeleteOpen(false); if (deleted) navigate('/purchase-fms/grn'); }} />
      <GrnPdfPreview open={pdfOpen} grn={grn} onClose={() => setPdfOpen(false)} />
      <MarkInvoiceReceivedDialog open={receivedOpen} grn={grn} onClose={() => setReceivedOpen(false)} />
      <VendorInvoiceFormDialog
        open={invoiceOpen}
        presetQc={qc ? { _id: qc._id, qcNumber: qc.qcNumber, vendorName: qc.vendorName || grn.vendorName, grnNumber: qc.grnNumber || grn.grnNumber, poNumber: qc.poNumber || grn.poNumber, piId: qc.piId } : null}
        onClose={() => setInvoiceOpen(false)}
      />
    </Box>
  );
};

export default GrnDetail;
