import React, { useEffect, useMemo, useState } from 'react';
import { TextField, InputAdornment, Button, MenuItem } from '@mui/material';
import { History, Search, ArrowDownLeft, ArrowUpRight, Download, Scale } from 'lucide-react';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { ImsShell, KpiCard, KpiGrid, O2D, txnLabel, num } from './imsMeta';
import { FLUENT, headerBtnSx } from './imsFluent';
import { LedgerFilterBar, MovementLedger, NetByItemLedger } from './MovementLedger';
import { ledgerCol, ledgerFieldSx } from './ledgerColumns';
import { useGetImsMovementsQuery } from '../../store/api/imsApi';
import { FIELD } from './imsFieldHelp';

const H = FIELD.ims;

const RANGES = [
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
  { value: 0, label: 'Everything' },
];

// IMS movement history — the full IN/OUT ledger (who / when / why).
const ImsMovements = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [dir, setDir] = useState('ALL');   // ALL | IN | OUT
  // The Net change card's view: net movement per item instead of the ledger rows.
  const [netView, setNetView] = useState(false);
  const [range, setRange] = useState(30);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const { data, isFetching } = useGetImsMovementsQuery({ search: search || undefined, sort: '-movementDate', limit: 1000 });
  const rows = useMemo(() => data?.data || [], [data]);

  // The period (and search) — what the KPI cards describe. Direction is applied
  // on top only for the table, so a card never reads 0 just because another
  // card is filtering the rows.
  const inPeriod = useMemo(() => {
    const cutoff = range ? dayjs().subtract(range, 'day').startOf('day') : null;
    return rows.filter((r) => !cutoff || dayjs(r.movementDate).isAfter(cutoff));
  }, [rows, range]);

  const filtered = useMemo(
    () => inPeriod.filter((r) => dir === 'ALL' || r.movementType === dir),
    [inPeriod, dir],
  );

  const totals = useMemo(() => inPeriod.reduce((t, m) => {
    if (m.movementType === 'IN') t.in += Number(m.quantity || 0); else t.out += Number(m.quantity || 0);
    return t;
  }, { in: 0, out: 0 }), [inPeriod]);

  // Net change per item over the period — the breakdown behind the Net change card.
  const netByItem = useMemo(() => {
    const by = new Map();
    inPeriod.forEach((m) => {
      const k = String(m.skuId || m.skuCode);
      const row = by.get(k) || { key: k, skuId: m.skuId, skuCode: m.skuCode, skuName: m.skuName, in: 0, out: 0, count: 0, last: null };
      if (m.movementType === 'IN') row.in += Number(m.quantity || 0); else row.out += Number(m.quantity || 0);
      row.count += 1;
      if (!row.last || dayjs(m.movementDate).isAfter(row.last)) row.last = m.movementDate;
      by.set(k, row);
    });
    return [...by.values()]
      .map((r) => ({ ...r, net: r.in - r.out }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || (a.skuName || '').localeCompare(b.skuName || ''));
  }, [inPeriod]);

  useEffect(() => { setPage(0); }, [search, dir, range, rowsPerPage, netView]);
  const paged = useMemo(() => filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage), [filtered, page, rowsPerPage]);

  // KPI cards — each a shortcut; clicking the active card again turns it off.
  const showAllMovements = () => { setDir('ALL'); setNetView(false); };
  const toggleDir = (d) => { setNetView(false); setDir(dir === d ? 'ALL' : d); };
  const toggleNet = () => { if (netView) { setNetView(false); return; } setDir('ALL'); setNetView(true); };

  const exportCsv = () => {
    const header = ['Date', 'Movement no', 'SKU Code', 'Item Name', 'What happened', 'Direction', 'Quantity', 'Balance after', 'Recorded by', 'Notes'];
    const lines = filtered.map((m) => [
      dayjs(m.movementDate).format('YYYY-MM-DD'), m.movementNumber, m.skuCode, m.skuName,
      txnLabel(m.txnType), m.movementType === 'IN' ? 'In' : 'Out', m.quantity, m.balanceAfter,
      m.performedByName, m.remarks,
    ]);
    const csv = [header, ...lines].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = `stock-movements_${dayjs().format('YYYY-MM-DD')}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const net = totals.in - totals.out;
  const activeFilters = (dir !== 'ALL' ? 1 : 0) + (netView ? 1 : 0) + (range !== 30 ? 1 : 0) + (search ? 1 : 0);
  const periodLabel = range ? `In the last ${range} days` : 'All time';

  return (
    <ImsShell
      icon={History}
      title="Movement History"
      subtitle="Every unit that came in or went out — what, when, why and who recorded it."
      actions={(
        <Button size="small" variant="outlined" startIcon={<Download size={14} />} onClick={exportCsv} disabled={!filtered.length}
          sx={headerBtnSx}>
          Export
        </Button>
      )}
    >
      <KpiGrid>
        <KpiCard label="Movements" value={num(inPeriod.length)} sub={periodLabel}
          tone={FLUENT.blue} icon={History} actionLabel="Show all" onClick={showAllMovements}
          hint="Show every movement in this period — in and out." />
        <KpiCard label="Units received" value={`+${num(totals.in)}`} sub="Came into the store"
          tone={FLUENT.teal} icon={ArrowDownLeft} actionLabel="Filter"
          active={dir === 'IN' && !netView} onClick={() => toggleDir('IN')}
          hint="Show only movements coming into the store." />
        <KpiCard label="Units issued" value={`−${num(totals.out)}`} sub="Left the store"
          tone={FLUENT.orange} icon={ArrowUpRight} actionLabel="Filter"
          active={dir === 'OUT' && !netView} onClick={() => toggleDir('OUT')}
          hint="Show only movements going out of the store." />
        <KpiCard label="Net change" value={`${net >= 0 ? '+' : '−'}${num(Math.abs(net))}`}
          sub={net >= 0 ? 'Store grew this period' : 'Store shrank this period'}
          tone={FLUENT.lavender} icon={Scale} actionLabel="By item"
          active={netView} onClick={toggleNet}
          hint="Break the net change down item by item." />
      </KpiGrid>

      <LedgerFilterBar count={netView ? netByItem.length : filtered.length} countLabel={netView ? 'item' : 'movement'}
        activeCount={activeFilters} onReset={() => { setSearch(''); setDir('ALL'); setNetView(false); setRange(30); }}>
        <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by item, code, movement no or reference…" sx={{ ...ledgerFieldSx, flex: '1 1 260px', maxWidth: 380 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search size={15} color={O2D.sub} /></InputAdornment> }} />
        <TextField select size="small" value={range} onChange={(e) => setRange(Number(e.target.value))}
          sx={{ ...ledgerFieldSx, flex: '0 1 170px', minWidth: 150 }} inputProps={{ 'aria-label': 'Period' }}>
          {RANGES.map((r) => <MenuItem key={r.value} value={r.value}>{r.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" value={dir} onChange={(e) => { setNetView(false); setDir(e.target.value); }}
          sx={{ ...ledgerFieldSx, flex: '0 1 170px', minWidth: 150 }} inputProps={{ 'aria-label': 'Direction' }}>
          <MenuItem value="ALL">In and out</MenuItem>
          <MenuItem value="IN">Only coming in</MenuItem>
          <MenuItem value="OUT">Only going out</MenuItem>
        </TextField>
      </LedgerFilterBar>

      {netView ? (
        <NetByItemLedger
          rows={netByItem} startIndex={page * rowsPerPage} testId="ims-net-by-item" itemLabel="Item Name" itemHint={H.skuName}
          hint={`${periodLabel} — what came in, what went out, and the difference, per item. Largest change first.`}
          onBack={toggleNet} onRowClick={(r) => navigate(`/ims/item/${r.skuId}`)}
          pagination={{ page, rowsPerPage, onPageChange: setPage, onRowsPerPageChange: (n) => { setRowsPerPage(n); setPage(0); } }}
        />
      ) : (
        <MovementLedger
          testId="ims-movements-ledger" tableTestId="ims-movements-table"
          subtitle={`${periodLabel} · newest first — every item in or out, with the balance it left.`}
          inCount={filtered.filter((m) => m.movementType === 'IN').length}
          outCount={filtered.filter((m) => m.movementType !== 'IN').length}
          columns={[
            ledgerCol.date(H.movementDate), ledgerCol.moveNo(H.movementNumber), ledgerCol.item(H.skuName, { label: 'Item Name' }),
            ledgerCol.what(H.movementType), ledgerCol.change(H.movementQty), ledgerCol.balance(H.balanceAfter),
            ledgerCol.reference(), ledgerCol.by(H.recordedBy), ledgerCol.notes(H.movementNotes),
          ]}
          rows={paged} startIndex={page * rowsPerPage} loading={isFetching && rows.length === 0}
          emptyTitle="No movements in this window"
          emptyHint="Widen the period, clear the direction filter, or record a Stock In / Stock Out to start the history."
          onRowClick={(m) => m.skuId && navigate(`/ims/item/${m.skuId}`)}
          pagination={{ count: filtered.length, page, rowsPerPage, onPageChange: setPage, onRowsPerPageChange: (n) => { setRowsPerPage(n); setPage(0); } }}
        />
      )}
    </ImsShell>
  );
};

export default ImsMovements;
