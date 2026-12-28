/**
 * Step 1.10 used to open its task on the QC (accepted, not yet invoiced) or on an unapproved invoice; it now opens on
 * the GRN (Invoice Received No) and the invoice work belongs to Step 1.11. An open task of the old shape is therefore
 * "superseded", not finished: the doer has not done the work it asked for. This decides, for each such task, whether
 * its work is still outstanding — and if so the sync closes it WITHOUT crediting anyone, and the new task (on the GRN
 * at 1.10, or the same QC / invoice at 1.11) inherits its dates and sends no second notification. A task whose work
 * really is finished (fully invoiced) is resolved the normal way.
 */
import IncomingQC from '../procurement/incoming-qc/incomingQc.model.js';
import VendorInvoice, { INVOICE_STATUS } from '../procurement/vendor-invoice/vendorInvoice.model.js';

export const SUPERSEDED_NOTE = 'Moved: Invoice Received is now a status on the GRN (Step 1.10) and the invoice is entered at Step 1.11 — not completed';

/**
 * @param legacy        open 1.10 tasks of the old shape (entityType QC or INVOICE) that no longer match the step
 * @param pendingGrnIds Set<string> of GRNs the new 1.10 step is waiting on
 * @returns { superseded: [{ task, grnIds: string[] }], finished: task[] }
 */
export const classifyLegacyInvoiceTasks = async (legacy, pendingGrnIds) => {
  const superseded = [];
  const finished = [];
  if (!legacy.length) return { superseded, finished };
  const { vendorInvoiceService } = await import('../procurement/vendor-invoice/vendorInvoice.service.js');
  const invoiceableQcs = new Set((await vendorInvoiceService.getInvoiceableQcs({})).map((q) => String(q._id)));
  for (const task of legacy) {
    if (task.entityType === 'QC') {
      const qc = await IncomingQC.findById(task.entityId).select('grnId isDeleted').lean();
      const grnId = qc?.grnId ? String(qc.grnId) : '';
      const outstanding = qc && !qc.isDeleted && (pendingGrnIds.has(grnId) || invoiceableQcs.has(String(task.entityId)));
      if (outstanding) superseded.push({ task, grnIds: grnId ? [grnId] : [] }); else finished.push(task);
    } else if (task.entityType === 'INVOICE') {
      const inv = await VendorInvoice.findById(task.entityId).select('invoiceStatus isDeleted grnId grnIds').lean();
      const outstanding = inv && !inv.isDeleted && [INVOICE_STATUS.DRAFT, INVOICE_STATUS.RECEIVED].includes(inv.invoiceStatus);
      if (outstanding) superseded.push({ task, grnIds: [...new Set([inv.grnId, ...(inv.grnIds || [])].filter(Boolean).map(String))] });
      else finished.push(task);
    } else finished.push(task);
  }
  return { superseded, finished };
};
