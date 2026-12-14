import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { useGetFmsTasksByEntityQuery } from '../../../store/api/fmsDoerApi';
import { whoDid } from '../components/pfmsDetailModel';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Tooltip,
} from '@mui/material';
import {
  ArrowLeft, Pencil, Send, CheckCircle2, FileText, FileCheck2,
  ClipboardList, Hash, ShoppingBag, PauseCircle,
} from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetIndentQuery,
  useSubmitIndentMutation,
} from '../../../store/api/procurementApi';
import { ApprovalChip, OverallChip, QuoteChip, QuotationChip, fileHref, itemRef } from './indentMeta';
import StatusChip from '../components/StatusChip';
import { pfmsPageSx } from '../pfmsTheme';
import IndentFormDrawer from './IndentFormDrawer';
import IndentApprovalDialog from './IndentApprovalDialog';
import QuoteComparativeDialog from './QuoteComparativeDialog';
import QuotationApprovalDialog from './QuotationApprovalDialog';
import { useStartServiceQc, canStartServiceQc } from './useStartServiceQc';
import PurchaseOrderFormDrawer from '../purchase-orders/PurchaseOrderFormDrawer';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import NextStepBanner from '../components/NextStepBanner';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// Vertical rhythm between header → details card → history.
const SECTION_GAP = 2;

// Indent items table — multi-item, with legacy single-product fallback.
const itemsOf = (indent) => {
  if (indent?.items?.length) return indent.items;
  if (indent?.productNameRevised) {
    return [{
      itemName: indent.productNameRevised, skuCode: indent.skuCode, quantity: indent.quantity,
      unit: indent.unit, revisedQuantity: indent.revisedQuantity, approvedQuantity: indent.approvedQuantity,
    }];
  }
  return [];
};

// One compact file button — icon + CSS-ellipsised name, consistent height
// regardless of filename length. The full name is always available via the
// tooltip, and the button still opens/downloads the file exactly as before
// (same href/target/rel); only the truncation moved from a hand-rolled
// character slice (inconsistent across the page — 16 chars in one place, 18
// in another) to one CSS rule everyone shares.
const FileChip = ({ doc, index }) => {
  const label = doc.fileName || `File ${index + 1}`;
  return (
    <Tooltip title={label}>
      <Button
        size="small" variant="outlined" startIcon={<FileText size={13} />}
        href={fileHref(doc.fileUrl)} target="_blank" rel="noopener"
        sx={{
          textTransform: 'none', height: 30, px: 1.1, maxWidth: 190, minWidth: 0,
          justifyContent: 'flex-start', fontWeight: 600, fontSize: '0.76rem',
          '& .MuiButton-startIcon': { mr: 0.6, flexShrink: 0 },
        }}
      >
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
      </Button>
    </Tooltip>
  );
};

const FileChipRow = ({ docs }) => {
  if (!docs?.length) return <Typography variant="body2" color="text.disabled">—</Typography>;
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {docs.map((d, i) => <FileChip key={d.fileUrl || i} doc={d} index={i} />)}
    </Box>
  );
};

// "Indent details" as coloured tiles (client design): Request · Item ·
// Approval · Vendor. Every value the old items table showed is still here —
// product + item ref, SKU, qty + unit, revised, approved, status (with "on
// hold at 1.02" and the rejection reason), vendor + where it came from, item
// remarks. One item: one row of tiles; several: the indent's Request /
// Approval tiles, then one "Row n" per item.
// Where the item's vendor came from (backend indent/itemVendor.js).
const VENDOR_SOURCE_CAPTION = { APPROVED_QUOTATION: 'Approved quotation', PO_PREPARATION: 'Selected on Pending for PO' };

const itemStatusValue = (it, held) => (
  <Box>
    <StatusChip status={it.approvalStatus || 'PENDING'} />
    {held ? (
      <Box sx={{ mt: 0.5 }} data-testid="item-held-at-quote">
        <StatusChip status="ON_HOLD" tone="purple" label="On hold · 1.02" />
      </Box>
    ) : null}
    {it.approvalStatus === 'REJECTED' && it.rejectionReason ? (
      <Tooltip title={it.rejectionReason}>
        <Typography variant="caption" color="error.main" noWrap sx={{ display: 'block', mt: 0.25 }}>{it.rejectionReason}</Typography>
      </Tooltip>
    ) : null}
  </Box>
);

const vendorStatusValue = (it) => {
  if (it.procurementStatus === 'PO_CREATED' || it.poId) return <StatusChip status="PO_CREATED" label="PO created" tone="green" />;
  if (it.vendorName) return <StatusChip status="SELECTED" label="Selected" tone="blue" />;
  return <StatusChip status="PENDING" label="Not selected yet" tone="neutral" />;
};

// The tiles of ONE item for the step being viewed (client: a step's page
// shows only what happens at that step):
//   1.01 — the item as raised (product, SKU, qty, status, remarks);
//   1.02 — which item + its quotation files (and "on hold at 1.02");
//   1.03 — which item + the vendor chosen + its approved quotation files.
const productTile = (it, idx, indentNumber) => ({ label: 'Product', value: it.itemName || '—', sub: itemRef(indentNumber, it, idx), testId: 'tile-product' });
const qtyText = (it) => (it.quantity != null ? `${it.quantity}${it.unit ? ` ${it.unit}` : ''}` : '—');
const itemGroups = (step, it, idx, indentNumber, heldIds, quoteRow, approvalRow) => {
  if (step === 2) {
    return [
      {
        key: 'item', label: 'Item', tone: 'green', tiles: [
          productTile(it, idx, indentNumber),
          { label: 'Qty', value: it.approvedQuantity || qtyText(it), testId: 'tile-qty' },
          ...(heldIds.has(String(it._id)) ? [{ label: 'Item Status', value: itemStatusValue(it, true) }] : []),
        ],
      },
      {
        key: 'quotation', label: 'Quotation', tone: 'amber', tiles: quoteRow
          ? [{ label: 'Quotation Files (1.02)', value: itemFilesValue(quoteRow, 'quotationDocuments', 'quote'), sub: itemFilesSub(quoteRow), wide: true, testId: 'tile-quotation-files' }]
          : [],
      },
    ];
  }
  if (step === 3) {
    return [
      {
        key: 'item', label: 'Item', tone: 'green', tiles: [
          productTile(it, idx, indentNumber),
          { label: 'Approved Qty', value: it.approvedQuantity || '—', testId: 'tile-approved-qty' },
        ],
      },
      {
        key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
          { label: 'Vendor', value: it.vendorName || '—', sub: it.vendorName ? VENDOR_SOURCE_CAPTION[it.vendorSource] : undefined, testId: 'tile-vendor' },
          { label: 'Vendor Status', value: vendorStatusValue(it), testId: 'tile-vendor-status' },
          ...(approvalRow ? [{ label: 'Approved Quotation (1.03)', value: itemFilesValue(approvalRow, 'approvedQuotationDocuments', 'approval'), sub: itemFilesSub(approvalRow), wide: true, testId: 'tile-approved-quotation-files' }] : []),
        ],
      },
    ];
  }
  return [{
    key: 'item', label: 'Item', tone: 'green', tiles: [
      productTile(it, idx, indentNumber),
      { label: 'SKU', value: it.skuCode || '—', testId: 'tile-sku' },
      { label: 'Qty', value: qtyText(it), testId: 'tile-qty' },
      ...(it.revisedQuantity ? [{ label: 'Revised Qty', value: it.revisedQuantity }] : []),
      { label: 'Approved Qty', value: it.approvedQuantity || '—', testId: 'tile-approved-qty' },
      { label: 'Item Status', value: itemStatusValue(it, heldIds.has(String(it._id))) },
      ...(it.remarks ? [{ label: 'Item Remarks', value: it.remarks, wide: true }] : []),
    ],
  }];
};

// Per-item status for the Quote Step vs. Approved Quotation file tables —
// the SAME raw value (statusDone: 'YES') means two different things
// depending which step it's read from ("the quote was received" vs. "the
// quotation was approved"), so each context gets its own label — still
// through the one shared StatusChip component and its existing semantic
// tones (blue = received/in-hand, green = approved, red = not approved,
// neutral = not required), not a new badge or a new color.
const itemFileStatusChip = (statusDone, context) => {
  if (context === 'approval') {
    if (statusDone === 'YES') return <StatusChip status="APPROVED" />;
    if (statusDone === 'QUOTATION_NOT_APPROVED') return <StatusChip status={statusDone} />;
    if (statusDone === 'ON_HOLD') return <StatusChip status="ON_HOLD" />;
    return <StatusChip status={statusDone || 'PENDING'} />;
  }
  if (statusDone === 'YES') return <StatusChip status="RECEIVED" label="Received" tone="blue" />;
  if (statusDone === 'QUOTE_NOT_REQUIRED') return <StatusChip status={statusDone} />;
  return <StatusChip status={statusDone || 'PENDING'} />;
};

// Item-wise quotation files (Step 1.2) / approved quotation files (Step 1.3)
// as a tile value: the per-item status, the files (same buttons as before),
// then the actual date and remarks of that row.
const itemFilesValue = (row, fileKey, context) => (
  <Box>
    <Box sx={{ mb: 0.6 }}>{itemFileStatusChip(row.statusDone, context)}</Box>
    <FileChipRow docs={(row[fileKey] || []).filter((d) => d?.fileUrl)} />
  </Box>
);
const itemFilesSub = (row) => [row.actualAt ? fmtDate(row.actualAt) : '', row.remarks || ''].filter(Boolean).join(' · ') || undefined;

// Rows of Step 1.2 / 1.3 that belong to one item.
const rowFor = (rows, it, idx) => (rows || []).find((r) => r.itemId && it._id && String(r.itemId) === String(it._id))
  || (!it._id && rows?.length === 1 && idx === 0 ? rows[0] : null);

// The step an indent is at: 1.01 until approved, 1.02 until the quote is in,
// then 1.03 (quotation approval — and after, the indent page's last step).
const indentOwnStep = (indent) => {
  if (!indent || indent.approvalStatus !== 'APPROVED') return 1;
  if (!['RECEIVED', 'NOT_REQUIRED'].includes(indent.quoteStep?.status)) return 2;
  return 3;
};

const IndentDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/purchase-indents');
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading } = useGetIndentQuery(id);
  const indent = data?.data;

  const [submitIndent] = useSubmitIndentMutation();
  const [formOpen, setFormOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [comparativeOpen, setComparativeOpen] = useState(false);
  const [quotationOpen, setQuotationOpen] = useState(false);
  const [poDrawerOpen, setPoDrawerOpen] = useState(false);
  const { startServiceQc, starting: startingServiceQc } = useStartServiceQc();
  // The step this page shows (1.01 – 1.03): the step list the user came from
  // (?step=), else where the indent is now.
  const viewStep = usePfmsViewingStep([1, 3], indentOwnStep(indent));
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');
  // Who approved the quotation (1.03) — the same FMS tasks the history reads
  // (shared RTK cache, no extra request) name the actor of its log entry.
  const me = useSelector((s) => s.auth?.user || null);
  const { data: tasksRes } = useGetFmsTasksByEntityQuery({ entityType: 'INDENT', entityId: id }, { skip: !id });

  if (isLoading) {
    return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  }
  if (!indent) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Indent not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/purchase-indents')}>Back to list</Button>
      </Box>
    );
  }

  const onSubmit = async () => {
    try {
      await submitIndent(indent._id).unwrap();
      enqueueSnackbar('Submitted for approval', { variant: 'success' });
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Failed to submit', { variant: 'error' });
    }
  };

  const isDraft = indent.approvalStatus === 'DRAFT';
  const isPending = indent.approvalStatus === 'PENDING_APPROVAL';
  const isApproved = indent.approvalStatus === 'APPROVED';
  const quoteDone = ['RECEIVED', 'NOT_REQUIRED'].includes(indent.quoteStep?.status);
  const step12Done = ['QUOTE_RECEIVED', 'QUOTE_NOT_REQUIRED'].includes(indent.overallStatus);
  const quotationDone = !!indent.quotationApprovalStep?.statusDone;
  // Step 1.3 saved for some items only (the rest pending / on hold): still open — the
  // indent may already be PO-eligible for its approved items.
  const quotationPartial = !!indent.quotationApprovalStep?.partial;
  // …but opened by Step 1.2 itself (some items need no quotation) and nothing quoted decided yet: the no-quote items are
  // already open for a PO while the quoted ones wait for their approval.
  const quotationNothingApproved = quotationPartial
    && !(indent.quotationApprovalStep?.itemApprovedQuotations || []).some((r) => r.statusDone === 'YES');
  // Step 1.3 was skipped because Step 1.2 was marked "Quote Not Required".
  const quoteSkipped = !!indent.quotationApprovalStep?.skipped;
  const isService = indent.requestType === 'INTERNAL_SERVICE';
  const isRejected = indent.approvalStatus === 'REJECTED';
  const detailItems = itemsOf(indent);
  // Whether any PO has been raised from this indent — once it has, Step 1.2 must
  // not be re-edited (it would desync the downstream approval / PO chain).
  const hasPo = ['PARTIAL_PO_CREATED', 'PO_READY'].includes(indent.overallStatus)
    || detailItems.some((it) => it.procurementStatus === 'PO_CREATED' || it.poId);
  // Items left unticked at Receive Quote (1.02) — on hold there until resumed,
  // while the rest of the indent moves on.
  const heldAtQuote = new Set(indent.quoteComparativeStep?.hold && indent.overallStatus !== 'CLOSED'
    ? (indent.quoteComparativeStep.heldItemIds || []).map(String) : []);

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const goToPOs = () => navigate('/purchase-fms/purchase-orders');
  const nextStep = (() => {
    if (isDraft) {
      return { tone: 'info', title: 'Submit this indent for approval',
        desc: 'Review the items, then send it to the approver.',
        primary: { label: 'Submit for Approval', icon: <Send size={16} />, onClick: onSubmit },
        secondary: { label: 'Edit', onClick: () => setFormOpen(true) } };
    }
    if (isPending) {
      return { tone: 'warn', title: 'Waiting for approval',
        desc: 'This indent needs to be approved before quotations can be raised.',
        primary: { label: 'Approve / Reject', icon: <CheckCircle2 size={16} />, onClick: () => setApprovalOpen(true) } };
    }
    if (isRejected) return null;
    if (isApproved && !quoteDone) {
      return { tone: 'info', title: 'Next: Receive Quote & Make Comparative (Step 1.2)',
        desc: 'Upload vendor quotations for the approved items.',
        primary: { label: 'Receive Quote / Comparative', icon: <FileText size={16} />, onClick: () => setComparativeOpen(true) } };
    }
    if ((step12Done || quotationPartial) && !quotationDone && !quoteSkipped) {
      return { tone: 'info', title: quotationPartial && !quotationNothingApproved ? 'Step 1.3 is partly done — some items are still pending' : 'Next: Approve the Quotation (Step 1.3)',
        desc: quotationNothingApproved
          ? 'Items that need no quotation can already go to a Purchase Order (Pending for PO). Mark the approved quotation for the quoted items.'
          : quotationPartial
            ? 'Approved items can go to a Purchase Order. Select a vendor for the remaining items (or keep them on hold) to finish this step.'
            : 'Mark the approved quotation for each item.',
        primary: { label: 'Approved Quotation 1.03', icon: <FileCheck2 size={16} />, onClick: () => setQuotationOpen(true) } };
    }
    if (canStartServiceQc(indent)) {
      return { tone: 'info', title: 'Next: Service QC (Step 1.9)',
        desc: 'This is an internal-service indent — once the work is done, check it in Incoming QC (attach the service report there).',
        primary: { label: 'Start Service QC', icon: <CheckCircle2 size={16} />, loading: startingServiceQc, onClick: () => startServiceQc(indent) } };
    }
    if (!isService && indent.overallStatus === 'QUOTATION_APPROVED') {
      return { tone: 'success', title: 'Quotation approved — create a Purchase Order',
        desc: 'Pick the approved items and raise a vendor PO (Step 1.4). The same indent can feed multiple POs.',
        primary: { label: 'Create Vendor PO', icon: <ShoppingBag size={16} />, onClick: () => setPoDrawerOpen(true) },
        secondary: { label: 'Go to Purchase Orders', onClick: goToPOs } };
    }
    if (!isService && indent.overallStatus === 'PARTIAL_PO_CREATED') {
      return { tone: 'warn', title: 'Some approved items still need a Purchase Order',
        desc: 'Part of this indent is already on a PO. Create POs for the remaining approved items.',
        primary: { label: 'Create Vendor PO', icon: <ShoppingBag size={16} />, onClick: () => setPoDrawerOpen(true) },
        secondary: { label: 'View Purchase Orders', onClick: goToPOs } };
    }
    if (!isService && indent.overallStatus === 'PO_READY') {
      return { tone: 'success', title: 'All approved items are on purchase orders',
        desc: 'Track approval, release, follow-up and GRN from the Purchase Orders screen.',
        primary: { label: 'Go to Purchase Orders', icon: <ShoppingBag size={16} />, onClick: goToPOs } };
    }
    return null;
  })();

  const approvedQuotationDocs = (() => {
    const step = indent.quotationApprovalStep;
    return step?.approvedQuotationDocuments?.length
      ? step.approvedQuotationDocuments
      : (step?.approvedQuotation?.fileUrl ? [step.approvedQuotation] : []);
  })();

  // Step 1.2 / 1.3 rows and files, folded into the details card.
  const qcStep = indent.quoteComparativeStep;
  const quoteRows = qcStep?.itemQuotations || [];
  const approvalRows = indent.quotationApprovalStep?.itemApprovedQuotations || [];
  const flatQuoteDocs = quoteRows.length ? [] : (qcStep?.quotationDocuments?.length
    ? qcStep.quotationDocuments
    : (qcStep?.quotationUploaded?.fileUrl ? [qcStep.quotationUploaded] : []));
  const itemIds = new Set(detailItems.map((it) => String(it._id || '')));
  // Item-wise rows whose item is no longer on the indent — still shown.
  const orphanQuoteRows = quoteRows.filter((r) => !itemIds.has(String(r.itemId || '')) && !(detailItems.length === 1 && !detailItems[0]._id));
  const orphanApprovalRows = approvalRows.filter((r) => !itemIds.has(String(r.itemId || '')) && !(detailItems.length === 1 && !detailItems[0]._id));
  // Indent-level tiles of Step 1.02 (the quote) and Step 1.03 (the approved
  // quotation) — each shown only on its own step.
  const quoteGroup = {
    key: 'quotation', label: 'Quotation', tone: 'amber', tiles: [
      { label: 'Quote (1.02)', value: <QuoteChip status={indent.quoteStep?.status || 'PENDING'} />, testId: 'tile-quote-status' },
      ...(indent.quoteStep?.remarks ? [{ label: 'Quote Remarks', value: indent.quoteStep.remarks, wide: true }] : []),
      ...(flatQuoteDocs.length ? [{ label: `Quotation Uploaded (${flatQuoteDocs.length})`, value: <FileChipRow docs={flatQuoteDocs} />, wide: true }] : []),
      ...(qcStep?.legacyQuotationDocuments?.length ? [{
        label: `Earlier quotation files — not linked to an item (${qcStep.legacyQuotationDocuments.length})`,
        value: <FileChipRow docs={qcStep.legacyQuotationDocuments} />, wide: true,
      }] : []),
      ...orphanQuoteRows.map((r, i) => ({ label: `Quotation Files — ${r.itemName || `item ${i + 1}`}`, value: itemFilesValue(r, 'quotationDocuments', 'quote'), sub: itemFilesSub(r), wide: true })),
    ],
  };
  // The step-level file list is a copy of the item-wise files (backend keeps
  // it for older screens) — show only files not already on an item's tile.
  const itemApprovedUrls = new Set(approvalRows.flatMap((r) => (r.approvedQuotationDocuments || []).map((d) => d?.fileUrl)).filter(Boolean));
  const extraApprovedDocs = approvedQuotationDocs.filter((d) => d?.fileUrl && !itemApprovedUrls.has(d.fileUrl));
  const quotationApprover = whoDid({
    timeline: indent.activityTimeline, actions: ['APPROVE_QUOTATION'], step: 3, me,
    tasks: [...(tasksRes?.data?.open || []), ...(tasksRes?.data?.history || [])],
  });
  const approvedQuotationGroup = {
    key: 'approved-quotation', label: 'Approved quotation', tone: 'amber', tiles: [
      { label: 'Approved Quotation (1.03)', value: <QuotationChip status={indent.quotationApprovalStep?.statusDone || (quoteSkipped ? 'NOT_REQUIRED' : 'PENDING')} />, testId: 'tile-quotation-status' },
      {
        label: 'Approved By', testId: 'tile-quotation-approved-by',
        value: quotationApprover.name || '—',
        sub: (indent.quotationApprovalStep?.actualAt || quotationApprover.at) ? fmtDate(indent.quotationApprovalStep?.actualAt || quotationApprover.at) : undefined,
      },
      ...(extraApprovedDocs.length ? [{ label: `Approved Quotation File (${extraApprovedDocs.length})`, value: <FileChipRow docs={extraApprovedDocs} />, wide: true }] : []),
      ...(indent.quotationApprovalStep?.remarks ? [{ label: 'Quotation Remarks', value: indent.quotationApprovalStep.remarks, wide: true }] : []),
      ...orphanApprovalRows.map((r, i) => ({ label: `Approved Quotation — ${r.itemName || `item ${i + 1}`}`, value: itemFilesValue(r, 'approvedQuotationDocuments', 'approval'), sub: itemFilesSub(r), wide: true })),
    ],
  };
  const groupsFor = (it, idx) => itemGroups(viewStep, it, idx, indent.indentNumber, heldAtQuote, rowFor(quoteRows, it, idx), rowFor(approvalRows, it, idx));

  // Whether the viewed step is finished (for the history's step status).
  const viewDone = viewStep === 1 ? isApproved
    : viewStep === 2 ? quoteDone
      : (quotationDone && !quotationPartial) || quoteSkipped;

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status pills, the step being viewed, and the Quote
          step's Edit / Resume buttons (they were on the Quote Step card). */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<ClipboardList size={20} />}
        title={indent.indentNumber}
        subject={indent.productNameRevised || detailItems[0]?.itemName}
        step={viewStep}
        chips={(
          <>
            <ApprovalChip status={indent.approvalStatus} />
            {quoteSkipped ? (
              <>
                <StatusChip label="Quote Not Required" tone="neutral" />
                <StatusChip status={isService ? indent.overallStatus : 'PO_READY'} />
              </>
            ) : (
              <OverallChip status={indent.overallStatus} />
            )}
          </>
        )}
        actions={isApproved && heldAtQuote.size > 0 ? (
          <Tooltip title="Items left unticked at Receive Quote — tick and submit them to send them on">
            <Button size="small" variant="contained" color="secondary" startIcon={<PauseCircle size={14} />}
              onClick={() => setComparativeOpen(true)} data-testid="resume-held-items">
              Resume {heldAtQuote.size} on hold
            </Button>
          </Tooltip>
        ) : isApproved && quoteDone && !hasPo && viewStep >= 2 ? (
          <Tooltip title={quoteSkipped ? 'Change Step 1.2 back to "Quote Received" to require quotation approval again' : 'Edit the received quote / comparative'}>
            <Button size="small" variant="outlined" startIcon={<Pencil size={14} />} onClick={() => setComparativeOpen(true)} data-testid="edit-quote-step">
              Edit Quote (1.02)
            </Button>
          </Tooltip>
        ) : null}
      />

      {/* Only two cards (client request): Indent details → Activity history.
          The details card shows only the viewed step's tiles.
          The Quote / Approved Quotation data and files are tiles of the
          details card; their timing is in the history. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<Hash size={18} />}
          title="Indent details"
          badge={detailItems.length > 1 ? `${detailItems.length} rows` : 'Row 1'}
          sections={(() => {
            const request = {
              key: 'request', label: 'Request', tone: 'blue', tiles: [
                { label: 'Raised On', value: fmtDate(indent.timestamp), testId: 'tile-raised-on' },
                { label: 'Raised By', value: indent.raisedBy || '—', testId: 'tile-raised-by' },
                { label: 'Department', value: indent.department || '—' },
                { label: 'Remarks', value: indent.remarks || '—', wide: !!indent.remarks },
              ],
            };
            const approval = {
              key: 'approval', label: 'Approval', tone: 'purple', tiles: [
                { label: 'Approval', value: <ApprovalChip status={indent.approvalStatus} /> },
                { label: 'Approved By', value: indent.approval?.approvedBy || '—', testId: 'tile-approved-by' },
                { label: 'Approved On', value: fmtDate(indent.approval?.approvedAt) },
                ...(indent.approval?.remarks ? [{ label: 'Approval Remarks', value: indent.approval.remarks, wide: true }] : []),
              ],
            };
            // Only the viewed step's tiles (1.01 request + approval · 1.02 quote ·
            // 1.03 approved quotation).
            const indentGroups = viewStep === 1 ? [request, approval]
              : viewStep === 2 ? [quoteGroup] : [approvedQuotationGroup];
            if (detailItems.length <= 1) {
              const itemOnes = detailItems.length ? groupsFor(detailItems[0], 0) : [];
              const [first, ...rest] = itemOnes;
              const groups = viewStep === 1
                ? [request, ...itemOnes, approval]
                // One item: its quotation files sit in the step's own group.
                : viewStep === 2
                  ? [first, { ...quoteGroup, tiles: [...quoteGroup.tiles, ...rest.flatMap((g) => g.tiles)] }].filter(Boolean)
                  : [...itemOnes, approvedQuotationGroup];
              return [{ key: 'one', groups }];
            }
            return [
              { key: 'indent', groups: indentGroups },
              ...detailItems.map((it, idx) => ({
                key: it._id || idx, testId: 'indent-item-row',
                label: `Row ${idx + 1} · ${itemRef(indent.indentNumber, it, idx)}`,
                groups: groupsFor(it, idx),
              })),
            ];
          })()}
        >
          {/* Opened from an FMS task: that task's context + the way back to
              My FMS Tasks (unchanged component, only in that case). */}
          {fromTask ? (
            <PfmsDetailsSection>
              <FmsDoerCard entityType="INDENT" entityId={id} />
            </PfmsDetailsSection>
          ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="INDENT" taskEntityType="INDENT" entityId={id} record={indent}
          upTo={viewStep} viewDone={viewDone}
          stepMeta={{
            2: { planned: indent.quoteStep?.plannedAt, actual: indent.quoteStep?.actualAt, delay: indent.quoteStep?.timeDelay },
            3: { actual: indent.quotationApprovalStep?.actualAt },
          }}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      {/* Drawer + dialogs */}
      <IndentFormDrawer open={formOpen} indent={indent} onClose={() => setFormOpen(false)} />
      <IndentApprovalDialog open={approvalOpen} indent={indent} onClose={() => setApprovalOpen(false)} />
      <QuoteComparativeDialog open={comparativeOpen} indent={indent} onClose={() => setComparativeOpen(false)} />
      <QuotationApprovalDialog open={quotationOpen} indent={indent} onClose={() => setQuotationOpen(false)} />
      <PurchaseOrderFormDrawer open={poDrawerOpen} presetIndent={indent} onClose={() => setPoDrawerOpen(false)} />
    </Box>
  );
};

export default IndentDetail;
