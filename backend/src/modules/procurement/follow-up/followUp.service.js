import PurchaseFollowUp, { FOLLOWUP_STATUS, FOLLOWUP_TYPE } from './followUp.model.js';
import VendorPurchaseOrder, { PO_STATUS, PO_FOLLOWUP_STATUS } from '../purchase-order/purchaseOrder.model.js';
import { parseLeadDays } from '../purchase-order/purchaseOrder.service.js';
import {
  followUpDateError, isNextDateCycle, isNextBeforeActual, NEXT_BEFORE_ACTUAL, isBeforeToday, NEXT_BEFORE_TODAY,
} from './followUp.dates.js';
import { ApiFeatures } from '../../../utils/apiFeatures.js';
import { AppError } from '../../../utils/apiResponse.js';
import { generateFollowUpNumber } from '../../../utils/docNumberGenerator.js';
import { logger } from '../../../utils/logger.js';
import { laterStepsOf, assertNothingAfter, deleteReason } from '../laterSteps.js';
import { registerRestoreHook, binPlan } from '../../recycle-bin/recycleBin.restore.js';
import { binDeleted, followUpMirrorAfterRestore, pick, refuse } from '../recycleBin.js';
import { followUpBlockReason } from '../purchase-order/poPiRequired.js';

const PO_MIRROR_FIELDS = ['followUpStatus', 'readyForGrnAt', 'finalMaterialDate'];

/** Minutes late: actualAt − plannedAt, 0 when on time or early. */
const computeDelayMinutes = (plannedAt, actualAt) => {
  if (!plannedAt || !actualAt) return 0;
  const diff = Math.round((new Date(actualAt).getTime() - new Date(plannedAt).getTime()) / 60000);
  return Math.max(0, diff);
};

const findOrThrow = async (id) => {
  const fu = await PurchaseFollowUp.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!fu) throw new AppError('Follow-up not found', 404);
  return fu;
};

const logEntry = (type, message, user, extra = {}) => ({
  ...extra,
  type: type || FOLLOWUP_TYPE.CALL,
  message: message || '',
  contactPerson: extra.contactPerson || '',
  timestamp: new Date(),
  by: user?._id,
  byName: user?.name || '',
});

/** Keep the PO's followUpStatus mirror in sync (non-fatal). */
const setPoFollowUpStatus = async (poId, patch) => {
  try { await VendorPurchaseOrder.updateOne({ _id: poId }, { $set: patch }); }
  catch (err) { logger.error(`[follow-up] PO sync failed for ${poId}: ${err.message}`); }
};

/**
 * The PO's follow-up mirror from the follow-ups it still has, after one is
 * deleted: one still ready for GRN keeps the PO ready; any other keeps it in
 * progress; none puts it back to pending (as on release).
 */
const resyncPoFollowUp = async (poId) => {
  const rest = await PurchaseFollowUp.find({ poId, isDeleted: { $ne: true } }).select('followUpStatus').lean();
  if (rest.some((f) => f.followUpStatus === FOLLOWUP_STATUS.READY_FOR_GRN)) return;
  await setPoFollowUpStatus(poId, {
    followUpStatus: rest.length ? PO_FOLLOWUP_STATUS.IN_PROGRESS : PO_FOLLOWUP_STATUS.PENDING,
    readyForGrnAt: null,
    finalMaterialDate: null,
  });
};

export const followUpService = {
  async create(data, user) {
    // Rule 1: follow-ups exist only for released POs with outstanding material —
    // a partial receipt still has pending quantity to chase, so it stays
    // eligible; a full receipt does not (no GRN/receipt logic changes here,
    // this only gates which POs this module will create a new follow-up for).
    const po = await VendorPurchaseOrder.findOne({ _id: data.poId, isDeleted: { $ne: true } });
    if (!po) throw new AppError('Purchase Order not found', 404);
    if (![PO_STATUS.RELEASED_TO_VENDOR, PO_STATUS.PARTIAL_RECEIVED].includes(po.poStatus)) {
      throw new AppError('Follow-ups can only be created for a released PO with outstanding material', 400);
    }
    // PI Required = Yes: the follow-up comes after the PI and its advance (poPiRequired.js).
    const piBlock = followUpBlockReason(po);
    if (piBlock) throw new AppError(piBlock, 400);

    // Rule 2: at most one active (PENDING/RESCHEDULED) follow-up per PO. A
    // concluded cycle (DONE/READY_FOR_GRN/CLOSED) does not block a fresh one,
    // but an already-active cycle must be continued (mark-done/reschedule),
    // not duplicated — this is the server-side guarantee behind the UI's own
    // "update the existing one instead of creating a new one" rule, so it
    // holds even against a double-click race or a caller that skips that check.
    const existingActive = await PurchaseFollowUp.findOne({
      poId: po._id, isDeleted: { $ne: true },
      followUpStatus: { $in: [FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED] },
    }).select('followUpNumber').lean();
    if (existingActive) {
      throw new AppError(`An active follow-up (${existingActive.followUpNumber}) already exists for this PO — update it instead of creating a new one`, 400);
    }

    // Rule 3: plannedAt defaults to expectedDeliveryDate (releasedAt + leadTime).
    let plannedAt = data.plannedAt ? new Date(data.plannedAt) : null;
    if (!plannedAt) {
      plannedAt = po.expectedDeliveryDate
        || (po.releasedAt && parseLeadDays(po.leadTime) > 0
          ? new Date(new Date(po.releasedAt).getTime() + parseLeadDays(po.leadTime) * 86400000)
          : new Date());
    }

    const followUpNumber = await generateFollowUpNumber();
    let fu;
    try {
      fu = await PurchaseFollowUp.create({
        followUpNumber,
        poId: po._id,
        poNumber: po.poNumber,
        indentId: po.indentId,
        indentNumber: po.indentNumber,
        vendorId: po.vendorId,
        vendorName: po.vendorName,
        vendorEmail: po.vendorEmail,
        vendorPhone: po.vendorPhone,
        plannedAt,
        followUpType: data.followUpType || FOLLOWUP_TYPE.CALL,
        remarks: data.remarks || '',
        formLink: data.formLink || '',
        contactPerson: data.contactPerson || '',
        isActiveFollowUp: true,
        performedBy: user?._id,
        performedByName: user?.name || '',
        createdBy: user?._id,
        activityTimeline: [{ action: 'CREATE', description: `Follow-up created for ${po.poNumber}`, actorId: user?._id }],
        communicationLog: [logEntry(data.followUpType || FOLLOWUP_TYPE.CALL, `Follow-up started — planned ${plannedAt.toDateString()}`, user, {
          outcome: 'CREATED', contactPerson: data.contactPerson, nextFollowUpDate: plannedAt, remarks: data.remarks || '',
        })],
      });
    } catch (err) {
      // The findOne check above is a fast, friendly pre-check — it cannot by
      // itself prevent a race between two concurrent requests (classic
      // check-then-create TOCTOU). The partial unique index on
      // { poId, isActiveFollowUp: true } is the actual atomic guarantee: if
      // another request's create() won that race in between, this insert is
      // rejected by MongoDB itself (E11000) rather than both succeeding.
      if (err?.code === 11000 && err?.keyPattern?.poId) {
        const winner = await PurchaseFollowUp.findOne({
          poId: po._id, isDeleted: { $ne: true }, isActiveFollowUp: true,
        }).select('followUpNumber').lean();
        throw new AppError(
          `An active follow-up (${winner?.followUpNumber || 'another one'}) already exists for this PO — update it instead of creating a new one`,
          400,
        );
      }
      throw err;
    }

    // PO mirror: follow-up cycle is now actively running.
    await setPoFollowUpStatus(po._id, { followUpStatus: PO_FOLLOWUP_STATUS.IN_PROGRESS });
    return fu;
  },

  async getAll(query) {
    const features = new ApiFeatures(
      PurchaseFollowUp.find({ isDeleted: { $ne: true } }),
      query,
    )
      .filter()
      .search(['followUpNumber', 'poNumber', 'indentNumber', 'vendorName'])
      .sort()
      .select()
      .paginate();
    const result = await features.exec();

    // Delivery context for the tracker view, read live from each row's PO:
    // expected delivery date and outstanding qty (Σ quantity − receivedQty,
    // same formula as GRN stats). lastFollowUpAt = the latest logged contact,
    // falling back to the last recorded actual.
    const poIds = [...new Set(result.docs.map((d) => String(d.poId)).filter(Boolean))];
    const pos = poIds.length
      ? await VendorPurchaseOrder.find({ _id: { $in: poIds } })
        .select('expectedDeliveryDate items.quantity items.receivedQty items.unit poStatus').lean()
      : [];
    const poMap = new Map(pos.map((p) => [String(p._id), p]));
    result.docs = result.docs.map((d) => {
      const po = poMap.get(String(d.poId));
      const items = po?.items || [];
      const pendingQty = items.reduce((s, it) => s + Math.max(0, (it.quantity || 0) - (it.receivedQty || 0)), 0);
      const units = [...new Set(items.map((it) => it.unit).filter(Boolean))];
      const lastLog = (d.communicationLog || []).reduce((m, c) => (c.timestamp && (!m || c.timestamp > m) ? c.timestamp : m), null);
      return {
        ...d,
        expectedDeliveryDate: po?.expectedDeliveryDate || null,
        poStatus: po?.poStatus,
        pendingQty: Math.round(pendingQty * 100) / 100,
        pendingQtyUnit: units.length === 1 ? units[0] : '',
        lastFollowUpAt: lastLog || d.actualAt || null,
      };
    });
    return result;
  },

  async getById(id) {
    const fu = await PurchaseFollowUp.findOne({ _id: id, isDeleted: { $ne: true } })
      .populate('performedBy', 'name')
      .lean();
    if (!fu) throw new AppError('Follow-up not found', 404);
    return fu;
  },

  async getByPo(poId) {
    return PurchaseFollowUp.find({ poId, isDeleted: { $ne: true } }).sort('-createdAt').lean();
  },

  async getStats() {
    const now = new Date();
    const rows = await PurchaseFollowUp.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total:       { $sum: 1 },
          pending:     { $sum: { $cond: [{ $in: ['$followUpStatus', [FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED]] }, 1, 0] } },
          done:        { $sum: { $cond: [{ $eq: ['$followUpStatus', FOLLOWUP_STATUS.DONE] }, 1, 0] } },
          delayed:     { $sum: { $cond: [{ $and: [
            { $in: ['$followUpStatus', [FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED]] },
            { $lt: ['$plannedAt', now] },
          ] }, 1, 0] } },
          readyForGrn: { $sum: { $cond: [{ $eq: ['$followUpStatus', FOLLOWUP_STATUS.READY_FOR_GRN] }, 1, 0] } },
        },
      },
    ]);
    return rows[0] || { total: 0, pending: 0, done: 0, delayed: 0, readyForGrn: 0 };
  },

  async update(id, data, user) {
    const fu = await findOrThrow(id);
    if (![FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED].includes(fu.followUpStatus)) {
      throw new AppError('Only pending follow-ups can be edited', 400);
    }
    // A planned-date move is named in the audit entry (the edit form round-trips
    // the date as YYYY-MM-DD, so compare calendar days, not timestamps).
    const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    const prevPlannedAt = fu.plannedAt;
    const plannedMoved = data.plannedAt && day(data.plannedAt) !== day(prevPlannedAt);
    // A "Next Date to Follow Up" cycle keeps its next date equal to the planned
    // date, and that next date stays on or after the cycle's Actual Date.
    const syncNext = plannedMoved && isNextDateCycle(fu);
    if (syncNext && isNextBeforeActual(fu.actualAt, data.plannedAt)) {
      throw new AppError(`${NEXT_BEFORE_ACTUAL} (${new Date(fu.actualAt).toDateString()})`, 400);
    }
    Object.assign(fu, data);
    if (syncNext) fu.nextFollowUpDate = fu.plannedAt;
    fu.updatedBy = user?._id;
    fu.activityTimeline.push({
      action: 'UPDATE',
      description: plannedMoved
        ? `Follow-up updated — planned date changed from ${new Date(prevPlannedAt).toDateString()} to ${new Date(data.plannedAt).toDateString()}${syncNext ? '; next follow-up date updated to match' : ''}`
        : 'Follow-up updated',
      actorId: user?._id,
    });
    return fu.save();
  },

  /**
   * Delete a follow-up. A pending / rescheduled one simply goes; a done or
   * ready-for-GRN one needs a reason (procurement.deleteFollowUp) and goes only
   * while no GRN on its PO rests on it. The PO's follow-up mirror is then
   * re-derived from the follow-ups it still has.
   */
  async remove(id, user, { reason } = {}) {
    const fu = await findOrThrow(id);
    const open = [FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED].includes(fu.followUpStatus);
    const label = `Follow-up ${fu.followUpNumber || ''}`.trim();
    const why = open ? String(reason || '').trim() : deleteReason(reason, label);
    if (!open) assertNothingAfter(label, await laterStepsOf.followUp(fu.poId));
    const wasActive = fu.isActiveFollowUp !== false;
    const savedMirror = pick(await VendorPurchaseOrder.findById(fu.poId).select(PO_MIRROR_FIELDS.join(' ')).lean(), PO_MIRROR_FIELDS);
    fu.isDeleted = true;
    fu.deletedAt = new Date();
    fu.deletedBy = user?._id;
    // The partial unique index only inspects isActiveFollowUp, not isDeleted —
    // without this, a soft-deleted active record would still block a new one.
    fu.isActiveFollowUp = false;
    fu.activityTimeline.push({ action: 'DELETE', description: why ? `Follow-up deleted. Reason: ${why}` : 'Follow-up deleted', actorId: user?._id });
    const saved = await fu.save();
    await resyncPoFollowUp(fu.poId);
    const args = { poId: fu.poId, followUpId: fu._id, wasActive, savedMirror };
    await binDeleted('followUp', PurchaseFollowUp, fu, {
      title: fu.followUpNumber || 'Follow-up',
      subtitle: [fu.poNumber && `PO ${fu.poNumber}`, fu.vendorName, String(fu.followUpStatus || '').replace(/_/g, ' ').toLowerCase()].filter(Boolean).join(' · '),
      keywords: [fu.poNumber, fu.indentNumber],
      reason: why,
      user,
      set: { isActiveFollowUp: wasActive },
      before: [binPlan.hook('procurement.followUp.check', args)],
      after: [binPlan.hook('procurement.followUp.mirror', args)],
    });
    return saved;
  },

  // Rule 4: record a follow-up cycle.
  //
  // Outcome is driven by which date the user provides (mutually exclusive):
  //  • Final Material Date  → delivery confirmed → READY_FOR_GRN (statusDone=YES),
  //    mirror the PO so the GRN flow unlocks.
  //  • Next Follow-up Date  → still chasing the vendor → RESCHEDULED (statusDone=NO);
  //    the follow-up stays active so the user can "Follow-up Again" later and only
  //    then enter the Final Material Date. (Eliminates the old dead-end.)
  // The communication log + activity timeline accumulate across every cycle.
  async markDone(id, data, user) {
    const fu = await findOrThrow(id);
    if (![FOLLOWUP_STATUS.PENDING, FOLLOWUP_STATUS.RESCHEDULED].includes(fu.followUpStatus)) {
      throw new AppError('Only pending/rescheduled follow-ups can be updated', 400);
    }
    // The two dates are different outcomes, never alternatives for one another.
    if (data.finalMaterialDate && data.nextFollowUpDate) {
      throw new AppError('Enter either a Next Follow-up Date or a Final Material Date, not both', 400);
    }
    const actualAt = data.actualAt ? new Date(data.actualAt) : new Date();
    const dateError = followUpDateError({ actualAt, nextFollowUpDate: data.nextFollowUpDate });
    if (dateError) throw new AppError(dateError, 400);
    const hasFinal = !!data.finalMaterialDate;
    const hasNext = !hasFinal && !!data.nextFollowUpDate;

    fu.actualAt = actualAt;
    fu.timeDelayMinutes = computeDelayMinutes(fu.plannedAt, actualAt);
    if (data.followUpType) fu.followUpType = data.followUpType;
    if (data.remarks) fu.remarks = data.remarks;
    fu.performedBy = user?._id;
    fu.performedByName = user?.name || fu.performedByName;
    if (data.contactPerson) fu.contactPerson = data.contactPerson;
    // Every cycle is logged (message optional) so the history is complete.
    fu.communicationLog.push(logEntry(data.followUpType || fu.followUpType, data.message, user, {
      outcome: hasFinal ? 'READY_FOR_GRN' : (hasNext ? 'FOLLOWED_UP' : 'DONE'),
      contactPerson: data.contactPerson,
      actualAt,
      nextFollowUpDate: hasNext ? new Date(data.nextFollowUpDate) : null,
      finalMaterialDate: hasFinal ? new Date(data.finalMaterialDate) : null,
      remarks: data.remarks || '',
    }));
    fu.updatedBy = user?._id;

    if (hasFinal) {
      // Delivery date confirmed → ready for GRN.
      fu.statusDone = 'YES';
      fu.followUpStatus = FOLLOWUP_STATUS.READY_FOR_GRN;
      fu.finalMaterialDate = new Date(data.finalMaterialDate);
      fu.nextFollowUpDate = null;
      fu.isActiveFollowUp = false; // cycle concluded — frees the PO for a future follow-up, if ever needed
      fu.activityTimeline.push({ action: 'READY_FOR_GRN', description: 'Final Material Date confirmed — ready for GRN', actorId: user?._id });
      await fu.save();
      // PO mirror — unlocks the GRN gate.
      await setPoFollowUpStatus(fu.poId, {
        followUpStatus: PO_FOLLOWUP_STATUS.READY_FOR_GRN,
        readyForGrnAt: new Date(),
        finalMaterialDate: fu.finalMaterialDate,
      });
      return fu;
    }

    if (hasNext) {
      // Vendor not yet confirmed → keep the follow-up active for the next cycle.
      fu.statusDone = 'NO';
      fu.followUpStatus = FOLLOWUP_STATUS.RESCHEDULED;
      fu.nextFollowUpDate = new Date(data.nextFollowUpDate);
      fu.plannedAt = fu.nextFollowUpDate; // the next planned contact
      fu.isActiveFollowUp = true; // still the active cycle for this PO
      fu.activityTimeline.push({ action: 'RESCHEDULED', description: `Follow-up continued — next on ${fu.nextFollowUpDate.toDateString()}`, actorId: user?._id });
      return fu.save();
    }

    // Neither date (legacy / unexpected) → close the cycle as done.
    fu.statusDone = 'YES';
    fu.followUpStatus = FOLLOWUP_STATUS.DONE;
    fu.isActiveFollowUp = false; // cycle concluded — frees the PO for a future follow-up
    fu.activityTimeline.push({ action: 'DONE', description: 'Follow-up marked done', actorId: user?._id });
    return fu.save();
  },

  // Rule 5: reschedule to a new date.
  async reschedule(id, data, user) {
    const fu = await findOrThrow(id);
    if ([FOLLOWUP_STATUS.READY_FOR_GRN, FOLLOWUP_STATUS.CLOSED].includes(fu.followUpStatus)) {
      throw new AppError(`Cannot reschedule a ${fu.followUpStatus} follow-up`, 400);
    }
    if (isBeforeToday(data.nextFollowUpDate)) throw new AppError(NEXT_BEFORE_TODAY, 400);
    fu.followUpStatus = FOLLOWUP_STATUS.RESCHEDULED;
    fu.nextFollowUpDate = new Date(data.nextFollowUpDate);
    fu.isActiveFollowUp = true; // still the active cycle for this PO
    if (data.followUpType) fu.followUpType = data.followUpType;
    if (data.remarks) fu.remarks = data.remarks;
    if (data.contactPerson) fu.contactPerson = data.contactPerson;
    fu.communicationLog.push(logEntry(data.followUpType || fu.followUpType, data.message || `Rescheduled to ${new Date(data.nextFollowUpDate).toDateString()}`, user, {
      outcome: 'RESCHEDULED', contactPerson: data.contactPerson,
      nextFollowUpDate: new Date(data.nextFollowUpDate), remarks: data.remarks || '',
    }));
    fu.updatedBy = user?._id;
    fu.activityTimeline.push({ action: 'RESCHEDULE', description: 'Follow-up rescheduled', actorId: user?._id });
    return fu.save();
  },

  // Rule 6: material confirmed — hand over to (future) GRN. No stock here.
  async markReadyForGrn(id, data, user) {
    const fu = await findOrThrow(id);

    // Allowed only after at least one follow-up for this PO is DONE.
    const anyDone = fu.followUpStatus === FOLLOWUP_STATUS.DONE
      || await PurchaseFollowUp.exists({ poId: fu.poId, followUpStatus: FOLLOWUP_STATUS.DONE, isDeleted: { $ne: true } });
    if (!anyDone) {
      throw new AppError('Mark at least one follow-up as DONE before declaring material ready for GRN', 400);
    }

    // Rule: material delivery must be CONFIRMED — a Final Material Date is
    // required (from the payload or already captured on the follow-up). A pending
    // Next Follow-up Date does not confirm delivery and cannot unlock GRN.
    const finalMaterialDate = data.finalMaterialDate || fu.finalMaterialDate;
    if (!finalMaterialDate) {
      throw new AppError('Final Material Date is required before marking Ready for GRN.', 400);
    }

    fu.followUpStatus = FOLLOWUP_STATUS.READY_FOR_GRN;
    fu.finalMaterialDate = new Date(finalMaterialDate);
    fu.isActiveFollowUp = false; // cycle concluded — frees the PO for a future follow-up, if ever needed
    if (data.remarks) fu.remarks = data.remarks;
    fu.updatedBy = user?._id;
    fu.activityTimeline.push({ action: 'READY_FOR_GRN', description: 'Material declared ready for GRN', actorId: user?._id });
    await fu.save();

    // PO mirror — the GRN module keys off these.
    await setPoFollowUpStatus(fu.poId, {
      followUpStatus: PO_FOLLOWUP_STATUS.READY_FOR_GRN,
      readyForGrnAt: new Date(),
      finalMaterialDate: fu.finalMaterialDate,
    });

    return fu;
  },
};

// ── Recycle Bin: a restored follow-up ───────────────────────────────────────
// Refused when its PO is gone / cancelled / closed, or (for a running cycle)
// the PO has another running follow-up now. Afterwards the PO's mirror shows
// it again (ready for GRN, or in progress) — see followUpMirrorAfterRestore.
registerRestoreHook('procurement.followUp.check', async ({ poId, followUpId, wasActive }, { session }) => {
  const po = await VendorPurchaseOrder.findById(poId).session(session || null).select('poNumber poStatus isDeleted').lean();
  if (!po || po.isDeleted) refuse('Its purchase order is deleted — restore the PO first.');
  if ([PO_STATUS.CANCELLED, PO_STATUS.CLOSED].includes(po.poStatus)) refuse(`PO ${po.poNumber} is ${po.poStatus.toLowerCase()} now, so its follow-up can't come back.`);
  if (wasActive) {
    const other = await PurchaseFollowUp.findOne({
      poId, _id: { $ne: followUpId }, isDeleted: { $ne: true }, isActiveFollowUp: true,
    }).session(session || null).select('followUpNumber').lean();
    if (other) refuse(`PO ${po.poNumber} has a running follow-up now (${other.followUpNumber}) — only one can run at a time.`);
  }
});

registerRestoreHook('procurement.followUp.mirror', async ({ poId, followUpId, savedMirror }, { session }) => {
  const [po, fu] = await Promise.all([
    VendorPurchaseOrder.findById(poId).session(session || null).select(PO_MIRROR_FIELDS.join(' ')).lean(),
    PurchaseFollowUp.findById(followUpId).session(session || null).select('followUpStatus finalMaterialDate').lean(),
  ]);
  if (!po || !fu) return;
  const patch = followUpMirrorAfterRestore(po, fu, savedMirror, FOLLOWUP_STATUS, PO_FOLLOWUP_STATUS);
  if (patch) await VendorPurchaseOrder.updateOne({ _id: poId }, { $set: patch }, session ? { session } : undefined);
});
