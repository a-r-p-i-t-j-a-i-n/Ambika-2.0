import React from 'react';
import { Box, CircularProgress, Skeleton, Typography } from '@mui/material';

// ─────────────────────────────────────────────────────────────────────────────
// AppLoader
//  new 
// Default fallback for React.Suspense while a route chunk is downloading.
// Renders inside the existing layout (full-height column) so navigation does
// not jump. now 
// ─────────────────────────────────────────────────────────────────────────────

// The brand spinner — the app's boot screen (before anything else exists).
export const BrandSpinner = ({ label = 'Loading workspace…' }) => (
  <Box
    sx={{
      minHeight: '60vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      color: '#1e3e94',
    }}
  >
    <Box
      sx={{
        position: 'relative',
        width: 64,
        height: 64,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <CircularProgress
        size={56}
        thickness={3.5}
        sx={{ color: '#1d4ed8' }}
      />
      <Box
        sx={{
          position: 'absolute',
          width: 24,
          height: 24,
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #3b82f6 0%, #1e3a8a 100%)',
          boxShadow: '0 6px 14px rgba(30,58,138,0.30)',
        }}
      />
    </Box>
    <Typography
      sx={{
        fontSize: '0.85rem',
        fontWeight: 600,
        color: '#475a8a',
        letterSpacing: '0.02em',
      }}
    >
      {label}
    </Typography>
  </Box>
);

// AppLoader — what a page shows while it loads (a route chunk downloading, the
// user's access being read): a skeleton in the shape of a page (title, figure
// cards, filters, table) instead of a spinner, so the screen does not jump when
// the real page arrives. `label` stays readable for screen readers and as a
// small line at the top.
const bone = { bgcolor: '#e9eef6' };
const AppLoader = ({ label = 'Loading workspace…' }) => (
  <Box role="status" aria-busy="true" aria-label={label} data-testid="app-loader"
    sx={{ p: { xs: 1.5, sm: 2 }, display: 'flex', flexDirection: 'column', gap: 1.5, minHeight: '60vh' }}>
    <Typography sx={{ fontSize: '0.72rem', fontWeight: 600, color: '#7a8bb0', letterSpacing: '0.02em' }}>{label}</Typography>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
      <Skeleton animation="wave" variant="rounded" width={34} height={34} sx={{ ...bone, borderRadius: '9px' }} />
      <Box sx={{ flex: 1 }}>
        <Skeleton animation="wave" variant="text" width={220} height={26} sx={bone} />
        <Skeleton animation="wave" variant="text" width={340} height={16} sx={{ ...bone, maxWidth: '80%' }} />
      </Box>
      <Skeleton animation="wave" variant="rounded" width={110} height={34} sx={{ ...bone, borderRadius: '8px', display: { xs: 'none', sm: 'block' } }} />
    </Box>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.25 }}>
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} animation="wave" variant="rounded" height={86} sx={{ ...bone, borderRadius: '12px' }} />)}
    </Box>
    <Skeleton animation="wave" variant="rounded" height={52} sx={{ ...bone, borderRadius: '10px' }} />
    <Box sx={{ border: '1px solid #e3e8ef', borderRadius: '12px', p: 1.5, display: 'flex', flexDirection: 'column', gap: 1, bgcolor: '#fff' }}>
      <Skeleton animation="wave" variant="rounded" height={30} sx={{ ...bone, borderRadius: '6px' }} />
      {Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} animation="wave" variant="rounded" height={36} sx={{ ...bone, borderRadius: '6px', opacity: 1 - i * 0.09 }} />)}
    </Box>
  </Box>
);

// A taller variant used by the initial app shell before MainLayout mounts.
export const AppBootLoader = () => (
  <Box
    sx={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'linear-gradient(135deg, #eef3fc 0%, #f5f8ff 100%)',
    }}
  >
    <BrandSpinner label="Starting AGL ERP…" />
  </Box>
);

export default AppLoader;
