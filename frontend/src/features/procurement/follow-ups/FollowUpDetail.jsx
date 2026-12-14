import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress,
} from '@mui/material';
import {
  ArrowLeft, CheckCircle2, CalendarClock, PackageCheck, PhoneCall,
  MessageSquare, ExternalLink, ShoppingBag,
} from 'lucide-react';
import { useGetFollowUpByIdQuery } from '../../../store/api/procurementApi';
import { FuStatusChip, FuTypeChip, fmtDate, fmtDelay } from './fuMeta';
import FollowUpDoneDialog from './FollowUpDoneDialog';
import FollowUpReadyForGrnDialog from './FollowUpReadyForGrnDialog';
import NextStepBanner from '../components/NextStepBanner';
import StatusChip from '../components/StatusChip';
import { PFMS, pfmsPageSx } from '../pfmsTheme';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';

// Vertical rhythm between header → details card → history.
const SECTION_GAP = 2;

const FollowUpDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/follow-ups');

  const { data, isLoading } = useGetFollowUpByIdQuery(id);
  const fu = data?.data;

  const [doneOpen, setDoneOpen] = useState(false);
  const [readyOpen, setReadyOpen] = useState(false);
  // Follow-ups are Step 1.05 only.
  const viewStep = usePfmsViewingStep([5, 5], 5);

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!fu) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Follow-up not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/follow-ups')}>Back to list</Button>
      </Box>
    );
  }

  const isPending = fu.followUpStatus === 'PENDING';
  const isRescheduled = fu.followUpStatus === 'RESCHEDULED';
  const isDone = fu.followUpStatus === 'DONE';
  const isActive = isPending || isRescheduled; // still chasing — can record a cycle
  // Ready For GRN requires a confirmed Final Material Date. A follow-up with only
  // a Next Follow-up Date stays active (RESCHEDULED) and cannot move to GRN.
  const canReadyForGrn = isDone && !!fu.finalMaterialDate; // legacy DONE records
  // Step 1.05 is finished once the follow-up is done / ready for GRN.
  const viewDone = isDone || fu.followUpStatus === 'READY_FOR_GRN';

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const goPO = () => fu.poId && navigate(`/procurement/purchase-orders/${fu.poId}`);
  const nextStep = (() => {
    if (fu.followUpStatus === 'READY_FOR_GRN') {
      return { tone: 'success', title: 'Material ready — next: receive goods (GRN)',
        desc: 'Open the Purchase Order to create the Goods Receipt Note. If a PI/advance is required, settle it first; then receive the goods.',
        primary: fu.poId ? { label: 'Open Purchase Order', icon: <ShoppingBag size={16} />, onClick: goPO } : null,
        secondary: { label: 'Go to GRNs', onClick: () => navigate('/purchase-fms/grn') } };
    }
    if (isActive) {
      return { tone: 'info', title: 'Next: record the follow-up & confirm material',
        desc: 'Call/email the vendor and update this follow-up: a next follow-up date keeps chasing, a final material date moves the PO toward GRN.',
        primary: { label: 'Update Follow-up', icon: <CheckCircle2 size={16} />, onClick: () => setDoneOpen(true) } };
    }
    if (canReadyForGrn) {
      return { tone: 'success', title: 'Material confirmed — mark Ready For GRN',
        desc: 'The final material date is set. Mark this follow-up Ready For GRN to enable goods receipt.',
        primary: { label: 'Mark Ready For GRN', icon: <PackageCheck size={16} />, onClick: () => setReadyOpen(true) } };
    }
    if (isDone) {
      return { tone: 'info', title: 'Confirm the final material date',
        desc: 'Record the final material delivery date so this follow-up can proceed to GRN.',
        primary: { label: 'Update Follow-up', icon: <CheckCircle2 size={16} />, onClick: () => setDoneOpen(true) } };
    }
    return null;
  })();

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status pills, the step being viewed, and the same
          actions as before (View PO / Update Follow-up / Mark Ready For GRN). */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<PhoneCall size={20} />}
        title={fu.followUpNumber}
        subject={fu.vendorName}
        step={viewStep}
        chips={(
          <>
            <FuStatusChip status={fu.followUpStatus} />
            <FuTypeChip type={fu.followUpType} />
          </>
        )}
        actions={(fu.poId || isActive || canReadyForGrn) ? (
          <>
            {fu.poId && (
              <Button variant="outlined" startIcon={<ShoppingBag size={16} />}
                onClick={() => navigate(`/procurement/purchase-orders/${fu.poId}`)}>
                View PO
              </Button>
            )}
            {isActive && (
              <Button variant="contained" color="success" startIcon={<CheckCircle2 size={16} />} onClick={() => setDoneOpen(true)}>
                Update Follow-up
              </Button>
            )}
            {canReadyForGrn && <Button variant="contained" startIcon={<PackageCheck size={16} />} onClick={() => setReadyOpen(true)}>Mark Ready For GRN</Button>}
          </>
        ) : null}
      />

      {/* Only two cards (client request): Follow-up details (tiles + the
          communication log) → Activity history (planned / actual / delay of
          Step 1.05 are in its step header). */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<CalendarClock size={18} />}
          title="Follow-up details"
          sections={[{
            key: 'fu',
            groups: [
              {
                key: 'plan', label: 'Plan vs actual', tone: 'blue', tiles: [
                  { label: 'Planned', value: fmtDate(fu.plannedAt) },
                  { label: 'Actual', value: fmtDate(fu.actualAt) },
                  { label: 'Time Delay', value: fu.actualAt
                    ? <StatusChip status="TIME_DELAY" tone={fu.timeDelayMinutes > 0 ? 'amber' : 'green'} label={fmtDelay(fu.timeDelayMinutes)} />
                    : '—' },
                  { label: 'Status Done?', value: fu.statusDone === 'YES' ? 'Yes' : 'No' },
                ],
              },
              {
                key: 'dates', label: 'Material', tone: 'green', tiles: [
                  { label: 'Next Follow-up', value: fmtDate(fu.nextFollowUpDate) },
                  { label: 'Final Material Date', value: fmtDate(fu.finalMaterialDate) },
                  ...(fu.remarks ? [{ label: 'Remarks', value: fu.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
                  { label: 'Vendor', value: fu.vendorName || '—' },
                  { label: 'Phone', value: fu.vendorPhone || '—' },
                  { label: 'Email', value: fu.vendorEmail || '—' },
                  { label: 'Contact Person', value: fu.contactPerson || '—' },
                ],
              },
              {
                key: 'link', label: 'Linkage', tone: 'purple', tiles: [
                  { label: 'PO Number', value: fu.poNumber || '—' },
                  { label: 'Indent Number', value: fu.indentNumber || '—' },
                  { label: 'Performed By', value: fu.performedByName || fu.performedBy?.name || '—' },
                ],
              },
            ],
          }]}
        >
          {fu.formLink ? (
            <Box sx={{ mt: 2 }}>
              <Button size="small" variant="outlined" startIcon={<ExternalLink size={14} />} href={fu.formLink} target="_blank" rel="noopener">
                Form Link
              </Button>
            </Box>
          ) : null}

          {/* Communication log — inside the details card. */}
          <PfmsDetailsSection icon={<MessageSquare size={15} />} title={`Communication Log (${fu.communicationLog?.length || 0})`} testId="fu-communication-log">
            {fu.communicationLog?.length ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {[...fu.communicationLog].reverse().map((c, i) => (
                  <Box key={i} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, p: 1.25, borderRadius: '8px', bgcolor: PFMS.surfaceAlt, border: `1px solid ${PFMS.line}` }}>
                    <FuTypeChip type={c.type} />
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      {/* explicit ink: the app theme paints un-coloured body2 blue, which made messages read as links */}
                      <Typography variant="body2" sx={{ color: PFMS.ink, overflowWrap: 'anywhere' }}>{c.message || '—'}</Typography>
                      <Typography variant="caption" sx={{ color: PFMS.sub }}>{c.byName || '—'} · {fmtDate(c.timestamp)}{c.contactPerson ? ` · spoke to ${c.contactPerson}` : ''}</Typography>
                    </Box>
                  </Box>
                ))}
              </Box>
            ) : (
              <Typography variant="body2" sx={{ color: PFMS.sub }}>No communication recorded yet.</Typography>
            )}
          </PfmsDetailsSection>
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="FOLLOW_UP" entityId={id} record={fu}
          upTo={viewStep} viewDone={viewDone}
          stepMeta={{ 5: { planned: fu.plannedAt, actual: fu.actualAt, delay: fu.actualAt ? fmtDelay(fu.timeDelayMinutes) : '' } }}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      {/* Dialogs */}
      <FollowUpDoneDialog open={doneOpen} followUp={fu} onClose={() => setDoneOpen(false)} />
      <FollowUpReadyForGrnDialog open={readyOpen} followUp={fu} onClose={() => setReadyOpen(false)} />
    </Box>
  );
};

export default FollowUpDetail;
