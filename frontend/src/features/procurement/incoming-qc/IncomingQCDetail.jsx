import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Chip,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
} from '@mui/material';
import {
  ArrowLeft, Pencil, ClipboardCheck, Ban, Boxes, FileText, PackageCheck, FileDown,
} from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetIncomingQcByIdQuery,
  useCancelIncomingQcMutation,
  useGetInventoryMovementsByRefQuery,
  useGetVendorInvoicesByQcQuery,
  useGetGrnByIdQuery,
} from '../../../store/api/procurementApi';
import { QcStatusChip, QcResultChip, fmtDate } from './qcMeta';
import { fileHref } from '../indents/indentMeta';
import IncomingQCFormDialog from './IncomingQCFormDialog';
import IncomingQCCompleteDialog from './IncomingQCCompleteDialog';
import IncomingQCPdfPreview from './IncomingQCPdfPreview';
import VendorInvoiceFormDialog from '../vendor-invoices/VendorInvoiceFormDialog';
import MarkInvoiceReceivedDialog from '../grn/MarkInvoiceReceivedDialog';
import { ReceiptText } from 'lucide-react';
import NextStepBanner from '../components/NextStepBanner';
import { pfmsPageSx } from '../pfmsTheme';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';
import { frozenRule, frozenStockText } from '../../../utils/unitConversion';
import QcProofFiles from './QcProofFiles';
import { qcProofDocs } from './qcForm';

// The Incoming QC page is step 1.09.
const QC_RANGE = [9, 9];

const IncomingQCDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/incoming-qc?view=records');
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading } = useGetIncomingQcByIdQuery(id);
  const qc = data?.data;
  const [cancelQc] = useCancelIncomingQcMutation();

  const isCompleted = qc && ['PASSED', 'FAILED', 'PARTIAL'].includes(qc.qcStatus);
  const isService = qc?.sourceType === 'SERVICE';
  const { data: movRes } = useGetInventoryMovementsByRefQuery({ refType: 'INCOMING_QC', refId: id }, { skip: !isCompleted || isService });
  const movements = movRes?.data || [];

  const [formOpen, setFormOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const qcPassed = qc && ['PASSED', 'PARTIAL'].includes(qc.qcStatus);
  const { data: invByQcRes } = useGetVendorInvoicesByQcQuery(id, { skip: !qcPassed });
  const existingInvoice = (invByQcRes?.data || [])[0] || null;
  // Step 1.10: until the GRN's vendor invoice is marked received, "Create Invoice" (now Bill Passing, 1.11) is not open.
  const { data: grnRes } = useGetGrnByIdQuery(qc?.grnId, { skip: !qcPassed || !qc?.grnId || Boolean(existingInvoice) });
  const invoiceNotReceived = (grnRes?.data?.invoiceReceivedEffective ?? grnRes?.data?.invoiceReceived) === false;
  const [receivedOpen, setReceivedOpen] = useState(false);
  const viewStep = usePfmsViewingStep(QC_RANGE, 9);
  // Opened from an FMS task (?fmsTask=…) — only then show the task's doer card.
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!qc) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Incoming QC not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/incoming-qc?view=records')}>Back to list</Button>
      </Box>
    );
  }

  const editable = ['DRAFT', 'IN_PROGRESS'].includes(qc.qcStatus);
  // Step 1.09 is done once the QC is completed (passed / partial / failed).
  const viewDone = Boolean(isCompleted);
  const handleCancel = async () => {
    try { await cancelQc({ id: qc._id }).unwrap(); enqueueSnackbar('QC cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const goGrn = () => qc.grnId && navigate(`/procurement/grns/${qc.grnId}`);
  // A GRN's QC is entered on the GRN page, directly under the GRN.
  const onGrnPage = editable && Boolean(qc.grnId);
  const openGrnQc = () => navigate(`/procurement/grns/${qc.grnId}#qc`);
  const nextStep = (() => {
    if (onGrnPage) {
      return { tone: 'info', title: 'Next: complete this QC on the GRN page',
        desc: 'Incoming QC is recorded directly under its GRN — open the GRN to resume this draft.',
        primary: { label: 'Open GRN & QC', icon: <ClipboardCheck size={16} />, onClick: openGrnQc } };
    }
    if (editable) {
      return { tone: 'info', title: 'Next: complete the QC inspection (Step 1.9)',
        desc: 'Record accepted / rejected quantities and the overall result, then complete the QC.',
        primary: { label: 'Complete QC', icon: <ClipboardCheck size={16} />, onClick: () => setCompleteOpen(true) },
        secondary: { label: 'Edit', onClick: () => setFormOpen(true) } };
    }
    if (qc.qcStatus === 'CANCELLED') return null;
    // Invoice pricing (rate/GST) is sourced from the PO line — a QC raised from
    // a W/O PO GRN has none, so invoicing is not yet supported for it.
    const isWithoutPo = qc.grnId && !qc.poId;
    if (qcPassed && !existingInvoice && isWithoutPo) {
      return { tone: 'info', title: 'QC passed — Vendor Invoice is not yet supported for a W/O PO GRN',
        desc: 'Invoice pricing is sourced from the Purchase Order line, and this GRN has none. Contact an administrator if this material still needs to be invoiced.',
        secondary: qc.grnId ? { label: 'View GRN', onClick: goGrn } : null };
    }
    if (qcPassed && !existingInvoice && invoiceNotReceived) {
      return { tone: 'info', title: 'QC passed — waiting for the vendor invoice (Step 1.10)',
        desc: 'Mark Invoice Received once the vendor’s invoice arrives. Bill Passing (Step 1.11) starts after that — the invoice itself is entered there.',
        primary: { label: 'Mark Invoice Received', icon: <ReceiptText size={16} />, onClick: () => setReceivedOpen(true) },
        secondary: qc.grnId ? { label: 'View GRN', onClick: goGrn } : null };
    }
    if (qcPassed && !existingInvoice) {
      return { tone: 'success', title: 'QC passed — next: Bill Passing Voucher (Step 1.11)',
        desc: 'Enter the vendor’s tax invoice for the accepted material — its voucher is prepared from it.',
        primary: { label: 'Create Voucher', icon: <ReceiptText size={16} />, onClick: () => setInvoiceOpen(true) },
        secondary: qc.grnId ? { label: 'View GRN', onClick: goGrn } : null };
    }
    if (qcPassed && existingInvoice) {
      return { tone: 'success', title: 'Vendor Invoice recorded — track payment & accounting',
        desc: 'The invoice exists. Follow it through advance/payment and voucher in Vendor Invoices.',
        primary: { label: 'View Invoice', icon: <ReceiptText size={16} />, onClick: () => navigate(`/procurement/vendor-invoices/${existingInvoice._id}`) },
        secondary: { label: 'All Vendor Invoices', onClick: () => navigate('/purchase-fms/vendor-invoices') } };
    }
    if (qc.qcStatus === 'FAILED') {
      return { tone: 'warn', title: 'QC failed — rejected quantity returned to stock',
        desc: 'No vendor invoice is needed for rejected material. Review the GRN if a replacement is required.',
        primary: qc.grnId ? { label: 'View GRN', icon: <PackageCheck size={16} />, onClick: goGrn } : null };
    }
    return null;
  })();

  return (
    <Box sx={{ ...pfmsPageSx, p: { xs: 1.5, md: 2.5 } }}>
      {/* Header — number, status pills, the step being viewed, and the QC's actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<ClipboardCheck size={20} />}
        title={qc.qcNumber}
        subject={qc.vendorName}
        step={viewStep}
        chips={(
          <>
            <QcStatusChip status={qc.qcStatus} />
            <QcResultChip result={qc.overallResult} />
          </>
        )}
        actions={(
          <>
            {qc.grnId && <Button variant="outlined" startIcon={<PackageCheck size={16} />} onClick={() => navigate(`/procurement/grns/${qc.grnId}`)}>View GRN</Button>}
            {onGrnPage && <Button variant="contained" startIcon={<ClipboardCheck size={16} />} onClick={openGrnQc}>Open GRN &amp; QC</Button>}
            {editable && !onGrnPage && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {editable && !onGrnPage && <Button variant="contained" color="success" startIcon={<ClipboardCheck size={16} />} onClick={() => setCompleteOpen(true)}>Complete QC</Button>}
            {qc.qcPdfUrl && <Button variant="outlined" startIcon={<FileDown size={16} />} onClick={() => setPdfOpen(true)}>QC Report</Button>}
            {qcPassed && existingInvoice && <Button variant="outlined" startIcon={<ReceiptText size={16} />} onClick={() => navigate(`/procurement/vendor-invoices/${existingInvoice._id}`)}>View Invoice</Button>}
            {qcPassed && !existingInvoice && !(qc.grnId && !qc.poId) && <Button variant="contained" startIcon={<ReceiptText size={16} />} onClick={() => (invoiceNotReceived ? setReceivedOpen(true) : setInvoiceOpen(true))}>{invoiceNotReceived ? 'Mark Invoice Received' : 'Create Voucher'}</Button>}
            {editable && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={handleCancel}>Cancel</Button>}
          </>
        )}
      />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* QC details as coloured tiles: QC · Linkage (GRN / PO / PI / Indent,
            or Service / Indent) · Vendor · Quantities — with every section of
            this step inside the same card. */}
        <PfmsDetailsCard
          icon={<FileText size={18} />}
          title="QC details"
          sections={[{
            key: 'qc',
            groups: [
              {
                key: 'qc', label: 'QC', tone: 'blue', tiles: [
                  { label: 'QC Date', value: fmtDate(qc.qcDate) },
                  { label: 'Result', value: <QcResultChip result={qc.overallResult} /> },
                  { label: 'Completed At', value: fmtDate(qc.completedAt) },
                  { label: 'Checked By', value: qc.checkedByName || '—' },
                  { label: 'Prepared By', value: qc.preparedBy || '—' },
                  isService ? { label: 'Source', value: 'Service' } : { label: 'Warehouse', value: qc.warehouse || 'MAIN' },
                  ...(qc.remarks ? [{ label: 'Remarks', value: qc.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
                  { label: isService ? 'Vendor / Provider' : 'Vendor', value: qc.vendorName || '—' },
                ],
              },
              isService ? {
                key: 'link', label: 'Service · Indent', tone: 'purple', tiles: [
                  // Legacy QCs raised through the retired Service Completion step
                  ...(qc.serviceCompletionNumber ? [{ label: 'Service Completion', value: qc.serviceCompletionNumber }] : []),
                  { label: 'Indent', value: qc.indentId
                    ? <Box component="span" sx={{ color: 'primary.main', cursor: 'pointer', fontWeight: 700 }} onClick={() => navigate(`/procurement/indents/${qc.indentId}`)}>{qc.indentNumber || 'View'}</Box>
                    : (qc.indentNumber || '—') },
                  ...(qc.qcReportDocument?.fileUrl ? [{ label: 'Service Report', value: <Box component="a" href={fileHref(qc.qcReportDocument.fileUrl)} target="_blank" rel="noopener" sx={{ color: 'primary.main', fontWeight: 700 }}>{qc.qcReportDocument.fileName || 'View'}</Box> }] : []),
                ],
              } : {
                key: 'link', label: 'GRN · PO · PI · Indent', tone: 'purple', tiles: [
                  { label: 'GRN', value: qc.grnNumber || '—' },
                  { label: 'PO', value: qc.grnId && !qc.poId ? 'Without PO' : (qc.poNumber || '—') },
                  { label: 'PI', value: qc.piId
                    ? <Box component="span" sx={{ color: 'primary.main', cursor: 'pointer', fontWeight: 700 }} onClick={() => navigate(`/procurement/proforma-invoices/${qc.piId}`)}>{qc.piNumber || 'View'}</Box>
                    : (qc.piNumber || '—') },
                  { label: 'Indent', value: qc.indentNumber || '—' },
                  // Every proof file of the QC, each with View + Download (shared with the GRN page).
                  ...(qcProofDocs(qc).length ? [{ label: 'QC Report / Photo', value: <QcProofFiles docs={qcProofDocs(qc)} label="" compact /> }] : []),
                ],
              },
              {
                key: 'qty', label: 'Quantities', tone: 'green', tiles: [
                  { label: isService ? 'Requested / Accepted / Rejected' : 'Received / Accepted / Rejected', value: [qc.totalReceived, qc.totalAccepted, qc.totalRejected].map((n) => (n ?? '—')).join(' / '), wide: true },
                  ...(!isService && qc.totalRework > 0 ? [{ label: 'Rework (earlier form)', value: qc.totalRework }] : []),
                ],
              },
            ],
          }]}
        >
        {/* QC item table */}
        <PfmsDetailsSection icon={<ClipboardCheck size={16} />} title={`Inspection (${qc.items?.length || 0})`} testId="qc-inspection-section">
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>#</TableCell>
                  <TableCell>Item</TableCell>
                  <TableCell>SKU</TableCell>
                  <TableCell align="right">{isService ? 'Requested' : 'Received'}</TableCell>
                  <TableCell align="right">Accepted</TableCell>
                  <TableCell align="right">Rejected</TableCell>
                  <TableCell align="right">Rework</TableCell>
                  {isService ? (
                    <TableCell>Remarks</TableCell>
                  ) : (
                    <>
                      <TableCell>Remark</TableCell>
                      <TableCell>Defect</TableCell>
                      <TableCell>Severity</TableCell>
                      <TableCell>Stock Movement</TableCell>
                    </>
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {(qc.items || []).map((it, i) => (
                  <TableRow key={it._id || i} hover>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>
                      {it.itemName}{!isService && it.batchNo ? <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>Batch {it.batchNo}</Typography> : null}
                      {/* Received in the purchase unit — the frozen rule and the stock it became. */}
                      {frozenRule(it) ? (
                        <Typography variant="caption" data-testid="qc-line-conversion" sx={{ display: 'block', fontWeight: 700, color: '#0f766e' }}>
                          {frozenRule(it)} · accepted {it.acceptedQty} {it.unit} {it.stockInQty != null ? `= ${it.stockInQty} ${it.stockUnit}` : frozenStockText(it, it.acceptedQty)}
                        </Typography>
                      ) : null}
                    </TableCell>
                    <TableCell><Typography variant="body2" color="primary.main" fontWeight={700}>{it.skuCode || '—'}</Typography></TableCell>
                    <TableCell align="right">{it.receivedQty}</TableCell>
                    <TableCell align="right" sx={{ color: '#0f766e', fontWeight: 700 }}>{it.acceptedQty}</TableCell>
                    <TableCell align="right" sx={{ color: it.rejectedQty > 0 ? '#be123c' : 'text.secondary', fontWeight: it.rejectedQty > 0 ? 700 : 400 }}>{it.rejectedQty}</TableCell>
                    <TableCell align="right" sx={{ color: it.reworkQty > 0 ? '#b45309' : 'text.secondary' }}>{it.reworkQty}</TableCell>
                    {isService ? (
                      <TableCell><Typography variant="body2" color="text.secondary">{it.qcRemarks || '—'}</Typography></TableCell>
                    ) : (
                      <>
                        <TableCell><Typography variant="body2" color="text.secondary">{it.qcRemarks || '—'}</Typography></TableCell>
                        <TableCell>{it.defectType || '—'}</TableCell>
                        <TableCell>{it.defectSeverity ? <Chip size="small" variant="outlined" label={it.defectSeverity} /> : '—'}</TableCell>
                        {/* IN = this QC posted the accepted qty (QC-gated GRN); OUT = it moved the
                            rejected qty back out (GRN completed before QC-gated posting). */}
                        <TableCell data-testid="qc-line-movement"><Typography variant="body2" color="text.secondary">
                          {it.stockInMovementNumber ? `IN ${it.stockInMovementNumber}` : it.inventoryMovementNumber ? `OUT ${it.inventoryMovementNumber}` : '—'}
                        </Typography></TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </PfmsDetailsSection>

        {/* Inventory movements for rejected qty */}
        {isCompleted && (
          <PfmsDetailsSection icon={<Boxes size={16} />} title={`Inventory Movements — Rejected Qty (${movements.length})`} testId="qc-rejected-movements-section">
            {movements.length ? (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Movement No</TableCell>
                      <TableCell>SKU</TableCell>
                      <TableCell>Txn</TableCell>
                      <TableCell align="right">Qty Out</TableCell>
                      <TableCell align="right">Balance After</TableCell>
                      <TableCell>Warehouse</TableCell>
                      <TableCell>Batch</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {movements.map((m) => (
                      <TableRow key={m._id} hover>
                        <TableCell><Typography variant="body2" fontWeight={700} color="primary.main">{m.movementNumber}</Typography></TableCell>
                        <TableCell>{m.skuCode || m.skuName || '—'}</TableCell>
                        <TableCell><Chip size="small" color="error" variant="outlined" label={m.txnType} sx={{ fontWeight: 700 }} /></TableCell>
                        <TableCell align="right" sx={{ color: '#be123c', fontWeight: 700 }}>-{m.quantity}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{m.balanceAfter}</TableCell>
                        <TableCell>{m.warehouse}</TableCell>
                        <TableCell>{m.batchNo || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Typography variant="body2" color="text.disabled">No rejected-qty stock-out — nothing was rejected, or (on a QC-gated GRN) rejected quantities never entered stock.</Typography>
            )}
          </PfmsDetailsSection>
        )}

        {/* Opened from an FMS task: that task's context + the way back to
            My FMS Tasks (unchanged component, only in that case). */}
        {fromTask ? (
          <PfmsDetailsSection>
            <FmsDoerCard entityType="QC" entityId={id} />
          </PfmsDetailsSection>
        ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="QC" taskEntityType="QC" entityId={id} record={qc}
          upTo={viewStep} viewDone={viewDone}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      <IncomingQCFormDialog open={formOpen} qc={qc} onClose={() => setFormOpen(false)} />
      <IncomingQCCompleteDialog open={completeOpen} qc={qc} onClose={() => setCompleteOpen(false)} />
      <IncomingQCPdfPreview open={pdfOpen} qc={qc} onClose={() => setPdfOpen(false)} />
      <MarkInvoiceReceivedDialog open={receivedOpen} grn={grnRes?.data} onClose={() => setReceivedOpen(false)} />
      <VendorInvoiceFormDialog open={invoiceOpen} presetQc={qc ? { _id: qc._id, qcNumber: qc.qcNumber, vendorName: qc.vendorName, grnNumber: qc.grnNumber, poNumber: qc.poNumber, piId: qc.piId } : null} onClose={() => setInvoiceOpen(false)} />
    </Box>
  );
};

export default IncomingQCDetail;
