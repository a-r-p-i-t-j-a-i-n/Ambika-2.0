/**
 * Movement History — one standard look for all four IMS (Consumables & Packaging,
 * Raw Material, Finished Goods, Scrap). Presentation only: every page keeps its
 * own query, filters, paging and Net-by-item logic and hands the rows here.
 *
 *   <LedgerFilterBar count onReset activeCount>…the page's own fields…</LedgerFilterBar>
 *   <MovementLedger title subtitle inCount outCount columns rows … pagination />
 *   <NetByItemLedger rows startIndex onRowClick pagination />
 *   columns come from ledgerColumns.jsx (ledgerCol.date / moveNo / item / …)
 */
import React from 'react';
import {
  Box, Button, Chip, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, Typography,
} from '@mui/material';
const textWrap = { whiteSpace: 'normal', overflowWrap: 'break-word' };
// The ledger table: the IMS table look, with headers allowed onto two lines and
// slightly tighter sides, so every column fits the card on a laptop screen.
const ledgerTableSx = (minWidth) => {
  const base = fluentTableSx(minWidth);
  return {
    ...base,
    '& th, & td': { px: 1.25 },
    '& thead th': { ...base['& thead th'], whiteSpace: 'normal', lineHeight: 1.25, verticalAlign: 'bottom' },
  };
};
import { ArrowDownLeft, ArrowUpRight, History, RotateCcw, Scale } from 'lucide-react';
import dayjs from 'dayjs';
import { EmptyNote, O2D, TableScroll, Th, moveToken, num } from './imsMeta';
import { FLUENT, FLUENT_DEPTH, fluentTableSx } from './imsFluent';

// ── filter bar ──────────────────────────────────────────────────────────────
/** One row of filters; the page passes its own fields. Count + Reset on the right. */
export const LedgerFilterBar = ({ children, count, countLabel = 'movement', activeCount = 0, onReset }) => (
  <Paper elevation={0} sx={{ p: 1, borderRadius: '10px', border: `1px solid ${O2D.line}`, bgcolor: O2D.surface, boxShadow: FLUENT_DEPTH.rest }}>
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      {children}
      <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1 }}>
        {count != null && (
          <Typography sx={{ fontSize: '0.74rem', color: O2D.sub, whiteSpace: 'nowrap' }}>
            <b style={{ color: O2D.ink }}>{num(count)}</b> {countLabel}{count === 1 ? '' : 's'}
          </Typography>
        )}
        {onReset && (
          <Button onClick={onReset} disabled={!activeCount} startIcon={<RotateCcw size={14} />}
            sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.78rem', height: 40, color: O2D.body }}>
            Reset{activeCount ? ` (${activeCount})` : ''}
          </Button>
        )}
      </Box>
    </Stack>
  </Paper>
);

// ── the framed ledger ───────────────────────────────────────────────────────
const pagerSx = (border) => ({
  borderTop: `1px solid ${border}`, bgcolor: FLUENT.blue.bg,
  '& .MuiTablePagination-selectLabel, & .MuiTablePagination-displayedRows': { fontSize: '0.73rem', color: O2D.sub },
});

const Frame = ({ icon, title, subtitle, right, children, testId }) => (
  <Paper elevation={0} data-testid={testId} sx={{
    borderRadius: '12px', overflow: 'hidden', minWidth: 0,
    border: `1px solid ${FLUENT.blue.border}`, bgcolor: O2D.surface, boxShadow: FLUENT_DEPTH.rest,
  }}>
    <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap
      sx={{ px: { xs: 1.5, md: 2 }, py: 1.25, bgcolor: FLUENT.blue.bg, borderBottom: `1px solid ${FLUENT.blue.border}` }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '8px', display: 'grid', placeItems: 'center', bgcolor: '#fff', border: `1px solid ${FLUENT.blue.border}`, color: FLUENT.blue.accent, flexShrink: 0 }}>
        {React.createElement(icon || History, { size: 16 })}
      </Box>
      <Box sx={{ minWidth: 0, mr: 'auto' }}>
        <Typography component="h2" sx={{ fontSize: '0.92rem', fontWeight: 800, color: FLUENT.blue.ink, lineHeight: 1.25 }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: '0.7rem', color: O2D.sub }}>{subtitle}</Typography>}
      </Box>
      {right}
    </Stack>
    {children}
  </Paper>
);

const CountChip = ({ inbound, n }) => {
  const tone = inbound ? FLUENT.teal : FLUENT.orange;
  const Icon = inbound ? ArrowDownLeft : ArrowUpRight;
  return (
    <Chip size="small" icon={<Icon size={12} />} label={`${num(n)} ${inbound ? 'in' : 'out'}`}
      sx={{ height: 24, fontWeight: 700, fontSize: '0.68rem', borderRadius: '999px', bgcolor: tone.tint, color: tone.accent, border: `1px solid ${tone.border}`, '& .MuiChip-icon': { color: tone.accent } }} />
  );
};

export const MovementLedger = ({
  title = 'Stock ledger', subtitle, icon, inCount, outCount, columns, rows, startIndex = 0, loading = false,
  emptyTitle = 'No movements to show', emptyHint, onRowClick, rowKey = (m) => m._id, inboundOf = (m) => m.movementType === 'IN',
  pagination, minWidth = 920, testId, tableTestId,
}) => (
  <Frame title={title} subtitle={subtitle} icon={icon} testId={testId}
    right={(inCount != null || outCount != null) && (
      <Stack direction="row" spacing={1} alignItems="center">
        {inCount != null && <CountChip inbound n={inCount} />}
        {outCount != null && <CountChip inbound={false} n={outCount} />}
      </Stack>
    )}>
    <TableScroll>
      <Table size="small" sx={ledgerTableSx(minWidth)} data-testid={tableTestId}>
        <TableHead>
          <TableRow>
            <TableCell align="center" sx={{ width: 52, whiteSpace: 'nowrap' }}>S.No.</TableCell>
            {columns.map((c) => (
              <TableCell key={c.key} align={c.align} sx={c.width ? { width: c.width } : undefined}>
                {c.hint ? <Th label={c.label} hint={c.hint} /> : c.label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {loading && rows.length === 0 && (
            <TableRow><TableCell colSpan={columns.length + 1} sx={{ border: 0, p: 1.5 }}><Skeleton variant="rounded" height={260} /></TableCell></TableRow>
          )}
          {!loading && rows.length === 0 && (
            <TableRow><TableCell colSpan={columns.length + 1} sx={{ border: 0 }}>
              <EmptyNote icon={icon || History} title={emptyTitle} hint={emptyHint} />
            </TableCell></TableRow>
          )}
          {rows.map((m, i) => (
            <TableRow key={rowKey(m)} hover data-direction={inboundOf(m) ? 'IN' : 'OUT'}
              onClick={onRowClick ? () => onRowClick(m) : undefined}
              sx={{
                cursor: onRowClick ? 'pointer' : 'default',
                '& > td': { verticalAlign: 'middle' },
                '& > td:first-of-type': { boxShadow: `inset 3px 0 0 ${inboundOf(m) ? FLUENT.teal.accent : FLUENT.orange.accent}` },
              }}>
              <TableCell align="center" sx={{ width: 52, fontVariantNumeric: 'tabular-nums', color: O2D.sub }}>{startIndex + i + 1}</TableCell>
              {columns.map((c) => <TableCell key={c.key} align={c.align} sx={c.sx}>{c.render(m)}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
    {pagination && (
      <TablePagination component="div" rowsPerPageOptions={[10, 25, 50, 100]} labelRowsPerPage={pagination.label || 'Movements per page:'}
        count={pagination.count} page={pagination.count ? pagination.page : 0} rowsPerPage={pagination.rowsPerPage}
        onPageChange={(_, p) => pagination.onPageChange(p)}
        onRowsPerPageChange={(e) => pagination.onRowsPerPageChange(parseInt(e.target.value, 10))}
        sx={pagerSx(FLUENT.blue.border)} />
    )}
  </Frame>
);

/** Net change per item — the same table on every IMS. */
export const NetByItemLedger = ({
  rows, startIndex = 0, onRowClick, pagination, hint, onBack, status = null, testId, itemLabel = 'Item', itemHint,
}) => (
  <Frame icon={Scale} title="Net change by item" subtitle={hint}
    right={onBack && (
      <Button size="small" onClick={onBack} sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.74rem', color: O2D.body, bgcolor: '#fff', border: `1px solid ${FLUENT.blue.border}`, borderRadius: '8px', px: 1.25 }}>
        Back to movements
      </Button>
    )}>
    {status}
    {!status && (
      <>
        <TableScroll>
          <Table size="small" sx={ledgerTableSx(760)} data-testid={testId}>
            <TableHead>
              <TableRow>
                <TableCell align="center" sx={{ width: 52, whiteSpace: 'nowrap' }}>S.No.</TableCell>
                <TableCell>{itemHint ? <Th label={itemLabel} hint={itemHint} /> : itemLabel}</TableCell>
                <TableCell align="right">Units in</TableCell>
                <TableCell align="right">Units out</TableCell>
                <TableCell align="right">Net change</TableCell>
                <TableCell align="right">Movements</TableCell>
                <TableCell align="center">Last movement</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 && (
                <TableRow><TableCell colSpan={7} sx={{ border: 0 }}>
                  <EmptyNote icon={Scale} title="No movements match" hint="Widen the period or reset the filters to see the net change by item." />
                </TableCell></TableRow>
              )}
              {rows.slice(pagination ? pagination.page * pagination.rowsPerPage : 0, pagination ? (pagination.page + 1) * pagination.rowsPerPage : undefined).map((r, i) => {
                const t = moveToken(r.net >= 0 ? 'IN' : 'OUT');
                return (
                  <TableRow key={r.key} hover onClick={onRowClick && r.skuId ? () => onRowClick(r) : undefined}
                    sx={{ cursor: onRowClick && r.skuId ? 'pointer' : 'default', '& > td:first-of-type': { boxShadow: `inset 3px 0 0 ${r.net === 0 ? 'transparent' : t.color}` } }}>
                    <TableCell align="center" sx={{ width: 52, fontVariantNumeric: 'tabular-nums', color: O2D.sub }}>{startIndex + i + 1}</TableCell>
                    <TableCell sx={{ minWidth: 190, maxWidth: 300 }}>
                      <Typography sx={{ ...textWrap, fontSize: '0.8rem', fontWeight: 700, color: O2D.ink }}>{r.skuName}</Typography>
                      <Typography sx={{ fontSize: '0.66rem', color: O2D.sub, fontFamily: 'ui-monospace, monospace' }}>{r.skuCode}</Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: moveToken('IN').color, fontWeight: 700 }}>{r.in ? `+${num(r.in)}` : '—'}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: moveToken('OUT').color, fontWeight: 700 }}>{r.out ? `−${num(r.out)}` : '—'}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: r.net === 0 ? O2D.sub : t.color, whiteSpace: 'nowrap' }}>
                      {r.net === 0 ? '0' : `${r.net > 0 ? '+' : '−'}${num(Math.abs(r.net))}`}
                      {r.unit ? <Box component="span" sx={{ ml: 0.4, fontSize: '0.64rem', fontWeight: 600, color: O2D.faint }}>{r.unit}</Box> : null}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: O2D.sub }}>{num(r.count)}</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap', color: O2D.sub }}>{r.last ? dayjs(r.last).format('DD MMM YYYY') : '—'}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableScroll>
        {pagination && (
          <TablePagination component="div" rowsPerPageOptions={[10, 25, 50, 100]} labelRowsPerPage="Items per page:"
            count={rows.length} page={rows.length ? pagination.page : 0} rowsPerPage={pagination.rowsPerPage}
            onPageChange={(_, p) => pagination.onPageChange(p)}
            onRowsPerPageChange={(e) => pagination.onRowsPerPageChange(parseInt(e.target.value, 10))}
            sx={pagerSx(FLUENT.blue.border)} />
        )}
      </>
    )}
  </Frame>
);
