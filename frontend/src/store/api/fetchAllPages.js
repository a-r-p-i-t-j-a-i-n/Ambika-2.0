// Read every page of an existing paged GET endpoint, as fast as the network
// allows. Used by the IMS dashboards (store/api/imsDashboardApi.js).
//
// Page 1 tells how many pages there are; the rest are then fetched side by side
// (`parallel` at a time) instead of one after another, and put back in page
// order, so the rows come out exactly as a one-by-one read would give them.

export const MAX_ROWS = 10000; // safety stop
export const PARALLEL = 4;     // pages in flight at once after the first

export const rowsOf = (body) => (Array.isArray(body?.data) ? body.data : Array.isArray(body?.data?.rows) ? body.data.rows : []);
export const pagingOf = (body) => body?.pagination || body?.meta || body?.data?.pagination || {};

export const fetchAllPages = async (baseQuery, url, pageSize, { params = {}, parallel = PARALLEL, maxRows = MAX_ROWS } = {}) => {
  const get = (page) => baseQuery({ url, params: { ...params, page, limit: pageSize } });
  const first = await get(1);
  if (first.error) return { error: first.error };
  const pg = pagingOf(first.data);
  const totalPages = Number(pg.pages || pg.totalPages) || 1;
  const pages = Math.min(totalPages, Math.ceil(maxRows / pageSize));
  const rest = new Array(Math.max(pages - 1, 0));
  let next = 2;
  let error = null;
  const worker = async () => {
    while (!error && next <= pages) {
      const p = next; next += 1;
      const res = await get(p);
      if (res.error) { error = res.error; return; }
      rest[p - 2] = rowsOf(res.data);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, rest.length) }, worker));
  if (error) return { error };
  const rows = [...rowsOf(first.data), ...rest.flat()];
  return { rows, meta: pg, total: Number(pg.total) || rows.length, capped: totalPages > pages };
};

export default fetchAllPages;
