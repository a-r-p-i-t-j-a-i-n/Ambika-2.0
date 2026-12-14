import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress,
} from '@mui/material';
import {
  ArrowLeft, Ban, Wallet, Banknote, ExternalLink, FileDown,
} from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetFinalPaymentByIdQuery,
  useCancelFinalPaymentMutation,
  useGenerateFinalPaymentPdfMutation,
} from '../../../store/api/procurementApi';
import { fileHref } from '../indents/indentMeta';
import { PaymentStatusChip, paymentModeLabel, fmtINR, fmtDate } from './paymentMeta';
import PdfViewerModal from '../common/PdfViewerModal';
import NextStepBanner from '../components/NextStepBanner';
import { pfmsPageSx } from '../pfmsTheme';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';

// Same vertical rhythm as the other Purchase FMS detail pages.
const SECTION_GAP = 2;

const FinalPaymentDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/final-payments');
  const { enqueueSnackbar } = useSnackbar();
  const { data, isLoading } = useGetFinalPaymentByIdQuery(id);
  const p = data?.data;
  const [cancelPayment, { isLoading: cancelling }] = useCancelFinalPaymentMutation();
  const [genPdf, { isLoading: generating }] = useGenerateFinalPaymentPdfMutation();
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptUrl, setReceiptUrl] = useState('');
  // Step 1.13 — the only step this page shows.
  const viewStep = usePfmsViewingStep([13, 13], 13);

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!p) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Payment not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/final-payments')}>Back to list</Button>
      </Box>
    );
  }

  const handleCancel = async () => {
    try { await cancelPayment({ id: p._id }).unwrap(); enqueueSnackbar('Payment cancelled — amount reversed', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — Final Payment is the last Purchase FMS step: there is
  // no further entity to create. A remaining balance loops back to the
  // Voucher (where the next payment is recorded); no balance means the
  // workflow is finished for this voucher. ──
  const nextStep = (() => {
    if (!p.voucherId) return null;
    if (p.paymentStatus === 'CANCELLED') {
      return { tone: 'info', title: 'Payment cancelled — amount reversed',
        desc: 'The balance has been restored on the voucher. Record a new payment there if needed.',
        primary: { label: 'View Voucher', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${p.voucherId}`) } };
    }
    if (Number(p.balanceAfterPayment) > 0) {
      return { tone: 'warn', title: 'Balance remains — continue on the voucher',
        desc: `${fmtINR(p.balanceAfterPayment)} is still pending. Record the next payment from the voucher.`,
        primary: { label: 'Go to Voucher', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${p.voucherId}`) } };
    }
    return { tone: 'success', title: 'Workflow complete — voucher fully settled',
      desc: 'No further payment is due for this voucher.',
      primary: { label: 'View Voucher', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${p.voucherId}`) } };
  })();

  // Open the stored receipt in the modal, or generate one on demand (e.g. older payments).
  const handleReceipt = async () => {
    if (p.paymentPdfUrl) { setReceiptUrl(p.paymentPdfUrl); setReceiptOpen(true); return; }
    setReceiptUrl('');
    setReceiptOpen(true);
    try {
      const res = await genPdf({ id: p._id }).unwrap();
      const url = res?.data?.paymentPdfUrl;
      if (url) setReceiptUrl(url);
      else { setReceiptOpen(false); enqueueSnackbar('Receipt generated', { variant: 'success' }); }
    } catch (err) {
      setReceiptOpen(false);
      enqueueSnackbar(err?.data?.message || 'Failed to generate receipt', { variant: 'error' });
    }
  };

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status, the step being viewed, and the actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<Wallet size={20} />}
        title={p.paymentNumber}
        subject={p.vendorName}
        step={viewStep}
        chips={<PaymentStatusChip status={p.paymentStatus} />}
        actions={(
          <>
            <Button variant="contained" startIcon={generating ? <CircularProgress size={16} color="inherit" /> : <FileDown size={16} />} onClick={handleReceipt} disabled={generating}>
              {p.paymentPdfUrl ? 'Receipt PDF' : 'Generate Receipt'}
            </Button>
            {p.voucherId && <Button variant="outlined" startIcon={<Banknote size={16} />} onClick={() => navigate(`/procurement/vouchers/${p.voucherId}`)}>View Voucher</Button>}
            {p.proofDocument?.fileUrl && <Button variant="outlined" startIcon={<ExternalLink size={16} />} href={fileHref(p.proofDocument.fileUrl)} target="_blank" rel="noopener">Proof</Button>}
            {p.paymentStatus !== 'CANCELLED' && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={handleCancel} disabled={cancelling}>Cancel</Button>}
          </>
        )}
      />

      {/* One vertical stack: Payment details (tiles) → Activity history. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<Wallet size={18} />}
          title="Payment details"
          sections={[{
            key: 'payment',
            groups: [
              {
                key: 'payment', label: 'Payment', tone: 'blue', tiles: [
                  { label: 'Status', value: <PaymentStatusChip status={p.paymentStatus} /> },
                  { label: 'Payment Date', value: fmtDate(p.paymentDate) },
                  { label: 'Mode', value: paymentModeLabel(p.paymentMode) },
                  { label: 'Reference No', value: p.paymentReferenceNumber || '—' },
                  { label: 'Performed By', value: p.performedByName || '—' },
                  {
                    label: 'Proof',
                    value: p.proofDocument?.fileUrl
                      ? <Button size="small" startIcon={<ExternalLink size={13} />} href={fileHref(p.proofDocument.fileUrl)} target="_blank" rel="noopener" sx={{ p: 0, minWidth: 0, textTransform: 'none' }}>{p.proofDocument.fileName || 'View'}</Button>
                      : '—',
                  },
                  ...(p.remarks ? [{ label: 'Remarks', value: p.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'settlement', label: 'Settlement', tone: 'green', tiles: [
                  { label: 'Previous Balance', value: fmtINR(p.previousBalance) },
                  { label: 'Paid Amount', value: <Box component="span" sx={{ color: '#16a34a' }}>{fmtINR(p.paidAmount)}</Box> },
                  { label: 'Balance After', value: <Box component="span" sx={{ color: p.balanceAfterPayment > 0 ? '#b45309' : '#16a34a' }}>{fmtINR(p.balanceAfterPayment)}</Box> },
                ],
              },
              {
                key: 'linkage', label: 'Vendor & linkage', tone: 'teal', tiles: [
                  { label: 'Vendor', value: p.vendorName || '—' },
                  { label: 'Voucher', value: p.voucherNumber || '—' },
                  { label: 'Invoice', value: p.invoiceNumber || '—' },
                  // Direct Purchase / expense vouchers have no PO — no empty reference.
                  ...(p.poNumber ? [{ label: 'PO', value: p.poNumber }] : []),
                ],
              },
            ],
          }]}
        />

        {/* A recorded payment (part / full / short-completed) finishes 1.13;
            a cancelled one does not. */}
        <PfmsActivityHistory
          entityType="FINAL_PAYMENT" entityId={p._id} record={p}
          upTo={viewStep} viewDone={p.paymentStatus !== 'CANCELLED'}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      <PdfViewerModal
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        url={receiptUrl}
        loading={generating && !receiptUrl}
        title={`Payment Receipt — ${p.paymentNumber}`}
        fileName={p.paymentPdfFileName}
      />
    </Box>
  );
};

export default FinalPaymentDetail;
