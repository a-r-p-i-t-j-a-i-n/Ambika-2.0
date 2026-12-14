/**
 * Purchase FMS detail pages — the shared step + activity-history model.
 *
 * Pure functions only (no React), so the rules are unit-tested on their own
 * (pfmsDetailModel.test.js, run with `node --test`).
 *
 *   • the 13 steps and the 4 phases they belong to;
 *   • which step a detail page is "viewing" (?step= from the step list the
 *     user came from, else the page's own step);
 *   • the activity history: the record's own activity log + its FMS doer
 *     tasks, each tagged with a step, newest first, split into "up to the
 *     viewed step" and "later steps".
 *
 * Nothing here changes data — it only reads what the pages already load.
 */

// ── Steps & phases ─────────────────────────────────────────────────────────
export const PFMS_STEP_NAMES = {
  1: 'Purchase indent',
  2: 'Quote comparative',
  3: 'Approved quotation',
  4: 'Purchase order',
  5: 'Follow-up',
  6: 'Proforma invoice',
  7: 'Advance payment',
  8: 'GRN',
  9: 'Incoming QC',
  10: 'Vendor invoice',
  11: 'Passing voucher',
  12: 'Tally entry',
  13: 'Final payment',
};

// Colours are the Purchase FMS card palette's accents (pfmsTheme.js).
export const PFMS_PHASES = [
  { key: 'sourcing', label: 'Requisition & sourcing', from: 1, to: 3, color: '#3b78d0', bg: '#eef5ff', border: '#cbdcf6' },
  { key: 'po', label: 'Purchase order', from: 4, to: 4, color: '#7766d0', bg: '#f4f1fd', border: '#dbd3f3' },
  { key: 'inbound', label: 'Inbound & advance', from: 5, to: 9, color: '#2e9185', bg: '#edf8f6', border: '#c4e4de' },
  { key: 'payables', label: 'Payables', from: 10, to: 13, color: '#d9774c', bg: '#fff3ec', border: '#f4d6c4' },
];

/** '1.1' / '1.01' / '1.1A' / '1.10' / 2 → 1 / 1 / 1 / 10 / 2. null when unknown. */
export const stepNo = (code) => {
  if (typeof code === 'number') return code >= 1 && code <= 13 ? code : null;
  const m = /^\s*1\.(\d{1,2})/.exec(String(code ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 13 ? n : null;
};

/** 2 → '1.02', 10 → '1.10'. */
export const stepCode = (n) => (n ? `1.${String(n).padStart(2, '0')}` : '');
export const stepName = (n) => PFMS_STEP_NAMES[n] || '';
export const phaseOf = (n) => PFMS_PHASES.find((p) => n >= p.from && n <= p.to) || null;

/**
 * The step a detail page shows. `requested` is the ?step= value (from the
 * step list the user opened the record from); it is used only when it is one
 * of the steps this page covers (`range` = [first, last]). Otherwise the
 * page's own step (`fallback`), kept inside the range.
 */
export const resolveViewingStep = (requested, range, fallback) => {
  const [first, last] = range;
  const want = stepNo(requested);
  if (want && want >= first && want <= last) return want;
  const fb = stepNo(fallback) || first;
  return Math.min(Math.max(fb, first), last);
};

// ── Activity → step ────────────────────────────────────────────────────────
// Most actions belong to the step of the record they were logged on; these
// are the exceptions (an action on one record that is really another step).
const ACTION_STEP = {
  INDENT: {
    RECEIVE_QUOTE: 2, QUOTE_COMPARATIVE: 2, QUOTE_COMPARATIVE_HOLD: 2, QUOTE_COMPARATIVE_RESUME: 2,
    DELETE_QUOTE_COMPARATIVE: 2, RESTORE: 2,
    APPROVE_QUOTATION: 3, DELETE_QUOTATION_APPROVAL: 3,
    ITEM_VENDOR: 4, PO_CREATED: 4, PO_DELETED: 4, PO_CANCELLED: 4, PO_RESTORED: 4,
  },
  PO: { GRN_CHANGED: 8, GRN_RECEIVED: 8 },
  PI: { ADVANCE_PAYMENT: 7, ADVANCE_PAYMENT_DELETED: 7, PAYMENT_CANCELLED_ENTRY: 7, PAYMENT_RECORDED: 7 },
  VOUCHER: { FINAL_PAYMENT: 13, TALLY_ENTRY: 12, TALLY_ENTRY_DELETED: 12 },
};
// The step each kind of record lives at.
export const ENTITY_STEP = {
  INDENT: 1, PO: 4, FOLLOW_UP: 5, PI: 6, ADVANCE_PAYMENT: 7, GRN: 8, QC: 9,
  SERVICE_COMPLETION: 9, INVOICE: 10, VOUCHER: 11, TALLY_ENTRY: 12, FINAL_PAYMENT: 13,
};

export const activityStep = (entityType, action) =>
  ACTION_STEP[entityType]?.[action] || ENTITY_STEP[entityType] || null;

// ── Labels ─────────────────────────────────────────────────────────────────
const ACTION_LABEL = {
  CREATE: 'Created',
  UPDATE: 'Updated',
  SUBMIT: 'Submitted for approval',
  APPROVE: 'Approved',
  REJECT: 'Rejected',
  DELETE: 'Deleted',
  CANCEL: 'Cancelled',
  COMPLETE: 'Completed',
  DONE: 'Completed',
  RESTORE: 'Restored',
  RECEIVE_QUOTE: 'Quote received',
  QUOTE_COMPARATIVE: 'Quote comparative saved',
  QUOTE_COMPARATIVE_HOLD: 'Items put on hold',
  QUOTE_COMPARATIVE_RESUME: 'Held items resumed',
  APPROVE_QUOTATION: 'Quotation approved',
  ITEM_VENDOR: 'Vendor selected',
  PO_CREATED: 'Purchase order created',
  PO_DELETED: 'Purchase order deleted',
  PO_CANCELLED: 'Purchase order cancelled',
  PO_RESTORED: 'Purchase order restored',
  RELEASE: 'Released',
  REVISE: 'Revised',
  UPDATE_TERMS: 'Terms updated',
  PI_REQUIRED: 'PI required',
  PI_NOT_REQUIRED: 'PI not required',
  READY_FOR_GRN: 'Ready for GRN',
  READY_FOR_ADVANCE: 'Ready for advance',
  ADVANCE_PAYMENT: 'Advance payment',
  PAYMENT_RECORDED: 'Payment recorded',
  GRN_RECEIVED: 'GRN received',
  GRN_CHANGED: 'GRN changed',
  STOCK_NOTE: 'Stock note',
  POST: 'Posted',
  FINAL_PAYMENT: 'Final payment',
  TALLY_ENTRY: 'Tally entry',
  EMAIL_SENT: 'Email sent',
  EMAIL_FAILED: 'Email failed',
  EDIT_BLOCKED: 'Edit blocked',
  UPDATE_REVERTED: 'Update reverted',
  CORRECTED: 'Corrected',
  RESCHEDULE: 'Rescheduled',
  RESCHEDULED: 'Rescheduled',
};
const humanize = (s) => {
  const t = String(s || 'Updated').replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
export const actionLabel = (action) => ACTION_LABEL[action] || humanize(action);

// Dot colour of a history entry.
const GOOD = /APPROV|COMPLETE|DONE|RELEASE|POST|RECEIVED|PAYMENT|READY/;
const BAD = /REJECT|CANCEL|DELETE|FAILED|BLOCKED|REVERTED/;
export const actionTone = (action) => {
  const a = String(action || '');
  if (BAD.test(a)) return 'bad';
  if (GOOD.test(a)) return 'good';
  return 'info';
};

// ── Actors ─────────────────────────────────────────────────────────────────
const idOf = (v) => (v && typeof v === 'object' ? String(v._id || v.id || '') : String(v || ''));

/**
 * id → name, from everything the page already has: the FMS tasks (doers,
 * buddies, who completed) and the signed-in user. An activity whose actor is
 * not among them shows no name rather than a wrong one.
 */
export const buildActorNames = (tasks = [], me = null) => {
  const map = new Map();
  const add = (u) => {
    const id = idOf(u);
    if (id && u && typeof u === 'object' && u.name) map.set(id, u.name);
  };
  for (const t of tasks || []) {
    if (!t) continue;
    add(t.completedById);
    add(t.assignedDoerId);
    (t.assignedDoerIds || []).forEach(add);
    (t.doers || []).forEach(add);
    (t.buddyIds || []).forEach(add);
    (t.buddies || []).forEach(add);
  }
  if (me) add(me);
  return map;
};

const actorName = (actor, names) => {
  if (!actor) return '';
  if (typeof actor === 'object' && actor.name) return actor.name;
  return names.get(idOf(actor)) || '';
};

// ── History ────────────────────────────────────────────────────────────────
const time = (d) => {
  const t = d ? new Date(d).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};


/** Signed day difference planned → actual, as the step tables word it. */
/**
 * Who did a step, and when — from data the page already has:
 *   1. the latest activity whose action is one of `actions` (its actor, named
 *      through the FMS tasks / the signed-in user, as in the history);
 *   2. else the step's DONE FMS task ("completed by").
 *   whoDid({ timeline, actions: ['APPROVE_QUOTATION'], tasks, me, step: 3 })
 *     → { name: 'Gaurav', at: Date } | { name: '', at: null }
 */
export const whoDid = ({ timeline = [], actions = [], tasks = [], me = null, step } = {}) => {
  const names = buildActorNames(tasks, me);
  const ev = [...(timeline || [])].filter((e) => e && actions.includes(e.action))
    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0];
  const evName = ev ? actorName(ev.actorId, names) : '';
  if (evName) return { name: evName, at: ev.timestamp || null };
  const task = (tasks || []).filter((t) => t && t.status === 'DONE' && stepNo(t.stepCode) === step)
    .sort((a, b) => new Date(b.completedAt || 0) - new Date(a.completedAt || 0))[0];
  const taskName = task ? (actorName(task.completedById, names) || task.completedByName || '') : '';
  if (taskName) return { name: taskName, at: task.completedAt || ev?.timestamp || null };
  return { name: '', at: ev?.timestamp || null };
};

export const delayText = (planned, actual) => {
  const p = time(planned); const a = time(actual);
  if (!p || !a) return '';
  const days = Math.round((a - p) / 86400000);
  if (days === 0) return 'On time';
  return days < 0 ? `${-days} day(s) early` : `${days} day(s) late`;
};

/**
 * One list of history entries (oldest first) from one or more records:
 *   sources: [{ entityType, ref, timeline, tasks }]
 * (the old single-record call — { entityType, timeline, tasks } — still works).
 *
 * Entry: { key, kind: 'activity' | 'task', step, title, actor, at, desc, tone,
 *          ref, taskStatus?, planned?, transition?: [from, to] }
 */
export const buildHistory = ({ sources, entityType, timeline = [], tasks = [], me = null }) => {
  const list = sources || [{ entityType, timeline, tasks, ref: '' }];
  const names = buildActorNames(list.flatMap((s) => s?.tasks || []), me);
  const out = [];

  list.forEach((src, si) => {
    if (!src) return;
    const ref = src.ref || '';
    (src.timeline || []).forEach((ev, i) => {
      if (!ev) return;
      out.push({
        key: `s${si}a${i}`,
        kind: 'activity',
        step: activityStep(src.entityType, ev.action),
        title: actionLabel(ev.action),
        actor: actorName(ev.actorId, names),
        at: ev.timestamp || null,
        desc: ev.description || '',
        tone: actionTone(ev.action),
        ref,
      });
    });

    if (src.record) {
      const logged = new Set((src.timeline || []).map((ev) => ev && activityStep(src.entityType, ev.action)));
      recordFacts(src.entityType, src.record).forEach((x, i) => {
        if (logged.has(x.step)) return;
        out.push({ key: `s${si}f${i}`, kind: 'record', step: x.step, title: x.title, actor: actorName(x.actor, names),
          at: x.at, desc: x.desc, tone: x.tone, ref });
      });
    }

    (src.tasks || []).forEach((t, i) => {
      if (!t) return;
      const step = stepNo(t.stepCode);
      const doers = (t.doers?.length ? t.doers : [t.assignedDoerId]).map((u) => actorName(u, names)).filter(Boolean);
      const base = { kind: 'task', step, ref, taskStatus: t.status, planned: t.plannedAt || null, stepLabel: t.stepLabel || '' };
      if (t.status === 'DONE') {
        out.push({
          ...base, key: `s${si}t${i}`, title: 'Status changed',
          actor: actorName(t.completedById, names) || t.completedByName || '',
          at: t.completedAt || t.updatedAt || null,
          desc: t.stepLabel || '', tone: 'good', transition: ['in-progress', 'COMPLETED'],
        });
      } else if (t.status === 'CLOSED') {
        out.push({
          ...base, key: `s${si}t${i}`, title: 'Status changed', actor: '',
          at: t.completedAt || t.updatedAt || t.openedAt || null,
          desc: [t.stepLabel, t.closedReason].filter(Boolean).join(' — '), tone: 'bad',
          transition: ['in-progress', 'CLOSED'],
        });
      } else if (t.status === 'OPEN') {
        out.push({
          ...base, key: `s${si}t${i}`, title: 'Waiting at step', actor: '',
          at: t.openedAt || null,
          desc: `${t.stepLabel || ''}${doers.length ? ` — assigned to ${doers.join(', ')}` : ' — not assigned yet'}`,
          tone: 'info', transition: ['pending', 'IN-PROGRESS'],
        });
      }
      // A hand-over to another doer is part of the step's story too.
      (t.history || []).forEach((h, j) => {
        if (h?.action !== 'REASSIGNED') return;
        out.push({
          ...base, key: `s${si}t${i}h${j}`, taskStatus: undefined, title: 'Reassigned', actor: h.byName || '',
          at: h.at || null, desc: [h.detail, h.reason].filter(Boolean).join(' — ') || (t.stepLabel || ''), tone: 'info',
        });
      });
    });
  });

  return out.sort((a, b) => time(a.at) - time(b.at));
};

/**
 * The history as steps 1.01 … upTo (never later steps), each with a status:
 *   done     — the step is finished (its FMS task is done, the page says so,
 *              or the item has already moved on to a later step)
 *   current  — the viewed step, still in progress
 *   none     — an earlier step with nothing recorded (e.g. no PI was needed)
 *
 *   viewDone  — optional: the page knows whether the viewed step is finished
 *   stepMeta  — optional: { [step]: { planned, actual, delay } } from the page
 *
 * → { groups: [{ step, status, entries, doneBy, doneAt, planned, actual, delay }],
 *     doneCount, activityCount }
 */
export const groupHistory = (history, upTo, { viewDone, stepMeta = {} } = {}) => {
  const groups = [];
  const maxStep = history.reduce((m, h) => Math.max(m, h.step || 0), 0);
  for (let s = 1; s <= upTo; s += 1) {
    const entries = history.filter((h) => h.step === s);
    const doneTasks = entries.filter((h) => h.taskStatus === 'DONE');
    const openTask = entries.some((h) => h.taskStatus === 'OPEN');
    const movedOn = maxStep > s;
    let status;
    // An earlier step: done when something was recorded for it (the item has
    // moved past it), otherwise nothing to show (e.g. no PI was needed).
    if (s < upTo) status = entries.length ? 'done' : 'none';
    else if (doneTasks.length || viewDone === true) status = 'done';
    else if (viewDone === false || openTask) status = 'current';
    else status = movedOn ? 'done' : 'current';
    const last = doneTasks[doneTasks.length - 1];
    const meta = stepMeta[s] || {};
    const planned = meta.planned || last?.planned || entries.find((h) => h.planned)?.planned || null;
    const actual = meta.actual || (status === 'done' ? last?.at : null) || null;
    groups.push({
      step: s,
      status,
      entries,
      doneBy: last?.actor || '',
      doneAt: last?.at || null,
      planned,
      actual,
      delay: meta.delay || delayText(planned, actual),
    });
  }
  return {
    groups,
    doneCount: groups.filter((g) => g.status === 'done').length,
    activityCount: groups.reduce((n, g) => n + g.entries.length, 0),
  };
};

// ── The chain of records behind a page ─────────────────────────────────────
// Which link fields on a record point at which kind of record.
const LINK_FIELDS = {
  INDENT: ['indentId', 'indentIds'],
  PO: ['poId', 'poIds'],
  PI: ['piId'],
  GRN: ['grnId', 'grnIds'],
  QC: ['qcId', 'qcIds'],
  INVOICE: ['invoiceId'],
  VOUCHER: ['voucherId'],
};

/** { INDENT: [ids], PO: [ids], … } read from a record's link fields (ids or populated objects). */
export const linkIds = (record) => {
  const out = {};
  if (!record || typeof record !== 'object') return out;
  for (const [type, fields] of Object.entries(LINK_FIELDS)) {
    const ids = new Set();
    for (const f of fields) {
      const v = record[f];
      (Array.isArray(v) ? v : [v]).forEach((x) => { const id = idOf(x); if (id && /^[a-f0-9]{24}$/i.test(id)) ids.add(id); });
    }
    if (ids.size) out[type] = [...ids];
  }
  return out;
};

// The number field of each kind of record (a GRN / QC also carries the PO's
// poNumber, so the field is picked by kind, not by "first one present").
const REF_FIELD = {
  INDENT: 'indentNumber', PO: 'poNumber', FOLLOW_UP: 'followUpNumber', PI: 'piNumber', GRN: 'grnNumber',
  QC: 'qcNumber', INVOICE: 'invoiceNumber', VOUCHER: 'voucherNumber', TALLY_ENTRY: 'entryNumber', FINAL_PAYMENT: 'paymentNumber',
};
/** Display number of a record, for "which record" captions in the history. */
export const recordRef = (r, type) => {
  if (!r) return '';
  if (type && REF_FIELD[type]) return r[REF_FIELD[type]] || '';
  return (r.indentNumber || r.followUpNumber || r.piNumber || r.grnNumber || r.qcNumber || r.invoiceNumber
    || r.voucherNumber || r.entryNumber || r.paymentNumber || r.poNumber) || '';
};

/**
 * What a record's own fields already say happened (raised / approved /
 * released / completed … with date and person) — used for a step when its
 * activity log has nothing for it (older records, records created before the
 * log existed). Only fields the record really has; nothing is made up.
 */
export const recordFacts = (type, r) => {
  if (!r) return [];
  const f = (step, title, at, actor, desc = '', tone = 'info') => ({ step, title, at, actor, desc, tone });
  const list = {
    INDENT: () => [
      f(1, 'Indent raised', r.timestamp || r.createdAt, r.raisedBy, r.department ? `Department: ${r.department}` : ''),
      r.approvalStatus === 'APPROVED' ? f(1, 'Indent approved', r.approval?.approvedAt, r.approval?.approvedBy, '', 'good') : null,
      r.quoteStep?.actualAt ? f(2, 'Quote recorded', r.quoteStep.actualAt, '', r.quoteStep.status ? `Quote ${String(r.quoteStep.status).replace(/_/g, ' ').toLowerCase()}` : '', 'good') : null,
      r.quotationApprovalStep?.actualAt ? f(3, 'Quotation approved', r.quotationApprovalStep.actualAt, '', '', 'good') : null,
    ],
    PO: () => [
      f(4, 'Purchase order created', r.poDate || r.createdAt, ''),
      r.releasedAt ? f(4, 'Released to vendor', r.releasedAt, r.releasedBy, '', 'good') : null,
    ],
    FOLLOW_UP: () => [f(5, 'Follow-up', r.actualAt || r.createdAt, r.performedBy)],
    PI: () => [f(6, 'Proforma invoice received', r.receivedAt || r.piDate || r.createdAt, '')],
    GRN: () => [
      f(8, 'GRN created', r.grnDate || r.createdAt, ''),
      r.completedAt ? f(8, 'GRN completed', r.completedAt, r.completedBy, '', 'good') : null,
    ],
    QC: () => [
      f(9, 'QC started', r.qcDate || r.createdAt, ''),
      r.completedAt ? f(9, 'QC completed', r.completedAt, r.checkedBy, '', 'good') : null,
    ],
    INVOICE: () => [
      f(10, 'Invoice received', r.invoiceDate || r.createdAt, ''),
      r.approvedAt ? f(10, 'Invoice approved', r.approvedAt, r.approvedBy, '', 'good') : null,
    ],
    VOUCHER: () => [
      f(11, 'Voucher prepared', r.voucherDate || r.createdAt, ''),
      r.postedAt ? f(11, 'Voucher posted', r.postedAt, '', '', 'good') : null,
    ],
    TALLY_ENTRY: () => [f(12, 'Tally entry', r.actualAt || r.createdAt, r.performedBy)],
    FINAL_PAYMENT: () => [f(13, 'Payment recorded', r.paymentDate || r.createdAt, r.performedBy, '', 'good')],
  }[type];
  return list ? list().filter((x) => x && x.at) : [];
};
