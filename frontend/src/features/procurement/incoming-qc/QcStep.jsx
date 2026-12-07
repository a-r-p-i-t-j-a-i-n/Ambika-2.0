import React, { Suspense } from 'react';
import { Box, Tabs, Tab } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { lazyWithRetry } from '../../../utils/lazyWithRetry';
import PfmsStepSkeleton from '../components/PfmsStepSkeleton';
import { pfmsStepTabsSx, pfmsUnderStepTabsStyle } from '../pfmsTheme';

const QcByPoList = lazyWithRetry(() => import('./QcByPoList'));
const IncomingQCList = lazyWithRetry(() => import('./IncomingQCList'));

/**
 * Purchase FMS step 1.09 · Incoming QC. Opens on the simple per-PO list (what
 * waits for QC, then the QCs done — Do QC / Edit QC open the GRN + QC form).
 * "All QC Records" is the full QC register (cancel / delete, report PDFs and
 * internal-service QCs). `?view=records` deep-links to it.
 */
const VIEWS = ['list', 'records'];

const QcStep = () => {
  const [params, setParams] = useSearchParams();
  const requested = params.get('view');
  const view = VIEWS.includes(requested) ? requested : 'list';
  const setView = (_e, v) => setParams({ view: v }, { replace: true });
  return (
    <Box>
      <Box sx={{ px: { xs: 1.5, md: 3 } }}>
        <Tabs value={view} onChange={setView} variant="scrollable" allowScrollButtonsMobile sx={pfmsStepTabsSx}>
          <Tab value="list" label="QC by PO" data-testid="qc-step-tab-list" />
          <Tab value="records" label="All QC Records" data-testid="qc-step-tab-records" />
        </Tabs>
      </Box>
      <Box style={pfmsUnderStepTabsStyle}>
        <Suspense key={view} fallback={<PfmsStepSkeleton />}>
          {view === 'records' ? <IncomingQCList /> : <QcByPoList />}
        </Suspense>
      </Box>
    </Box>
  );
};

export default QcStep;
