/**
 * Saved Drafts — every unfinished Purchase record saved for later, in one list:
 * indent drafts, quotations on hold (Receive Quote 1.02), PO drafts, GRN drafts,
 * Incoming QC in progress and voucher drafts. Search across everything, filter
 * by type, person, vendor and age, and open a row to continue where it was left.
 *
 * Data: GET /procurement/saved-drafts (backend savedDrafts.rules.js decides what
 * counts as a draft). Filtering, sorting and paging run here — drafts are few.
 */
import React, { useMemo, useState } from 'react';
import {
  Box, Paper, Typography, TextField, MenuItem, InputAdornment, Button, Checkbox, ListItemText, Tooltip, Chip,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import {
  Search, ClipboardList, PauseCircle, ShoppingCart, PackageCheck, ShieldCheck, ReceiptText,
  RefreshCw, ArrowRight, FilePen,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useGetSavedDraftsQuery } from '../../../store/api/procurementApi';
import StatusChip from '../components/StatusChip';
import PfmsKpiCard from '../components/PfmsKpiCard';
import AdaptiveFilterBar from '../components/AdaptiveFilterBar';
import { pfmsPremiumGridSx } from '../components/pfmsPremiumGrid';
import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import {
  PFMS, pfmsPageSx, pfmsTitleSx, pfmsSubtitleSx, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx,
} from '../pfmsTheme';

// Per type: tile colour + icon, chip tone, and what "open" means.
export const DRAFT_TYPE_META = {
  INDENT:     { label: 'Purchase Indent', short: 'Indent', step: '1.01', icon: ClipboardList, color: '#2563eb', tone: 'blue', action: 'Continue' },
  QUOTE_HOLD: { label: 'Quotation on Hold', short: 'Quote on hold', step: '1.02', icon: PauseCircle, color: '#7c3aed', tone: 'purple', action: 'Resume' },
  PO:         { label: 'Purchase Order', short: 'PO', step: '1.04', icon: ShoppingCart, color: '#0891b2', tone: 'teal', action: 'Continue' },
  GRN:        { label: 'GRN', short: 'GRN', step: '1.08', icon: PackageCheck, color: '#b45309', tone: 'amber', action: 'Continue' },
  QC:         { label: 'Incoming QC', short: 'QC', step: '1.09', icon: ShieldCheck, color: '#16a34a', tone: 'green', action: 'Continue' },
  VOUCHER:    { label: 'Voucher', short: 'Voucher', step: '1.11', icon: ReceiptText, color: '#db2777', tone: 'orange', action: 'Continue' },
};
const TYPE_KEYS = Object.keys(DRAFT_TYPE_META);

const AGE_OPTIONS = [
  { value: '', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: 'older30', label: 'Older than 30 days' },
];
const ME = '__me__';
const DAY = 24 * 60 * 60 * 1000;

const inr = (n) => {
  if (n === null || n === undefined) return '—';
  const v = Number(n);
  const frac = Math.round(v * 100) % 100 !== 0;
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', {
  day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit',
}) : '—');
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
// A cell's wrapped text (the grid would otherwise clip it on one line).
const cellTextSx = { whiteSpace: 'normal', overflowWrap: 'break-word', lineHeight: 1.35 };
const ageText = (d) => {
  if (!d) return '';
  const days = Math.floor((Date.now() - new Date(d).getTime()) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
};
const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime(); };

const matchesAge = (row, age) => {
  if (!age) return true;
  const t = row.updatedAt ? new Date(row.updatedAt).getTime() : 0;
  if (age === 'today') return t >= startOfToday();
  if (age === 'older30') return t < Date.now() - 30 * DAY;
  return t >= Date.now() - Number(age) * DAY;
};

const searchText = (r) => [
  r.number, r.title, r.vendor, r.reference, r.category, r.note, r.createdByName, r.updatedByName,
  DRAFT_TYPE_META[r.type]?.label,
].filter(Boolean).join(' ').toLowerCase();

const TypeChip = ({ type }) => {
  const meta = DRAFT_TYPE_META[type];
  if (!meta) return null;
  return <StatusChip status={type} label={meta.short} tone={meta.tone} showIcon={false} />;
};

const SavedDraftsPage = () => {
  const navigate = useNavigate();
  const authUser = useSelector((s) => s.auth.user);
  const myId = String(authUser?._id || authUser?.id || '');
  const { data, isLoading, isFetching, isError, refetch } = useGetSavedDraftsQuery({}, { refetchOnMountOrArgChange: true });
  const all = useMemo(() => data?.data?.rows || [], [data]);
  const counts = data?.data?.counts || {};

  const [search, setSearch] = useState('');
  const [types, setTypes] = useState([]);       // [] = every type
  const [person, setPerson] = useState('');     // '' all · ME · a user id
  const [vendor, setVendor] = useState('');
  const [age, setAge] = useState('');
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const on = (setter) => (v) => { setter(v); resetPage(); };

  // Choices come from the drafts themselves.
  const people = useMemo(() => {
    const m = new Map();
    all.forEach((r) => { if (r.createdById && r.createdByName) m.set(r.createdById, r.createdByName); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const vendors = useMemo(() => [...new Set(all.map((r) => r.vendor).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [all]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const words = q ? q.split(/\s+/) : [];
    return all.filter((r) => {
      if (types.length && !types.includes(r.type)) return false;
      if (person === ME ? r.createdById !== myId : (person && r.createdById !== person)) return false;
      if (vendor && r.vendor !== vendor) return false;
      if (!matchesAge(r, age)) return false;
      if (words.length) {
        const text = searchText(r);
        if (!words.every((w) => text.includes(w))) return false;
      }
      return true;
    });
  }, [all, search, types, person, myId, vendor, age]);

  const anyFilter = Boolean(search || types.length || person || vendor || age);
  const clearAll = () => { setSearch(''); setTypes([]); setPerson(''); setVendor(''); setAge(''); resetPage(); };
  const toggleTile = (key) => {
    setTypes((cur) => (cur.length === 1 && cur[0] === key ? [] : [key]));
    resetPage();
  };
  const totalValue = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

  const rowNav = useRowNavigation({ to: (r) => r.link });

  // Sized to fit a laptop screen; captions carry the secondary facts.
  const columns = [
    {
      field: 'type', headerName: 'Type', width: 124,
      valueGetter: (_v, r) => DRAFT_TYPE_META[r.type]?.label || r.type,
      renderCell: (p) => (
        <Box sx={{ py: 0.75 }}>
          <TypeChip type={p.row.type} />
          <Typography sx={{ fontSize: '0.66rem', color: PFMS.faint, fontWeight: 600, mt: 0.25 }}>
            Step {DRAFT_TYPE_META[p.row.type]?.step}
          </Typography>
        </Box>
      ),
    },
    {
      field: 'number', headerName: 'Draft No.', minWidth: 140, flex: 0.8,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, py: 0.75 }}>
          <Typography variant="body2" sx={{ fontWeight: 800, color: 'primary.main', whiteSpace: 'nowrap' }}>{p.row.number}</Typography>
          {p.row.category ? <Typography sx={{ fontSize: '0.7rem', color: PFMS.sub, ...cellTextSx }}>{p.row.category}</Typography> : null}
        </Box>
      ),
    },
    {
      field: 'title', headerName: 'Details', minWidth: 180, flex: 1.5,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, py: 0.75 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, color: PFMS.ink, ...cellTextSx }}>{p.row.title || '—'}</Typography>
          <Typography sx={{ fontSize: '0.7rem', color: PFMS.sub, ...cellTextSx }}>
            {[p.row.itemCount > 1 ? `${p.row.itemCount} items` : '', p.row.note].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
      ),
    },
    {
      field: 'vendor', headerName: 'Vendor', description: 'Vendor, or the party of an expense voucher', minWidth: 120, flex: 0.9,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, py: 0.75 }}>
          <Typography variant="body2" sx={cellTextSx}>{p.row.vendor || '—'}</Typography>
        </Box>
      ),
    },
    {
      field: 'reference', headerName: 'Reference', minWidth: 112, flex: 0.8,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, py: 0.75 }}>
          {/* Each document number stays on one line (never split at its hyphens). */}
          <Typography variant="body2" sx={{ color: PFMS.sub, ...cellTextSx }}>
            {p.row.reference
              ? p.row.reference.split(/(, | · )/).map((part, i) => (
                <Box key={i} component="span" sx={{ whiteSpace: /^(, | · )$/.test(part) ? 'normal' : 'nowrap' }}>{part}</Box>
              ))
              : '—'}
          </Typography>
        </Box>
      ),
    },
    {
      field: 'amount', headerName: 'Amount', width: 108, type: 'number',
      renderCell: (p) => <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{inr(p.row.amount)}</Typography>,
    },
    {
      field: 'createdByName', headerName: 'Saved By', minWidth: 124, flex: 0.7,
      renderCell: (p) => (
        <Box sx={{ minWidth: 0, py: 0.75 }}>
          <Typography variant="body2" sx={cellTextSx}>
            {p.row.createdByName || '—'}
            {p.row.createdById && p.row.createdById === myId
              ? <Box component="span" sx={{ ml: 0.5, fontSize: '0.64rem', fontWeight: 800, color: PFMS.faint }}>(You)</Box> : null}
          </Typography>
          <Tooltip title={`Saved ${fmtDateTime(p.row.createdAt)}`}>
            <Typography sx={{ fontSize: '0.68rem', color: PFMS.faint, fontWeight: 600 }}>on {fmtDate(p.row.createdAt)}</Typography>
          </Tooltip>
        </Box>
      ),
    },
    {
      field: 'updatedAt', headerName: 'Last Updated', width: 128, type: 'dateTime',
      valueGetter: (v) => (v ? new Date(v) : null),
      renderCell: (p) => (
        <Tooltip title={fmtDateTime(p.row.updatedAt)}>
          <Box sx={{ py: 0.75 }}>
            <Typography variant="body2">{fmtDate(p.row.updatedAt)}</Typography>
            <Typography sx={{ fontSize: '0.68rem', color: PFMS.faint, fontWeight: 600 }}>{ageText(p.row.updatedAt)}</Typography>
          </Box>
        </Tooltip>
      ),
    },
    {
      field: 'actions', headerName: '', width: 100, sortable: false, filterable: false, align: 'right',
      renderCell: (p) => {
        const meta = DRAFT_TYPE_META[p.row.type];
        return (
          <Button size="small" variant={p.row.type === 'QUOTE_HOLD' ? 'outlined' : 'contained'}
            color={p.row.type === 'QUOTE_HOLD' ? 'secondary' : 'primary'} disableElevation
            endIcon={<ArrowRight size={14} />}
            onClick={(e) => { e.stopPropagation(); navigate(p.row.link); }}
            aria-label={`${meta?.action || 'Open'} ${p.row.number}`}
            data-testid={`saved-draft-open-${p.row.id}`}
            sx={{ px: 1.25, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
            {meta?.action || 'Open'}
          </Button>
        );
      },
    },
  ];

  const totalAll = TYPE_KEYS.reduce((s, k) => s + (counts[k] || 0), 0);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, ...pfmsPageSx }} data-testid="saved-drafts-page">
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, flexWrap: 'wrap' }}>
        <Box sx={{
          width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0,
          bgcolor: PFMS.surfaceAlt, border: `1px solid ${PFMS.line}`, color: 'primary.main',
        }}>
          <FilePen size={18} />
        </Box>
        <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
          <Typography sx={pfmsTitleSx}>Saved Drafts ({totalAll})</Typography>
          <Typography sx={{ ...pfmsSubtitleSx, mt: 0.25 }}>
            Everything saved for later across Purchase — indents, quotations on hold, POs, GRNs, QC and vouchers. Open a row to continue where it was left.
          </Typography>
        </Box>
        <Button size="small" variant="outlined" startIcon={<RefreshCw size={14} />}
          onClick={() => refetch()} disabled={isFetching} data-testid="saved-drafts-refresh">
          Refresh
        </Button>
      </Box>

      {/* Type tiles — counts, and a one-click filter (click again to show every type). */}
      <Box sx={pfmsKpiRowSx(TYPE_KEYS.length)}>
        {TYPE_KEYS.map((key) => {
          const meta = DRAFT_TYPE_META[key];
          const Icon = meta.icon;
          return (
            <PfmsKpiCard key={key} icon={<Icon size={18} />} label={meta.label} value={counts[key] || 0} color={meta.color}
              active={types.length === 1 && types[0] === key} onClick={() => toggleTile(key)} testId={`saved-drafts-tile-${key}`} />
          );
        })}
      </Box>

      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          anyActive={anyFilter}
          onClearAll={clearAll}
          onClearSecondary={() => { setTypes([]); setPerson(''); setVendor(''); setAge(''); resetPage(); }}
          pinned={[
            { key: 'search', minWidth: 200, node: (
              <Box sx={{ flex: { xs: '1 1 100%', md: '1 1 240px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor="saved-drafts-search" sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id="saved-drafts-search" size="small" fullWidth value={search}
                  placeholder="Draft no., item, vendor, indent / PO no., person…"
                  onChange={(e) => on(setSearch)(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }}
                  inputProps={{ 'data-testid': 'saved-drafts-search' }} />
              </Box>
            ) },
          ]}
          items={[
            { key: 'types', width: 190, active: types.length > 0, node: (
              <Box sx={{ flex: '0 1 190px', minWidth: 160 }}>
                <Typography component="label" htmlFor="saved-drafts-types" sx={pfmsFieldLabelSx}>Draft Type</Typography>
                <TextField id="saved-drafts-types" size="small" select fullWidth value={types}
                  SelectProps={{
                    multiple: true, displayEmpty: true,
                    renderValue: (sel) => (sel.length ? sel.map((k) => DRAFT_TYPE_META[k]?.short).join(', ') : 'All types'),
                  }}
                  onChange={(e) => on(setTypes)(typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value)}>
                  {TYPE_KEYS.map((k) => (
                    <MenuItem key={k} value={k} dense>
                      <Checkbox size="small" checked={types.includes(k)} sx={{ p: 0.5, mr: 1 }} />
                      <ListItemText primary={DRAFT_TYPE_META[k].label} secondary={`Step ${DRAFT_TYPE_META[k].step} · ${counts[k] || 0}`}
                        primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 600 }} secondaryTypographyProps={{ fontSize: '0.7rem' }} />
                    </MenuItem>
                  ))}
                </TextField>
              </Box>
            ) },
            { key: 'person', width: 170, active: Boolean(person), node: (
              <Box sx={{ flex: '0 1 170px', minWidth: 140 }}>
                <Typography component="label" htmlFor="saved-drafts-person" sx={pfmsFieldLabelSx}>Saved By</Typography>
                <TextField id="saved-drafts-person" size="small" select fullWidth value={person} SelectProps={ALL_WHEN_UNSET}
                  onChange={(e) => on(setPerson)(e.target.value)}>
                  <MenuItem value="">Everyone</MenuItem>
                  {myId ? <MenuItem value={ME}>Only mine</MenuItem> : null}
                  {people.map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
                </TextField>
              </Box>
            ) },
            { key: 'vendor', width: 180, active: Boolean(vendor), node: (
              <Box sx={{ flex: '0 1 180px', minWidth: 140 }}>
                <Typography component="label" htmlFor="saved-drafts-vendor" sx={pfmsFieldLabelSx}>Vendor / Party</Typography>
                <TextField id="saved-drafts-vendor" size="small" select fullWidth value={vendor} SelectProps={ALL_WHEN_UNSET}
                  onChange={(e) => on(setVendor)(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {vendors.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
                </TextField>
              </Box>
            ) },
            { key: 'age', width: 160, active: Boolean(age), node: (
              <Box sx={{ flex: '0 1 160px', minWidth: 130 }}>
                <Typography component="label" htmlFor="saved-drafts-age" sx={pfmsFieldLabelSx}>Last Updated</Typography>
                <TextField id="saved-drafts-age" size="small" select fullWidth value={age} SelectProps={ALL_WHEN_UNSET}
                  onChange={(e) => on(setAge)(e.target.value)}>
                  {AGE_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              </Box>
            ) },
          ]}
        />
      </Paper>

      {/* What the filters leave, at a glance. */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 0.5 }} data-testid="saved-drafts-summary">
        <Typography sx={{ fontSize: '0.74rem', fontWeight: 700, color: PFMS.sub }}>
          Showing {rows.length} of {all.length} draft{all.length === 1 ? '' : 's'}
        </Typography>
        {totalValue > 0 ? (
          <Tooltip title="Total amount of the drafts shown (POs, GRNs and vouchers)">
            <Chip size="small" label={`Value ${inr(totalValue)}`} sx={{ height: 22, fontSize: '0.7rem', fontWeight: 700 }} />
          </Tooltip>
        ) : null}
        {anyFilter ? (
          <Button size="small" onClick={clearAll} sx={{ fontSize: '0.72rem', fontWeight: 700, minHeight: 24, py: 0 }}>Clear filters</Button>
        ) : null}
      </Box>

      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 380, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          getRowId={(r) => r.id}
          loading={isLoading || (isFetching && !all.length)}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          pageSizeOptions={[10, 25, 50, 100]}
          initialState={{ sorting: { sortModel: [{ field: 'updatedAt', sort: 'desc' }] } }}
          {...rowNav.gridProps}
          disableRowSelectionOnClick
          disableColumnMenu
          getRowHeight={() => 'auto'}
          columnHeaderHeight={42}
          localeText={{
            noRowsLabel: isError ? 'Could not load the drafts — try Refresh'
              : anyFilter ? 'No drafts match these filters'
                : 'No saved drafts — everything in Purchase is submitted',
          }}
          sx={[pfmsPremiumGridSx, { flexGrow: 1 }, rowNavigationGridSx]}
        />
      </Paper>
    </Box>
  );
};

export default SavedDraftsPage;
