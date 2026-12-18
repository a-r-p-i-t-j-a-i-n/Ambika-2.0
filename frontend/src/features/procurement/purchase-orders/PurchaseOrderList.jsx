import React, { useState, useRef } from 'react';
import { serialColumn } from '../components/serialNumber';
import { stepTimingColumns } from '../components/stepTimingColumns';
import {
  Box, Typography, Paper, TextField, InputAdornment, Button, MenuItem, Tooltip,
  Autocomplete, Tabs, Tab, Checkbox, Chip,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, Plus, Eye, Pencil, CheckCircle2, Send, FileText,
  Ban, ShoppingBag, BadgeCheck, Truck, PackageOpen, PackageCheck, RotateCcw, SendHorizontal,
  FilePen, Hourglass, ClipboardList,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSnackbar } from 'notistack';
import {
  useGetPurchaseOrdersQuery,
  useGetPurchaseOrderStatsQuery,
  useCancelPurchaseOrderMutation,
  useGeneratePurchaseOrderPdfMutation,
  useGetAllApprovedItemsQuery,
  useDeletePurchaseOrderMutation,
  useSubmitPurchaseOrderMutation,
} from '../../../store/api/procurementApi';
import { useGetPartiesQuery } from '../../../store/api/partyApi';
import DateInputDDMMYYYY from '../components/DateInputDDMMYYYY';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { useDebouncedSearch } from '../components/useDebouncedSearch';
import { PoStatusChip, PoReleaseChip, PO_STATUSES, fmtINR, fmtDate, poDisplayNumber } from './poMeta';
import { PoPiChip } from '../proforma-invoices/piMeta';
import PoApprovalStateChip from './PoApprovalStateChip';
import { awaitsSubmission, awaitsApproval } from './poSubmission';
import PurchaseOrderFormDrawer from './PurchaseOrderFormDrawer';
import PurchaseOrderApprovalDialog from './PurchaseOrderApprovalDialog';
import SendForReleaseDialog from './SendForReleaseDialog';
import { isMdForDirectSave } from './poDirectSave';
import PurchaseOrderReleaseDialog from './PurchaseOrderReleaseDialog';
import PurchaseOrderPdfPreview from './PurchaseOrderPdfPreview';
import BulkReleasePoDialog from './BulkReleasePoDialog';
import PoItemsQuickViewDialog from './PoItemsQuickViewDialog';
import StatusChip from '../components/StatusChip';
import PiRequiredSelect from './PiRequiredSelect';
import PfmsKpiCard from '../components/PfmsKpiCard';
import useStepOverdue from '../components/useStepOverdue';
import OverdueKpiCard, { OverdueBanner } from '../components/OverdueKpiCard';
import { useKpiFilter, listEmptyLabel } from '../components/useKpiFilter';
import RowActionsCell from '../components/RowActionsCell';
import RowActionsMenu from '../components/RowActionsMenu';
import { usePermissions } from '../../../hooks/usePermission';
import { useSelector } from 'react-redux';
import { poApprovalBlockReason } from './poApproval';
import { useMyPoApprovalIds } from './useMyPoApprovalIds';
import useRecordDelete from '../components/useRecordDelete';
import { rowActionsColumn, rowActionsWidth, rowActionsGridProps, rowActionsGridSx } from '../components/rowActionsColumn';
import { PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
// Open POs still awaiting material: what GRN › Pending Qty sums over.
const OPEN_FOR_RECEIPT = 'RELEASED_TO_VENDOR,PARTIAL_RECEIVED';

// Category tabs → list filters (Pending PO lists the items with no PO yet, not POs).
const CAT_PARAMS = {
  all: {}, pending: {}, created: {},
  pendingRelease: { approvalStatus: 'APPROVED', poStatus: 'APPROVED' }, // approved, not yet released
  released: { releaseStatus: 'RELEASED' },
};
// Date filter: a preset, a chosen month, or a custom range — as YYYY-MM-DD bounds.
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthRange = (y, m) => [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
const DATE_PRESETS = [
  { value: '', label: 'Any date' },
  { value: 'today', label: 'Today' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'month', label: 'Choose month…' },
  { value: 'custom', label: 'Custom range…' },
];
const canReleaseRow = (r) => r?.approvalStatus === 'APPROVED' && r?.poStatus === 'APPROVED' && r?.releaseStatus !== 'RELEASED';

const PurchaseOrderList = () => {
  const navigate = useNavigate();
  // A PO row opens the PO. A pending-for-PO row (no PO yet) opens its indent on
  // Step 1.03 — the approved quotation, with "Create Vendor PO" in its Next
  // Step card; the row's own Create PO button and tick box work as before.
  const rowNav = useRowNavigation({
    to: (r) => (r.__pending ? (r.indentId ? `/procurement/indents/${r.indentId}?step=1.03` : null) : `/procurement/purchase-orders/${r._id}`),
  });
  const { enqueueSnackbar } = useSnackbar();

  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [vendorFilter, setVendorFilter] = useState(null);
  // GRN › "Pending Qty" opens this list with ?poStatus=RELEASED_TO_VENDOR,PARTIAL_RECEIVED
  // — the POs whose open lines that card sums. Only that exact preset is
  // honoured; the first status change drops it from the address.
  const [params, setParams] = useSearchParams();
  const [statusFilter, setStatusFilterState] = useState(() => (params.get('poStatus') === OPEN_FOR_RECEIPT ? OPEN_FOR_RECEIPT : ''));
  const setStatusFilter = (v) => {
    setStatusFilterState(v);
    if (params.has('poStatus')) {
      const next = new URLSearchParams(params);
      next.delete('poStatus');
      setParams(next, { replace: true });
    }
  };
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [datePreset, setDatePreset] = useState('');
  const [monthValue, setMonthValue] = useState('');
  const [rangeFrom, rangeTo] = (() => {
    const now = new Date();
    switch (datePreset) {
      case 'today': return [ymd(now), ymd(now)];
      case 'thisMonth': return monthRange(now.getFullYear(), now.getMonth());
      case 'lastMonth': return monthRange(now.getFullYear(), now.getMonth() - 1);
      case 'month': {
        if (!/^\d{4}-\d{2}$/.test(monthValue)) return ['', ''];
        const [y, m] = monthValue.split('-').map(Number);
        return monthRange(y, m - 1);
      }
      case 'custom': return [from, to];
      default: return ['', ''];
    }
  })();

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };

  // "Filters" covers Vendor, From and To — Status stays always visible.
  const secondaryCount = [vendorFilter, datePreset].filter(Boolean).length;
  const clearSecondary = () => { setVendorFilter(null); setDatePreset(''); setMonthValue(''); setFrom(''); setTo(''); resetPage(); };
  // KPI cards filter by exactly what they count (purchaseOrder.service getStats).
  const kpi = useKpiFilter({
    statusFilter, setStatusFilter, resetPage,
    defs: {
      total:    {},
      approved: { params: { approvalStatus: 'APPROVED' }, label: 'ALL APPROVED POs' },
      // Drafts: kept back by the buyer vs submitted and waiting in PO Approval.
      notSubmitted: { params: { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED' }, label: 'DRAFTS — NOT SUBMITTED' },
      awaiting: { params: { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED' }, label: 'AWAITING APPROVAL' },
      released: { params: { releaseStatus: 'RELEASED' }, label: 'ALL RELEASED POs' },
      pendingRelease: { params: { approvalStatus: 'APPROVED', poStatus: 'APPROVED' }, label: 'PENDING RELEASE' },
      partial:  { status: 'PARTIAL_RECEIVED' },
      full:     { status: 'FULLY_RECEIVED' },
      // No card here — GRN › Pending Qty's preset, named in the Status dropdown.
      openForReceipt: { status: OPEN_FOR_RECEIPT, label: 'OPEN FOR RECEIPT (RELEASED + PARTIAL)' },
    },
  });
  const anyFilterActive = Boolean(search || statusFilter || kpi.key || secondaryCount);
  const clearAll = () => { resetSearch(); setStatusFilter(''); kpi.clear(); clearSecondary(); };

  // 'orders' = the PO list; 'pending' = approved indent items not yet on an
  // active PO (same source as the Create PO drawer's item picker).
  const [cat, setCatState] = useState('all');
  const setCat = (c) => { setCatState(c); setPaginationModel((m) => ({ ...m, page: 0 })); };
  const view = cat === 'pending' ? 'pending' : 'orders';
  const setView = (v) => setCat(v === 'pending' ? 'pending' : 'all');
  // A card filters the Purchase Orders tab, so it brings that tab forward.
  // Overdue card: every PO whose step is past its planned time (whole list).
  // Like the other cards it filters the Purchase Orders tab, so it brings it forward.
  const od = useStepOverdue({ url: '/procurement/purchase-orders', tag: 'PurchaseOrder' });
  const kpiCard = (k) => ({ active: kpi.isActive(k) && !od.active, onClick: () => { od.clear(); setView('orders'); kpi.select(k); } });
  const toggleOverdue = () => { if (!od.active) setView('orders'); od.toggle(); resetPage(); };
  const { data: pendingRes, isFetching: pendingFetching } = useGetAllApprovedItemsQuery();
  const pendingItems = pendingRes?.data?.items || [];
  // Items cleared for a PO (quotation approved, or "Quote Required = No") with no PO yet: also
  // listed on top of the Purchase Orders table (first page, no status filter), each with Create PO.
  const pendingRows = pendingItems
    .filter((it) => {
      const q = String(search || '').trim().toLowerCase();
      return !q || [it.itemName, it.indentItemDisplayNumber, it.indentNumber, it.vendorName, it.skuCode]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    })
    .map((it) => ({ ...it, _id: `pending-${it.indentItemId}`, __pending: true }));
  const showPending = cat === 'pending'
    || (cat === 'all' && !od.active && paginationModel.page === 0 && !statusFilter && !kpi.key && !secondaryCount);
  // Several pending items ticked → one Create PO: the form opens with all of them, one PO per vendor.
  const [selectedPending, setSelectedPending] = useState(() => new Set());
  const pendingIdSet = new Set(pendingItems.map((it) => String(it.indentItemId)));
  const selectedIds = [...selectedPending].filter((id) => pendingIdSet.has(id)); // still pending
  const shownPendingIds = showPending ? pendingRows.map((r) => String(r.indentItemId)) : [];
  const allShownSelected = shownPendingIds.length > 0 && shownPendingIds.every((id) => selectedPending.has(id));
  const someShownSelected = shownPendingIds.some((id) => selectedPending.has(id));
  const togglePending = (id) => setSelectedPending((cur) => {
    const next = new Set(cur);
    if (next.has(String(id))) next.delete(String(id)); else next.add(String(id));
    return next;
  });
  const togglePendingAll = (on) => setSelectedPending((cur) => {
    const next = new Set(cur);
    shownPendingIds.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const selectedVendorCount = new Set(pendingItems
    .filter((it) => selectedIds.includes(String(it.indentItemId)))
    .map((it) => String(it.vendorId || 'none'))).size;
  // Create PO from a pending row — the drawer pre-selects just that item.
  const [presetIndent, setPresetIndent] = useState(null);
  const [presetItemIds, setPresetItemIds] = useState(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editPo, setEditPo] = useState(null);
  const [reviseFromPo, setReviseFromPo] = useState(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [sendPoRow, setSendPoRow] = useState(null); // the MD's send-for-release confirmation (signing location)
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [bulkReleaseOpen, setBulkReleaseOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [itemsPo, setItemsPo] = useState(null); // row whose item quick view is open
  const [activePo, setActivePo] = useState(null);
  const menuRef = useRef(null); // the ⋮ menu — RowActionsMenu owns its open state

  const queryArgs = {
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    sort: '-createdAt',
    search: search || undefined,
    vendorId: vendorFilter?._id || undefined,
    poStatus: statusFilter || undefined,
    ...kpi.params,
    ...CAT_PARAMS[cat],
    ...(rangeFrom ? { 'poDate[gte]': `${rangeFrom}T00:00:00` } : {}),
    ...(rangeTo ? { 'poDate[lte]': `${rangeTo}T23:59:59` } : {}),
  };
  const { data, isLoading, isFetching, isError } = useGetPurchaseOrdersQuery(queryArgs, { skip: cat === 'pending' });
  // Approved, unreleased POs on this page can be ticked too → Release N POs (Bulk Release, preselected).
  const [selectedRelease, setSelectedRelease] = useState(() => new Set());
  const [bulkReleaseIds, setBulkReleaseIds] = useState(null);
  const releasableShown = cat === 'pending' || od.active ? [] : (data?.data || []).filter(canReleaseRow);
  const releasableIds = releasableShown.map((r) => String(r._id));
  const toggleRelease = (id) => setSelectedRelease((cur) => {
    const next = new Set(cur);
    if (next.has(String(id))) next.delete(String(id)); else next.add(String(id));
    return next;
  });
  const pageSelectable = [...shownPendingIds, ...releasableIds];
  const pageAllSelected = pageSelectable.length > 0
    && shownPendingIds.every((id) => selectedPending.has(id)) && releasableIds.every((id) => selectedRelease.has(id));
  const pageSomeSelected = shownPendingIds.some((id) => selectedPending.has(id)) || releasableIds.some((id) => selectedRelease.has(id));
  const togglePageAll = (on) => {
    togglePendingAll(on);
    setSelectedRelease((cur) => {
      const next = new Set(cur);
      releasableIds.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  };
  const { data: statsRes } = useGetPurchaseOrderStatsQuery();
  const stats = statsRes?.data || {};
  const { data: partiesRes } = useGetPartiesQuery({ limit: 500, sort: 'name' });
  const [cancelPo] = useCancelPurchaseOrderMutation();
  const [submitPo] = useSubmitPurchaseOrderMutation();
  const [generatePoPdf] = useGeneratePurchaseOrderPdfMutation();

  const openMenu = (e, row) => { e.stopPropagation(); menuRef.current?.open(e.currentTarget, row); };
  const closeMenu = () => menuRef.current?.close();

  const onView = (r) => { navigate(`/procurement/purchase-orders/${r._id}`); closeMenu(); };
  const onEdit = (r) => { setReviseFromPo(null); setEditPo(r); setFormOpen(true); closeMenu(); };
  const onRevise = (r) => { setEditPo(null); setReviseFromPo(r); setFormOpen(true); closeMenu(); };
  const onCreateFromPending = (item) => {
    setEditPo(null); setReviseFromPo(null);
    setPresetIndent({ _id: item.indentId, indentNumber: item.indentNumber });
    setPresetItemIds([item.indentItemId]);
    setFormOpen(true);
  };
  // Create PO for every ticked pending item at once (items of different indents and vendors
  // go together — the form makes one PO per vendor).
  const onCreateForSelected = () => {
    if (!selectedIds.length) return;
    setEditPo(null); setReviseFromPo(null);
    setPresetIndent(null);
    setPresetItemIds(selectedIds);
    setFormOpen(true);
  };
  const onApprove = (r) => { setActivePo(r); setApprovalOpen(true); closeMenu(); };
  // Draft → Send for PO Release: approved at once (no PO approval step), unless a new
  // vendor or a pending rate change holds it — the server says which.
  const onSubmit = async (r, loc = {}) => {
    closeMenu();
    // The MD's send applies their signature → confirm where from first; anyone else's is automatic.
    if (isMdForDirectSave(authUser) && !loc.locationToken && !loc.locationSkipped) { setSendPoRow(r); return; }
    try {
      const res = await submitPo({ id: r._id, ...loc }).unwrap();
      setSendPoRow(null);
      enqueueSnackbar(res?.message || `${poDisplayNumber(r)} sent for PO release`, { variant: 'success' });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to send the PO', { variant: 'error' }); }
  };
  const onRelease = (r) => { setActivePo(r); setReleaseOpen(true); closeMenu(); };
  // A DRAFT/APPROVED (not yet released) PO has no stored poPdfUrl — release()
  // is the only place that generates one. Generate on demand here so Preview
  // works at any stage, reusing the same generatePdf() release() itself calls.
  const onPdf = async (r) => {
    closeMenu();
    if (r.poPdfUrl) { setActivePo(r); setPdfOpen(true); return; }
    try {
      const res = await generatePoPdf({ id: r._id }).unwrap();
      setActivePo({ ...r, poPdfUrl: res?.data?.poPdfUrl, poPdfFileName: res?.data?.poPdfFileName });
      setPdfOpen(true);
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to generate PDF', { variant: 'error' }); }
  };
  const onCancel = async (r) => {
    closeMenu();
    try { await cancelPo({ id: r._id }).unwrap(); enqueueSnackbar('PO cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // Delete — any status, with the step's delete permission (MD has all). The
  // server refuses while a later step rests on the record, and names it.
  const [removePo] = useDeletePurchaseOrderMutation();
  const { can } = usePermissions();
  const canDeleteRecord = can('procurement.deletePurchaseOrder');
  const authUser = useSelector((s) => s.auth.user);
  // POs in the user's own PO Approval tasks (Doer Assignment) — they may approve these.
  const myApprovalIds = useMyPoApprovalIds();
  const del = useRecordDelete({
    type: 'PO', what: 'PO', numberOf: (r) => r.poNumber || r.draftNumber, remove: removePo,
    needsReason: (r) => r.approvalStatus !== 'DRAFT',
    consequence: () => 'The PO is removed and the indent items it held are free again. Not allowed while a follow-up, PI, advance, GRN, invoice or voucher uses it — if so, it is named here.',
  });

  const actionsFor = (r) => {
    const a = [{ key: 'view', label: 'View', icon: <Eye size={16} />, fn: () => onView(r) }];
    if (r.approvalStatus === 'DRAFT') {
      a.push({ key: 'edit', label: 'Edit Draft', icon: <Pencil size={16} />, fn: () => onEdit(r) });
      // Not submitted yet: the buyer submits it; only a submitted draft is decided.
      if (awaitsSubmission(r)) a.push({ key: 'submit', label: 'Send for PO Release', icon: <Send size={16} />, fn: () => onSubmit(r) });
      // Approve / Reject only for an approver who did not prepare the PO (server enforces).
      if (awaitsApproval(r) && !poApprovalBlockReason(r, authUser, can, { isApprovalDoer: myApprovalIds.has(String(r._id)) })) a.push({ key: 'approve', label: 'Approve / Reject', icon: <CheckCircle2 size={16} />, fn: () => onApprove(r) });
    }
    if (r.approvalStatus === 'APPROVED' && r.releaseStatus !== 'RELEASED') {
      a.push({ key: 'release', label: 'Release to Supplier', icon: <Send size={16} />, fn: () => onRelease(r) });
    }
    if (!['FULLY_RECEIVED', 'CLOSED', 'CANCELLED'].includes(r.poStatus)) {
      a.push({ key: 'cancel', label: 'Cancel', icon: <Ban size={16} />, fn: () => onCancel(r) });
    }
    if (r.poStatus === 'CANCELLED') {
      a.push({ key: 'revise', label: 'Revise PO', icon: <RotateCcw size={16} />, fn: () => onRevise(r) });
    }
    // Always last: previews this row's PDF (the stored one, or generated on demand).
    a.push({ key: 'pdf', label: 'Preview PDF', icon: <FileText size={16} />, fn: () => onPdf(r) });
    if (canDeleteRecord) a.push(del.action(r));
    return a;
  };

  // Tick boxes on the pending-for-PO rows (POs have none).
  const selectColumn = {
    field: '__select', headerName: '', width: 52, sortable: false, filterable: false, disableColumnMenu: true,
    renderHeader: () => (
      <Checkbox size="small" checked={pageAllSelected} indeterminate={pageSomeSelected && !pageAllSelected}
        onChange={(e) => togglePageAll(e.target.checked)}
        inputProps={{ 'aria-label': 'Select every row on this page that can be ticked', 'data-testid': 'po-pending-select-all' }} />
    ),
    renderCell: (p) => (p.row.__pending ? (
      <Checkbox size="small" checked={selectedPending.has(String(p.row.indentItemId))}
        onClick={(e) => e.stopPropagation()}
        onChange={() => togglePending(p.row.indentItemId)}
        inputProps={{ 'aria-label': `Select ${p.row.indentItemDisplayNumber || p.row.itemName}`, 'data-testid': 'po-pending-select' }} />
    ) : canReleaseRow(p.row) ? (
      <Checkbox size="small" color="success" checked={selectedRelease.has(String(p.row._id))}
        onClick={(e) => e.stopPropagation()}
        onChange={() => toggleRelease(p.row._id)}
        inputProps={{ 'aria-label': `Select ${poDisplayNumber(p.row)} for release`, 'data-testid': 'po-release-select' }} />
    ) : null),
  };
  const columns = [
    ...((showPending && pendingRows.length) || releasableShown.length ? [selectColumn] : []),
    serialColumn(),
    { field: 'poNumber', headerName: 'PO NUMBER', width: 180,
      renderCell: (p) => (p.row.__pending ? (
        <Typography variant="body2" fontWeight={700} sx={{ color: '#b45309' }} noWrap data-testid="po-pending-row">PO not created</Typography>
      ) : (
        <Typography variant="body2" fontWeight={700} color={p.value ? 'primary.main' : 'text.secondary'} noWrap>
          {poDisplayNumber(p.row)}
        </Typography>
      )) },
    { field: 'poDate', headerName: 'PO DATE', width: 100,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'expectedDeliveryDate', headerName: 'EXPECTED DELIVERY', width: 140,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{fmtDate(p.value)}</Typography> },
    { field: 'indentNumber', headerName: 'INDENT / ITEM REF', width: 165, sortable: false,
      renderCell: (p) => {
        if (p.row.__pending) {
          return (
            <Tooltip title={`${p.row.itemName} · ${p.row.approvedQuantity} ${p.row.unit || ''}`.trim()}>
              <Typography variant="body2" fontWeight={600} color="primary.main" noWrap>{p.row.indentItemDisplayNumber || p.row.indentNumber}</Typography>
            </Tooltip>
          );
        }
        // Prefer item-level references stamped on the PO lines; fall back to the
        // header indent number for legacy POs without per-line refs.
        const refs = [...new Set((p.row.items || []).map((it) => it.indentItemDisplayNumber).filter(Boolean))];
        if (!refs.length) return <Typography variant="body2" fontWeight={600}>{p.value || '—'}</Typography>;
        const extra = refs.length > 1 ? ` +${refs.length - 1} more` : '';
        return (
          <Tooltip title={refs.join(', ')}>
            <Typography variant="body2" fontWeight={600} color="primary.main" noWrap>{refs[0]}{extra}</Typography>
          </Tooltip>
        );
      } },
    { field: 'vendorName', headerName: 'VENDOR', flex: 1, minWidth: 170,
      renderCell: (p) => (p.row.__pending && !p.value
        ? <Typography variant="body2" color="text.secondary" noWrap>Vendor not selected yet</Typography>
        : <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography>) },
    { field: 'leadTime', headerName: 'LEAD TIME', width: 100,
      renderCell: (p) => <Typography variant="body2" color="text.secondary">{p.value || '—'}</Typography> },
    { field: 'grandTotal', headerName: 'GRAND TOTAL', width: 130, align: 'right', headerAlign: 'right',
      renderCell: (p) => (p.row.__pending ? <Typography variant="body2" color="text.secondary">—</Typography>
        : <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtINR(p.value)}</Typography>) },
    { field: 'poStatus', headerName: 'STATUS', width: 160,
      // A draft says whether it is still with the buyer or waiting for approval.
      renderCell: (p) => (p.row.__pending
        ? <StatusChip status="PO_PENDING" label="PO Pending" tone="amber" />
        : p.value === 'DRAFT' ? <PoApprovalStateChip po={p.row} /> : <PoStatusChip status={p.value} />) },
    { field: 'releaseStatus', headerName: 'RELEASE', width: 120,
      renderCell: (p) => (p.row.__pending ? null : <PoReleaseChip status={p.value} />) },
    // PI Required? Yes / No, changed right here (Yes = PI → Advance → Follow-up after release).
    { field: 'piRequired', headerName: 'PI REQUIRED', width: 120, sortable: false,
      renderCell: (p) => (p.row.__pending ? null : <PiRequiredSelect po={p.row} />) },
    { field: 'piStatus', headerName: 'PI', width: 150, sortable: false,
      renderCell: (p) => (p.row.__pending ? null : <PoPiChip status={p.value} />) },
    { field: 'createdBy', headerName: 'CREATED BY', width: 120, sortable: false,
      valueGetter: (_v, row) => row.createdBy?.name || '',
      renderCell: (p) => <Typography variant="body2" color="text.secondary" noWrap>{p.value || '—'}</Typography> },
    ...stepTimingColumns(),
    // Eye = item quick view (popup, the list stays put); ⋮ holds View (the full
    // PO page, also the row click) and, last, Preview PDF. Pinned to the right.
    rowActionsColumn((p) => (p.row.__pending ? (
      <Button size="small" variant="contained" disableElevation startIcon={<Plus size={14} />}
        onClick={(e) => { e.stopPropagation(); onCreateFromPending(p.row); }}
        data-testid="po-pending-create" aria-label={`Create PO for ${p.row.indentItemDisplayNumber || p.row.itemName}`}
        sx={{ px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
        Create PO
      </Button>
    ) : (
      <RowActionsCell rowId={p.row._id} label={poDisplayNumber(p.row)}
        onQuickView={() => setItemsPo(p.row)} quickViewLabel="View item details" quickViewTestId="po-row-view"
        onMenu={(e) => openMenu(e, p.row)}>
        {/* Approved, not yet with the supplier: release it from the row. */}
        {canReleaseRow(p.row) ? (
          <Button size="small" variant="contained" color="success" disableElevation startIcon={<SendHorizontal size={14} />}
            onClick={(e) => { e.stopPropagation(); onRelease(p.row); }}
            data-testid="po-row-release" aria-label={`Release ${poDisplayNumber(p.row)} to the supplier`}
            sx={{ px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
            Release PO
          </Button>
        ) : null}
      </RowActionsCell>
    // Room for the row's Create PO / Release PO button.
    )), { width: rowActionsWidth(96) }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pfmsPageSx }}>
      {/* Header */}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
        <Box>
          <Typography sx={pfmsTitleSx}>Purchase Orders ({stats.total || 0})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Step 1.4 · Create PO &amp; release to supplier — only from approved quotations
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<SendHorizontal size={16} />} onClick={() => { setBulkReleaseIds(null); setBulkReleaseOpen(true); }}>
            Bulk Release PO
          </Button>
          <Button variant="contained" startIcon={<Plus size={16} />} onClick={() => { setEditPo(null); setFormOpen(true); }}>
            Create Purchase Order
          </Button>
        </Box>
      </Box>

      {/* KPIs */}
      <Box sx={pfmsKpiRowSx(8)}>
        <PfmsKpiCard icon={<ClipboardList size={20} />} label="Pending for PO" value={pendingItems.length} color="#b45309"
          active={view === 'pending'} onClick={() => setView(view === 'pending' ? 'orders' : 'pending')} testId="po-kpi-pending" />
        <PfmsKpiCard icon={<ShoppingBag size={20} />}  label="Total POs"        value={stats.total}           color="#2563eb" {...kpiCard('total')} />
        <PfmsKpiCard icon={<FilePen size={20} />}      label="Drafts — Not Submitted" value={stats.notSubmitted} color="#64748b" {...kpiCard('notSubmitted')} />
        <PfmsKpiCard icon={<Hourglass size={20} />}    label="Awaiting Approval" value={stats.awaitingApproval} color="#b45309" {...kpiCard('awaiting')} />
        <PfmsKpiCard icon={<BadgeCheck size={20} />}   label="Approved"         value={stats.approved}        color="#0f766e" {...kpiCard('approved')} />
        <PfmsKpiCard icon={<Truck size={20} />}        label="Released"         value={stats.released}        color="#0e7490" {...kpiCard('released')} />
        <PfmsKpiCard icon={<PackageOpen size={20} />}  label="Partial Received" value={stats.partialReceived} color="#c2410c" {...kpiCard('partial')} />
        <PfmsKpiCard icon={<PackageCheck size={20} />} label="Fully Received"   value={stats.fullyReceived}   color="#16a34a" {...kpiCard('full')} />
        <OverdueKpiCard od={od} onToggle={toggleOverdue} />
      </Box>

      <Tabs value={cat} onChange={(_e, v) => { od.clear(); kpi.clear(); setCat(v); }} variant="scrollable" allowScrollButtonsMobile
        sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, fontWeight: 700, textTransform: 'none' } }}>
        <Tab value="all" label="All" data-testid="po-cat-all" />
        <Tab value="pending" label={`Pending PO (${pendingItems.length})`} data-testid="po-cat-pending" />
        <Tab value="created" label={`PO Created (${stats.total || 0})`} data-testid="po-cat-created" />
        <Tab value="pendingRelease" label={`Pending Release (${stats.pendingRelease || 0})`} data-testid="po-cat-pending-release" />
        <Tab value="released" label={`Released (${stats.released || 0})`} data-testid="po-cat-released" />
      </Tabs>

      {(<>
      {/* Filters — Search + Status stay visible; Vendor and the date range
          move into Filters, which only counts those as active. */}
      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 220, node: (
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="po-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="po-search" size="small" fullWidth placeholder="Search PO / indent / vendor…"
                  value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
            { key: 'status', minWidth: 180, node: (
              <Box sx={{ flex: '0 1 180px', minWidth: 150 }}>
                <Typography component="label" htmlFor="po-status" sx={pfmsFieldLabelSx}>Status</Typography>
                <TextField id="po-status" size="small" select fullWidth value={kpi.menuValue}
                  SelectProps={ALL_WHEN_UNSET} onChange={(e) => kpi.onMenuChange(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {kpi.menuOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                  {PO_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
                </TextField>
              </Box>
            ) },
          ]}
          items={[
            {
              key: 'vendor', width: 200, active: Boolean(vendorFilter),
              node: (
                <Box sx={{ flex: '0 1 200px', minWidth: 180 }}>
                  <Autocomplete
                    size="small" fullWidth
                    options={partiesRes?.data || []}
                    value={vendorFilter}
                    getOptionLabel={(o) => o?.name || ''}
                    isOptionEqualToValue={(o, v) => o._id === v._id}
                    onChange={(_e, v) => onFilterChange(setVendorFilter)(v)}
                    renderInput={(params) => <TextField {...params} label="Vendor" />}
                  />
                </Box>
              ),
            },
            {
              key: 'date', width: 160, active: Boolean(datePreset),
              node: (
                <Box sx={{ flex: '0 1 160px', minWidth: 140 }}>
                  <Typography component="label" htmlFor="po-date-preset" sx={pfmsFieldLabelSx}>PO Date</Typography>
                  <TextField id="po-date-preset" size="small" select fullWidth value={datePreset}
                    SelectProps={ALL_WHEN_UNSET} onChange={(e) => onFilterChange(setDatePreset)(e.target.value)}
                    inputProps={{ 'data-testid': 'po-date-preset' }}>
                    {DATE_PRESETS.map((o) => <MenuItem key={o.value || 'any'} value={o.value}>{o.label}</MenuItem>)}
                  </TextField>
                </Box>
              ),
            },
            ...(datePreset === 'month' ? [{
              key: 'month', width: 150, active: Boolean(monthValue),
              node: (
                <Box sx={{ flex: '0 1 150px', minWidth: 136 }}>
                  <Typography component="label" htmlFor="po-date-month" sx={pfmsFieldLabelSx}>Month</Typography>
                  <TextField id="po-date-month" size="small" type="month" fullWidth value={monthValue}
                    onChange={(e) => onFilterChange(setMonthValue)(e.target.value)}
                    inputProps={{ 'data-testid': 'po-date-month' }} />
                </Box>
              ),
            }] : []),
            ...(datePreset === 'custom' ? [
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
            ] : []),
          ]}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      <OverdueBanner od={od} noun="purchase orders" onClear={() => { od.clear(); resetPage(); }} />

      {/* Grid */}
      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 420, overflow: 'hidden' }}>
        <DataGrid
          rows={od.active ? od.pageRows(paginationModel)
            : cat === 'pending' ? pendingRows
              : [...(showPending ? pendingRows : []), ...(data?.data || [])]}
          columns={columns}
          getRowId={(r) => r._id}
          loading={od.active ? (od.isFetching && !od.rows.length) : cat === 'pending' ? pendingFetching : isLoading || isFetching}
          localeText={{ noRowsLabel: od.active ? 'No overdue purchase orders'
            : cat === 'pending' ? 'No items waiting for a PO'
              : listEmptyLabel({ isError, filtered: anyFilterActive || cat !== 'all', empty: 'No purchase orders yet' }) }}
          // The Pending PO tab lists items (all on hand) — paged here; POs are paged by the server.
          paginationMode={cat === 'pending' && !od.active ? 'client' : 'server'}
          rowCount={cat === 'pending' && !od.active ? undefined : od.active ? od.total : data?.meta?.total || 0}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          {...rowNav.gridProps}
          {...rowActionsGridProps}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          rowHeight={50}
          columnHeaderHeight={44}
          getRowClassName={(p) => [rowNav.gridProps.getRowClassName?.(p), p.row.__pending ? 'po-row-pending' : ''].filter(Boolean).join(' ')}
          sx={[{ border: 0, '& .po-row-pending': { bgcolor: '#fffbeb' }, '& .po-row-pending:hover': { bgcolor: '#fef3c7' } }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      {/* Ticked pending items: how many, and one Create PO for all of them. */}
      {(selectedIds.length > 0 || selectedRelease.size > 0) && (
        <Paper elevation={8} data-testid="po-pending-bulk-bar"
          sx={{
            position: 'sticky', bottom: 12, zIndex: 6, alignSelf: 'center', maxWidth: '100%',
            display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap',
            px: 2, py: 1.1, borderRadius: '12px', border: '1px solid #bfdbfe', bgcolor: '#fff',
          }}>
          {selectedIds.length > 0 && (<>
            <Chip color="primary" label={`${selectedIds.length} item${selectedIds.length === 1 ? '' : 's'} selected`} sx={{ fontWeight: 800 }} data-testid="po-pending-selected-count" />
            <Typography variant="body2" color="text.secondary">
              {selectedVendorCount} vendor{selectedVendorCount === 1 ? '' : 's'} · one PO per vendor
            </Typography>
            <Button variant="contained" startIcon={<Plus size={16} />} onClick={onCreateForSelected} data-testid="po-pending-create-selected">
              Create PO{selectedIds.length > 1 ? 's' : ''} for {selectedIds.length} item{selectedIds.length === 1 ? '' : 's'}
            </Button>
          </>)}
          {selectedRelease.size > 0 && (<>
            <Chip label={`${selectedRelease.size} PO${selectedRelease.size === 1 ? '' : 's'} selected`} sx={{ fontWeight: 800, bgcolor: '#dcfce7', color: '#166534' }} data-testid="po-release-selected-count" />
            <Button variant="contained" color="success" startIcon={<SendHorizontal size={16} />}
              onClick={() => { setBulkReleaseIds([...selectedRelease]); setBulkReleaseOpen(true); }}
              data-testid="po-release-selected">
              Release {selectedRelease.size} PO{selectedRelease.size === 1 ? '' : 's'}
            </Button>
          </>)}
          <Button size="small" onClick={() => { setSelectedPending(new Set()); setSelectedRelease(new Set()); }}>Clear</Button>
        </Paper>
      )}
      </>)}

      {/* Row actions */}
      <RowActionsMenu ref={menuRef} actionsFor={actionsFor} />
      {del.dialog}

      {/* Drawer + dialogs */}
      <PurchaseOrderFormDrawer open={formOpen} po={editPo} reviseFrom={reviseFromPo}
        presetIndent={presetIndent} presetItemIds={presetItemIds}
        onClose={() => { setFormOpen(false); setEditPo(null); setReviseFromPo(null); setPresetIndent(null); setPresetItemIds(null); setSelectedPending(new Set()); }} />
      <PurchaseOrderApprovalDialog open={approvalOpen} po={activePo} onClose={() => { setApprovalOpen(false); setActivePo(null); }} />
      <SendForReleaseDialog open={Boolean(sendPoRow)} po={sendPoRow} onConfirm={(loc) => onSubmit(sendPoRow, loc)} onClose={() => setSendPoRow(null)} />
      <PurchaseOrderReleaseDialog open={releaseOpen} po={activePo} onClose={() => { setReleaseOpen(false); setActivePo(null); }} />
      <PurchaseOrderPdfPreview open={pdfOpen} po={activePo} onClose={() => { setPdfOpen(false); setActivePo(null); }} />
      <BulkReleasePoDialog open={bulkReleaseOpen} presetIds={bulkReleaseIds}
        onClose={() => { setBulkReleaseOpen(false); setBulkReleaseIds(null); setSelectedRelease(new Set()); }} />
      <PoItemsQuickViewDialog po={itemsPo} onClose={() => setItemsPo(null)} />
    </Box>
  );
};

export default PurchaseOrderList;
