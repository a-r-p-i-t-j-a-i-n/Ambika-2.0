import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Chip,
} from '@mui/material';
import {
  ArrowLeft, Pencil, CheckCircle2, Ban, FileSpreadsheet, Building2,
  Banknote, ListChecks, X, Check,
} from 'lucide-react';
import { alpha } from '@mui/material/styles';
import { useSnackbar } from 'notistack';
import {
  useGetTallyEntryByIdQuery,
  useCancelTallyEntryMutation,
  useGetVoucherByIdQuery,
} from '../../../store/api/procurementApi';
import { TallyStatusChip, CHECKLIST_ITEMS, CHECKLIST_TOTAL, checklistProgress, fmtDate } from './tallyMeta';
import TallyEntryFormDialog from './TallyEntryFormDialog';
import TallyEntryCompleteDialog from './TallyEntryCompleteDialog';
import NextStepBanner from '../components/NextStepBanner';
import { pfmsPageSx } from '../pfmsTheme';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';

const SECTION_GAP = 2;

const TallyEntryDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useSmartBack('/purchase-fms/tally-entries');
  const { enqueueSnackbar } = useSnackbar();
  const { data, isLoading } = useGetTallyEntryByIdQuery(id);
  const t = data?.data;

  const [formOpen, setFormOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [cancelEntry, { isLoading: cancelling }] = useCancelTallyEntryMutation();

  // Final Payment is only ever created from the Voucher page (VoucherPanel),
  // so "next" here always points there — with the live balance if we can get
  // it (the tally entry itself doesn't carry the voucher's balanceAmount).
  const isTallyCompleted = t?.tallyEntryStatus === 'COMPLETED';
  const { data: voucherRes } = useGetVoucherByIdQuery(t?.voucherId, { skip: !isTallyCompleted || !t?.voucherId });
  // Step 1.12 — the only step this page shows.
  const viewStep = usePfmsViewingStep([12, 12], 12);

  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!t) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Tally entry not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/tally-entries')}>Back to list</Button>
      </Box>
    );
  }

  const isPending = t.tallyEntryStatus === 'PENDING';
  const done = checklistProgress(t.checklist);

  const handleCancel = async () => {
    try { await cancelEntry({ id: t._id }).unwrap(); enqueueSnackbar('Tally entry cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // ── "What's next?" — single, obvious call-to-action for the current stage. ──
  const voucher = voucherRes?.data || null;
  const nextStep = (() => {
    if (t.tallyEntryStatus !== 'COMPLETED' || !t.voucherId) return null;
    if (voucher && Number(voucher.balanceAmount) <= 0) {
      return { tone: 'success', title: 'Workflow complete — voucher fully settled',
        desc: 'No further payment is due for this voucher.',
        primary: { label: 'View Voucher', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${t.voucherId}`) } };
    }
    return { tone: 'success', title: 'Tally entry complete — next: record the Final Payment (Step 1.13)',
      desc: 'Final Payment is recorded on the voucher — open it to make the payment.',
      primary: { label: 'Go to Voucher — Make Payment', icon: <Banknote size={16} />, onClick: () => navigate(`/procurement/vouchers/${t.voucherId}`) } };
  })();

  return (
    <Box sx={{ ...pfmsPageSx, p: { xs: 1.5, md: 2.5 } }}>
      {/* Header — number, status pills, the step being viewed, and the actions. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<FileSpreadsheet size={20} />}
        title={t.entryNumber}
        subject={t.vendorName}
        step={viewStep}
        chips={(
          <>
            <TallyStatusChip status={t.tallyEntryStatus} />
            <Chip size="small" variant="outlined" label={`Done in Tally: ${t.statusDone}`} sx={{ fontWeight: 700 }} color={t.statusDone === 'YES' ? 'success' : 'warning'} />
          </>
        )}
        actions={(
          <>
            {t.voucherId && <Button variant="outlined" startIcon={<Banknote size={16} />} onClick={() => navigate(`/procurement/vouchers/${t.voucherId}`)}>View Voucher</Button>}
            {isPending && <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            {isPending && <Button variant="outlined" color="error" startIcon={<Ban size={16} />} onClick={handleCancel} disabled={cancelling}>Cancel</Button>}
            {isPending && <Button variant="contained" color="success" startIcon={<CheckCircle2 size={16} />} onClick={() => setCompleteOpen(true)}>Complete</Button>}
          </>
        )}
      />

      {/* Two cards only: this step's details (tiles + checklist) → history. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<Building2 size={18} />}
          title="Tally entry details"
          sections={[{
            key: 'tally',
            groups: [
              {
                key: 'linkage', label: 'Linkage', tone: 'blue', tiles: [
                  { label: 'Vendor', value: t.vendorName || '—' },
                  { label: 'Voucher', value: t.voucherNumber || '—' },
                  { label: 'Invoice', value: t.invoiceNumber || '—' },
                  // Direct Purchase / expense vouchers have no PO — no empty reference.
                  ...(t.poNumber ? [{ label: 'PO', value: t.poNumber }] : []),
                ],
              },
              {
                key: 'timing', label: 'Timing', tone: 'amber', tiles: [
                  { label: 'Planned', value: fmtDate(t.plannedAt) },
                  { label: 'Actual', value: fmtDate(t.actualAt) },
                ],
              },
              {
                key: 'tally', label: 'Tally', tone: 'green', tiles: [
                  { label: 'Tally Voucher No', value: t.tallyVoucherNumber || '—' },
                  { label: 'Tally Ledger', value: t.tallyLedgerName || '—' },
                  { label: 'Performed By', value: t.performedByName || '—' },
                  ...(t.stepName ? [{ label: 'Step', value: t.stepName }] : []),
                  ...(t.remarks ? [{ label: 'Remarks', value: t.remarks, wide: true }] : []),
                ],
              },
            ],
          }]}
        >
          <PfmsDetailsSection icon={<ListChecks size={16} />} title={`Invoice Checklist — ${done}/${CHECKLIST_TOTAL}`}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {CHECKLIST_ITEMS.map((i) => {
                const ok = !!t.checklist?.[i.key];
                return (
                  <Box key={i.key} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1, borderRadius: '8px', bgcolor: ok ? alpha('#16a34a', 0.06) : alpha('#94a3b8', 0.06) }}>
                    <Box sx={{ width: 22, height: 22, borderRadius: '6px', display: 'grid', placeItems: 'center', bgcolor: ok ? '#16a34a' : '#cbd5e1', color: '#fff' }}>
                      {ok ? <Check size={14} /> : <X size={14} />}
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: ok ? 600 : 500, color: ok ? 'text.primary' : 'text.secondary' }}>{i.label}</Typography>
                  </Box>
                );
              })}
            </Box>
          </PfmsDetailsSection>
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="TALLY_ENTRY" entityId={t._id} record={t}
          upTo={viewStep} viewDone={t.tallyEntryStatus === 'COMPLETED'}
          stepMeta={{ 12: { planned: t.plannedAt, actual: t.actualAt } }}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextStep} />

      <TallyEntryFormDialog open={formOpen} entry={t} onClose={() => setFormOpen(false)} />
      <TallyEntryCompleteDialog open={completeOpen} entry={t} onClose={() => setCompleteOpen(false)} />
    </Box>
  );
};

export default TallyEntryDetail;
