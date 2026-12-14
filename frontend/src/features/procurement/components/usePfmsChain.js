import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { procurementApi } from '../../../store/api/procurementApi';
import { fmsDoerApi } from '../../../store/api/fmsDoerApi';
import { ENTITY_STEP, linkIds, recordRef } from './pfmsDetailModel';

/**
 * The other records behind a Purchase FMS detail page, so its history can run
 * from Step 1.01 up to the viewed step: e.g. on a GRN — its PO, the PO's
 * indent(s), follow-ups and PIs; on a voucher — its invoice, QC, GRN, PO,
 * indent, …
 *
 * READ-ONLY: only the app's existing GET endpoints (the same ones the detail
 * pages use), one call per record, never more than MAX_RECORDS. A record the
 * user may not open (403) or that no longer exists is simply left out.
 *
 * → { sources: [{ entityType, ref, record, timeline, tasks }], loading }
 *   (the page's own record is NOT included — the caller adds it, live)
 */
const MAX_RECORDS = 24;

// kind → by-id query. FMS task entity type where the record has FMS tasks.
const BY_ID = {
  INDENT: { ep: 'getIndent', tasks: 'INDENT' },
  PO: { ep: 'getPurchaseOrder', tasks: 'PO' },
  PI: { ep: 'getProformaInvoiceById', tasks: 'PI' },
  GRN: { ep: 'getGrnById', tasks: 'GRN' },
  QC: { ep: 'getIncomingQcById', tasks: 'QC' },
  INVOICE: { ep: 'getVendorInvoiceById', tasks: 'INVOICE' },
  VOUCHER: { ep: 'getVoucherById', tasks: 'VOUCHER' },
};

const unwrapList = (r) => (Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []);

export const usePfmsChain = ({ entityType, record, upTo }) => {
  const dispatch = useDispatch();
  const [state, setState] = useState({ key: '', sources: [], loading: false });
  const selfId = record?._id ? String(record._id) : '';
  const key = selfId ? `${entityType}:${selfId}:${record?.updatedAt || ''}:${upTo}` : '';

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const get = (ep, arg) => dispatch(procurementApi.endpoints[ep].initiate(arg, { subscribe: false }))
      .unwrap().catch(() => null);
    const tasksOf = (type, id) => (type
      ? dispatch(fmsDoerApi.endpoints.getFmsTasksByEntity.initiate({ entityType: type, entityId: id }, { subscribe: false }))
        .unwrap().then((r) => [...(r?.data?.open || []), ...(r?.data?.history || [])]).catch(() => [])
      : Promise.resolve([]));

    (async () => {
      setState((s) => ({ ...s, loading: true }));
      const seen = new Set([`${entityType}:${selfId}`]);
      const records = []; // [{ type, rec }]
      const want = (type) => BY_ID[type] && (ENTITY_STEP[type] || 99) <= upTo;
      const enqueue = (from, queue) => {
        for (const [type, ids] of Object.entries(linkIds(from))) {
          if (!want(type)) continue;
          ids.forEach((id) => { const k = `${type}:${id}`; if (!seen.has(k)) { seen.add(k); queue.push({ type, id }); } });
        }
      };
      let queue = [];
      enqueue(record, queue);
      // Records found by a link from their PO / GRN rather than a field here.
      const extra = [];
      while (queue.length && records.length < MAX_RECORDS) {
        const batch = queue.splice(0, MAX_RECORDS - records.length);
        const got = await Promise.all(batch.map(({ type, id }) => get(BY_ID[type].ep, id).then((r) => ({ type, rec: r?.data || null }))));
        if (cancelled) return;
        const next = [];
        got.forEach(({ type, rec }) => { if (rec?._id) { records.push({ type, rec }); enqueue(rec, next); } });
        queue = next;
      }
      // Follow-ups (1.05) and PIs (1.06, with their advance payments, 1.07) hang off the PO.
      const pos = [...records.filter((r) => r.type === 'PO').map((r) => r.rec), ...(entityType === 'PO' ? [record] : [])];
      const selfStep = ENTITY_STEP[entityType] || 0;
      for (const po of pos) {
        if (upTo >= 5 && selfStep > 5) extra.push(get('getFollowUpsByPo', po._id).then((r) => unwrapList(r).map((rec) => ({ type: 'FOLLOW_UP', rec }))));
        if (upTo >= 6 && selfStep > 6) extra.push(get('getProformaInvoicesByPo', po._id).then((r) => unwrapList(r).map((rec) => ({ type: 'PI', rec }))));
      }
      // QC is entered on the GRN page: viewing 1.09 there, take the GRN's QCs.
      if (entityType === 'GRN' && upTo >= 9) {
        extra.push(get('getIncomingQcsByGrn', selfId).then((r) => unwrapList(r).map((rec) => ({ type: 'QC', rec }))));
      }
      const more = (await Promise.all(extra)).flat();
      if (cancelled) return;
      more.forEach((x) => {
        const k = `${x.type}:${x.rec?._id}`;
        if (x.rec?._id && !seen.has(k)) { seen.add(k); records.push(x); }
      });

      const sources = await Promise.all(records.map(async ({ type, rec }) => ({
        entityType: type,
        ref: recordRef(rec, type),
        record: rec,
        timeline: rec.activityTimeline || [],
        tasks: await tasksOf(BY_ID[type]?.tasks, rec._id),
      })));
      if (!cancelled) setState({ key, sources, loading: false });
    })();
    return () => { cancelled = true; };
    // `record` is read through `key` (id + updatedAt + upTo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dispatch]);

  return { sources: state.key === key ? state.sources : [], loading: !!key && state.key !== key };
};

export default usePfmsChain;
