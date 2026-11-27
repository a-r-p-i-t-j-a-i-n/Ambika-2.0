import { baseApi } from './baseApi';

// The four IMS dashboards (O2D / Purchase Dashboard layout) — one load of each
// module's EXISTING read APIs (GET only, every page), worked out in the browser
// by features/ims-dashboard/imsDashboardModel.js. No new backend API.
//
// The queries listen to the same cache tags every inventory action already
// clears (Stock In / Stock Out / conversion / Production In / Dispatch Out /
// Scrap In / Scrap Out / Stock Correction all invalidate InventoryStock and
// InventoryMovement), so a dashboard refreshes by itself after any of them.

const STOCK_MODULES = {
  ims: { base: '/ims', tags: ['ImsOverview', 'ImsDashboard', 'ImsMovement'] },
  rm: { base: '/rm-ims', tags: ['RmOverview', 'RmDashboard', 'RmMovement'] },
  fg: { base: '/fg-ims', tags: ['FgOverview', 'FgDashboard', 'FgMovement'] },
};
const SHARED_TAGS = ['InventoryStock', 'InventoryMovement'];
const PAGE = 200;       // every module accepts 200 per page
const MAX_PAGES = 50;   // safety stop (10,000 rows)

const rowsOf = (body) => (Array.isArray(body?.data) ? body.data : Array.isArray(body?.data?.rows) ? body.data.rows : []);
const pagingOf = (body) => body?.pagination || body?.meta || body?.data?.pagination || {};

const fetchAll = async (baseQuery, url, params = {}) => {
  const get = (page) => baseQuery({ url, params: { ...params, page, limit: PAGE } });
  const first = await get(1);
  if (first.error) return { error: first.error };
  const rows = [...rowsOf(first.data)];
  const pg = pagingOf(first.data);
  const pages = Math.min(Number(pg.pages || pg.totalPages) || 1, MAX_PAGES);
  for (let p = 2; p <= pages; p += 1) {
    const next = await get(p);
    if (next.error) return { error: next.error };
    rows.push(...rowsOf(next.data));
  }
  return { rows, meta: pg, total: Number(pg.total) || rows.length, capped: (Number(pg.pages || pg.totalPages) || 1) > MAX_PAGES };
};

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
          fetchAll(baseQuery, `${m.base}/movements`),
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
    }),

    // Scrap: every cut record (batch), the module summary, the scrap stock and
    // every scrap movement (Scrap In / Scrap Out).
    getScrapImsBoard: builder.query({
      async queryFn(_arg, _api, _extra, baseQuery) {
        const [records, dashboard, stock, movements] = await Promise.all([
          fetchAll(baseQuery, '/scrap-ims/overview'),
          baseQuery({ url: '/scrap-ims/dashboard' }),
          baseQuery({ url: '/scrap-ims/stock' }),
          fetchAll(baseQuery, '/scrap-ims/movements'),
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
    }),
  }),
});

export const { useGetStockImsBoardQuery, useGetScrapImsBoardQuery } = imsDashboardApi;
