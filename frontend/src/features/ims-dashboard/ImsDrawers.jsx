// ── IMS dashboards: side panels for one item, one day of stock movements and
// one day of coil cuts. Each links straight on to the IMS screen that acts on it.
import React from 'react';
import { Box, Button, Drawer, IconButton, Typography } from '@mui/material';
import { ExternalLink, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { T } from '../o2d-dashboard/dashTheme';
import { fmtDate, fmtDateShort, fmtMoney, fmtNum } from '../o2d-dashboard/format';
import { MOVE_TOKENS, stockToken, txnLabel } from '../ims/imsTheme';
import { dispositionToken, locationToken } from '../scrap-ims/scrapImsMeta';
import { isIn, moveDay, moveQty } from './imsDashboardModel';

const btnSx = { textTransform: 'none', fontWeight: 700, borderRadius: '8px' };

const Panel = ({ open, onClose, title, subtitle, children, footer }) => (
  <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 560 }, bgcolor: T.page } }}>
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, px: 2.5, py: 2, bgcolor: '#fff', borderBottom: `1px solid ${T.border}` }}>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 17, fontWeight: 800, color: T.heading }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 12.5, color: T.text2, mt: 0.25 }}>{subtitle}</Typography>}
      </Box>
      <IconButton size="small" onClick={onClose} aria-label="Close"><X size={18} /></IconButton>
    </Box>
    <Box sx={{ flex: 1, overflowY: 'auto', px: 2.5, py: 2 }}>{children}</Box>
    <Box sx={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 1, px: 2.5, py: 1.5, bgcolor: '#fff', borderTop: `1px solid ${T.border}` }}>
      {footer}
      <Button onClick={onClose} variant="outlined" sx={btnSx}>Close</Button>
    </Box>
  </Drawer>
);

const MiniKpi = ({ label, value, sub, color }) => (
  <Box sx={{ bgcolor: '#fff', border: `1px solid ${T.border}`, borderRadius: '10px', px: 1.25, py: 1, minWidth: 0 }}>
    <Typography sx={{ fontSize: 11, color: T.text2, fontWeight: 600 }}>{label}</Typography>
    <Typography sx={{ fontSize: String(value).length > 10 ? 15 : 18, fontWeight: 800, color: color || T.text, lineHeight: 1.3, whiteSpace: 'nowrap' }}>
      {value}
    </Typography>
    {sub && <Typography sx={{ fontSize: 10.5, color: T.muted }}>{sub}</Typography>}
  </Box>
);

const Heading = ({ children }) => (
  <Typography sx={{ fontSize: 13, fontWeight: 700, color: T.text, mt: 2, mb: 1 }}>{children}</Typography>
);

const Pill = ({ color, bg, children }) => (
  <Box component="span" sx={{ fontSize: 11.5, fontWeight: 700, color, bgcolor: bg, px: 1, py: '3px', borderRadius: '6px', whiteSpace: 'nowrap' }}>
    {children}
  </Box>
);

/** One stock movement line: date, item and what happened, signed quantity. */
const MoveLine = ({ m, showItem, onClick }) => {
  const inn = isIn(m);
  const tok = inn ? MOVE_TOKENS.IN : MOVE_TOKENS.OUT;
  const who = m.performedByName || '';
  const ref = m.refNumber || m.poNumber || m.partyName || m.vendorName || '';
  return (
    <Box
      onClick={onClick}
      sx={{
        display: 'grid', gridTemplateColumns: '58px minmax(0,1fr) auto', gap: 1.25, alignItems: 'center',
        px: 1.25, py: 1, borderRadius: '10px', bgcolor: '#fff', border: `1px solid ${T.border}`,
        cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { bgcolor: T.surface2 } : undefined,
      }}
    >
      <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: T.text2 }}>{fmtDateShort(moveDay(m))}</Typography>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: 13, color: T.text, fontWeight: 600 }}>
          {showItem ? (m.skuName || m.skuCode) : txnLabel(m.txnType)}
        </Typography>
        <Typography noWrap sx={{ fontSize: 11, color: T.muted }}>
          {[showItem ? txnLabel(m.txnType) : null, ref, who ? `by ${who}` : null].filter(Boolean).join(' · ') || '—'}
        </Typography>
      </Box>
      <Pill color={tok.color} bg={tok.bg}>{`${tok.sign}${fmtNum(moveQty(m))} ${m.unit || ''}`.trim()}</Pill>
    </Box>
  );
};

/** One item: its stock position and its latest movements. */
export const ItemDrawer = ({ item, moves, cfg, onClose }) => {
  const navigate = useNavigate();
  if (!item) return <Panel open={false} onClose={onClose} />;
  const tok = stockToken(item.status);
  const unit = item.unit || '';
  const key = String(item.skuId || item.skuCode);
  const own = moves.filter((m) => String(m.skuId || m.skuCode) === key)
    .sort((a, b) => new Date(moveDay(b)) - new Date(moveDay(a)));
  const cover = item.daysCover == null || !Number.isFinite(Number(item.daysCover)) ? '—' : `${fmtNum(item.daysCover)} days`;
  const go = (path) => { onClose(); navigate(path); };
  return (
    <Panel
      open
      onClose={onClose}
      title={item.skuName || item.skuCode}
      subtitle={[item.skuCode, item.category, item.kind && item.kind !== item.category ? item.kind : null].filter(Boolean).join(' · ')}
      footer={(
        <>
          {cfg.itemActions.map((a) => (
            <Button key={a.label} variant="outlined" onClick={() => go(a.path)} sx={btnSx}>{a.label}</Button>
          ))}
          {item.skuId && (
            <Button variant="contained" disableElevation endIcon={<ExternalLink size={14} />} onClick={() => go(`${cfg.base}/item/${item.skuId}`)} sx={btnSx}>
              Open item
            </Button>
          )}
        </>
      )}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
        <Pill color={tok.color} bg={tok.bg}>{tok.label}</Pill>
        <Typography sx={{ fontSize: 12, color: T.text2 }}>{tok.meaning}</Typography>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 1 }}>
        <MiniKpi label="On hand" value={`${fmtNum(item.onHand)} ${unit}`} sub={item.onHandKg ? `${fmtNum(item.onHandKg)} kg` : null} color={tok.color} />
        <MiniKpi label="Cover" value={cover} sub={item.adc != null ? `uses ${fmtNum(item.adc)} ${unit}/day` : (item.add != null ? `sells ${fmtNum(item.add)} ${unit}/day` : null)} />
        <MiniKpi label="Stock value" value={fmtMoney(item.stockValue)} sub={item.rate ? `@ ₹${fmtNum(item.rate)}` : null} />
        <MiniKpi label={cfg.produce ? 'Reorder at (produce)' : 'Reorder point'} value={fmtNum(item.reorderPoint)} sub={item.maxLevel ? `max ${fmtNum(item.maxLevel)}` : null} />
        {cfg.produce ? (
          <>
            <MiniKpi label="In production" value={fmtNum(item.inProduction)} />
            <MiniKpi label="Booked" value={fmtNum(item.booked)} sub="on customer orders" />
          </>
        ) : (
          <>
            <MiniKpi label="In transit" value={fmtNum(item.inTransit)} sub={item.openPoCount ? `${item.openPoCount} open PO` : null} />
            <MiniKpi label="Awaiting QC" value={fmtNum(item.awaitingQc)} />
          </>
        )}
      </Box>
      {Number(item.suggestedOrderQty ?? item.suggestedProduceQty) > 0 && (
        <Typography sx={{ fontSize: 12.5, color: T.text2, mt: 1.25 }}>
          {cfg.produce ? 'Suggested to produce' : 'Suggested to order'}: <b>{fmtNum(item.suggestedOrderQty ?? item.suggestedProduceQty)} {unit}</b>
        </Typography>
      )}
      <Heading>{`Latest movements${own.length ? ` · ${own.length}` : ''}`}</Heading>
      {!own.length && <Typography sx={{ fontSize: 13, color: T.muted }}>No stock movements for this item yet.</Typography>}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        {own.slice(0, 15).map((m) => <MoveLine key={m._id || `${m.movementNumber}-${moveDay(m)}`} m={m} />)}
      </Box>
    </Panel>
  );
};

/** Every stock movement on one calendar day; a line opens that item. */
export const DayMovesDrawer = ({ day, moves, cfg, onOpenItem, onClose }) => {
  const navigate = useNavigate();
  const inn = moves.filter(isIn);
  const out = moves.filter((m) => !isIn(m));
  return (
    <Panel
      open={day != null}
      onClose={onClose}
      title={day != null ? `Stock movements · ${fmtDate(day)}` : ''}
      subtitle={`${moves.length} ${moves.length === 1 ? 'movement' : 'movements'} · ${inn.length} in · ${out.length} out`}
      footer={(
        <Button variant="contained" disableElevation endIcon={<ExternalLink size={14} />} onClick={() => { onClose(); navigate(`${cfg.base}/movements`); }} sx={btnSx}>
          Open Movements
        </Button>
      )}
    >
      {!moves.length && <Typography sx={{ fontSize: 13, color: T.muted }}>No stock moved on this day.</Typography>}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        {moves.map((m) => (
          <MoveLine key={m._id || `${m.movementNumber}-${m.skuId}`} m={m} showItem onClick={() => onOpenItem(m)} />
        ))}
      </Box>
    </Panel>
  );
};

/** Every coil cut on one calendar day; a line opens that cut's record. */
export const DayCutsDrawer = ({ day, records, onClose }) => {
  const navigate = useNavigate();
  const kg = records.reduce((a, r) => a + (Number(r.scrapKg) || 0), 0);
  return (
    <Panel
      open={day != null}
      onClose={onClose}
      title={day != null ? `Coil cuts · ${fmtDate(day)}` : ''}
      subtitle={`${records.length} ${records.length === 1 ? 'cut' : 'cuts'} · ${fmtNum(kg)} kg scrap`}
      footer={(
        <Button variant="contained" disableElevation endIcon={<ExternalLink size={14} />} onClick={() => { onClose(); navigate('/scrap-ims/history'); }} sx={btnSx}>
          Open Cut History
        </Button>
      )}
    >
      {!records.length && <Typography sx={{ fontSize: 13, color: T.muted }}>No coils cut on this day.</Typography>}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        {records.map((r) => {
          const d = dispositionToken(r.disposition);
          const loc = locationToken(r.location);
          return (
            <Box
              key={r._id}
              onClick={() => { onClose(); navigate(`/scrap-ims/record/${r._id}`); }}
              sx={{
                display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 1.25, alignItems: 'center', cursor: 'pointer',
                px: 1.25, py: 1, borderRadius: '10px', bgcolor: '#fff', border: `1px solid ${T.border}`, '&:hover': { bgcolor: T.surface2 },
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: 13, color: T.text, fontWeight: 600 }}>
                  {`${r.coilSkuName || r.coilSkuCode || '—'} · ${r.batchNo || '—'}`}
                </Typography>
                <Typography noWrap sx={{ fontSize: 11, color: T.muted }}>
                  {r.batchStatus === 'UNCUT'
                    ? `${loc.short} · recorded, not cut yet · ${fmtNum(r.coilWeightKg)} kg coil`
                    : `${loc.short} · ${fmtNum(r.scrapKg)} kg scrap · yield ${r.yieldRatioPct ?? '—'}% · ${r.conversionNumber || ''}`}
                </Typography>
              </Box>
              <Pill color={d.color} bg={d.bg}>{d.label}</Pill>
            </Box>
          );
        })}
      </Box>
    </Panel>
  );
};
