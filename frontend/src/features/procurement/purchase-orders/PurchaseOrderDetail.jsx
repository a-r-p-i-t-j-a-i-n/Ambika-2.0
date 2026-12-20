import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useSmartBack } from '../../../hooks/useSmartBack';
import {
  Box, Typography, Button, CircularProgress, Chip,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
} from '@mui/material';
import {
  ArrowLeft, Pencil, CheckCircle2, Send, FileDown, Ban, ShoppingBag,
  Hash, FileText, PhoneCall, PackageCheck, Eye, CircleSlash,
  RotateCcw, GitBranch, AlertTriangle, ClipboardCheck, Wallet,
} from 'lucide-react';
import { alpha } from '@mui/material/styles';
import { useSnackbar } from 'notistack';
import {
  useGetPurchaseOrderQuery,
  useCancelPurchaseOrderMutation,
  useGetFollowUpsByPoQuery,
  useCreateFollowUpMutation,
  useGetProformaInvoicesByPoQuery,

  useGetGrnsByPoQuery,
  useGeneratePurchaseOrderPdfMutation,
  useUpdatePurchaseOrderTermsMutation,
  useSubmitPurchaseOrderMutation,
  useGetPoTermsDefaultsQuery,

} from '../../../store/api/procurementApi';
import { PoStatusChip, PoReleaseChip, fmtDate, poDisplayNumber } from './poMeta';
import { PFMS, pfmsPageSx, pfmsTableHeadSx } from '../pfmsTheme';
import useRowNavigation, { rowNavigationTableSx } from '../common/useRowNavigation';
import StatusChip from '../components/StatusChip';
import NextStepBanner from '../components/NextStepBanner';
import PurchaseOrderFormDrawer from './PurchaseOrderFormDrawer';
import PurchaseOrderApprovalDialog from './PurchaseOrderApprovalDialog';
import PurchaseOrderReleaseDialog from './PurchaseOrderReleaseDialog';
import PurchaseOrderPdfPreview from './PurchaseOrderPdfPreview';
import PoItemsTable from './PoItemsTable';
import PoRateChangesPanel from './PoRateChangesPanel';
import { PoFollowUpChip, FuStatusChip, FuTypeChip, fmtDate as fmtFuDate } from '../follow-ups/fuMeta';
import FollowUpFormDrawer from '../follow-ups/FollowUpFormDrawer';
import FollowUpDoneDialog from '../follow-ups/FollowUpDoneDialog';
import FollowUpReadyForGrnDialog from '../follow-ups/FollowUpReadyForGrnDialog';
import { PoPiChip, fmtINR as fmtPiINR } from '../proforma-invoices/piMeta';
import ProformaInvoiceFormDrawer from '../proforma-invoices/ProformaInvoiceFormDrawer';
import ProformaInvoiceApprovalDialog from '../proforma-invoices/ProformaInvoiceApprovalDialog';
import PurchaseOrderPiNotRequiredDialog from './PurchaseOrderPiNotRequiredDialog';
import PoTermsDialog from './PoTermsDialog';
import { effectivePoTerms, PO_FORMAT_LABEL } from './poTerms';
import { isMdForDirectSave } from './poDirectSave';
import PoApprovalStateChip from './PoApprovalStateChip';
import { awaitsSubmission } from './poSubmission';
import { poApprovalBlockReason } from './poApproval';
import { useMyPoApprovalIds } from './useMyPoApprovalIds';
import { usePermissions } from '../../../hooks/usePermission';

import { GrnStatusChip } from '../grn/grnMeta';
import { grnPoBlockReason } from '../grn/grnPoBlockReason';
import GrnFormDialog from '../grn/GrnFormDialog';
import FmsDoerCard from '../../fms-doers/FmsDoerCard';
import PfmsDetailHeader from '../components/PfmsDetailHeader';
import { MdReviewStatusChip } from '../approvals/MdViewStatusChip';
import PfmsDetailsCard, { PfmsDetailsSection } from '../components/PfmsDetailsCard';
import PfmsActivityHistory from '../components/PfmsActivityHistory';
import { usePfmsViewingStep } from '../components/usePfmsViewingStep';
import { stepCode } from '../components/pfmsDetailModel';

// Vertical rhythm between header → details card → history.
const SECTION_GAP = 2;

// Tax identifiers (GST / PAN) in monospace, inside their tiles.
const MONO_SX = { fontFamily: 'ui-monospace, monospace', letterSpacing: '.02em' };

// tel:/mailto: link styled as a plain Field value (no icon avatar).
const LinkValue = ({ text, href }) => {
  if (!text) return '—';
  if (!href) return text;
  return (
    <Typography component="a" href={href} sx={{ fontSize: 'inherit', fontWeight: 'inherit', color: 'inherit', textDecoration: 'none', '&:hover': { color: 'primary.main', textDecoration: 'underline' } }}>
      {text}
    </Typography>
  );
};

const PurchaseOrderDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const followUpRowNav = useRowNavigation({ to: (fu) => `/procurement/follow-ups/${fu._id}` });
  const goBack = useSmartBack('/purchase-fms/purchase-orders');
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading } = useGetPurchaseOrderQuery(id);
  const po = data?.data;
  const [cancelPo] = useCancelPurchaseOrderMutation();
  const [generatePoPdf, { isLoading: pdfGenerating }] = useGeneratePurchaseOrderPdfMutation();
  const [createFollowUp, { isLoading: startingFollowUp }] = useCreateFollowUpMutation();

  const [updateTerms, { isLoading: savingTerms }] = useUpdatePurchaseOrderTermsMutation();
  const [submitPo, { isLoading: submittingPo }] = useSubmitPurchaseOrderMutation();
  const { data: termsDefaultsRes } = useGetPoTermsDefaultsQuery();
  const isMd = useSelector((s) => isMdForDirectSave(s.auth.user));
  const authUser = useSelector((s) => s.auth.user);
  const { can } = usePermissions();
  // POs in the user's own PO Approval tasks (Doer Assignment) — they may approve these.
  const myApprovalIds = useMyPoApprovalIds();
  const [termsOpen, setTermsOpen] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [previewPo, setPreviewPo] = useState(null);
  const [fuFormOpen, setFuFormOpen] = useState(false);
  const [fuDoneOpen, setFuDoneOpen] = useState(false);
  const [fuActiveTarget, setFuActiveTarget] = useState(null);
  const [fuReadyOpen, setFuReadyOpen] = useState(false);

  // Step 1.5 — follow-ups linked to this PO (relevant once released or beyond).
  const fuRelevant = Boolean(data?.data) &&
    (data.data.poStatus === 'RELEASED_TO_VENDOR' || data.data.followUpStatus !== 'NOT_STARTED');
  const { data: fuRes } = useGetFollowUpsByPoQuery(id, { skip: !fuRelevant });
  const followUps = fuRes?.data || [];
  const lastFollowUp = followUps[0] || null; // sorted -createdAt by the API
  const lastDoneFollowUp = followUps.find((f) => f.followUpStatus === 'DONE') || null;
  // Ready For GRN is only offered once a DONE follow-up has a confirmed Final
  // Material Date — a pending Next Follow-up Date keeps the follow-up active.
  const readyFollowUp = followUps.find((f) => f.followUpStatus === 'DONE' && f.finalMaterialDate) || null;
  const nextFollowUpDate = followUps
    .map((f) => f.nextFollowUpDate)
    .filter(Boolean)
    .sort((a, b) => new Date(b) - new Date(a))[0] || null;

  // Step 1.6 — proforma invoice linked to this PO.
  const [piFormOpen, setPiFormOpen] = useState(false);
  const [piApprovalOpen, setPiApprovalOpen] = useState(false);
  const [piNotReqOpen, setPiNotReqOpen] = useState(false);
  const { data: piRes } = useGetProformaInvoicesByPoQuery(id, { skip: !fuRelevant });
  const livePi = (piRes?.data || []).find((p) => p.piStatus !== 'CANCELLED') || null;
  // PI is optional: once marked Not Required, all PI / advance-payment actions are disabled.
  const isPiNotRequired = data?.data?.piStatus === 'PI_NOT_REQUIRED';
  const canCreatePi = data?.data?.poStatus === 'RELEASED_TO_VENDOR' && !livePi && !isPiNotRequired;
  const canApprovePi = !isPiNotRequired && livePi && ['DRAFT', 'RECEIVED'].includes(livePi.piStatus) && livePi.approvalStatus !== 'APPROVED';


  // Step 1.8 — goods receipt notes against this PO.
  const [grnFormOpen, setGrnFormOpen] = useState(false);
  // The draft GRN opened in the GRN + QC form (where it is saved and completed).
  const [grnDraftOpen, setGrnDraftOpen] = useState(false);
  const grnRelevant = Boolean(data?.data) &&
    ['RELEASED_TO_VENDOR', 'PARTIAL_RECEIVED', 'FULLY_RECEIVED'].includes(data.data.poStatus);
  const { data: grnRes } = useGetGrnsByPoQuery(id, { skip: !grnRelevant });
  const grns = grnRes?.data || [];
  // The GRN currently in progress for this PO (sorted -createdAt by the API) —
  // its own lifecycle (Draft → complete → QC) must resolve before a fresh
  // "Create GRN" is offered again.
  const activeGrn = grns.find((g) => g.grnStatus !== 'CANCELLED') || null;
  // GRN gate: PI settled (and the PI-Required order kept) — see grnPoBlockReason, the
  // same rule as the backend's grn.service create(). The material Follow-up is OPTIONAL:
  // it never gates GRN. An approved PI is settled: its advance payment / MD approval never blocks GRN.
  const grnGateMet = Boolean(data?.data) && !grnPoBlockReason(data.data);
  // A new PO needs the full gate; one already partially received keeps receiving (back-compat).
  // Blocked while the active GRN is still a draft — it must be completed first.
  const canCreateGrn = activeGrn?.grnStatus !== 'DRAFT' && (
    data?.data?.poStatus === 'PARTIAL_RECEIVED'
    || (data?.data?.poStatus === 'RELEASED_TO_VENDOR' && grnGateMet)
  );
  const totalReceived = (po?.items || []).reduce((s, it) => s + (it.receivedQty || 0), 0);
  const totalOrdered = (po?.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
  // GRN-state gate — drives the Next Action / Quick Actions once a GRN exists:
  // Draft → Open GRN + QC; Partial-received with pending qty → Create Next GRN;
  // Partial/Fully received with QC still pending → Open GRN & QC (QC sits on the GRN page).
  const grnGate = (() => {
    if (!activeGrn) return null;
    if (activeGrn.grnStatus === 'DRAFT') {
      return {
        tone: 'warning', text: 'A draft GRN exists for this PO — finish it and its Incoming QC on the GRN + QC form; accepted stock posts when the QC completes.',
        primary: { label: 'Open GRN + QC', icon: <PackageCheck size={16} />, onClick: () => setGrnDraftOpen(true) },
      };
    }
    if (activeGrn.qcStatus !== 'PENDING') return null; // this GRN's QC is already resolved
    if (activeGrn.grnStatus === 'PARTIAL_RECEIVED' && totalOrdered > totalReceived) {
      return {
        tone: 'warning', text: 'Some items are still pending receipt — create the next GRN.',
        primary: { label: 'Create Next GRN', icon: <PackageCheck size={16} />, onClick: () => setGrnFormOpen(true) },
      };
    }
    // QC is entered on the GRN page, directly under the GRN (one combined step).
    // The GRN's MD approval is tracked separately and never holds QC back.
    return {
      tone: 'success', text: 'Goods received — run Incoming QC on the GRN page.',
      primary: { label: 'Open GRN & QC', icon: <ClipboardCheck size={16} />, onClick: () => navigate(`/procurement/grns/${activeGrn._id}#qc`) },
    };
  })();

  // PI optional: offer "Mark PI Not Required" only for a released PO with no PI
  // in progress and no GRN yet (server enforces the same rules + permission).
  const canMarkPiNotRequired = data?.data?.poStatus === 'RELEASED_TO_VENDOR'
    && data?.data?.piStatus === 'NOT_RECEIVED' && !livePi && grns.length === 0;

  // Purchase orders are Step 1.04. The PO page is also where its follow-ups
  // (1.05), PI (1.06) and goods receipt (1.08) are started, so the step lists
  // of those steps open it on their step (?step=1.05 / 1.06 / 1.08) — the page
  // then shows only that step's part (client request).
  const viewStep = usePfmsViewingStep([4, 8], 4);
  const showStep = (n) => (n === 6 ? viewStep === 6 || viewStep === 7 : viewStep === n);
  // Opened from an FMS task (My FMS Tasks adds ?fmsTask=).
  const [searchParams] = useSearchParams();
  const fromTask = searchParams.get('fmsTask');


  if (isLoading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (!po) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h6">Purchase Order not found</Typography>
        <Button startIcon={<ArrowLeft size={16} />} onClick={() => navigate('/purchase-fms/purchase-orders')}>Back to list</Button>
      </Box>
    );
  }

  const isDraft = po.approvalStatus === 'DRAFT';
  const canRelease = po.approvalStatus === 'APPROVED' && po.releaseStatus !== 'RELEASED';
  const canCancel = !['FULLY_RECEIVED', 'CLOSED', 'CANCELLED'].includes(po.poStatus);

  // Terms & Conditions — editable until release (approved: MD only, as the
  // server enforces). After release they are what the vendor's PDF says.
  const poTerms = effectivePoTerms(po, termsDefaultsRes?.data);
  const termsLockedReason = po.poStatus === 'CANCELLED' ? 'Cancelled — revise the PO to change its terms'
    : po.releaseStatus === 'RELEASED' ? 'Final — as printed on the PDF sent to the vendor'
      : po.approvalStatus === 'APPROVED' && !isMd ? 'Approved — only the MD can change these terms'
        : !['DRAFT', 'APPROVED'].includes(po.approvalStatus) ? 'Cannot be changed on a rejected PO' : '';
  const canEditTerms = !termsLockedReason;
  const saveTerms = async (text) => {
    try {
      await updateTerms({ id: po._id, termsAndConditions: text }).unwrap();
      enqueueSnackbar('Terms & Conditions saved — the PO PDF now prints them', { variant: 'success' });
      setTermsOpen(false);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Failed to save the Terms & Conditions', { variant: 'error' });
    }
  };

  // ── Delivery indicator — derived only from PO status + the currently
  // effective expected date (final commitment > revised/next > original),
  // never from follow-up notes or a new status enum. ──
  const effectiveExpectedDate = po.finalMaterialDate || nextFollowUpDate || po.expectedDeliveryDate || null;
  const deliveryStatus = (() => {
    if (po.poStatus === 'FULLY_RECEIVED') return { label: 'Fully Received', tone: 'green' };
    if (po.poStatus === 'PARTIAL_RECEIVED') return { label: 'Partially Received', tone: 'orange' };
    if (po.poStatus !== 'RELEASED_TO_VENDOR' || !effectiveExpectedDate) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const exp = new Date(effectiveExpectedDate); exp.setHours(0, 0, 0, 0);
    if (exp.getTime() === today.getTime()) return { label: 'Due Today', tone: 'amber' };
    if (exp.getTime() < today.getTime()) return { label: 'Overdue', tone: 'red' };
    return { label: 'Upcoming', tone: 'blue' };
  })();
  // Routine delivery follow-ups close once the PO is fully received — matches
  // the backend's own eligibility gate (followUpService.create), not a new rule.
  const deliveryFollowUpsClosed = po.poStatus === 'FULLY_RECEIVED';

  // ── Unified follow-up action (Issue 1 — one button, not two entry points) ──
  // - open cycle (pending/resched)        → Update Follow-up
  // - no active record, PO already has an
  //   Expected Delivery Date              → Update Follow-up (the first record
  //   is created transparently, skipping the bare "New Material Follow-up"
  //   form — the PO already carries the vendor's delivery commitment, so
  //   there's nothing that form would ask for that isn't already known)
  // - no active record AND no Expected
  //   Delivery Date (legacy PO predating
  //   the mandatory field)                → Create Follow-up (asks for a
  //   Planned Date explicitly, since there is nothing to default it from)
  // - DONE + final date but the PO mirror hasn't flipped yet (legacy edge case)
  //   → Mark Ready for GRN
  // - material confirmed                  → done (chip, no button)
  //
  // "Current" record = the one PENDING/RESCHEDULED follow-up, found by scanning
  // every record for this PO (same pattern as `readyFollowUp` above), NOT just
  // the most-recently-created one — in normal operation there is at most one
  // active record at a time (the backend now rejects creating a second), but
  // this stays correct even against stale/legacy data where that invariant
  // didn't hold.
  const activeFollowUp = followUps.find((f) => ['PENDING', 'RESCHEDULED'].includes(f.followUpStatus)) || null;

  const startOrContinueFollowUp = async () => {
    if (activeFollowUp) { setFuActiveTarget(activeFollowUp); setFuDoneOpen(true); return; }
    try {
      const res = await createFollowUp({ poId: po._id, plannedAt: po.expectedDeliveryDate }).unwrap();
      setFuActiveTarget(res?.data);
      setFuDoneOpen(true);
    } catch (err) {
      // The backend's own duplicate guard is the actual race-safety net — if
      // two clicks/tabs both land here, the loser gets this message rather
      // than a second active follow-up ever existing.
      enqueueSnackbar(err?.data?.message || 'Failed to start the follow-up', { variant: 'error' });
    }
  };

  const followUpPrimary = po.followUpStatus === 'READY_FOR_GRN'
    ? { label: 'Ready for GRN', done: true }
    : readyFollowUp
      ? { label: 'Mark Ready for GRN', icon: <PackageCheck size={14} />, onClick: () => setFuReadyOpen(true) }
      : (activeFollowUp || po.expectedDeliveryDate)
        ? {
            label: 'Update Follow-up',
            icon: startingFollowUp ? <CircularProgress size={14} color="inherit" /> : <PhoneCall size={14} />,
            onClick: startOrContinueFollowUp,
            disabled: startingFollowUp,
          }
        : { label: 'Create Follow-up', icon: <PhoneCall size={14} />, onClick: () => setFuFormOpen(true) };

  const sendPo = async () => {
    try {
      const res = await submitPo({ id: po._id }).unwrap();
      enqueueSnackbar(res?.message || `${poDisplayNumber(po)} sent for PO release`, { variant: 'success' });
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to send the PO', { variant: 'error' }); }
  };

  // ── Guided "Next Action" (Issue 2 — no back-and-forth between PO/PI/GRN) ──
  const nextAction = (() => {
    // Saved as draft, not submitted: the buyer finishes it and submits it. It
    // cannot be approved until then (the server refuses).
    if (isDraft && awaitsSubmission(po)) {
      return {
        tone: 'info', text: 'This PO is saved as a draft. Review it and send it for PO release — it is approved as it is sent (a new-vendor PO or a rate change still needs approval first).',
        primary: {
          label: 'Send for PO Release',
          icon: submittingPo ? <CircularProgress size={14} color="inherit" /> : <Send size={16} />,
          disabled: submittingPo,
          onClick: () => sendPo(),
        },
      };
    }
    if (isDraft) {
      // Only an approver who did not prepare it may decide (server enforces).
      const blocked = poApprovalBlockReason(po, authUser, can, { isApprovalDoer: myApprovalIds.has(String(po._id)) });
      if (blocked) return { tone: 'info', text: `Submitted for approval. ${blocked}` };
      return {
        tone: 'info', text: 'Submitted for approval — approve or reject this PO to move it forward.',
        primary: { label: 'Approve / Reject', icon: <CheckCircle2 size={16} />, onClick: () => setApprovalOpen(true) },
      };
    }
    if (canRelease) {
      return {
        tone: 'info', text: 'This PO is approved — release it to the vendor to start the delivery process.',
        primary: { label: 'Release to Supplier', icon: <Send size={16} />, onClick: () => setReleaseOpen(true) },
      };
    }
    if (po.poStatus === 'RELEASED_TO_VENDOR') {
      // The material Follow-up is OPTIONAL — it never blocks the next step; it is
      // offered beside Create GRN below, and in the Follow-up card.
      // A created PI not yet in Advance Payment is the only PI state that
      // blocks GRN (see grnGateMet / isPiSettledForGrn). There is no PI
      // approval: with its document it goes to Advance Payment, whose MD
      // approval waits on its own and never holds GRN back.
      if (livePi && canApprovePi) {
        return livePi.piDocument?.fileUrl
          ? { tone: 'warning', text: 'The Proforma Invoice has its document — send it to Advance Payment (no approval needed).',
            primary: { label: 'Send to Advance Payment', icon: <Wallet size={16} />, onClick: () => setPiApprovalOpen(true) } }
          : { tone: 'warning', text: 'Upload the PI document — the PI then goes to Advance Payment by itself.',
            primary: { label: 'Open PI', icon: <Eye size={16} />, onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) } };
      }
      const advancePending = livePi?.piStatus === 'READY_FOR_ADVANCE_PAYMENT';
      if (livePi && !advancePending && livePi.piStatus !== 'PAYMENT_COMPLETED') {
        return {
          tone: 'warning', text: 'The Proforma Invoice is still in progress.',
          primary: { label: 'Open PI', icon: <Eye size={16} />, onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) },
        };
      }
      if (grnGate) return grnGate;
      // No PI in progress (none created, explicitly skipped, or already paid)
      // — GRN can proceed. A PI remains available as an optional action, not a gate.
      if (canCreateGrn) {
        const followUpOptional = po.followUpStatus !== 'READY_FOR_GRN' && followUpPrimary.onClick
          ? { label: `${followUpPrimary.label} (optional)`, onClick: followUpPrimary.onClick, disabled: followUpPrimary.disabled } : null;
        return {
          tone: 'success',
          text: livePi?.piStatus === 'PAYMENT_COMPLETED'
            ? 'Payment is complete — create the GRN to receive stock.'
            : advancePending
              ? 'Create the GRN to receive stock. The PI advance payment is recorded separately and does not hold the GRN.'
            : isPiNotRequired
              ? 'PI was marked Not Required — create the GRN to receive stock.'
              : 'Create the GRN to receive stock. A material follow-up and a Proforma Invoice are optional and can still be added.',
          primary: { label: 'Create GRN', icon: <PackageCheck size={16} />, onClick: () => setGrnFormOpen(true) },
          secondary: canCreatePi ? { label: 'Create PI', onClick: () => setPiFormOpen(true) }
            : advancePending ? { label: 'Open PI', onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) } : followUpOptional,
        };
      }
      // PI Required = Yes with no PI yet: the PI comes first, then its advance, then the goods.
      if (po.piRequired === true && !livePi && canCreatePi) {
        return {
          tone: 'info',
          text: 'PI Required: Yes — create the Proforma Invoice, then record its advance payment (any amount). The GRN follows; the material follow-up is optional.',
          primary: { label: 'Create PI', icon: <FileText size={16} />, onClick: () => setPiFormOpen(true) },
        };
      }
      if (advancePending) {
        return {
          tone: 'warning', text: 'The PI is approved — record the advance payment to complete it.',
          primary: { label: 'Open PI', icon: <Eye size={16} />, onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) },
        };
      }
      if (canCreatePi) {
        return {
          tone: 'info',
          text: 'A Proforma Invoice is optional — create one only if this vendor needs it.',
          primary: { label: 'Create PI', icon: <FileText size={16} />, onClick: () => setPiFormOpen(true) },
          secondary: canMarkPiNotRequired ? { label: 'Mark PI Not Required', onClick: () => setPiNotReqOpen(true) } : null,
        };
      }
      return { tone: 'info', text: 'Waiting on the next step.', primary: null };
    }
    if (po.poStatus === 'PARTIAL_RECEIVED') {
      if (grnGate) return grnGate;
      return {
        tone: 'warning', text: 'Some items are still pending receipt.',
        primary: { label: 'Create GRN', icon: <PackageCheck size={16} />, onClick: () => setGrnFormOpen(true) },
      };
    }
    if (po.poStatus === 'FULLY_RECEIVED') {
      if (grnGate) return grnGate;
      return { tone: 'success', text: 'All items have been received for this PO.', primary: null };
    }
    if (po.poStatus === 'CANCELLED') {
      return po.revisedToPoNumber
        ? { tone: 'info', text: `This PO was cancelled and revised as ${po.revisedToPoNumber}.`, primary: null }
        : {
            tone: 'error', text: 'This PO was cancelled — revise it to create a fresh draft.',
            primary: { label: 'Revise PO', icon: <RotateCcw size={16} />, onClick: () => setReviseOpen(true) },
          };
    }
    return null;
  })();

  // Why GRN is blocked, shown inline in the Goods Receipt card — backend rules
  // are unchanged, this only explains the existing `canCreateGrn` gate. Skipped
  // once an active GRN exists — `grnGate` already covers that case with its own
  // (Complete GRN / Create Next GRN / Create Incoming QC) call to action.
  const grnBlock = (po.poStatus === 'RELEASED_TO_VENDOR' && !canCreateGrn && !grnGate) ? (() => {
    return {
      text: grnPoBlockReason(po) || 'GRN is blocked because the Proforma Invoice is not approved yet.',
      button: canCreatePi
        ? { label: 'Create PI', onClick: () => setPiFormOpen(true) }
        : livePi ? { label: 'Open PI', onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) } : null,
    };
  })() : null;

  // Quick actions jump straight to any OTHER available step without
  // scrolling — "other" meaning not already the Next Action's own primary/
  // secondary button, so the same action is never offered twice in the same
  // screen region.
  const nextActionLabels = new Set([nextAction?.primary?.label, nextAction?.secondary?.label].filter(Boolean));
  const quickActions = [
    fuRelevant && !followUpPrimary.done && { key: 'followup', label: followUpPrimary.label, icon: <PhoneCall size={13} />, onClick: followUpPrimary.onClick, disabled: followUpPrimary.disabled },
    canCreatePi && { key: 'createPi', label: 'Create PI', icon: <FileText size={13} />, onClick: () => setPiFormOpen(true) },
    livePi && { key: 'openPi', label: 'Open PI', icon: <Eye size={13} />, onClick: () => navigate(`/procurement/proforma-invoices/${livePi._id}`) },
    canMarkPiNotRequired && { key: 'markPiNotReq', label: 'Mark PI Not Required', icon: <CircleSlash size={13} />, color: 'warning', onClick: () => setPiNotReqOpen(true) },
    canCreateGrn && { key: 'createGrn', label: 'Create GRN', icon: <PackageCheck size={13} />, color: 'success', onClick: () => setGrnFormOpen(true) },
    grnGate && { key: 'grnGate', label: grnGate.primary.label, icon: grnGate.primary.icon, color: grnGate.tone === 'success' ? 'success' : 'warning', onClick: grnGate.primary.onClick },
  ].filter((a) => a && !nextActionLabels.has(a.label));

  const handleCancel = async () => {
    try { await cancelPo({ id: po._id }).unwrap(); enqueueSnackbar('PO cancelled', { variant: 'info' }); }
    catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to cancel', { variant: 'error' }); }
  };

  // A DRAFT/APPROVED (not yet released) PO has no stored poPdfUrl — release()
  // is the only place that generates one. Generate on demand here so Preview
  // works at any stage, reusing the same generatePdf() release() itself calls.
  const doPreviewPdf = async () => {
    if (po.poPdfUrl) { setPreviewPo(po); setPdfOpen(true); return; }
    try {
      const res = await generatePoPdf({ id: po._id }).unwrap();
      setPreviewPo({ ...po, poPdfUrl: res?.data?.poPdfUrl, poPdfFileName: res?.data?.poPdfFileName });
      setPdfOpen(true);
    } catch (err) { enqueueSnackbar(err?.data?.message || 'Failed to generate PDF', { variant: 'error' }); }
  };

  return (
    <Box sx={{ ...pfmsPageSx }}>
      {/* Header — number, status pills, the step being viewed, and the same
          actions as before (Edit / PDF / Cancel / Revise). The workflow
          action lives in the Next Step card at the bottom. */}
      <PfmsDetailHeader
        onBack={goBack}
        icon={<ShoppingBag size={20} />}
        title={poDisplayNumber(po)}
        subject={po.vendorName}
        step={viewStep}
        chips={(
          <>
            <PoStatusChip status={po.poStatus} />
            <PoApprovalStateChip po={po} />
            <PoReleaseChip status={po.releaseStatus} />
            {/* MD Review & Sign — beside the approval, never instead of it (poSigning.js). */}
            {po.mdReview?.status === 'SIGNED' && <MdReviewStatusChip status="REVIEWED" />}
            {po.mdReview?.status === 'PENDING' && po.poStatus !== 'CANCELLED' && <MdReviewStatusChip status="PENDING_REVIEW" />}
          </>
        )}
        actions={(
          <>
            {isDraft && <Button variant="outlined" size="small" startIcon={<Pencil size={15} />} onClick={() => setFormOpen(true)}>Edit</Button>}
            <Button variant="outlined" size="small" startIcon={pdfGenerating ? <CircularProgress size={15} /> : <FileDown size={15} />} onClick={doPreviewPdf} disabled={pdfGenerating}>
              {po.poPdfUrl ? 'PO PDF' : 'Preview PDF'}
            </Button>
            {/* Released before the MD signed it: the vendor's copy above is unchanged; his signed PDF is its own version. */}
            {po.mdReview?.status === 'SIGNED' && po.mdReview.afterRelease && po.mdReview.reviewedPdfUrl && (
              <Button variant="outlined" size="small" startIcon={<FileDown size={15} />} data-testid="po-reviewed-pdf"
                onClick={() => { setPreviewPo({ ...po, poPdfUrl: po.mdReview.reviewedPdfUrl, poPdfFileName: po.mdReview.reviewedPdfFileName }); setPdfOpen(true); }}>
                MD-reviewed PDF
              </Button>
            )}
            {canCancel && <Button variant="outlined" size="small" color="error" startIcon={<Ban size={15} />} onClick={handleCancel}>Cancel</Button>}
            {po.poStatus === 'CANCELLED' && (
              <Button variant="contained" size="small" startIcon={<RotateCcw size={15} />} onClick={() => setReviseOpen(true)}>Revise PO</Button>
            )}
            {/* Quick actions (were a row under the header) — never repeating
                whatever the Next Step card at the bottom already offers. */}
            {quickActions.map((a) => (
              <Button key={a.key} size="small" variant="text" color={a.color} startIcon={a.icon} onClick={a.onClick} disabled={a.disabled}
                data-testid={`po-quick-${a.key}`}>
                {a.label}
              </Button>
            ))}
          </>
        )}
      />

      {/* Only two cards (client request): Purchase order details — tiles, then
          follow-ups / PI / GRN / items / terms as sections inside the card,
          each with its own actions — → Activity history. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        <PfmsDetailsCard
          icon={<Hash size={18} />}
          title="Purchase order details"
          sections={[{
            key: 'po',
            groups: [
              {
                key: 'order', label: 'Order', tone: 'blue', tiles: [
                  { label: 'PO Number', value: poDisplayNumber(po), testId: 'tile-po-number' },
                  { label: 'PO Date', value: fmtDate(po.poDate) },
                  { label: 'Indent Number', value: po.indentNumber || '—' },
                  ...((po.revisedFromPoId || po.revisedToPoNumber) ? [{
                    label: 'Revision', wide: true, testId: 'tile-po-revision', value: (
                      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                        {po.revisedFromPoId && (
                          <Chip size="small" icon={<GitBranch size={14} />} variant="outlined" color="primary"
                            label={`Revised from ${po.revisedFromPoNumber || 'previous PO'}${po.revisionNo ? ` · revision ${po.revisionNo}` : ''}`}
                            onClick={po.revisedFromPoId ? () => navigate(`/procurement/purchase-orders/${po.revisedFromPoId}`) : undefined}
                            sx={{ fontWeight: 700 }} />
                        )}
                        {po.revisedToPoNumber && (
                          <Chip size="small" icon={<RotateCcw size={14} />} variant="outlined" color="success"
                            label={`Revised as ${po.revisedToPoNumber}`}
                            onClick={po.revisedToPoId ? () => navigate(`/procurement/purchase-orders/${po.revisedToPoId}`) : undefined}
                            sx={{ fontWeight: 700 }} />
                        )}
                      </Box>
                    ),
                  }] : []),
                ],
              },
              {
                // Step 1.8 — goods receipt against this PO.
                key: 'receipt', label: 'Goods receipt', tone: 'green', step: 8,
                tiles: grnRelevant ? [
                  { label: 'Receipt Status', value: <PoStatusChip status={po.poStatus} /> },
                  { label: 'Ordered Qty', value: totalOrdered },
                  { label: 'Received Qty', value: totalReceived },
                  { label: 'Pending Qty', value: Math.max(0, totalOrdered - totalReceived) },
                ] : [],
              },
              {
                key: 'vendor', label: 'Vendor', tone: 'teal', tiles: [
                  { label: 'Vendor', value: po.vendorName || '—', testId: 'tile-vendor' },
                  { label: 'GST', value: po.vendorGST ? <Box component="span" sx={MONO_SX}>{po.vendorGST}</Box> : '—' },
                  { label: 'PAN', value: po.vendorPAN ? <Box component="span" sx={MONO_SX}>{po.vendorPAN}</Box> : '—' },
                  { label: 'Phone', value: <LinkValue text={po.vendorPhone} href={po.vendorPhone ? `tel:${po.vendorPhone}` : undefined} /> },
                  { label: 'Email', value: <LinkValue text={po.vendorEmail} href={po.vendorEmail ? `mailto:${po.vendorEmail}` : undefined} /> },
                  { label: 'Address', value: po.vendorAddress || '—', wide: !!po.vendorAddress },
                ],
              },
              {
                key: 'terms', label: 'Terms', tone: 'amber', tiles: [
                  { label: 'Delivery Terms', value: po.deliveryTerms || '—' },
                  { label: 'Payment Terms', value: po.paymentTerms || '—' },
                  { label: 'Lead Time', value: po.leadTime || '—' },
                  { label: 'Credit Period', value: po.creditPeriod ? `${po.creditPeriod} days` : '—' },
                ],
              },
              {
                key: 'release', label: 'Release', tone: 'green', tiles: [
                  { label: 'Released By', value: po.releasedBy || '—' },
                  { label: 'Released At', value: po.releasedAt ? fmtDate(po.releasedAt) : '—' },
                  ...(po.supplierEmailSent ? [{ label: 'Supplier Email', value: <StatusChip tone="blue" label={`Sent · ${fmtDate(po.supplierEmailSentAt)}`} /> }] : []),
                ],
              },
              {
                key: 'approval', label: 'Approval', tone: 'purple', tiles: [
                  { label: 'Approval', value: <PoApprovalStateChip po={po} /> },
                  ...(po.submittedAt ? [{ label: 'Submitted', value: `${fmtDate(po.submittedAt)}${po.submittedBy ? ` · ${po.submittedBy}` : ''}` }] : []),
                  { label: 'Decided By', value: po.approval?.decidedBy || '—' },
                  { label: 'Decided At', value: fmtDate(po.approval?.decidedAt) },
                  ...(po.approval?.remarks ? [{ label: 'Approval Remarks', value: po.approval.remarks, wide: true }] : []),
                ],
              },
              {
                key: 'remarks', label: 'Remarks', tone: 'pink', tiles: po.remarks
                  ? [{ label: 'PO Remarks', value: po.remarks, wide: true }] : [],
              },
              {
                // Step 1.5 — delivery follow-up fields (were the Follow-ups card's fields).
                key: 'followup', label: 'Follow-up', tone: 'aqua', step: 5,
                tiles: (po.poStatus === 'RELEASED_TO_VENDOR' || po.followUpStatus !== 'NOT_STARTED') ? [
                  { label: 'Follow-up Status', value: <PoFollowUpChip status={po.followUpStatus} /> },
                  { label: 'Original Expected', value: fmtFuDate(po.expectedDeliveryDate) },
                  { label: 'Revised / Next Expected', value: nextFollowUpDate ? fmtFuDate(nextFollowUpDate) : 'Not revised' },
                  { label: 'Final Committed', value: po.finalMaterialDate ? fmtFuDate(po.finalMaterialDate) : 'Not committed yet' },
                  { label: 'Last Follow-up', value: lastFollowUp
                    ? <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}><FuStatusChip status={lastFollowUp.followUpStatus} /><Typography variant="caption" color="text.secondary">{fmtFuDate(lastFollowUp.actualAt || lastFollowUp.plannedAt)}</Typography></Box>
                    : null },
                  { label: 'Next Scheduled', value: activeFollowUp?.plannedAt ? fmtFuDate(activeFollowUp.plannedAt) : null },
                ] : [],
              },
              {
                // Step 1.6 — PI fields (were the Proforma Invoice card's fields).
                key: 'pi', label: 'Proforma invoice', tone: 'peach', step: 6,
                tiles: !(po.poStatus === 'RELEASED_TO_VENDOR' || po.piStatus !== 'NOT_RECEIVED') ? [] : isPiNotRequired ? [
                  { label: 'PI Status', value: <PoPiChip status={po.piStatus} /> },
                  { label: 'Reason', value: po.piNotRequiredReason },
                  { label: 'PI Remarks', value: po.piNotRequiredRemarks },
                  { label: 'Marked By', value: po.piNotRequiredByName },
                  { label: 'Marked Date', value: fmtDate(po.piNotRequiredAt) },
                ] : [
                  { label: 'PI Status', value: <PoPiChip status={po.piStatus} /> },
                  { label: 'PI Number', value: po.piNumber || livePi?.piNumber },
                  { label: 'PI Date', value: fmtFuDate(livePi?.piDate || po.piReceivedAt) },
                  { label: 'Paid Amount', value: livePi ? fmtPiINR(livePi.paidAmount) : null },
                  { label: 'Balance Amount', value: livePi ? fmtPiINR(livePi.balanceAmount) : null },
                ],
              },
            // Only the viewed step's groups: 1.04 = the PO itself; 1.05 / 1.06 /
            // 1.08 = that step's group (tagged `step`).
            ].filter((g) => showStep(g.step || 4)),
          }]}
        >
        {/* A step with nothing recorded on this PO yet. */}
        {viewStep !== 4 && !(showStep(5) && (po.poStatus === 'RELEASED_TO_VENDOR' || po.followUpStatus !== 'NOT_STARTED'))
          && !(showStep(6) && (po.poStatus === 'RELEASED_TO_VENDOR' || po.piStatus !== 'NOT_RECEIVED'))
          && !(showStep(8) && grnRelevant) ? (
            <Typography variant="body2" color="text.disabled" data-testid="po-step-empty">
              Nothing recorded for Step {stepCode(viewStep)} on this purchase order yet.
            </Typography>
          ) : null}

        {/* Step 1.5 — Vendor Delivery Follow-ups (only meaningful for released POs).
            This replaces the former standalone "Material Follow-ups" hub step —
            PO detail is now the primary place to record and review them. */}
        {showStep(5) && (po.poStatus === 'RELEASED_TO_VENDOR' || po.followUpStatus !== 'NOT_STARTED') && (
          <PfmsDetailsSection
            icon={<PhoneCall size={15} />}
            testId="po-section-followups"
            title="Vendor Delivery Follow-ups"
            action={(
              <>
                {deliveryStatus && <StatusChip tone={deliveryStatus.tone} label={deliveryStatus.label} />}
                {/* One primary follow-up action — label/target adapts to the current cycle. */}
                {deliveryFollowUpsClosed ? (
                  <StatusChip tone="neutral" label="Follow-ups closed — fully received" />
                ) : followUpPrimary.done ? (
                  <StatusChip tone="green" label="Ready for GRN" />
                ) : (
                  <Button size="small" variant="contained" startIcon={followUpPrimary.icon} onClick={followUpPrimary.onClick} disabled={followUpPrimary.disabled}>
                    {followUpPrimary.label}
                  </Button>
                )}
                <Button size="small" variant="outlined" startIcon={<Eye size={14} />} onClick={() => navigate('/procurement/follow-ups')}>
                  All Follow-ups
                </Button>
              </>
            )}
          >
            {/* Full delivery commitment history — every follow-up cycle recorded
                against this PO, newest first (already sorted -createdAt by the API). */}
            {followUps.length > 0 && (
              <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}>
                <Table size="small" sx={rowNavigationTableSx}>
                  <TableHead>
                    <TableRow>
                      {['Follow-up No', 'Type', 'Status', 'Planned', 'Actual', 'Next / Final Date', 'Remarks', 'By'].map((h) => (
                        <TableCell key={h} sx={pfmsTableHeadSx}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {followUps.map((fu) => (
                      <TableRow key={fu._id} hover {...followUpRowNav.getTableRowProps(fu)}>
                        <TableCell><Typography variant="body2" fontWeight={700} color="primary.main">{fu.followUpNumber}</Typography></TableCell>
                        <TableCell><FuTypeChip type={fu.followUpType} /></TableCell>
                        <TableCell><FuStatusChip status={fu.followUpStatus} /></TableCell>
                        <TableCell>{fmtFuDate(fu.plannedAt)}</TableCell>
                        <TableCell>{fmtFuDate(fu.actualAt)}</TableCell>
                        <TableCell>
                          {fu.finalMaterialDate
                            ? <Typography variant="body2" sx={{ color: '#15803d', fontWeight: 600 }}>Final: {fmtFuDate(fu.finalMaterialDate)}</Typography>
                            : fu.nextFollowUpDate
                              ? <Typography variant="body2" sx={{ color: '#b45309' }}>Next: {fmtFuDate(fu.nextFollowUpDate)}</Typography>
                              : '—'}
                        </TableCell>
                        <TableCell><Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 180 }}>{fu.remarks || '—'}</Typography></TableCell>
                        <TableCell><Typography variant="body2" color="text.secondary" noWrap>{fu.performedByName || '—'}</Typography></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </PfmsDetailsSection>
        )}

        {/* Step 1.6 — Proforma Invoice */}
        {showStep(6) && (po.poStatus === 'RELEASED_TO_VENDOR' || po.piStatus !== 'NOT_RECEIVED') && (
          <PfmsDetailsSection
            icon={<FileText size={15} />}
            testId="po-section-pi"
            title="Proforma Invoice"
            action={(
              <>
                {canCreatePi && (
                  <Button size="small" variant="contained" startIcon={<FileText size={14} />} onClick={() => setPiFormOpen(true)}>Create PI</Button>
                )}
                {livePi && (
                  <Button size="small" variant="outlined" startIcon={<Eye size={14} />} onClick={() => navigate(`/procurement/proforma-invoices/${livePi._id}`)}>View PI</Button>
                )}
                {canApprovePi && livePi.piDocument?.fileUrl && (
                  <Button size="small" variant="outlined" startIcon={<Wallet size={14} />} onClick={() => setPiApprovalOpen(true)}>Send to Advance Payment</Button>
                )}
                {canMarkPiNotRequired && (
                  <Button size="small" variant="outlined" color="warning" startIcon={<CircleSlash size={14} />} onClick={() => setPiNotReqOpen(true)}>Mark PI Not Required</Button>
                )}
              </>
            )}
          />
        )}

        {/* Step 1.8 — Goods Receipt Notes */}
        {showStep(8) && grnRelevant && (
          <PfmsDetailsSection
            icon={<PackageCheck size={15} />}
            testId="po-section-grn"
            title={`Goods Receipt (${grns.length})`}
            action={(
              <>
                {canCreateGrn && (
                  <Button size="small" variant="contained" startIcon={<PackageCheck size={14} />} onClick={() => setGrnFormOpen(true)}>Create GRN</Button>
                )}
                {grnGate && (
                  <Button size="small" variant="contained" color={grnGate.tone === 'success' ? 'success' : 'warning'} startIcon={grnGate.primary.icon} onClick={grnGate.primary.onClick}>
                    {grnGate.primary.label}
                  </Button>
                )}
                <Button size="small" variant="outlined" startIcon={<Eye size={14} />} onClick={() => navigate('/purchase-fms/grn')}>View GRNs</Button>
              </>
            )}
          >
            {grnBlock && (
              <Box sx={{
                mb: 2, p: 1.5, borderRadius: '10px', bgcolor: alpha('#dc2626', 0.06),
                border: '1px solid', borderColor: alpha('#dc2626', 0.2),
                display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap',
              }}>
                <AlertTriangle size={16} color="#dc2626" />
                <Typography variant="body2" sx={{ fontWeight: 600, color: '#991b1b', flexGrow: 1 }}>{grnBlock.text}</Typography>
                {grnBlock.button && (
                  <Button size="small" variant="contained" color="error" onClick={grnBlock.button.onClick} disabled={grnBlock.button.disabled}>{grnBlock.button.label}</Button>
                )}
              </Box>
            )}
            {grns.length > 0 && (
              <Box sx={{ mt: 2, display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {grns.map((g) => (
                  <Box key={g._id} onClick={() => navigate(`/procurement/grns/${g._id}?step=1.08`)}
                    sx={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75, borderRadius: '10px', border: '1px solid', borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }}>
                    <Typography variant="body2" fontWeight={700} color="primary.main">{g.grnNumber}</Typography>
                    <Typography variant="caption" color="text.secondary">qty {g.totalReceivedQty}</Typography>
                    <GrnStatusChip status={g.grnStatus} />
                  </Box>
                ))}
              </Box>
            )}
          </PfmsDetailsSection>
        )}

        {/* Items + financial summary */}
        {showStep(4) && (
        <PfmsDetailsSection icon={<FileText size={15} />} title={`Items (${po.items?.length || 0})`} testId="po-section-items">
          {(() => {
            // Rate changes still waiting in Rate Change Approvals hold the PO's approval.
            const pendingRates = po.approvalStatus === 'DRAFT' ? (po.items || []).filter((it) => it.rateChangeStatus === 'PENDING') : [];
            if (!pendingRates.length) return null;
            return (
              <Box data-testid="po-rate-change-banner" sx={{
                display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.5, px: 1.5, py: 1,
                borderRadius: '8px', bgcolor: alpha('#f59e0b', 0.1), border: `1px solid ${alpha('#f59e0b', 0.4)}`,
              }}>
                <AlertTriangle size={16} color="#b45309" />
                <Typography variant="body2" sx={{ color: '#92400e', fontWeight: 600, flex: 1, minWidth: 220 }}>
                  {pendingRates.length} rate change{pendingRates.length === 1 ? '' : 's'} ({pendingRates.map((it) => it.rateChangeRequestNumber).join(', ')}) await approval
                  — this PO can be approved once {pendingRates.length === 1 ? 'it is' : 'they are'} approved.
                </Typography>
                <Button size="small" variant="outlined" color="warning" onClick={() => navigate('/purchase-fms/rate-change-approvals')}>
                  Rate Change Approvals
                </Button>
              </Box>
            );
          })()}
          <PoRateChangesPanel poId={po._id} />
          <PoItemsTable po={po} />
        </PfmsDetailsSection>
        )}

        {showStep(4) && (
        <PfmsDetailsSection icon={<FileText size={15} />} title="Terms & Conditions" testId="po-section-terms"
          action={canEditTerms ? (
            <Button variant="outlined" size="small" startIcon={<Pencil size={15} />} onClick={() => setTermsOpen(true)}
              data-testid="po-detail-edit-terms">
              Edit Terms &amp; Conditions
            </Button>
          ) : (
            <Typography variant="caption" color="text.secondary" data-testid="po-detail-terms-locked">{termsLockedReason}</Typography>
          )}>
          <Typography variant="body2" sx={{ color: PFMS.ink, whiteSpace: 'pre-line' }} data-testid="po-detail-terms">
            {poTerms || '—'}
          </Typography>
        </PfmsDetailsSection>
        )}

          {/* Opened from an FMS task: that task's context + the way back to
              My FMS Tasks (unchanged component, only in that case). */}
          {fromTask ? (
            <PfmsDetailsSection>
              <FmsDoerCard entityType="PO" entityId={id} />
            </PfmsDetailsSection>
          ) : null}
        </PfmsDetailsCard>

        <PfmsActivityHistory
          entityType="PO" taskEntityType="PO" entityId={id} record={po}
          upTo={viewStep}
          viewDone={viewStep === 4 ? po.releaseStatus === 'RELEASED'
            : viewStep === 5 ? (followUpPrimary.done || deliveryFollowUpsClosed || undefined)
              : viewStep === 6 ? (isPiNotRequired || livePi?.approvalStatus === 'APPROVED' || undefined)
                : undefined}
        />
      </Box>

      {/* Next Step card — at the BOTTOM of the page, after every section, and
          pinned to the bottom of the screen while scrolling (client request). */}
      <NextStepBanner step={nextAction ? {
        tone: nextAction.tone === 'warning' ? 'warn' : nextAction.tone,
        title: nextAction.text,
        primary: nextAction.primary,
        secondary: nextAction.secondary,
      } : null} />

      {/* Drawer + dialogs */}
      <PurchaseOrderFormDrawer open={formOpen} po={po} onClose={() => setFormOpen(false)} />
      <PoTermsDialog
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onSave={saveTerms}
        saving={savingTerms}
        initialText={poTerms}
        defaultText={termsDefaultsRes?.data?.[po.poFormatType === 'JSL' ? 'JSL' : 'OTHER'] || ''}
        formatLabel={PO_FORMAT_LABEL[po.poFormatType === 'JSL' ? 'JSL' : 'OTHER']}
        subtitle={poDisplayNumber(po)}
        note="Only the Terms & Conditions change — items, rates, vendor and approval stay as they are. The next PDF preview, download or release prints the new text."
      />
      <PurchaseOrderFormDrawer open={reviseOpen} reviseFrom={po}
        onClose={(created) => { setReviseOpen(false); if (created) navigate('/purchase-fms/purchase-orders'); }} />
      <PurchaseOrderApprovalDialog open={approvalOpen} po={po} onClose={() => setApprovalOpen(false)} />
      <PurchaseOrderReleaseDialog open={releaseOpen} po={po} onClose={() => setReleaseOpen(false)} />
      <PurchaseOrderPdfPreview open={pdfOpen} po={previewPo || po} onClose={() => { setPdfOpen(false); setPreviewPo(null); }} />
      <FollowUpFormDrawer open={fuFormOpen} presetPo={po} onClose={() => setFuFormOpen(false)} />
      <FollowUpDoneDialog open={fuDoneOpen} followUp={fuActiveTarget}
        onClose={() => { setFuDoneOpen(false); setFuActiveTarget(null); }} />
      <FollowUpReadyForGrnDialog open={fuReadyOpen} followUp={readyFollowUp || lastDoneFollowUp} onClose={() => setFuReadyOpen(false)} />
      <ProformaInvoiceFormDrawer open={piFormOpen} presetPo={po} onClose={() => setPiFormOpen(false)} />
      <ProformaInvoiceApprovalDialog open={piApprovalOpen} pi={livePi} onClose={() => setPiApprovalOpen(false)} />
      <PurchaseOrderPiNotRequiredDialog open={piNotReqOpen} po={po} onClose={() => setPiNotReqOpen(false)} />

      <GrnFormDialog open={grnFormOpen} presetPo={po} onClose={() => setGrnFormOpen(false)} />
      <GrnFormDialog open={grnDraftOpen} grn={activeGrn} onClose={() => setGrnDraftOpen(false)} />

    </Box>
  );
};

export default PurchaseOrderDetail;
