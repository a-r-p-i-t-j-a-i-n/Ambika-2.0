import React, { useEffect, useState } from 'react';
import {
  Drawer, Box, Typography, IconButton, Button, Divider, Alert, CircularProgress, Grid,
  Table, TableHead, TableBody, TableRow, TableCell,
} from '@mui/material';
import { X, ExternalLink, Eye, CheckCircle2, ShieldCheck, Wallet, History, PenTool } from 'lucide-react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { useSnackbar } from 'notistack';
import {
  useGetApprovalQuery, useGetGrnByIdQuery, useGetVoucherByIdQuery, useGetProformaInvoiceByIdQuery,
  usePreviewSignedDocumentMutation, useSignDocumentMutation,
} from '../../../store/api/procurementApi';
import SignDocumentDialog from './SignDocumentDialog';
import PdfViewerModal from '../common/PdfViewerModal';
import PurchaseOrderApprovalDialog from '../purchase-orders/PurchaseOrderApprovalDialog';
import { fmtDate, fmtTime } from './approvalMeta';
import { isMdUser, fmtINR, isEngineRow, MD_PHASE_BY_KEY } from './mdApprovalMeta';
import MdViewStatusChip from './MdViewStatusChip';
import { expenseTypeOf, expenseTypeMeta } from '../vouchers/voucherMeta';
import { PFMS, pfmsTableHeadSx } from '../pfmsTheme';

const Field = ({ label, value }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography sx={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', color: PFMS.sub, mb: 0.25 }}>{label}</Typography>
    <Typography component="div" sx={{ fontSize: '0.85rem', fontWeight: 600, color: PFMS.ink, wordBreak: 'break-word' }}>{value || '—'}</Typography>
  </Box>
);

const Section = ({ title, children }) => (
  <Box sx={{ mt: 2.5 }}>
    <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: PFMS.sub, mb: 1 }}>{title}</Typography>
    {children}
  </Box>
);

const HISTORY_LABEL = { SIGNED: 'Approved & signed', SIGNATURE_REPLACED: 'Signature replaced', SIGNATURE_REMOVED: 'Signature removed' };
// Audit: which signature / stamp the signed PDF carries.
const SIGNATURE_LABEL = { DEFAULT: 'Default signature', DRAWN: 'Drawn signature', UPLOADED: 'Uploaded signature' };
const STAMP_LABEL = { IMAGE: 'Company stamp', GENERATED: 'Generated stamp', NONE: 'No stamp' };

/** GRN content: references + received lines. */
const GrnContent = ({ id }) => {
  const { data, isLoading } = useGetGrnByIdQuery(id, { skip: !id });
  const g = data?.data;
  if (isLoading) return <CircularProgress size={18} />;
  if (!g) return null;
  const items = (g.items || []).filter((it) => Number(it.receivedQty) > 0);
  return (
    <>
      <Grid container spacing={2}>
        <Grid item xs={6}><Field label="PO" value={(g.poNumbers?.length ? g.poNumbers : [g.poNumber]).filter(Boolean).join(', ')} /></Grid>
        <Grid item xs={6}><Field label="Vendor Invoice / Challan" value={g.invoiceNumber} /></Grid>
        <Grid item xs={6}><Field label="GRN Status" value={String(g.grnStatus || '').replace(/_/g, ' ')} /></Grid>
        <Grid item xs={6}><Field label="QC Status" value={g.qcStatus} /></Grid>
      </Grid>
      {items.length > 0 && (
        <Box sx={{ mt: 1.5, overflowX: 'auto', border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={pfmsTableHeadSx}>Item</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Received</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Rate</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Amount</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((it, i) => (
                <TableRow key={it._id || i}>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{it.itemName}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }} align="right">{it.receivedQty} {it.unit}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }} align="right">{fmtINR(it.rate)}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', fontWeight: 700 }} align="right">{fmtINR(it.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </>
  );
};

/** Voucher content: references + the payable breakdown and payment progress. */
const VoucherContent = ({ id }) => {
  const { data, isLoading } = useGetVoucherByIdQuery(id, { skip: !id });
  const v = data?.data;
  if (isLoading) return <CircularProgress size={18} />;
  if (!v) return null;
  const expense = v.voucherType === 'EXPENSE';
  const direct = v.voucherType === 'DIRECT_PURCHASE';
  return (
    <Grid container spacing={2}>
      {direct ? (
        <>
          <Grid item xs={6}><Field label="Voucher Type" value="Direct Purchase (no Indent / PO / GRN)" /></Grid>
          <Grid item xs={6}><Field label="Vendor Invoice" value={[v.invoiceNumber, v.invoiceDate ? fmtDate(v.invoiceDate) : ''].filter(Boolean).join(' · ')} /></Grid>
          <Grid item xs={4}><Field label="Taxable" value={fmtINR(v.taxableAmount)} /></Grid>
          <Grid item xs={4}><Field label="Tax" value={fmtINR(v.taxAmount)} /></Grid>
          <Grid item xs={4}><Field label="Items" value={String((v.items || []).length)} /></Grid>
          {(v.items || []).length > 0 && (
            <Grid item xs={12}>
              <Box sx={{ overflowX: 'auto', border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      {['Item', 'Qty', 'Rate', 'GST %', 'Line Total'].map((h, i) => (
                        <TableCell key={h} sx={{ fontWeight: 700, fontSize: '0.72rem' }} align={i ? 'right' : 'left'}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {v.items.map((it, i) => (
                      <TableRow key={it._id || i}>
                        <TableCell sx={{ fontSize: '0.78rem' }}>{it.itemName}{it.skuCode ? ` (${it.skuCode})` : ''}</TableCell>
                        <TableCell sx={{ fontSize: '0.78rem' }} align="right">{it.quantity} {it.unit}</TableCell>
                        <TableCell sx={{ fontSize: '0.78rem' }} align="right">{fmtINR(it.rate)}</TableCell>
                        <TableCell sx={{ fontSize: '0.78rem' }} align="right">{it.gstRate}</TableCell>
                        <TableCell sx={{ fontSize: '0.78rem', fontWeight: 700 }} align="right">{fmtINR(it.lineTotal)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </Grid>
          )}
        </>
      ) : expense ? (
        <>
          <Grid item xs={6}><Field label="Expense Type" value={expenseTypeMeta(expenseTypeOf(v)).label} /></Grid>
          <Grid item xs={6}><Field label="Against" value={[v.poNumber, ...(v.grnNumbers || [])].filter(Boolean).join(' · ') || 'Without PO / GRN'} /></Grid>
          <Grid item xs={6}><Field label="Expense Category" value={v.expenseCategory} /></Grid>
          <Grid item xs={6}><Field label="Bill No." value={v.expenseInvoiceNo} /></Grid>
        </>
      ) : (
        <>
          <Grid item xs={6}><Field label="Vendor Invoice" value={v.invoiceNumber} /></Grid>
          <Grid item xs={6}><Field label="PO / GRN" value={[v.poNumber, ...(v.grnNumbers || [])].filter(Boolean).join(' · ')} /></Grid>
          <Grid item xs={4}><Field label="Invoice Amount" value={fmtINR(v.invoiceAmount)} /></Grid>
          <Grid item xs={4}><Field label="Advance" value={fmtINR(v.advancePaid)} /></Grid>
          <Grid item xs={4}><Field label="Debit Note" value={fmtINR(v.debitNoteAmount)} /></Grid>
        </>
      )}
      <Grid item xs={4}><Field label="Net Payable" value={fmtINR(v.netPayableAmount)} /></Grid>
      <Grid item xs={4}><Field label="Paid" value={fmtINR(v.paidAmount)} /></Grid>
      <Grid item xs={4}><Field label="Balance" value={fmtINR(v.balanceAmount)} /></Grid>
      <Grid item xs={6}><Field label="Tally Entry" value={v.tallyEntryStatus} /></Grid>
      <Grid item xs={6}><Field label="Payment Terms / Due" value={[v.paymentTerms, v.dueDate ? fmtDate(v.dueDate) : ''].filter(Boolean).join(' · ')} /></Grid>
    </Grid>
  );
};

/** Proforma Invoice content (advance payment): references, lines, advance progress, the vendor's PI. */
const PiContent = ({ id, onOpenPdf }) => {
  const { data, isLoading } = useGetProformaInvoiceByIdQuery(id, { skip: !id });
  const pi = data?.data;
  if (isLoading) return <CircularProgress size={18} />;
  if (!pi) return null;
  return (
    <>
      <Grid container spacing={2}>
        <Grid item xs={6}><Field label="PO / Indent" value={[pi.poNumber, pi.indentNumber].filter(Boolean).join(' · ')} /></Grid>
        <Grid item xs={6}><Field label="PI Approved By" value={pi.approvedBy ? `${pi.approvedBy} · ${fmtDate(pi.approvedAt)}` : ''} /></Grid>
        <Grid item xs={4}><Field label="PI Total" value={fmtINR(pi.totalValue)} /></Grid>
        <Grid item xs={4}><Field label="Advance Paid" value={fmtINR(pi.paidAmount)} /></Grid>
        <Grid item xs={4}><Field label="Balance" value={fmtINR(pi.balanceAmount)} /></Grid>
      </Grid>
      {(pi.items || []).length > 0 && (
        <Box sx={{ mt: 1.5, overflowX: 'auto', border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={pfmsTableHeadSx}>Item</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Qty</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Rate</TableCell>
                <TableCell sx={pfmsTableHeadSx} align="right">Amount</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pi.items.map((it, i) => (
                <TableRow key={it._id || i}>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{it.itemName}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }} align="right">{it.quantity} {it.unit}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }} align="right">{fmtINR(it.rate)}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', fontWeight: 700 }} align="right">{fmtINR(it.lineAmount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      {pi.piDocument?.fileUrl && (
        <Button size="small" variant="text" startIcon={<Eye size={14} />} sx={{ mt: 1 }}
          onClick={() => onOpenPdf({ url: pi.piDocument.fileUrl, title: `${pi.piNumber} — vendor PI document` })}>
          Vendor PI document
        </Button>
      )}
    </>
  );
};

/**
 * One MD approval in full — the document's details, its workflow position,
 * the approval audit trail, the PDF, and (for the MD, while pending) Approve.
 * Approve reuses the existing SignDocumentDialog → POST /approvals/:type/:id/sign,
 * which the server restricts to MD users.
 */
// What the drawer says about an approval that lives in its own record (not the MD sign-off engine).
const RECORD_NOTE = {
  PO: 'Purchase Order approval — decided by the PO approvers or the MD (a new-vendor PO by the MD or the purchase approver). Approve or reject it here or from Purchase Orders.',
  RATE_CHANGE: 'Rate / unit change request — the PO cannot be approved until it is decided. Decide it on the Purchase Approval page.',
  VENDOR_INVOICE: 'Vendor invoice approval — decided by the invoice approvers on the Vendor Invoices page. Shown here for visibility.',
};
const OPEN_LABEL = { PO: 'Open purchase order', RATE_CHANGE: 'Open Purchase Approval', VENDOR_INVOICE: 'Open vendor invoice' };

/** PO / rate change / vendor invoice row: the record's own decision, no MD signature. */
const RecordApprovalDrawerBody = ({ row, onClose }) => {
  const navigate = useNavigate();
  const [poOpen, setPoOpen] = useState(false);
  const phase = MD_PHASE_BY_KEY[row.phase];
  const pending = row.approvalStatus === 'PENDING';
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }} data-testid="md-approval-drawer" data-source={row.source}>
      <Box sx={{ px: 2.5, py: 2, display: 'flex', alignItems: 'flex-start', gap: 1.5, borderBottom: `1px solid ${PFMS.line}` }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: PFMS.sub }}>{row.documentLabel} · {phase ? `${phase.code} ${phase.label}` : row.module}</Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 0.25 }}>
            <Typography sx={{ fontSize: '1.1rem', fontWeight: 800, color: PFMS.ink }}>{row.documentNumber || '—'}</Typography>
            <MdViewStatusChip status={row.approvalStatus} />
          </Box>
        </Box>
        <IconButton onClick={onClose} aria-label="Close"><X size={18} /></IconButton>
      </Box>
      <Box sx={{ flex: 1, overflowY: 'auto', px: 2.5, pb: 2.5 }}>
        <Alert severity={pending ? 'warning' : 'info'} icon={<ShieldCheck size={18} />} sx={{ mt: 2 }}>{RECORD_NOTE[row.source]}</Alert>
        <Section title="Summary">
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}><Field label="Vendor" value={row.vendorName} /></Grid>
            <Grid item xs={6} sm={3}><Field label="Amount" value={fmtINR(row.amount)} /></Grid>
            <Grid item xs={6} sm={3}><Field label="Document Date" value={fmtDate(row.documentDate)} /></Grid>
            <Grid item xs={6}><Field label="Requested By" value={row.requestedByName} /></Grid>
            <Grid item xs={6}><Field label="Requested On" value={`${fmtDate(row.requestedAt)} ${fmtTime(row.requestedAt)}`} /></Grid>
            <Grid item xs={12}><Field label="Workflow Status" value={row.workflowLabel} /></Grid>
            {row.source === 'RATE_CHANGE' && row.requestedRate != null && (
              <Grid item xs={12}><Field label="Requested Rate" value={`${fmtINR(row.requestedRate)}${row.unit ? ` / ${row.unit}` : ''}`} /></Grid>
            )}
          </Grid>
        </Section>
        <Section title="Decision">
          {pending ? (
            <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>Awaiting a decision since {fmtDate(row.requestedAt)}.</Typography>
          ) : (
            <Grid container spacing={2}>
              <Grid item xs={6}><Field label={row.approvalStatus === 'REJECTED' ? 'Rejected By' : 'Approved By'} value={row.decidedByName} /></Grid>
              <Grid item xs={6}><Field label="On" value={row.decidedAt ? `${fmtDate(row.decidedAt)} ${fmtTime(row.decidedAt)}` : ''} /></Grid>
              {row.decisionRemarks && <Grid item xs={12}><Field label="Remarks" value={row.decisionRemarks} /></Grid>}
            </Grid>
          )}
        </Section>
      </Box>
      <Divider />
      <Box sx={{ px: 2.5, py: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <Button size="small" variant="text" startIcon={<ExternalLink size={15} />} onClick={() => navigate(row.detailPath)} data-testid="md-open-record">
          {OPEN_LABEL[row.source] || 'Open full document'}
        </Button>
        {row.source === 'PO' && pending && (
          <Button size="small" variant="contained" color="success" startIcon={<CheckCircle2 size={15} />}
            data-testid="md-po-decide" onClick={() => setPoOpen(true)}>
            Approve / Reject
          </Button>
        )}
      </Box>
      {row.source === 'PO' && (
        <PurchaseOrderApprovalDialog open={poOpen} po={{ _id: row.documentId }} onClose={() => setPoOpen(false)} />
      )}
    </Box>
  );
};

const MdApprovalDetailDrawer = ({ row, onClose }) => {
  if (row && !isEngineRow(row)) {
    return (
      <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 580 }, bgcolor: PFMS.surface } }}>
        <RecordApprovalDrawerBody row={row} onClose={onClose} />
      </Drawer>
    );
  }
  return <EngineApprovalDrawer row={row} onClose={onClose} />;
};

const EngineApprovalDrawer = ({ row, onClose }) => {
  const navigate = useNavigate();
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const [signOpen, setSignOpen] = useState(false);
  const [pdf, setPdf] = useState(null);
  const open = Boolean(row);

  const { data: apRes, isFetching: apLoading } = useGetApprovalQuery(
    { documentType: row?.documentType, documentId: row?.documentId },
    { skip: !open },
  );
  const approval = apRes?.data;
  const signed = approval ? approval.status === 'APPROVED' : row?.engineStatus === 'APPROVED';
  const pending = !signed;
  const pdfUrl = signed ? (approval?.signedPdfUrl || row?.signedPdfUrl) : (approval?.unsignedPdfUrl || row?.unsignedPdfUrl);
  // Passing Voucher / GRN: the MD gets ONE "Review & Approve" — the document's
  // current PDF with the MD's seal & saved signature as approving applies them
  // (nothing saved), with "Approve" (applies them) and "Sign & Approve" (the sign
  // dialog: draw / upload, stamp on or off). No preview → the stored PDF, then
  // straight to signing. PI keeps View PDF + Approve.
  const { enqueueSnackbar } = useSnackbar();
  const [previewSigned] = usePreviewSignedDocumentMutation();
  const [signDocument, { isLoading: approving }] = useSignDocumentMutation();
  const reviewAndApprove = ['VOUCHER', 'GRN'].includes(row?.documentType) && pending && isMd;
  useEffect(() => () => { if (pdf?.blob) URL.revokeObjectURL(pdf.url); }, [pdf]);
  const openReview = async () => {
    const title = `${row.documentNumber} — review, then approve`;
    setPdf({ url: '', loading: true, title, sign: true });
    try {
      const blob = await previewSigned({ documentType: row.documentType, documentId: row.documentId, signatureType: 'DEFAULT', includeStamp: true }).unwrap();
      setPdf({ url: URL.createObjectURL(blob), blob: true, title: `${row.documentNumber} — with your seal & signature (preview), then approve`, sign: true });
    } catch {
      if (pdfUrl) setPdf({ url: pdfUrl, title, sign: true });
      else { setPdf(null); setSignOpen(true); }
    }
  };
  // Approve from the review: the company seal + the MD's saved signature.
  const approveWithDefault = async () => {
    try {
      await signDocument({ documentType: row.documentType, documentId: row.documentId, signatureType: 'DEFAULT', includeStamp: true }).unwrap();
      enqueueSnackbar(`${row.documentNumber} approved — seal & signature applied`, { variant: 'success' });
      setPdf(null);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Could not approve the document', { variant: 'error' });
    }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 580 }, bgcolor: PFMS.surface } }}>
      {row && (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }} data-testid="md-approval-drawer">
          {/* Header */}
          <Box sx={{ px: 2.5, py: 2, display: 'flex', alignItems: 'flex-start', gap: 1.5, borderBottom: `1px solid ${PFMS.line}` }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: PFMS.sub }}>{row.documentLabel} · {row.module}</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 0.25 }}>
                <Typography sx={{ fontSize: '1.1rem', fontWeight: 800, color: PFMS.ink }}>{row.documentNumber}</Typography>
                <MdViewStatusChip status={pending ? 'PENDING' : row.approvalStatus === 'PENDING' ? 'APPROVED' : row.approvalStatus} />
              </Box>
            </Box>
            <IconButton onClick={onClose} aria-label="Close"><X size={18} /></IconButton>
          </Box>

          {/* Body */}
          <Box sx={{ flex: 1, overflowY: 'auto', px: 2.5, pb: 2.5 }}>
            <Box sx={{ mt: 2 }}>
              {row.gatesPayment ? (
                pending ? (
                  <Alert severity="warning" icon={<Wallet size={18} />}>
                    {row.documentType === 'PROFORMA_INVOICE'
                      ? 'The advance payment against this PI is on hold until you approve it. Every other step continues meanwhile.'
                      : 'Payment for this voucher is on hold until you approve it. Every other step (Tally Entry etc.) continues meanwhile.'}
                  </Alert>
                ) : (
                  <Alert severity="success" icon={<Wallet size={18} />}>MD approved — payment can be processed.</Alert>
                )
              ) : (
                <Alert severity="info" icon={<ShieldCheck size={18} />}>
                  This approval is recorded for audit only — the {row.module} workflow is not held back while it is pending.
                </Alert>
              )}
            </Box>

            <Section title="Summary">
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}><Field label="Vendor" value={row.vendorName} /></Grid>
                <Grid item xs={6} sm={3}><Field label="Amount" value={fmtINR(row.amount)} /></Grid>
                <Grid item xs={6} sm={3}><Field label="Document Date" value={fmtDate(row.documentDate)} /></Grid>
                <Grid item xs={6} sm={6}><Field label="Requested By" value={row.requestedByName} /></Grid>
                <Grid item xs={6} sm={6}><Field label="Requested On" value={`${fmtDate(row.requestedAt)} ${fmtTime(row.requestedAt)}`} /></Grid>
                <Grid item xs={6} sm={6}><Field label="Workflow Status" value={row.workflowLabel} /></Grid>
                <Grid item xs={6} sm={6}>
                  <Field label="Approved By" value={signed ? `${approval?.signedByName || row.signedByName || '—'} · ${fmtDate(approval?.signedAt || row.signedAt)}` : 'Awaiting MD'} />
                </Grid>
              </Grid>
            </Section>

            <Section title="Document Details">
              {row.documentType === 'GRN' && <GrnContent id={row.documentId} />}
              {row.documentType === 'VOUCHER' && <VoucherContent id={row.documentId} />}
              {row.documentType === 'PROFORMA_INVOICE' && <PiContent id={row.documentId} onOpenPdf={setPdf} />}
            </Section>

            <Section title="Approval History">
              {apLoading && !approval ? <CircularProgress size={18} /> : (approval?.history?.length ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {[...approval.history].reverse().map((h, i) => (
                    <Box key={i} sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start' }}>
                      <Box sx={{ mt: 0.25, color: PFMS.sub }}><History size={14} /></Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: '0.8rem', fontWeight: 700 }}>{HISTORY_LABEL[h.action] || h.action} — {h.actorName || '—'}</Typography>
                        <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }}>
                          {fmtDate(h.timestamp)} {fmtTime(h.timestamp)}{h.reason ? ` · ${h.reason}` : ''}
                        </Typography>
                        {h.action !== 'SIGNATURE_REMOVED' && (h.signatureType || h.stampSource) && (
                          <Typography sx={{ fontSize: '0.7rem', color: PFMS.sub }} data-testid="md-history-assets">
                            {[SIGNATURE_LABEL[h.signatureType], STAMP_LABEL[h.stampSource]].filter(Boolean).join(' · ')}
                            {h.signatureSha256 ? ` · sig #${h.signatureSha256.slice(0, 8)}` : ''}
                            {h.stampSha256 ? ` · stamp #${h.stampSha256.slice(0, 8)}` : ''}
                          </Typography>
                        )}
                      </Box>
                    </Box>
                  ))}
                </Box>
              ) : (
                <Typography sx={{ fontSize: '0.8rem', color: PFMS.sub }}>
                  Raised for MD approval on {fmtDate(row.requestedAt)} by {row.requestedByName || '—'}. No MD action yet.
                </Typography>
              ))}
            </Section>
          </Box>

          {/* Actions */}
          <Divider />
          <Box sx={{ px: 2.5, py: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Button size="small" variant="text" startIcon={<ExternalLink size={15} />} onClick={() => navigate(row.detailPath)}>
              Open full document
            </Button>
            {reviewAndApprove ? (
              <Button size="small" variant="contained" color="success" startIcon={<PenTool size={15} />}
                data-testid="md-review-approve" onClick={openReview}>
                Review &amp; Approve
              </Button>
            ) : (
              <>
                <Button size="small" variant="outlined" startIcon={<Eye size={15} />} disabled={!pdfUrl}
                  onClick={() => setPdf({ url: pdfUrl, title: `${row.documentNumber}${signed ? ' — signed' : ''}` })}>
                  {signed ? 'View Signed PDF' : 'View PDF'}
                </Button>
                {pending && isMd && (
                  <Button size="small" variant="contained" color="success" startIcon={<CheckCircle2 size={15} />}
                    data-testid="md-approve" onClick={() => setSignOpen(true)}>
                    Approve
                  </Button>
                )}
              </>
            )}
          </Box>

          <SignDocumentDialog open={signOpen} documentType={row.documentType} documentId={row.documentId}
            documentTitle={row.documentNumber} onClose={() => setSignOpen(false)} />
          <PdfViewerModal
            open={Boolean(pdf)} url={pdf?.url} title={pdf?.title} loading={Boolean(pdf?.loading)} onClose={() => setPdf(null)}
            action={pdf?.sign && pending && isMd ? (
              <>
                <Button variant="outlined" color="success" startIcon={approving ? <CircularProgress size={15} color="inherit" /> : <CheckCircle2 size={15} />}
                  data-testid="md-preview-approve-default" disabled={approving || Boolean(pdf?.loading)} onClick={approveWithDefault}>
                  Approve
                </Button>
                <Button variant="contained" color="success" startIcon={<PenTool size={15} />} data-testid="md-preview-approve"
                  disabled={approving} onClick={() => { setPdf(null); setSignOpen(true); }}>
                  Sign &amp; Approve
                </Button>
              </>
            ) : null}
          />
        </Box>
      )}
    </Drawer>
  );
};

export default MdApprovalDetailDrawer;
