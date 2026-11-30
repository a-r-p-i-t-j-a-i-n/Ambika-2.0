// ── KPI strip: the dashboards' tiles in one sideways row ─────────────────────
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { T } from '../dashTheme';

// Tiles sit in one row (no wrap, scrollbar hidden). When they all fit they
// share the width evenly; when they do not, each keeps TILE_W and the row
// scrolls. A small round ‹ / › button floats over an edge (with a soft fade)
// only while there are more tiles that way — nothing shows when all fit.
const TILE_W = 210;
const TILE_GAP = 10;

const arrowSx = (side, show) => ({
  position: 'absolute', top: '50%', [side]: 4, zIndex: 2, transform: 'translateY(-50%)',
  width: 32, height: 32, borderRadius: '50%', bgcolor: '#fff', color: T.heading,
  border: `1px solid ${T.border}`, boxShadow: '0 2px 8px rgba(15,23,42,.14)',
  opacity: show ? 1 : 0, pointerEvents: show ? 'auto' : 'none', transition: 'opacity .15s, background-color .15s',
  '&:hover': { bgcolor: T.brand50 },
  '&:focus-visible': { outline: `2px solid ${T.brand}`, outlineOffset: 2 },
});
const fadeSx = (side, show) => ({
  position: 'absolute', top: 0, bottom: 0, [side]: 0, width: 56, zIndex: 1, pointerEvents: 'none',
  background: `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, ${T.page} 15%, rgba(243,245,249,0))`,
  opacity: show ? 1 : 0, transition: 'opacity .15s',
});

const TileStrip = ({ children }) => {
  const ref = useRef(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMore({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  }, []);
  useEffect(() => {
    measure();
    const el = ref.current;
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(measure) : null;
    if (ro) { ro.observe(el); [...el.children].forEach((c) => ro.observe(c)); }
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure, children]);
  const move = (dir) => ref.current?.scrollBy({ left: dir * (TILE_W + TILE_GAP), behavior: 'smooth' });
  return (
    <Box sx={{ position: 'relative', minWidth: 0 }}>
      <Box sx={fadeSx('left', more.left)} />
      <Box sx={fadeSx('right', more.right)} />
      <ButtonBase aria-label="Scroll tiles left" data-testid="kpi-strip-prev" disabled={!more.left} onClick={() => move(-1)} sx={arrowSx('left', more.left)}>
        <ChevronLeft size={17} />
      </ButtonBase>
      <Box
        ref={ref}
        onScroll={measure}
        data-testid="kpi-strip"
        sx={{
          minWidth: 0, display: 'flex', flexWrap: 'nowrap', gap: `${TILE_GAP}px`, overflowX: 'auto', scrollSnapType: 'x mandatory',
          scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
          '& > *': { flex: `1 0 ${TILE_W}px`, scrollSnapAlign: 'start' },
        }}
      >
        {children}
      </Box>
      <ButtonBase aria-label="Scroll tiles right" data-testid="kpi-strip-next" disabled={!more.right} onClick={() => move(1)} sx={arrowSx('right', more.right)}>
        <ChevronRight size={17} />
      </ButtonBase>
    </Box>
  );
};

export default TileStrip;
