/**
 * READ-ONLY impact report for the Invoice Received change (Step 1.10 = status, invoice entry at 1.11).
 *
 *   node src/scripts/invoiceReceivedImpactReport.js --uri mongodb://127.0.0.1:27017/<db>
 *
 * It only ever reads (find / count). It answers, for the data in that database: what happens to GRNs that were
 * created before the "Invoice Received" field existed, and to the Step 1.10 / 1.11 tasks that are open now, the next
 * time the doer sync runs. Nothing is changed — no GRN is stamped, no task is touched.
 *
 * Run it against a copy / the real database yourself when you want the real numbers; the e2e scratch run
 * (e2eInvoiceReceivedLegacyImpact.js) drives the same function and checks it against the real sync.
 */
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

export const buildImpactReport = async () => {
  const { default: GoodsReceiptNote } = await import('../modules/procurement/grn/grn.model.js');
  const { FmsTask } = await import('../modules/fms-doers/fmsDoer.model.js');
  const { liveInvoiceByGrn, findGrnsAwaitingInvoice } = await import('../modules/procurement/grn/grnInvoiceReceivedState.js');
  const { classifyLegacyInvoiceTasks } = await import('../modules/fms-doers/legacyInvoiceTasks.js');

  const completed = { grnStatus: { $in: ['PARTIAL_RECEIVED', 'FULLY_RECEIVED'] }, isWithoutPo: { $ne: true }, isDeleted: { $ne: true } };
  const [yes, no, legacy] = await Promise.all([
    GoodsReceiptNote.countDocuments({ ...completed, invoiceReceived: true }),
    GoodsReceiptNote.countDocuments({ ...completed, invoiceReceived: false }),
    GoodsReceiptNote.find({ ...completed, invoiceReceived: { $exists: false } }).select('grnNumber').lean(),
  ]);
  const invoiced = await liveInvoiceByGrn(legacy.map((g) => g._id));
  const legacyYes = legacy.filter((g) => invoiced.has(String(g._id)));
  const legacyNo = legacy.filter((g) => !invoiced.has(String(g._id)));
  const waiting = await findGrnsAwaitingInvoice();

  const open110 = await FmsTask.find({ fmsKey: 'PURCHASE', stepKey: 'VENDOR_INVOICE', status: 'OPEN' }).lean();
  const waitingIds = new Set(waiting.map((g) => String(g._id)));
  const oldShape = open110.filter((t) => ['QC', 'INVOICE'].includes(t.entityType));
  const { superseded, finished } = await classifyLegacyInvoiceTasks(oldShape, waitingIds);
  return {
    note: 'READ-ONLY. Nothing below is written: no GRN is stamped, no invoice / voucher / payment / task is touched by this report.',
    grns: {
      explicitYes: yes, explicitNo: no,
      olderNoFlag: legacy.length,
      olderWithValidInvoice: { count: legacyYes.length, treatedAs: 'Received (Yes) — read from the invoice; never waits at 1.10' },
      olderWithoutInvoice: { count: legacyNo.length, treatedAs: 'Not received (No) — waits at 1.10 until marked', refs: legacyNo.slice(0, 25).map((g) => g.grnNumber) },
    },
    step110: {
      grnsWaitingAfterChange: waiting.length,
      openTasksNow: open110.length,
      oldShapeTasks: {
        total: oldShape.length,
        supersededNotCompleted: { count: superseded.length, effect: 'closed as CLOSED (moved), credited to nobody; the GRN task (1.10) or the same QC / invoice task (1.11) continues with the same dates and no new notification', refs: superseded.slice(0, 25).map((x) => x.task.entityRef) },
        finishedAlready: { count: finished.length, effect: 'resolved the usual way (the invoice work really is done)' },
      },
    },
  };
};

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const i = process.argv.indexOf('--uri');
  const uri = i > 0 ? process.argv[i + 1] : '';
  if (!uri) { console.error('usage: node src/scripts/invoiceReceivedImpactReport.js --uri <mongodb uri>   (read-only)'); process.exit(1); }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, readPreference: 'secondaryPreferred' });
  console.log(`[impact-report] READ-ONLY — database "${mongoose.connection.name}"`);
  console.log(JSON.stringify(await buildImpactReport(), null, 2));
  await mongoose.disconnect();
}
