import { baseApi } from './baseApi';
import { fetchAllPages } from './fetchAllPages';

// Overdue card on the Purchase FMS steps — one read of a step's EXISTING list
// API (GET only, every page, pages side by side). No new backend API.
//
// It keeps only the rows that CAN be overdue (step not done, with a planned
// time); which of them are overdue right now is decided in the browser against
// the clock (features/procurement/components/useStepOverdue.js), so a record
// turns overdue on time without downloading the list again. `tag` is the
// list's own cache tag: any action on that step refreshes it, exactly like the
// table.
const PAGE = 1000; // the Purchase lists' own maximum page size (PAGINATION.MAX_LIMIT)

const canBeOverdue = (row) => {
  const t = row?.stepTiming;
  return !!t && !t.done && !!t.plannedAt;
};

export const stepOverdueApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getStepOverdueCandidates: builder.query({
      async queryFn({ url, params = {} }, _api, _extra, baseQuery) {
        const res = await fetchAllPages(baseQuery, url, PAGE, { params });
        if (res.error) return { error: res.error };
        return { data: { rows: res.rows.filter(canBeOverdue), capped: res.capped } };
      },
      providesTags: (_r, _e, arg) => (arg?.tag ? [arg.tag] : []),
    }),
  }),
});

export const { useGetStepOverdueCandidatesQuery } = stepOverdueApi;
