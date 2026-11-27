// ── KPI strip: the dashboards' tiles in one sideways row with ‹ › arrows ────────
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { T } from '../dashTheme';

// KPI strip: tiles in one row (no wrap, scrollbar hidden), ‹ › scroll it by
// one tile; each arrow is disabled at its end. Same strip on mobile.
const TILE_W = 210;
const TILE_GAP = 10;
const arrowSx = {
  flexShrink: 0, width: 30, height: 80, borderRadius: '10px', border: `1px solid ${T.border}`, bgcolor: '#fff', color: T.text,
  '&:hover': { bgcolor: T.surface2 }, '&.Mui-disabled': { opacity: 0.35 },
};
const TileStrip = ({ children }) => {
  const ref = useRef(null);
  const [ends, setEnds] = useState({ start: true, end: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEnds({ start: el.scrollLeft <= 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);
  const move = (dir) => ref.current?.scrollBy({ left: dir * (TILE_W + TILE_GAP), behavior: 'smooth' });
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
      <ButtonBase aria-label="Scroll tiles left" data-testid="kpi-strip-prev" disabled={ends.start} onClick={() => move(-1)} sx={arrowSx}>
        <ChevronLeft size={16} />
      </ButtonBase>
      <Box
        ref={ref}
        onScroll={measure}
        data-testid="kpi-strip"
        sx={{
          flex: 1, minWidth: 0, display: 'flex', flexWrap: 'nowrap', gap: `${TILE_GAP}px`, overflowX: 'auto', scrollSnapType: 'x mandatory',
          scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
          '& > *': { flex: `0 0 ${TILE_W}px`, scrollSnapAlign: 'start' },
        }}
      >
        {children}
      </Box>
      <ButtonBase aria-label="Scroll tiles right" data-testid="kpi-strip-next" disabled={ends.end} onClick={() => move(1)} sx={arrowSx}>
        <ChevronRight size={16} />
      </ButtonBase>
    </Box>
  );
};

export default TileStrip;
