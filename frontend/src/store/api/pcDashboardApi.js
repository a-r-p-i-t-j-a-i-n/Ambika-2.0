import { baseApi } from './baseApi';
import { fetchAllPages, rowsOf } from './fetchAllPages';

// PC Dashboard (Doer Pulse) — one READ-ONLY load of the two task lists that
// already exist (GET only). No new backend API, nothing is written.
//   Purchase FMS: GET /fms-doers/tasks?fmsKey=PURCHASE&status=ALL (every page)
//   O2D:          GET /o2d-fms/fms-tasks?scope=all (same rows as My FMS Tasks:
//                 open steps + those finished in the last 30 days)
//                 GET /o2d-fms/processes?view=list (the Step Board's list) — adds
//                 the O2D steps finished before that, so history is complete
//   Purchase step dates: the SAME lists the Purchase FMS step screens read for
//                 their Planned column / Overdue card (each row carries the
//                 step's own `stepTiming.plannedAt`):
//                   1.2  GET /procurement/indents?fmsStep=QUOTE_COMPARATIVE
//                   1.3  GET /procurement/indents?fmsStep=QUOTATION_APPROVAL
//                   1.5  GET /procurement/follow-ups
//                   1.12 GET /procurement/tally-entries
//                 A Purchase task without its own due date (no lead time set
//                 in Doer Assignment) takes its step's planned time from these,
//                 so Overdue here matches the Purchase FMS screens.
// Each side loads on its own — if one is refused (no permission) the other
// still shows, and the page says which one is missing.
// Listens to the cache tags every FMS / O2D action already clears.

const PAGE = 1000; // max `limit` /fms-doers/tasks accepts

// Purchase step → the list that carries its planned time, and which record the
// FMS task is linked to (same as the backend's stepTiming rules).
const STEP_DATE_SOURCES = [
  { stepKey: 'QUOTE_COMPARATIVE', url: '/procurement/indents', params: { fmsStep: 'QUOTE_COMPARATIVE' }, entityType: 'INDENT', entityId: (r) => r._id },
  { stepKey: 'QUOTATION_APPROVAL', url: '/procurement/indents', params: { fmsStep: 'QUOTATION_APPROVAL' }, entityType: 'INDENT', entityId: (r) => r._id },
  { stepKey: 'MATERIAL_FOLLOWUP', url: '/procurement/follow-ups', params: {}, entityType: 'PO', entityId: (r) => r.poId?._id || r.poId },
  { stepKey: 'TALLY_ENTRY', url: '/procurement/tally-entries', params: {}, entityType: 'VOUCHER', entityId: (r) => r.voucherId?._id || r.voucherId },
];
const stepDates = async (baseQuery) => {
  const lists = await Promise.all(STEP_DATE_SOURCES.map((s) => fetchAllPages(baseQuery, s.url, PAGE, { params: s.params })));
  const out = [];
  lists.forEach((res, i) => {
    if (res.error) return; // no access / failed → those tasks keep their own due date
    const s = STEP_DATE_SOURCES[i];
    res.rows.forEach((r) => {
      const id = s.entityId(r);
      if (!id || !r?.stepTiming?.plannedAt) return;
      out.push({ stepKey: s.stepKey, entityType: s.entityType, entityId: String(id), plannedAt: r.stepTiming.plannedAt, done: !!r.stepTiming.done });
    });
  });
  return out;
};

export const pcDashboardApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getPcDashboardSource: builder.query({
      async queryFn(_arg, _api, _extra, baseQuery) {
        const [pfms, o2d, procs, purchasePlanned] = await Promise.all([
          fetchAllPages(baseQuery, '/fms-doers/tasks', PAGE, { params: { fmsKey: 'PURCHASE', status: 'ALL' } }),
          baseQuery({ url: '/o2d-fms/fms-tasks', params: { scope: 'all' } }),
          fetchAllPages(baseQuery, '/o2d-fms/processes', PAGE, { params: { view: 'list', sort: '-createdAt' } }),
          stepDates(baseQuery).catch(() => []),
        ]);
        if (pfms.error && o2d.error) return { error: pfms.error };
        return {
          data: {
            purchase: pfms.error ? [] : pfms.rows,
            purchasePlanned,
            o2d: o2d.error ? [] : rowsOf(o2d.data),
            // Older O2D history only — the page still works without it.
            o2dProcesses: o2d.error || procs.error ? [] : procs.rows,
            failed: { pfms: !!pfms.error, o2d: !!o2d.error },
            capped: !!pfms.capped,
            loadedAt: Date.now(),
          },
        };
      },
      providesTags: ['FmsTasks', 'O2DMyTasks', 'O2DProcess', 'Indent', 'FollowUp', 'TallyEntry'],
      keepUnusedDataFor: 300,
    }),
  }),
});

export const { useGetPcDashboardSourceQuery } = pcDashboardApi;
