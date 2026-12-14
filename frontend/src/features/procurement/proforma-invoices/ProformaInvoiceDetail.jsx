import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Chip,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
} from '@mui/material';
import {
  ArrowLeft, Pencil, CheckCircle2, Ban, ReceiptText, FileText,
  ShoppingBag, Wallet, FileDown, Upload,
} from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetProformaInvoiceByIdQuery,
  useCancelProformaInvoiceMutation,
  useGetAdvancePaymentsByPiQuery,
} from '../../../store/api/procurementApi';
import { PiStatusChip, PiApprovalChip, fmtINR, fmtDate } from './piMeta';
import ProformaInvoiceFormDrawer from './ProformaInvoiceFormDrawer';
import ProformaInvoiceApprovalDialog from './ProformaInvoiceApprovalDialog';
import ProformaInvoicePdfPreview from './ProformaInvoicePdfPreview';
import { PaymentStatusChip, modeLabel } from '../advance-payments/apMeta';
import AdvancePaymentFormDialog from '../advance-payments/AdvancePaymentFormDialog';
import NextStepBanner from '../components/NextStepBanner';
import { pfmsPageSx } from '../pfmsTheme';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep, useGoToPfmsStep } from '../components/usePfmsViewingStep';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import { useSelector } from 'react-redux';
import MdApprovalCard from '../approvals/MdApprovalCard';
import PdfViewerModal from '../common/PdfViewerModal';
import { isMdUser } from '../approvals/mdApprovalMeta';

// The PI page covers 1.06 (the PI) and 1.07 (its advance payment): a PI sent
// on to Advance Payment is at 1.07.
const PI_RANGE = [6, 7];
const piOwnStep = (pi) => (['READY_FOR_ADVANCE_PAYMENT', 'PAYMENT_COMPLETED'].includes(pi?.piStatus) ? 7 : 6);

const ProformaInvoiceDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/pi-forms');
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading } = useGetProformaInvoiceByIdQuery(id);
  const pi = data?.data;
  const [cancelPi] = useCancelProformaInvoiceMutation();

  const [formOpen, setFormOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [mdPdfOpen, setMdPdfOpen] = useState(false);
  const isMd = useSelector((s) => isMdUser(s.auth.user));

  // Step 1.7 — payments recorded against this PI.
  const piPayable = ['READY_FOR_ADVANCE_PAYMENT', 'PAYMENT_COMPLETED'].includes(data?.data?.piStatus);
  const { data: payRes } = useGetAdvancePaymentsByPiQuery(id, { skip: !piPayable });
  const payments = payRes?.data || [];
  // The step this page shows: the step list the user came from (?step=), else where the PI is now.
  const viewStep = usePfmsViewingStep(PI_RANGE, piOwnStep(pi));
  const goToStep = useGoToPfmsStep();
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!pi) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Proforma Invoice not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/pi-forms')}>Back to list</Button>
      </Box>
    );
  }

  const editable = ['DRAFT', 'RECEIVED'].includes(pi.piStatus) && pi.approvalStatus !== 'APPROVED';
  const cancellable = pi.piStatus !== 'CANCELLED';
  const hasDocument = Boolean(pi.piDocument?.fileUrl);

  const handleCancel = async () => {
    try { await cancelPi({ id: pi._id }).unwrap(); enqueueSnackbar('PI cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  // Advance payment is the one step that waits for the MD (server-enforced in
  // advancePayment.service.js); everything else carries on regardless.
  const mdCleared = pi.mdApprovalStatus === 'MD_APPROVED';
  const nextStep = (() => {
    if (pi.piStatus === 'CANCELLED') return null;
    // No PI approval: a PI with its document goes straight to Advance Payment
    // (backend piAdvanceRule.js). A draft only needs its document; a PI saved
    // with a document before that rule needs one "Send to Advance Payment".
    if (editable && !hasDocument) {
      return { tone: 'info', title: 'Next: upload the PI document (Step 1.6)',
        desc: "Attach the vendor's PI document — the PI then goes to Advance Payment (Step 1.07) by itself.",
        primary: { label: 'Upload PI Document', icon: <Upload size={16} />, onClick: () => setFormOpen(true) } };
    }
    if (editable) {
      return { tone: 'info', title: 'Next: send this PI to Advance Payment (Step 1.07)',
        desc: 'The PI document is uploaded — send it on to Advance Payment. No approval is needed.',
        primary: { label: 'Send to Advance Payment', icon: <Wallet size={16} />, onClick: () => setApprovalOpen(true) },
        secondary: { label: 'Edit', onClick: () => setFormOpen(true) } };
    }
    if (pi.piStatus === 'READY_FOR_ADVANCE_PAYMENT' && !mdCleared) {
      return { tone: 'warn', title: 'In Advance Payment (Step 1.07) — the payment waits for MD approval',
        desc: pi.mdApprovalStatus === 'READY_FOR_MD_APPROVAL'
          ? 'The Managing Director must approve this PI before any advance is paid.'
          : 'This PI has not been sent to the MD yet — it is sent automatically the first time a payment is attempted.',
        primary: pi.mdApprovalStatus === 'READY_FOR_MD_APPROVAL'
          ? { label: 'Go to MD Approval', icon: <CheckCircle2 size={16} />, onClick: () => goToStep(7, 'pi-md-approval') }
          : { label: 'Record Advance Payment', icon: <Wallet size={16} />, onClick: () => setPaymentOpen(true) } };
    }
    if (pi.piStatus === 'READY_FOR_ADVANCE_PAYMENT') {
      return { tone: 'success', title: 'In Advance Payment — next: record the advance payment (Step 1.07)',
        desc: 'Record the advance payment against this PI. GRN does not wait for it.',
        primary: { label: 'Record Advance Payment', icon: <Wallet size={16} />, onClick: () => setPaymentOpen(true) } };
    }
    if (pi.piStatus === 'PAYMENT_COMPLETED') {
      return { tone: 'success', title: 'Advance payment complete — next: receive the goods (GRN)',
        desc: 'Open the Purchase Order to create the Goods Receipt Note once material delivery is confirmed.',
        primary: pi.poId ? { label: 'Open Purchase Order', icon: <ShoppingBag size={16} />, onClick: () => navigate(`/procurement/purchase-orders/${pi.poId}`) } : null };
    }
    return null;
  })();

  // Whether the viewed step is finished (for the history's step status):
  // 1.06 once the PI is sent on to Advance Payment, 1.07 once it is paid.
  const viewDone = viewStep === 7
    ? pi.piStatus === 'PAYMENT_COMPLETED'
    : ['READY_FOR_ADVANCE_PAYMENT', 'PAYMENT_COMPLETED'].includes(pi.piStatus);

  return (
    <Box sx={{ ...pfmsPageSx, p: { xs: 1.5, md: 2.5 } }}>
      {/* Header — number, status pills, the step being viewed, and the PI's actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<ReceiptText size={20} />}
        title={pi.piNumber}
        subject={pi.vendorName}
        step={viewStep}
        chips={(
          <>
            <Chip size="small" label={pi.uniqueCode} variant="outlined" sx={{ fontWeight: 700 }} />
            <PiStatusChip status={pi.piStatus} />
            {pi.approvalStatus === 'REJECTED' && <PiApprovalChip status={pi.approvalStatus} />}
          </>
        )}
        actions={(
          <>
            {pi.poId && (
              <Button variant="outlined" startIcon={<ShoppingBag size={16} />}
                onClick={() => navigate(`/procurement/purchase-orders/${pi.poId}`)}>
                View PO
              </Button>
            )}
            {editable && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {editable && hasDocument && (
              <Button variant="contained" startIcon={<Wallet size={16} />} onClick={() => setApprovalOpen(true)} data-testid="pi-detail-send">
                Send to Advance Payment
              </Button>
            )}
            {pi.piStatus === 'READY_FOR_ADVANCE_PAYMENT' && (
              <Button variant="contained" startIcon={<Wallet size={16} />} onClick={() => setPaymentOpen(true)}>
                Record Advance Payment
              </Button>
            )}
            {pi.piDocument?.fileUrl && <Button variant="outlined" startIcon={<FileDown size={16} />} onClick={() => setPdfOpen(true)}>PI Document</Button>}
            {cancellable && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={handleCancel}>Cancel</Button>}
          </>
        )}
      />

      {/* Only two cards (client request): PI details → Activity history.
          Items, the PI document, advance payments and the MD approval are
          sections inside the details card — same content and buttons. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <PfmsDetailsCard
          icon={<FileText size={18} />}
          title="PI details"
          sections={[{
            key: 'pi',
            groups: [
              {
                key: 'pi', label: 'PI', tone: 'blue', tiles: [
                  { label: 'PI Number', value: pi.piNumber },
                  { label: 'Unique Code', value: pi.uniqueCode },
                  { label: 'PI Date', value: fmtDate(pi.piDate) },
                  { label: 'PO Number', value: pi.poNumber || '—' },
                  { label: 'Indent Number', value: pi.indentNumber || '—' },
                  { label: 'Received At', value: fmtDate(pi.receivedAt) },
                  ...(pi.remarks ? [{ label: 'Remarks', value: pi.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
                  { label: 'Vendor', value: pi.vendorName || '—' },
                  { label: 'GST', value: pi.vendorGST || '—' },
                  { label: 'PAN', value: pi.vendorPAN || '—' },
                  { label: 'Address', value: pi.vendorAddress || '—', wide: true },
                  { label: 'Phone', value: pi.vendorPhone || '—' },
                  { label: 'Email', value: pi.vendorEmail || '—' },
                ],
              },
              {
                key: 'sent', label: 'Sent to Advance Payment', tone: 'purple', tiles: [
                  {
                    label: 'Status', value: pi.approvalStatus === 'APPROVED' ? 'Sent to Advance Payment'
                      : pi.approvalStatus === 'REJECTED' ? <PiApprovalChip status={pi.approvalStatus} />
                        : (hasDocument ? 'Not sent yet' : 'Waiting for the PI document'),
                  },
                  ...(pi.approvedBy ? [
                    { label: 'Sent By', value: pi.approvedBy },
                    { label: 'Sent At', value: fmtDate(pi.approvedAt) },
                    ...(pi.approvalRemarks ? [{ label: 'Remarks', value: pi.approvalRemarks, wide: true }] : []),
                  ] : []),
                  ...(pi.rejectedBy ? [
                    { label: 'Rejected By', value: pi.rejectedBy },
                    { label: 'Rejected At', value: fmtDate(pi.rejectedAt) },
                    ...(pi.rejectionRemarks ? [{ label: 'Rejection Remarks', value: pi.rejectionRemarks, wide: true }] : []),
                  ] : []),
                ],
              },
              {
                key: 'amounts', label: 'Amounts', tone: 'green', step: 'both', tiles: [
                  { label: 'Total Value', value: fmtINR(pi.totalValue) },
                  ...(viewStep === 7 ? [
                    { label: 'Paid Amount', value: <Box component="span" sx={{ color: '#0f766e' }}>{fmtINR(pi.paidAmount)}</Box> },
                    { label: 'Balance Amount', value: <Box component="span" sx={{ color: '#b45309' }}>{fmtINR(pi.balanceAmount)}</Box> },
                  ] : []),
                ],
              },
            // Only the viewed step: 1.06 = the PI (details, vendor, sending it
            // on); 1.07 = the advance payment (amounts, payments, MD approval).
            ].filter((g) => g.step === 'both' || viewStep === 6),
          }]}
        >
          {/* Items — Step 1.06 */}
          {viewStep === 6 && (
          <PfmsDetailsSection icon={<ReceiptText size={16} />} title={`Items (${pi.items?.length || 0})`} testId="pi-items-section">
            <TableContainer sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>#</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell>SKU</TableCell>
                    <TableCell align="right">Qty</TableCell>
                    <TableCell>Unit</TableCell>
                    <TableCell align="right">Received</TableCell>
                    <TableCell align="right">Balance</TableCell>
                    <TableCell align="right">Rate</TableCell>
                    <TableCell align="center">GST %</TableCell>
                    <TableCell align="right">Line Amount</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(pi.items || []).map((it, i) => (
                    <TableRow key={it._id || i} hover>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>{it.itemName}</TableCell>
                      <TableCell><Typography variant="body2" color="primary.main" fontWeight={700}>{it.skuCode || '—'}</Typography></TableCell>
                      <TableCell align="right">{it.quantity}</TableCell>
                      <TableCell>{it.unit}</TableCell>
                      <TableCell align="right" sx={{ color: '#0f766e' }}>{it.receivedQty || 0}</TableCell>
                      <TableCell align="right" sx={{ color: it.balanceQty > 0 ? '#b45309' : '#0f766e' }}>{it.balanceQty || 0}</TableCell>
                      <TableCell align="right">{Number(it.rate || 0).toFixed(2)}</TableCell>
                      <TableCell align="center">{it.gstRate || 0}%</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>{Number(it.lineAmount || 0).toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </PfmsDetailsSection>
          )}

          {/* Document — Step 1.06 */}
          {viewStep === 6 && (
          <PfmsDetailsSection icon={<Wallet size={16} />} title="PI Document" testId="pi-document-section">
            {pi.piDocument?.fileUrl ? (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <FileText size={20} />
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} noWrap>{pi.piDocument.fileName || 'PI document'}</Typography>
                  <Typography variant="caption" color="text.disabled">Uploaded {fmtDate(pi.piDocument.uploadedAt)}</Typography>
                </Box>
                <Button size="small" variant="outlined" onClick={() => setPdfOpen(true)}>Preview</Button>
              </Box>
            ) : (
              <Typography variant="body2" color="text.disabled">
                No document uploaded yet — once it is uploaded the PI goes to Advance Payment (Step 1.07).
              </Typography>
            )}
          </PfmsDetailsSection>
          )}

          {/* Step 1.7 — Advance payment history */}
          {viewStep === 7 && piPayable && (
            <PfmsDetailsSection icon={<Wallet size={16} />} title={`Advance Payments (${payments.length})`} testId="pi-advance-payments-section">
              {payments.length ? (
                <TableContainer sx={{ overflowX: 'auto' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Payment No</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell align="right">Paid</TableCell>
                        <TableCell align="right">Balance After</TableCell>
                        <TableCell>Mode</TableCell>
                        <TableCell>Reference</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>By</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {payments.map((p) => (
                        <TableRow key={p._id} hover>
                          <TableCell><Typography variant="body2" fontWeight={700} color="primary.main">{p.paymentNumber}</Typography></TableCell>
                          <TableCell>{fmtDate(p.paymentDate)}</TableCell>
                          <TableCell align="right" sx={{ color: '#0f766e', fontWeight: 700 }}>{fmtINR(p.paidAmount)}</TableCell>
                          <TableCell align="right" sx={{ color: p.balanceAmount > 0 ? '#b45309' : '#0f766e', fontWeight: 700 }}>{fmtINR(p.balanceAmount)}</TableCell>
                          <TableCell>{modeLabel(p.paymentMode)}</TableCell>
                          <TableCell><Typography variant="body2" color="text.secondary" noWrap>{p.paymentReferenceNumber || '—'}</Typography></TableCell>
                          <TableCell><PaymentStatusChip status={p.paymentStatus} /></TableCell>
                          <TableCell><Typography variant="body2" color="text.secondary" noWrap>{p.performedByName || '—'}</Typography></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              ) : (
                <Typography variant="body2" color="text.disabled">No payments recorded yet.</Typography>
              )}
            </PfmsDetailsSection>
          )}

          {/* MD approval of the advance payment (Digital Approval & Signature) */}
          {/* Step 1.07 — and always while it waits for the MD, so the decision
              is never hidden. */}
          {pi.mdApprovalStatus && pi.mdApprovalStatus !== 'NOT_REQUIRED'
            && (viewStep === 7 || pi.mdApprovalStatus === 'READY_FOR_MD_APPROVAL') && (
            <Box id="pi-md-approval" sx={{ scrollMarginTop: 80 }}>
              <PfmsDetailsSection>
                <MdApprovalCard
                  documentType="PROFORMA_INVOICE"
                  documentId={pi._id}
                  documentTitle={pi.piNumber}
                  isMd={isMd}
                  onPreviewPdf={pi.mdApprovalPdfUrl ? () => setMdPdfOpen(true) : undefined}
                />
              </PfmsDetailsSection>
            </Box>
          )}

          {/* Opened from an FMS task: that task's context + the way back to
              My FMS Tasks (unchanged component, only in that case). */}
          {fromTask ? (
            <PfmsDetailsSection>
              <FmsDoerCard entityType="PI" entityId={id} />
            </PfmsDetailsSection>
          ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="PI" taskEntityType="PI" entityId={id} record={pi}
          upTo={viewStep} viewDone={viewDone}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      {/* Form + dialogs */}
      <ProformaInvoiceFormDrawer open={formOpen} pi={pi} onClose={() => setFormOpen(false)} />
      <ProformaInvoiceApprovalDialog open={approvalOpen} pi={pi} onClose={() => setApprovalOpen(false)} />
      <ProformaInvoicePdfPreview open={pdfOpen} pi={pi} onClose={() => setPdfOpen(false)} />
      <AdvancePaymentFormDialog open={paymentOpen} pi={pi} onClose={() => setPaymentOpen(false)} />
      <PdfViewerModal open={mdPdfOpen} url={pi.mdApprovalPdfUrl} title={`${pi.piNumber} — advance payment approval`} onClose={() => setMdPdfOpen(false)} />
    </Box>
  );
};

export default ProformaInvoiceDetail;
