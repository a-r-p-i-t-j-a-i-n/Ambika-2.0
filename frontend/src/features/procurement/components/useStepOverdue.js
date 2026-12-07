import { useEffect, useMemo, useState } from 'react';
import { useGetStepOverdueCandidatesQuery } from '../../../store/api/stepOverdueApi';
import { isStepOverdue } from './stepTimingColumns';

const TICK_MS = 60000;

/**
 * A step's Overdue records — the rows its table marks red "Overdue" (step not
 * done, planned time passed), over the WHOLE list, not just the page on screen.
 *
 *   const od = useStepOverdue({ url: '/procurement/indents', tag: 'Indent' });
 *   <OverdueKpiCard od={od} onToggle={…} />            // the card (count + filter)
 *   rows={od.active ? od.pageRows(paginationModel) : rows}
 *   rowCount={od.active ? od.total : serverTotal}
 *
 * `params` = fixed filters of that list (e.g. the quotation step). Most overdue
 * first. Re-checked against the clock every minute; refreshed after any action
 * on the step (the list's own cache tag).
 */
export const useStepOverdue = ({ url, params, tag, skip = false }) => {
  const [active, setActive] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const { data, isFetching, isError } = useGetStepOverdueCandidatesQuery(
    { url, params, tag },
    { skip, refetchOnMountOrArgChange: 60 },
  );

  const rows = useMemo(() => (data?.rows || [])
    .filter((r) => isStepOverdue(r, now))
    .sort((a, b) => new Date(a.stepTiming.plannedAt) - new Date(b.stepTiming.plannedAt)), [data, now]);

  return {
    active,
    rows,
    total: rows.length,
    // undefined while the first read is on its way, so the card shows its loader / 0.
    count: data ? rows.length : undefined,
    isFetching,
    isError,
    toggle: () => setActive((a) => !a),
    clear: () => setActive(false),
    pageRows: (pm) => rows.slice(pm.page * pm.pageSize, (pm.page + 1) * pm.pageSize),
  };
};

export default useStepOverdue;
