/**
 * PC Dashboard model — plain node:test:
 *   node --test src/features/pc-dashboard/__tests__/pcModel.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPurchase, fromO2d, derive, buildTasks, groupByDoer, SORTS, matchStatus, delayText, UNASSIGNED } from '../pcModel.js';

const NOW = new Date(2026, 11, 7, 12, 0, 0); // 7 Dec 2026, noon
const at = (d, h = 10) => new Date(2026, 11, d, h).toISOString();
const ram = { _id: 'u1', name: 'Ram' };
const sita = { _id: 'u2', name: 'Sita' };

const P = (over) => ({
  _id: 'p1', fmsKey: 'PURCHASE', stepKey: 'GRN', stepCode: '1.8', stepLabel: 'GRN', entityRef: 'AGL/GRN-001', summary: 'Jindal',
  status: 'OPEN', doers: [ram], openedAt: at(1), plannedAt: at(3), completedAt: null, history: [], link: '/procurement/grns/x', ...over,
});

test('purchase rows: CLOSED left out, fields mapped', () => {
  const rows = fromPurchase([P(), P({ _id: 'p2', status: 'CLOSED' })]);
  assert.equal(rows.length, 1);
  const t = rows[0];
  assert.deepEqual([t.sys, t.ref, t.step, t.stepName, t.party, t.doers[0].name, t.by, t.link], ['pfms', 'AGL/GRN-001', '1.8', 'GRN', 'Jindal', 'Ram', 'Doer assignment', '/procurement/grns/x']);
});

test('o2d rows mapped (SO + DC reference, state done)', () => {
  const [t] = fromO2d([{ key: 'k1', soNumber: 'SO-1', dcNumber: 'DC-9', partyName: 'Aundh', stepCode: '2.04', stepName: 'Delivery', doers: [{ id: 'u2', name: 'Sita' }],
    assignedBy: { name: 'MD' }, openedAt: at(1), plannedAt: at(2), state: 'done', doneAt: at(4), doneByName: 'Sita', stepPath: '/o2d-fms/task/1/2.04' }]);
  assert.deepEqual([t.sys, t.ref, t.done, t.by, t.link], ['o2d', 'SO-1 · DC-9', true, 'MD', '/o2d-fms/task/1/2.04']);
});

test('status: overdue / due today / pending / completed / completed late', () => {
  const s = (over) => derive(fromPurchase([P(over)])[0], NOW);
  assert.equal(s({ plannedAt: at(5) }).status, 'Overdue');
  assert.equal(s({ plannedAt: at(5) }).delayMs, NOW - new Date(at(5)));
  assert.equal(s({ plannedAt: at(7, 18) }).status, 'Due today');
  assert.equal(s({ plannedAt: at(7, 9) }).status, 'Overdue'); // due earlier today → overdue
  assert.equal(s({ plannedAt: at(9) }).status, 'Pending');
  assert.equal(s({ plannedAt: null }).status, 'Pending');
  assert.equal(s({ status: 'DONE', completedAt: at(2) }).status, 'Completed');
  const late = s({ status: 'DONE', completedAt: at(6) });
  assert.equal(late.status, 'Completed late');
  assert.equal(delayText(late.delayMs), '3 days');
});

test('group by doer: shared task under both doers, unassigned group, most overdue first', () => {
  const tasks = buildTasks({
    purchase: [P({ _id: 'a', doers: [ram, sita], plannedAt: at(2) }), P({ _id: 'b', doers: [sita], plannedAt: at(3) }), P({ _id: 'c', doers: [], plannedAt: at(20) })],
    o2d: [],
  }, NOW);
  const g = groupByDoer(tasks, SORTS.latest);
  assert.deepEqual(g.map((x) => [x.name, x.total, x.overdue]), [['Sita', 2, 2], ['Ram', 1, 1], [UNASSIGNED.name, 1, 0]]);
});

test('status filter + delay text', () => {
  const t = derive(fromPurchase([P({ plannedAt: at(7, 11) })])[0], NOW);
  assert.ok(matchStatus(t, 'pending') && matchStatus(t, 'overdue') && !matchStatus(t, 'completed'));
  assert.equal(delayText(t.delayMs), '1 hr');
  assert.equal(delayText(0), '');
});

test('row opens the step page: Purchase FMS step slug / O2D Step Board', async () => {
  const [p] = fromPurchase([P({ stepKey: 'PO_RELEASE' })]);
  assert.equal(p.page, '/purchase-fms/purchase-orders');
  const [o] = fromO2d([{ key: 'k', processId: 'pr1', stepCode: '2.04', doers: [] }]);
  assert.equal(o.page, '/o2d-fms/steps/2.04');
});

test('older O2D history from the Step Board list: finished steps only, no duplicates', async () => {
  const { fromO2dHistory } = await import('../pcModel.js');
  const live = fromO2d([{ key: 'k', processId: 'pr1', stepCode: '1.01', state: 'done', doers: [] }]);
  const procs = [{
    _id: 'pr1', soNumber: 'SO-9', partyName: 'Maya', steps: [
      { stepCode: '1.01', status: 'DONE', actual: at(1), name: 'Order Received' }, // already in the task list
      { stepCode: '2.02', status: 'DELAYED', planned: at(1), actual: at(3), name: 'PO Entry', assignees: [{ _id: 'u9', name: 'Ashwini' }], completedBy: { name: 'Ashwini' } },
      { stepCode: '2.03', status: 'PENDING', planned: at(4) }, // not finished → left to the live task list
    ],
  }];
  const old = fromO2dHistory(procs, live);
  assert.deepEqual(old.map((t) => [t.ref, t.step, t.stepName, t.doers[0].name, t.page]), [['SO-9', '2.02', 'PO Entry', 'Ashwini', '/o2d-fms/steps/2.02']]);
  const all = buildTasks({ purchase: [], o2d: [{ key: 'k', processId: 'pr1', stepCode: '1.01', state: 'done', doers: [] }], o2dProcesses: procs }, NOW);
  assert.equal(all.length, 2);
  assert.equal(all.find((t) => t.step === '2.02').status, 'Completed late');
});

test('Purchase due date: the step\'s own planned time (Purchase FMS screens), else the task\'s', () => {
  const tasks = [
    P({ _id: 'q', stepKey: 'QUOTE_COMPARATIVE', entityType: 'INDENT', entityId: 'i1', plannedAt: null }),
    P({ _id: 'f', stepKey: 'MATERIAL_FOLLOWUP', entityType: 'PO', entityId: 'po1', plannedAt: null }),
    P({ _id: 'g', stepKey: 'GRN', entityType: 'PO', entityId: 'po1', plannedAt: at(9) }), // no step date → own due date
    P({ _id: 'n', stepKey: 'PO_RELEASE', entityType: 'PO', entityId: 'po2', plannedAt: null }), // neither → no due date
  ];
  const planned = [
    { stepKey: 'QUOTE_COMPARATIVE', entityType: 'INDENT', entityId: 'i1', plannedAt: at(5), done: false },
    // two follow-up cycles for one PO: the open one wins
    { stepKey: 'MATERIAL_FOLLOWUP', entityType: 'PO', entityId: 'po1', plannedAt: at(1), done: true },
    { stepKey: 'MATERIAL_FOLLOWUP', entityType: 'PO', entityId: 'po1', plannedAt: at(6), done: false },
  ];
  const out = buildTasks({ purchase: tasks, purchasePlanned: planned, o2d: [] }, NOW);
  const by = Object.fromEntries(out.map((t) => [t.id.slice(2), t]));
  assert.equal(by.q.status, 'Overdue');
  assert.equal(by.q.due.toISOString(), at(5));
  assert.equal(by.f.due.toISOString(), at(6));
  assert.equal(by.f.status, 'Overdue');
  assert.equal(by.g.status, 'Pending');
  assert.equal(by.n.due, null);
});
