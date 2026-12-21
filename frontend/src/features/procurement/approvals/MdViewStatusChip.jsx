import React from 'react';
import StatusChip from '../components/StatusChip';
import { MD_VIEW_STATUS, MD_REVIEW_STATUS } from './mdApprovalMeta';

/** Pending (amber) / Approved (blue) / Completed (green) — the MD Approval screen's status. */
const MdViewStatusChip = ({ status }) => {
  const meta = MD_VIEW_STATUS[status] || { label: status || '—', tone: 'neutral' };
  return <StatusChip status={status} label={meta.label} tone={meta.tone} />;
};

/** The MD Review & Sign track (Pending Review / Reviewed & Signed) — beside, never instead of, the approval status. */
export const MdReviewStatusChip = ({ status }) => {
  const meta = MD_REVIEW_STATUS[status];
  if (!meta) return null;
  return (
    <span data-testid="md-review-chip" data-review={status} style={{ display: 'inline-flex' }}>
      <StatusChip status={status} label={meta.label} tone={meta.tone} />
    </span>
  );
};

export default MdViewStatusChip;
