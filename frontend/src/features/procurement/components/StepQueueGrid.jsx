import React, { useState } from 'react';
import { Box, Typography, Paper, TextField, InputAdornment, Button, MenuItem, Tooltip, Checkbox, Chip } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { Search, Hourglass, Loader, ShieldAlert, ListChecks, ExternalLink, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetStepQueueQuery } from '../../../store/api/procurementApi';
import { serialColumn } from './serialNumber';
import StatusChip from './StatusChip';
import PfmsKpiCard from './PfmsKpiCard';
import AdaptiveFilterBar from './AdaptiveFilterBar';
import DateInputDDMMYYYY from './DateInputDDMMYYYY';
import { useDebouncedSearch } from './useDebouncedSearch';
import useRowNavigation, { rowNavigationGridSx } from '../common/useRowNavigation';
import { rowActionsColumn, rowActionsGridProps, rowActionsGridSx } from './rowActionsColumn';
import { PFMS, pfmsCardSx, pfmsFieldLabelSx, ALL_WHEN_UNSET, pfmsKpiRowSx } from '../pfmsTheme';

/**
 * "Awaiting this step" table — the upstream records waiting at a Purchase FMS
 * step that has no record of its own for them yet (a released PO with no
 * follow-up, a QC-accepted GRN with no invoice, …). Rows, their status and the
 * filters/paging all come from GET /procurement/step-queues/:queue (backend
 * procurement/stepQueue.js); nothing is created to fill the table.
 *
 * `actionFor(row)` → { label, icon, onClick } | null — the step's own create
 * action, opened with the row's record preset. The server only marks a row
 * actionable when that step's guards would accept it (e.g. never while it is
 * waiting for the MD).
 *
 * `bulk` (optional — only steps that pass it get tick boxes) =
 *   { noun, groupKey(row), groupLabel(row), lockedHint, buttonLabel(n), onCreate(rows, clear) }
 * Rows the server marked actionable get a tick box; once one is ticked, only
 * rows of the same group (e.g. the same vendor) can be ticked. A bar then shows
 * "N selected", the step's create button for all of them, and Clear. Nothing is
 * ticked by default and nothing is created here — onCreate opens the step's form.
 */

// State tiles — also the filter. READY = actionable now; IN_PROGRESS = started;
// WAITING = blocked on someone else first. "All awaiting" leads the row, the
// same as the Total card on every Purchase FMS list.
const TILES = [
  { key: 'ALL', label: 'All awaiting', icon: <ListChecks size={18} />, color: '#2563eb' },
  { key: 'READY', label: 'Ready for action', icon: <Hourglass size={18} />, color: '#b45309' },
  { key: 'IN_PROGRESS', label: 'In progress', icon: <Loader size={18} />, color: '#4338ca' },
  { key: 'WAITING', label: 'Waiting (MD / prerequisite)', icon: <ShieldAlert size={18} />, color: '#64748b' },
];

// The states each queue can actually put a row in — MIRRORS the `state:` values
// of each queue in backend/src/modules/procurement/stepQueue.rules.js (keep the
// two in step). A state a queue never produces would be a tile that always
// reads 0 and always filters to an empty table, so it is not shown. Display
// only: the server still decides every row's state, and "All awaiting" always
// lists every row. A queue not listed here shows every tile.
const QUEUE_STATES = {
  FOLLOW_UP:       ['READY'],
  ADVANCE_PAYMENT: ['READY', 'WAITING'],
  GRN:             ['READY', 'WAITING'],
  INCOMING_QC:     ['READY', 'IN_PROGRESS'],
  VENDOR_INVOICE:  ['READY'],
  TALLY_ENTRY:     ['READY'],
  FINAL_PAYMENT:   ['READY', 'WAITING'],
};
const tilesFor = (queue) => {
  const states = QUEUE_STATES[queue];
  return states ? TILES.filter((t) => t.key === 'ALL' || states.includes(t.key)) : TILES;
};
const STATE_TONE = { READY: 'amber', IN_PROGRESS: 'indigo', WAITING: 'neutral' };

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
const fmtINR = (n) => (n === null || n === undefined ? '—'
  : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

const StepQueueGrid = ({ queue, numberHeader = 'Ref No', dateHeader = 'Date', amountHeader = 'Amount', showDue = false, showAmount = true, extraColumns = [], actionFor, emptyText, bulk }) => {
  const navigate = useNavigate();
  const rowNav = useRowNavigation({ to: (r) => r.link });
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput, search, resetSearch] = useDebouncedSearch('');
  const [state, setState] = useState('ALL');
  const [vendor, setVendor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const resetPage = () => setPaginationModel((m) => ({ ...m, page: 0 }));
  const onFilterChange = (setter) => (value) => { setter(value); resetPage(); };
  const secondaryCount = [vendor, from, to].filter(Boolean).length;
  const clearSecondary = () => { setVendor(''); setFrom(''); setTo(''); resetPage(); };
  const anyFilterActive = Boolean(search || secondaryCount || state !== 'ALL');
  const clearAll = () => { resetSearch(); setState('ALL'); clearSecondary(); };

  const { data, isLoading, isFetching, isError } = useGetStepQueueQuery({
    queue,
    page: paginationModel.page + 1,
    limit: paginationModel.pageSize,
    search: search || undefined,
    vendor: vendor || undefined,
    state: state === 'ALL' ? undefined : state,
    from: from || undefined,
    to: to || undefined,
  });
  const rows = data?.data?.rows || [];
  const counts = data?.data?.stateCounts || {};
  const allCount = Object.values(counts).reduce((s, n) => s + (n || 0), 0);
  const vendors = data?.data?.vendors || [];
  const total = data?.meta?.total || 0;
  const tiles = tilesFor(queue);

  // Optional tick boxes (see `bulk` above). Only rows on screen count.
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const rowKey = (r) => `${r.entityType}-${r._id}`;
  const tickable = bulk ? rows.filter((r) => r.action) : [];
  const selectedRows = tickable.filter((r) => selectedIds.has(rowKey(r)));
  const lockedGroup = selectedRows.length ? String(bulk.groupKey(selectedRows[0]) || '') : null;
  const canTick = (r) => lockedGroup === null || String(bulk.groupKey(r) || '') === lockedGroup;
  const toggleRow = (r) => setSelectedIds((cur) => {
    const next = new Set(cur); const k = rowKey(r);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const clearSelection = () => setSelectedIds(new Set());
  const selectColumn = {
    field: '__select', headerName: '', width: 52, sortable: false, filterable: false, disableColumnMenu: true,
    renderCell: (p) => {
      if (!p.row.action) return null;
      const blocked = !canTick(p.row);
      const box = (
        <Checkbox size="small" checked={selectedIds.has(rowKey(p.row))} disabled={blocked}
          onClick={(e) => e.stopPropagation()}
          onChange={() => toggleRow(p.row)}
          inputProps={{ 'aria-label': `Select ${p.row.number}`, 'data-testid': 'queue-select' }} />
      );
      return blocked ? <Tooltip title={bulk.lockedHint || ''}><span>{box}</span></Tooltip> : box;
    },
  };

  // Sized to the longest action label on screen (button chrome ≈ 100px + the
  // open-record button), so a long label such as "Upload Vendor Invoice" is
  // never clipped; 190px minimum keeps the shorter queues unchanged.
  const longestAction = rows.reduce((n, r) => Math.max(n, String(actionFor?.(r)?.label || '').length), 0);
  const actionColWidth = Math.max(190, Math.ceil(longestAction * 7) + 100);

  const columns = [
    ...(tickable.length ? [selectColumn] : []),
    serialColumn(),
    { field: 'number', headerName: numberHeader, width: 150, sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={700} color="primary.main" noWrap>{p.value || '—'}</Typography> },
    // Status straight after the number, so it is always in view.
    { field: 'statusLabel', headerName: 'Current Status', width: 220, sortable: false,
      renderCell: (p) => <StatusChip status={p.row.state} label={p.value} tone={STATE_TONE[p.row.state]} /> },
    { field: 'refs', headerName: 'Linked To', width: 170, sortable: false,
      renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }} noWrap>{(p.value || []).join(' · ') || '—'}</Typography> },
    { field: 'vendorName', headerName: 'Vendor', flex: 1, minWidth: 160, sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={600} noWrap>{p.value || '—'}</Typography> },
    { field: 'date', headerName: dateHeader, width: 110, sortable: false,
      renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }}>{fmtDate(p.value)}</Typography> },
    ...(showDue ? [{ field: 'dueDate', headerName: 'Expected Delivery', width: 140, sortable: false,
      renderCell: (p) => <Typography variant="body2" sx={{ color: PFMS.sub }}>{fmtDate(p.value)}</Typography> }] : []),
    ...(showAmount ? [{ field: 'amount', headerName: amountHeader, width: 130, align: 'right', headerAlign: 'right', sortable: false,
      renderCell: (p) => <Typography variant="body2" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtINR(p.value)}</Typography> }] : []),
    ...extraColumns,
    // Pinned right like every Purchase list's action column, so the step's
    // action never scrolls out of view on a narrower screen.
    rowActionsColumn((p) => {
        const a = actionFor?.(p.row);
        return (
          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', justifyContent: 'flex-end', width: '100%' }}>
            {a && (
              <Button size="small" variant="contained" disableElevation startIcon={a.icon}
                onClick={(e) => { e.stopPropagation(); a.onClick(p.row); }}
                aria-label={`${a.label} for ${p.row.number}`}
                sx={{ px: 1, py: 0.25, minHeight: 30, fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                {a.label}
              </Button>
            )}
            <Tooltip title="Open record">
              <Button size="small" variant="outlined" aria-label={`Open ${p.row.number}`}
                onClick={(e) => { e.stopPropagation(); navigate(p.row.link); }}
                sx={{ minWidth: 0, px: 0.75, minHeight: 30 }}>
                <ExternalLink size={14} />
              </Button>
            </Tooltip>
          </Box>
        );
      }, { width: actionFor ? actionColWidth : 70 }),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, flexGrow: 1, minHeight: 0 }}>
      <Box sx={pfmsKpiRowSx(tiles.length)}>
        {tiles.map((t) => (
          <PfmsKpiCard key={t.key} icon={t.icon} label={t.label} color={t.color}
            value={t.key === 'ALL' ? allCount : (counts[t.key] || 0)}
            active={state === t.key}
            onClick={() => { setState(state === t.key ? 'ALL' : t.key); resetPage(); }} />
        ))}
      </Box>

      <Paper sx={{ ...pfmsCardSx, p: 1.25 }}>
        <AdaptiveFilterBar
          pinned={[
            { key: 'search', minWidth: 200, node: (
              <Box sx={{ flex: { xs: '1 1 100%', md: '1 1 220px' }, minWidth: 0 }}>
                <Typography component="label" htmlFor={`${queue}-queue-search`} sx={pfmsFieldLabelSx}>Search</Typography>
                <TextField id={`${queue}-queue-search`} size="small" fullWidth placeholder="Search number / vendor…" value={searchInput}
                  onChange={(e) => { setSearchInput(e.target.value); resetPage(); }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color={PFMS.faint} /></InputAdornment> }} />
              </Box>
            ) },
          ]}
          items={[
            { key: 'vendor', width: 200, active: Boolean(vendor), node: (
              <Box sx={{ flex: '0 1 200px', minWidth: 170 }}>
                <Typography component="label" htmlFor={`${queue}-queue-vendor`} sx={pfmsFieldLabelSx}>Vendor</Typography>
                <TextField id={`${queue}-queue-vendor`} size="small" select fullWidth value={vendor} SelectProps={ALL_WHEN_UNSET}
                  onChange={(e) => onFilterChange(setVendor)(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {vendors.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
                </TextField>
              </Box>
            ) },
            { key: 'from', width: 146, active: Boolean(from), node: (
              <Box sx={{ flex: '0 1 142px', minWidth: 132 }}>
                <Typography component="span" sx={pfmsFieldLabelSx}>From</Typography>
                <DateInputDDMMYYYY value={from} onChange={onFilterChange(setFrom)} sx={{ width: '100%' }} />
              </Box>
            ) },
            { key: 'to', width: 146, active: Boolean(to), node: (
              <Box sx={{ flex: '0 1 142px', minWidth: 132 }}>
                <Typography component="span" sx={pfmsFieldLabelSx}>To</Typography>
                <DateInputDDMMYYYY value={to} onChange={onFilterChange(setTo)} sx={{ width: '100%' }} />
              </Box>
            ) },
          ]}
          onClearSecondary={clearSecondary}
          onClearAll={clearAll}
          anyActive={anyFilterActive}
        />
      </Paper>

      <Paper sx={{ ...pfmsCardSx, flexGrow: 1, minHeight: 360, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <DataGrid
          rows={rows}
          columns={columns}
          getRowId={(r) => `${r.entityType}-${r._id}`}
          loading={isLoading || isFetching}
          paginationMode="server"
          rowCount={total}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          pageSizeOptions={[10, 25, 50, 100]}
          {...rowNav.gridProps}
          {...rowActionsGridProps}
          disableRowSelectionOnClick
          rowHeight={50}
          columnHeaderHeight={42}
          localeText={{ noRowsLabel: isError ? 'Could not load this list — try again' : (anyFilterActive ? 'No records match these filters' : (emptyText || 'Nothing is waiting at this step')) }}
          sx={[{ border: 0, flexGrow: 1 }, rowNavigationGridSx, rowActionsGridSx]}
        />
      </Paper>

      {/* Ticked rows: how many, and the step's create for all of them. */}
      {bulk && selectedRows.length > 0 && (
        <Paper elevation={8} data-testid="queue-bulk-bar"
          sx={{
            position: 'sticky', bottom: 12, zIndex: 6, alignSelf: 'center', maxWidth: '100%',
            display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap',
            px: 2, py: 1.1, borderRadius: '12px', border: '1px solid #bfdbfe', bgcolor: '#fff',
          }}>
          <Chip color="primary" sx={{ fontWeight: 800 }} data-testid="queue-selected-count"
            label={`${selectedRows.length} ${bulk.noun}${selectedRows.length === 1 ? '' : 's'} selected`} />
          {bulk.groupLabel && <Typography variant="body2" color="text.secondary">{bulk.groupLabel(selectedRows[0])}</Typography>}
          <Button variant="contained" startIcon={<Plus size={16} />} data-testid="queue-create-selected"
            onClick={() => bulk.onCreate(selectedRows, clearSelection)}>
            {bulk.buttonLabel(selectedRows.length)}
          </Button>
          <Button size="small" onClick={clearSelection} data-testid="queue-clear">Clear</Button>
        </Paper>
      )}
    </Box>
  );
};

export default StepQueueGrid;
