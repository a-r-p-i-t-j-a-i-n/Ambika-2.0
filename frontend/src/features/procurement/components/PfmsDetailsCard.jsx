import React from 'react';
import { Box, Paper, Typography } from '@mui/material';
import { PFMS, pfmsCardSx, PFMS_CARD_PALETTE } from '../pfmsTheme';

// Group colours — the Purchase FMS card palette (pfmsTheme.js).
const byName = (n) => PFMS_CARD_PALETTE.find((c) => c.name === n);
const TONES = {
  blue: byName('light blue'),
  green: byName('mint'),
  purple: byName('lavender'),
  teal: byName('light teal'),
  amber: byName('soft yellow'),
  peach: byName('peach'),
  pink: byName('blush pink'),
  aqua: byName('aqua'),
};
const toneOf = (t) => TONES[t] || TONES.blue;

const TILE_LABEL_SX = {
  fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
};

const Tile = ({ tile, tone }) => {
  const c = toneOf(tone);
  const plain = typeof tile.value === 'string' || typeof tile.value === 'number';
  return (
    <Box data-testid={tile.testId} data-group={tone} sx={{
      minWidth: 0, p: '8px 10px', borderRadius: '8px', bgcolor: c.bg, border: `1px solid ${c.border}`,
      gridColumn: tile.wide ? { xs: 'auto', sm: 'span 2' } : 'auto',
    }}>
      <Typography sx={{ ...TILE_LABEL_SX, color: c.ink }} title={typeof tile.label === 'string' ? tile.label : undefined}>{tile.label}</Typography>
      {/* div, not p: some values are chips (block elements) */}
      <Typography component="div" title={plain ? String(tile.value) : undefined} sx={{
        mt: 0.4, fontSize: '0.86rem', fontWeight: 700, color: PFMS.ink, overflowWrap: 'anywhere', wordBreak: 'break-word',
      }}>
        {tile.value === null || tile.value === undefined || tile.value === '' ? '—' : tile.value}
      </Typography>
      {tile.sub ? <Typography variant="caption" sx={{ display: 'block', color: PFMS.sub, fontWeight: 600, mt: 0.1 }}>{tile.sub}</Typography> : null}
    </Box>
  );
};

const Legend = ({ groups }) => (
  <Box data-testid="pfms-details-legend" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
    {groups.map((g) => {
      const c = toneOf(g.tone);
      return (
        <Box key={g.key} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, fontSize: '0.72rem', fontWeight: 700, color: c.ink }}>
          <Box component="span" sx={{ width: 9, height: 9, borderRadius: '3px', bgcolor: c.accent }} />
          {g.label}
        </Box>
      );
    })}
  </Box>
);

/**
 * A part of the details card below the tiles — a table, files, an approval
 * or an action area that used to be its own card. Drawn flat (a divider and
 * a small heading), so the page stays two cards: details + history. A card
 * component placed inside (e.g. MdApprovalCard, FmsDoerCard) loses its own
 * border / padding here, its content and buttons are unchanged.
 */
export const PfmsDetailsSection = ({ icon, title, action, children, testId, id }) => (
  <Box id={id} data-testid={testId} sx={{ mt: 2, pt: 1.75, borderTop: `1px dashed ${PFMS.line}`, minWidth: 0 }}>
    {title || action ? (
      <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 1, mb: 1.25 }}>
        {title ? (
          <Typography sx={{ display: 'flex', alignItems: 'center', gap: 0.75, fontWeight: 800, fontSize: '0.8rem', color: PFMS.ink, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {icon} {title}
          </Typography>
        ) : null}
        {action ? (
          <Box sx={{ ml: { sm: 'auto' }, display: 'flex', gap: 1, flexWrap: 'wrap', '& .MuiButtonBase-root': { width: { xs: '100%', sm: 'auto' } } }}>{action}</Box>
        ) : null}
      </Box>
    ) : null}
    <Box sx={{
      minWidth: 0,
      '& > .MuiPaper-root': { border: 'none', boxShadow: 'none', p: 0, m: 0, bgcolor: 'transparent', borderRadius: 0 },
    }}>
      {children}
    </Box>
  </Box>
);

/**
 * "Indent details"-style card: the record's fields as small coloured tiles,
 * one colour per group (Request / Item / Approval / Vendor …), with a legend.
 *
 *   sections: [{ label?: 'Row 1', groups: [{ key, label, tone, tiles: [{ label, value, sub?, wide?, testId? }] }] }]
 *
 * A section with a label is drawn as its own row (e.g. one per indent item).
 * Groups with no tiles are skipped. `children` render under the tiles (tables
 * that don't fit a tile, e.g. item-wise files).
 */
const PfmsDetailsCard = ({ icon, title, badge, action, sections = [], children, testId = 'pfms-details-card' }) => {
  const legend = [];
  const seen = new Set();
  sections.forEach((s) => s.groups.forEach((g) => {
    if (g.tiles?.length && !seen.has(g.key)) { seen.add(g.key); legend.push(g); }
  }));
  return (
    <Paper elevation={0} data-testid={testId} sx={{ ...pfmsCardSx, p: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap', mb: 1.5 }}>
        <Typography sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 800, fontSize: '0.95rem', color: 'primary.main' }}>
          {icon} {title}
        </Typography>
        {badge ? (
          <Box component="span" sx={{ fontSize: '0.7rem', fontWeight: 800, color: PFMS.sub, bgcolor: PFMS.surfaceAlt, border: `1px solid ${PFMS.line}`, borderRadius: 999, px: 1, py: 0.15 }}>
            {badge}
          </Box>
        ) : null}
        <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Legend groups={legend} />
          {action}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {sections.map((s, si) => {
          const tiles = s.groups.flatMap((g) => (g.tiles || []).map((t, ti) => ({ t, g, k: `${g.key}-${ti}` })));
          if (!tiles.length) return null;
          return (
            <Box key={s.key || si} data-testid={s.testId}>
              {s.label ? (
                <Typography sx={{ ...TILE_LABEL_SX, color: PFMS.sub, mb: 0.75 }}>{s.label}</Typography>
              ) : null}
              {/* dense: a later tile fills the gap a wide tile leaves at a row's
                  end, so the rows stay packed (client request). */}
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gridAutoFlow: 'row dense', gap: 1 }}>
                {tiles.map(({ t, g, k }) => <Tile key={k} tile={t} tone={g.tone} />)}
              </Box>
            </Box>
          );
        })}
      </Box>
      {children}
    </Paper>
  );
};

export default PfmsDetailsCard;
