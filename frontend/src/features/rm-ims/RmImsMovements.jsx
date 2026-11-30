import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, TextField, InputAdornment, Button, MenuItem, Autocomplete, LinearProgress, Alert,
} from '@mui/material';
import { History, Search, ArrowDownLeft, ArrowUpRight, Download, Scale } from 'lucide-react';
import dayjs from 'dayjs';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RmShell, RmKpiCard, RmKpiGrid, KindChip, O2D, txnLabel, num } from './rmImsMeta';
import { FLUENT, headerBtnSx } from './rmFluent';
import { LedgerFilterBar, MovementLedger, NetByItemLedger } from '../ims/MovementLedger';
import { ledgerCol, ledgerFieldSx } from '../ims/ledgerColumns';

import { DateSortField } from './cuttingShared';
import { SORTS } from './cuttingFilters';
import { useGetRmMovementsQuery, useGetRmOverviewQuery, useLazyGetRmMovementsQuery } from '../../store/api/rmImsApi';
import { FIELD } from '../ims/imsFieldHelp';

const H = FIELD.rm;

// Newest or oldest first — the history is in date order either way.
const HISTORY_SORTS = SORTS.filter((s) => s.value !== 'az');
// What happened, as the floor says it. A value may name several movement types.
const WHAT_HAPPENED = [
  { value: '', label: 'Everything' },
  { value: 'GRN_IN', label: 'Vendor receipt' },
  { value: 'OPENING,ADJUST_IN', label: 'Stock in (by hand)' },
  { value: 'CONSUME_OUT', label: 'Stock out' },
  { value: 'CONVERT_OUT', label: 'Coil cut up' },
  { value: 'CONVERT_IN', label: 'Circles produced' },
  { value: 'ADJUST_OUT', label: 'Removed manually' },
  { value: 'QC_REJECT_OUT,RETURN_OUT', label: 'QC rejected / returned' },
];
const NO_FILTERS = { search: '', sku: null, txnType: '', direction: '', from: '', to: '', sort: '' };

// "Net change by item" reads every matching movement, 200 a page (the API's
// limit). Above this many it asks for narrower filters instead of showing a
// breakdown of only part of the ledger.
const NET_PAGE = 200;
const NET_MAX_ROWS = 10000;

/**
 * Every movement the filters match, grouped per item — read page by page from
 * the same endpoint the table uses, so the per-item nets add up to the Net
 * change card exactly. Runs only while the view is open.
 */
const useNetByItem = (open, filters) => {
  const [fetchPage] = useLazyGetRmMovementsQuery();
  const [state, setState] = useState({ status: 'idle', rows: [], read: 0, total: 0 });
  const key = JSON.stringify(filters);
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      setState({ status: 'loading', rows: [], read: 0, total: 0 });
      try {
        const first = await fetchPage({ ...filters, page: 1, limit: NET_PAGE }, true).unwrap();
        const total = first?.meta?.total || 0;
        if (total > NET_MAX_ROWS) { if (!cancelled) setState({ status: 'too-many', rows: [], read: 0, total }); return; }
        let all = first?.data || [];
        const pages = Math.ceil(total / NET_PAGE);
        for (let pg = 2; pg <= pages && !cancelled; pg += 1) {
          if (!cancelled) setState((p0) => ({ ...p0, read: all.length, total }));
          const res = await fetchPage({ ...filters, page: pg, limit: NET_PAGE }, true).unwrap();
          all = all.concat(res?.data || []);
        }
        const by = new Map();
        all.forEach((m) => {
          const k = String(m.skuId || m.skuCode);
          const row = by.get(k) || { key: k, skuId: m.skuId, skuCode: m.skuCode, skuName: m.skuName, unit: m.unit, in: 0, out: 0, count: 0, last: null };
          if (m.movementType === 'IN') row.in += Number(m.quantity || 0); else row.out += Number(m.quantity || 0);
          row.count += 1;
          if (!row.last || dayjs(m.movementDate).isAfter(row.last)) row.last = m.movementDate;
          by.set(k, row);
        });
        const rows = [...by.values()]
          .map((r) => ({ ...r, net: Math.round((r.in - r.out) * 100) / 100 }))
          .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || (a.skuName || '').localeCompare(b.skuName || ''));
        if (!cancelled) setState({ status: 'ready', rows, read: all.length, total });
      } catch (e) {
        if (!cancelled) setState({ status: 'error', rows: [], read: 0, total: 0, message: e?.data?.message });
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, fetchPage]);
  return state;
};

/**
 * MOVEMENT HISTORY — every coil and circle that came in or went out, newest
 * first (by the day, then by when it was saved). Search, item, what happened,
 * direction and Date & sort — on one line — all narrow the WHOLE ledger on the
 * server, and the cards add up everything they match, not just this page.
 */
const RmImsMovements = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // `?txnType=` deep links (e.g. Cut Coils → "Total Coil Used" opens the coil
  // cut-up ledger). Only a value this screen offers is taken.
  const [f, setF] = useState(() => {
    const t = params.get('txnType') || '';
    return { ...NO_FILTERS, txnType: WHAT_HAPPENED.some((o) => o.value && o.value === t) ? t : '' };
  });
  // The Net change card's view: net movement per item instead of the ledger rows.
  const [netView, setNetView] = useState(false);
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(25);
  const { data: ov } = useGetRmOverviewQuery({});
  const items = useMemo(() => ov?.data || [], [ov]);
  const kindBySku = useMemo(() => new Map(items.map((it) => [String(it.skuId), it.kind])), [items]);

  useEffect(() => {
    if (f.search.trim() === appliedSearch) return undefined;
    const t = setTimeout(() => { setAppliedSearch(f.search.trim()); setPage(0); }, 350);
    return () => clearTimeout(t);
  }, [f.search, appliedSearch]);
  const setNow = (k, v) => { setF((p) => ({ ...p, [k]: v })); setPage(0); };
  const setMany = (patch) => { setF((p) => ({ ...p, ...patch })); setPage(0); };
  const reset = () => { setF(NO_FILTERS); setAppliedSearch(''); setPage(0); setNetView(false); };
  const activeFilters = [f.search, f.sku, f.txnType, f.direction, f.from || f.to, f.sort].filter(Boolean).length;

  const query = {
    page: page + 1, limit,
    ...(appliedSearch ? { search: appliedSearch } : {}),
    ...(f.sku ? { skuId: f.sku.skuId } : {}),
    ...(f.txnType ? { txnType: f.txnType } : {}),
    ...(f.direction ? { direction: f.direction } : {}),
    ...(f.from ? { from: f.from } : {}),
    ...(f.to ? { to: f.to } : {}),
    ...(f.sort ? { sort: f.sort } : {}),
  };
  const { data, isFetching } = useGetRmMovementsQuery(query);
  // The same filters without paging — what the Net change breakdown covers.
  const { page: _p, limit: _l, ...netFilters } = query;
  const net$ = useNetByItem(netView, netFilters);
  const rows = useMemo(() => data?.data || [], [data]);
  const total = data?.meta?.total || 0;
  const totals = data?.meta?.totals || {};
  const net = Number(totals.inQty || 0) - Number(totals.outQty || 0);
  // KPI cards — each a shortcut; clicking the active card again turns it off.
  const showAllMovements = () => { setNow('direction', ''); setNetView(false); };
  const toggleDir = (d) => { setNetView(false); setNow('direction', f.direction === d ? '' : d); };
  const toggleNet = () => { if (netView) { setNetView(false); return; } setNow('direction', ''); setNetView(true); };

  const exportCsv = () => {
    const header = ['Movement no', 'Date', 'SKU Code', 'Item Name', 'What happened', 'Direction', 'Quantity', 'Balance after', 'Batch', 'Reference', 'Recorded by'];
    const lines = rows.map((m) => [
      m.movementNumber, dayjs(m.movementDate).format('YYYY-MM-DD'), m.skuCode, m.skuName,
      txnLabel(m.txnType), m.movementType === 'IN' ? 'In' : 'Out', m.quantity, m.balanceAfter,
      m.batchNo, m.refNumber || m.refType, m.performedByName,
    ]);
    const csv = [header, ...lines].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = `raw-material-movements_${dayjs().format('YYYY-MM-DD')}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <RmShell
      icon={History}
      title="Movement History"
      subtitle="Every coil and circle that came in or went out — stock in, stock out, cutting and QC. Newest first."
      actions={(
        <Button size="small" variant="outlined" startIcon={<Download size={14} />} onClick={exportCsv} disabled={!rows.length}
          sx={headerBtnSx}>
          Export page
        </Button>
      )}
    >
      {/* ── Totals of everything the filters match, every page ── */}
      <RmKpiGrid>
        <RmKpiCard label="Movements" value={num(total)} sub={activeFilters ? 'Matching the filters' : 'Across the whole ledger'}
          tone={FLUENT.blue} icon={History} actionLabel="Show all" onClick={showAllMovements}
          hint="Show every movement — in and out." />
        <RmKpiCard label="Units in" value={`+${num(totals.inQty || 0)}`} sub={`${num(totals.inCount || 0)} movements in`}
          tone={FLUENT.teal} icon={ArrowDownLeft} actionLabel="Filter"
          active={f.direction === 'IN' && !netView} onClick={() => toggleDir('IN')}
          hint="Show only movements coming into the store." />
        <RmKpiCard label="Units out" value={`−${num(totals.outQty || 0)}`} sub={`${num(totals.outCount || 0)} movements out`}
          tone={FLUENT.orange} icon={ArrowUpRight} actionLabel="Filter"
          active={f.direction === 'OUT' && !netView} onClick={() => toggleDir('OUT')}
          hint="Show only movements going out of the store." />
        <RmKpiCard label="Net change" value={`${net >= 0 ? '+' : '−'}${num(Math.abs(net))}`}
          sub={net >= 0 ? 'Store grew' : 'Store shrank'}
          tone={net >= 0 ? FLUENT.teal : FLUENT.orange} icon={Scale} actionLabel="By item"
          active={netView} onClick={toggleNet}
          hint="Break the net change down item by item." />
      </RmKpiGrid>

      {/* ── Search and filters, one line ── */}
      <LedgerFilterBar count={netView ? net$.rows.length : total} countLabel={netView ? 'item' : 'movement'} activeCount={activeFilters} onReset={reset}>
        <TextField size="small" value={f.search} onChange={(e) => setF((p) => ({ ...p, search: e.target.value }))}
          placeholder="Search movement, batch, reference…" sx={{ ...ledgerFieldSx, flex: '1 1 170px', maxWidth: 300 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search size={15} color={O2D.sub} /></InputAdornment> }} />
        <Autocomplete
          size="small" options={items} value={f.sku} onChange={(_, v) => setNow('sku', v)}
          getOptionLabel={(o) => (o ? o.skuCode : '')}
          isOptionEqualToValue={(a, b) => a.skuId === b?.skuId}
          slotProps={{ popper: { sx: { minWidth: 260 } } }}
          renderOption={(props, o) => (
            <li {...props} key={o.skuId}>
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: '0.78rem', fontWeight: 700, color: O2D.ink }}>{o.skuCode}</Typography>
                <Typography sx={{ whiteSpace: 'normal', overflowWrap: 'break-word', fontSize: '0.66rem', color: O2D.sub }}>{o.skuName}</Typography>
              </Box>
            </li>
          )}
          renderInput={(p) => <TextField {...p} placeholder="All items" sx={ledgerFieldSx} inputProps={{ ...p.inputProps, 'aria-label': 'Item' }} />}
          sx={{ flex: '0 1 160px', minWidth: 140 }}
        />
        <TextField select size="small" value={f.txnType} onChange={(e) => setNow('txnType', e.target.value)}
          SelectProps={{ displayEmpty: true }} sx={{ ...ledgerFieldSx, flex: '0 1 165px', minWidth: 145 }} inputProps={{ 'aria-label': 'What happened' }}>
          {WHAT_HAPPENED.map((o) => <MenuItem key={o.value || 'all'} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" value={f.direction} onChange={(e) => { setNetView(false); setNow('direction', e.target.value); }}
          SelectProps={{ displayEmpty: true }} sx={{ ...ledgerFieldSx, flex: '0 1 140px', minWidth: 125 }} inputProps={{ 'aria-label': 'Direction' }}>
          <MenuItem value="">In and out</MenuItem>
          <MenuItem value="IN">Only coming in</MenuItem>
          <MenuItem value="OUT">Only going out</MenuItem>
        </TextField>
        <Box sx={{ flex: '0 1 190px', minWidth: 165 }}>
          <DateSortField id="rm-movements-date-sort" input={f} setNow={setNow} setMany={setMany} sorts={HISTORY_SORTS} testId="movements-date-sort" />
        </Box>
      </LedgerFilterBar>

      {netView ? (
        <NetByItemLedger
          testId="rm-net-by-item" itemHint={H.skuName}
          hint={`Every movement the filters match${activeFilters ? '' : ' — the whole ledger'}: what came in, what went out and the difference, per item. Largest change first.`}
          onBack={toggleNet} onRowClick={(r) => navigate(`/rm-ims/item/${r.skuId}`)}
          rows={net$.rows} startIndex={page * limit}
          status={net$.status === 'loading' ? (
            <Box sx={{ px: 1.5, py: 1.25 }}>
              <Typography sx={{ fontSize: '0.72rem', color: O2D.sub, mb: 0.5 }}>
                Reading movements{net$.total ? ` — ${num(net$.read)} of ${num(net$.total)}` : '…'}
              </Typography>
              <LinearProgress variant={net$.total ? 'determinate' : 'indeterminate'} value={net$.total ? (net$.read / net$.total) * 100 : 0} />
            </Box>
          ) : net$.status === 'too-many' ? (
            <Alert severity="info" sx={{ m: 1.5 }}>
              {num(net$.total)} movements match — too many to break down here. Narrow it with a date range or an item first.
            </Alert>
          ) : net$.status === 'error' ? (
            <Alert severity="error" sx={{ m: 1.5 }}>{net$.message || 'Could not read the movements.'}</Alert>
          ) : net$.status === 'ready' ? null : <Box sx={{ p: 2 }} />}
          pagination={{ page, rowsPerPage: limit, onPageChange: setPage, onRowsPerPageChange: (n) => { setLimit(n); setPage(0); } }}
        />
      ) : (
        <MovementLedger
          testId="rm-movements-ledger" tableTestId="rm-movements-table"
          subtitle={`${f.sort === 'oldest' ? 'Oldest first' : 'Newest first'} — every coil and circle in or out, with the balance it left.`}
          inCount={totals.inCount || 0} outCount={totals.outCount || 0}
          columns={[
            ledgerCol.date(H.movementDate), ledgerCol.moveNo(H.movementNumber),
            ledgerCol.item(H.skuName, { badge: (m) => (kindBySku.get(String(m.skuId)) ? <KindChip kind={kindBySku.get(String(m.skuId))} withHint={false} /> : null) }),
            ledgerCol.what(H.movementType), ledgerCol.change(H.movementQty), ledgerCol.balance(H.balanceAfter),
            ledgerCol.batch(H.batchNo), ledgerCol.reference(), ledgerCol.by(H.recordedBy),
          ]}
          rows={rows} startIndex={page * limit} loading={isFetching && rows.length === 0}
          emptyTitle="No movements to show"
          emptyHint={activeFilters ? 'Change or reset the filters to see more.' : 'Record a Stock In, Stock Out or coil cutting to start the history.'}
          pagination={{ count: total, page, rowsPerPage: limit, onPageChange: setPage, onRowsPerPageChange: (n) => { setLimit(n); setPage(0); } }}
        />
      )}
    </RmShell>
  );
};

export default RmImsMovements;
