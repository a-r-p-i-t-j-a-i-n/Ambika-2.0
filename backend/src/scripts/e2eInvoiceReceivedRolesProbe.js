/**
 * Who can do what at Step 1.10 / 1.11 — a probe, not a policy. Run against an e2eServer on the invoice-received
 * scratch DB (seeded with e2eInvoiceReceivedFixture.js --seed-ui):
 *
 *   PROBE_API=http://127.0.0.1:5099/api/v1 node src/scripts/e2eInvoiceReceivedRolesProbe.js
 *
 * It creates four throw-away users in the scratch DB (assigned doer = the seeded Store Manager, a buddy, an
 * unrelated user with NO roles, a user who is only granted procurement.editGrn) and records what each can do on the
 * new endpoints. The expected column is how the same step behaved before this change (invoice create / approve were
 * `protect` only; correcting a completed GRN needs procurement.editGrn).
 */
import mongoose from 'mongoose';
import { assertE2ESafe } from './e2eSafety.js';
import User from '../modules/auth/auth.model.js';
import GoodsReceiptNote from '../modules/procurement/grn/grn.model.js';
import { fmsDoerService } from '../modules/fms-doers/fmsDoer.service.js';

const DB = 'ambika_e2e_invreceived';
const URI = `mongodb://127.0.0.1:27017/${DB}`;
assertE2ESafe(URI, 'e2eInvoiceReceivedRolesProbe.js');
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
await mongoose.connect(URI, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB) throw new Error('unexpected database');

let fails = 0; let passes = 0;
const check = (l, ok, d = '') => { if (ok) passes += 1; else fails += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${l}${d ? `  — ${d}` : ''}`); };
const mk = (email, name, extra = {}) => User.create({ email, password: 'E2e@12345', name, role: 'Store Manager', roles: [], mobile: `90000${Math.floor(10000 + Math.random() * 89999)}`, isActive: true, ...extra });
const doer = await User.findOne({ email: 'invreceived-doer@test.local' });
const md = await User.findOne({ email: 'invreceived-e2e@test.local' });
const buddy = await mk('invr-buddy@test.local', 'Invoice Buddy');
const nobody = await mk('invr-nobody@test.local', 'Unrelated User', { role: 'EA' });
const editor = await mk('invr-editor@test.local', 'GRN Editor', { role: 'EA', permissionGrants: ['procurement.editGrn'] });
// Buddy on step 1.10 in addition to the seeded doer.
await fmsDoerService.savePlan('PURCHASE', { steps: [
  { stepKey: 'VENDOR_INVOICE', doerIds: [String(doer._id)], buddyIds: [String(buddy._id)], leadTime: { value: 1, unit: 'DAYS' } },
  { stepKey: 'BILL_PASSING', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 1, unit: 'DAYS' } },
] }, md.toObject());
await fmsDoerService.applyPlanToOpenTasks('PURCHASE', { reason: 'probe: buddy added' }, md.toObject()); // a saved plan applies to new tasks; open ones take it only when applied
await fmsDoerService.syncFms('PURCHASE', { actor: md.toObject(), notify: false });

const login = async (email) => (await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'E2e@12345' }) })).json()).data.token;
const call = async (tok, method, url, body) => { const r = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const T = { doer: await login(doer.email), buddy: await login(buddy.email), nobody: await login(nobody.email), editor: await login(editor.email), md: await login(md.email) };

const grns = async (tok) => (await call(tok, 'GET', '/procurement/grns?limit=100')).data.data || [];
const gOf = async (n) => (await grns(T.md)).find((g) => g.grnNumber === `AGL/GRN-00${n}/26-27`);

console.log('\n[My FMS Tasks — who sees the 1.10 tasks]');
const mine = async (tok) => ((await call(tok, 'GET', '/fms-doers/tasks/mine')).data.data || []).filter((t) => t.stepKey === 'VENDOR_INVOICE' && t.status === 'OPEN');
const dT = await mine(T.doer); const bT = await mine(T.buddy); const nT = await mine(T.nobody);
check('assigned doer sees the open 1.10 tasks (GRN-002, 004, 006) as main doer', dT.length === 3 && dT.every((t) => t.asBuddy === false), dT.map((t) => t.entityRef).join(','));
check('buddy sees the same tasks as buddy', bT.length === 3 && bT.every((t) => t.asBuddy === true));
check('an unrelated user sees none', nT.length === 0);

console.log('\n[Mark Invoice Received — same openness as the old invoice step (login only, no step doer enforcement)]');
const g2 = await gOf(2); const g4 = await gOf(4); const g6 = await gOf(6);
const rDoer = await call(T.doer, 'POST', `/procurement/grns/${g2._id}/invoice-received`, {});
const rBuddy = await call(T.buddy, 'POST', `/procurement/grns/${g4._id}/invoice-received`, {});
const rNobody = await call(T.nobody, 'POST', `/procurement/grns/${g6._id}/invoice-received`, {});
check('assigned doer can mark', rDoer.status === 200, String(rDoer.status));
check('buddy can mark', rBuddy.status === 200, String(rBuddy.status));
check('a user with no roles can mark too (as they could create an invoice before) — NOT a change, report as open policy question', rNobody.status === 200, String(rNobody.status));
await fmsDoerService.syncFms('PURCHASE', { actor: md.toObject(), notify: false });
const doneBy = await mongoose.connection.collection('fmstasks').find({ stepKey: 'VENDOR_INVOICE', entityType: 'GRN', status: 'DONE' }).toArray();
console.log('        DONE-by on the 1.10 tasks:', doneBy.map((t) => `${t.entityRef}: ${t.completedByName}`).join(' | '));

console.log('\n[Correction of the flag needs procurement.editGrn — unchanged policy]');
const g3 = await gOf(3);
const noEdit = await call(T.nobody, 'PATCH', `/procurement/grns/${g3._id}/correct`, { reason: 'probe', invoiceReceived: false });
check('no editGrn permission → 403 on /correct', noEdit.status === 403, String(noEdit.status));
const withEdit = await call(T.editor, 'PATCH', `/procurement/grns/${g3._id}/correct`, { reason: 'probe: invoice had not actually arrived', invoiceReceived: false });
check('editGrn holder can flip Yes → No while no invoice exists', withEdit.status === 200 && (await GoodsReceiptNote.findById(g3._id).lean()).invoiceReceived === false, `${withEdit.status} ${JSON.stringify(withEdit.data).slice(0, 120)}`);

console.log('\n[Step 1.11 — invoice entry has the same openness as before]');
const inv = await call(T.nobody, 'GET', '/procurement/vendor-invoices/invoiceable-grns');
check('a no-role user can read the invoiceable GRNs (as before)', inv.status === 200);

console.log(`\n${fails ? `FAILED — ${fails} failed, ${passes} passed` : `ALL ${passes} CHECKS PASSED`}`);
await mongoose.disconnect();
process.exit(fails ? 1 : 0);
