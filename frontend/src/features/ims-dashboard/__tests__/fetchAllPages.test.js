/**
 * fetchAllPages — the IMS dashboards' "read every page" helper. Plain node:test:
 *   node --test src/features/ims-dashboard/__tests__/fetchAllPages.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllPages } from '../../../store/api/fetchAllPages.js';

// A fake paged endpoint: `total` rows numbered 1..total, each request takes `ms`.
const endpoint = (total, { ms = 20, failOn = 0 } = {}) => {
  const calls = []; let inFlight = 0; let peak = 0;
  const baseQuery = async ({ params: { page, limit } }) => {
    calls.push(page); inFlight += 1; peak = Math.max(peak, inFlight);
    // later pages answer FIRST, to prove the rows are put back in order
    await new Promise((ok) => setTimeout(ok, ms + (page === 1 ? 0 : (20 - page) * 3)));
    inFlight -= 1;
    if (page === failOn) return { error: { status: 500 } };
    const from = (page - 1) * limit;
    const data = Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => ({ n: from + i + 1 }));
    return { data: { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } };
  };
  return { baseQuery, calls, peak: () => peak };
};

test('every row, once, in page order — pages after the first go side by side', async () => {
  const ep = endpoint(2350);
  const t0 = Date.now();
  const r = await fetchAllPages(ep.baseQuery, '/x', 200);
  const ms = Date.now() - t0;
  assert.equal(r.rows.length, 2350);
  assert.deepEqual(r.rows.map((x) => x.n), Array.from({ length: 2350 }, (_, i) => i + 1));
  assert.equal(new Set(ep.calls).size, 12);
  assert.equal(ep.calls.length, 12);
  assert.equal(ep.peak(), 4);
  assert.equal(r.total, 2350);
  assert.equal(r.capped, false);
  assert.ok(ms < 12 * 20, `took ${ms} ms — one by one would be ≥ 240 ms`);
});

test('one page → one request', async () => {
  const ep = endpoint(34);
  const r = await fetchAllPages(ep.baseQuery, '/x', 1000);
  assert.equal(r.rows.length, 34);
  assert.deepEqual(ep.calls, [1]);
});

test('empty → no rows, one request', async () => {
  const ep = endpoint(0);
  const r = await fetchAllPages(ep.baseQuery, '/x', 500);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(ep.calls, [1]);
});

test('a failed page fails the whole read (no half data)', async () => {
  const ep = endpoint(1000, { failOn: 3 });
  const r = await fetchAllPages(ep.baseQuery, '/x', 100);
  assert.deepEqual(r.error, { status: 500 });
  assert.equal(r.rows, undefined);
});

test('page 1 failing returns its error', async () => {
  const ep = endpoint(1000, { failOn: 1 });
  const r = await fetchAllPages(ep.baseQuery, '/x', 100);
  assert.deepEqual(r.error, { status: 500 });
});

test('safety stop: no more than maxRows, flagged as capped', async () => {
  const ep = endpoint(5000);
  const r = await fetchAllPages(ep.baseQuery, '/x', 500, { maxRows: 2000 });
  assert.equal(r.rows.length, 2000);
  assert.equal(r.capped, true);
  assert.equal(Math.max(...ep.calls), 4);
});
