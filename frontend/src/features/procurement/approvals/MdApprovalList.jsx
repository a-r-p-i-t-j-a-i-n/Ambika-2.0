import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  Box, Typography, Paper, TextField, InputAdornment, MenuItem, Autocomplete, Alert, Chip, Tooltip, IconButton, Button,
  Popover, Badge, Select, Skeleton, Dialog, useMediaQuery,
} from '@mui/material';
import {
  ArrowLeft, Search, ShieldCheck, Wallet, Stamp, SlidersHorizontal, RotateCcw, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  FileCheck2, Scale, Banknote, PackageCheck, ReceiptText, FileSignature, FileText, Inbox,
} from 'lucide-react';
import { useSelector } from 'react-redux';
import { useGetMdApprovalsQuery } from '../../../store/api/procurementApi';
import MdPhaseCard from './MdPhaseCard';
import MdSignatureStampDialog from './MdSignatureStampDialog';
import MdApprovalDetailsPanel from './MdApprovalDetailsPanel';
import MdApprovalDetailDrawer from './MdApprovalDetailDrawer';
import MdViewStatusChip, { MdReviewStatusChip } from './MdViewStatusChip';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, ALL_WHEN_UNSET } from '../pfmsTheme';
import { fmtDate } from './approvalMeta';
import {
  MD_VIEW_STATUS, MD_REVIEW_STATUS, isReviewStatus, MD_APPROVAL_PHASES, MD_PHASE_BY_KEY, fmtINR, isMdUser,
} from './mdApprovalMeta';

const BLUE = '#1d4ed8';
const SELECTED_BG = '#e3eeff';

// Phase → card colour + icon (fixed, so a phase keeps its look whatever is selected).
const PHASE_LOOK = {
  PO_APPROVAL:     { tone: 'blue',   icon: FileCheck2 },
  RATE_CHANGE:     { tone: 'violet', icon: Scale },
  ADVANCE_PAYMENT: { tone: 'orange', icon: Banknote },
  GRN:             { tone: 'teal',   icon: PackageCheck },
  VENDOR_INVOICE:  { tone: 'cyan',   icon: ReceiptText },
  BILL_PASSING:    { tone: 'green',  icon: FileSignature },
};
// Column headers that say what the figure / date is once one phase is selected.
const PHASE_HEADERS = {
  PO_APPROVAL:     { amount: 'Grand Total', date: 'PO Date' },
  RATE_CHANGE:     { amount: 'Line Value', date: 'Requested On' },
  ADVANCE_PAYMENT: { amount: 'PI Amount', date: 'PI Date' },
  GRN:             { amount: 'Amount', date: 'GRN Date' },
  VENDOR_INVOICE:  { amount: 'Invoice Amount', date: 'Invoice Date' },
  BILL_PASSING:    { amount: 'Payable', date: 'Voucher Date' },
};
// Pending Approval (the MD must decide / sign) and Pending Review (already approved by the system — the MD reviews
// and signs, nothing waits on it) are different things and are counted apart. The two review tabs belong to
// purchase orders only, so they show for the PO Approval phase / all phases.
const STATUS_TABS = [
  { key: '', label: 'All', summaryKey: 'total', color: BLUE },
  { key: 'PENDING', label: 'Pending Approval', summaryKey: 'pending', color: MD_VIEW_STATUS.PENDING.color, chipBg: '#fef3c7' },
  { key: 'PENDING_REVIEW', label: 'Pending Review', summaryKey: 'pendingReview', color: MD_REVIEW_STATUS.PENDING_REVIEW.color, chipBg: MD_REVIEW_STATUS.PENDING_REVIEW.chipBg, review: true },
  { key: 'APPROVED', label: 'Approved', summaryKey: 'approved', color: MD_VIEW_STATUS.APPROVED.color, chipBg: '#dbeafe' },
  { key: 'REJECTED', label: 'Rejected', summaryKey: 'rejected', color: MD_VIEW_STATUS.REJECTED.color, chipBg: '#ffe4e6' },
  { key: 'COMPLETED', label: 'Completed', summaryKey: 'completed', color: MD_VIEW_STATUS.COMPLETED.color, chipBg: '#dcfce7' },
  { key: 'REVIEWED', label: 'Reviewed & Signed', summaryKey: 'reviewed', color: MD_REVIEW_STATUS.REVIEWED.color, chipBg: MD_REVIEW_STATUS.REVIEWED.chipBg, review: true },
];
const PAGE_SIZES = [5, 10, 25, 50, 100];
// Adaptive pagination: a row is never shorter than ROW_MIN or taller than ROW_MAX; the rows that fit the table body are shown.
const ROW_MIN = 48;
const ROW_MAX = 64;
const FALLBACK_ROW = 56;
const DEFAULT_PHASE = MD_APPROVAL_PHASES[0].value;

const RC_RATE = (n, unit) => (n == null ? '—' : `${fmtINR(n)}${unit ? ` / ${unit}` : ''}`);
/** "₹180.00 → ₹185.00 / KG", "KG → BOX" or both — what a rate / unit change asks for. */
const rateChangeSummary = (r) => {
  if (r?.source !== 'RATE_CHANGE') return '';
  const parts = [];
  if (r.changeType !== 'UNIT') parts.push(`${r.oldRate == null ? '—' : RC_RATE(r.oldRate)} → ${RC_RATE(r.requestedRate, r.newUnit || r.unit)}`);
  if (r.changeType === 'UNIT' || r.changeType === 'RATE_UNIT') parts.push(`${r.oldUnit || '—'} → ${r.newUnit || r.unit || '—'}`);
  return parts.join(' · ');
};

// One grid for header + rows. Narrow list (< 560px wide): the date folds into the vendor caption.
const GRID_COLS = 'minmax(0, 1.7fr) 96px minmax(88px, 0.9fr) 118px';
const GRID_COLS_NARROW = 'minmax(0, 1.5fr) minmax(80px, 0.9fr) 110px';
const rowGridSx = {
  display: 'grid', gridTemplateColumns: GRID_COLS, alignItems: 'center', columnGap: 1.5, px: 1.5,
  '@container (max-width: 560px)': { gridTemplateColumns: GRID_COLS_NARROW, '& .mda-date': { display: 'none' } },
};

const FilterField = ({ children }) => <Box sx={{ minWidth: 0 }}>{children}</Box>;

/**
 * MD Approval — master-detail split view of every Purchase FMS approval.
 *
 *   header · phase selector (pending counts) ·
 *   [ list panel: status tabs, search + Filters, table, pager | details panel ]
 *
 * Data is the one GET /approvals query (which already merges PO approvals, rate /
 * unit changes and vendor invoices with the MD's sign-offs on GRN, PI advance and
 * Bill Passing vouchers). The phase selector, status tabs, filters and pager all
 * narrow that same query on the server, so counts always belong to the selected
 * phase and never to the current page. A row only SELECTS a record — it is the
 * details panel's actions that open the existing approval flows.
 *
 * Rendered by the Purchase FMS hub at /purchase-fms/md-approvals, for MD users
 * only; GET /approvals is MD-only on the server as well.
 */
const MdApprovalList = ({ onBack } = {}) => {
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const split = useMediaQuery('(min-width:1100px)');
  // Desktop with a usable height: the dashboard fills the window exactly (no page scroll) and the
  // table shows as many whole rows as its body can hold. Otherwise it flows and scrolls naturally.
  const fit = useMediaQuery('(min-width:1100px) and (min-height:560px)');
  const [page, setPage] = useState(0);
  const [pageMode, setPageMode] = useState('auto'); // 'auto' | a fixed page size
  const [fitRows, setFitRows] = useState(0);
  const [rowH, setRowH] = useState(FALLBACK_ROW);
  const [fitH, setFitH] = useState(null);
  const rootRef = useRef(null);
  const bodyRef = useRef(null);
  const fitRowsRef = useRef(0);
  const auto = fit && pageMode === 'auto';
  const pageSize = auto ? fitRows : (pageMode === 'auto' ? 10 : pageMode);
  const pagination = { page, pageSize: pageSize || 10 };

  // Page height = what is really left below the page's own top edge (measured, so the
  // application chrome above it — whatever its height — is accounted for).
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!fit || !el) { setFitH(null); return undefined; }
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      setFitH(Math.max(480, Math.floor(document.documentElement.clientHeight - top)));
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, [fit]);

  // Whole rows that fit the table body. Changing the count keeps the first visible record in view
  // (no jump back to page 1) and only fires when the number really changes.
  const applyFit = useCallback((n) => {
    const prev = fitRowsRef.current;
    if (n === prev) return;
    fitRowsRef.current = n;
    setFitRows(n);
    if (prev) setPage((p) => Math.floor((p * prev) / n));
  }, []);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!auto || !el) { setRowH(FALLBACK_ROW); return undefined; }
    let t;
    const measure = () => {
      const h = el.clientHeight;
      if (h <= 0) return;
      const n = Math.max(1, Math.floor(h / ROW_MIN));
      setRowH(Math.min(ROW_MAX, Math.floor(h / n)));
      applyFit(n);
    };
    measure();
    const ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(measure, 120); });
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(t); };
  }, [auto, applyFit]);
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [statusFilterRaw, setStatusFilter] = useState('');
  // The approval phase (PO Approval, Bill Passing …) — set by the phase selector or the Module filter.
  const [moduleFilter, setModuleFilter] = useState(DEFAULT_PHASE);
  const [vendorFilter, setVendorFilter] = useState(null);
  // A review tab only means something for purchase orders: leaving the PO phase drops it.
  const showReviewTabs = !moduleFilter || moduleFilter === 'PO_APPROVAL';
  const statusFilter = !showReviewTabs && isReviewStatus(statusFilterRaw) ? '' : statusFilterRaw;
  const reviewTab = isReviewStatus(statusFilter);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false); // small screens: full-screen details
  const [expanded, setExpanded] = useState(null);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [filterAnchor, setFilterAnchor] = useState(null);

  const resetPage = () => setPage(0);
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // Advanced filters (Filters popover): Module / Phase, Vendor, From, To. Search and Status stay visible.
  const advancedCount = [vendorFilter, from, to].filter(Boolean).length + (moduleFilter ? 0 : 1);
  const anyFilterActive = Boolean(search || statusFilter || vendorFilter || from || to);
  const clearAdvanced = () => { setVendorFilter(null); setFrom(''); setTo(''); setModuleFilter(DEFAULT_PHASE); resetPage(); };
  const clearAll = () => { resetSearch(); setStatusFilter(''); clearAdvanced(); };

  const {
    data, currentData, isLoading, isFetching, isError, refetch,
  } = useGetMdApprovalsQuery({
    page: page + 1,
    limit: pagination.pageSize,
    search: search || undefined,
    // The review tabs filter the MD Review & Sign track (?review=), the others the approval status (?status=).
    status: (!reviewTab && statusFilter) || undefined,
    review: (reviewTab && statusFilter) || undefined,
    phase: moduleFilter || undefined,
    vendor: vendorFilter || undefined,
    ...(from ? { from: `${from}T00:00:00` } : {}),
    ...(to ? { to: `${to}T23:59:59` } : {}),
  }, { refetchOnMountOrArgChange: true, skip: auto && !fitRows });
  // Rows come from the CURRENT arguments only (never a previous phase / page's rows);
  // counts may briefly keep the previous figures while a new query loads.
  const rows = currentData?.data?.rows || [];
  const listLoading = isLoading || (isFetching && !currentData) || (auto && !fitRows);
  const summary = (currentData || data)?.data?.summary || {};
  const phaseCounts = Object.fromEntries(((currentData || data)?.data?.phases || []).map((p) => [p.key, p]));
  const vendors = (currentData || data)?.data?.vendors || [];
  const total = currentData?.meta?.total ?? data?.meta?.total ?? 0;
  const lastPage = Math.max(0, Math.ceil(total / pagination.pageSize) - 1);

  // Header count: every approval across the five phases (falls back to the selected phase's total).
  const overall = MD_APPROVAL_PHASES.reduce((n, p) => n + (phaseCounts[p.value]?.total || 0), 0) || summary.total || 0;
  const activePhase = MD_PHASE_BY_KEY[moduleFilter];
  const headers = PHASE_HEADERS[moduleFilter] || { amount: 'Amount', date: 'Date' };

  // The page vanished under us (last row of the last page was decided) → step back.
  if (currentData && !isFetching && rows.length === 0 && total > 0 && pagination.page > lastPage) {
    setPage(lastPage);
  }

  // Selection is by record id. A selection that is not in the list any more (filter, page,
  // phase, a decision) falls back to the first record, so the panel never shows a stale one.
  const selectedRow = rows.find((r) => r._id === selectedId) || rows[0] || null;
  const selectRow = (r, open) => { setSelectedId(r._id); if (open) setDetailsOpen(true); };
  const onRowKeyDown = (e, r, i) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRow(r, !split); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    selectRow(next, false);
    e.currentTarget.parentElement?.querySelector(`[data-row-id="${next._id}"]`)?.focus();
  };

  const scopeLabel = activePhase ? activePhase.label : 'All Approvals';
  const showFrom = total === 0 ? 0 : pagination.page * pagination.pageSize + 1;
  const showTo = Math.min(total, (pagination.page + 1) * pagination.pageSize);
  const pageNumbers = (() => {
    const pages = lastPage + 1;
    const start = Math.max(0, Math.min(pagination.page - 1, pages - 3));
    return Array.from({ length: Math.min(3, pages) }, (_, i) => start + i);
  })();
  const goPage = (p) => setPage(Math.min(Math.max(p, 0), lastPage));

  const pagerBtnSx = (activeBtn) => ({
    minWidth: 32, width: 32, height: 32, p: 0, borderRadius: '8px', border: `1px solid ${activeBtn ? BLUE : PFMS.line}`,
    bgcolor: activeBtn ? BLUE : '#fff', color: activeBtn ? '#fff' : PFMS.ink, fontWeight: 700, fontSize: '0.85rem',
    '&:hover': { bgcolor: activeBtn ? BLUE : '#f1f5f9' }, '&.Mui-disabled': { color: PFMS.faint, bgcolor: '#f8fafc' },
  });

  const detailsPanel = selectedRow && (
    <MdApprovalDetailsPanel key={selectedRow._id} row={selectedRow} onExpand={() => setExpanded(selectedRow)}
      onClose={split ? undefined : () => setDetailsOpen(false)} />
  );

  return (
    <Box ref={rootRef} data-testid="md-dashboard" data-fit={fit ? 'true' : 'false'}
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, ...pfmsPageSx, p: { xs: 1.5, md: 1.5 }, boxSizing: 'border-box',
        ...(fit ? { height: fitH || undefined, minHeight: 0, overflow: 'hidden' } : {}) }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexShrink: 0 }}>
        {onBack && (
          <Tooltip title="Back">
            <IconButton aria-label="Back" onClick={onBack} data-testid="md-approval-back"
              sx={{ bgcolor: PFMS.surface, border: `1px solid ${PFMS.line}`, width: 36, height: 36, flexShrink: 0 }}>
              <ArrowLeft size={18} />
            </IconButton>
          </Tooltip>
        )}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ ...pfmsTitleSx, fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: 1 }}>
            <ShieldCheck size={20} color="#b45309" /> MD Approval ({overall})
          </Typography>
          <Typography noWrap title="Every approval across Purchase FMS in one table. Work continues while an approval is pending — only payment waits for it." sx={{ ...pfmsSubtitleSx, mt: 0.25, fontSize: '0.8rem' }}>
            Every approval across Purchase FMS in one table. Work continues while an approval is pending — only payment waits for it.
          </Typography>
        </Box>
        {isMd && (
          <Button size="small" variant="outlined" startIcon={<Stamp size={15} />} onClick={() => setSignatureOpen(true)}
            data-testid="md-signature-stamp-open"
            sx={{ flexShrink: 0, whiteSpace: 'nowrap', bgcolor: PFMS.surface, color: BLUE, borderColor: '#93b4f0', fontWeight: 700, textTransform: 'none', height: 36, px: 2 }}>
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Signature &amp; Stamp</Box>
            <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>Sign</Box>
          </Button>
        )}
      </Box>

      {/* Phase selector — pending count per phase */}
      <Box data-testid="md-phase-cards" sx={{
        flexShrink: 0, display: 'grid', gap: 1, alignItems: 'stretch',
        gridTemplateColumns: { sm: 'repeat(auto-fit, minmax(168px, 1fr))' },
        gridAutoFlow: { xs: 'column', sm: 'row' },
        gridAutoColumns: { xs: '72%', sm: 'auto' },
        overflowX: { xs: 'auto', sm: 'visible' },
        scrollSnapType: { xs: 'x mandatory', sm: 'none' },
        '& > *': { scrollSnapAlign: 'start' },
      }}>
        {MD_APPROVAL_PHASES.map((p) => (
          <MdPhaseCard key={p.value} phase={p} counts={phaseCounts[p.value]}
            active={moduleFilter === p.value} onClick={() => onFilterChange(setModuleFilter)(p.value)}
            toneName={PHASE_LOOK[p.value]?.tone} icon={PHASE_LOOK[p.value]?.icon} />
        ))}
      </Box>

      {summary.paymentBlocked > 0 && (
        <Alert severity="warning" icon={<Wallet size={18} />} sx={{ flexShrink: 0, borderRadius: '8px', py: 0, '& .MuiAlert-message': { py: 0.5 }, '& .MuiAlert-icon': { py: 0.75 } }}>
          <b>{summary.paymentBlocked}</b> payment{summary.paymentBlocked === 1 ? '' : 's'} cannot be made until you approve {summary.paymentBlocked === 1 ? 'it' : 'them'}.
        </Alert>
      )}

      {/* Master – detail */}
      <Box data-testid="md-split" sx={{ display: 'grid', gap: 1.5, alignItems: fit ? 'stretch' : 'start', gridTemplateColumns: split ? 'minmax(0, 1.28fr) minmax(0, 1fr)' : 'minmax(0, 1fr)',
        ...(fit ? { flex: 1, minHeight: 0, gridTemplateRows: 'minmax(0, 1fr)' } : {}) }}>
        {/* LIST PANEL */}
        <Paper variant="outlined" data-testid="md-approvals-table" sx={{ borderRadius: '10px', borderColor: PFMS.line, bgcolor: '#fff', containerType: 'inline-size', minWidth: 0, display: 'flex', flexDirection: 'column', ...(fit ? { minHeight: 0, overflow: 'hidden' } : {}) }}>
          <Box sx={{ px: 2, pt: 1.25, pb: 1.25, flexShrink: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.75 }}>
              <Box sx={{ color: '#0f766e', display: 'flex' }}><FileText size={24} /></Box>
              <Typography component="h2" sx={{ fontSize: '1.2rem', fontWeight: 800, color: PFMS.ink }} data-testid="md-list-title">{scopeLabel}</Typography>
              <Chip size="small" label={isLoading ? '…' : total} data-testid="md-table-count"
                sx={{ height: 24, fontSize: '0.8rem', fontWeight: 800, bgcolor: '#dbeafe', color: BLUE }} />
            </Box>

            {/* Status tabs — counts are the selected phase's, from the server */}
            <Box role="tablist" aria-label="Approval status" data-testid="md-status-tabs"
              sx={{ display: 'flex', gap: 0.25, borderBottom: `1px solid ${PFMS.line}`, mb: 1, overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
              {STATUS_TABS.filter((t) => !t.review || showReviewTabs).map((t) => {
                const on = statusFilter === t.key;
                return (
                  <Box key={t.key || 'all'} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} data-testid={`md-status-tab-${t.key || 'ALL'}`}
                    onClick={() => onFilterChange(setStatusFilter)(t.key)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onFilterChange(setStatusFilter)(t.key); } }}
                    sx={{
                      display: 'flex', alignItems: 'center', gap: 0.75, px: 1.1, py: 0.6, cursor: 'pointer', whiteSpace: 'nowrap', outline: 'none',
                      borderBottom: `3px solid ${on ? BLUE : 'transparent'}`, mb: '-1px', bgcolor: on ? '#eef4ff' : 'transparent', borderRadius: '6px 6px 0 0',
                      color: on ? BLUE : PFMS.ink, fontWeight: on ? 800 : 600, fontSize: '0.86rem',
                      '&:hover': { bgcolor: on ? '#eef4ff' : '#f8fafc' }, '&:focus-visible': { boxShadow: `inset 0 0 0 2px ${BLUE}` },
                    }}>
                    {t.label}
                    <Box component="span" data-count={t.key || 'all'} sx={{
                      minWidth: 22, height: 20, px: 0.75, borderRadius: '10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '0.74rem', fontWeight: 800, bgcolor: t.chipBg || '#dbeafe', color: t.color, fontVariantNumeric: 'tabular-nums',
                    }}>
                      {summary[t.summaryKey] ?? 0}
                    </Box>
                  </Box>
                );
              })}
            </Box>

            {/* Search + Filters */}
            <Box sx={{ display: 'flex', gap: 1 }}>
              <TextField id="mda-search" size="small" fullWidth sx={{ '& .MuiOutlinedInput-root': { height: 38 } }} placeholder="Search vendor or reference number..."
                value={searchInput} onChange={(e) => { setSearchInput(e.target.value); resetPage(); }}
                inputProps={{ 'aria-label': 'Search approvals', 'data-testid': 'md-search' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><Search size={17} color={PFMS.faint} /></InputAdornment> }} />
              <Badge badgeContent={advancedCount} color="primary" invisible={!advancedCount} data-testid="md-filter-count">
                <Button variant="outlined" startIcon={<SlidersHorizontal size={16} />} onClick={(e) => setFilterAnchor(e.currentTarget)}
                  data-testid="md-filters-open" aria-haspopup="dialog"
                  sx={{ height: 38, whiteSpace: 'nowrap', color: PFMS.ink, borderColor: PFMS.line, fontWeight: 700, textTransform: 'none', px: 2 }}>
                  Filters
                </Button>
              </Badge>
            </Box>
            {anyFilterActive && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', mt: 1 }} data-testid="md-table-scope">
                {vendorFilter && <Chip size="small" label={`Vendor: ${vendorFilter}`} data-scope="vendor" onDelete={() => onFilterChange(setVendorFilter)(null)} sx={{ maxWidth: 240 }} />}
                {(from || to) && <Chip size="small" label={`${from ? fmtDate(from) : '…'} – ${to ? fmtDate(to) : '…'}`} data-scope="dates" onDelete={() => { setFrom(''); setTo(''); resetPage(); }} />}
                {search && <Chip size="small" label={`“${search}”`} data-scope="search" onDelete={() => { resetSearch(); resetPage(); }} sx={{ maxWidth: 240 }} />}
                {statusFilter && <Chip size="small" label={(MD_VIEW_STATUS[statusFilter] || MD_REVIEW_STATUS[statusFilter]).label} data-scope="status" onDelete={() => onFilterChange(setStatusFilter)('')} />}
                <Button size="small" variant="text" startIcon={<RotateCcw size={14} />} onClick={clearAll} data-testid="md-table-reset"
                  sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                  Reset filters
                </Button>
              </Box>
            )}
          </Box>

          {/* Table */}
          <Box role="table" aria-label={`${scopeLabel} approvals`} aria-rowcount={total} sx={{ borderTop: `1px solid ${PFMS.line}`, display: 'flex', flexDirection: 'column', ...(fit ? { flex: 1, minHeight: 0 } : {}) }}>
            <Box role="row" sx={{ ...rowGridSx, height: 36, flexShrink: 0, bgcolor: '#f1f5f9', fontSize: '0.82rem', fontWeight: 800, color: PFMS.ink }}>
              <Box role="columnheader">Vendor &amp; reference</Box>
              <Box role="columnheader" className="mda-date">{headers.date.replace('Date', 'date').replace('On', 'on')}</Box>
              <Box role="columnheader" sx={{ textAlign: 'right' }}>{headers.amount}</Box>
              <Box role="columnheader">Status</Box>
            </Box>
            <Box ref={bodyRef} data-testid="md-table-body" sx={{ ...(fit ? { flex: 1, minHeight: 0, overflowY: 'auto' } : {}), opacity: isFetching && currentData ? 0.65 : 1, transition: 'opacity .15s' }}>

            {isError ? (
              <Box sx={{ p: 3 }}>
                <Alert severity="error" action={<Button color="inherit" size="small" onClick={refetch}>Retry</Button>}>
                  Could not load approvals.
                </Alert>
              </Box>
            ) : listLoading ? (
              <Box sx={{ px: 1.5, py: 1 }} data-testid="md-list-loading">
                {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={rowH - 12} sx={{ my: 0.75 }} />)}
              </Box>
            ) : rows.length === 0 ? (
              <Box sx={{ py: 6, textAlign: 'center', color: PFMS.sub }} data-testid="md-list-empty">
                <Inbox size={30} />
                <Typography sx={{ mt: 1, fontSize: '0.9rem', fontWeight: 600 }}>
                  {anyFilterActive ? 'No approvals match these filters' : `No ${scopeLabel} approvals yet`}
                </Typography>
              </Box>
            ) : rows.map((r, i) => {
              const on = selectedRow?._id === r._id;
              const change = rateChangeSummary(r);
              const caption = r.source === 'RATE_CHANGE' ? [r.documentNumber, r.itemName].filter(Boolean).join(' · ') : r.documentNumber;
              return (
                <Box key={r._id} role="row" aria-selected={on} tabIndex={0} data-row-id={r._id} data-selected={on ? 'true' : 'false'}
                  data-testid="md-row" data-status={String(r.approvalStatus).toLowerCase()}
                  onClick={() => selectRow(r, !split)} onKeyDown={(e) => onRowKeyDown(e, r, i)}
                  sx={{
                    ...rowGridSx, height: rowH, boxSizing: 'border-box', overflow: 'hidden', cursor: 'pointer', outline: 'none',
                    borderTop: `1px solid ${PFMS.lineSoft}`, bgcolor: on ? SELECTED_BG : 'transparent',
                    boxShadow: on ? `inset 4px 0 0 ${BLUE}` : 'none',
                    '&:hover': { bgcolor: on ? SELECTED_BG : '#f8fafc' }, '&:focus-visible': { boxShadow: `inset 0 0 0 2px ${BLUE}` },
                  }}>
                  <Box role="cell" sx={{ minWidth: 0 }}>
                    <Tooltip title={r.vendorName || ''} enterDelay={600}>
                      <Typography sx={{ fontSize: '0.92rem', fontWeight: 700, color: BLUE, lineHeight: 1.3 }} noWrap>
                        {r.vendorName || '—'}
                      </Typography>
                    </Tooltip>
                    <Typography noWrap sx={{ fontSize: '0.78rem', color: PFMS.sub }} title={caption}>
                      {caption || '—'}
                      {r.newVendor && r.approvalStatus === 'PENDING' && <Box component="span" sx={{ ml: 0.75, color: '#6d28d9', fontWeight: 700 }}>· New vendor</Box>}
                      <Box component="span" sx={{ display: 'none', '@container (max-width: 560px)': { display: 'inline' } }}> · {fmtDate(r.documentDate || r.requestedAt)}</Box>
                    </Typography>
                  </Box>
                  <Box role="cell" className="mda-date" sx={{ fontSize: '0.86rem', color: PFMS.ink }}>{fmtDate(r.documentDate || r.requestedAt)}</Box>
                  <Box role="cell" sx={{ textAlign: 'right', minWidth: 0 }}>
                    <Typography noWrap sx={{ fontSize: '0.92rem', fontWeight: 800, color: BLUE, fontVariantNumeric: 'tabular-nums', lineHeight: 1.3 }} title={fmtINR(r.amount)}>{fmtINR(r.amount)}</Typography>
                    {change && <Typography noWrap sx={{ fontSize: '0.68rem', color: PFMS.sub, lineHeight: 1.2 }} title={change}>{change}</Typography>}
                  </Box>
                  <Box role="cell" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.25 }}>
                    <MdViewStatusChip status={r.approvalStatus} />
                    {r.reviewStatus && <MdReviewStatusChip status={r.reviewStatus} />}
                  </Box>
                </Box>
              );
            })}
            </Box>
          </Box>

          {/* Pagination */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', px: 1.5, py: 1, flexShrink: 0, borderTop: `1px solid ${PFMS.line}` }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography sx={{ fontSize: '0.88rem', color: PFMS.ink, fontWeight: 600 }} data-testid="md-page-range">
                {showFrom === showTo ? showFrom : `${showFrom} – ${showTo}`} of {total}
              </Typography>
              <Select size="small" value={!fit && pageMode === 'auto' ? 10 : pageMode} data-testid="md-page-size" inputProps={{ 'aria-label': 'Rows per page' }}
                onChange={(e) => { setPageMode(e.target.value); setPage(0); }}
                sx={{ height: 32, fontSize: '0.82rem' }}>
                {fit && <MenuItem value="auto">Auto fit</MenuItem>}
                {PAGE_SIZES.map((n) => <MenuItem key={n} value={n}>{n} / page</MenuItem>)}
              </Select>
            </Box>
            <Box sx={{ display: 'flex', gap: 0.5 }} data-testid="md-pager">
              <Button aria-label="First page" disabled={pagination.page === 0} onClick={() => goPage(0)} sx={pagerBtnSx(false)}><ChevronsLeft size={16} /></Button>
              <Button aria-label="Previous page" disabled={pagination.page === 0} onClick={() => goPage(pagination.page - 1)} sx={pagerBtnSx(false)}><ChevronLeft size={16} /></Button>
              {pageNumbers.map((n) => (
                <Button key={n} aria-label={`Page ${n + 1}`} aria-current={n === pagination.page ? 'page' : undefined} onClick={() => goPage(n)} sx={pagerBtnSx(n === pagination.page)}>{n + 1}</Button>
              ))}
              <Button aria-label="Next page" disabled={pagination.page >= lastPage} onClick={() => goPage(pagination.page + 1)} sx={pagerBtnSx(false)}><ChevronRight size={16} /></Button>
              <Button aria-label="Last page" disabled={pagination.page >= lastPage} onClick={() => goPage(lastPage)} sx={pagerBtnSx(false)}><ChevronsRight size={16} /></Button>
            </Box>
          </Box>
        </Paper>

        {/* DETAILS PANEL (large screens) */}
        {split && (
          <Paper variant="outlined" data-testid="md-details-card"
            sx={{ borderRadius: '10px', borderColor: PFMS.line, bgcolor: '#fff', display: 'flex', flexDirection: 'column',
              minHeight: 0, overflow: 'hidden', minWidth: 0 }}>
            {listLoading ? (
              <Box sx={{ p: 2 }}><Skeleton height={36} /><Skeleton height={90} /><Skeleton height={160} /></Box>
            ) : selectedRow ? detailsPanel : (
              <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', color: PFMS.sub, p: 4, textAlign: 'center' }} data-testid="md-details-empty">
                <Box><FileText size={32} /><Typography sx={{ mt: 1, fontSize: '0.9rem', fontWeight: 600 }}>Select an approval to see its details</Typography></Box>
              </Box>
            )}
          </Paper>
        )}
      </Box>

      {/* Small screens: the selected record in a full-screen dialog */}
      {!split && (
        <Dialog fullScreen open={detailsOpen && Boolean(selectedRow)} onClose={() => setDetailsOpen(false)}>
          {detailsPanel}
        </Dialog>
      )}

      {/* Advanced filters */}
      <Popover open={Boolean(filterAnchor)} anchorEl={filterAnchor} onClose={() => setFilterAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { width: 320, maxWidth: 'calc(100vw - 24px)', p: 2, borderRadius: '10px' }, 'data-testid': 'md-filters-popover' }}>
        <Typography sx={{ fontWeight: 800, mb: 1.5 }}>Filters</Typography>
        <Box sx={{ display: 'grid', gap: 1.75 }}>
          <FilterField>
            <TextField size="small" select fullWidth label="Module / Phase" value={moduleFilter} data-testid="md-filter-module"
              SelectProps={ALL_WHEN_UNSET} InputLabelProps={{ shrink: true }}
              onChange={(e) => onFilterChange(setModuleFilter)(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {MD_APPROVAL_PHASES.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
            </TextField>
          </FilterField>
          <FilterField>
            <Autocomplete size="small" fullWidth options={vendors} value={vendorFilter}
              onChange={(_e, v) => onFilterChange(setVendorFilter)(v)}
              renderInput={(params) => <TextField {...params} label="Vendor" />} />
          </FilterField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <DateInputDDMMYYYY size="small" label="From" fullWidth value={from} onChange={onFilterChange(setFrom)} sx={{ width: '100%' }} />
            <DateInputDDMMYYYY size="small" label="To" fullWidth value={to} onChange={onFilterChange(setTo)} sx={{ width: '100%' }} />
          </Box>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 2 }}>
          <Button size="small" startIcon={<RotateCcw size={14} />} onClick={clearAdvanced} data-testid="md-filters-clear" sx={{ textTransform: 'none' }}>Clear filters</Button>
          <Button size="small" variant="contained" onClick={() => setFilterAnchor(null)} sx={{ textTransform: 'none' }}>Done</Button>
        </Box>
      </Popover>

      {/* Expand → the existing full detail drawer */}
      <MdApprovalDetailDrawer
        row={expanded ? (rows.find((r) => r._id === expanded._id) || expanded) : null}
        onClose={() => setExpanded(null)}
      />
      <MdSignatureStampDialog open={signatureOpen} onClose={() => setSignatureOpen(false)} />
    </Box>
  );
};

export default MdApprovalList;
