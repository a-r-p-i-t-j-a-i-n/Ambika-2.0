import React from 'react';
import { Box, ButtonBase, Tooltip } from '@mui/material';
import { BadgeCheck, CircleCheck, CircleX } from 'lucide-react';

/**
 * The Approval button in an indent row's action cell (Step 1.1A):
 *   Pending approval → "Approve"  — opens the existing Approve / Reject dialog
 *   Approved         → "Approved" — opens the read-only approval details
 *   Rejected         → "Rejected" — the same details, with the reasons
 *   Draft            → an empty slot (nothing to approve yet), so the eye and
 *                      ⋮ stay in the same place on every row.
 * Light, mild tones; the click never opens the row.
 */
export const APPROVAL_BUTTON_WIDTH = 96;

const TONES = {
  PENDING_APPROVAL: { label: 'Approve', Icon: CircleCheck, fg: '#b45309', bg: '#fffbeb', bd: '#fcd34d', hover: '#fef3c7', hint: 'Approve or reject this indent' },
  APPROVED: { label: 'Approved', Icon: BadgeCheck, fg: '#047857', bg: '#ecfdf5', bd: '#a7f3d0', hover: '#d1fae5', hint: 'See the approval' },
  REJECTED: { label: 'Rejected', Icon: CircleX, fg: '#b91c1c', bg: '#fef2f2', bd: '#fecaca', hover: '#fee2e2', hint: 'See the rejection' },
};

const IndentApprovalButton = ({ indent, onApprove, onView }) => {
  const tone = TONES[indent?.approvalStatus];
  if (!tone) return <Box aria-hidden sx={{ width: APPROVAL_BUTTON_WIDTH, flexShrink: 0 }} />;
  const pending = indent.approvalStatus === 'PENDING_APPROVAL';
  const { Icon } = tone;
  return (
    <Tooltip title={tone.hint} disableFocusListener>
      <ButtonBase
        data-testid="indent-approval-button"
        data-status={indent.approvalStatus}
        aria-label={`${pending ? 'Approve' : 'Approval of'} ${indent.indentNumber}`}
        onClick={(e) => { e.stopPropagation(); (pending ? onApprove : onView)(indent); }}
        sx={{
          flexShrink: 0, width: APPROVAL_BUTTON_WIDTH, height: 30, borderRadius: '6px', gap: 0.5,
          fontSize: '0.74rem', fontWeight: 700, fontFamily: 'inherit',
          color: tone.fg, bgcolor: tone.bg, border: `1px solid ${tone.bd}`,
          transition: 'background-color 0.15s',
          '&:hover': { bgcolor: tone.hover },
          '&.Mui-focusVisible': { outline: `2px solid ${tone.bd}`, outlineOffset: 1 },
        }}
      >
        <Icon size={14} strokeWidth={2.2} />
        {tone.label}
      </ButtonBase>
    </Tooltip>
  );
};

export default IndentApprovalButton;
