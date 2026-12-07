import ProformaInvoice, { PI_APPROVAL_STATUS, PI_STATUS } from './proformaInvoice.model.js';
import VendorPurchaseOrder, { PO_STATUS, PO_FOLLOWUP_STATUS, PO_PI_STATUS } from '../purchase-order/purchaseOrder.model.js';
import { ApiFeatures } from '../../../utils/apiFeatures.js';
import { AppError } from '../../../utils/apiResponse.js';
import { generatePiNumber, generatePiUniqueCode } from '../../../utils/docNumberGenerator.js';
import { assertPurchasable } from '../purchase-item-guard.js';
import { logger } from '../../../utils/logger.js';
import { laterStepsOf, assertNothingAfter, deleteReason } from '../laterSteps.js';
import { registerApprovalDocument } from '../../approvals/approval.registry.js';
import { approvalService } from '../../approvals/approval.service.js';
import { buildPiApprovalPdfBuffer } from './proformaInvoice.pdf.js';
import { registerRestoreHook, binPlan } from '../../recycle-bin/recycleBin.restore.js';
import { binDeleted, pick, refuse, inr } from '../recycleBin.js';
import {
  goesToAdvance, sendToAdvanceBlock, advanceFields, ADVANCE_NOTE, LEFT_WAITING_FILTER, AUTO_SENDER,
} from './piAdvanceRule.js';

const PO_PI_FIELDS = ['piStatus', 'piId', 'piNumber', 'piReceivedAt'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Server-authoritative line + total computation. lineAmount is GST-inclusive. */
const computeLines = (items = []) => {
  const lines = items.map((it) => {
    const quantity = Number(it.quantity) || 0;
    const rate = Number(it.rate) || 0;
    const gstRate = Number(it.gstRate) || 0;
    const receivedQty = Number(it.receivedQty) || 0; // GRN owns this; defaults to 0
    return {
      itemName: it.itemName,
      skuCode: it.skuCode || '',
      skuId: it.skuId || undefined,
      quantity, unit: it.unit || 'Pcs',
      receivedQty,
      balanceQty: Math.max(0, round2(quantity - receivedQty)),
      rate, gstRate,
      lineAmount: round2(quantity * rate * (1 + gstRate / 100)),
    };
  });
  const totalValue = round2(lines.reduce((s, l) => s + l.lineAmount, 0));
  return { lines, totalValue };
};

const normalizeDocument = (doc) => (doc?.fileUrl
  ? { fileName: doc.fileName || '', fileUrl: doc.fileUrl, fileType: doc.fileType || '', uploadedAt: new Date() }
  : { fileName: '', fileUrl: '', fileType: '', uploadedAt: null });

const findOrThrow = async (id) => {
  const pi = await ProformaInvoice.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!pi) throw new AppError('Proforma Invoice not found', 404);
  return pi;
};

/** Keep the PO's PI mirror in sync (non-fatal). */
const setPoPiStatus = async (poId, patch) => {
  try { await VendorPurchaseOrder.updateOne({ _id: poId }, { $set: patch }); }
  catch (err) { logger.error(`[pi] PO sync failed for ${poId}: ${err.message}`); }
};

/** Resolve the company profile once, for the approval engine's PDF adapter. */
const resolveCompanyForApproval = async () => {
  try {
    const CompanySettings = (await import('../../pricing/company-settings.model.js')).default;
    const s = await CompanySettings.findOne().lean();
    if (s) return { name: s.companyName, address: s.companyAddress, gstin: s.companyGstin, phone: s.companyPhone, email: s.companyEmail };
  } catch { /* env fallback */ }
  return {};
};

// Wire the PI's advance-payment approval into the generic Digital Approval &
// Signature engine (see modules/approvals). The MD signs an "Advance Payment
// Approval" sheet; the vendor's own PI document (piDocument) is never touched.
registerApprovalDocument('PROFORMA_INVOICE', {
  model: ProformaInvoice,
  numberField: 'piNumber',
  mirrorStatusField: 'mdApprovalStatus',
  pdfUrlField: 'mdApprovalPdfUrl',
  pdfFileNameField: 'mdApprovalPdfFileName',
  uploadFolder: 'proforma-invoices',
  buildPdfBuffer: async (pi, opts) => buildPiApprovalPdfBuffer(pi, await resolveCompanyForApproval(), opts?.signature || null),
  // Advance payment waits for this approval (advancePayment.service.js create()).
  gatesPayment: true,
  summaryFields: 'piNumber piDate vendorName totalValue paidAmount balanceAmount piStatus',
  summarize: (pi) => {
    const label = {
      [PI_STATUS.READY_FOR_ADVANCE_PAYMENT]: Number(pi.paidAmount) > 0 ? 'Advance Partly Paid' : 'Advance Payment Pending',
      [PI_STATUS.PAYMENT_COMPLETED]:         'Advance Paid',
      [PI_STATUS.CANCELLED]:                 'PI Cancelled',
    }[pi.piStatus] || String(pi.piStatus || '—').replace(/_/g, ' ');
    return {
      module: 'Advance Payments',
      documentLabel: 'Proforma Invoice',
      vendorName: pi.vendorName || '',
      amount: Number(pi.totalValue) || 0,
      documentDate: pi.piDate || null,
      workflowLabel: label,
      workflowCompleted: [PI_STATUS.PAYMENT_COMPLETED, PI_STATUS.CANCELLED].includes(pi.piStatus),
      // A cancelled PI leaves nothing to pay, so an unsigned one drops off the MD's queue.
      withdrawn: pi.piStatus === PI_STATUS.CANCELLED,
      detailPath: `/procurement/proforma-invoices/${pi._id}`,
    };
  },
});

/** Raise the PI's advance-payment MD approval (idempotent, non-fatal). */
export const raisePiMdApproval = async (pi, user) => {
  try {
    const row = await approvalService.ensureReady({ documentType: 'PROFORMA_INVOICE', documentId: pi._id, documentNumber: pi.piNumber }, user);
    // Until it is signed, the PI's approval PDF is the unsigned sheet (the
    // engine repoints this field at the signed PDF on sign / replace / remove).
    if (row?.status !== 'APPROVED' && row?.unsignedPdfUrl) {
      await ProformaInvoice.updateOne(
        { _id: pi._id, mdApprovalPdfUrl: { $in: ['', null] } },
        { $set: { mdApprovalPdfUrl: row.unsignedPdfUrl, mdApprovalPdfFileName: row.unsignedPdfFileName } },
      );
    }
    return true;
  } catch (err) {
    logger.error(`[pi] MD approval ensureReady failed for ${pi.piNumber}: ${err.message}`);
    return false;
  }
};

/**
 * A PI that just went to Advance Payment (piAdvanceRule.js): the PO mirror
 * follows, and the advance payment's MD approval is raised (non-fatal — the
 * payment gate raises it again if this fails).
 */
const afterSentToAdvance = async (pi, user) => {
  await setPoPiStatus(pi.poId, { piStatus: PO_PI_STATUS.READY_FOR_ADVANCE_PAYMENT });
  if (await raisePiMdApproval(pi, user)) pi.mdApprovalStatus = 'READY_FOR_MD_APPROVAL';
};

/**
 * Startup catch-up (server.js): a PI saved with its document before "no PI
 * approval" still waits at Step 1.6. Each is sent on to Advance Payment
 * exactly as saving it now would (piAdvanceRule.js) — the same update the
 * old "Send to Advance" button made. Only LEFT_WAITING_FILTER PIs are
 * touched; nothing is deleted. Idempotent (a moved PI no longer matches) and
 * never throws — one PI failing is logged and the rest carry on.
 */
export const sendWaitingPisToAdvance = async () => {
  let moved = 0;
  let waiting = [];
  try {
    waiting = await ProformaInvoice.find(LEFT_WAITING_FILTER).limit(500);
  } catch (err) {
    logger.error(`[pi] catch-up: could not list waiting PIs: ${err.message}`);
    return 0;
  }
  for (const pi of waiting) {
    if (!goesToAdvance(pi)) continue;
    try {
      pi.set(advanceFields(AUTO_SENDER));
      pi.activityTimeline.push({ action: 'READY_FOR_ADVANCE', description: `${ADVANCE_NOTE} — automatically, its document was already on file` });
      await pi.save();
      await afterSentToAdvance(pi, null);
      moved += 1;
      logger.info(`[pi] ${pi.piNumber} had its document — sent to Advance Payment (no PI approval any more)`);
    } catch (err) {
      logger.error(`[pi] catch-up: ${pi.piNumber} not moved: ${err.message}`);
    }
  }
  return moved;
};

export const proformaInvoiceService = {
  async create(data, user) {
    // Rules 1-2: PI only for a released PO (or one already ready for GRN).
    const po = await VendorPurchaseOrder.findOne({ _id: data.poId, isDeleted: { $ne: true } });
    if (!po) throw new AppError('Purchase Order not found', 404);
    const eligible = po.poStatus === PO_STATUS.RELEASED_TO_VENDOR
      || po.followUpStatus === PO_FOLLOWUP_STATUS.READY_FOR_GRN;
    if (!eligible) {
      throw new AppError('PI can only be created for a PO that is released to the vendor', 400);
    }
    // One live PI per PO (a cancelled PI frees the slot).
    const existing = await ProformaInvoice.findOne({
      poId: po._id, isDeleted: { $ne: true }, piStatus: { $ne: PI_STATUS.CANCELLED },
    }).lean();
    if (existing) {
      throw new AppError(`A PI (${existing.piNumber}) already exists for this PO`, 400);
    }

    // Rule 3: pull vendor + items from the PO when not supplied.
    const sourceItems = data.items?.length ? data.items : (po.items || []).map((it) => ({
      itemName: it.itemName, skuCode: it.skuCode, skuId: it.skuId,
      quantity: it.quantity, unit: it.unit, rate: it.rate, gstRate: it.gstRate,
    }));
    // Finished Goods are sell-side only — never purchasable.
    await assertPurchasable(sourceItems);
    const { lines, totalValue } = computeLines(sourceItems);

    const piNumber = await generatePiNumber(data.piDate || new Date());
    const uniqueCode = await generatePiUniqueCode();
    const piDocument = normalizeDocument(data.piDocument);
    const hasDocument = Boolean(piDocument.fileUrl);
    // No PI approval: saved with the vendor's document, it goes straight to
    // Advance Payment (Step 1.7); without it, it stays a draft until uploaded.
    const toAdvance = hasDocument;

    const pi = await ProformaInvoice.create({
      piNumber,
      uniqueCode,
      piDate: data.piDate || new Date(),
      poId: po._id,
      poNumber: po.poNumber,
      indentId: po.indentId,
      indentNumber: po.indentNumber,
      vendorId: po.vendorId,
      vendorName: po.vendorName,
      vendorGST: po.vendorGST,
      vendorPAN: po.vendorPAN,
      vendorAddress: po.vendorAddress,
      vendorEmail: po.vendorEmail,
      vendorPhone: po.vendorPhone,
      items: lines,
      totalValue,
      paidAmount: 0,
      balanceAmount: totalValue, // Rule 4
      approvalStatus: PI_APPROVAL_STATUS.PENDING,
      piStatus: PI_STATUS.DRAFT,
      ...(toAdvance ? advanceFields(user) : {}),
      piDocument,
      receivedAt: hasDocument ? new Date() : null,
      remarks: data.remarks || '',
      createdBy: user?._id,
      activityTimeline: [
        { action: 'CREATE', description: `PI created from ${po.poNumber}`, actorId: user?._id },
        ...(toAdvance ? [{ action: 'READY_FOR_ADVANCE', description: ADVANCE_NOTE, actorId: user?._id }] : []),
      ],
    });

    // PO mirror.
    await setPoPiStatus(po._id, {
      piStatus: PO_PI_STATUS.PI_RECEIVED,
      piId: pi._id,
      piNumber: pi.piNumber,
      piReceivedAt: new Date(),
    });
    if (toAdvance) await afterSentToAdvance(pi, user);

    return pi;
  },

  async getAll(query) {
    const features = new ApiFeatures(
      ProformaInvoice.find({ isDeleted: { $ne: true } }),
      query,
    )
      .filter()
      .search(['piNumber', 'poNumber', 'vendorName', 'uniqueCode'])
      .sort()
      .select()
      .paginate();
    return features.exec();
  },

  async getById(id) {
    const pi = await ProformaInvoice.findOne({ _id: id, isDeleted: { $ne: true } })
      .populate('createdBy', 'name')
      .lean();
    if (!pi) throw new AppError('Proforma Invoice not found', 404);
    return pi;
  },

  async getByPo(poId) {
    return ProformaInvoice.find({ poId, isDeleted: { $ne: true } }).sort('-createdAt').lean();
  },

  async getStats() {
    const rows = await ProformaInvoice.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total:           { $sum: 1 },
          pendingApproval: { $sum: { $cond: [{ $and: [
            { $eq: ['$approvalStatus', PI_APPROVAL_STATUS.PENDING] },
            { $ne: ['$piStatus', PI_STATUS.CANCELLED] },
          ] }, 1, 0] } },
          approved:        { $sum: { $cond: [{ $eq: ['$approvalStatus', PI_APPROVAL_STATUS.APPROVED] }, 1, 0] } },
          readyForPayment: { $sum: { $cond: [{ $eq: ['$piStatus', PI_STATUS.READY_FOR_ADVANCE_PAYMENT] }, 1, 0] } },
          cancelled:       { $sum: { $cond: [{ $eq: ['$piStatus', PI_STATUS.CANCELLED] }, 1, 0] } },
          totalValue:      { $sum: '$totalValue' },
        },
      },
    ]);
    return rows[0] || { total: 0, pendingApproval: 0, approved: 0, readyForPayment: 0, cancelled: 0, totalValue: 0 };
  },

  async update(id, data, user) {
    const pi = await findOrThrow(id);
    if (![PI_STATUS.DRAFT, PI_STATUS.RECEIVED].includes(pi.piStatus) || pi.approvalStatus === PI_APPROVAL_STATUS.APPROVED) {
      throw new AppError('Only draft/received (unapproved) PIs can be edited', 400);
    }
    if (data.piDate) pi.piDate = data.piDate;
    if (data.remarks !== undefined) pi.remarks = data.remarks || '';
    if (data.items) {
      await assertPurchasable(data.items);
      const { lines, totalValue } = computeLines(data.items);
      pi.items = lines;
      pi.totalValue = totalValue;
      pi.balanceAmount = round2(totalValue - (pi.paidAmount || 0)); // Rule 4
    }
    if (data.piDocument) {
      pi.piDocument = normalizeDocument(data.piDocument);
      if (pi.piDocument.fileUrl && pi.piStatus === PI_STATUS.DRAFT) {
        pi.piStatus = PI_STATUS.RECEIVED;
        pi.receivedAt = pi.receivedAt || new Date();
      }
    }
    pi.updatedBy = user?._id;
    pi.activityTimeline.push({ action: 'UPDATE', description: 'PI updated', actorId: user?._id });
    // The document is now on the PI → it goes to Advance Payment (no approval).
    const toAdvance = goesToAdvance(pi);
    if (toAdvance) {
      pi.set(advanceFields(user));
      pi.activityTimeline.push({ action: 'READY_FOR_ADVANCE', description: ADVANCE_NOTE, actorId: user?._id });
    }
    await pi.save();
    if (toAdvance) await afterSentToAdvance(pi, user);
    return pi;
  },

  /**
   * Delete a PI. A draft / received (unapproved) one simply goes; an approved,
   * paid or cancelled one needs a reason (procurement.deleteProformaInvoice)
   * and goes only while no advance payment or vendor invoice rests on it.
   * Either way the PO is back to "no PI" when this was its PI.
   */
  async remove(id, user, { reason } = {}) {
    const pi = await findOrThrow(id);
    const early = [PI_STATUS.DRAFT, PI_STATUS.RECEIVED].includes(pi.piStatus) && pi.approvalStatus !== PI_APPROVAL_STATUS.APPROVED;
    const label = `PI ${pi.piNumber || ''}`.trim();
    const why = early ? String(reason || '').trim() : deleteReason(reason, label);
    assertNothingAfter(label, await laterStepsOf.pi(pi._id));
    pi.isDeleted = true;
    pi.deletedAt = new Date();
    pi.deletedBy = user?._id;
    pi.activityTimeline.push({ action: 'DELETE', description: why ? `Proforma invoice deleted. Reason: ${why}` : 'Proforma invoice deleted', actorId: user?._id });
    const saved = await pi.save();
    const po = await VendorPurchaseOrder.findOne({ _id: pi.poId, piId: pi._id }).lean();
    if (po) {
      await setPoPiStatus(pi.poId, { piStatus: PO_PI_STATUS.NOT_RECEIVED, piId: null, piNumber: '', piReceivedAt: null });
    }
    // Restore: the PO shows this PI again (only if it was the PO's PI).
    const args = { poId: pi.poId, piId: pi._id, savedMirror: po ? pick(po, PO_PI_FIELDS) : null };
    await binDeleted('proformaInvoice', ProformaInvoice, pi, {
      title: pi.piNumber || 'Proforma Invoice',
      subtitle: [pi.poNumber && `PO ${pi.poNumber}`, pi.vendorName, pi.totalValue ? inr(pi.totalValue) : ''].filter(Boolean).join(' · '),
      keywords: [pi.uniqueCode, pi.indentNumber],
      reason: why,
      user,
      before: [binPlan.hook('procurement.pi.check', args)],
      after: [binPlan.hook('procurement.pi.relinkPo', args)],
    });
    return saved;
  },

  // "Send to Advance Payment" — there is no PI approval any more (a PI saved
  // with its document goes on by itself, piAdvanceRule.js). This moves a PI
  // that was saved before that and is still waiting (document mandatory).
  async approve(id, data, user) {
    const pi = await findOrThrow(id);
    // Already with Advance Payment (e.g. saved with its document) — nothing to do.
    if (pi.approvalStatus === PI_APPROVAL_STATUS.APPROVED && pi.piStatus !== PI_STATUS.CANCELLED) return pi;
    const block = sendToAdvanceBlock(pi);
    if (block) throw new AppError(block, 400);
    pi.set(advanceFields(user));
    pi.approvalRemarks = data.remarks || '';
    pi.updatedBy = user?._id;
    pi.activityTimeline.push({ action: 'READY_FOR_ADVANCE', description: ADVANCE_NOTE, actorId: user?._id });
    await pi.save();
    await afterSentToAdvance(pi, user);
    return pi;
  },

  // Rule 7: reject.
  async reject(id, data, user) {
    const pi = await findOrThrow(id);
    if (pi.piStatus === PI_STATUS.CANCELLED) throw new AppError('Cannot reject a cancelled PI', 400);
    if (pi.approvalStatus === PI_APPROVAL_STATUS.APPROVED) throw new AppError('PI is already with Advance Payment — cancel it instead', 400);
    pi.approvalStatus = PI_APPROVAL_STATUS.REJECTED;
    pi.rejectedBy = user?.name || '';
    pi.rejectedById = user?._id;
    pi.rejectedAt = new Date();
    pi.rejectionRemarks = data.remarks || '';
    pi.updatedBy = user?._id;
    pi.activityTimeline.push({ action: 'REJECT', description: 'PI rejected', actorId: user?._id });
    return pi.save();
  },

  // Rule 8: cancel — frees the PO slot so a fresh PI can be raised.
  async cancel(id, data, user) {
    const pi = await findOrThrow(id);
    if (pi.piStatus === PI_STATUS.CANCELLED) throw new AppError('PI is already cancelled', 400);
    pi.piStatus = PI_STATUS.CANCELLED;
    if (data.remarks) pi.remarks = data.remarks;
    pi.updatedBy = user?._id;
    pi.activityTimeline.push({ action: 'CANCEL', description: 'PI cancelled', actorId: user?._id });
    await pi.save();

    // Reset PO mirror only if this PI is the one linked.
    const po = await VendorPurchaseOrder.findOne({ _id: pi.poId, piId: pi._id }).lean();
    if (po) {
      await setPoPiStatus(pi.poId, {
        piStatus: PO_PI_STATUS.NOT_RECEIVED, piId: null, piNumber: '', piReceivedAt: null,
      });
    }
    return pi;
  },
};

// ── Recycle Bin: a restored PI ──────────────────────────────────────────────
// A PO has one live PI. Refused when its PO is gone / cancelled, has another
// PI now, or was marked "PI not required" since. Afterwards the PO's PI mirror
// is put back exactly as it was (when this was the PO's PI).
registerRestoreHook('procurement.pi.check', async ({ poId, piId, savedMirror }, { session }) => {
  const po = await VendorPurchaseOrder.findById(poId).session(session || null).select(`poNumber poStatus isDeleted ${PO_PI_FIELDS.join(' ')}`).lean();
  if (!po || po.isDeleted) refuse('Its purchase order is deleted — restore the PO first.');
  if (po.poStatus === PO_STATUS.CANCELLED) refuse(`PO ${po.poNumber} is cancelled now, so its PI can't come back.`);
  const other = await ProformaInvoice.findOne({
    poId, _id: { $ne: piId }, isDeleted: { $ne: true }, piStatus: { $ne: PI_STATUS.CANCELLED },
  }).session(session || null).select('piNumber').lean();
  if (other) refuse(`PO ${po.poNumber} has another PI now (${other.piNumber}) — a PO takes one PI.`);
  if (savedMirror && (po.piId || po.piStatus !== PO_PI_STATUS.NOT_RECEIVED)) {
    refuse(`PO ${po.poNumber}'s PI status has changed since (${String(po.piStatus).replace(/_/g, ' ').toLowerCase()}) — this PI can't be put back on it.`);
  }
});

registerRestoreHook('procurement.pi.relinkPo', async ({ poId, savedMirror }, { session }) => {
  if (!savedMirror) return;
  await VendorPurchaseOrder.updateOne({ _id: poId, piId: null }, { $set: savedMirror }, session ? { session } : undefined);
});
