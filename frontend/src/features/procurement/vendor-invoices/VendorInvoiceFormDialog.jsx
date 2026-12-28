import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog, Box, Typography, TextField, Button, IconButton,
  Autocomplete, CircularProgress, Paper, Chip, FormControlLabel, Switch, Tooltip, Alert,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { X, Save, ReceiptText, Building2, FileText, Upload, ExternalLink, ListChecks, Plus, Minus } from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetInvoiceableGrnsQuery,
  useCreateVendorInvoiceMutation,
  useUpdateVendorInvoiceMutation,
  useApproveVendorInvoiceMutation,
  useGetInvoiceAdvancePositionQuery,
  useGetVendorInvoiceByIdQuery,
} from '../../../store/api/procurementApi';
import { useUploadOrderDocumentMutation } from '../../../store/api/dispatchControlApi';
import { fileHref } from '../indents/indentMeta';
import { fmtINR, fmtDate } from './invoiceMeta';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import { PFMS, pfmsCardSx } from '../pfmsTheme';
import { ROUND_OFF, applyRoundOff, fmtAdjustment } from './invoiceRoundOff';

/**
 * Create / edit a Vendor Invoice — entered at Step 1.11, Bill Passing (Step 1.10 only records that the invoice was
 * received). Saving it prepares the draft purchase voucher (create → approve → voucher). The user selects GRN No(s) — the
 * system auto-links each GRN's QC behind the scenes (only PASSED/PARTIAL,
 * not-fully-invoiced GRNs are listed). Supports ONE invoice against MULTIPLE GRNs
 * (same vendor + same PO). Selecting GRNs combines their items; Invoice Qty
 * defaults to the pending (uninvoiced) accepted qty. All amounts recomputed
 * server-side. Each option's `_id` is its linked qcId, so the create payload still
 * sends qcIds[] — derived from the selected GRNs.
 */
const todayStr = () => new Date().toISOString().slice(0, 10);
// PASSED → "Passed", PARTIAL → "Partial" for the GRN option label.
const qcStatusLabel = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase() : '—');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (n) => Number(n) || 0;
const ACCEPT = '.pdf,image/*';
const SECTION = { px: 1.75, py: 1.25, ...pfmsCardSx };
// A date field's padding trimmed so the whole dd/mm/yyyy shows in a narrow column.
const DATE_SX = { '& .MuiOutlinedInput-root': { pr: 1 }, '& .MuiInputBase-input': { pl: 1.25, pr: 0 }, '& .MuiInputAdornment-root': { ml: 0 }, '& .MuiInputAdornment-root .MuiIconButton-root': { p: 0.5 } };
const EDIT_SX = {
  '& .MuiOutlinedInput-root': { bgcolor: '#fff', borderRadius: '8px' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: '#bcd0f5' },
};

const calcRow = (it) => {
  const taxable = round2(num(it.invoiceQty) * num(it.rate));
  const gst = round2(taxable * num(it.gstRate) / 100);
  return { taxable, gst, total: round2(taxable + gst) };
};

// Build combined rows from selected QC summaries (default invoiceQty = pending).
// One row per QC line: the same SKU on two lines (batches) or two GRNs stays two
// rows, each tied to its line by qcItemId.
const rowsFromQcs = (qcs = []) => qcs.flatMap((qc) => (qc.items || []).map((it) => ({
  qcId: qc._id, qcNumber: qc.qcNumber, grnId: qc.grnId, grnNumber: qc.grnNumber,
  qcItemId: it.qcItemId || '', grnItemId: it.grnItemId || '', batchNo: it.batchNo || '',
  skuId: it.skuId || '', skuCode: it.skuCode || '', itemName: it.itemName || '', unit: it.unit || 'Pcs',
  orderedQty: round2(it.orderedQty), grnReceivedQty: round2(it.grnReceivedQty ?? it.receivedQty),
  receivedQty: round2(it.receivedQty), acceptedQty: round2(it.acceptedQty), rejectedQty: round2(it.rejectedQty),
  alreadyInvoicedQty: round2(it.alreadyInvoicedQty), pendingInvoiceQty: round2(it.pendingInvoiceQty),
  invoiceQty: round2(it.pendingInvoiceQty), rate: round2(it.rate), gstRate: round2(it.gstRate), remarks: '',
})));

// Fits a laptop-width dialog without sideways scrolling (the unit sits under the
// item name); narrower screens scroll the table, never the page.
const COLS = 'minmax(124px,1.6fr) repeat(5, minmax(60px,0.66fr)) minmax(62px,0.8fr) minmax(66px,0.8fr) minmax(50px,0.55fr) repeat(3, minmax(62px,0.8fr)) minmax(72px,1.1fr)';
const TABLE_MIN_WIDTH = 946;
// Column title + what it means (shown on hover).
const HEAD = [
  ['Item / SKU', 'Item, SKU code, unit and batch'],
  ['Ordered', 'Quantity on the purchase order'],
  ['Received', 'Quantity received on the GRN'],
  ['Accepted', 'Quantity passed in Incoming QC'],
  ['Invoiced', 'Already billed on earlier invoices'],
  ['Pending', 'Accepted but not billed yet — the most this invoice should bill'],
  ['Inv Qty', 'Quantity on this vendor invoice'],
  ['Rate', 'Rate per unit on this vendor invoice'],
  ['GST %', 'GST rate on this vendor invoice'],
  ['Taxable', 'Inv Qty × Rate'],
  ['GST', 'Taxable × GST %'],
  ['Total', 'Taxable + GST'],
  ['Remarks', 'Needed only when Inv Qty is more than Pending'],
];

// An amount with its caption (the items' totals; the footer's net payable sum).
const Amt = ({ label, value, strong = false }) => (
  <Box sx={{ textAlign: 'right' }}>
    <Typography sx={{ fontSize: '0.66rem', fontWeight: 800, letterSpacing: 0.3, lineHeight: 1.3, color: strong ? 'primary.main' : PFMS.sub, whiteSpace: 'nowrap' }}>{label}</Typography>
    <Typography sx={{ fontWeight: 800, lineHeight: 1.25, fontSize: strong ? '1.05rem' : '0.88rem', color: strong ? 'primary.dark' : PFMS.ink, whiteSpace: 'nowrap' }}>{fmtINR(value)}</Typography>
  </Box>
);

// A compact 26px round-off step button.
const ROUND_BTN_SX = { width: 26, height: 26, p: 0, borderRadius: '6px', border: '1px solid', flexShrink: 0 };

/**
 * The invoice total with its manual round-off controls: [−] ₹212.00 [+]. Minus =
 * Round Down, plus = Round Up; the choice is always applied to the calculated
 * total (never to the last rounded one), so clicking again changes nothing. The
 * adjustment and a Reset show underneath only once a round off is active.
 */
const RoundOffAmount = ({ label, calculated, mode, onMode, disabled = false, lockedReason = '' }) => {
  const r = applyRoundOff(calculated, mode);
  const noItems = !(calculated > 0);
  const downToZero = calculated > 0 && Math.floor(Math.round(calculated * 100) / 100) <= 0; // below ₹1
  const off = disabled || noItems;
  const btn = (m, title, Icon, extraOff = false) => {
    const active = mode === m;
    const dead = off || extraOff;
    return (
      <Tooltip title={lockedReason || (extraOff && !off ? 'Invoice total is below ₹1' : title)} arrow>
        <span>
          <IconButton size="small" aria-label={title} aria-pressed={active} disabled={dead} data-testid={`vi-round-${m.toLowerCase()}`}
            onClick={() => onMode(m)}
            sx={{ ...ROUND_BTN_SX, borderColor: active ? 'primary.main' : PFMS.line, color: active ? '#fff' : 'primary.main', bgcolor: active ? 'primary.main' : '#fff',
              '&:hover': { bgcolor: active ? 'primary.dark' : alpha(PFMS.brand, 0.08) }, '&.Mui-disabled': { borderColor: PFMS.lineSoft, color: PFMS.faint, bgcolor: '#fff' } }}>
            <Icon size={14} strokeWidth={2.6} />
          </IconButton>
        </span>
      </Tooltip>
    );
  };
  return (
    <Box data-testid="vi-round-off" sx={{ textAlign: 'right' }}>
      <Typography sx={{ fontSize: '0.66rem', fontWeight: 800, letterSpacing: 0.3, lineHeight: 1.3, color: 'primary.main', whiteSpace: 'nowrap' }}>{label}</Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.75 }}>
        {btn(ROUND_OFF.DOWN, 'Round Down', Minus, downToZero)}
        <Typography data-testid="vi-round-amount" sx={{ fontWeight: 800, lineHeight: 1.25, fontSize: '1.05rem', color: 'primary.dark', whiteSpace: 'nowrap', minWidth: 72, textAlign: 'center' }}>{fmtINR(r.rounded)}</Typography>
        {btn(ROUND_OFF.UP, 'Round Up', Plus)}
      </Box>
      {mode !== ROUND_OFF.NONE && (
        <Typography component="div" sx={{ fontSize: '0.7rem', lineHeight: 1.3, color: PFMS.sub, whiteSpace: 'nowrap' }}>
          <span data-testid="vi-round-adjustment">Round Off: {fmtAdjustment(r.adjustment)}</span>
          {!disabled && (
            <Box component="button" type="button" data-testid="vi-round-reset" onClick={() => onMode(ROUND_OFF.NONE)} title="Restore the calculated amount"
              sx={{ ml: 0.75, p: 0, border: 0, bgcolor: 'transparent', cursor: 'pointer', font: 'inherit', fontWeight: 700, color: 'primary.main', textDecoration: 'underline' }}>
              Reset
            </Box>
          )}
        </Typography>
      )}
    </Box>
  );
};

// A section's one-line title, with anything else on that line (`extra`).
const SectionTitle = ({ icon, color = 'primary.main', children, extra }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.25, minHeight: 24, flexWrap: 'wrap' }}>
    <Typography component="div" sx={{ fontWeight: 800, fontSize: '0.9rem', color, display: 'flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap' }}>{icon}{children}</Typography>
    {extra}
  </Box>
);

/**
 * A document field the same height as the text fields beside it, its label on
 * the border like theirs. Empty: a dashed Upload button — red, with the reason
 * under it, when `error` (a required copy missing on submit). Uploaded: the
 * file, with View and Remove.
 */
const DocField = ({ label, required = false, value, error = false, errorText, uploading, onPick, onClear, testId }) => (
  <Box data-testid={testId} sx={{ position: 'relative', minWidth: 0 }}>
    <Typography component="span"
      sx={{ position: 'absolute', top: -8, left: 9, px: 0.5, zIndex: 1, bgcolor: PFMS.surface, fontSize: '0.75rem', lineHeight: '16px', whiteSpace: 'nowrap',
        color: error ? 'error.main' : value?.fileUrl ? '#15803d' : PFMS.sub, fontWeight: 600 }}>
      {label}{required ? ' *' : ''}
    </Typography>
    {value?.fileUrl ? (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, height: 40, pl: 1.25, pr: 0.5, border: '1px solid #86efac', bgcolor: '#f0fdf4', borderRadius: '8px', minWidth: 0 }}>
        <FileText size={15} color="#15803d" style={{ flexShrink: 0 }} />
        <Typography variant="body2" noWrap title={value.fileName} sx={{ flexGrow: 1, minWidth: 0, fontWeight: 600, color: '#166534' }}>{value.fileName || 'Uploaded'}</Typography>
        <IconButton size="small" component="a" href={fileHref(value.fileUrl)} target="_blank" rel="noopener" title="View" aria-label={`View ${label}`}><ExternalLink size={15} /></IconButton>
        <IconButton size="small" onClick={onClear} title="Remove" aria-label={`Remove ${label}`}><X size={15} /></IconButton>
      </Box>
    ) : (
      <Button fullWidth variant="outlined" color={error ? 'error' : 'primary'} onClick={onPick} disabled={uploading}
        startIcon={uploading ? <CircularProgress size={14} /> : <Upload size={15} />}
        sx={{ height: 40, justifyContent: 'flex-start', pl: 1.5, borderRadius: '8px', borderStyle: 'dashed', borderWidth: error ? 2 : 1, fontWeight: 700, textTransform: 'none',
          bgcolor: error ? alpha('#dc2626', 0.05) : '#fff', '&:hover': { borderStyle: 'dashed', borderWidth: error ? 2 : 1 } }}>
        Upload PDF / Image
      </Button>
    )}
    {error && errorText && (
      <Typography role="alert" sx={{ fontSize: '0.72rem', fontWeight: 700, color: 'error.main', mt: 0.4, lineHeight: 1.3 }}>{errorText}</Typography>
    )}
  </Box>
);

const VendorInvoiceFormDialog = ({ open, onClose, invoice = null, presetQc = null }) => {
  const { enqueueSnackbar } = useSnackbar();
  const fileRef = useRef(null);
  const dnFileRef = useRef(null);
  const isEdit = Boolean(invoice?._id);

  const [selectedQcs, setSelectedQcs] = useState([]); // selected GRN summaries (create mode); each _id = its linked qcId
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({
    invoiceNumber: '', invoiceDate: todayStr(), invoiceReceivedDate: todayStr(),
    tdsAmount: '', otherCharges: '',
    debitNoteRequired: false, debitNoteNumber: '', debitNoteAmount: '', debitNoteReason: '', remarks: '',
  });
  const [doc, setDoc] = useState(null);
  const [dnDoc, setDnDoc] = useState(null);
  const [tried, setTried] = useState(false); // Create / Save pressed — missing required fields show red
  const [roundMode, setRoundMode] = useState(ROUND_OFF.NONE); // manual round off of the invoice total: NONE | DOWN | UP

  const [createInv, { isLoading: creating }] = useCreateVendorInvoiceMutation();
  const [updateInv, { isLoading: updating }] = useUpdateVendorInvoiceMutation();
  const [approveInv, { isLoading: approving }] = useApproveVendorInvoiceMutation();
  const [uploadDoc, { isLoading: uploading }] = useUploadOrderDocumentMutation();
  const saving = creating || updating || approving;

  const { data: qcRes, isLoading: qcLoading } = useGetInvoiceableGrnsQuery({}, { skip: !open || isEdit });
  const qcOptions = useMemo(() => qcRes?.data || [], [qcRes]); // invoiceable GRNs (each carries its linked QC)
  // A preset (opened from a GRN / QC page) carries only display fields — resolve
  // each pick to its full eligible entry (vendor, PO, items) once the list loads.
  const selectedFull = useMemo(
    () => selectedQcs.map((s) => qcOptions.find((o) => o._id === s._id) || s),
    [selectedQcs, qcOptions],
  );
  const anchor = selectedFull[0] || null; // first pick fixes the vendor + PO

  const piId = anchor?.piId || invoice?.piId;
  // Server-computed PI advance position: what is still unallocated after the
  // PI's other invoices (this invoice's own share excluded when editing).
  const { data: advRes } = useGetInvoiceAdvancePositionQuery(
    { piId, excludeInvoiceId: invoice?._id || undefined },
    { skip: !open || !piId },
  );
  const advancePosition = advRes?.data || null;
  // The server says whether a voucher already holds this invoice's amounts (the
  // list row doesn't carry it) — the round off can then no longer be changed.
  const { data: detailRes } = useGetVendorInvoiceByIdQuery(invoice?._id, { skip: !open || !isEdit });
  const roundLocked = isEdit && Boolean(invoice?.roundOffLocked ?? detailRes?.data?.roundOffLocked);

  useEffect(() => {
    if (!open) return;
    setTried(false);
    setRoundMode(invoice?.roundOffMode || ROUND_OFF.NONE);
    if (invoice) {
      setForm({
        invoiceNumber: invoice.invoiceNumber || '', invoiceDate: invoice.invoiceDate ? invoice.invoiceDate.slice(0, 10) : todayStr(),
        invoiceReceivedDate: invoice.invoiceReceivedDate ? invoice.invoiceReceivedDate.slice(0, 10) : todayStr(),
        tdsAmount: invoice.tdsAmount ?? '', otherCharges: invoice.otherCharges ?? '',
        debitNoteRequired: !!invoice.debitNoteRequired, debitNoteNumber: invoice.debitNoteNumber || '',
        debitNoteAmount: invoice.debitNoteAmount ?? '', debitNoteReason: invoice.debitNoteReason || '', remarks: invoice.remarks || '',
      });
      setItems((invoice.items || []).map((it) => ({
        qcId: it.qcId || invoice.qcId || '', qcNumber: it.qcNumber || invoice.qcNumber || '',
        grnId: it.grnId || invoice.grnId || '', grnNumber: it.grnNumber || invoice.grnNumber || '',
        qcItemId: it.qcItemId || '', grnItemId: it.grnItemId || '', batchNo: it.batchNo || '',
        skuId: it.skuId || '', skuCode: it.skuCode || '', itemName: it.itemName || '', unit: it.unit || 'Pcs',
        orderedQty: round2(it.orderedQty), grnReceivedQty: round2(it.grnReceivedQty ?? it.receivedQty),
        receivedQty: round2(it.receivedQty), acceptedQty: round2(it.acceptedQty), rejectedQty: round2(it.rejectedQty),
        alreadyInvoicedQty: round2(it.alreadyInvoicedQty), pendingInvoiceQty: round2(it.pendingInvoiceQty || it.acceptedQty),
        invoiceQty: round2(it.invoiceQty), rate: round2(it.rate), gstRate: round2(it.gstRate), remarks: it.remarks || '',
      })));
      setDoc(invoice.invoiceDocument?.fileUrl ? { ...invoice.invoiceDocument } : null);
      setDnDoc(invoice.debitNoteDocument?.fileUrl ? { ...invoice.debitNoteDocument } : null);
    } else {
      setForm({ invoiceNumber: '', invoiceDate: todayStr(), invoiceReceivedDate: todayStr(), tdsAmount: '', otherCharges: '', debitNoteRequired: false, debitNoteNumber: '', debitNoteAmount: '', debitNoteReason: '', remarks: '' });
      setDoc(null); setDnDoc(null);
      setSelectedQcs(presetQc ? [presetQc] : []);
      setItems([]);
    }
  }, [open, invoice, presetQc]);

  // Rebuild combined rows whenever the QC selection changes (create mode). Once
  // the eligible list arrives, resolve any preset to the full (items) entry.
  useEffect(() => {
    if (isEdit || !open) return;
    setItems(rowsFromQcs(selectedFull));
  }, [selectedFull, isEdit, open]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setItem = (idx, patch) => setItems((cur) => cur.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  const itemTotals = useMemo(() => items.reduce((a, it) => {
    const c = calcRow(it);
    return { taxable: round2(a.taxable + c.taxable), gst: round2(a.gst + c.gst), total: round2(a.total + c.total) };
  }, { taxable: 0, gst: 0, total: 0 }), [items]);
  // The calculated total is never changed; the round off is a separate adjustment
  // applied once to it (always from itemTotals.total, so it cannot accumulate).
  const roundOff = useMemo(() => applyRoundOff(itemTotals.total, roundMode), [itemTotals.total, roundMode]);
  const invoiceAmount = roundOff.rounded;
  const debitNote = form.debitNoteRequired ? num(form.debitNoteAmount) : 0;
  // Preview of the server's allocation rule: min(available advance, invoice − debit
  // note). The server recomputes it on save; an invoice that already has a voucher
  // keeps its frozen share.
  const advancePaid = invoice?.voucherId
    ? round2(Math.min(num(invoice.advancePaid), Math.max(0, invoiceAmount - debitNote)))
    : round2(Math.max(0, Math.min(num(advancePosition?.advanceAvailable), invoiceAmount - debitNote)));
  const netPayable = round2(invoiceAmount - debitNote - advancePaid);

  // Group rows by GRN for the table, keeping the flat index for edits.
  const groups = useMemo(() => {
    const map = new Map();
    items.forEach((it, idx) => {
      const key = it.grnNumber || it.grnId || '—';
      if (!map.has(key)) map.set(key, { grnNumber: it.grnNumber || '—', qcNumber: it.qcNumber || '—', rows: [] });
      map.get(key).rows.push({ it, idx });
    });
    return [...map.values()];
  }, [items]);

  const upload = (setter) => async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const res = await uploadDoc(f).unwrap();
      const d = res?.data || {};
      setter({ fileName: d.fileName || f.name, fileUrl: d.url, fileType: d.mimeType || f.type });
      enqueueSnackbar('Document uploaded', { variant: 'success' });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Upload failed', { variant: 'error' }); }
  };

  const handleSubmit = async () => {
    setTried(true);
    if (!isEdit && selectedQcs.length === 0) { enqueueSnackbar('Select at least one GRN', { variant: 'warning' }); return; }
    if (!form.invoiceNumber.trim()) { enqueueSnackbar('Enter the vendor invoice number', { variant: 'warning' }); return; }
    // The vendor's invoice copy is mandatory — no invoice is saved without it.
    if (!doc?.fileUrl) { enqueueSnackbar('Please upload the vendor invoice document — it is mandatory', { variant: 'error' }); return; }
    if (!items.some((it) => num(it.invoiceQty) > 0)) { enqueueSnackbar('Enter an invoice quantity on at least one item', { variant: 'warning' }); return; }
    const overNoRemark = items.find((it) => round2(it.invoiceQty) > round2(it.pendingInvoiceQty) && !it.remarks?.trim());
    if (overNoRemark) {
      enqueueSnackbar(`"${overNoRemark.itemName}" invoice qty exceeds pending (${overNoRemark.pendingInvoiceQty}). Reduce it or add remarks.`, { variant: 'warning' });
      return;
    }

    const payload = {
      invoiceNumber: form.invoiceNumber.trim(),
      invoiceDate: form.invoiceDate || undefined,
      invoiceReceivedDate: form.invoiceReceivedDate || undefined,
      items: items.map((it) => ({
        qcId: it.qcId || undefined, grnId: it.grnId || undefined,
        qcItemId: it.qcItemId || undefined, grnItemId: it.grnItemId || undefined,
        skuId: it.skuId || undefined, skuCode: it.skuCode, itemName: it.itemName, unit: it.unit,
        invoiceQty: round2(it.invoiceQty), rate: round2(it.rate), gstRate: round2(it.gstRate), remarks: it.remarks?.trim() || '',
      })),
      // invoiceAmount = the calculated total; the server applies roundOffMode to it itself.
      taxableAmount: itemTotals.taxable, gstAmount: itemTotals.gst, invoiceAmount: round2(itemTotals.total), roundOffMode: roundMode,
      tdsAmount: round2(form.tdsAmount), otherCharges: round2(form.otherCharges),
      debitNoteRequired: form.debitNoteRequired,
      debitNoteNumber: form.debitNoteNumber.trim(),
      debitNoteAmount: form.debitNoteRequired ? round2(form.debitNoteAmount) : 0,
      debitNoteReason: form.debitNoteReason.trim(),
      invoiceDocument: doc ? { fileName: doc.fileName, fileUrl: doc.fileUrl, fileType: doc.fileType } : undefined,
      debitNoteDocument: dnDoc ? { fileName: dnDoc.fileName, fileUrl: dnDoc.fileUrl, fileType: dnDoc.fileType } : undefined,
      remarks: form.remarks.trim(),
    };
    let saved;
    try {
      saved = isEdit
        ? (await updateInv({ id: invoice._id, ...payload }).unwrap())?.data
        : (await createInv({ ...payload, qcIds: selectedQcs.map((q) => q._id) }).unwrap())?.data;
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to save invoice', { variant: 'error' }); return; }
    const no = saved?.invoiceNumber || invoice?.invoiceNumber || '';
    let preparedVoucher = null;
    // No approval at 1.10: an invoice with its copy goes straight on — its voucher
    // is prepared now and waits in 1.11 Passing Voucher to be signed & approved.
    const id = saved?._id || invoice?._id;
    const status = saved?.invoiceStatus || invoice?.invoiceStatus;
    if (id && ['DRAFT', 'RECEIVED'].includes(status)) {
      try {
        const res = (await approveInv({ id }).unwrap())?.data || {};
        preparedVoucher = res.preparedVoucher || null;
        enqueueSnackbar(res.preparedVoucher?.voucherNumber
          ? `Invoice ${no} saved — voucher ${res.preparedVoucher.voucherNumber} prepared; review and approve it`
          : `Invoice ${no} saved — its voucher is waiting in 1.11 (Create Voucher there)`, { variant: 'success' });
      } catch (err) {
        enqueueSnackbar(`Invoice ${no} saved — ${err?.data?.message || 'its voucher could not be prepared'}; prepare it in 1.11`, { variant: 'warning' });
      }
    } else {
      enqueueSnackbar(isEdit ? `Invoice ${no} updated` : `Invoice ${no} saved`, { variant: 'success' });
    }
    // Callers that want the saved invoice and its prepared voucher (Step 1.11 opens the voucher's review at once) get them.
    onClose?.(true, { invoice: saved || invoice, preparedVoucher });
  };

  // Shown once, at the top: the vendor, its PO, how many GRNs and the PI advance.
  const vendorName = anchor?.vendorName || invoice?.vendorName || '';
  const poNumber = anchor?.poNumber || invoice?.poNumber;
  const grnCount = isEdit ? (invoice.grnNumbers?.length || 1) : selectedQcs.length;
  const vendorRefs = (anchor || isEdit) ? [
    poNumber && `PO ${poNumber}`,
    `${grnCount} GRN${grnCount === 1 ? '' : 's'}`,
    advancePosition
      ? `PI advance available ${fmtINR(advancePosition.advanceAvailable)} of ${fmtINR(advancePosition.advancePaid)}`
      : `Advance ${fmtINR(advancePaid)}`,
  ].filter(Boolean) : [];
  // The QC each GRN is linked to — named once, on the Invoice line's title.
  const qcNumbers = [...new Set(items.map((it) => it.qcNumber).filter(Boolean))];
  const qcNote = isEdit
    ? (qcNumbers.length ? `QC ${qcNumbers.join(', ')}` : '')
    : !anchor ? 'Pick one or more GRNs of one vendor & PO — their QC is linked automatically'
      : `QC ${qcNumbers.join(', ') || '—'} linked automatically · same vendor & PO only`;
  // A GRN opened from elsewhere that is not in the ready list: its invoice is not marked received yet, or it is fully invoiced.
  const presetUnavailable = !isEdit && Boolean(presetQc) && !qcLoading && Boolean(qcRes) && !qcOptions.some((o) => o._id === presetQc._id);
  // Required, shown in red once Create / Save was pressed without them.
  const grnMissing = tried && !isEdit && selectedQcs.length === 0;
  const invNoMissing = tried && !form.invoiceNumber.trim();
  const docMissing = tried && !doc?.fileUrl;

  return (
    <Dialog open={open} onClose={() => onClose?.(false)} maxWidth="lg" fullWidth
      PaperProps={{ sx: { height: { xs: '100%', md: 'auto' }, maxHeight: { md: '94vh' }, display: 'flex', flexDirection: 'column', borderRadius: { xs: 0, md: '8px' }, overflow: 'hidden' } }}>
      {/* Header — what this is, and the vendor it is for (PO, GRN count, PI advance). */}
      <Box sx={{ flexShrink: 0, px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap',
        bgcolor: PFMS.surface, borderTop: `4px solid ${PFMS.brand}`, borderBottom: `1px solid ${PFMS.line}` }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box sx={{ width: 34, height: 34, borderRadius: '8px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: alpha(PFMS.brand, 0.08), color: PFMS.brand }}>
            <ReceiptText size={19} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 800, fontSize: '1.02rem', color: PFMS.ink, lineHeight: 1.25 }}>{isEdit ? `Edit ${invoice.invoiceNumber}` : 'New Bill Passing Voucher'}</Typography>
            <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }}>{isEdit ? 'Step 1.11 · Vendor invoice' : 'Step 1.11 · Enter the vendor invoice against one or more received GRNs — its voucher is prepared from it'}</Typography>
          </Box>
        </Box>
        <Box data-testid="vi-form-vendor"
          sx={{ flex: 1, minWidth: 240, display: 'flex', alignItems: 'center', gap: 1.25, pl: { sm: 2 }, borderLeft: { sm: `1px solid ${PFMS.line}` } }}>
          <Building2 size={18} color={vendorName ? PFMS.brand : PFMS.faint} style={{ flexShrink: 0 }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography noWrap title={vendorName || undefined}
              sx={{ fontWeight: 800, fontSize: '0.98rem', lineHeight: 1.3, color: vendorName ? PFMS.ink : PFMS.faint }}>
              {vendorName || 'No vendor yet — pick a GRN below'}
            </Typography>
            {vendorRefs.length > 0 && (
              <Typography variant="caption" sx={{ display: 'block', color: PFMS.sub, overflowWrap: 'anywhere' }}>{vendorRefs.join(' · ')}</Typography>
            )}
          </Box>
        </Box>
        <IconButton onClick={() => onClose?.(false)} aria-label="Close" sx={{ color: PFMS.sub, ml: 'auto' }}><X size={20} /></IconButton>
      </Box>

      <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={(e) => upload(setDoc)(e)} />
      <input ref={dnFileRef} type="file" accept={ACCEPT} hidden onChange={(e) => upload(setDnDoc)(e)} />

      <Box sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', px: 2, py: 1.25, display: 'flex', flexDirection: 'column', gap: 1.25, bgcolor: PFMS.surfaceAlt }}>
        {presetUnavailable && (
          <Alert severity="warning" data-testid="vi-preset-unavailable" sx={{ py: 0 }}>
            {presetQc.grnNumber || 'This GRN'} cannot be invoiced yet — its vendor invoice is not marked as received (mark Invoice Received at Step 1.10), or everything accepted on it is already invoiced.
          </Alert>
        )}
        {/* 1 · The invoice on one line: its GRN(s), the vendor's invoice no + date, and the invoice copy (mandatory). */}
        <Paper elevation={0} sx={SECTION} data-testid="vi-invoice-line">
          <SectionTitle icon={<FileText size={16} />}
            extra={qcNote ? <Typography variant="caption" sx={{ color: PFMS.sub, ml: 'auto' }}>{qcNote}</Typography> : null}>
            Invoice
          </SectionTitle>
          <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'start',
            gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'minmax(0,2fr) minmax(0,1.15fr) minmax(160px,0.85fr) minmax(0,1.45fr)' } }}>
            {isEdit ? (
              <Box sx={{ minHeight: 40, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, px: 1.25, border: `1px solid ${PFMS.line}`, borderRadius: '8px', bgcolor: PFMS.surfaceAlt }}>
                <Typography variant="caption" sx={{ fontWeight: 800, color: PFMS.sub, mr: 0.5 }}>GRN</Typography>
                {(invoice.grnNumbers?.length ? invoice.grnNumbers : [invoice.grnNumber]).filter(Boolean).map((g, i) => <Chip key={i} size="small" label={g} sx={{ fontWeight: 700 }} />)}
              </Box>
            ) : (
              <Autocomplete
                multiple size="small" options={qcOptions} loading={qcLoading} value={selectedQcs}
                getOptionLabel={(o) => `${o.grnNumber || '—'} — PO ${o.poNumber || '—'} — ${o.vendorName || '—'} — QC ${qcStatusLabel(o.qcStatus)} — Pend ${o.pendingInvoiceQty ?? o.totalPendingInvoiceQty ?? '—'} ${(o.items || []).map((it) => it.skuCode).join(' ')}`}
                isOptionEqualToValue={(o, v) => o._id === v._id}
                getOptionDisabled={(o) => !!anchor?.vendorId && (String(o.vendorId) !== String(anchor.vendorId) || String(o.poId) !== String(anchor.poId))}
                onChange={(_e, v) => setSelectedQcs(v)}
                renderOption={(props, o) => {
                  const skus = [...new Set((o.items || []).map((it) => it.skuCode || it.itemName).filter(Boolean))];
                  return (
                    <li {...props} key={o._id}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700}>
                          {o.grnNumber || '—'} <Typography component="span" variant="caption" color="text.secondary">· {fmtDate(o.grnDate)} · PO {o.poNumber || '—'} · QC {o.qcNumber || '—'} ({qcStatusLabel(o.qcStatus)})</Typography>
                        </Typography>
                        <Typography variant="caption" color="text.secondary" component="div" noWrap>
                          {o.vendorName || '—'} · Pending {o.pendingInvoiceQty ?? o.totalPendingInvoiceQty ?? '—'} of {o.totalAccepted ?? '—'} accepted · {skus.slice(0, 4).join(', ')}{skus.length > 4 ? ` +${skus.length - 4}` : ''}
                        </Typography>
                      </Box>
                    </li>
                  );
                }}
                renderTags={(value, getTagProps) => value.map((o, i) => (
                  <Chip {...getTagProps({ index: i })} key={o._id} size="small" label={o.grnNumber || o.qcNumber || '—'} sx={{ fontWeight: 700 }} />
                ))}
                noOptionsText="No GRN is ready — its vendor invoice must be marked received (Step 1.10) and its QC accepted"
                renderInput={(params) => <TextField {...params} label="GRN No" required error={grnMissing} placeholder={selectedQcs.length ? '' : 'GRN No — PO No — Vendor'}
                  helperText={grnMissing ? 'Select the GRN this invoice is for' : undefined}
                  InputProps={{ ...params.InputProps, endAdornment: (<>{qcLoading ? <CircularProgress size={14} /> : null}{params.InputProps.endAdornment}</>) }} />} />
            )}
            <TextField size="small" label="Vendor Invoice No" required fullWidth value={form.invoiceNumber} error={invNoMissing}
              helperText={invNoMissing ? 'Enter the vendor invoice number' : undefined}
              onChange={(e) => set('invoiceNumber', e.target.value)} inputProps={{ 'data-testid': 'vi-invoice-no' }} />
            <DateInputDDMMYYYY size="small" label="Invoice Date" fullWidth value={form.invoiceDate} onChange={(val) => set('invoiceDate', val)} sx={DATE_SX} />
            <DocField label="Vendor Invoice Copy" required value={doc} error={docMissing} errorText="Please upload the vendor invoice document"
              uploading={uploading} onPick={() => fileRef.current?.click()} onClear={() => setDoc(null)} testId="vi-invoice-doc" />
          </Box>
        </Paper>

        {/* 2 · The items, in GRN order, with their totals on the title line. A
            thin GRN label separates them only when the invoice covers more than one GRN. */}
        {items.length > 0 && (
          <Paper elevation={0} sx={SECTION}>
            <SectionTitle icon={<ListChecks size={16} />}
              extra={(
                <>
                  <Chip size="small" label={items.length} color="primary" sx={{ fontWeight: 800, height: 20 }} />
                  <Typography variant="caption" sx={{ color: PFMS.sub }}>Enter Inv Qty, Rate and GST % as on the vendor&apos;s invoice</Typography>
                  <Box data-testid="vi-items-totals" sx={{ ml: 'auto', display: 'flex', alignItems: 'flex-end', gap: 2.5 }}>
                    <Amt label="TAXABLE" value={itemTotals.taxable} />
                    <Amt label="GST" value={itemTotals.gst} />
                    <RoundOffAmount label="INVOICE AMOUNT" calculated={itemTotals.total} mode={roundMode} onMode={setRoundMode}
                      disabled={roundLocked} lockedReason={roundLocked ? 'Round off is locked — this invoice already has a voucher' : ''} />
                  </Box>
                </>
              )}>
              Invoice Items
            </SectionTitle>
            <Box sx={{ overflowX: 'auto', borderRadius: '8px', border: `1px solid ${PFMS.line}` }}>
              <Box sx={{ minWidth: TABLE_MIN_WIDTH }}>
                <Box data-testid="vi-items-head"
                  sx={{ display: 'grid', gridTemplateColumns: COLS, gap: 0.75, alignItems: 'center', px: 1.25, py: 0.75, bgcolor: '#eef2f7', borderBottom: `1px solid ${PFMS.line}` }}>
                  {HEAD.map(([h, hint], i) => (
                    <Typography key={h} title={hint}
                      sx={{ fontWeight: 800, fontSize: '0.74rem', color: PFMS.ink, lineHeight: 1.2, whiteSpace: 'nowrap', cursor: 'help',
                        textAlign: i === 0 || i === HEAD.length - 1 ? 'left' : 'right',
                        // Remarks starts where the text inside its box starts.
                        ...(i === HEAD.length - 1 ? { pl: 1 } : {}) }}>
                      {h}
                    </Typography>
                  ))}
                </Box>
                {groups.map((g, gi) => (
                  <React.Fragment key={gi}>
                    {groups.length > 1 && (
                      <Box data-testid="vi-grn-label" sx={{ px: 1.25, py: 0.35, bgcolor: PFMS.surfaceAlt, borderTop: gi ? `1px solid ${PFMS.line}` : 'none' }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, color: PFMS.sub }}>GRN {g.grnNumber}</Typography>
                      </Box>
                    )}
                    {g.rows.map(({ it, idx }, ri) => {
                      const c = calcRow(it);
                      const over = round2(it.invoiceQty) > round2(it.pendingInvoiceQty);
                      return (
                        <Box key={idx} sx={{ display: 'grid', gridTemplateColumns: COLS, gap: 0.75, alignItems: 'center', px: 1.25, py: 0.5, borderTop: ri ? `1px solid ${PFMS.lineSoft}` : 'none', '&:hover': { bgcolor: alpha(PFMS.brand, 0.03) } }}>
                          <Box sx={{ minWidth: 0 }}>
                            {/* Up to two lines, so a long name is read, not cut at a few words. */}
                            <Typography variant="body2" fontWeight={600} title={it.itemName}
                              sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
                              {it.itemName}
                            </Typography>
                            <Typography variant="caption" component="div" color="text.secondary" sx={{ overflowWrap: 'anywhere', lineHeight: 1.3 }}>
                              {it.skuCode ? <Box component="span" sx={{ color: 'primary.main', fontWeight: 700 }}>{it.skuCode}</Box> : null}
                              {[it.unit, it.batchNo && `Batch ${it.batchNo}`].filter(Boolean).map((t, i) => `${it.skuCode || i ? ' · ' : ''}${t}`).join('')}
                            </Typography>
                          </Box>
                          <Typography variant="body2" sx={{ textAlign: 'right' }}>{it.orderedQty}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', color: 'text.secondary' }}>{it.grnReceivedQty}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', color: '#0f766e', fontWeight: 800 }}>{it.acceptedQty}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', color: 'text.secondary' }}>{it.alreadyInvoicedQty}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 700, color: '#1d4ed8' }}>{it.pendingInvoiceQty}</Typography>
                          <TextField size="small" type="number" value={it.invoiceQty} error={over} sx={EDIT_SX}
                            onChange={(e) => setItem(idx, { invoiceQty: e.target.value })} inputProps={{ min: 0, step: 0.01, style: { textAlign: 'right', padding: '6px 8px' } }} />
                          <TextField size="small" type="number" value={it.rate} sx={EDIT_SX}
                            onChange={(e) => setItem(idx, { rate: e.target.value })} inputProps={{ min: 0, step: 0.01, style: { textAlign: 'right', padding: '6px 8px' } }} />
                          <TextField size="small" type="number" value={it.gstRate} sx={EDIT_SX}
                            onChange={(e) => setItem(idx, { gstRate: e.target.value })} inputProps={{ min: 0, max: 100, step: 0.01, style: { textAlign: 'right', padding: '6px 8px' } }} />
                          <Typography variant="body2" sx={{ textAlign: 'right' }}>{c.taxable.toFixed(2)}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', color: 'text.secondary' }}>{c.gst.toFixed(2)}</Typography>
                          <Typography variant="body2" sx={{ textAlign: 'right', fontWeight: 800, color: 'primary.dark' }}>{c.total.toFixed(2)}</Typography>
                          <TextField size="small" placeholder={over ? 'required (excess)' : 'note'} value={it.remarks} sx={EDIT_SX}
                            error={over && !it.remarks?.trim()} onChange={(e) => setItem(idx, { remarks: e.target.value })} inputProps={{ style: { padding: '6px 8px' } }} />
                        </Box>
                      );
                    })}
                  </React.Fragment>
                ))}
              </Box>
            </Box>
          </Paper>
        )}

        {/* 3 · Deductions, remarks and the debit note — one line (the debit note's own fields open under it). */}
        <Paper elevation={0} sx={SECTION}>
          <SectionTitle icon={<ReceiptText size={16} />} color="#0f766e">Deductions &amp; Remarks</SectionTitle>
          <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'center',
            gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(0,0.75fr) minmax(0,0.75fr) minmax(0,2.4fr) auto' } }}>
            <TextField size="small" label="TDS Amount" type="number" fullWidth value={form.tdsAmount} onChange={(e) => set('tdsAmount', e.target.value)} inputProps={{ min: 0, step: 0.01 }} />
            <TextField size="small" label="Other Charges" type="number" fullWidth value={form.otherCharges} onChange={(e) => set('otherCharges', e.target.value)} inputProps={{ step: 0.01 }} />
            <TextField size="small" label="Remarks" fullWidth value={form.remarks} onChange={(e) => set('remarks', e.target.value)} placeholder="Any notes about this invoice…"
              sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }} />
            <FormControlLabel sx={{ m: 0, whiteSpace: 'nowrap' }}
              control={<Switch size="small" sx={{ '& .MuiSwitch-switchBase:not(.Mui-checked) + .MuiSwitch-track': { bgcolor: '#94a3b8', opacity: 1 } }} checked={form.debitNoteRequired} onChange={(e) => set('debitNoteRequired', e.target.checked)} />}
              label={<Typography sx={{ fontWeight: 700, fontSize: '0.86rem', color: '#b45309', ml: 0.5 }}>Debit Note</Typography>} />
          </Box>
          {form.debitNoteRequired && (
            <Box sx={{ mt: 1.75, display: 'grid', gap: 1.5, alignItems: 'start',
              gridTemplateColumns: { xs: '1fr 1fr', md: 'minmax(0,0.75fr) minmax(0,0.75fr) minmax(0,1.6fr) minmax(0,1.3fr)' } }}>
              <TextField size="small" label="Debit Note No" fullWidth value={form.debitNoteNumber} onChange={(e) => set('debitNoteNumber', e.target.value)} />
              <TextField size="small" label="Debit Note Amount" type="number" fullWidth value={form.debitNoteAmount} onChange={(e) => set('debitNoteAmount', e.target.value)} inputProps={{ min: 0, step: 0.01 }} />
              <TextField size="small" label="Reason" fullWidth value={form.debitNoteReason} onChange={(e) => set('debitNoteReason', e.target.value)} />
              <DocField label="Debit Note Copy" value={dnDoc} uploading={uploading} onPick={() => dnFileRef.current?.click()} onClear={() => setDnDoc(null)} testId="vi-debit-note-doc" />
            </Box>
          )}
        </Paper>
      </Box>

      {/* Footer — the net payable sum, then the actions. */}
      <Box sx={{ flexShrink: 0, px: 2, py: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 1.5, bgcolor: '#fff', borderTop: `1px solid ${PFMS.line}` }}>
        <Box data-testid="vi-form-summary" sx={{ mr: 'auto', display: 'flex', alignItems: 'flex-end', gap: 2.25, flexWrap: 'wrap' }}>
          {roundOff.adjustment !== 0 && (
            <Box data-testid="vi-footer-round-off" sx={{ textAlign: 'right' }}>
              <Typography sx={{ fontSize: '0.66rem', fontWeight: 800, letterSpacing: 0.3, lineHeight: 1.3, color: PFMS.sub, whiteSpace: 'nowrap' }}>CALCULATED</Typography>
              <Typography sx={{ fontWeight: 800, lineHeight: 1.25, fontSize: '0.88rem', color: PFMS.ink, whiteSpace: 'nowrap' }}>{fmtINR(roundOff.original)}</Typography>
            </Box>
          )}
          {roundOff.adjustment !== 0 && (
            <Box sx={{ textAlign: 'right' }}>
              <Typography sx={{ fontSize: '0.66rem', fontWeight: 800, letterSpacing: 0.3, lineHeight: 1.3, color: PFMS.sub, whiteSpace: 'nowrap' }}>ROUND OFF</Typography>
              <Typography data-testid="vi-footer-adjustment" sx={{ fontWeight: 800, lineHeight: 1.25, fontSize: '0.88rem', color: roundOff.adjustment < 0 ? '#b45309' : '#0f766e', whiteSpace: 'nowrap' }}>{fmtAdjustment(roundOff.adjustment)}</Typography>
            </Box>
          )}
          <Amt label={roundOff.adjustment !== 0 ? '= INVOICE' : 'INVOICE'} value={invoiceAmount} />
          <Amt label="− DEBIT NOTE" value={debitNote} />
          <Amt label="− ADVANCE ADJUSTED" value={advancePaid} />
          <Amt label="= NET PAYABLE" value={netPayable} strong />
        </Box>
        <Button variant="outlined" onClick={() => onClose?.(false)} disabled={saving || uploading}>Cancel</Button>
        <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save size={16} />} onClick={handleSubmit} disabled={saving || uploading}>
          {isEdit ? 'Save Changes' : 'Create Voucher'}
        </Button>
      </Box>
    </Dialog>
  );
};

export default VendorInvoiceFormDialog;
