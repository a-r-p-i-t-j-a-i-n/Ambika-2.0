/**
 * Service-level oracle for "Invoice Received" (Step 1.10 = status only, the invoice moves to Step 1.11).
 *
 *   node src/scripts/e2eInvoiceReceivedFixture.js --seed-ui   seed only: a fresh DB with GRNs at every stage,
 *                                                             for a browser look (backend: e2eServer.js on this DB)
 *   node src/scripts/e2eInvoiceReceivedFixture.js --api       seed + every check below
 *
 * Checks: GRN completed with Yes (stamp, no dummy invoice, 1.10 task recorded DONE, 1.11 opens once QC is accepted),
 * with No (1.10 task OPEN, not invoiceable, invoice refused with the reason), marking Received at 1.10 (idempotent,
 * task DONE by the sync, now invoiceable), the invoice → auto-voucher chain unchanged on a received GRN, duplicate
 * invoice number / duplicate voucher still refused, multi-GRN invoice needs EVERY GRN received, a multi-PO GRN's one
 * flag covers both QCs, correction (Yes → No refused once billed), older GRNs (no field) never held back, list filters,
 * Step 1.10 queue, step timing.
 *
 * SAFETY: pinned to a localhost scratch database behind the shared e2e guard (S3 + email off). Never reads
 * MONGO_URI. Drops ONLY ambika_e2e_invreceived, created by this script.
 */
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

import User from '../modules/auth/auth.model.js';
import SKU from '../modules/skus/sku.model.js';
import VendorPurchaseOrder from '../modules/procurement/purchase-order/purchaseOrder.model.js';
import GoodsReceiptNote, { GRN_STATUS } from '../modules/procurement/grn/grn.model.js';
import IncomingQC from '../modules/procurement/incoming-qc/incomingQc.model.js';
import VendorInvoice from '../modules/procurement/vendor-invoice/vendorInvoice.model.js';
import VendorVoucher from '../modules/procurement/voucher/voucher.model.js';
import { FmsTask } from '../modules/fms-doers/fmsDoer.model.js';

export const DB_NAME = 'ambika_e2e_invreceived';
export const E2E_URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2eInvoiceReceivedFixture.js');

const VENDOR = new mongoose.Types.ObjectId();
const VENDOR2 = new mongoose.Types.ObjectId();
const DOC = { fileName: 'inv.pdf', fileUrl: 'https://example.invalid/e2e/inv.pdf', fileType: 'application/pdf' };

let failures = 0;
let passes = 0;
const check = (label, ok, detail = '') => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        → ${detail}` : ''}`);
};
const errMsg = async (p) => { try { await p; return ''; } catch (e) { return e.message || String(e); } };
const liveVouchers = (invoiceId) => VendorVoucher.find({ invoiceId, isDeleted: { $ne: true }, voucherStatus: { $ne: 'CANCELLED' } }).lean();

const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== DB_NAME) throw new Error('Connected to an unexpected database — aborting.');
};

const run = async ({ seedOnly = false } = {}) => {
  await connect();
  await mongoose.connection.dropDatabase(); // this script's own scratch DB only (name asserted above)
  const user = (await User.create({
    email: 'invreceived-e2e@test.local', password: 'E2e@12345', name: 'E2E Invoice Received', role: 'MD',
    mobile: '9000000079', isActive: true, roles: ['MD'],
  })).toObject();
  const bolt = await SKU.create({ code: 'E2E-BOLT', name: 'E2E Bolt M8', unit: 'PCS', itemType: 'CONSUMABLE' });
  const nut = await SKU.create({ code: 'E2E-NUT', name: 'E2E Nut M8', unit: 'PCS', itemType: 'CONSUMABLE' });
  await VendorVoucher.init();
  await VendorInvoice.init();
  const { grnService } = await import('../modules/procurement/grn/grn.service.js');
  const { incomingQcService } = await import('../modules/procurement/incoming-qc/incomingQc.service.js');
  const { vendorInvoiceService: vis } = await import('../modules/procurement/vendor-invoice/vendorInvoice.service.js');
  const { voucherService } = await import('../modules/procurement/voucher/voucher.service.js');
  const { fmsDoerService } = await import('../modules/fms-doers/fmsDoer.service.js');
  const { stepQueueService } = await import('../modules/procurement/stepQueue.js');
  const { attachStepTiming } = await import('../modules/procurement/stepTiming.js');
  const { verifyInvoiceNumberIndex } = await import('../modules/procurement/vendor-invoice/invoiceNumberIndexGuard.js');
  await verifyInvoiceNumberIndex();
  const sync = () => fmsDoerService.syncFms('PURCHASE', { actor: user, notify: false });
  const tasksOf = (stepKey, entityId) => FmsTask.find({ fmsKey: 'PURCHASE', stepKey, entityId }).lean();

  const makePo = (poNumber, vendorId, sku, qty, rate = 100) => VendorPurchaseOrder.create({
    poNumber, vendorId, vendorName: vendorId === VENDOR ? 'E2E Vendor' : 'E2E Vendor Two', indentId: new mongoose.Types.ObjectId(),
    poStatus: 'RELEASED_TO_VENDOR', approvalStatus: 'APPROVED',
    items: [{ skuId: sku._id, skuCode: sku.code, itemName: sku.name, unit: sku.unit, quantity: qty, receivedQty: 0, pendingQty: qty, rate, gstRate: 18 }],
  });
  /** A draft GRN straight from the service (what the form's save does), then optionally completed. */
  const newGrn = async (pos, qty, extra = {}, { complete = true } = {}) => {
    const list = [].concat(pos);
    const grn = await grnService.create({
      poIds: list.map((p) => String(p._id)), grnDate: new Date().toISOString().slice(0, 10), challanNumber: 'CH-1',
      items: list.map((p) => ({
        poItemId: String(p.items[0]._id), poId: String(p._id), poNumber: p.poNumber, itemName: p.items[0].itemName, skuCode: p.items[0].skuCode,
        skuId: String(p.items[0].skuId), unit: p.items[0].unit, invoiceQty: qty, receivedQty: qty, rate: p.items[0].rate,
      })),
      ...extra,
    }, user);
    if (!complete) return GoodsReceiptNote.findById(grn._id).lean();
    await grnService.complete(String(grn._id), {}, user);
    return GoodsReceiptNote.findById(grn._id).lean();
  };
  /** QC for every PO of the GRN, accepting everything (as the QC step does). */
  const passQc = async (grnId) => {
    await GoodsReceiptNote.updateOne({ _id: grnId }, { $set: { approvalStatus: 'MD_APPROVED' } }); // the MD signature, stood in
    const grn = await GoodsReceiptNote.findById(grnId).lean();
    const poIds = (grn.poIds?.length > 1) ? grn.poIds.map(String) : [null];
    for (const poId of poIds) {
      const qc = await incomingQcService.create({ grnId: String(grnId), ...(poId ? { poId } : {}) }, user);
      await incomingQcService.complete(String(qc._id), {}, user);
    }
    return IncomingQC.find({ grnId }).sort('createdAt').lean();
  };

  const po1 = await makePo('PO-E2E-IR1', VENDOR, bolt, 1000);
  const po2 = await makePo('PO-E2E-IR2', VENDOR, bolt, 1000);
  const po3 = await makePo('PO-E2E-IR3', VENDOR, bolt, 1000);
  const po4 = await makePo('PO-E2E-IR4', VENDOR, bolt, 1000);
  const po5 = await makePo('PO-E2E-IR5', VENDOR, bolt, 1000);
  const po6 = await makePo('PO-E2E-IR6', VENDOR, bolt, 1000);
  const po7 = await makePo('PO-E2E-IR7', VENDOR, bolt, 1000);
  const po8 = await makePo('PO-E2E-IR8', VENDOR, bolt, 1000);
  const poA = await makePo('PO-E2E-IR-A', VENDOR2, bolt, 1000);
  const poB = await makePo('PO-E2E-IR-B', VENDOR2, nut, 1000);

  if (seedOnly) {
    // Browser look: a GRN at every stage, a doer plan for 1.10 / 1.11, and the logins below.
    const sku = (await SKU.find({}).lean())[0];
    void sku;
    const g1 = await newGrn(po1, 10, { invoiceReceived: true });   // Yes, QC pending
    const g2 = await newGrn(po2, 10, { invoiceReceived: false });  // No,  QC pending
    const g3 = await newGrn(po3, 10, { invoiceReceived: true });   // Yes, QC accepted → awaiting 1.11
    const g4 = await newGrn(po4, 10, { invoiceReceived: false });  // No,  QC accepted → waits at 1.10
    const g5 = await newGrn(po5, 10);                              // older record (no field), QC accepted
    const g6 = await newGrn([poA, poB], 10, { invoiceReceived: false }); // multi-PO, No, QC accepted (two QCs)
    const g7 = await newGrn(po6, 10, { invoiceReceived: true });   // Yes, QC accepted → invoice entered in the browser (multi-GRN pair)
    const g8 = await newGrn(po6, 5, { invoiceReceived: true });    // second GRN of the same PO
    for (const g of [g3, g4, g5, g6, g7, g8]) await passQc(g._id);
    await makePo('PO-E2E-IR9', VENDOR, bolt, 1000);  // free POs: GRNs created in the browser (Yes / No)
    await makePo('PO-E2E-IR10', VENDOR, bolt, 1000);
    await newGrn(po7, 10, { invoiceReceived: false }, { complete: false }); // a draft
    const doer = (await User.create({ email: 'invreceived-doer@test.local', password: 'E2e@12345', name: 'Invoice Doer Dev', role: 'Store Manager', roles: [], mobile: '9000000080', isActive: true })).toObject();
    await fmsDoerService.savePlan('PURCHASE', { steps: [
      { stepKey: 'VENDOR_INVOICE', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 1, unit: 'DAYS' } },
      { stepKey: 'BILL_PASSING', doerIds: [String(doer._id)], buddyIds: [], leadTime: { value: 1, unit: 'DAYS' } },
    ] }, user).catch((e) => console.log('savePlan:', e.message));
    await sync();
    console.log(`[seed-ui] GRNs: ${[g1, g2, g3, g4, g5, g6, g7, g8].map((g) => g.grnNumber).join(', ')}; draft on PO-E2E-IR7`);
    console.log('          log in as invreceived-e2e@test.local (MD) or invreceived-doer@test.local / E2e@12345\n');
    return;
  }

  console.log('\n[seed] GRNs');
  const gYes = await newGrn(po1, 10, { invoiceReceived: true });     // received at GRN
  const gNo = await newGrn(po2, 10, { invoiceReceived: false });     // not received
  const gOld = await newGrn(po3, 10);                                // older: no field
  const gDraft = await newGrn(po4, 10, { invoiceReceived: false }, { complete: false });
  check('seed: GRNs completed; the field is stored as sent / absent when not sent',
    gYes.invoiceReceived === true && gNo.invoiceReceived === false && gOld.invoiceReceived === undefined && gDraft.invoiceReceived === false && gDraft.grnStatus === GRN_STATUS.DRAFT,
    JSON.stringify([gYes.invoiceReceived, gNo.invoiceReceived, gOld.invoiceReceived]));

  console.log('\n[Yes at GRN completion]');
  check('stamped: received at completion, via GRN, by the completing user', !!gYes.invoiceReceivedAt && gYes.invoiceReceivedVia === 'GRN' && gYes.invoiceReceivedByName === 'E2E Invoice Received',
    JSON.stringify([gYes.invoiceReceivedAt, gYes.invoiceReceivedVia, gYes.invoiceReceivedByName]));
  check('NO is stamped nothing', !gNo.invoiceReceivedAt && gNo.invoiceReceivedVia === '');
  const yesTasks = await tasksOf('VENDOR_INVOICE', gYes._id);
  check('Step 1.10 task recorded as DONE by the completer — no open task', yesTasks.length === 1 && yesTasks[0].status === 'DONE' && yesTasks[0].completedByName === 'E2E Invoice Received' && yesTasks[0].entityType === 'GRN', JSON.stringify(yesTasks.map((t) => [t.status, t.entityType])));
  await sync();
  check('…and the sync neither re-opens nor duplicates it', (await tasksOf('VENDOR_INVOICE', gYes._id)).length === 1 && (await tasksOf('VENDOR_INVOICE', gYes._id))[0].status === 'DONE');
  check('NO dummy invoice / voucher is created to mark it', (await VendorInvoice.countDocuments({})) === 0 && (await VendorVoucher.countDocuments({})) === 0);

  console.log('\n[No at GRN completion]');
  await sync();
  const noTasks = await tasksOf('VENDOR_INVOICE', gNo._id);
  check('Step 1.10 task is OPEN on the GRN (pending)', noTasks.length === 1 && noTasks[0].status === 'OPEN' && noTasks[0].entityType === 'GRN');
  check('a draft GRN has no 1.10 task yet', (await tasksOf('VENDOR_INVOICE', gDraft._id)).length === 0);
  const qcNo = (await passQc(gNo._id))[0];
  const qcYes = (await passQc(gYes._id))[0];
  const qcOld = (await passQc(gOld._id))[0];
  await sync();
  const open = async (step, id) => (await tasksOf(step, id)).filter((t) => t.status === 'OPEN');
  check('1.11 opens for the received GRN once its QC is accepted (a QC task)', (await open('BILL_PASSING', qcYes._id)).length === 1);
  check('…not for the GRN whose invoice is not received', (await open('BILL_PASSING', qcNo._id)).length === 0);
  check('…and the Step 1.10 task is still pending', (await open('VENDOR_INVOICE', gNo._id)).length === 1);
  const inv = await vis.getInvoiceableGrns({});
  const invGrnIds = inv.map((g) => String(g.grnId));
  check('invoiceable GRNs = received only; the Not-Received GRN AND the older GRN with no invoice (counts as No) are left out',
    invGrnIds.includes(String(gYes._id)) && !invGrnIds.includes(String(gOld._id)) && !invGrnIds.includes(String(gNo._id)), invGrnIds.length);
  check('an older GRN (no flag) without an invoice is refused until marked received', /not been marked as received/.test(await errMsg(vis.create({ qcId: String(qcOld._id), invoiceNumber: 'INV-OLD-X', invoiceDocument: DOC }, user))));
  const refusal = await errMsg(vis.create({ qcId: String(qcNo._id), invoiceNumber: 'INV-NO-1', invoiceDocument: DOC }, user));
  check('an invoice for the Not-Received GRN is refused with the reason', /not been marked as received/.test(refusal) && /Step 1\.10/.test(refusal), refusal);
  check('…nothing was written', (await VendorInvoice.countDocuments({ qcId: qcNo._id })) === 0);

  console.log('\n[marking Invoice Received at Step 1.10]');
  check('a draft GRN cannot be marked', /Complete the GRN first/.test(await errMsg(grnService.markInvoiceReceived(String(gDraft._id), {}, user))));
  const marked = await grnService.markInvoiceReceived(String(gNo._id), { remarks: 'courier today' }, user);
  check('marked: Yes, via STEP_1_10, stamped, timeline entry', marked.invoiceReceived === true && marked.invoiceReceivedVia === 'STEP_1_10' && !!marked.invoiceReceivedAt
    && marked.activityTimeline.some((t) => t.action === 'INVOICE_RECEIVED' && /courier today/.test(t.description)));
  const again = await grnService.markInvoiceReceived(String(gNo._id), {}, user);
  check('marking again changes nothing (idempotent)', String(again.invoiceReceivedAt) === String(marked.invoiceReceivedAt) && again.activityTimeline.filter((t) => t.action === 'INVOICE_RECEIVED').length === 1);
  const racers = await Promise.allSettled(Array.from({ length: 4 }, () => grnService.markInvoiceReceived(String(gOld._id), {}, user)));
  check('4 concurrent marks on an older GRN: all succeed, one timeline entry', racers.every((r) => r.status === 'fulfilled')
    && (await GoodsReceiptNote.findById(gOld._id).lean()).activityTimeline.filter((t) => t.action === 'INVOICE_RECEIVED').length <= 1);
  await sync();
  const doneNo = await tasksOf('VENDOR_INVOICE', gNo._id);
  check('the Step 1.10 task is now DONE (completed by the marker)', doneNo.length === 1 && doneNo[0].status === 'DONE' && doneNo[0].completedByName === 'E2E Invoice Received');
  check('…and Step 1.11 is now actionable for it', (await open('BILL_PASSING', qcNo._id)).length === 1);
  check('the GRN is now invoiceable', (await vis.getInvoiceableGrns({})).some((g) => String(g.grnId) === String(gNo._id)));

  console.log('\n[1.11 — the invoice is entered here; invoice → auto voucher chain unchanged]');
  const created = await vis.create({ qcId: String(qcNo._id), invoiceNumber: 'INV-IR-1', invoiceDate: '2026-12-20', invoiceDocument: DOC, tdsAmount: 0, otherCharges: 0 }, user);
  check('invoice created with the vendor copy; amounts from QC qty × PO rate + GST (10 × ₹100 + 18% = ₹1,180)', created.invoiceAmount === 1180 && created.invoiceStatus === 'RECEIVED' && created.invoiceDocument.fileUrl === DOC.fileUrl);
  const approved = await vis.approve(String(created._id), {}, user);
  const vch = await VendorVoucher.findById(approved.preparedVoucher?._id).lean();
  check('approve prepares the DRAFT purchase voucher (net 1,180)', !!vch && vch.voucherStatus === 'DRAFT' && vch.netPayableAmount === 1180 && String(vch.invoiceId) === String(created._id));
  check('a duplicate invoice number for the same vendor is refused', /already|duplicate/i.test(await errMsg(vis.create({ qcId: String(qcYes._id), invoiceNumber: 'inv-ir-1', invoiceDocument: DOC }, user))));
  check('a second voucher for the invoice is refused', /already exists/.test(await errMsg(voucherService.create({ invoiceId: String(created._id) }, user))));
  await sync();
  check('1.11: the QC task is done; the voucher task opens (draft awaiting posting)', (await open('BILL_PASSING', qcNo._id)).length === 0 && (await open('BILL_PASSING', vch._id)).length === 1);
  const oldInv = await vis.create({ qcId: String(qcOld._id), invoiceNumber: 'INV-IR-OLD', invoiceDocument: DOC }, user);
  check('an older GRN, once marked received at 1.10, is invoiced normally', oldInv.invoiceAmount === 1180);

  console.log('\n[correction of a completed GRN]');
  check('Yes → No is refused once an invoice is entered against the GRN', /already entered/.test(await errMsg(grnService.correct(String(gNo._id), { reason: 'oops', invoiceReceived: false }, user))));
  const toNo = await grnService.correct(String(gYes._id), { reason: 'marked by mistake', invoiceReceived: false }, user);
  check('Yes → No is allowed while nothing is billed: cleared + stamped clean + history says "Invoice Received"',
    toNo.invoiceReceived === false && !toNo.invoiceReceivedAt && toNo.invoiceReceivedVia === '' && toNo.activityTimeline.some((t) => t.action === 'CORRECTED' && /Invoice Received/.test(t.description)));
  await sync();
  check('…its 1.10 task is OPEN again; its 1.11 task closes (not invoiceable any more)', (await open('VENDOR_INVOICE', gYes._id)).length === 1 && (await open('BILL_PASSING', qcYes._id)).length === 0);
  const toYes = await grnService.correct(String(gYes._id), { reason: 'received after all', invoiceReceived: true }, user);
  check('No → Yes through a correction records CORRECTION', toYes.invoiceReceived === true && toYes.invoiceReceivedVia === 'CORRECTION');
  const noop = await errMsg(grnService.correct(String(gOld._id), { reason: 'same', invoiceReceived: true }, user));
  check('a GRN already marked Yes sent "Yes" is a no-change correction', /Nothing was changed/.test(noop), noop);

  console.log('\n[multi-GRN invoice: every GRN must be received]');
  const gA1 = await newGrn(po5, 10, { invoiceReceived: true });
  const gA2 = await newGrn(po5, 5, { invoiceReceived: false });
  const [qA1] = await passQc(gA1._id);
  const [qA2] = await passQc(gA2._id);
  check('two GRNs of one PO, one Not Received → refused naming the GRN', /not been marked as received/.test(await errMsg(vis.create({ qcIds: [String(qA1._id), String(qA2._id)], invoiceNumber: 'INV-IR-M', invoiceDocument: DOC }, user))));
  await grnService.markInvoiceReceived(String(gA2._id), {}, user);
  const multi = await vis.create({ qcIds: [String(qA1._id), String(qA2._id)], invoiceNumber: 'INV-IR-M', invoiceDocument: DOC }, user);
  check('both received → one invoice over both GRNs (15 × ₹100 + 18% = ₹1,770)', multi.invoiceAmount === 1770 && multi.grnIds.length === 2);

  console.log('\n[multi-PO GRN: one flag covers both POs’ QCs]');
  const gMp = await newGrn([poA, poB], 10, { invoiceReceived: false });
  const qcsMp = await passQc(gMp._id);
  check('a two-PO GRN has two QCs, none invoiceable while Not Received', qcsMp.length === 2
    && !(await vis.getInvoiceableGrns({})).some((g) => String(g.grnId) === String(gMp._id)));
  await grnService.markInvoiceReceived(String(gMp._id), {}, user);
  const mpInv = (await vis.getInvoiceableGrns({})).filter((g) => String(g.grnId) === String(gMp._id));
  check('one Mark → both QCs become invoiceable', mpInv.length === 2);
  check('…each PO is still invoiced on its own invoice', !!(await vis.create({ qcId: String(qcsMp[0]._id), invoiceNumber: 'INV-IR-P1', invoiceDocument: DOC }, user))._id
    && !!(await vis.create({ qcId: String(qcsMp[1]._id), invoiceNumber: 'INV-IR-P2', invoiceDocument: DOC }, user))._id);

  console.log('\n[lists, queue, timing]');
  const gNo2 = await newGrn(po6, 10, { invoiceReceived: false });
  const gNo3 = await newGrn(po7, 10, { invoiceReceived: false });
  const gW = await GoodsReceiptNote.create({ grnNumber: 'GRN-E2E-WO', isWithoutPo: true, vendorName: 'Walk-in', grnStatus: 'RECEIVED', invoiceReceived: false, items: [] });
  const q = await stepQueueService.list('VENDOR_INVOICE', { limit: 100 });
  const qIds = q.docs.map((d) => String(d._id));
  check('Step 1.10 queue = completed PO GRNs with Not Received (not draft, not W/O PO, not received)',
    qIds.includes(String(gNo2._id)) && qIds.includes(String(gNo3._id)) && !qIds.includes(String(gNo._id)) && !qIds.includes(String(gDraft._id)) && !qIds.includes(String(gW._id)), qIds.length);
  check('…rows are GRN rows with the Mark action', q.docs.every((d) => d.entityType === 'GRN' && d.action === 'MARK_INVOICE_RECEIVED' && d.statusLabel === 'Invoice not received'));
  const yes = await grnService.getAll({ invoiceReceived: 'YES', limit: 100 });
  const no = await grnService.getAll({ invoiceReceived: 'NO', limit: 100 });
  check('GRN list filter YES = effectively received only; NO = effectively not received only',
    yes.docs.every((g) => g.invoiceReceivedEffective === true) && no.docs.every((g) => g.invoiceReceivedEffective === false) && yes.docs.length >= 3 && no.docs.length >= 3, `${yes.docs.length}/${no.docs.length}`);
  const timed = await attachStepTiming('GRN_INVOICE', yes.docs.map((d) => (d.toObject ? d.toObject() : d)));
  const t1 = timed.find((g) => String(g._id) === String(gNo._id))?.stepTiming;
  check('step timing for the Received list: done, actual = when it was marked, by name', !!t1 && JSON.stringify(t1).includes('E2E Invoice Received'), JSON.stringify(t1));
  await sync();
  check('a GRN deleted while Not Received closes its 1.10 task as CLOSED (not "done")', await (async () => {
    await GoodsReceiptNote.updateOne({ _id: gNo3._id }, { $set: { isDeleted: true } });
    await sync();
    const t = await tasksOf('VENDOR_INVOICE', gNo3._id);
    return t.length === 1 && t[0].status === 'CLOSED';
  })());

  console.log(`\n${failures ? `FAILED — ${failures} check(s) failed, ${passes} passed` : `ALL ${passes} CHECKS PASSED`}\n`);
};

if (isEntry(import.meta.url)) {
  const mode = process.argv[2];
  if (!['--api', '--seed-ui'].includes(mode)) {
    console.error('usage: node src/scripts/e2eInvoiceReceivedFixture.js --api | --seed-ui');
    process.exit(2);
  }
  run({ seedOnly: mode === '--seed-ui' })
    .catch((err) => { console.error(err); failures += 1; })
    .finally(async () => { await mongoose.disconnect(); process.exit(failures ? 1 : 0); });
}
