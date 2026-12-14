import React, { Suspense } from 'react';
import { Box, Tabs, Tab } from '@mui/material';
import { Navigate, useSearchParams } from 'react-router-dom';
import { PackageCheck } from 'lucide-react';
import { lazyWithRetry } from '../../../utils/lazyWithRetry';
import PfmsStepSkeleton from '../components/PfmsStepSkeleton';
import { useGetGrnStatsQuery, useGetStepQueueQuery } from '../../../store/api/procurementApi';
import StepQueuePanel from '../components/StepQueuePanel';
import { pfmsStepTabsSx, pfmsUnderStepTabsStyle } from '../pfmsTheme';
import { opensOnQueue, waitingOf, STEP_QUEUES } from '../components/stepQueueView';

const GrnList = lazyWithRetry(() => import('./GrnList'));
const GrnFormDialog = lazyWithRetry(() => import('./GrnFormDialog'));

/**
 * Purchase FMS step 1.08 · GRN. The GRN + QC form receives the material and
 * takes its QC in one place; the QC has its own step too — 1.09 Incoming QC
 * (incoming-qc/QcStep), where the QC records and what awaits QC are listed.
 * This step's former `?view=qc` / `?view=awaiting-qc` links land there.
 *
 * "Awaiting GRN" lists the POs ready for GRN with no GRN yet (Create GRN opens
 * the GRN form for that PO). The GRN list itself also shows them on top (each
 * with Create GRN), so the step opens on it — like Follow-ups.
 */
const VIEWS = ['grn', 'awaiting-grn'];
const MOVED_TO_QC_STEP = { qc: 'records', 'awaiting-qc': 'list' };

const GrnQcStep = () => {
  const [params, setParams] = useSearchParams();
  const { data: grnStats } = useGetGrnStatsQuery();
  const { data: grnQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES.grn.queue, limit: 1 });
  const awaitingGrn = waitingOf(grnQueue);

  const requested = params.get('view');
  const view = VIEWS.includes(requested) ? requested
    // Same open rule as every Purchase FMS step (stepQueueView.js) — and as the hub's step card.
    // The GRN list includes the waiting POs, so they count as its own rows.
    : (opensOnQueue({ waiting: awaitingGrn, ownTotal: grnStats?.data?.total == null ? undefined : grnStats.data.total + (awaitingGrn || 0) }) ? 'awaiting-grn' : 'grn');
  // Always explicit — a bare URL may open on Awaiting GRN (see above).
  const setView = (_e, v) => setParams({ view: v }, { replace: true });
  const count = (n) => (n === undefined ? '' : ` (${n})`);

  if (MOVED_TO_QC_STEP[requested]) return <Navigate to={`/purchase-fms/incoming-qc?view=${MOVED_TO_QC_STEP[requested]}`} replace />;

  return (
    <Box>
      <Box sx={{ px: { xs: 1.5, md: 3 } }}>
        <Tabs value={view} onChange={setView} variant="scrollable" allowScrollButtonsMobile sx={pfmsStepTabsSx}>
          <Tab value="grn" label="GRNs" />
          <Tab value="awaiting-grn" label={`Awaiting GRN${count(awaitingGrn)}`} data-testid="queue-tab-GRN" />
        </Tabs>
      </Box>
      <Box style={pfmsUnderStepTabsStyle}>
        {view === 'awaiting-grn' && (
          <StepQueuePanel queue="GRN" total={awaitingGrn}
            title="Awaiting GRN — Step 1.08"
            subtitle="Released POs whose material is ready for goods receipt (follow-up marked Ready for GRN, PI settled)"
            action={{ label: 'Create GRN', icon: <PackageCheck size={14} />, Dialog: GrnFormDialog, props: (r) => ({ presetPo: r.record }) }}
            // Tick several ready POs → ONE GRN for them (same vendor only — the server refuses mixed vendors).
            bulk={{
              noun: 'PO',
              groupKey: (r) => r.record?.vendorId || r.vendorName,
              groupLabel: (r) => `${r.vendorName || '1 vendor'} · one GRN`,
              lockedHint: 'One GRN is for one vendor — clear the selection to pick another vendor',
              buttonLabel: (n) => `Create GRN for ${n} PO${n === 1 ? '' : 's'}`,
              props: (rows) => (rows.length === 1 ? { presetPo: rows[0].record } : { presetPos: rows.map((r) => r.record) }),
            }}
            gridProps={{ numberHeader: 'PO No', dateHeader: 'Ready On', showDue: true, amountHeader: 'PO Value', emptyText: 'No PO is ready for GRN' }} />
        )}
        {view === 'grn' && (
          <Suspense fallback={<PfmsStepSkeleton />}>
            <GrnList />
          </Suspense>
        )}
      </Box>
    </Box>
  );
};

export default GrnQcStep;
