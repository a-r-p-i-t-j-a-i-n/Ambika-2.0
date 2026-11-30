// ── Dashboard loading skeleton: the O2D / Purchase / IMS dashboard's own shape
// (KPI strip · two analysis panels · Quick Overview + calendar · table), shown
// while its data loads, so the page does not jump when the figures arrive.
import React from 'react';
import { Box, Paper, Skeleton } from '@mui/material';
import { T, WIDE } from '../dashTheme';

const card = { bgcolor: T.surface, border: `1px solid ${T.border}`, borderRadius: '12px', p: 1.5, display: 'flex', flexDirection: 'column', gap: 1.25, minWidth: 0, boxShadow: 'none' };
const Bone = (props) => <Skeleton animation="wave" {...props} sx={{ bgcolor: T.surface3, ...props.sx }} />;

const CardHead = ({ controls = 2 }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
    <Bone variant="text" width={150} height={22} sx={{ mr: 'auto' }} />
    {Array.from({ length: controls }).map((_, i) => <Bone key={i} variant="rounded" width={96} height={28} sx={{ borderRadius: '7px' }} />)}
    <Bone variant="rounded" width={26} height={26} sx={{ borderRadius: '6px' }} />
  </Box>
);

const DashSkeleton = ({ tiles = 6, label = 'Loading dashboard' }) => (
  <Box role="status" aria-label={label} aria-busy="true" data-testid="dash-skeleton" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
    {/* KPI strip */}
    <Box sx={{ display: 'flex', gap: '10px', overflow: 'hidden' }}>
      {Array.from({ length: tiles }).map((_, i) => (
        <Paper key={i} sx={{ ...card, flex: '1 0 190px', height: 80, flexDirection: 'row', alignItems: 'center', gap: 1.5, p: 1.5 }}>
          <Bone variant="circular" width={30} height={30} />
          <Box sx={{ flex: 1 }}>
            <Bone variant="text" width="55%" height={26} />
            <Bone variant="text" width="80%" height={16} />
          </Box>
        </Paper>
      ))}
    </Box>
    {/* Health donut | analysis bars */}
    <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.6fr)' } }}>
      <Paper sx={card}>
        <CardHead controls={0} />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5, alignItems: 'center' }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {[0, 1, 2, 3].map((i) => <Bone key={i} variant="rounded" height={40} sx={{ borderRadius: '10px' }} />)}
          </Box>
          <Box sx={{ display: 'grid', placeItems: 'center' }}><Bone variant="circular" width={170} height={170} /></Box>
        </Box>
        <Bone variant="rounded" height={72} sx={{ borderRadius: '12px' }} />
      </Paper>
      <Paper sx={card}>
        <CardHead controls={3} />
        <Box sx={{ height: 300, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 2, px: 2 }}>
          {[92, 74, 58, 52, 44, 38, 22, 16].map((h, i) => (
            <Bone key={i} variant="rounded" width="9%" height={`${h}%`} sx={{ borderRadius: '10px 10px 4px 4px', maxWidth: 70 }} />
          ))}
        </Box>
      </Paper>
    </Box>
    {/* Quick Overview | calendar */}
    <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr', [WIDE]: { gridTemplateColumns: '1fr 1fr' } }}>
      <Paper sx={card}>
        <CardHead controls={0} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.75 }}>
          {[0, 1, 2, 3].map((i) => <Bone key={i} variant="rounded" height={52} sx={{ borderRadius: '12px' }} />)}
        </Box>
        {[0, 1, 2, 3, 4].map((i) => (
          <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Bone variant="text" width={46} />
            <Bone variant="circular" width={24} height={24} />
            <Box sx={{ flex: 1 }}><Bone variant="text" width="70%" /><Bone variant="text" width="45%" height={14} /></Box>
          </Box>
        ))}
      </Paper>
      <Paper sx={card}>
        <CardHead controls={1} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
          {Array.from({ length: 35 }).map((_, i) => <Bone key={i} variant="rounded" height={52} sx={{ borderRadius: '8px' }} />)}
        </Box>
      </Paper>
    </Box>
    {/* Table */}
    <Paper sx={card}>
      <CardHead controls={2} />
      <Bone variant="rounded" height={36} sx={{ borderRadius: '8px', maxWidth: 360 }} />
      {Array.from({ length: 6 }).map((_, i) => <Bone key={i} variant="rounded" height={34} sx={{ borderRadius: '6px' }} />)}
    </Paper>
  </Box>
);

export default DashSkeleton;
