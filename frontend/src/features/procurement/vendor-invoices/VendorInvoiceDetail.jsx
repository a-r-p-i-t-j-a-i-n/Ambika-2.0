import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Chip,
} from '@mui/material';
import {
  ArrowLeft, Pencil, CheckCircle2, ReceiptText, FileText, ClipboardCheck,
  ExternalLink, Banknote,
} from 'lucide-react';
import {
  useGetVendorInvoiceByIdQuery,
  useGetVouchersByInvoiceQuery,
} from '../../../store/api/procurementApi';
import { InvoiceStatusChip, VarianceChip, varianceRowBg, fmtINR, fmtDate } from './invoiceMeta';
import { fmtAdjustment } from './invoiceRoundOff';
import { fileHref } from '../indents/indentMeta';
import { VoucherStatusChip } from '../vouchers/voucherMeta';
import VendorInvoiceFormDialog from './VendorInvoiceFormDialog';
import VendorInvoiceApprovalDialog from './VendorInvoiceApprovalDialog';
import VoucherFormDialog from '../vouchers/VoucherFormDialog';
import VoucherPanel from '../vouchers/VoucherPanel';
import NextStepBanner from '../components/NextStepBanner';
import { PFMS, pfmsPageSx, pfmsNextStepStickySx, NEXT_STEP_CLASS } from '../pfmsTheme';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep, useGoToPfmsStep } from '../components/usePfmsViewingStep';

const INV_ITEM_COLS = '2fr 0.8fr 0.8fr 0.6fr 0.9fr 0.9fr 0.95fr 1.4fr';
const CMP_COLS = '1.8fr 1fr 0.5fr 0.85fr 0.85fr 0.85fr 0.85fr 0.85fr 0.85fr 0.95fr';
const CMP_HEAD = ['Item Name', 'SKU', 'Unit', 'PO Ordered', 'GRN Recv', 'QC Accepted', 'QC Rejected', 'Invoice Qty', 'Variance', 'Status'];

// Vertical rhythm between header → details card → history.
const SECTION_GAP = 2;

const VendorInvoiceDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/vendor-invoices');
  const { data, isLoading } = useGetVendorInvoiceByIdQuery(id);
  const inv = data?.data;

  const voucherRelevant = inv && ['PAYMENT_PENDING', 'PAYMENT_COMPLETED'].includes(inv.invoiceStatus);
  const { data: vouRes } = useGetVouchersByInvoiceQuery(id, { skip: !voucherRelevant });
  const liveVoucher = (vouRes?.data || []).find((v) => v.voucherStatus !== 'CANCELLED') || null;
  const cancelledVouchers = (vouRes?.data || []).filter((v) => v.voucherStatus === 'CANCELLED');

  const [formOpen, setFormOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [voucherFormOpen, setVoucherFormOpen] = useState(false);
  // Bottom-of-page sticky slot for the embedded voucher's Next Step card.
  const [voucherStepSlot, setVoucherStepSlot] = useState(null);
  // The step this page shows: 1.10 (the invoice), or 1.11 once its voucher
  // exists (the voucher is managed on this page too) — ?step= wins.
  const viewStep = usePfmsViewingStep([10, 11], liveVoucher ? 11 : 10);
  const goToStep = useGoToPfmsStep();
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!inv) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Vendor invoice not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/vendor-invoices')}>Back to list</Button>
      </Box>
    );
  }

  const canEdit = ['DRAFT', 'RECEIVED', 'APPROVED', 'PAYMENT_PENDING'].includes(inv.invoiceStatus);
  const canApproveReject = ['DRAFT', 'RECEIVED'].includes(inv.invoiceStatus);
  const canCreateVoucher = inv.invoiceStatus === 'PAYMENT_PENDING' && !liveVoucher;

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const nextStep = (() => {
    if (inv.invoiceStatus === 'REJECTED') return null;
    if (canApproveReject) {
      return { tone: 'info', title: 'Next: approve this Vendor Invoice',
        desc: 'Review the invoice and its linked GRN/QC. Approving it prepares the draft Payment Voucher automatically.',
        primary: { label: 'Approve / Reject', icon: <CheckCircle2 size={16} />, onClick: () => setApprovalOpen(true) },
        secondary: { label: 'Edit', onClick: () => setFormOpen(true) } };
    }
    if (canCreateVoucher) {
      return { tone: 'success', title: 'Invoice approved — its Payment Voucher has not been created yet',
        desc: 'Vouchers are prepared automatically when an invoice is approved. This invoice was approved earlier (or the automatic step could not finish) — create the voucher here; it is never duplicated.',
        primary: { label: 'Create Voucher', icon: <Banknote size={16} />, onClick: () => setVoucherFormOpen(true) } };
    }
    if (inv.invoiceStatus === 'PAYMENT_COMPLETED') {
      return { tone: 'success', title: 'Payment complete — workflow finished for this invoice',
        desc: 'This invoice has been fully paid.',
        primary: liveVoucher ? { label: 'View Voucher', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${liveVoucher._id}`) } : null };
    }
    // PAYMENT_PENDING with a live voucher — its own panel (below) is the next step.
    return null;
  })();

  // Whether the viewed step is finished (for the history's step status):
  // 1.10 once the invoice is approved, 1.11 once its voucher is posted.
  const viewDone = viewStep === 10
    ? ['APPROVED', 'PAYMENT_PENDING', 'PAYMENT_COMPLETED'].includes(inv.invoiceStatus)
    : !!liveVoucher && liveVoucher.voucherStatus !== 'DRAFT';

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status pills, the step being viewed, and the actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<ReceiptText size={20} />}
        title={inv.invoiceNumber}
        subject={inv.vendorName}
        step={viewStep}
        chips={(
          <>
            <InvoiceStatusChip status={inv.invoiceStatus} />
            {inv.debitNoteRequired && <Chip size="small" color="warning" variant="outlined" label="Debit Note" sx={{ fontWeight: 700 }} />}
          </>
        )}
        actions={(
          <>
            {inv.qcId && <Button variant="outlined" startIcon={<ClipboardCheck size={16} />} onClick={() => navigate(`/procurement/incoming-qc/${inv.qcId}`)}>View QC</Button>}
            {canEdit && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {canApproveReject && <Button variant="contained" color="success" startIcon={<CheckCircle2 size={16} />} onClick={() => setApprovalOpen(true)}>Approve / Reject</Button>}
            {canCreateVoucher && <Button variant="contained" startIcon={<Banknote size={16} />} onClick={() => setVoucherFormOpen(true)}>Create Voucher</Button>}
            {liveVoucher && <Button variant="outlined" startIcon={<Banknote size={16} />} onClick={() => navigate(`/procurement/vouchers/${liveVoucher._id}`)}>View Voucher</Button>}
          </>
        )}
      />

      {/* Only two cards (client request): Invoice details → Activity history.
          The comparison / items tables and the embedded Payment Voucher are
          sections of the details card. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<FileText size={18} />}
          title="Invoice details"
          sections={[{
            key: 'invoice',
            groups: [
              {
                key: 'invoice', label: 'Invoice', tone: 'blue', tiles: [
                  { label: 'Invoice No', value: inv.invoiceNumber },
                  { label: 'Invoice Date', value: fmtDate(inv.invoiceDate) },
                  { label: 'Received', value: fmtDate(inv.invoiceReceivedDate) },
                  {
                    label: 'Document',
                    value: inv.invoiceDocument?.fileUrl
                      ? <Button size="small" startIcon={<ExternalLink size={13} />} href={fileHref(inv.invoiceDocument.fileUrl)} target="_blank" rel="noopener" sx={{ p: 0, minWidth: 0, textAlign: 'left', textTransform: 'none', overflowWrap: 'anywhere' }}>{inv.invoiceDocument.fileName || 'View'}</Button>
                      : '—',
                  },
                ],
              },
              {
                key: 'linkage', label: 'Linkage', tone: 'teal', tiles: [
                  {
                    label: `GRNs (${(inv.grnNumbers?.length || (inv.grnNumber ? 1 : 0))})`,
                    value: (
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                        {(inv.grnNumbers?.length ? inv.grnNumbers : [inv.grnNumber]).filter(Boolean).map((g, i) => <Chip key={i} size="small" label={g} sx={{ maxWidth: '100%' }} />)}
                      </Box>
                    ),
                  },
                  {
                    label: `QCs (${(inv.qcNumbers?.length || (inv.qcNumber ? 1 : 0))})`,
                    value: (
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                        {(inv.qcNumbers?.length ? inv.qcNumbers : [inv.qcNumber]).filter(Boolean).map((q, i) => <Chip key={i} size="small" variant="outlined" label={q} sx={{ maxWidth: '100%' }} />)}
                      </Box>
                    ),
                  },
                  { label: 'PO', value: inv.poNumber || '—' },
                  { label: 'PI', value: inv.piNumber || '—' },
                ],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'purple', tiles: [
                  { label: 'Vendor', value: inv.vendorName || '—' },
                  { label: 'GST', value: inv.vendorGST || '—' },
                  ...(inv.debitNoteRequired ? [
                    { label: 'Debit Note No', value: inv.debitNoteNumber || '—' },
                    { label: 'Debit Note Amt', value: fmtINR(inv.debitNoteAmount) },
                    { label: 'Reason', value: inv.debitNoteReason || '—', wide: true },
                  ] : []),
                ],
              },
              {
                key: 'financials', label: 'Financials', tone: 'green', tiles: [
                  { label: 'Invoice Amount', value: fmtINR(inv.invoiceAmount) },
                  { label: 'Taxable', value: fmtINR(inv.taxableAmount) },
                  { label: 'GST', value: fmtINR(inv.gstAmount) },
                  ...(Number(inv.roundOffAmount) ? [{ label: 'Round Off', value: fmtAdjustment(inv.roundOffAmount) }] : []),
                  { label: 'TDS', value: fmtINR(inv.tdsAmount) },
                  { label: 'Other', value: fmtINR(inv.otherCharges) },
                  { label: 'Debit Note', value: fmtINR(inv.debitNoteAmount) },
                  { label: 'Advance Paid', value: <Box component="span" sx={{ color: '#0f766e' }}>{fmtINR(inv.advancePaid)}</Box> },
                  { label: 'Net Payable', value: <Box component="span" sx={{ color: 'primary.dark', fontWeight: 800 }}>{fmtINR(inv.netPayableAmount)}</Box> },
                ],
              },
              {
                key: 'approval', label: 'Approval', tone: 'amber', tiles: [
                  { label: 'Status', value: <InvoiceStatusChip status={inv.invoiceStatus} /> },
                  { label: 'Approved By', value: inv.approvedBy || '—' },
                  { label: 'Approved At', value: fmtDate(inv.approvedAt) },
                  ...(inv.rejectedBy ? [{ label: 'Rejection', value: inv.rejectionRemarks || inv.rejectedBy, wide: true }] : []),
                  ...(inv.voucherNumber ? [{
                    label: 'Voucher', wide: true,
                    value: <Box component="span" sx={{ color: 'primary.main', cursor: 'pointer', fontWeight: 700 }} onClick={() => liveVoucher && navigate(`/procurement/vouchers/${liveVoucher._id}`)}>{inv.voucherNumber} {liveVoucher && <VoucherStatusChip status={liveVoucher.voucherStatus} />}</Box>,
                  }] : []),
                ],
              },
            // Only the viewed step (client request): the tiles are the invoice
            // (1.10); on 1.11 the card shows its Payment Voucher.
            ].filter(() => viewStep === 10),
          }]}
        >
        {/* Order vs Received comparison — Step 1.10 */}
        {viewStep === 10 && inv.items?.length ? (
            <PfmsDetailsSection icon={<FileText size={16} />} title="Order vs Received Comparison">
              <Box sx={{ overflowX: 'auto' }}>
                <Box sx={{ minWidth: 940 }}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: CMP_COLS, gap: 1, px: 1.25, py: 1, background: 'linear-gradient(90deg,#0b2545,#1d4ed8)', borderRadius: '8px 8px 0 0' }}>
                    {CMP_HEAD.map((h, i) => (
                      <Typography key={i} variant="caption" sx={{ fontWeight: 800, color: '#fff', textTransform: 'uppercase', fontSize: '0.55rem', letterSpacing: '0.03em', textAlign: i <= 1 ? 'left' : (i === 9 ? 'center' : 'right') }}>{h}</Typography>
                    ))}
                  </Box>
                  {inv.items.map((it, i) => {
                    const variance = Number(it.varianceQty ?? ((it.invoiceQty || 0) - (it.acceptedQty || 0)));
                    const status = it.varianceStatus || (variance === 0 ? 'MATCHED' : (variance < 0 ? 'SHORT' : 'EXCESS'));
                    return (
                      <Box key={it._id || i} sx={{ display: 'grid', gridTemplateColumns: CMP_COLS, gap: 1, alignItems: 'center', px: 1.25, py: 0.85, borderTop: '1px solid', borderColor: 'divider', bgcolor: varianceRowBg(status) }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600} noWrap>{it.itemName}</Typography>
                          {it.grnNumber || it.batchNo ? <Typography variant="caption" color="text.secondary">{[it.grnNumber && `GRN ${it.grnNumber}`, it.batchNo && `Batch ${it.batchNo}`].filter(Boolean).join(' · ')}</Typography> : null}
                        </Box>
                        <Typography variant="body2" color="primary.main" fontWeight={700} noWrap>{it.skuCode || '—'}</Typography>
                        <Typography variant="body2" color="text.secondary">{it.unit}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{it.orderedQty ?? '—'}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{it.grnReceivedQty ?? it.receivedQty ?? '—'}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right', color: '#0f766e', fontWeight: 700 }}>{it.acceptedQty}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right', color: it.rejectedQty > 0 ? '#b45309' : 'text.disabled' }}>{it.rejectedQty}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 700 }}>{it.invoiceQty}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 700, color: variance === 0 ? 'text.secondary' : (variance < 0 ? '#b45309' : '#be123c') }}>{variance > 0 ? `+${variance}` : variance}</Typography>
                        <Box sx={{ display: 'flex', justifyContent: 'center' }}><VarianceChip status={status} /></Box>
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            </PfmsDetailsSection>
        ) : null}

        {/* Invoice items — Step 1.10 */}
        {viewStep === 10 && inv.items?.length ? (
            <PfmsDetailsSection icon={<FileText size={16} />} title={`Invoice Items (${inv.items.length})`}>
              <Box sx={{ overflowX: 'auto' }}>
                <Box sx={{ minWidth: 820 }}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: INV_ITEM_COLS, gap: 1, px: 1, mb: 0.5 }}>
                    {['Item / SKU', 'Inv Qty', 'Rate', 'GST %', 'Taxable', 'GST', 'Total', 'Remarks'].map((h, i) => (
                      <Typography key={i} variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', fontSize: '0.6rem', textAlign: i === 0 || i === 7 ? 'left' : 'right' }}>{h}</Typography>
                    ))}
                  </Box>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                    {inv.items.map((it, i) => (
                      <Box key={it._id || i} sx={{ display: 'grid', gridTemplateColumns: INV_ITEM_COLS, gap: 1, alignItems: 'center', px: 1, py: 0.75, borderRadius: '8px', border: '1px solid', borderColor: 'divider' }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600} noWrap>{it.itemName}</Typography>
                          {it.skuCode ? <Typography variant="caption" color="primary.main" fontWeight={700}>{it.skuCode}</Typography> : null}
                        </Box>
                        <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 700 }}>{it.invoiceQty}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{Number(it.rate || 0).toFixed(2)}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{it.gstRate || 0}%</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{Number(it.taxableAmount || 0).toFixed(2)}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right' }}>{Number(it.gstAmount || 0).toFixed(2)}</Typography>
                        <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 700 }}>{Number(it.totalAmount || 0).toFixed(2)}</Typography>
                        <Typography variant="body2" color="text.secondary" noWrap>{it.remarks || '—'}</Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
              </Box>
            </PfmsDetailsSection>
        ) : null}

        {/* Payment Voucher (Step 1.11) — master-detail: the invoice's voucher managed in place */}
        {viewStep === 11 && (
        <PfmsDetailsSection icon={<Banknote size={16} />} title={`Payment Voucher${liveVoucher ? ` · ${liveVoucher.voucherNumber}` : ''}`} testId="invoice-voucher-section">
          <Typography variant="body2" sx={{ color: PFMS.sub, mb: 1.5 }} data-testid="invoice-voucher-caption">
            {liveVoucher
              ? 'The accounting voucher for this supplier invoice, prepared when the invoice was approved. Post it, track MD approval and Tally, and record each payment below.'
              : 'The accounting voucher for this supplier invoice appears here once the invoice is approved.'}
          </Typography>
          {liveVoucher ? (
            <VoucherPanel
              voucherId={liveVoucher._id}
              embedded
              nextStepSlot={nextStep ? null : voucherStepSlot}
              stickyNextStep={!nextStep}
              showBackButton={false}
              showWorkflowStepper={false}
              showInvoiceLink={false}
            />
          ) : (
            <Box data-testid="invoice-voucher-empty">
              {inv.invoiceStatus === 'REJECTED' ? (
                <Typography color="text.secondary">Invoice rejected — no voucher can be created.</Typography>
              ) : inv.invoiceStatus === 'PAYMENT_COMPLETED' ? (
                <Typography color="text.secondary">Invoice payment completed.</Typography>
              ) : inv.invoiceStatus === 'PAYMENT_PENDING' ? (
                <Box>
                  <Chip label="Voucher Not Created" variant="outlined" sx={{ fontWeight: 700, mb: 1.5 }} />
                  <Typography color="text.secondary">
                    This invoice is approved but has no payment voucher yet — usually an invoice approved before vouchers were prepared automatically. Use <b>Create Voucher</b> above; it will not create a duplicate.
                  </Typography>
                </Box>
              ) : (
                <Typography color="text.secondary">Approve this invoice and its draft Payment Voucher is prepared automatically.</Typography>
              )}
              {cancelledVouchers.length > 0 && (
                <Box sx={{ mt: 2, pt: 2, borderTop: '1px dashed', borderColor: 'divider' }}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">PREVIOUS (CANCELLED) VOUCHERS</Typography>
                  {cancelledVouchers.map((cv) => (
                    <Box key={cv._id} sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.75 }}>
                      <Typography variant="body2" sx={{ color: 'primary.main', cursor: 'pointer', fontWeight: 600 }} onClick={() => navigate(`/procurement/vouchers/${cv._id}`)}>{cv.voucherNumber}</Typography>
                      <VoucherStatusChip status={cv.voucherStatus} />
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          )}
        </PfmsDetailsSection>
        )}

        {/* Opened from an FMS task: that task's context + the way back to
            My FMS Tasks (unchanged component, only in that case). */}
        {fromTask ? (
          <PfmsDetailsSection>
            <FmsDoerCard entityType="INVOICE" entityId={id} />
          </PfmsDetailsSection>
        ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="INVOICE" taskEntityType="INVOICE" entityId={id} record={inv}
          upTo={viewStep} viewDone={viewDone}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep || (viewStep === 10 && liveVoucher ? {
        // The invoice's own work is done and the voucher (Step 1.11) holds the
        // next action — open that step, where the voucher's Next Step is.
        tone: 'info',
        title: `Next: Payment Voucher ${liveVoucher.voucherNumber || ''} (Step 1.11)`,
        desc: 'Post the voucher, track MD approval and Tally, and record payments on Step 1.11.',
        primary: { label: 'Open Payment Voucher (1.11)', icon: <Banknote size={16} />, onClick: () => goToStep(11) },
      } : null)} />
      {/* No invoice step of its own (payment stage) → the voucher's Next Step
          card is shown here instead, pinned the same way. */}
      {viewStep === 11 && liveVoucher && !nextStep ? <Box ref={setVoucherStepSlot} className={NEXT_STEP_CLASS} sx={{ ...pfmsNextStepStickySx, mt: 'auto' }} data-testid="voucher-next-step-slot" /> : null}

      <VendorInvoiceFormDialog open={formOpen} invoice={inv} onClose={() => setFormOpen(false)} />
      <VendorInvoiceApprovalDialog open={approvalOpen} invoice={inv} onClose={() => setApprovalOpen(false)} />
      <VoucherFormDialog open={voucherFormOpen} presetInvoice={inv} onClose={() => setVoucherFormOpen(false)} />
    </Box>
  );
};

export default VendorInvoiceDetail;
