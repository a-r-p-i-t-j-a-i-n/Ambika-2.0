import React, { useEffect, useState } from 'react';
import { Box, Stack, Typography, TextField, MenuItem, Chip, InputAdornment } from '@mui/material';
import { ScrollText, Recycle, ArrowDownToLine, ArrowUpFromLine, Scale, Search } from 'lucide-react';
import {
  ScrapShell, Panel, KpiCard, KpiGrid, ScrapTxnChip, SCRAP_REASON_LABEL,
  SCRAP_WAREHOUSE_OPTIONS, SCRAP_UOM, O2D, num,
} from './scrapImsMeta';
import { FLUENT } from '../ims/imsFluent';
import { LedgerFilterBar, MovementLedger } from '../ims/MovementLedger';
import { ledgerCol, ledgerFieldSx } from '../ims/ledgerColumns';
import { useGetScrapMovementsQuery, useGetScrapStockQuery } from '../../store/api/scrapImsApi';
import { fmtEntered, unitLabel } from './scrapUom';
import { FIELD } from '../ims/imsFieldHelp';

const H = FIELD.scrap;
const NO_FILTERS = { warehouse: '', txnType: '', from: '', to: '', search: '' };
// Where the scrap is held: in-house plant (physical) or job work.
const whereSx = (w) => {
  const plant = w === 'PLG01';
  return {
    height: 22, fontWeight: 700, fontSize: '0.68rem', borderRadius: '6px',
    bgcolor: plant ? '#ccfbf1' : '#ede9fe', color: plant ? '#0f766e' : '#7c3aed', border: `1px solid ${plant ? '#99f6e4' : '#ddd6fe'}`,
  };
};

/**
 * Scrap movement — every movement against the scrap item.
 *
 * This is the BALANCE side of the module, not the production register. A cut
 * shows up here only when it was in-house; the register shows every cut. The
 * two are meant to differ, and the header says so rather than leaving someone
 * to discover it by subtracting.
 */
const ScrapImsMovements = () => {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(25);
  // The ledger has always been searchable on the server (movement no., reference,
  // party/buyer name) — this is the box for it, debounced so typing a buyer's
  // name is one request rather than one per key.
  const [searchInput, setSearchInput] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.search === searchInput.trim() ? f : { ...f, search: searchInput.trim() }));
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const params = { page: page + 1, limit };
  for (const [k, v] of Object.entries(filters)) if (v) params[k] = v;

  const { data, isFetching, isError, error } = useGetScrapMovementsQuery(params);
  const { data: stockRes } = useGetScrapStockQuery();

  const rows = data?.data || [];
  const meta = data?.meta || {};
  const summary = meta.summary || {};
  const stock = stockRes?.data;

  const set = (k, v) => { setFilters((f) => ({ ...f, [k]: v })); setPage(0); };
  const clearAll = () => { setFilters(NO_FILTERS); setSearchInput(''); setPage(0); };
  const activeCount = [filters.txnType, filters.warehouse, filters.from || filters.to, searchInput.trim()].filter(Boolean).length;

  return (
    <ScrapShell
      icon={ScrollText}
      title="Scrap Movement"
      subtitle="Every kilogram of scrap that entered or left the yard, and what it was for."
    >
      {/* The In / Out cards drive the same Direction filter below; clicking the
          active card again turns it off. */}
      <KpiGrid>
        <KpiCard label="Scrap on hand" value={`${num(stock?.totalKg || 0)} kg`}
          sub="Across every location" tone={FLUENT.teal} icon={Recycle}
          actionLabel="Show all" onClick={clearAll}
          hint="Show every movement — clears all filters." />
        <KpiCard label="Total in" value={`${num(summary.inKg || 0)} kg`}
          sub={`${summary.inCount || 0} movements`} tone={FLUENT.green} icon={ArrowDownToLine}
          actionLabel="Filter" active={filters.txnType === 'SCRAP_IN'} onClick={() => set('txnType', filters.txnType === 'SCRAP_IN' ? '' : 'SCRAP_IN')}
          hint="Show only scrap coming in." />
        <KpiCard label="Total out" value={`${num(summary.outKg || 0)} kg`}
          sub={`${summary.outCount || 0} movements`} tone={FLUENT.orange} icon={ArrowUpFromLine}
          actionLabel="Filter" active={filters.txnType === 'SCRAP_OUT'} onClick={() => set('txnType', filters.txnType === 'SCRAP_OUT' ? '' : 'SCRAP_OUT')}
          hint="Show only scrap going out." />
        <KpiCard label="Unit" value={SCRAP_UOM}
          sub="Scrap is only ever weighed" tone={FLUENT.grey} icon={Scale} actionLabel={null} />
      </KpiGrid>

      {/* Where the scrap physically sits. Worth its own strip: the in-house and
          job-work piles are not interchangeable. */}
      {!!stock?.byWarehouse?.length && (
        <Panel title="Where it is" hint="Scrap is held per location, and each is issued from separately.">
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            {stock.byWarehouse.map((w) => (
              <Chip
                key={w.warehouse} size="small"
                label={`${w.warehouse} — ${num(w.qtyOnHand)} kg`}
                sx={{
                  height: 26, fontWeight: 700, fontSize: '0.72rem', borderRadius: '999px',
                  bgcolor: w.isPhysicalScrap ? '#ccfbf1' : '#ede9fe',
                  color: w.isPhysicalScrap ? '#0f766e' : '#7c3aed',
                  border: `1px solid ${w.isPhysicalScrap ? '#99f6e4' : '#ddd6fe'}`,
                }}
              />
            ))}
          </Stack>
        </Panel>
      )}

      <LedgerFilterBar count={meta.total || 0} activeCount={activeCount} onReset={clearAll}>
        <TextField size="small" value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Buyer, GSTIN, phone, movement or reference no." inputProps={{ 'data-testid': 'scrap-mv-search' }}
          sx={{ ...ledgerFieldSx, flex: '1 1 240px', maxWidth: 340 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search size={15} color={O2D.sub} /></InputAdornment> }} />
        <TextField select size="small" value={filters.txnType} onChange={(e) => set('txnType', e.target.value)}
          SelectProps={{ displayEmpty: true }} sx={{ ...ledgerFieldSx, flex: '0 1 150px', minWidth: 130 }} inputProps={{ 'aria-label': 'Direction' }}>
          <MenuItem value="">In and out</MenuItem>
          <MenuItem value="SCRAP_IN">Only coming in</MenuItem>
          <MenuItem value="SCRAP_OUT">Only going out</MenuItem>
        </TextField>
        <TextField select size="small" value={filters.warehouse} onChange={(e) => set('warehouse', e.target.value)}
          SelectProps={{ displayEmpty: true }} sx={{ ...ledgerFieldSx, flex: '0 1 170px', minWidth: 150 }} inputProps={{ 'aria-label': 'Location' }}>
          <MenuItem value="">All locations</MenuItem>
          {SCRAP_WAREHOUSE_OPTIONS.map((w) => <MenuItem key={w.value} value={w.value}>{w.label}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" value={filters.from} onChange={(e) => set('from', e.target.value)}
          sx={{ ...ledgerFieldSx, flex: '0 1 150px', minWidth: 140 }} inputProps={{ 'aria-label': 'From' }} title="From" />
        <TextField size="small" type="date" value={filters.to} onChange={(e) => set('to', e.target.value)}
          sx={{ ...ledgerFieldSx, flex: '0 1 150px', minWidth: 140 }} inputProps={{ 'aria-label': 'To' }} title="To" />
      </LedgerFilterBar>

      <MovementLedger
        icon={ScrollText} title="Scrap ledger" testId="scrap-movements-ledger"
        subtitle="Newest first — every kilogram in or out of the yard, with the balance it left."
        inCount={summary.inCount || 0} outCount={summary.outCount || 0}
        inboundOf={(m) => m.txnType !== 'SCRAP_OUT'}
        columns={[
          ledgerCol.date(), ledgerCol.moveNo(),
          ledgerCol.what(H.inOut, (m) => <ScrapTxnChip txnType={m.txnType} />),
          { key: 'where', label: 'Where', render: (m) => <Chip size="small" label={m.warehouse || '—'} sx={whereSx(m.warehouse)} /> },
          ledgerCol.change(H.quantity, {
            inbound: (m) => m.txnType !== 'SCRAP_OUT',
            sub: (m) => (m.enteredUom && m.enteredUom !== 'KG' ? `${fmtEntered(m.enteredQty, m.enteredUom)} ${unitLabel(m.enteredUom)}` : null),
          }),
          ledgerCol.balance(H.balanceAfter),
          {
            key: 'why', label: 'Why', sx: { minWidth: 120 }, render: (m) => (
              <Box>
                <Typography sx={{ fontSize: '0.76rem', fontWeight: 600, color: O2D.body }}>{SCRAP_REASON_LABEL[m.reason] || m.reason || '—'}</Typography>
                {m.reason === 'OTHER' && !!m.customReason && <Typography sx={{ fontSize: '0.68rem', color: O2D.sub, whiteSpace: 'normal', overflowWrap: 'break-word' }}>{m.customReason}</Typography>}
              </Box>
            ),
          },
          {
            key: 'party', label: 'Party', hint: H.party, sx: { minWidth: 110, maxWidth: 220 }, render: (m) => (
              <Box>
                <Typography sx={{ fontSize: '0.76rem', fontWeight: m.buyer ? 700 : 500, color: O2D.body, whiteSpace: 'normal', overflowWrap: 'break-word' }}>{m.partyName || '—'}</Typography>
                {!!m.buyer && (
                  <Typography sx={{ fontSize: '0.66rem', color: O2D.sub, whiteSpace: 'normal', overflowWrap: 'break-word' }}>
                    {[m.buyer.code, m.buyer.phone, m.buyer.gstNo && `GSTIN ${m.buyer.gstNo}`].filter(Boolean).join(' · ')}
                  </Typography>
                )}
              </Box>
            ),
          },
          { key: 'ref', label: 'Reference', hint: H.reference, sx: { maxWidth: 180 }, render: (m) => <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: m.refNumber ? O2D.body : O2D.faint, whiteSpace: 'normal', overflowWrap: 'break-word' }}>{m.refNumber || '—'}</Typography> },
          ledgerCol.by(),
        ]}
        rows={rows} startIndex={page * limit} loading={isFetching}
        emptyTitle={isError ? 'Could not load the scrap movements.' : 'No scrap movements yet'}
        emptyHint={isError ? (error?.data?.message || 'The server did not answer. Refresh the page to try again.')
          : (activeCount ? 'Change or reset the filters to see more.' : 'Cutting a coil in-house adds its scrap here automatically. Use Scrap In for scrap that arrived some other way.')}
        pagination={{ count: meta.total || 0, page, rowsPerPage: limit, onPageChange: setPage, onRowsPerPageChange: (n) => { setLimit(n); setPage(0); } }}
      />
    </ScrapShell>
  );
};

export default ScrapImsMovements;
