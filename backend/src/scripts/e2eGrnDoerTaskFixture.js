/**
 * Fixture for ONE Purchase FMS "GRN" Doer Assignment task, worked from the doer's
 * own login on My FMS Tasks (Create GRN → the combined GRN + Incoming QC form).
 *
 *   1. node src/scripts/e2eGrnQcSaveFixture.js --seed      (drops + seeds ambika_e2e_grn_qc_save)
 *   2. e2eServer.js on that DB (PORT=5099, blanked AWS_* / BREVO / SMTP)
 *   3. node src/scripts/e2eGrnDoerTaskFixture.js --seed    (this file; idempotent, never drops)
 *   4. browser: frontend/e2e/grnDoerTask.e2e.mjs
 *   5. node src/scripts/e2eGrnDoerTaskFixture.js --verify  (DB oracle after the browser run)
 *
 * --seed: a doer user (no role → no permissions of their own), the Purchase plan's
 * GRN step set to that doer (lead time 1 day), the seeded POs marked APPROVED (the GRN
 * picker only offers approved POs), then waits for the task sync to open the GRN task
 * for PO-QS-UI. API_URL defaults to http://127.0.0.1:5099/api/v1.
 *
 * SAFETY: pinned to the localhost scratch DB below behind the shared e2e guard
 * (S3 + email must be off). It never reads MONGO_URI and never drops anything.
 */
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

import User from '../modules/auth/auth.model.js';
import VendorPurchaseOrder from '../modules/procurement/purchase-order/purchaseOrder.model.js';
import GoodsReceiptNote from '../modules/procurement/grn/grn.model.js';
import IncomingQC from '../modules/procurement/incoming-qc/incomingQc.model.js';
import { FmsTask } from '../modules/fms-doers/fmsDoer.model.js';

export const DB_NAME = 'ambika_e2e_grn_qc_save';
export const E2E_URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2eGrnDoerTaskFixture.js');
const PASSWORD = 'E2e@12345';
export const MANAGER = { email: 'grn-qc-save-e2e@test.local' };
export const DOER = { email: 'grn-doer-e2e@test.local', name: 'GRN Doer Dev', role: 'Store Manager', roles: [], mobile: '9000000091' };
export const TASK_PO = 'PO-QS-UI';
const API = (process.env.API_URL || 'http://127.0.0.1:5099/api/v1').replace(/\/+$/, '');

const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== DB_NAME) throw new Error('Connected to an unexpected database — aborting.');
};
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass }); console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const finish = async () => {
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await mongoose.disconnect();
  process.exit(failed ? 1 : 0);
};
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let token = '';
const call = async (method, path, body) => {
  const res = await fetch(`${API}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, data: json?.data, message: json?.message || '' };
};

const seed = async () => {
  await connect();
  const found = await User.findOne({ email: DOER.email });
  if (!found) await User.create({ ...DOER, password: PASSWORD, isActive: true });
  else await User.updateOne({ _id: found._id }, { $set: { name: DOER.name, role: DOER.role, roles: DOER.roles, isActive: true } });
  const doer = await User.findOne({ email: DOER.email }).lean();
  // The e2e GRN fixture seeds its POs as DRAFT; the GRN picker (and the task) need APPROVED.
  await VendorPurchaseOrder.updateMany({ poNumber: { $in: ['PO-QS-UI', 'PO-QS-UI2'] } }, { $set: { approvalStatus: 'APPROVED' } });

  const login = await call('POST', '/auth/login', { email: MANAGER.email, password: PASSWORD });
  token = login.data?.token || '';
  if (!token) throw new Error('manager login failed — is the e2e backend up on API_URL?');
  const plan = await call('PUT', '/fms-doers/plan/PURCHASE', {
    steps: [{ stepKey: 'GRN', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 1, unit: 'DAYS' } }],
    acknowledgeMissingPermission: true, applyToOpenTasks: true,
  });
  if (plan.status >= 400) throw new Error(`plan save → ${plan.status} ${plan.message}`);
  await call('POST', '/fms-doers/sync');
  let task = null;
  for (let i = 0; i < 40 && !task; i += 1) {
    const r = await call('GET', `/fms-doers/tasks?status=OPEN&stepKey=GRN&search=${TASK_PO}&limit=50`);
    task = (r.data || []).find((t) => t.entityRef === TASK_PO) || null;
    if (!task) { if (i === 5) await call('POST', '/fms-doers/sync'); await sleep(300); }
  }
  if (!task) throw new Error(`no OPEN GRN task opened for ${TASK_PO}`);
  console.log(JSON.stringify({
    ok: true, db: DB_NAME, doerLogin: DOER.email, password: PASSWORD, taskId: task._id, taskPo: task.entityRef,
    taskDoers: (task.doers || []).map((d) => d.name || d), dueAt: task.plannedAt,
  }, null, 2));
  await mongoose.disconnect();
};

/** DB oracle after the browser run: the GRN the doer saved + its QC, and the task state. */
const verify = async () => {
  await connect();
  const po = await VendorPurchaseOrder.findOne({ poNumber: TASK_PO }).lean();
  const grn = await GoodsReceiptNote.findOne({ poIds: po._id, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean();
  check('a GRN exists for the task PO', !!grn);
  const doer = await User.findOne({ email: DOER.email }).lean();
  check('…created by the doer', grn && String(grn.createdBy) === String(doer._id), String(grn?.createdBy));
  const line = (name) => (grn?.items || []).find((i) => i.itemName === name);
  console.log('  GRN lines:', JSON.stringify((grn?.items || []).map((i) => [i.itemName, i.invoiceQty, i.receivedQty])));
  check('GRN line A: Invoice 60 · Received 58 (manual edit kept)', line('QS Bolt M8')?.invoiceQty === 60 && line('QS Bolt M8')?.receivedQty === 58);
  check('GRN line B: Invoice 20 · Received 20 (auto-sync)', line('QS Nut M8')?.invoiceQty === 20 && line('QS Nut M8')?.receivedQty === 20);
  const qc = await IncomingQC.findOne({ grnId: grn?._id, isDeleted: { $ne: true } }).lean();
  const draft = grn?.qcDraft?.[0];
  const qi = (n) => (qc?.items || draft?.items || []).find((i) => i.itemName === n);
  console.log('  QC lines:', qc ? 'QC record' : 'qcDraft on GRN', JSON.stringify((qc?.items || draft?.items || []).map((i) => [i.itemName, i.receivedQty, i.acceptedQty, i.rejectedQty])));
  check('QC line A: Received 58 = Accepted 45 + Rejected 13', qi('QS Bolt M8')?.receivedQty === 58 && qi('QS Bolt M8')?.acceptedQty === 45 && qi('QS Bolt M8')?.rejectedQty === 13);
  check('QC line B: Received 20 = Accepted 20 + Rejected 0', qi('QS Nut M8')?.receivedQty === 20 && qi('QS Nut M8')?.acceptedQty === 20 && qi('QS Nut M8')?.rejectedQty === 0);
  const t = await FmsTask.findOne({ stepKey: 'GRN', entityRef: TASK_PO }).sort({ createdAt: -1 }).lean();
  console.log('  GRN task status after the run:', t?.status);
  await finish();
};

if (isEntry(import.meta.url)) {
  const run = { '--seed': seed, '--verify': verify }[process.argv[2]];
  if (!run) { console.error('Usage: e2eGrnDoerTaskFixture.js --seed | --verify'); process.exit(2); }
  run().then(() => { if (process.argv[2] === '--seed') process.exit(0); }).catch(async (e) => { console.error(e); await mongoose.disconnect().catch(() => {}); process.exit(1); });
}
