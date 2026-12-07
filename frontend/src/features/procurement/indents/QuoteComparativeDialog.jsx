import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField,
  Grid, Typography, CircularProgress, Alert, Box,
} from '@mui/material';
import { Save, FileText, PauseCircle } from 'lucide-react';
import { useSnackbar } from 'notistack';
import { useQuoteComparativeMutation, useGetIndentItemVendorHistoryQuery } from '../../../store/api/procurementApi';
import { useGetVendorsQuery } from '../../../store/api/vendorApi';
import { useUploadOrderDocumentMutation } from '../../../store/api/dispatchControlApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import { istTodayStr } from '../../../utils/istDate';
import StatusChip from '../components/StatusChip';
import { PFMS } from '../pfmsTheme';
import VendorQuotationTable from './VendorQuotationTable';
import { itemRef, matchItemRow, legacyFallbackDocs, isItemEligibleForQuote, fileHref } from './indentMeta';

/**
 * Step 1.2 — Receive Quote & Make Comparative 1.02.
 *
 * Item-wise: every indent line item gets its own quotation upload (PDF / image /
 * Excel, multiple files allowed), actual date and remarks. Submits the
 * `itemQuotations[]` payload; the backend aggregates files into the legacy
 * `quotationDocuments[]` / `quotationUploaded` fields for older screens.
 *
 * A quotation is just the uploaded file + its received date: no vendor is chosen
 * here (vendor selection happens later, per item, in the PO workflow). A vendor tag /
 * rate / delivery days saved on a file earlier are kept and re-sent unchanged.
 */
const toNum = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
// A saved quotation file → the form's file shape. A vendor tag saved earlier is
// carried through untouched (not shown or edited here).
// Each quotation carries its own Actual Date (received date). A file saved before
// that existed shows its item's date (or the step's), so nothing displays blank.
// Quoted rate / delivery days saved earlier are kept on the file and re-sent
// unchanged — this form no longer edits them.
const dateOnly = (v) => (v ? String(v).slice(0, 10) : '');
const fileFromDoc = (d, fallbackDate = '') => ({
  fileName: d.fileName, fileUrl: d.fileUrl, fileType: d.fileType, uploadedAt: d.uploadedAt,
  vendor: d.vendorId ? { _id: String(d.vendorId), name: d.vendorName || '' } : null,
  quotedRate: d.quotedRate ?? '',
  deliveryDays: d.deliveryDays ?? '',
  actualAt: dateOnly(d.actualAt) || fallbackDate,
});
// Item vendor sources (indent item .vendorSource): the vendor a "Quote Required? = No"
// item is bought from is kept on the item as PO_PREPARATION.
const NR_VENDOR_SOURCE = 'PO_PREPARATION';
const ACCEPT = '.pdf,image/*,.xls,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
// Default Actual Date = today in India (the UTC date is yesterday before 05:30 IST).
const todayStr = () => istTodayStr();

// "Quote Required?" — Yes keeps the stored value YES (a quotation file is needed),
// No is the stored QUOTE_NOT_REQUIRED. Only the labels changed; the API did not.
const STATUS_OPTIONS = [
  { value: 'YES', label: 'Yes' },
  { value: 'QUOTE_NOT_REQUIRED', label: 'No' },
];

// Indent line items (multi-item, with legacy single-product fallback). Items
// rejected during indent approval (Step 1.1) never reach Step 1.2.
const itemsOf = (indent) => {
  if (indent?.items?.length) return indent.items.filter((it) => isItemEligibleForQuote(indent, it));
  if (indent?.productNameRevised) {
    return [{
      _id: 'legacy', itemName: indent.productNameRevised, skuCode: indent.skuCode,
      skuId: indent.skuId, quantity: indent.quantity, unit: indent.unit,
    }];
  }
  return [];
};

const QuoteComparativeDialog = ({ open, onClose, indent }) => {
  const { enqueueSnackbar } = useSnackbar();

  const [actualAt, setActualAt] = useState(todayStr());
  const [remarks, setRemarks] = useState('');
  const [rows, setRows] = useState([]); // [{ itemId, skuId, skuCode, itemName, qty, unit, statusDone, files, actualAt, remarks }]
  const [uploadingIdx, setUploadingIdx] = useState(-1);
  // Uploads can run on several rows at once — Submit/Cancel wait for all of them.
  const [uploadsInFlight, setUploadsInFlight] = useState(0);

  const [uploadDoc] = useUploadOrderDocumentMutation();
  const [quoteComparative, { isLoading: saving }] = useQuoteComparativeMutation();
  // Quote Required? = No → the item's vendor comes from its purchase history only
  // (never the whole Vendor Master); the server serves and re-checks that list.
  const { data: historyRes, isFetching: historyLoading, isError: historyError } = useGetIndentItemVendorHistoryQuery(
    indent?._id, { skip: !open || !indent?._id, refetchOnMountOrArgChange: true },
  );
  const historyByItem = useMemo(() => {
    const map = {};
    (historyRes?.data?.items || []).forEach((h) => { map[String(h.itemId)] = h.vendors || []; });
    return map;
  }, [historyRes]);
  // "Select New Vendor": any active vendor of the Vendor Master (the server re-checks it).
  const { data: vendorsRes, isLoading: vendorsLoading } = useGetVendorsQuery({ limit: 1000, sort: 'name' }, { skip: !open });
  const allVendors = useMemo(() => (vendorsRes?.data || []).filter((v) => v.isActive !== false), [vendorsRes]);
  // A "Quote Required = No" vendor outside the item's purchase history is a NEW vendor for it.
  const isNewVendorFor = (r) => r.statusDone === 'QUOTE_NOT_REQUIRED' && !!r.vendor?._id
    && !(historyByItem[r.itemId] || []).some((h) => String(h.vendorId) === String(r.vendor._id));

  useEffect(() => {
    if (!open) return;
    const existing = indent?.quoteComparativeStep;
    const stepDate = existing?.actualAt ? dateOnly(existing.actualAt) : todayStr();
    setActualAt(stepDate);
    setRemarks(existing?.remarks || '');

    // Hydrate per-item files from saved itemQuotations[] — strictly keyed by
    // itemId first (matchItemRow never lets a skuCode/itemName match on the
    // wrong row win over a correct itemId match elsewhere in the array). The
    // legacy flat fallback only applies to a true single-item/pre-item-wise
    // indent — it is never spread across multiple items or dumped onto item 0.
    // Held items keep what was entered for them in heldItemQuotations (a draft).
    const saved = [...(existing?.itemQuotations || []), ...(existing?.heldItemQuotations || [])];
    const indentItems = itemsOf(indent);
    // Items put on hold earlier open unticked (so the doer sees what waits);
    // every other item is ticked by default.
    const heldIds = new Set(existing?.hold ? (existing.heldItemIds || []).map(String) : []);
    const legacyDocs = legacyFallbackDocs(saved, indentItems, existing?.quotationDocuments, existing?.quotationUploaded);

    setRows(indentItems.map((it, i) => {
      const s = matchItemRow(saved, it);
      const itemDate = dateOnly(s?.actualAt) || (existing?.actualAt ? stepDate : '');
      const files = (s?.quotationDocuments?.length ? s.quotationDocuments : legacyDocs)
        .filter((d) => d?.fileUrl)
        .map((d) => fileFromDoc(d, itemDate));
      return {
        itemId: it._id && it._id !== 'legacy' ? it._id : undefined,
        skuId: it.skuId || undefined,
        skuCode: it.skuCode || '',
        itemName: it.itemName || '',
        itemDisplayNumber: itemRef(indent?.indentNumber, it, i),
        qty: it.quantity,
        unit: it.unit || 'Pcs',
        statusDone: s?.statusDone || existing?.statusDone || 'YES',
        // Vendor already chosen for a "Quote Required? = No" item; locked once the item is on a PO.
        vendor: it.vendorId && it.vendorSource === NR_VENDOR_SOURCE ? { _id: String(it.vendorId), name: it.vendorName || '' } : null,
        vendorLocked: it.procurementStatus === 'PO_CREATED',
        files,
        actualAt: dateOnly(s?.actualAt),
        remarks: s?.remarks || '',
        selected: !(it._id && heldIds.has(String(it._id))),
        // Resuming a held indent: the items submitted last time are done —
        // shown faded as "Checked", not editable, no checkbox. Only the held
        // items can be ticked now.
        locked: heldIds.size > 0 && !(it._id && heldIds.has(String(it._id))),
      };
    }));
  }, [open, indent]);

  // Old flat-format files that can't be tied to one item (multi-item legacy
  // records) — shown read-only; the server keeps them at quotation level.
  const unlinkedLegacyDocs = (() => {
    const step = indent?.quoteComparativeStep;
    if (step?.legacyQuotationDocuments?.length) return step.legacyQuotationDocuments;
    const hasItemFiles = (step?.itemQuotations || []).some((iq) => iq.quotationDocuments?.length);
    if (hasItemFiles || itemsOf(indent).length <= 1) return [];
    return (step?.quotationDocuments || []).filter((d) => d?.fileUrl);
  })();

  const patchRow = (idx, patch) => setRows((cur) => cur.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  // Tick = the item goes ahead on Submit (quoted → 1.03, "Quote Required = No" →
  // PO creation); untick = it stays on hold here at 1.02 until it is resumed.
  const toggleSelect = (idx) => setRows((cur) => cur.map((r, i) => (i === idx && !r.locked ? { ...r, selected: r.selected === false } : r)));
  const toggleAll = (checked) => setRows((cur) => cur.map((r) => (r.locked ? r : { ...r, selected: checked })));
  const heldRows = rows.filter((r) => r.selected === false);
  const onHold = heldRows.length > 0;
  const allHeld = onHold && heldRows.length === rows.length;

  const handleUploadRow = async (idx, picked) => {
    setUploadingIdx(idx);
    setUploadsInFlight((n) => n + 1);
    for (const f of picked) {
      if (f.size > 10 * 1024 * 1024) {
        enqueueSnackbar(`${f.name} exceeds 10 MB`, { variant: 'warning' });
        continue;
      }
      try {
        const res = await uploadDoc(f).unwrap();
        const d = res?.data || {};
        setRows((cur) => cur.map((r, i) => (i === idx
          ? { ...r, files: [...r.files, { fileName: d.fileName || f.name, fileUrl: d.url, fileType: d.mimeType || f.type, vendor: null, quotedRate: '', deliveryDays: '', actualAt: todayStr() }] }
          : r)));
      } catch (err) {
        enqueueSnackbar(err?.data?.message || `Failed to upload ${f.name}`, { variant: 'error' });
      }
    }
    setUploadsInFlight((n) => n - 1);
    setUploadingIdx((cur) => (cur === idx ? -1 : cur));
  };

  const removeFile = (idx, fileIdx) => setRows((cur) => cur.map((r, i) => (i === idx
    ? { ...r, files: r.files.filter((_, fi) => fi !== fileIdx) }
    : r)));
  const patchFile = (idx, fileIdx, p) => setRows((cur) => cur.map((r, i) => (i === idx
    ? { ...r, files: r.files.map((f, fi) => (fi === fileIdx ? { ...f, ...p } : f)) }
    : r)));

  const handleSubmit = async () => {
    // The ticked items are checked exactly like a normal submit (each "Yes"
    // needs a file, each "No" a previous vendor). Every item unticked = just
    // putting the indent on hold, nothing to check.
    const checkRows = rows.filter((r) => r.selected !== false);
    // Each item marked "Yes" needs at least one file; "Quote Not Required" is optional.
    const missing = checkRows.find((r) => r.statusDone === 'YES' && r.files.length === 0);
    if (missing) {
      enqueueSnackbar(`Upload at least one quotation file for "${missing.itemName}"`, { variant: 'warning' });
      return;
    }
    // Quote Required? = No → the vendor is mandatory: a previous vendor of the item,
    // or a new one picked with "Select New Vendor" (from the Vendor Master).
    for (const r of checkRows) {
      if (r.statusDone !== 'QUOTE_NOT_REQUIRED' || !r.itemId || r.vendorLocked) continue;
      if (!r.vendor?._id) {
        const none = (historyByItem[r.itemId] || []).length === 0;
        enqueueSnackbar(none
          ? `Select the vendor for "${r.itemName}" — no previous vendors, so use “Select New Vendor”`
          : `Select the vendor for "${r.itemName}" (Quote Required = No)`, { variant: 'warning' });
        return;
      }
    }
    const badRate = checkRows.find((r) => r.files.some((f) => (f.quotedRate !== '' && toNum(f.quotedRate) === null) || toNum(f.quotedRate) < 0
      || (f.deliveryDays !== '' && (toNum(f.deliveryDays) === null || toNum(f.deliveryDays) < 0 || !Number.isInteger(toNum(f.deliveryDays))))));
    if (badRate) {
      enqueueSnackbar(`Check the quoted rate / delivery days for "${badRate.itemName}"`, { variant: 'warning' });
      return;
    }
    // HOLD: the ticked items go ahead; the unticked ones stay on hold at 1.02
    // (what was entered for them is kept) until they are ticked and submitted.
    if (onHold) {
      if (heldRows.some((r) => !r.itemId)) {
        enqueueSnackbar('This older single-product indent cannot be put on hold — tick the item to submit', { variant: 'warning' });
        return;
      }
      const latestDate = (dates) => dates.filter(Boolean).sort().pop() || '';
      try {
        await quoteComparative({
          id: indent._id,
          statusDone: 'YES',
          heldItemIds: heldRows.map((r) => r.itemId),
          itemQuotations: rows.map((r) => ({
            itemId: r.itemId, skuId: r.skuId, skuCode: r.skuCode, itemName: r.itemName, statusDone: r.statusDone,
            vendorId: r.statusDone === 'QUOTE_NOT_REQUIRED' ? (r.vendor?._id || null) : null, newVendor: isNewVendorFor(r),
            quotationDocuments: r.files.map((f) => ({
              fileName: f.fileName, fileUrl: f.fileUrl, fileType: f.fileType,
              ...(f.uploadedAt ? { uploadedAt: f.uploadedAt } : {}),
              vendorId: f.vendor?._id || null, quotedRate: toNum(f.quotedRate), deliveryDays: toNum(f.deliveryDays),
              actualAt: f.actualAt || actualAt,
            })),
            actualAt: latestDate(r.files.map((f) => f.actualAt)) || actualAt,
            remarks: r.remarks?.trim() || '',
          })),
          actualAt,
          remarks: remarks.trim(),
        }).unwrap();
        const goneAhead = checkRows.filter((r) => !r.locked).length;
        enqueueSnackbar(allHeld
          ? `Indent put on hold — ${heldRows.length} item${heldRows.length === 1 ? '' : 's'} held at Receive Quote`
          : `${goneAhead ? `${goneAhead} item${goneAhead === 1 ? '' : 's'} submitted and moved to the next step · ` : ''}${heldRows.length} on hold at Receive Quote — resume ${heldRows.length === 1 ? 'it' : 'them'} any time`, { variant: 'success' });
        onClose?.(true);
      } catch (err) {
        enqueueSnackbar(err?.data?.message || 'Failed to put on hold', { variant: 'error' });
      }
      return;
    }
    // Aggregate step status: only QUOTE_NOT_REQUIRED if every item is not required.
    const statusDone = rows.length && rows.every((r) => r.statusDone === 'QUOTE_NOT_REQUIRED')
      ? 'QUOTE_NOT_REQUIRED'
      : 'YES';
    // Actual Date lives on each quotation. An item's date is its latest quotation
    // date, and the step's date is the latest across the indent; with no
    // quotation to carry a date (all items "Quote Not Required") the step keeps
    // the date picked in the footer.
    const latest = (dates) => dates.filter(Boolean).sort().pop() || '';
    const stepActualAt = latest(rows.flatMap((r) => r.files.map((f) => f.actualAt))) || actualAt;
    const itemDate = (r) => latest(r.files.map((f) => f.actualAt)) || stepActualAt;
    try {
      await quoteComparative({
        id: indent._id,
        statusDone,
        itemQuotations: rows.map((r) => ({
          itemId: r.itemId,
          skuId: r.skuId,
          skuCode: r.skuCode,
          itemName: r.itemName,
          statusDone: r.statusDone,
          // Quote Required? = No: the item's vendor (checked against its purchase history by the server).
          vendorId: r.statusDone === 'QUOTE_NOT_REQUIRED' ? (r.vendor?._id || null) : null, newVendor: isNewVendorFor(r),
          // Keep each file's original upload date (new uploads get stamped server-side).
          quotationDocuments: r.files.map((f) => ({
            fileName: f.fileName, fileUrl: f.fileUrl, fileType: f.fileType,
            ...(f.uploadedAt ? { uploadedAt: f.uploadedAt } : {}),
            vendorId: f.vendor?._id || null,
            quotedRate: toNum(f.quotedRate),
            deliveryDays: toNum(f.deliveryDays),
            actualAt: f.actualAt || itemDate(r) || stepActualAt,
          })),
          actualAt: itemDate(r) || stepActualAt,
          remarks: r.remarks?.trim() || '',
        })),
        actualAt: stepActualAt,
        remarks: remarks.trim(),
      }).unwrap();
      enqueueSnackbar('Quote & comparative recorded', { variant: 'success' });
      onClose?.(true);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Failed to save', { variant: 'error' });
    }
  };

  // Header counts — an item is Quoted once it holds a file, Pending while it
  // still needs one; "Quote Not Required" items are neither.
  const quotedCount = rows.filter((r) => r.statusDone === 'YES' && r.files.length > 0).length;
  const pendingCount = rows.filter((r) => r.statusDone === 'YES' && r.files.length === 0).length;
  const hasAnyQuotation = rows.some((r) => r.files.length > 0);
  const infoLabelSx = { fontSize: '0.68rem', fontWeight: 700, color: PFMS.sub, lineHeight: 1.2 };
  const infoValueSx = { fontSize: '0.86rem', fontWeight: 700, color: PFMS.ink, lineHeight: 1.4 };

  return (
    <Dialog open={open} onClose={() => onClose?.(false)} maxWidth={false} fullWidth
      PaperProps={{ sx: { maxWidth: 1280 } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 1.5 }}>
        <Box sx={{ width: 32, height: 32, borderRadius: '8px', display: 'grid', placeItems: 'center', bgcolor: PFMS.surfaceAlt, border: `1px solid ${PFMS.line}`, color: 'primary.main', flexShrink: 0 }}>
          <FileText size={16} />
        </Box>
        <Box component="span" sx={{ fontWeight: 800, fontSize: '1.1rem', color: PFMS.ink }}>Receive Quote &amp; Make Comparative</Box>
      </DialogTitle>
      <DialogContent dividers sx={{ bgcolor: PFMS.canvas }}>
        {/* Indent / step / progress band */}
        <Box
          sx={{
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, rowGap: 1,
            px: 1.5, py: 1, mb: 1.5, borderRadius: '8px', border: `1px solid ${PFMS.line}`, bgcolor: PFMS.surface,
          }}
        >
          <Box>
            <Typography component="div" sx={infoLabelSx}>Indent No</Typography>
            <Typography component="div" sx={infoValueSx} data-testid="quote-indent-no">{indent?.indentNumber || '—'}</Typography>
          </Box>
          <Box>
            <Typography component="div" sx={infoLabelSx}>Step No</Typography>
            <Typography component="div" sx={infoValueSx}>Step 1.2</Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', ml: { md: 'auto' } }} data-testid="quote-counts">
            <StatusChip status="NOT_STARTED" tone="neutral" showIcon={false} label={`Total Items: ${rows.length}`} />
            <StatusChip status="DONE" tone="green" label={`Quoted: ${quotedCount}`} />
            <StatusChip status="PENDING" tone="amber" label={`Pending: ${pendingCount}`} />
            {onHold && <StatusChip status="ON_HOLD" tone="purple" label={`On hold: ${heldRows.length}`} />}
          </Box>
        </Box>

        {onHold && (
          <Alert severity="info" icon={<PauseCircle size={18} />} data-testid="quote-hold-note"
            sx={{ mb: 1.5, bgcolor: '#faf7ff', color: '#4c3a8f', border: '1px solid #ddd3fb', '& .MuiAlert-icon': { color: '#6d4fc2' } }}>
            {allHeld ? (
              <>Every item is unticked — the indent waits on <b>Hold</b> at Receive Quote (1.02). Tick the items that are ready to send them on.</>
            ) : (
              <>
                {heldRows.length} item{heldRows.length === 1 ? '' : 's'} unticked — {heldRows.length === 1 ? 'it stays' : 'they stay'} on <b>Hold</b> at Receive Quote (1.02).
                {' '}Submit sends the ticked items to the next step now (quoted → Approved Quotation 1.03, “Quote Required = No” → PO creation).
                {' '}Resume the held {heldRows.length === 1 ? 'item' : 'items'} later by ticking and submitting {heldRows.length === 1 ? 'it' : 'them'}.
              </>
            )}
          </Alert>
        )}

        <VendorQuotationTable
          rows={rows}
          accept={ACCEPT}
          statusOptions={STATUS_OPTIONS}
          yesValue="YES"
          uploadingIdx={uploadingIdx}
          onUploadRow={handleUploadRow}
          onRemoveFile={removeFile}
          onPatchRow={patchRow}
          onPatchFile={patchFile}
          historyByItem={historyByItem}
          historyLoading={historyLoading}
          historyError={historyError}
          allVendors={allVendors}
          allVendorsLoading={vendorsLoading}
          onToggleSelect={toggleSelect}
          onToggleAll={toggleAll}
        />
        <Typography variant="caption" sx={{ display: 'block', mt: 1, color: PFMS.sub }}>
          Multiple files allowed per item · PDF, PNG, JPG, XLSX · max 10 MB each · the vendor is selected later, in the PO workflow.
        </Typography>
        {unlinkedLegacyDocs.length > 0 && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            {unlinkedLegacyDocs.length} earlier quotation file(s) are not linked to a specific item and are kept
            at quotation level:{' '}
            {unlinkedLegacyDocs.map((d, i) => (
              <React.Fragment key={d.fileUrl}>
                {i > 0 && ', '}
                <a href={fileHref(d.fileUrl)} target="_blank" rel="noopener noreferrer">{d.fileName || `File ${i + 1}`}</a>
              </React.Fragment>
            ))}
          </Alert>
        )}

        {/* Overall remarks. The step's Actual Date comes from the quotations; this
            date field only appears when no quotation exists to carry one. */}
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          {!hasAnyQuotation && (
            <Grid item xs={12} sm={4} md={3}>
              <DateInputDDMMYYYY label="Actual Date" fullWidth value={actualAt} onChange={setActualAt} sx={{ bgcolor: PFMS.surface }} />
            </Grid>
          )}
          <Grid item xs={12} sm={hasAnyQuotation ? 12 : 8} md={hasAnyQuotation ? 12 : 9}>
            <TextField label="Overall Remarks" placeholder="Enter overall remarks (optional)" fullWidth value={remarks}
              onChange={(e) => setRemarks(e.target.value)} sx={{ bgcolor: PFMS.surface }} InputLabelProps={{ shrink: true }} />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        <Button onClick={() => onClose?.(false)} disabled={saving || uploadsInFlight > 0}>Cancel</Button>
        <Button variant="contained" data-testid="quote-submit"
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : (allHeld ? <PauseCircle size={16} /> : <Save size={16} />)}
          onClick={handleSubmit} disabled={saving || uploadsInFlight > 0}
          sx={allHeld ? { bgcolor: '#6d4fc2', backgroundImage: 'none', boxShadow: 'none', '&:hover': { bgcolor: '#5b3fae', backgroundImage: 'none' } } : undefined}>
          {allHeld ? 'Put on Hold' : onHold ? 'Submit Ticked Items' : 'Submit'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default QuoteComparativeDialog;
