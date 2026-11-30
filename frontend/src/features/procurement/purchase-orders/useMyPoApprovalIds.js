import { useMemo } from 'react';
import { useGetMyFmsTasksQuery } from '../../../store/api/fmsDoerApi';

/**
 * Ids of the POs waiting in the caller's own PO Approval tasks (as a main doer
 * or a buddy) — the same rows My FMS Tasks shows. Doer Assignment decides who
 * approves POs, so these POs may be approved by the caller even without
 * procurement.approve (the server checks the same: fms-doers/fmsStepDoer.js).
 * Shares My FMS Tasks' cached request.
 */
export const useMyPoApprovalIds = () => {
  const { data } = useGetMyFmsTasksQuery();
  return useMemo(() => new Set(
    (data?.data || [])
      .filter((t) => t.fmsKey === 'PURCHASE' && t.stepKey === 'PO_APPROVAL' && t.entityType === 'PO' && t.status === 'OPEN')
      .map((t) => String(t.entityId?._id || t.entityId)),
  ), [data]);
};
