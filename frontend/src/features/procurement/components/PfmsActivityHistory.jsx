import React, { useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { Box, ButtonBase, Collapse, Paper, Typography } from '@mui/material';
import { History, CheckCircle2, Clock3, MinusCircle, ChevronDown } from 'lucide-react';
import { useGetFmsTasksByEntityQuery } from '../../../store/api/fmsDoerApi';
import { PFMS, pfmsCardSx } from '../pfmsTheme';
import { PFMS_PHASES, buildHistory, groupHistory, phaseOf, stepCode, stepName, recordRef } from './pfmsDetailModel';
import { usePfmsChain } from './usePfmsChain';

const fmtDateTime = (d) => (d
  ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—');
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const DOT = { good: '#16a34a', bad: '#e11d48', info: '#4f46e5' };
const TO_COLOR = { good: '#15803d', bad: '#be123c', info: '#1d4ed8' };
const STATUS = {
  done: { label: 'Done', fg: '#15803d', bg: '#dcfce7', Icon: CheckCircle2 },
  current: { label: 'In progress', fg: '#b45309', bg: '#fef3c7', Icon: Clock3 },
  none: { label: 'No record', fg: '#64748b', bg: '#eef2f7', Icon: MinusCircle },
};

const StepBadge = ({ step }) => {
  const p = phaseOf(step);
  if (!step || !p) return null;
  return (
    <Box component="span" data-testid="history-step" sx={{
      fontSize: '0.68rem', fontWeight: 800, color: p.color, bgcolor: p.bg, border: `1px solid ${p.border}`,
      borderRadius: '6px', px: 0.75, py: 0.1, lineHeight: 1.5, flexShrink: 0, fontVariantNumeric: 'tabular-nums',
    }}>
      {stepCode(step)}
    </Box>
  );
};

const PhaseLegend = () => (
  <Box data-testid="history-phase-legend" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
    {PFMS_PHASES.map((p) => (
      <Box key={p.key} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, fontSize: '0.72rem', fontWeight: 700, color: PFMS.sub }}>
        <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: p.color }} />
        {p.label}
      </Box>
    ))}
  </Box>
);

const Entry = ({ h, last }) => (
  <Box data-testid="history-entry" data-step={h.step || ''} sx={{
    position: 'relative', pl: 2.5, pb: last ? 0 : 1.5,
    '&::before': last ? {} : { content: '""', position: 'absolute', left: 4, top: 14, bottom: 0, width: 2, bgcolor: PFMS.lineSoft },
  }}>
    <Box sx={{ position: 'absolute', left: 0, top: 5, width: 10, height: 10, borderRadius: '50%', bgcolor: DOT[h.tone] || DOT.info, boxShadow: '0 0 0 3px #fff' }} />
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <Typography sx={{ fontWeight: 800, fontSize: '0.84rem', color: PFMS.ink }}>{h.title}</Typography>
      {h.ref ? (
        <Box component="span" sx={{ fontSize: '0.68rem', fontWeight: 700, color: PFMS.sub, bgcolor: PFMS.surfaceAlt, border: `1px solid ${PFMS.line}`, borderRadius: '6px', px: 0.6 }}>
          {h.ref}
        </Box>
      ) : null}
      <Typography component="span" sx={{ ml: 'auto', fontSize: '0.7rem', color: PFMS.faint, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {fmtDateTime(h.at)}
      </Typography>
    </Box>
    {h.actor ? (
      <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: '#475569', mt: 0.1 }}>@{h.actor}</Typography>
    ) : null}
    {h.transition ? (
      <Typography sx={{ fontSize: '0.75rem', color: PFMS.faint, mt: 0.2 }}>
        Transitioned from <Box component="b" sx={{ color: PFMS.sub }}>{h.transition[0]}</Box> to{' '}
        <Box component="b" sx={{ color: TO_COLOR[h.tone] || TO_COLOR.info, textTransform: 'uppercase' }}>{h.transition[1]}</Box>
        {h.desc ? <> · {h.desc}</> : null}
      </Typography>
    ) : h.desc ? (
      <Typography sx={{ fontSize: '0.77rem', color: PFMS.sub, mt: 0.2, overflowWrap: 'anywhere' }}>{h.desc}</Typography>
    ) : null}
  </Box>
);

const StepGroup = ({ g, viewing }) => {
  const st = STATUS[g.status] || STATUS.none;
  const p = phaseOf(g.step);
  const timing = [
    g.planned ? `Planned ${fmtDate(g.planned)}` : '',
    g.actual ? `Actual ${fmtDate(g.actual)}` : '',
    g.delay || '',
  ].filter(Boolean).join(' · ');
  return (
    <Box data-testid="history-step-group" data-step={g.step} data-status={g.status} sx={{
      border: `1px solid ${viewing ? p?.border || PFMS.line : PFMS.line}`, borderLeft: `4px solid ${p?.color || PFMS.line}`,
      borderRadius: '8px', bgcolor: viewing ? p?.bg || PFMS.surface : PFMS.surface, p: 1.25,
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <StepBadge step={g.step} />
        <Typography sx={{ fontWeight: 800, fontSize: '0.88rem', color: PFMS.ink }}>{stepName(g.step)}</Typography>
        <Box component="span" data-testid="history-step-status" sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.4, fontSize: '0.7rem', fontWeight: 800,
          color: st.fg, bgcolor: st.bg, borderRadius: 999, px: 0.9, py: 0.15,
        }}>
          <st.Icon size={12} /> {st.label}
        </Box>
        {viewing ? (
          <Box component="span" sx={{ fontSize: '0.68rem', fontWeight: 800, color: '#1d4ed8' }}>· viewing</Box>
        ) : null}
        <Typography component="span" sx={{ ml: 'auto', fontSize: '0.72rem', color: PFMS.sub, fontWeight: 600 }}>
          {g.status === 'done' && g.doneBy ? `by ${g.doneBy}${g.doneAt ? ` · ${fmtDateTime(g.doneAt)}` : ''}` : ''}
        </Typography>
      </Box>
      {timing ? (
        <Typography data-testid="history-step-timing" sx={{ fontSize: '0.74rem', color: PFMS.sub, fontWeight: 600, mt: 0.4 }}>{timing}</Typography>
      ) : null}
      {g.entries.length ? (
        <Box sx={{ mt: 1.1 }}>
          {g.entries.map((h, i) => <Entry key={h.key} h={h} last={i === g.entries.length - 1} />)}
        </Box>
      ) : (
        <Typography sx={{ fontSize: '0.76rem', color: PFMS.faint, mt: 0.5 }}>
          {g.status === 'current' ? 'Nothing recorded for this step yet.' : 'Nothing recorded for this step.'}
        </Typography>
      )}
    </Box>
  );
};

/**
 * "Activity history" of a Purchase FMS detail page: Step 1.01 up to the
 * viewed step — never later steps — one block per step with its status
 * (Done / In progress / No record), who finished it and when, planned vs
 * actual, and what happened (activity log + FMS doer tasks).
 *
 * Built from data that already exists: this record's activity log and FMS
 * tasks (live), plus the records behind it (indent, PO, follow-ups, PI, GRN,
 * QC, invoice, voucher — usePfmsChain, read-only GETs).
 *
 *   entityType      — INDENT / PO / FOLLOW_UP / PI / GRN / QC / INVOICE / VOUCHER / TALLY_ENTRY / FINAL_PAYMENT
 *   taskEntityType  — FMS task entity type of this record (if it has tasks)
 *   record          — the page's record (its links lead to the records behind it)
 *   upTo            — the viewed step number
 *   viewDone        — optional: whether the viewed step is finished
 *   stepMeta        — optional: { [step]: { planned, actual, delay } }
 */
const PfmsActivityHistory = ({ entityType, taskEntityType, entityId, record, timeline, upTo, viewDone, stepMeta }) => {
  const me = useSelector((s) => s.auth?.user || null);
  const { data } = useGetFmsTasksByEntityQuery(
    { entityType: taskEntityType, entityId },
    { skip: !taskEntityType || !entityId },
  );
  const chain = usePfmsChain({ entityType, record, upTo });

  const ownTasks = useMemo(() => [...(data?.data?.open || []), ...(data?.data?.history || [])], [data]);
  const ownTimeline = timeline || record?.activityTimeline;
  const history = useMemo(() => buildHistory({
    sources: [
      ...chain.sources,
      { entityType, ref: chain.sources.length ? recordRef(record, entityType) : '', record, timeline: ownTimeline, tasks: ownTasks },
    ],
    me,
  }), [chain.sources, entityType, record, ownTimeline, ownTasks, me]);
  const { groups, doneCount, activityCount } = useMemo(
    () => groupHistory(history, upTo, { viewDone, stepMeta }),
    [history, upTo, viewDone, stepMeta],
  );
  // Latest first (client request): the viewed step on top, then the earlier
  // steps newest → oldest, folded behind an arrow until opened.
  const current = groups.find((g) => g.step === upTo);
  const earlier = groups.filter((g) => g.step < upTo).reverse();
  const [showEarlier, setShowEarlier] = useState(false);
  const earlierDone = earlier.filter((g) => g.status === 'done').length;

  return (
    <Paper elevation={0} data-testid="pfms-activity-history" sx={{ ...pfmsCardSx, p: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap', mb: 0.5 }}>
        <Typography sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 800, fontSize: '0.95rem', color: 'primary.main' }}>
          <History size={18} /> Activity history
        </Typography>
        <Box component="span" data-testid="history-upto" sx={{ fontSize: '0.7rem', fontWeight: 800, color: '#1d4ed8', bgcolor: '#e8f0fe', borderRadius: 999, px: 1, py: 0.15 }}>
          Up to Step {stepCode(upTo)}
        </Box>
        <Box sx={{ ml: 'auto' }}><PhaseLegend /></Box>
      </Box>
      <Typography data-testid="history-summary" sx={{ fontSize: '0.76rem', fontWeight: 600, color: PFMS.sub, mb: 1.5 }}>
        Up to step {stepCode(upTo)} · {doneCount} of {groups.length} {groups.length === 1 ? 'step' : 'steps'} done · {activityCount} {activityCount === 1 ? 'activity' : 'activities'}
        {chain.loading ? ' · loading earlier steps…' : ''}
      </Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {current ? <StepGroup key={current.step} g={current} viewing /> : null}
        {earlier.length ? (
          <>
            <ButtonBase
              onClick={() => setShowEarlier((v) => !v)}
              aria-expanded={showEarlier}
              data-testid="history-earlier-toggle"
              sx={{
                justifyContent: 'flex-start', gap: 1, px: 1.5, py: 1, borderRadius: '10px', width: '100%',
                border: `1px dashed ${PFMS.line}`, color: PFMS.sub, fontSize: '0.8rem', fontWeight: 700,
                '&:hover': { bgcolor: '#f5f8ff', color: '#1d4ed8' },
              }}
            >
              <Box component="span" sx={{ display: 'inline-flex', transition: 'transform .2s', transform: showEarlier ? 'rotate(180deg)' : 'none' }}>
                <ChevronDown size={16} />
              </Box>
              {showEarlier ? 'Hide' : 'Show'} earlier steps · {stepCode(earlier[0].step)}{earlier.length > 1 ? ` – ${stepCode(earlier[earlier.length - 1].step)}` : ''}
              <Box component="span" sx={{ ml: 'auto', fontWeight: 600 }}>{earlierDone} of {earlier.length} done</Box>
            </ButtonBase>
            <Collapse in={showEarlier} unmountOnExit>
              <Box data-testid="history-earlier" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {earlier.map((g) => <StepGroup key={g.step} g={g} viewing={false} />)}
              </Box>
            </Collapse>
          </>
        ) : null}
      </Box>
    </Paper>
  );
};

export default PfmsActivityHistory;
