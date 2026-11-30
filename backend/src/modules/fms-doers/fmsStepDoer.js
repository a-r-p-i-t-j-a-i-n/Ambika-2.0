/**
 * "Is this person a doer of this step?" — Doer Assignment decides who does a
 * step, so the people it names (main doers and buddies) may act on that step's
 * items even without the module permission the step's page would otherwise ask
 * for (PO Approval: procurement.approve — see procurement/purchase-order/poApproval.js).
 *
 * A person counts when they are on the item's OPEN task for the step (what their
 * My FMS Tasks shows), or in the step's current Doer Assignment (a change saved
 * without "Also update items already pending" still applies). Read-only.
 */
import { FmsTask, FmsDoerAssignment, FMS_TASK_STATUS } from './fmsDoer.model.js';
import { stepPlanOf, taskDoerIds, taskBuddyIds } from './fmsPlan.rules.js';

/** Pure: is `userId` a main doer / buddy on `task` or in the step `plan` row. */
export const isDoerOf = ({ task = null, plan = null } = {}, userId) => {
  if (!userId) return false;
  const uid = String(userId);
  if (task && [...taskDoerIds(task), ...taskBuddyIds(task)].includes(uid)) return true;
  if (plan) {
    const { doerIds, buddyIds } = stepPlanOf(plan);
    if ([...doerIds, ...buddyIds].includes(uid)) return true;
  }
  return false;
};

/**
 * Whether `userId` is a doer of `fmsKey`/`stepKey` — for the item
 * (`entityType` + `entityId`) when given, else by the step's Doer Assignment.
 */
export const isStepDoer = async ({ fmsKey, stepKey, entityType, entityId, userId }) => {
  if (!userId) return false;
  const [task, plan] = await Promise.all([
    entityId
      ? FmsTask.findOne({ fmsKey, stepKey, entityType, entityId, status: FMS_TASK_STATUS.OPEN })
        .select('assignedDoerId assignedDoerIds buddyIds').lean()
      : null,
    FmsDoerAssignment.findOne({ fmsKey, stepKey, isActive: true, isDeleted: false })
      .select('doerUserId doerUserIds backupUserIds').lean(),
  ]);
  return isDoerOf({ task, plan }, userId);
};
