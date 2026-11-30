import { baseApi } from './baseApi';
import { fetchAllPages as fetchAll, rowsOf, pagingOf } from './fetchAllPages';

// The four IMS dashboards (O2D / Purchase Dashboard layout) — one load of each
// module's EXISTING read APIs (GET only, every page), worked out in the browser
// by features/ims-dashboard/imsDashboardModel.js. No new backend API.
//
// The queries listen to the same cache tags every inventory action already
// clears (Stock In / Stock Out / conversion / Production In / Dispatch Out /
// Scrap In / Scrap Out / Stock Correction all invalidate InventoryStock and
// InventoryMovement), so a dashboard refreshes by itself after any of them.

// `pageSize` = the largest page each existing endpoint already accepts, so the
// dashboard needs as few round trips as possible (it used to ask for 200 at a
// time everywhere — 5x more requests than needed on Consumables).
const STOCK_MODULES = {
  ims: { base: '/ims', pageSize: 1000, tags: ['ImsOverview', 'ImsDashboard', 'ImsMovement'] },
  rm: { base: '/rm-ims', pageSize: 200, tags: ['RmOverview', 'RmDashboard', 'RmMovement'] },
  fg: { base: '/fg-ims', pageSize: 500, tags: ['FgOverview', 'FgDashboard', 'FgMovement'] },
};
const SCRAP_PAGE = 500;  // /scrap-ims/overview and /scrap-ims/movements both accept 500
const SHARED_TAGS = ['InventoryStock', 'InventoryMovement'];
// A dashboard you leave stays in memory for 10 minutes, so coming back shows it
// at once (and refreshes quietly behind it) instead of the skeleton again.
// Any Stock In / Out / correction still clears it through the tags above.
const KEEP_FOR = 600;

export const imsDashboardApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    // Consumables & Packaging · Raw Material · Finished Goods: every item (with
    // its stock status, cover, value…) and every stock movement.
    getStockImsBoard: builder.query({
      async queryFn(module, _api, _extra, baseQuery) {
        const m = STOCK_MODULES[module];
        if (!m) return { error: { status: 400, data: { message: `Unknown IMS ${module}` } } };
        const [overview, movements] = await Promise.all([
          baseQuery({ url: `${m.base}/overview` }),
          fetchAll(baseQuery, `${m.base}/movements`, m.pageSize),
        ]);
        if (overview.error) return { error: overview.error };
        if (movements.error) return { error: movements.error };
        return {
          data: {
            module,
            items: rowsOf(overview.data),
            summary: pagingOf(overview.data),
            movements: movements.rows,
            movementsCapped: movements.capped,
            loadedAt: new Date().toISOString(),
          },
        };
      },
      providesTags: (_r, _e, module) => [...SHARED_TAGS, ...(STOCK_MODULES[module]?.tags || [])],
      keepUnusedDataFor: KEEP_FOR,
    }),

    // Scrap: every cut record (batch), the module summary, the scrap stock and
    // every scrap movement (Scrap In / Scrap Out).
    getScrapImsBoard: builder.query({
      async queryFn(_arg, _api, _extra, baseQuery) {
        const [records, dashboard, stock, movements] = await Promise.all([
          fetchAll(baseQuery, '/scrap-ims/overview', SCRAP_PAGE),
          baseQuery({ url: '/scrap-ims/dashboard' }),
          baseQuery({ url: '/scrap-ims/stock' }),
          fetchAll(baseQuery, '/scrap-ims/movements', SCRAP_PAGE),
        ]);
        // The cut records are the dashboard; without them there is nothing to show.
        if (records.error) return { error: records.error };
        // Scrap stock / movements need the Scrap item to be set up (the server
        // answers 503 until it is) — the cuts still show, with the reason.
        const stockError = stock.error || movements.error;
        return {
          data: {
            records: records.rows,
            recordsCapped: records.capped,
            dashboard: dashboard.data?.data || {},
            stock: stock.error ? null : (stock.data?.data || {}),
            movements: movements.error ? [] : movements.rows,
            stockMessage: stockError ? (stockError.data?.message || 'Scrap stock could not be read right now.') : '',
            loadedAt: new Date().toISOString(),
          },
        };
      },
      providesTags: [...SHARED_TAGS, 'ScrapOverview', 'ScrapRecord', 'ScrapDashboard', 'ScrapMovement', 'ScrapStock'],
      keepUnusedDataFor: KEEP_FOR,
    }),
  }),
});

export const { useGetStockImsBoardQuery, useGetScrapImsBoardQuery } = imsDashboardApi;
