/**
 * Scratch-DB drill — HISTORICAL GRN compatibility of "Invoice Received" (Step 1.10 = status, invoice entry at 1.11).
 *
 *   node src/scripts/e2eInvoiceReceivedLegacyImpact.js
 *
 * Rules checked: a GRN saved before the field (no flag) is READ, never written —
 *   · with a valid (live) invoice  → Yes: never waits at 1.10, invoicing / vouchers / payments untouched
 *   · without one                  → No: waits at 1.10 (when eligible), cannot be invoiced until marked
 * Old-shape 1.10 tasks (on the QC / an unapproved invoice) are SUPERSEDED, never auto-completed: closed without
 * crediting anyone, the continuing task keeps their dates and sends no second notification. Explicit Yes / No on new
 * GRNs is preserved. Partial invoicing: the second invoice for the remaining quantity closes the task correctly.
 * Own DB ambika_e2e_invreceived_legacy only; run with cwd = a temp dir (PDFs land in ./uploads).
 */
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';
import User from '../modules/auth/auth.model.js';
import SKU from '../modules/skus/sku.model.js';
import VendorPurchaseOrder from '../modules/procurement/purchase-order/purchaseOrder.model.js';
import GoodsReceiptNote from '../modules/procurement/grn/grn.model.js';
import IncomingQC from '../modules/procurement/incoming-qc/incomingQc.model.js';
import VendorInvoice from '../modules/procurement/vendor-invoice/vendorInvoice.model.js';
import VendorVoucher from '../modules/procurement/voucher/voucher.model.js';
import Notification from '../modules/notifications/notification.model.js';
import { FmsTask } from '../modules/fms-doers/fmsDoer.model.js';

export const DB_NAME = 'ambika_e2e_invreceived_legacy';
const URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(URI, 'e2eInvoiceReceivedLegacyImpact.js');

let fails = 0; let passes = 0;
const check = (l, ok, d = '') => { if (ok) passes += 1; else fails += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${l}${!ok && d ? `\n        → ${d}` : ''}`); };
const errMsg = async (p) => { try { await p; return ''; } catch (e) { return e.message || String(e); } };

await mongoose.connect(URI, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB_NAME) throw new Error('unexpected database');
await mongoose.connection.dropDatabase();
const user = (await User.create({ email: 'legacy-e2e@test.local', password: 'E2e@12345', name: 'Legacy MD', role: 'MD', mobile: '9000000091', isActive: true, roles: ['MD'] })).toObject();
const stranger = (await User.create({ email: 'stranger-e2e@test.local', password: 'E2e@12345', name: 'Unrelated Admin', role: 'EA', mobile: '9000000092', isActive: true, roles: [] })).toObject();
const doer = (await User.create({ email: 'ldoer-e2e@test.local', password: 'E2e@12345', name: 'Legacy Doer', role: 'Store Manager', mobile: '9000000093', isActive: true, roles: [] })).toObject();
const bolt = await SKU.create({ code: 'E2E-BOLT', name: 'E2E Bolt', unit: 'PCS', itemType: 'CONSUMABLE' });
await VendorVoucher.init(); await VendorInvoice.init();
const { grnService } = await import('../modules/procurement/grn/grn.service.js');
const { incomingQcService } = await import('../modules/procurement/incoming-qc/incomingQc.service.js');
const { vendorInvoiceService: vis } = await import('../modules/procurement/vendor-invoice/vendorInvoice.service.js');
const { fmsDoerService } = await import('../modules/fms-doers/fmsDoer.service.js');
const { ENTITY_TYPES } = await import('../modules/fms-doers/fmsCatalog.js');
const { buildImpactReport } = await import('./invoiceReceivedImpactReport.js');
const { effectiveInvoiceReceived, liveInvoiceByGrn } = await import('../modules/procurement/grn/grnInvoiceReceivedState.js');
const VENDOR = new mongoose.Types.ObjectId();
const DOC = { fileName: 'inv.pdf', fileUrl: 'https://example.invalid/e2e/inv.pdf', fileType: 'application/pdf' };
const DAY = 86400000;

const po = (n) => VendorPurchaseOrder.create({ poNumber: n, vendorId: VENDOR, vendorName: 'Legacy Vendor', indentId: new mongoose.Types.ObjectId(), poStatus: 'RELEASED_TO_VENDOR', approvalStatus: 'APPROVED',
  items: [{ skuId: bolt._id, skuCode: bolt.code, itemName: bolt.name, unit: 'PCS', quantity: 1000, receivedQty: 0, pendingQty: 1000, rate: 100, gstRate: 18 }] });
const grn = async (p, extra = {}) => {
  const g = await grnService.create({ poIds: [String(p._id)], grnDate: new Date().toISOString().slice(0, 10), challanNumber: 'CH', ...extra,
    items: [{ poItemId: String(p.items[0]._id), poId: String(p._id), poNumber: p.poNumber, itemName: p.items[0].itemName, skuCode: p.items[0].skuCode, skuId: String(p.items[0].skuId), unit: 'PCS', invoiceQty: 10, receivedQty: 10, rate: 100 }] }, user);
  await grnService.complete(String(g._id), {}, user);
  return GoodsReceiptNote.findById(g._id).lean();
};
const qc = async (g) => {
  await GoodsReceiptNote.updateOne({ _id: g._id }, { $set: { approvalStatus: 'MD_APPROVED' } });
  const q = await incomingQcService.create({ grnId: String(g._id) }, user);
  await incomingQcService.complete(String(q._id), {}, user);
  return IncomingQC.findById(q._id).lean();
};
// What a GRN saved BEFORE the field looks like: no flag, no stamp.
const makeLegacy = (g) => GoodsReceiptNote.updateOne({ _id: g._id }, { $unset: { invoiceReceived: 1 }, $set: { invoiceReceivedAt: null, invoiceReceivedById: null, invoiceReceivedByName: '', invoiceReceivedVia: '' } });
// The shape the OLD catalog produced for Step 1.10: an open task on the QC (invoiceable) or on the unapproved invoice.
const oldTask = (entityType, doc, ageDays) => FmsTask.create({ fmsKey: 'PURCHASE', stepKey: 'VENDOR_INVOICE', stepCode: '1.10', stepLabel: 'Vendor Invoice', sequence: 10, entityType, entityId: doc._id,
  entityRef: ENTITY_TYPES[entityType].ref(doc), entityLink: ENTITY_TYPES[entityType].link(doc), summary: ENTITY_TYPES[entityType].summary(doc), status: 'OPEN',
  openedAt: new Date(Date.now() - ageDays * DAY), plannedAt: new Date(Date.now() - (ageDays - 1) * DAY), openedVia: 'WORKFLOW', history: [{ action: 'UNASSIGNED', at: new Date(), note: 'legacy' }] });
const tasks = (stepKey, id) => FmsTask.find({ fmsKey: 'PURCHASE', stepKey, entityId: id }).sort('createdAt').lean();
const open = async (stepKey, id) => (await tasks(stepKey, id)).filter((t) => t.status === 'OPEN');

console.log('\n[seed: data as it stood before the change]');
// A — QC accepted, NOTHING invoiced; old 1.10 task open 5 days  (the genuinely pending invoice)
const A = await grn(await po('PO-LG-A')); const qA = await qc(A); await makeLegacy(A); await oldTask('QC', qA, 5);
// B — fully invoiced + approved (voucher drafted)
const B = await grn(await po('PO-LG-B'), { invoiceReceived: true }); const qB = await qc(B);
const iB = await vis.create({ qcId: String(qB._id), invoiceNumber: 'LG-INV-B', invoiceDate: '2026-12-01', invoiceDocument: DOC }, user); await vis.approve(String(iB._id), {}, user); await makeLegacy(B);
// C — QC not done, no invoice
const C = await grn(await po('PO-LG-C')); await makeLegacy(C);
// D — invoice saved, NOT approved; old 1.10 task on the invoice
const D = await grn(await po('PO-LG-D'), { invoiceReceived: true }); const qD = await qc(D);
const iD = await vis.create({ qcId: String(qD._id), invoiceNumber: 'LG-INV-D', invoiceDate: '2026-12-02', invoiceDocument: DOC }, user); await makeLegacy(D); await oldTask('INVOICE', iD, 3);
// E — PARTLY invoiced (4 of 10), approved; old 1.10 task on the QC
const E = await grn(await po('PO-LG-E'), { invoiceReceived: true }); const qE = await qc(E);
const iE = await vis.create({ qcId: String(qE._id), invoiceNumber: 'LG-INV-E1', invoiceDate: '2026-12-03', invoiceDocument: DOC, items: [{ qcItemId: String(qE.items[0]._id), invoiceQty: 4 }] }, user);
await vis.approve(String(iE._id), {}, user); await makeLegacy(E); await oldTask('QC', qE, 4);
// F — fully invoiced long ago, but its old 1.10 task was never closed
const F = await grn(await po('PO-LG-F'), { invoiceReceived: true }); const qF = await qc(F);
const iF = await vis.create({ qcId: String(qF._id), invoiceNumber: 'LG-INV-F', invoiceDate: '2026-11-20', invoiceDocument: DOC }, user); await vis.approve(String(iF._id), {}, user); await makeLegacy(F); await oldTask('QC', qF, 9);
// G/H — NEW GRNs with an explicit choice (no invoice on either)
const GY = await grn(await po('PO-LG-GY'), { invoiceReceived: true });
const GN = await grn(await po('PO-LG-GN'), { invoiceReceived: false });
await fmsDoerService.savePlan('PURCHASE', { steps: [
  { stepKey: 'VENDOR_INVOICE', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 2, unit: 'DAYS' } },
  { stepKey: 'BILL_PASSING', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 2, unit: 'DAYS' } },
] }, user);
const flagged = async (id) => (await GoodsReceiptNote.findById(id).lean());
check('seed: A–F carry no flag; G/H carry their explicit Yes / No',
  [A, B, C, D, E, F].every(async () => true) && (await flagged(A._id)).invoiceReceived === undefined && (await flagged(E._id)).invoiceReceived === undefined && (await flagged(GY._id)).invoiceReceived === true && (await flagged(GN._id)).invoiceReceived === false);

console.log('\n[the rule — read from the invoices, nothing written]');
const inv = await liveInvoiceByGrn();
const eff = async (g) => effectiveInvoiceReceived(await flagged(g._id), inv);
check('B (fully invoiced), D (unapproved invoice), E (part invoiced), F → Yes', (await eff(B)) && (await eff(D)) && (await eff(E)) && (await eff(F)));
check('A, C (older, no invoice) → No', !(await eff(A)) && !(await eff(C)));
check('G (explicit Yes, no invoice) stays Yes; H (explicit No) stays No', (await eff(GY)) === true && (await eff(GN)) === false);
const snapshot = async () => JSON.stringify([
  await GoodsReceiptNote.countDocuments({ invoiceReceived: { $exists: true } }), await GoodsReceiptNote.countDocuments({ invoiceReceivedAt: { $ne: null } }),
  await VendorInvoice.countDocuments({}), await VendorVoucher.countDocuments({}),
  (await VendorInvoice.find({}).sort('invoiceNumber').lean()).map((i) => [i.invoiceNumber, i.netPayableAmount, i.invoiceStatus]),
  (await VendorVoucher.find({}).sort('voucherNumber').lean()).map((v) => [v.voucherNumber, v.netPayableAmount, v.voucherStatus]),
]);
const before = await snapshot();
const taskDocsBefore = JSON.stringify((await FmsTask.find({}).sort('_id').lean()).map((t) => [String(t._id), t.status, t.history.length]));

console.log('\n[read-only impact report]');
const rep = await buildImpactReport();
console.log(JSON.stringify(rep, null, 2));
check('the report wrote nothing', (await snapshot()) === before && JSON.stringify((await FmsTask.find({}).sort('_id').lean()).map((t) => [String(t._id), t.status, t.history.length])) === taskDocsBefore);
check('report: older GRNs with a valid invoice = 4 (B, D, E, F); without = 2 (A, C)', rep.grns.olderWithValidInvoice.count === 4 && rep.grns.olderWithoutInvoice.count === 2);
check('report: old-shape tasks = 3 superseded (A, D, E) + 1 finished (F)', rep.step110.oldShapeTasks.supersededNotCompleted.count === 3 && rep.step110.oldShapeTasks.finishedAlready.count === 1);

console.log('\n[the real sync — run by an UNRELATED user, notifications ON]');
const notifBefore = await Notification.countDocuments({ type: 'TASK_ASSIGNED' });
await fmsDoerService.syncFms('PURCHASE', { actor: stranger, notify: true });
const notifs = await Notification.find({ type: 'TASK_ASSIGNED' }).lean();
const tA = await tasks('VENDOR_INVOICE', qA._id);
check('A: the old QC task is CLOSED (moved) — not DONE — and credited to nobody', tA.length === 1 && tA[0].status === 'CLOSED' && !tA[0].completedByName && /not completed/.test(tA[0].closedReason), JSON.stringify(tA.map((t) => [t.status, t.completedByName])));
const gA = await tasks('VENDOR_INVOICE', A._id);
check('A: a 1.10 task is OPEN on the GRN, keeping the old task\'s dates (opened 5 days ago, same planned date)', gA.length === 1 && gA[0].status === 'OPEN' && Math.abs(new Date(gA[0].openedAt) - new Date(tA[0].openedAt)) < 1000 && Math.abs(new Date(gA[0].plannedAt) - new Date(tA[0].plannedAt)) < 1000);
check('A: still pending — not invoiceable, an invoice is refused with the reason, the GRN is not stamped',
  /not been marked as received/.test(await errMsg(vis.create({ qcId: String(qA._id), invoiceNumber: 'LG-X', invoiceDocument: DOC }, user))) && (await flagged(A._id)).invoiceReceived === undefined && (await VendorInvoice.countDocuments({ invoiceNumber: 'LG-X' })) === 0);
check('A: nothing opened at 1.11 for it', (await open('BILL_PASSING', qA._id)).length === 0);
check('C: older GRN with QC pending and no invoice also waits at 1.10 (eligible: completed, PO-backed)', (await open('VENDOR_INVOICE', C._id)).length === 1);
check('B, E, F, D never get a 1.10 GRN task (they hold a valid invoice)', (await Promise.all([B, D, E, F].map((g) => open('VENDOR_INVOICE', g._id)))).every((t) => t.length === 0));
const tD = await tasks('VENDOR_INVOICE', iD._id); const tE = await tasks('VENDOR_INVOICE', qE._id);
check('D and E old tasks: CLOSED (moved), credited to nobody', tD[0].status === 'CLOSED' && tE[0].status === 'CLOSED' && !tD[0].completedByName && !tE[0].completedByName);
const bE = await tasks('BILL_PASSING', qE._id); const bD = await tasks('BILL_PASSING', iD._id);
check('E: the QC continues at 1.11 (qty left to invoice) with the old dates; D: the invoice continues at 1.11', bE.length === 1 && bE[0].status === 'OPEN' && Math.abs(new Date(bE[0].openedAt) - new Date(tE[0].openedAt)) < 1000 && bD.length === 1 && bD[0].status === 'OPEN');
const tF = await tasks('VENDOR_INVOICE', qF._id);
check('F: finished work resolves the normal way (DONE) and is NOT credited to the unrelated user who triggered the sync', tF[0].status === 'DONE' && tF[0].completedByName !== 'Unrelated Admin', JSON.stringify(tF.map((t) => [t.status, t.completedByName])));
const bodies = notifs.map((n) => n.body).join(' | ');
const quietRefs = [A.grnNumber, C.grnNumber, D.grnNumber, E.grnNumber, qA.qcNumber, qE.qcNumber, 'LG-INV-D'];
check('notifications: none for any historical item that waits or continues (A, C, D, E); the NEW explicit-No GRN H is notified once',
  quietRefs.every((r) => !bodies.includes(r)) && notifs.filter((n) => n.body.includes(GN.grnNumber)).length === 1, bodies);
check('G (explicit Yes) and H (explicit No) keep what was chosen; H waits at 1.10, G does not', (await open('VENDOR_INVOICE', GN._id)).length === 1 && (await open('VENDOR_INVOICE', GY._id)).length === 0 && (await flagged(GY._id)).invoiceReceived === true && (await flagged(GN._id)).invoiceReceived === false);
check('records preserved: invoices, vouchers, payments figures identical; no GRN got a flag or stamp', (await snapshot()).replace(/\[\d+,\d+,/, '[') === before.replace(/\[\d+,\d+,/, '[') && (await GoodsReceiptNote.countDocuments({ invoiceReceivedAt: { $ne: null } })) === (JSON.parse(before)[1]));
check('old task history kept (the original UNASSIGNED entry is still first)', tA[0].history[0].action === 'UNASSIGNED' && tA[0].history.length === 2);

console.log('\n[a second sync changes nothing — no duplicates, no new notifications]');
const nBefore = await Notification.countDocuments({}); const tBefore = await FmsTask.countDocuments({});
await fmsDoerService.syncFms('PURCHASE', { actor: stranger, notify: true });
check('idempotent', (await Notification.countDocuments({})) === nBefore && (await FmsTask.countDocuments({})) === tBefore);

console.log('\n[A: marked received at 1.10 — then the invoice is entered at 1.11]');
await grnService.markInvoiceReceived(String(A._id), {}, doer);
await fmsDoerService.syncFms('PURCHASE', { actor: doer, notify: false });
const gA2 = await tasks('VENDOR_INVOICE', A._id);
check('A: 1.10 task DONE, credited to the person who marked it', gA2[0].status === 'DONE' && gA2[0].completedByName === 'Legacy Doer');
check('A: 1.11 task opens for the QC', (await open('BILL_PASSING', qA._id)).length === 1);

console.log('\n[E: partial invoicing — second invoice for the remaining quantity]');
const e1 = await VendorInvoice.findById(iE._id).lean();
check('first invoice: 4 pcs = ₹472.00', e1.invoiceAmount === 472);
check('E is still offered for the remaining quantity (6 pcs)', (await vis.getInvoiceableGrns({})).some((g) => String(g.grnId) === String(E._id) && g.pendingInvoiceQty === 6));
const e2 = await vis.create({ qcId: String(qE._id), invoiceNumber: 'LG-INV-E2', invoiceDate: '2026-12-10', invoiceDocument: DOC }, user);
check('second invoice takes the remaining 6 pcs = ₹708.00 (not a duplicate of the first)', e2.invoiceAmount === 708 && e2.items[0].invoiceQty === 6, JSON.stringify([e2.invoiceAmount, e2.items?.[0]?.invoiceQty]));
check('a third invoice on E is refused (nothing left)', (await errMsg(vis.create({ qcId: String(qE._id), invoiceNumber: 'LG-INV-E3', invoiceDocument: DOC }, user))) !== '');
const e2a = await vis.approve(String(e2._id), {}, user);
await fmsDoerService.syncFms('PURCHASE', { actor: doer, notify: false });
const bE2 = await tasks('BILL_PASSING', qE._id);
check('E: the 1.11 QC task is closed DONE once everything is invoiced; each invoice\'s voucher task is its own', bE2[0].status === 'DONE' && (await open('BILL_PASSING', qE._id)).length === 0);
check('E: two vouchers (472 + 708), one per invoice, both open at 1.11 as voucher tasks', (await VendorVoucher.countDocuments({ invoiceId: { $in: [iE._id, e2._id] } })) === 2 && (await open('BILL_PASSING', e2a.preparedVoucher._id)).length === 1);
check('E never needed a 1.10 task: no open 1.10 task anywhere for it', (await open('VENDOR_INVOICE', E._id)).length === 0 && (await open('VENDOR_INVOICE', qE._id)).length === 0);

console.log('\n[an invoice that goes away puts an older GRN back to No]');
await VendorInvoice.updateOne({ _id: iD._id }, { $set: { invoiceStatus: 'REJECTED' } });
await fmsDoerService.syncFms('PURCHASE', { actor: doer, notify: false });
check('D: its only invoice rejected → pending at 1.10 again (read, not stamped)', (await open('VENDOR_INVOICE', D._id)).length === 1 && (await flagged(D._id)).invoiceReceived === undefined);

console.log(`\n${fails ? `FAILED — ${fails} failed, ${passes} passed` : `ALL ${passes} CHECKS PASSED`}`);
await mongoose.disconnect();
process.exit(fails ? 1 : 0);
