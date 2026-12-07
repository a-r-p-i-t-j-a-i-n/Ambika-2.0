// PC Dashboard (Doer Pulse) — turns the two existing task lists into one shape.
// Pure functions only (no React), so they are unit-tested on their own.
import { PURCHASE_HUB_STEP } from '../fms-doers/purchaseTaskActions.js';
//
// A task = one FMS step for one item (Purchase: Indent / PO / GRN …; O2D: an
// order or a dispatch challan) with its doer(s), when it opened, when it is due
// (planned), and when it was done.

export const DAY = 864e5;
export const HOUR = 36e5;

export const SYSTEMS = {
  pfms: { key: 'pfms', name: 'Purchase FMS', short: 'PFMS', party: 'Vendor' },
  o2d: { key: 'o2d', name: 'O2D', short: 'O2D', party: 'Customer' },
};

const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const idOf = (v) => String(v?._id || v?.id || v || '');
const person = (p) => ({ id: idOf(p), name: (p && typeof p === 'object' && p.name) || 'Unknown' });
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const HISTORY_TEXT = {
  ASSIGNED: 'Assigned',
  REASSIGNED: 'Reassigned',
  UNASSIGNED: 'Doer removed',
  COMPLETED: 'Completed',
  CLOSED: 'Closed',
  UPDATE: 'Updated',
};

/**
 * Step planned times from the Purchase FMS step lists → lookup by task.
 * Several rows for one task (e.g. follow-up cycles of one PO): the one still
 * open wins, else the latest planned time.
 */
export function plannedLookup(list = []) {
  const map = new Map();
  list.forEach((p) => {
    const k = `${p.stepKey}|${p.entityType}|${p.entityId}`;
    const cur = map.get(k);
    const better = !cur || (cur.done && !p.done) || (cur.done === p.done && new Date(p.plannedAt) > new Date(cur.plannedAt));
    if (better) map.set(k, p);
  });
  return map;
}

/**
 * Purchase FMS rows from GET /fms-doers/tasks. CLOSED (item cancelled / deleted) are left out.
 * Due date: the step's own planned time (what the Purchase FMS step screen
 * shows as Planned), else the task's due date from its Doer Assignment lead time.
 */
export function fromPurchase(rows = [], planned = []) {
  const plan = plannedLookup(planned);
  return rows.filter((t) => t && t.status !== 'CLOSED').map((t) => {
    const stepPlan = plan.get(`${String(t.stepKey || '').toUpperCase()}|${t.entityType}|${idOf(t.entityId)}`);
    const doers = (t.doers || []).filter(Boolean).map(person);
    const hist = (t.history || []).map((h) => ({
      d: toDate(h.at),
      t: [HISTORY_TEXT[h.action] || h.action, h.byName ? `by ${h.byName}` : '', h.reason || h.note || ''].filter(Boolean).join(' · '),
    })).filter((h) => h.d);
    return {
      id: `P-${idOf(t._id)}`,
      sys: 'pfms',
      ref: t.entityRef || '—',
      step: t.stepCode || '',
      stepName: t.stepLabel || t.stepKey || '',
      party: t.summary || '',
      doers,
      by: t.assignedBy?.name || 'Doer assignment',
      on: toDate(t.openedAt || t.createdAt),
      due: toDate(stepPlan?.plannedAt) || toDate(t.plannedAt),
      done: t.status === 'DONE',
      doneOn: toDate(t.completedAt),
      doneBy: t.completedByName || t.completedById?.name || '',
      link: t.link || null,
      // The step's page: Purchase FMS opened on that step (1.01 Indents, …).
      page: PURCHASE_HUB_STEP[String(t.stepKey || '').toUpperCase()] ? `/purchase-fms/${PURCHASE_HUB_STEP[String(t.stepKey).toUpperCase()]}` : '/purchase-fms',
      hist,
    };
  });
}

/** O2D rows from GET /o2d-fms/fms-tasks?scope=all. */
export function fromO2d(rows = []) {
  return rows.filter(Boolean).map((r) => ({
    id: `O-${r.key}`,
    sys: 'o2d',
    ref: [r.soNumber, r.dcNumber].filter(Boolean).join(' · ') || '—',
    step: r.stepCode || '',
    stepName: r.stepName || r.stepCode || '',
    party: r.partyName || '',
    doers: (r.doers || []).map(person),
    by: r.assignedBy?.name || 'Doer assignment',
    on: toDate(r.openedAt),
    due: toDate(r.plannedAt),
    done: r.state === 'done',
    doneOn: toDate(r.doneAt),
    doneBy: r.doneByName || '',
    link: r.stepPath || null,
    page: r.stepCode ? `/o2d-fms/steps/${encodeURIComponent(r.stepCode)}` : '/o2d-fms/steps',
    processId: r.processId || '',
    hist: [],
  }));
}

/**
 * O2D steps finished BEFORE the 30 days /o2d-fms/fms-tasks keeps, from the
 * Step Board's own order list (GET /o2d-fms/processes?view=list). Only
 * finished steps (DONE / DELAYED) of orders that list has, and never a step
 * the task list already has (same order + step), so nothing is counted twice.
 */
export function fromO2dHistory(processes = [], have = []) {
  const seen = new Set(have.filter((t) => t.sys === 'o2d').map((t) => `${t.processId}|${t.step}`));
  const out = [];
  processes.forEach((p) => {
    const pid = idOf(p?._id);
    (p?.steps || []).forEach((s) => {
      if (!s || !['DONE', 'DELAYED'].includes(s.status) || !s.actual) return;
      if (seen.has(`${pid}|${s.stepCode}`)) return;
      seen.add(`${pid}|${s.stepCode}`);
      out.push({
        id: `O-${pid}:${s.stepCode}`,
        sys: 'o2d',
        ref: p.soNumber || '—',
        step: s.stepCode || '',
        stepName: s.name || s.taskTitle || s.stepCode || '',
        party: p.partyName || '',
        doers: (s.assignees || []).filter(Boolean).map(person),
        by: 'Doer assignment',
        on: toDate(s.startedAt) || toDate(s.planned) || toDate(s.actual),
        due: toDate(s.planned),
        done: true,
        doneOn: toDate(s.actual),
        doneBy: s.completedBy?.name || '',
        link: null,
        page: s.stepCode ? `/o2d-fms/steps/${encodeURIComponent(s.stepCode)}` : '/o2d-fms/steps',
        processId: pid,
        hist: [],
      });
    });
  });
  return out;
}

/**
 * Status of one task at `now`:
 *   Overdue        open, due time passed
 *   Due today      open, due later today
 *   Pending        open, due later (or no due date)
 *   Completed      done on / before the due time (or no due date)
 *   Completed late done after the due time
 * delayMs: how far past due (open) or how late it was done.
 */
export function derive(t, now) {
  const od = !t.done && !!t.due && t.due < now;
  const today = !t.done && !od && !!t.due && sameDay(t.due, now);
  const late = t.done && !!t.due && !!t.doneOn && t.doneOn > t.due;
  const delayMs = od ? now - t.due : late ? t.doneOn - t.due : 0;
  const status = t.done ? (late ? 'Completed late' : 'Completed') : od ? 'Overdue' : today ? 'Due today' : 'Pending';
  const title = [t.stepName, t.party].filter(Boolean).join(' · ') || t.ref;
  const timeline = [
    ...(t.on ? [{ d: t.on, t: `Opened at step ${t.step}${t.doers.length ? ` for ${t.doers.map((d) => d.name).join(', ')}` : ''}` }] : []),
    ...t.hist,
    ...(t.done && t.doneOn ? [{ d: t.doneOn, t: `${late ? 'Completed after due' : 'Completed on time'}${t.doneBy ? ` by ${t.doneBy}` : ''}` }] : []),
    ...(od ? [{ d: now, t: `Still open, ${delayText(delayMs)} past due` }] : []),
  ].sort((a, b) => a.d - b.d);
  return { ...t, od, today, late, delayMs, status, title, month: t.on ? monthKey(t.on) : '', timeline };
}

export const delayText = (ms) => {
  if (!ms || ms <= 0) return '';
  if (ms < DAY) {
    const h = Math.max(1, Math.round(ms / HOUR));
    return `${h} hr${h === 1 ? '' : 's'}`;
  }
  const d = Math.round(ms / DAY);
  return `${d} day${d === 1 ? '' : 's'}`;
};

export const buildTasks = (src, now) => {
  const o2d = fromO2d(src?.o2d);
  return [...fromPurchase(src?.purchase, src?.purchasePlanned), ...o2d, ...fromO2dHistory(src?.o2dProcesses, o2d)].map((t) => derive(t, now));
};

export const UNASSIGNED = { id: '__none__', name: 'Unassigned' };

/** One group per doer (a task with two doers shows under both). Most overdue doer first. */
export function groupByDoer(list, sortFn) {
  const map = new Map();
  list.forEach((t) => {
    const owners = t.doers.length ? t.doers : [UNASSIGNED];
    owners.forEach((d) => {
      if (!map.has(d.id)) map.set(d.id, { key: d.id, name: d.name, items: [] });
      map.get(d.id).items.push(t);
    });
  });
  const groups = [...map.values()].map((g) => ({
    ...g,
    items: g.items.slice().sort(sortFn),
    total: g.items.length,
    pending: g.items.filter((t) => !t.done).length,
    overdue: g.items.filter((t) => t.od).length,
    completed: g.items.filter((t) => t.done).length,
  }));
  groups.sort((a, b) => (b.overdue - a.overdue) || (b.pending - a.pending) || a.name.localeCompare(b.name));
  return groups;
}

const byDate = (k, dir) => (a, b) => {
  const x = a[k] ? a[k].getTime() : null;
  const y = b[k] ? b[k].getTime() : null;
  if (x === y) return 0;
  if (x === null) return 1; // no date → last
  if (y === null) return -1;
  return (x - y) * dir;
};
export const SORTS = {
  latest: byDate('on', -1),
  oldest: byDate('on', 1),
  due: byDate('due', 1),
  overdue: (a, b) => (b.delayMs - a.delayMs) || byDate('due', 1)(a, b),
};

export const matchStatus = (t, st) => {
  switch (st) {
    case 'pending': return !t.done;
    case 'overdue': return t.od;
    case 'today': return t.today;
    case 'completed': return t.done;
    case 'ontime': return t.done && !t.late;
    case 'late': return t.late;
    default: return true;
  }
};
