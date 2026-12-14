// Run: node --test src/features/procurement/components/pfmsDetailModel.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepNo, stepCode, resolveViewingStep, activityStep, buildHistory, groupHistory, phaseOf, linkIds, delayText, recordFacts, recordRef, whoDid,
} from './pfmsDetailModel.js';

test('step codes in every spelling', () => {
  assert.equal(stepNo('1.1'), 1);
  assert.equal(stepNo('1.01'), 1);
  assert.equal(stepNo('1.1A'), 1);
  assert.equal(stepNo('1.4B'), 4);
  assert.equal(stepNo('1.10'), 10);
  assert.equal(stepNo('1.13'), 13);
  assert.equal(stepNo('2.1'), null);
  assert.equal(stepNo(''), null);
  assert.equal(stepNo(null), null);
  assert.equal(stepCode(2), '1.02');
  assert.equal(stepCode(11), '1.11');
  assert.equal(phaseOf(4).key, 'po');
  assert.equal(phaseOf(9).key, 'inbound');
  assert.equal(phaseOf(13).key, 'payables');
});

test('viewing step: ?step inside the page range wins, else the page step', () => {
  assert.equal(resolveViewingStep('1.02', [1, 3], 3), 2);
  assert.equal(resolveViewingStep('1.08', [1, 3], 3), 3); // not this page's step
  assert.equal(resolveViewingStep(null, [1, 3], 2), 2);
  assert.equal(resolveViewingStep('junk', [4, 4], 4), 4);
  assert.equal(resolveViewingStep(null, [1, 3], 9), 3); // clamped
});

test('activity → step', () => {
  assert.equal(activityStep('INDENT', 'CREATE'), 1);
  assert.equal(activityStep('INDENT', 'SUBMIT'), 1);
  assert.equal(activityStep('INDENT', 'QUOTE_COMPARATIVE'), 2);
  assert.equal(activityStep('INDENT', 'APPROVE_QUOTATION'), 3);
  assert.equal(activityStep('INDENT', 'PO_CREATED'), 4);
  assert.equal(activityStep('PO', 'RELEASE'), 4);
  assert.equal(activityStep('PI', 'ADVANCE_PAYMENT'), 7);
  assert.equal(activityStep('VOUCHER', 'FINAL_PAYMENT'), 13);
  assert.equal(activityStep('GRN', 'CREATE'), 8);
});

const ME = { _id: 'u1', name: 'Priya' };
const GAURAV = { _id: 'u2', name: 'Gaurav' };
const timeline = [
  { action: 'CREATE', description: 'Indent created (draft) — 1 item(s)', actorId: 'u1', timestamp: '2026-12-08T10:00:00Z' },
  { action: 'SUBMIT', description: 'Submitted for approval', actorId: 'u1', timestamp: '2026-12-08T10:05:00Z' },
  { action: 'APPROVE', description: 'Indent approved', actorId: 'u2', timestamp: '2026-12-08T11:00:00Z' },
  { action: 'QUOTE_COMPARATIVE', description: 'Quote received', actorId: 'u9', timestamp: '2026-12-08T12:00:00Z' },
  { action: 'APPROVE_QUOTATION', description: '1 quotation approved', actorId: { _id: 'u3', name: 'Arpit' }, timestamp: '2026-12-08T13:00:00Z' },
];
const tasks = [
  { stepCode: '1.1A', stepLabel: 'Indent Approval', status: 'DONE', completedById: GAURAV, completedAt: '2026-12-08T11:00:01Z', doers: [GAURAV] },
  { stepCode: '1.2', stepLabel: 'Receive Quote & Comparative', status: 'DONE', completedById: null, completedByName: 'Vrutali', completedAt: '2026-12-08T12:00:01Z' },
  { stepCode: '1.4', stepLabel: 'Create PO', status: 'OPEN', openedAt: '2026-12-08T13:00:02Z', doers: [] },
];

test('history: activities + tasks, oldest first, step-tagged, actors resolved', () => {
  const h = buildHistory({ entityType: 'INDENT', timeline, tasks, me: ME });
  assert.equal(h.length, 8);
  assert.equal(h[h.length - 1].title, 'Waiting at step');
  assert.equal(h[h.length - 1].step, 4);
  const created = h.find((x) => x.title === 'Created');
  assert.equal(created.actor, 'Priya'); // signed-in user
  assert.equal(created.step, 1);
  assert.equal(h.find((x) => x.title === 'Approved').actor, 'Gaurav'); // from the task's doer
  assert.equal(h.find((x) => x.title === 'Quote comparative saved').actor, ''); // unknown → no name, never a wrong one
  assert.equal(h.find((x) => x.title === 'Quotation approved').actor, 'Arpit'); // populated actor
  const done = h.filter((x) => x.title === 'Status changed');
  assert.deepEqual(done.map((x) => x.step), [1, 2]);
  assert.deepEqual(done[0].transition, ['in-progress', 'COMPLETED']);
  assert.equal(done[1].actor, 'Vrutali');
});

test('steps 1.01 … viewed step only, each with its status', () => {
  const h = buildHistory({ entityType: 'INDENT', timeline, tasks, me: ME });
  const g1 = groupHistory(h, 1);
  assert.deepEqual(g1.groups.map((g) => [g.step, g.status]), [[1, 'done']]);
  assert.equal(g1.doneCount, 1);
  assert.ok(g1.groups[0].entries.every((e) => e.step === 1));
  assert.equal(g1.groups[0].doneBy, 'Gaurav');
  const g2 = groupHistory(h, 2);
  assert.deepEqual(g2.groups.map((g) => [g.step, g.status]), [[1, 'done'], [2, 'done']]);
  const g3 = groupHistory(h, 3);
  assert.deepEqual(g3.groups.map((g) => g.step), [1, 2, 3]);
  assert.equal(g3.groups[2].status, 'done'); // moved on to 1.04
  assert.equal(g3.activityCount, 7); // never the 1.04 entry
  const g4 = groupHistory(h, 4);
  assert.equal(g4.groups[3].status, 'current'); // open task at 1.04
  assert.equal(groupHistory(h, 4, { viewDone: true }).groups[3].status, 'done');
  assert.equal(groupHistory(h, 3, { viewDone: false }).groups[2].status, 'current');
  const meta = groupHistory(h, 2, { stepMeta: { 2: { planned: '2026-12-12', actual: '2026-12-08', delay: '4 day(s) early' } } });
  assert.equal(meta.groups[1].delay, '4 day(s) early');
});

test('several records: chain history up to the viewed step', () => {
  const h = buildHistory({
    sources: [
      { entityType: 'INDENT', ref: 'Ind-1', timeline, tasks },
      { entityType: 'PO', ref: 'PO-1', timeline: [{ action: 'CREATE', timestamp: '2026-12-09T10:00:00Z' }, { action: 'RELEASE', timestamp: '2026-12-09T11:00:00Z' }] },
      { entityType: 'GRN', ref: 'GRN-1', timeline: [{ action: 'CREATE', timestamp: '2026-12-10T10:00:00Z' }] },
    ],
    me: ME,
  });
  const g = groupHistory(h, 8);
  assert.equal(g.groups.length, 8);
  assert.deepEqual(g.groups.map((x) => x.status), ['done', 'done', 'done', 'done', 'none', 'none', 'none', 'current']);
  assert.ok(g.groups[3].entries.some((e) => e.ref === 'PO-1'));
  assert.equal(delayText('2026-12-12', '2026-12-08'), '4 day(s) early');
  assert.equal(delayText('2026-12-08', '2026-12-10'), '2 day(s) late');
});

test('link ids from ids or populated objects', () => {
  const l = linkIds({ poId: { _id: '6af6cf324e294465ffbda2ba', poNumber: 'X' }, indentIds: ['6af6cf324e294465ffbda2bb', '6af6cf324e294465ffbda2bb'], grnIds: [], invoiceId: null, piId: 'junk' });
  assert.deepEqual(l, { PO: ['6af6cf324e294465ffbda2ba'], INDENT: ['6af6cf324e294465ffbda2bb'] });
});

test('empty / missing data never throws', () => {
  assert.deepEqual(buildHistory({ entityType: 'PO' }), []);
  assert.deepEqual(buildHistory({ entityType: 'PO', timeline: null, tasks: null }), []);
  const g = groupHistory([], 4);
  assert.equal(g.doneCount, 0);
  assert.equal(g.groups.length, 4);
  assert.equal(g.groups[3].status, 'current');
});

test('record facts fill steps from existing fields, without doubling the log', () => {
  const ind = { _id: 'a', indentNumber: 'IND-1', approvalStatus: 'APPROVED', timestamp: '2026-01-01', approval: { approvedAt: '2026-01-02' },
    quoteStep: { actualAt: '2026-01-03' }, quotationApprovalStep: { actualAt: null } };
  const f = recordFacts('INDENT', ind);
  assert.deepEqual(f.map((x) => x.step), [1, 1, 2]);
  assert.equal(recordRef({ grnNumber: 'GRN-9', poNumber: 'PO-1' }, 'GRN'), 'GRN-9');
  const h = buildHistory({ sources: [{ entityType: 'INDENT', ref: 'IND-1', record: ind,
    timeline: [{ action: 'RECEIVE_QUOTE', timestamp: '2026-01-03' }], tasks: [] }] });
  assert.equal(h.filter((e) => e.step === 2).length, 1);
  assert.equal(h.filter((e) => e.step === 1 && e.kind === 'record').length, 2);
  assert.equal(groupHistory(h, 3).groups[0].status, 'done');
});

test('who did a step: latest matching activity, else the DONE task', () => {
  const me = { _id: '6af6cf324e294465ffbda2b1', name: 'Gaurav' };
  const tl = [
    { action: 'APPROVE_QUOTATION', actorId: '6af6cf324e294465ffbda2b9', timestamp: '2026-01-01' },
    { action: 'APPROVE_QUOTATION', actorId: me._id, timestamp: '2026-01-05' },
    { action: 'RECEIVE_QUOTE', actorId: '6af6cf324e294465ffbda2b9', timestamp: '2026-01-09' },
  ];
  assert.deepEqual(whoDid({ timeline: tl, actions: ['APPROVE_QUOTATION'], me, step: 3 }), { name: 'Gaurav', at: '2026-01-05' });
  const tasks = [{ stepCode: '1.3', status: 'DONE', completedByName: 'Priya', completedAt: '2026-01-06' }];
  assert.equal(whoDid({ timeline: [{ action: 'APPROVE_QUOTATION', actorId: '6af6cf324e294465ffbda2b9' }], actions: ['APPROVE_QUOTATION'], tasks, step: 3 }).name, 'Priya');
  assert.deepEqual(whoDid({ actions: ['APPROVE_QUOTATION'], step: 3 }), { name: '', at: null });
});
