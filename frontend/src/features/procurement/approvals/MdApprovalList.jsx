import React, { useEffect, useRef, useState } from 'react';
import { serialColumn } from '../components/serialNumber';
import {
  Box, Typography, Paper, TextField, InputAdornment, MenuItem, Autocomplete, Alert, Chip, Tooltip, IconButton, Button,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  ArrowLeft, Search, ShieldCheck, Clock, BadgeCheck, CheckCheck, Wallet, XCircle, Stamp,
  FileCheck2, Scale, Banknote, PackageCheck, ReceiptText, FileSignature, CheckCircle2, PenTool, Eye, ExternalLink, RotateCcw,
} from 'lucide-react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { useGetMdApprovalsQuery } from '../../../store/api/procurementApi';
import MdPhaseCard from './MdPhaseCard';
import MdSignatureStampDialog from './MdSignatureStampDialog';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import PfmsKpiCard from '../components/PfmsKpiCard';
import { STEP_TONES } from '../../o2d-fms/components/O2dStepCard';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET } from '../pfmsTheme';
import { fmtDate, fmtTime } from './approvalMeta';
import {
  MD_VIEW_STATUS, MD_VIEW_STATUSES, MD_APPROVAL_PHASES, MD_PHASE_BY_KEY, fmtINR, isMdUser, isEngineRow,
} from './mdApprovalMeta';
import MdApprovalDetailDrawer from './MdApprovalDetailDrawer';
import MdViewStatusChip from './MdViewStatusChip';
import PurchaseOrderApprovalDialog from '../purchase-orders/PurchaseOrderApprovalDialog';
import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';

// Phase → card colour + icon (fixed, so a phase keeps its look whatever is selected).
const PHASE_LOOK = {
  PO_APPROVAL:     { tone: 'blue',   icon: FileCheck2 },
  RATE_CHANGE:     { tone: 'violet', icon: Scale },
  ADVANCE_PAYMENT: { tone: 'orange', icon: Banknote },
  GRN:             { tone: 'teal',   icon: PackageCheck },
  VENDOR_INVOICE:  { tone: 'cyan',   icon: ReceiptText },
  BILL_PASSING:    { tone: 'green',  icon: FileSignature },
};
// Short phase names for the table's chips (the full name is the chip's tooltip).
const PHASE_SHORT = {
  PO_APPROVAL: 'PO Approval', RATE_CHANGE: 'Rate / Unit', ADVANCE_PAYMENT: 'Advance',
  GRN: 'GRN & QC', VENDOR_INVOICE: 'Vendor Invoice', BILL_PASSING: 'Bill Passing',
};
const toneOf = (phase) => STEP_TONES[PHASE_LOOK[phase]?.tone] || STEP_TONES.grey;

// Column headers that say what the figure / date is once one phase is selected.
const PHASE_HEADERS = {
  PO_APPROVAL:     { amount: 'Grand Total', date: 'PO Date' },
  RATE_CHANGE:     { amount: 'Line Value', date: 'Requested On' },
  ADVANCE_PAYMENT: { amount: 'PI Amount', date: 'PI Date' },
  GRN:             { amount: 'Amount', date: 'GRN Date' },
  VENDOR_INVOICE:  { amount: 'Invoice Amount', date: 'Invoice Date' },
  BILL_PASSING:    { amount: 'Payable', date: 'Voucher Date' },
};

const RC_TYPE_LABEL = { RATE: 'Rate', UNIT: 'Unit', RATE_UNIT: 'Rate + Unit' };
const rate = (n, unit) => (n == null ? '—' : `${fmtINR(n)}${unit ? ` / ${unit}` : ''}`);
/** "₹180.00 → ₹185.00 / KG", "KG → BOX" or both — what a rate / unit change asks for. */
const rateChangeSummary = (r) => {
  if (r?.source !== 'RATE_CHANGE') return '';
  const parts = [];
  if (r.changeType !== 'UNIT') parts.push(`${r.oldRate == null ? '—' : rate(r.oldRate)} → ${rate(r.requestedRate, r.newUnit || r.unit)}`);
  if (r.changeType === 'UNIT' || r.changeType === 'RATE_UNIT') parts.push(`${r.oldUnit || '—'} → ${r.newUnit || r.unit || '—'}`);
  return parts.join(' · ');
};

// Column widths (fixed) / minimum widths (flex) — the columns and the
// narrow-table fit below read the same numbers.
const COL_W = {
  __serial: 56, documentNumber: 150, phase: 128, changeType: 110, rcChange: 190, vendorName: 130,
  amount: 120, documentDate: 100, requestedByName: 128, approvalStatus: 176, decidedByName: 140, action: 158,
};
// Narrow table: least important first. A column that steps aside is folded into
// a neighbour (date + requester → the Reference caption, decider → the Status
// caption), and every field is still in the row drawer.
const NARROW_DROP_ORDER = ['requestedByName', 'documentDate', 'decidedByName', 'phase'];

const sectionLabelSx = { fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: PFMS.sub };
const mainSx = { fontSize: '0.8rem', lineHeight: 1.3 };
const capSx = { fontSize: '0.7rem', color: PFMS.sub, lineHeight: 1.3 };
const cellSx = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0, height: '100%' };

/**
 * What a row's Action button does — the existing decision path of each
 * approval, nothing new:
 *   PO, pending            Approve / Reject → PurchaseOrderApprovalDialog (server re-checks
 *                          approvers, new-vendor rule and maker-checker)
 *   MD sign-off, pending   Review & Approve → the record drawer (PDF review + SignDocumentDialog; MD only)
 *   Rate / unit change     Decide → the Purchase Approval page, where it is decided
 *   Vendor invoice         View — decided by the invoice approvers, shown for visibility
 *   anything decided       View → the record drawer
 */
const rowAction = (row, isMd) => {
  const pending = row.approvalStatus === 'PENDING';
  if (pending && row.source === 'PO') return { kind: 'po', label: 'Approve / Reject', icon: CheckCircle2, variant: 'contained', color: 'success', testId: 'md-po-approve' };
  if (pending && isEngineRow(row) && isMd) return { kind: 'drawer', label: 'Review & Approve', icon: PenTool, variant: 'contained', color: 'success', testId: 'md-row-review' };
  if (pending && row.source === 'RATE_CHANGE') return { kind: 'navigate', label: 'Decide', icon: ExternalLink, variant: 'contained', color: 'primary', testId: 'md-row-decide' };
  return { kind: 'drawer', label: 'View', icon: Eye, variant: 'outlined', color: 'primary', testId: 'md-row-view' };
};

/**
 * MD Approval — ONE dashboard for every Purchase FMS approval: the overall and
 * per-phase KPI cards, one filter section, and one table (GET /approvals),
 * which already merges PO approvals, rate / unit changes and vendor invoices
 * (read from their own records) with the MD's sign-offs on GRN, PI advance
 * and Bill Passing vouchers (the Digital Approval engine). Every card and
 * filter narrows that same table; each row carries its own Approve / Reject
 * or View action.
 *
 * Rendered by the Purchase FMS hub at /purchase-fms/md-approvals, for MD users
 * only; GET /approvals is MD-only on the server as well.
 */
const MdApprovalList = ({ onBack } = {}) => {
  const navigate = useNavigate();
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  // The approval phase (PO Approval, Bill Passing …) — set by the phase cards or the Module filter.
  const [moduleFilter, setModuleFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState(null);
  const [poDecide, setPoDecide] = useState(null); // { _id } of the PO being approved / rejected
  // The table's own width (sidebar open / closed, any screen) — drives which columns fit.
  const tableRef = useRef(null);
  const [tableWidth, setTableWidth] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setTableWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rowNav = useRowNavigation({ onOpen: setSelected });

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // "Filters" covers Module, Vendor, From and To — Search and Status stay visible.
  const secondaryCount = [moduleFilter, vendorFilter, from, to].filter(Boolean).length;
  const clearSecondary = () => { setModuleFilter(''); setVendorFilter(null); setFrom(''); setTo(''); resetPage(); };
  const anyFilterActive = Boolean(search || statusFilter || secondaryCount);
  const clearAll = () => { resetSearch(); setStatusFilter(''); clearSecondary(); };

  const { data, isLoading, isFetching } = useGetMdApprovalsQuery({
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    search: search || undefined,
    status: statusFilter || undefined,
    phase: moduleFilter || undefined,
    vendor: vendorFilter || undefined,
    ...(from ? { from: `${from}T00:00:00` } : {}),
    ...(to ? { to: `${to}T23:59:59` } : {}),
  }, { refetchOnMountOrArgChange: true });
  const rows = data?.data?.rows || [];
  const summary = data?.data?.summary || {};
  const phaseCounts = Object.fromEntries((data?.data?.phases || []).map((p) => [p.key, p]));
  const vendors = data?.data?.vendors || [];
  const total = data?.meta?.total || 0;

  const toggleStatus = (s) => onFilterChange(setStatusFilter)(statusFilter === s ? '' : s);
  const togglePhase = (p) => onFilterChange(setModuleFilter)(moduleFilter === p ? '' : p);
  const activePhase = MD_APPROVAL_PHASES.find((p) => p.value === moduleFilter);
  const headers = PHASE_HEADERS[moduleFilter] || { amount: 'Amount', date: 'Date' };
  const rateChangeView = moduleFilter === 'RATE_CHANGE';

  const runAction = (row) => {
    const a = rowAction(row, isMd);
    if (a.kind === 'po') setPoDecide({ _id: row.documentId });
    else if (a.kind === 'navigate') navigate(row.detailPath);
    else setSelected(row);
  };

  // Columns for the selected phase, then — when the table is narrower than
  // their widths (laptop screens, sidebar open) — the lower-priority ones step
  // aside instead of the table scrolling sideways. Phones keep every column and
  // scroll inside the table.
  const phaseVisibility = {
    phase: !moduleFilter, // one phase selected → its name is in the table title
    changeType: rateChangeView,
    rcChange: rateChangeView,
  };
  const narrowHidden = new Set();
  if (tableWidth >= 600) {
    let shown = Object.keys(COL_W).filter((k) => phaseVisibility[k] !== false);
    const need = () => shown.reduce((sum, k) => sum + COL_W[k], 0);
    for (const field of NARROW_DROP_ORDER) {
      if (need() <= tableWidth - 2) break;
      if (!shown.includes(field)) continue;
      narrowHidden.add(field);
      shown = shown.filter((k) => k !== field);
    }
  }
  const columnVisibilityModel = { ...phaseVisibility, ...Object.fromEntries([...narrowHidden].map((k) => [k, false])) };

  const columns = [
    serialColumn({ width: COL_W.__serial }),
    { field: 'documentNumber', headerName: 'Reference No.', flex: 1.1, minWidth: COL_W.documentNumber,
      renderCell: (p) => (
        <Box sx={cellSx}>
          <Typography noWrap sx={{ ...mainSx, fontWeight: 700, color: 'primary.main' }}>{p.value || '—'}</Typography>
          {(() => {
            const caption = [
              narrowHidden.has('documentDate') && fmtDate(p.row.documentDate || p.row.requestedAt),
              p.row.source === 'RATE_CHANGE' ? [p.row.itemName, p.row.poRef].filter(Boolean).join(' · ') : p.row.documentLabel,
              narrowHidden.has('requestedByName') && p.row.requestedByName && `by ${p.row.requestedByName}`,
            ].filter(Boolean).join(' · ');
            return <Typography noWrap sx={capSx} title={caption}>{caption}</Typography>;
          })()}
        </Box>
      ) },
    { field: 'phase', headerName: 'Approval Phase', flex: 0.9, minWidth: COL_W.phase, sortable: false,
      renderCell: (p) => {
        const ph = MD_PHASE_BY_KEY[p.value];
        const tone = toneOf(p.value);
        return (
          <Box sx={{ ...cellSx, alignItems: 'flex-start' }}>
            <Chip size="small" label={ph ? `${ph.code} · ${PHASE_SHORT[p.value] || ph.label}` : p.row.module} title={ph ? `${ph.code} ${ph.label}` : p.row.module}
              data-testid="md-row-phase" data-phase={p.value}
              sx={{ height: 22, maxWidth: '100%', fontSize: '0.68rem', fontWeight: 700, bgcolor: tone.bg, color: tone.accent, border: `1px solid ${tone.border}` }} />
          </Box>
        );
      } },
    // Rate / unit change only (shown when that phase is selected): what is asked.
    { field: 'changeType', headerName: 'Change', width: COL_W.changeType, sortable: false,
      renderCell: (p) => <Box sx={cellSx}><Typography noWrap sx={mainSx}>{RC_TYPE_LABEL[p.value] || '—'}</Typography></Box> },
    { field: 'rcChange', headerName: 'Old → New', flex: 1, minWidth: COL_W.rcChange, sortable: false,
      valueGetter: (_v, row) => rateChangeSummary(row),
      renderCell: (p) => <Box sx={cellSx}><Typography noWrap sx={{ ...mainSx, fontWeight: 600 }} title={p.value}>{p.value || '—'}</Typography></Box> },
    { field: 'vendorName', headerName: 'Vendor', flex: 1, minWidth: COL_W.vendorName,
      renderCell: (p) => <Box sx={cellSx}><Typography noWrap sx={mainSx} title={p.value}>{p.value || '—'}</Typography></Box> },
    { field: 'amount', headerName: headers.amount, width: COL_W.amount, align: 'right', headerAlign: 'right',
      renderCell: (p) => {
        const change = !rateChangeView && rateChangeSummary(p.row);
        return (
          <Box sx={{ ...cellSx, alignItems: 'flex-end' }}>
            <Typography sx={{ ...mainSx, fontWeight: 700 }}>{fmtINR(p.value)}</Typography>
            {change && <Typography noWrap sx={{ ...capSx, maxWidth: '100%' }} title={change}>{change}</Typography>}
          </Box>
        );
      } },
    { field: 'documentDate', headerName: headers.date, width: COL_W.documentDate,
      valueGetter: (_v, row) => row.documentDate || row.requestedAt,
      renderCell: (p) => <Box sx={cellSx}><Typography noWrap sx={mainSx}>{fmtDate(p.value)}</Typography></Box> },
    { field: 'requestedByName', headerName: 'Requested By', width: COL_W.requestedByName,
      renderCell: (p) => (
        <Box sx={cellSx}>
          <Typography noWrap sx={mainSx}>{p.value || '—'}</Typography>
          <Typography noWrap sx={capSx}>{fmtDate(p.row.requestedAt)}</Typography>
        </Box>
      ) },
    { field: 'approvalStatus', headerName: 'Approval Status', width: COL_W.approvalStatus, sortable: false,
      renderCell: (p) => (
        <Box sx={{ ...cellSx, alignItems: 'flex-start', gap: 0.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, maxWidth: '100%' }}>
            <MdViewStatusChip status={p.value} />
            {p.row.newVendor && p.value === 'PENDING' && (
              <Chip size="small" label="New vendor" sx={{ height: 20, fontSize: '0.62rem', fontWeight: 700, bgcolor: '#ede9fe', color: '#6d28d9' }} />
            )}
            {isEngineRow(p.row) && p.row.gatesPayment && p.value === 'PENDING' && (
              <Tooltip title="Payment on hold — payment for this document waits for MD approval">
                <Chip size="small" icon={<Wallet size={11} />} label="On hold" data-testid="md-row-payment-hold"
                  sx={{ height: 20, fontSize: '0.62rem', fontWeight: 700, bgcolor: '#fee2e2', color: '#b91c1c', '& .MuiChip-icon': { color: '#b91c1c' } }} />
              </Tooltip>
            )}
          </Box>
          {(() => {
            const caption = narrowHidden.has('decidedByName') && p.row.decidedByName
              ? `by ${p.row.decidedByName} · ${p.row.workflowLabel || ''}` : p.row.workflowLabel;
            return <Typography noWrap sx={{ ...capSx, maxWidth: '100%' }} title={caption}>{caption}</Typography>;
          })()}
        </Box>
      ) },
    { field: 'decidedByName', headerName: 'Decided By', width: COL_W.decidedByName, sortable: false,
      renderCell: (p) => {
        const at = p.row.decidedAt || p.row.signedAt;
        return (
          <Box sx={cellSx}>
            <Typography noWrap sx={mainSx}>{p.value || '—'}</Typography>
            {p.value && at && <Typography noWrap sx={capSx}>{`${fmtDate(at)}, ${fmtTime(at)}`}</Typography>}
          </Box>
        );
      } },
    { field: 'action', headerName: 'Action', width: COL_W.action, resizable: false, sortable: false, align: 'right', headerAlign: 'right',
      renderCell: (p) => {
        const a = rowAction(p.row, isMd);
        const Icon = a.icon;
        return (
          <Box sx={{ ...cellSx, alignItems: 'flex-end' }}>
            <Button size="small" variant={a.variant} color={a.color} startIcon={<Icon size={14} />}
              data-testid={a.testId} data-row-id={p.row._id}
              aria-label={`${a.label} ${p.row.documentNumber || ''}`.trim()}
              onClick={(e) => { e.stopPropagation(); runAction(p.row); }}
              sx={{ whiteSpace: 'nowrap', minWidth: 0, px: 1.25, fontSize: '0.75rem', bgcolor: a.variant === 'outlined' ? PFMS.surface : undefined }}>
              {a.label}
            </Button>
          </Box>
        );
      } },
  ];
  // What the one table is showing right now (cards + filters), with a reset.
  const scopeChips = [
    activePhase && { key: 'phase', label: `${activePhase.code} ${activePhase.label}`, onDelete: () => togglePhase(activePhase.value) },
    statusFilter && { key: 'status', label: MD_VIEW_STATUS[statusFilter].label, onDelete: () => onFilterChange(setStatusFilter)('') },
    vendorFilter && { key: 'vendor', label: `Vendor: ${vendorFilter}`, onDelete: () => onFilterChange(setVendorFilter)(null) },
    (from || to) && { key: 'dates', label: `${from ? fmtDate(from) : '…'} – ${to ? fmtDate(to) : '…'}`, onDelete: () => { setFrom(''); setTo(''); resetPage(); } },
    search && { key: 'search', label: `“${search}”`, onDelete: () => { resetSearch(); resetPage(); } },
  ].filter(Boolean);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        {onBack && (
          <Tooltip title="Back">
            <IconButton aria-label="Back" onClick={onBack} data-testid="md-approval-back"
              sx={{ bgcolor: PFMS.surface, border: `1px solid ${PFMS.line}`, width: 38, height: 38, flexShrink: 0 }}>
              <ArrowLeft size={18} />
            </IconButton>
          </Tooltip>
        )}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ ...pfmsTitleSx, display: 'flex', alignItems: 'center', gap: 1 }}>
            <ShieldCheck size={18} color="#b45309" /> MD Approval ({summary.total || 0})
          </Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Every approval across Purchase FMS in one table. Work continues while an approval is pending — only payment waits for it.
          </Typography>
        </Box>
        {isMd && (
          <Button size="small" variant="outlined" startIcon={<Stamp size={15} />} onClick={() => setSignatureOpen(true)}
            data-testid="md-signature-stamp-open" sx={{ flexShrink: 0, whiteSpace: 'nowrap', bgcolor: PFMS.surface }}>
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Signature &amp; Stamp</Box>
            <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>Sign</Box>
          </Button>
        )}
      </Box>

      {/* Overview — each card filters the table by its status (within the selected phase). */}
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.75, flexWrap: 'wrap' }}>
          <Typography component="h2" sx={sectionLabelSx}>Overview</Typography>
          <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }} data-testid="md-overview-scope">
            {activePhase ? `${activePhase.code} ${activePhase.label}` : 'All phases'}
          </Typography>
        </Box>
        <Box data-testid="md-overview-cards" sx={{
          display: 'grid', gap: 1.5,
          gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(5, minmax(0, 1fr))' },
          // Phone: the fifth card takes the full row instead of sitting alone.
          '& > :last-child': { gridColumn: { xs: 'span 2', sm: 'auto' } },
        }}>
          <PfmsKpiCard icon={<ShieldCheck size={20} />} label="Total Approvals" value={summary.total} color="#2563eb"
            active={!statusFilter} onClick={() => onFilterChange(setStatusFilter)('')} />
          <PfmsKpiCard icon={<Clock size={20} />} label="Pending" value={summary.pending} color={MD_VIEW_STATUS.PENDING.color}
            active={statusFilter === 'PENDING'} onClick={() => toggleStatus('PENDING')} />
          <PfmsKpiCard icon={<BadgeCheck size={20} />} label="Approved" value={summary.approved} color={MD_VIEW_STATUS.APPROVED.color}
            active={statusFilter === 'APPROVED'} onClick={() => toggleStatus('APPROVED')} />
          <PfmsKpiCard icon={<XCircle size={20} />} label="Rejected" value={summary.rejected} color={MD_VIEW_STATUS.REJECTED.color}
            active={statusFilter === 'REJECTED'} onClick={() => toggleStatus('REJECTED')} />
          <PfmsKpiCard icon={<CheckCheck size={20} />} label="Completed" value={summary.completed} color={MD_VIEW_STATUS.COMPLETED.color}
            active={statusFilter === 'COMPLETED'} onClick={() => toggleStatus('COMPLETED')} />
        </Box>
      </Box>

      {/* Phase cards — one per Purchase FMS approval phase; a card filters the table to it. */}
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
          <Typography component="h2" sx={sectionLabelSx}>By approval phase</Typography>
          <Typography sx={{ fontSize: '0.72rem', color: PFMS.sub }}>
            {statusFilter ? `Showing ${MD_VIEW_STATUS[statusFilter].label.toLowerCase()} counts` : 'Showing totals'} · click a phase to filter the table
          </Typography>
          {activePhase && (
            <Chip size="small" label={`Clear phase: ${activePhase.label}`}
              onClick={() => togglePhase(activePhase.value)} onDelete={() => togglePhase(activePhase.value)}
              data-testid="md-phase-clear" sx={{ height: 22, fontSize: '0.68rem', fontWeight: 700 }} />
          )}
        </Box>
        <Box data-testid="md-phase-cards" sx={{
          display: 'grid', gap: 1, alignItems: 'stretch',
          // Desktop: 3 per row (two compact rows); tablet: 2. Phone: one swipeable row, so six
          // cards don't push the table a screen and a half down. Cards in a row share one height.
          // Equal-width cards: all five phases share ONE row whenever each card can stay >=190px wide (sidebar open or closed);
          // narrower areas wrap to 4 / 3 / 2 per row instead of leaving a lone card with empty space beside it.
          gridTemplateColumns: { sm: 'repeat(auto-fill, minmax(max(190px, calc((100% - 32px) / 5)), 1fr))' },
          gridAutoFlow: { xs: 'column', sm: 'row' },
          gridAutoColumns: { xs: '82%', sm: 'auto' },
          overflowX: { xs: 'auto', sm: 'visible' },
          scrollSnapType: { xs: 'x mandatory', sm: 'none' },
          pb: { xs: 0.5, sm: 0 },
          '& > *': { scrollSnapAlign: 'start' },
        }}>
          {MD_APPROVAL_PHASES.map((p) => (
            <MdPhaseCard key={p.value} phase={p} counts={phaseCounts[p.value]} statusFilter={statusFilter}
              active={moduleFilter === p.value} onClick={() => togglePhase(p.value)}
              toneName={PHASE_LOOK[p.value]?.tone} icon={PHASE_LOOK[p.value]?.icon} />
          ))}
        </Box>
      </Box>

      {summary.paymentBlocked > 0 && (
        <Alert severity="warning" icon={<Wallet size={18} />} sx={{ borderRadius: '8px', py: 0.25 }}>
          <b>{summary.paymentBlocked}</b> payment{summary.paymentBlocked === 1 ? '' : 's'} cannot be made until you approve {summary.paymentBlocked === 1 ? 'it' : 'them'}.
        </Alert>
      )}

      {/* Filters — the one filter section; every card above sets the same filters. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="mda-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="mda-search" size="small" fullWidth placeholder="Search reference / vendor / item / requested by…"
                  value={searchInput} onChange={(e) => { setSearchInput(e.target.value); resetPage(); }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 170, node: (
              <Box sx={{ flex: '0 1 170px', minWidth: 140 }}>
                <Typography component="label" htmlFor="mda-status" sx={pfmsFieldLabelSx}>Status</Typography>
                <TextField id="mda-status" size="small" select fullWidth value={statusFilter}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setStatusFilter)(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {MD_VIEW_STATUSES.map((s) => <MenuItem key={s} value={s}>{MD_VIEW_STATUS[s].label}</MenuItem>)}
                </TextField>
              </Box>
            ) },
          ]}
          items={[
            {
              key: 'module', width: 210, active: Boolean(moduleFilter),
              node: (
                <Box sx={{ flex: '0 1 210px', minWidth: 180 }}>
                  <TextField size="small" select fullWidth label="Module / Phase" value={moduleFilter}
                    SelectProps={ALL_WHEN_UNSET} InputLabelProps={{ shrink: true }}
                    onChange={(e) => onFilterChange(setModuleFilter)(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    {MD_APPROVAL_PHASES.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                  </TextField>
                </Box>
              ),
            },
            {
              key: 'vendor', width: 200, active: Boolean(vendorFilter),
              node: (
                <Box sx={{ flex: '0 1 200px', minWidth: 180 }}>
                  <Autocomplete size="small" fullWidth options={vendors} value={vendorFilter}
                    onChange={(_e, v) => onFilterChange(setVendorFilter)(v)}
                    renderInput={(params) => <TextField {...params} label="Vendor" />} />
                </Box>
              ),
            },
            {
              key: 'from', width: 150, active: Boolean(from),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 132 }}>
                  <DateInputDDMMYYYY size="small" label="From" fullWidth value={from} onChange={onFilterChange(setFrom)} sx={{ width: '100%' }} />
                </Box>
              ),
            },
            {
              key: 'to', width: 150, active: Boolean(to),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 132 }}>
                  <DateInputDDMMYYYY size="small" label="To" fullWidth value={to} onChange={onFilterChange(setTo)} sx={{ width: '100%' }} />
                </Box>
              ),
            },
          ]}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      {/* The one approvals table */}
      <Paper ref={tableRef} sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
        data-testid="md-approvals-table" data-hidden-cols={[...narrowHidden].join(',')}>
        {/* No title bar when nothing is filtered (the cards and the page heading already say it). With a filter on, a slim row shows the match count, the active filters and Reset. */}
        {(scopeChips.length > 0 || anyFilterActive) && (
        <Box sx={{ px: 1.5, py: 0.75, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', borderBottom: `1px solid ${PFMS.line}` }}>
          <Chip size="small" label={isLoading ? '…' : total} data-testid="md-table-count"
            sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, bgcolor: '#eff6ff', color: '#1d4ed8' }} />
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', flex: '1 1 200px', minWidth: 0 }} data-testid="md-table-scope">
            {scopeChips.map((c) => (
              <Chip key={c.key} size="small" label={c.label} onDelete={c.onDelete} data-scope={c.key}
                sx={{ height: 22, fontSize: '0.68rem', fontWeight: 600, maxWidth: 260 }} />
            ))}
          </Box>
          {anyFilterActive && (
            <Button size="small" variant="text" startIcon={<RotateCcw size={14} />} onClick={clearAll} data-testid="md-table-reset"
              sx={{ whiteSpace: 'nowrap' }}>
              Reset filters
            </Button>
          )}
        </Box>
        )}
        <DataGrid
          rows={rows}
          columns={columns}
          columnVisibilityModel={columnVisibilityModel}
          getRowId={(r) => r._id}
          loading={isLoading || isFetching}
          paginationMode="server"
          rowCount={total}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          disableColumnMenu
          rowHeight={58}
          columnHeaderHeight={44}
          localeText={{ noRowsLabel: anyFilterActive ? 'No approvals match these filters' : 'No approvals yet' }}
          getRowClassName={(p) => `mda-row-${String(p.row.approvalStatus).toLowerCase()} ${rowNav.gridProps.getRowClassName(p)}`}
          sx={[{
            border: 0, flex: 1,
            // MUI X draws the last header's resize handle 5px past the table's
            // edge, which alone made the whole table scroll sideways.
            '& .MuiDataGrid-columnHeader[data-field="action"] .MuiDataGrid-columnSeparator': { display: 'none' },
            // Status colour runs down the row's left edge as well as in its chip.
            '& .mda-row-pending': { boxShadow: `inset 3px 0 0 ${MD_VIEW_STATUS.PENDING.color}` },
            '& .mda-row-approved': { boxShadow: `inset 3px 0 0 ${MD_VIEW_STATUS.APPROVED.color}` },
            '& .mda-row-rejected': { boxShadow: `inset 3px 0 0 ${MD_VIEW_STATUS.REJECTED.color}` },
            '& .mda-row-completed': { boxShadow: `inset 3px 0 0 ${MD_VIEW_STATUS.COMPLETED.color}` },
          }, rowNavigationGridSx]}
        />
      </Paper>

      <MdApprovalDetailDrawer
        row={selected ? (rows.find((r) => r._id === selected._id) || selected) : null}
        onClose={() => setSelected(null)}
      />
      {/* Same dialog as Purchase Orders / My FMS Tasks; the server re-checks every approval rule. */}
      <PurchaseOrderApprovalDialog open={Boolean(poDecide)} po={poDecide} onClose={() => setPoDecide(null)} />
      <MdSignatureStampDialog open={signatureOpen} onClose={() => setSignatureOpen(false)} />
    </Box>
  );
};

export default MdApprovalList;
