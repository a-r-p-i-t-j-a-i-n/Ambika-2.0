import React, { Suspense, useState, useRef, useLayoutEffect } from "react";
import {
  Box,
  Typography,
  Button,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
} from "@mui/material";
import { useNavigate, useParams, Navigate } from "react-router-dom";
import { useSelector } from "react-redux";
import {
  ClipboardList,
  ShoppingBag,
  PackageCheck,
  Banknote,
  Plus,
  ChevronDown,
  PhoneCall,
  Wallet,
  PenTool,
  ReceiptText,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import { lazyWithRetry } from "../../utils/lazyWithRetry";
import AppLoader from "../../components/AppLoader";
import PfmsStepSkeleton from "./components/PfmsStepSkeleton";
import PurchaseFmsStepper from "./components/PurchaseFmsStepper";
import { PFMS } from "./pfmsTheme";
import {
  useGetIndentStatsQuery,
  useGetPurchaseOrderStatsQuery,
  useGetProformaInvoiceStatsQuery,
  useGetAdvancePaymentStatsQuery,
  useGetGrnStatsQuery,
  useGetIncomingQcStatsQuery,
  useGetGrnsQuery,
  useGetTallyEntryStatsQuery,
  useGetFinalPaymentStatsQuery,
  useGetFollowUpStatsQuery,
  useGetStepQueueQuery,
  useGetFinalPaymentsQuery,
  useGetVoucherStatsQuery,
} from "../../store/api/procurementApi";
import { useVoucherApprovalQueue } from "./vouchers/voucherApprovalQueue";
import { STEP_QUEUES, opensOnQueue, waitingOf } from "./components/stepQueueView";
// Quick Actions reuse the exact same creation dialogs each module's own list
// page already uses — same form, same validation, same mutations, same
// Draft/Direct behaviour. No separate creation logic exists here.
import IndentFormDrawer from "./indents/IndentFormDrawer";
import PurchaseOrderFormDrawer from "./purchase-orders/PurchaseOrderFormDrawer";
import GrnFormDialog from "./grn/GrnFormDialog";
import BillPassingQuickAction from "./vouchers/BillPassingQuickAction";
import { useHiddenSteps, stepKey, isEmbedded, postToShell } from "../../utils/embed";
import { isMdUser, piWaitsForMd, piApprovalRow } from "./approvals/mdApprovalMeta";
import MdApprovalButton from "./approvals/MdApprovalButton";
import StepWithQueue from "./components/StepWithQueue";

// Each step reuses the existing, fully-functional screen for that module —
// same components, APIs, tables, forms, filters and actions as before. This
// hub only adds the shared header + step rail around them.
// Master Data and Vendor Details moved to their own sidebar entries under
// Purchase (see MainLayout) and are no longer part of this stepper.
const IndentList = lazyWithRetry(() => import("./indents/IndentList"));
// Steps 1.02 / 1.03 — one list component, one step each.
const QuotationStepList = lazyWithRetry(
  () => import("./indents/QuotationStepList"),
);
const QuoteComparativeStep = () => (
  <QuotationStepList step="QUOTE_COMPARATIVE" />
);
const QuotationApprovalStep = () => (
  <QuotationStepList step="QUOTATION_APPROVAL" />
);
const PurchaseOrderList = lazyWithRetry(
  () => import("./purchase-orders/PurchaseOrderList"),
);
const FollowUpList = lazyWithRetry(() => import("./follow-ups/FollowUpList"));
const ProformaInvoiceList = lazyWithRetry(
  () => import("./proforma-invoices/ProformaInvoiceList"),
);
const AdvancePaymentList = lazyWithRetry(
  () => import("./advance-payments/AdvancePaymentList"),
);
const GrnQcStep = lazyWithRetry(() => import("./grn/GrnQcStep"));
const QcStep = lazyWithRetry(() => import("./incoming-qc/QcStep"));
const VoucherSignApproveDialog = lazyWithRetry(() => import("./vouchers/VoucherSignApproveDialog"));
const VoucherStep = lazyWithRetry(() => import("./vouchers/VoucherStep"));
// Step 1.10 records: the GRNs whose vendor invoice is marked received (a status only — the invoice is entered at 1.11).
const InvoiceReceivedList = lazyWithRetry(
  () => import("./vendor-invoices/InvoiceReceivedList"),
);
const TallyEntryList = lazyWithRetry(
  () => import("./tally-entry/TallyEntryList"),
);
const FinalPaymentList = lazyWithRetry(
  () => import("./final-payments/FinalPaymentList"),
);
// Steps whose rows are their own records (follow-ups, payments, …) get an
// "Awaiting" tab listing the upstream records waiting there with no record of
// their own yet (StepWithQueue → GET /procurement/step-queues/:queue). Each
// queue row can open the step's existing create dialog with that record preset.
// Awaiting First Follow-up opens the same "Update Follow-up" form as the
// Follow-ups list's waiting rows (FollowUpList onFirstFollowUp → presetPo).
const FollowUpDoneDialog = lazyWithRetry(() => import("./follow-ups/FollowUpDoneDialog"));
import { awaitingAdvanceColumns } from "./advance-payments/awaitingAdvanceColumns";
const AdvancePaymentFormDialog = lazyWithRetry(
  () => import("./advance-payments/AdvancePaymentFormDialog"),
);
const MarkInvoiceReceivedDialog = lazyWithRetry(
  () => import("./grn/MarkInvoiceReceivedDialog"),
);
const TallyEntryFormDialog = lazyWithRetry(() => import("./tally-entry/TallyEntryFormDialog"));
const FinalPaymentFormDialog = lazyWithRetry(
  () => import("./final-payments/FinalPaymentFormDialog"),
);
// The Follow-ups list also lists the released POs still waiting for their
// first follow-up (FollowUpList), so the step always opens on it.
const FollowUpStep = () => {
  const { data } = useGetFollowUpStatsQuery();
  const { data: waitingRes } = useGetStepQueueQuery({ queue: STEP_QUEUES["follow-ups"].queue, limit: 1 });
  const total = data?.data?.total;
  return (
    <StepWithQueue
      List={FollowUpList}
      ownTotal={total == null ? undefined : total + (waitingOf(waitingRes) || 0)}
      queue={STEP_QUEUES["follow-ups"].queue}
      listLabel="Followed-up"
      queueLabel="Awaiting First Follow-up"
      title="Awaiting First Follow-up — Step 1.05"
      subtitle="Released POs with no vendor follow-up logged yet"
      action={{ label: "Start Follow-up", icon: <PhoneCall size={14} />, Dialog: FollowUpDoneDialog, props: (r) => ({ presetPo: r.record, title: "Start Material Follow-up" }) }}
      gridProps={{ numberHeader: "PO No", dateHeader: "Released", showDue: true, amountHeader: "PO Value", emptyText: "Every released PO already has a follow-up" }}
    />
  );
};
// 1.06 — PIs, plus the released POs marked "PI Required: Yes" still waiting for theirs.
const ProformaInvoiceFormDrawer = lazyWithRetry(() => import("./proforma-invoices/ProformaInvoiceFormDrawer"));
const PiFormStep = () => {
  const { data } = useGetProformaInvoiceStatsQuery();
  return (
    <StepWithQueue
      List={ProformaInvoiceList}
      ownTotal={data?.data?.total}
      queue={STEP_QUEUES["pi-forms"].queue}
      listLabel="PI Forms"
      queueLabel="Awaiting PI"
      title="Awaiting PI — Step 1.06"
      subtitle="Released POs marked PI Required: Yes with no PI yet — get the PI from the vendor and use Create PI. Next: Advance Payment (1.07), then Follow-up (1.05)"
      preferQueue={STEP_QUEUES["pi-forms"].preferQueue}
      action={{ label: "Create PI", icon: <FileText size={14} />, Dialog: ProformaInvoiceFormDrawer, props: (r) => ({ presetPo: r.record }) }}
      gridProps={{ numberHeader: "PO No", dateHeader: "Released", showDue: true, amountHeader: "PO Value", emptyText: "No PO is waiting for its PI" }}
    />
  );
};
const MdApprovalDetailDrawer = lazyWithRetry(() => import("./approvals/MdApprovalDetailDrawer"));
// One row action, two screens: "MD Approve" opens ONLY the MD review drawer
// (review → sign → approve — the same drawer as the MD Approval page);
// "Record Payment" opens the payment form, as before. Approving refreshes this
// queue (ProformaInvoice tag), so the row then shows Record Payment.
const AdvanceRowDialog = ({ open, onClose, pi, mdReview }) => (mdReview
  ? <MdApprovalDetailDrawer row={open && pi ? piApprovalRow(pi) : null} onClose={() => onClose?.(false)} />
  : <AdvancePaymentFormDialog open={open} onClose={onClose} pi={pi} />);
const AdvancePaymentStep = () => {
  const { data } = useGetAdvancePaymentStatsQuery();
  // The MD's own button on a PI waiting for them: review → sign → approve.
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const mdToApprove = (r) => isMd && piWaitsForMd(r.record);
  return (
    <StepWithQueue
      List={AdvancePaymentList}
      ownTotal={data?.data?.totalPayments}
      queue={STEP_QUEUES["advance-payments"].queue}
      listLabel="Advance Payments"
      queueLabel="Awaiting Advance"
      title="Awaiting Advance Payment — Step 1.07"
      subtitle="PIs whose advance is not fully paid — Record Payment (any amount). Once something is paid the PO also goes on to Follow-up (1.05); the balance stays here. The MD approves (signs) each advance first"
      preferQueue={STEP_QUEUES["advance-payments"].preferQueue}
      action={{
        label: (r) => (mdToApprove(r) ? "MD Approve" : "Record Payment"),
        icon: (r) => (mdToApprove(r) ? <PenTool size={14} /> : <Wallet size={14} />),
        Dialog: AdvanceRowDialog,
        props: (r) => ({ pi: r.record, mdReview: mdToApprove(r) }),
      }}
      gridProps={{ numberHeader: "PI Number", dateHeader: "PI Date", showAmount: false, extraColumns: awaitingAdvanceColumns, emptyText: "No approved PI is waiting for an advance payment" }}
    />
  );
};
// The 1.10 count / open-view arguments — shared by the step and the hub's step card (RTK Query dedupes them).
const INVOICE_RECEIVED_COUNT_ARGS = { page: 1, limit: 1, invoiceReceived: "YES" };
// Step 1.10 is only a status: has the vendor's invoice arrived for this GRN? Awaiting = Not Received (mark it
// Received here); the list = the GRNs already received. The invoice itself is entered at 1.11.
const InvoicesPaymentsStep = () => {
  const { data } = useGetGrnsQuery(INVOICE_RECEIVED_COUNT_ARGS);
  return (
    <StepWithQueue
      List={InvoiceReceivedList}
      ownTotal={data?.meta?.total}
      queue={STEP_QUEUES["invoices-payments"].queue}
      listLabel="Invoice Received"
      queueLabel="Awaiting Invoice"
      title="Awaiting Vendor Invoice — Step 1.10"
      subtitle="Received GRNs whose vendor invoice has not arrived yet — mark Invoice Received once it does. This step is only the status: the invoice (copy, number, quantities, GST) is entered at Step 1.11, Bill Passing"
      preferQueue={STEP_QUEUES["invoices-payments"].preferQueue}
      action={{ label: "Mark Invoice Received", icon: <ReceiptText size={14} />, Dialog: MarkInvoiceReceivedDialog, props: (r) => ({ grn: r.record }) }}
      gridProps={{ numberHeader: "GRN No", dateHeader: "GRN Date", showAmount: false, emptyText: "Every received GRN has its vendor invoice marked as received" }}
    />
  );
};
const TallyEntryStep = () => {
  const { data } = useGetTallyEntryStatsQuery();
  return (
    <StepWithQueue
      List={TallyEntryList}
      ownTotal={data?.data?.total}
      queue={STEP_QUEUES["tally-entries"].queue}
      listLabel="Tally Entries"
      queueLabel="Awaiting Tally Entry"
      title="Awaiting Tally Entry — Step 1.12"
      subtitle="Posted vouchers with no Tally entry yet"
      action={{ label: "Create Tally Entry", icon: <FileSpreadsheet size={14} />, Dialog: TallyEntryFormDialog, props: (r) => ({ presetVoucher: r.record }) }}
      gridProps={{ numberHeader: "Voucher No", dateHeader: "Posted", amountHeader: "Net Payable", emptyText: "Every posted voucher has a Tally entry" }}
    />
  );
};
const FinalPaymentStep = () => {
  const { data } = useGetFinalPaymentStatsQuery();
  return (
    <StepWithQueue
      List={FinalPaymentList}
      ownTotal={data?.data?.total}
      queue={STEP_QUEUES["final-payments"].queue}
      listLabel="Final Payments"
      queueLabel="Awaiting Payment"
      title="Awaiting Final Payment — Step 1.13"
      subtitle="Tally-completed vouchers with a balance to pay — payment waits for the MD's approval of the voucher"
      action={{ label: "Record Payment", icon: <Banknote size={14} />, Dialog: FinalPaymentFormDialog, props: (r) => ({ presetVoucher: r.record }) }}
      gridProps={{ numberHeader: "Voucher No", dateHeader: "Posted", amountHeader: "Balance", emptyText: "No voucher has a balance to pay" }}
    />
  );
};

// MD Approval is not a workflow step (it never holds the steps back), so it
// lives at its own hub slug outside the step rail — MD users only.
const MdApprovalList = lazyWithRetry(() => import("./approvals/MdApprovalList"));
const MD_APPROVAL_SLUG = "md-approvals";
// Purchase Approval (rate changes) is NOT rendered by the hub: it has its own
// route and page (/purchase-fms/rate-change-approvals → RateChangeApprovals).

// The 9 steps the workflow was scoped around, plus the remaining procurement
// screens (10-14) that already lived under the old sidebar dropdown — kept
// reachable here so nothing that existed before becomes orphaned.
// Service Completion (former 1.8A) was removed: internal-service indents go
// straight to Incoming QC. Its history stays at /procurement/service-completions.
// GRN and Incoming QC are ONE step: the QC form sits on the GRN page, under the
// GRN. The QC records list (history, drafts, service QCs) is a tab inside it.
// 1.10 Vendor Invoices (Invoice / Debit Note Received) and 1.11 Passing
// Voucher are their own steps, as on the sheet: 1.10 = the invoices (each
// one's voucher shown inline) + QC-accepted GRNs awaiting one; 1.11 = every
// voucher (VoucherList, incl. Expense / Direct Purchase) + approved invoices
// still without a voucher (vouchers/VoucherStep).
//
// Receive Quote & Comparative (1.02) and Approved Quotation (1.03) are their
// own steps between the indent and the PO. Both live on the indent record and
// reuse the indent's Step 1.2 / 1.3 dialogs and APIs (also still reachable
// from the Purchase Indents screen and Indent Detail). "Quote Not Required"
// at 1.02 skips 1.03 and makes the indent PO-ready.
//
// Follow-ups is the vendor-delivery tracker across all released POs — the
// same FollowUpList the standalone /procurement/follow-ups route renders.
// Per-PO follow-ups are still also driven from the Purchase Order detail
// page's "Vendor Delivery Follow-ups" panel; both use the same APIs.
export const PURCHASE_FMS_STEPS = [
  {
    slug: "purchase-indents",
    code: "1.01",
    label: "Purchase Indents",
    Component: IndentList,
  },
  {
    slug: "receive-quotes",
    code: "1.02",
    label: "Receive Quote & Comparative",
    Component: QuoteComparativeStep,
  },
  {
    slug: "approved-quotations",
    code: "1.03",
    label: "Approved Quotation",
    Component: QuotationApprovalStep,
  },
  {
    slug: "purchase-orders",
    code: "1.04",
    label: "Purchase Orders",
    Component: PurchaseOrderList,
  },
  { slug: "follow-ups", code: "1.05", label: "Follow-ups", Component: FollowUpStep },
  { slug: "pi-forms", code: "1.06", label: "PI Forms", Component: PiFormStep },
  {
    slug: "advance-payments",
    code: "1.07",
    label: "Advance Payments",
    Component: AdvancePaymentStep,
  },
  // 1.08 GRN — its form also takes the QC (GRN + QC on one form).
  { slug: "grn", code: "1.08", label: "GRN", Component: GrnQcStep },
  // 1.09 Incoming QC — the QC of each received PO (Do QC / Edit QC open that same form).
  { slug: "incoming-qc", code: "1.09", label: "Incoming QC", Component: QcStep },
  {
    slug: "invoices-payments",
    // 1.10 Vendor Invoice — only the "Invoice Received" status (slug kept for old links); the invoice is entered at 1.11.
    code: "1.10",
    label: "Vendor Invoice",
    Component: InvoicesPaymentsStep,
  },
  // 1.11 Bill Passing Voucher — the invoice is entered here once 1.10 says Yes; every voucher, plus what awaits one.
  { slug: "payment-vouchers", code: "1.11", label: "Bill Passing Voucher", Component: VoucherStep },
  { slug: "tally-entries", code: "1.12", label: "Tally Entries", Component: TallyEntryStep },
  {
    slug: "final-payments",
    code: "1.13",
    label: "Final Payments",
    Component: FinalPaymentStep,
  },
];

// Step-card figures: each card shows the list its step OPENS ON — the same
// number as that step's page header and table, from the same API responses:
//  · records steps → the step's own record total (as its list header shows it);
//  · the quotation steps → ALL indents at the step (their lists open on "All";
//    `quotationSteps[step].ALL` is the "All" tile of that list);
//  · steps with an Awaiting list → the step's own rule (stepQueueView.js): on
//    the Awaiting list when something waits and the step has no records yet
//    (or prefers the queue, e.g. Advance Payments) → the waiting count; else
//    its own records. Final Payments' own count is its list total (cancelled
//    payments included), exactly as its header counts it.
// Lightweight aggregate / limit-1 queries with the steps' own arguments, so
// RTK Query shares them with the step screens. `hints` = the breakdown shown
// on hover.
const useStepCounts = () => {
  const { data: indentStats } = useGetIndentStatsQuery();
  const { data: poStats } = useGetPurchaseOrderStatsQuery();
  const { data: piStats } = useGetProformaInvoiceStatsQuery();
  const { data: advanceStats } = useGetAdvancePaymentStatsQuery();
  const { data: grnStats } = useGetGrnStatsQuery();
  // 1.10: the GRNs marked Invoice Received (what its list shows) + those still awaiting.
  const { data: invoiceStats } = useGetGrnsQuery(INVOICE_RECEIVED_COUNT_ARGS);
  const { data: tallyStats } = useGetTallyEntryStatsQuery();
  const { data: finalStats } = useGetFinalPaymentStatsQuery();
  const { data: fuStats } = useGetFollowUpStatsQuery();
  // The Awaiting summaries — the same { queue, limit: 1 } calls the steps make.
  const { data: fuQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["follow-ups"].queue, limit: 1 });
  const { data: piQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["pi-forms"].queue, limit: 1 });
  const { data: advQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["advance-payments"].queue, limit: 1 });
  const { data: grnQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES.grn.queue, limit: 1 });
  // 1.09: the same calls its list makes (what waits for QC + the QC totals).
  const { data: qcQueue } = useGetStepQueueQuery({ queue: "INCOMING_QC", limit: 1 });
  const { data: qcStats } = useGetIncomingQcStatsQuery();
  const { data: invQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["invoices-payments"].queue, limit: 1 });
  const { data: tallyQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["tally-entries"].queue, limit: 1 });
  const { data: finalQueue } = useGetStepQueueQuery({ queue: STEP_QUEUES["final-payments"].queue, limit: 1 });
  // Final Payments' header count — the same call FinalPaymentList makes.
  const { data: finalAll } = useGetFinalPaymentsQuery({ page: 1, limit: 1, sort: "-createdAt" });
  // 1.11: the same calls its step makes (its vouchers + what awaits Sign & Approve).
  const { data: voucherStats } = useGetVoucherStatsQuery();
  const { total: awaitingApproval } = useVoucherApprovalQueue();

  const counts = {};
  const hints = {};
  const plain = (slug, n, noun) => {
    counts[slug] = n;
    if (n != null) hints[slug] = `${n} ${noun}`;
  };
  // A step with an Awaiting list: `ownTotal` decides the open view (as the step
  // does); `recordsCount` is what its records list shows.
  const withQueue = (slug, { ownTotal, recordsCount = ownTotal, queueRes, noun, waitingNoun }) => {
    const waiting = waitingOf(queueRes);
    const onQueue = opensOnQueue({ waiting, ownTotal, preferQueue: STEP_QUEUES[slug].preferQueue });
    counts[slug] = onQueue ? waiting : recordsCount;
    if (counts[slug] != null) {
      const own = recordsCount == null ? "" : `${recordsCount} ${noun}`;
      const wait = waiting == null ? "" : `${waiting} ${waitingNoun}`;
      hints[slug] = (onQueue ? [wait, own] : [own, wait]).filter(Boolean).join(" · ");
    }
  };
  const quotes = (slug, stepKey) => {
    const q = indentStats?.data?.quotationSteps?.[stepKey];
    counts[slug] = q?.ALL;
    if (q) hints[slug] = `${q.ALL} indents at this step · ${q.PENDING} pending`;
  };

  plain("purchase-indents", indentStats?.data?.total, "indents");
  quotes("receive-quotes", "QUOTE_COMPARATIVE");
  quotes("approved-quotations", "QUOTATION_APPROVAL");
  plain("purchase-orders", poStats?.data?.total, "purchase orders");
  // Follow-ups: its list shows the follow-ups AND the POs awaiting their first one.
  {
    const own = fuStats?.data?.total;
    const waiting = waitingOf(fuQueue);
    counts["follow-ups"] = own == null ? undefined : own + (waiting || 0);
    if (own != null) hints["follow-ups"] = [`${own} follow-ups`, waiting ? `${waiting} awaiting first follow-up` : ""].filter(Boolean).join(" · ");
  }
  withQueue("pi-forms", { ownTotal: piStats?.data?.total, queueRes: piQueue, noun: "PI forms", waitingNoun: "awaiting PI" });
  withQueue("advance-payments", { ownTotal: advanceStats?.data?.totalPayments, queueRes: advQueue, noun: "advance payments recorded", waitingNoun: "awaiting advance" });
  // GRN & QC: its list shows the GRNs AND the POs awaiting their GRN (like Follow-ups).
  {
    const own = grnStats?.data?.total;
    const waiting = waitingOf(grnQueue);
    counts.grn = own == null ? undefined : own + (waiting || 0);
    if (own != null) hints.grn = [`${own} GRNs`, waiting ? `${waiting} awaiting GRN` : ""].filter(Boolean).join(" · ");
  }
  // Incoming QC: its list shows what awaits QC AND the QCs completed (as its header counts them).
  {
    const st = qcStats?.data;
    const waiting = waitingOf(qcQueue);
    const done = st ? (st.passed || 0) + (st.partial || 0) + (st.failed || 0) : undefined;
    counts["incoming-qc"] = done == null ? undefined : done + (waiting || 0);
    if (done != null) hints["incoming-qc"] = [waiting ? `${waiting} awaiting QC` : "", `${done} QC completed`].filter(Boolean).join(" · ");
  }
  // 1.10 Vendor Invoice (a status): the GRNs marked received, and those still waiting for their invoice.
  withQueue("invoices-payments", { ownTotal: invoiceStats?.meta?.total, queueRes: invQueue, noun: "invoice received", waitingNoun: "awaiting invoice" });
  // 1.11 Passing Voucher: on Awaiting Voucher while something waits, else its vouchers.
  {
    const waiting = awaitingApproval;
    const own = voucherStats?.data?.total;
    counts["payment-vouchers"] = opensOnQueue({ waiting, ownTotal: own, preferQueue: true }) ? waiting : own;
    if (counts["payment-vouchers"] != null) {
      hints["payment-vouchers"] = [waiting ? `${waiting} awaiting voucher` : "", own != null ? `${own} vouchers` : ""].filter(Boolean).join(" · ");
    }
  }
  withQueue("tally-entries", { ownTotal: tallyStats?.data?.total, queueRes: tallyQueue, noun: "Tally entries", waitingNoun: "awaiting Tally entry" });
  withQueue("final-payments", { ownTotal: finalStats?.data?.total, recordsCount: finalAll?.meta?.total, queueRes: finalQueue, noun: "final payments", waitingNoun: "awaiting payment" });
  return { counts, hints };
};

// ── Quick Actions — create a record from anywhere in Purchase FMS without
// first navigating to its step. Each item opens the EXACT SAME dialog the
// module's own list page uses, with no preset source record — every one of
// these dialogs already supports picking its own eligible source (approved
// indent, eligible PO, payment-pending invoice) or an empty state explaining
// why none exist, so no new selection UI or validation is introduced here.
// None of the four creation endpoints carry a dedicated permission today
// (only each module's DELETE route does), so these items are shown to any
// authenticated Purchase FMS user, exactly matching each list page's own
// "New X" button today. The backend remains authoritative regardless of what
// is shown here.
//
// Presentation note: this used to be a full-width panel of four outlined
// buttons sitting above the step rail on every one of the 8 steps. It is now
// a single "Quick Actions" dropdown in the page header — same four actions,
// same dialogs, same destinations, a fraction of the vertical space. The
// trigger keeps the feature's own name rather than borrowing "Create": each
// list page has its own exact-named primary button (e.g. "Create Indent"), and
// two buttons sharing an accessible name would be ambiguous for users and
// tests alike.
const QUICK_ACTIONS = [
  { key: "indent", label: "Create Indent", icon: ClipboardList },
  { key: "po", label: "Create Purchase Order", icon: ShoppingBag },
  { key: "grn", label: "Create GRN", icon: PackageCheck },
  { key: "voucher", label: "Create Bill Passing Voucher", icon: Banknote },
];
// The step each Quick Action belongs to — an action is hidden along with its
// step when the MD switches that step off in the Delegation Suite.
const QUICK_ACTION_STEP = {
  indent: "purchase-indents",
  po: "purchase-orders",
  grn: "grn",
  voucher: "payment-vouchers",
};

const QuickActionsMenu = ({ onOpen, actions = QUICK_ACTIONS }) => {
  const [anchor, setAnchor] = useState(null);
  const open = Boolean(anchor);
  return (
    <>
      <Button
        id="pfms-create-button"
        data-testid="pfms-quick-actions"
        variant="contained"
        disableElevation
        onClick={(e) => setAnchor(e.currentTarget)}
        startIcon={<Plus size={17} />}
        endIcon={
          <ChevronDown
            size={16}
            style={{
              transform: open ? "rotate(180deg)" : "none",
              transition: "transform 150ms ease",
            }}
          />
        }
        aria-haspopup="menu"
        aria-expanded={open || undefined}
        aria-controls={open ? "pfms-create-menu" : undefined}
        sx={{
          fontWeight: 700,
          px: 2,
          py: 1,
          borderRadius: "8px",
          whiteSpace: "nowrap",
        }}
      >
        Quick Actions
      </Button>
      <Menu
        id="pfms-create-menu"
        anchorEl={anchor}
        open={open}
        onClose={() => setAnchor(null)}
        MenuListProps={{ "aria-labelledby": "pfms-create-button", dense: true }}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: { sx: { mt: 0.75, minWidth: 234, borderRadius: "10px" } },
        }}
      >
        {actions.map((action) => (
          <MenuItem
            key={action.key}
            onClick={() => {
              setAnchor(null);
              onOpen(action.key);
            }}
            sx={{ py: 1, px: 1.5 }}
          >
            <ListItemIcon sx={{ minWidth: 30, color: "primary.main" }}>
              <action.icon size={17} />
            </ListItemIcon>
            <ListItemText
              primaryTypographyProps={{ fontSize: "0.84rem", fontWeight: 600 }}
            >
              {action.label}
            </ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
};

const PurchaseFmsHub = () => {
  const { step } = useParams();
  const navigate = useNavigate();
  // Steps the MD switched off for this employee in the Delegation Suite
  // (empty when Ambika 2.0 is used on its own).
  const hiddenSteps = useHiddenSteps("purchase");
  const visibleSteps = hiddenSteps.size
    ? PURCHASE_FMS_STEPS.filter((s) => !hiddenSteps.has(stepKey(s.slug)))
    : PURCHASE_FMS_STEPS;
  const visibleActions = hiddenSteps.size
    ? QUICK_ACTIONS.filter(
        (a) => !hiddenSteps.has(stepKey(QUICK_ACTION_STEP[a.key])),
      )
    : QUICK_ACTIONS;
  const activeIndex = visibleSteps.findIndex((s) => s.slug === step);
  const isMdView = step === MD_APPROVAL_SLUG;
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  // On a fresh load (refresh / bookmark) the user is restored a render after
  // the app mounts — decide MD access only once it is there.
  const userLoaded = useSelector((s) => Boolean(s.auth.user));
  const { counts, hints: countHints } = useStepCounts();
  // Which Quick Action dialog is open, if any — null | 'indent' | 'po' | 'grn' | 'voucher'.
  const [openQuick, setOpenQuick] = useState(null);

  // The hub's own chrome (header + step rail) is published to the active step
  // page as --pfms-chrome, so that page's pfmsPageSx minHeight can subtract it
  // instead of claiming a full 100vh underneath us — see pfmsTheme.js. Without
  // this the page is always taller than the window by the height of the hub
  // chrome, which is what produced the permanent vertical scrollbar and the
  // large empty canvas band below every table. Measured rather than hardcoded
  // because the header wraps at narrow widths.
  const chromeRef = useRef(null);
  const [chromeHeight, setChromeHeight] = useState(0);
  useLayoutEffect(() => {
    const el = chromeRef.current;
    if (!el) return undefined;
    const measure = () => setChromeHeight(el.offsetHeight || 0);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeIndex]);

  // Closing a Quick Action dialog: if it created a new record, open that
  // record's own detail page — the same "go straight to what you just made"
  // behaviour the GRN list's own "New GRN" button already has, extended
  // consistently to all four, since from the hub there's no list on screen
  // that would otherwise show the new row.
  const [reviewVoucher, setReviewVoucher] = useState(null);
  const closeQuick = (detailPath) => (_saved, created) => {
    setOpenQuick(null);
    // A purchase voucher just created as a draft goes to the same review screen as Step 1.11;
    // Expense / Direct Purchase (and an already-posted one) keep going to their own page.
    if (detailPath === "vouchers" && created?._id && created.voucherType === "PURCHASE" && created.voucherStatus === "DRAFT") {
      setReviewVoucher(created);
      return;
    }
    if (created?._id) navigate(`/procurement/${detailPath}/${created._id}`);
  };

  // The former separate Vendor Invoices (step 7) and Payment Vouchers (step 8)
  // hub slugs → the merged Vendor Invoices & Payments step, so old bookmarks
  // and links keep working. The standalone /procurement/vouchers... routes
  // are unaffected — this only redirects the Purchase FMS hub slug.
  if (step === "vendor-invoices") {
    return <Navigate to="/purchase-fms/invoices-payments" replace />;
  }

  // The former Material Follow-ups hub slug → the Follow-ups step.
  if (step === "material-follow-ups") {
    return <Navigate to="/purchase-fms/follow-ups" replace />;
  }

  if (isMdView && !userLoaded) return <AppLoader />;

  // Every step is switched off for this employee in the Delegation Suite
  // (the MD Approval view is not a step, so an MD can still open it).
  if (visibleSteps.length === 0 && !(isMdView && isMd)) {
    return (
      <Box sx={{ px: 3, py: 6, textAlign: "center" }}>
        <Typography sx={{ fontWeight: 800, color: PFMS.ink }}>
          No Purchase FMS steps are switched on for you.
        </Typography>
        <Typography
          sx={{ fontSize: "0.85rem", color: "text.secondary", mt: 0.5 }}
        >
          Ask your MD to switch them on in Employees → lock icon.
        </Typography>
      </Box>
    );
  }

  // Unknown/missing step (e.g. a stale bookmark) or a hidden one — land on the
  // first visible step rather than rendering nothing. The MD Approval view is
  // for MD users only.
  if ((activeIndex === -1 && !isMdView) || (isMdView && !isMd)) {
    return <Navigate to={`/purchase-fms/${visibleSteps[0].slug}`} replace />;
  }

  // MD Approval opens as its own page: only its cards and list, across the
  // whole content area — no Purchase FMS header, Quick Actions or step rail
  // above it. Same component, same data; the sidebar stays as it is.
  if (isMdView) {
    // Back = the page the MD came from; on a fresh tab / bookmark (no history)
    // it falls back to the first Purchase FMS step.
    const goBack = () => {
      // Inside the Delegation Suite the page the MD came from is the Suite's: it decides where Back goes.
      if (isEmbedded) { postToShell("erp:back"); return; }
      if (window.history.state?.idx > 0) navigate(-1);
      else navigate(`/purchase-fms/${visibleSteps[0]?.slug || "purchase-indents"}`);
    };
    return (
      <Box data-testid="md-approval-page" sx={{ bgcolor: PFMS.canvas }}>
        <Suspense fallback={<PfmsStepSkeleton />}>
          <MdApprovalList onBack={goBack} />
        </Suspense>
      </Box>
    );
  }

  const ActiveComponent = visibleSteps[activeIndex].Component;

  return (
    <Box sx={{ bgcolor: PFMS.canvas }}>
      <Box
        ref={chromeRef}
        sx={{ px: { xs: 1.5, md: 2 }, pt: { xs: 1.5, md: 2 } }}
      >
        {/* Page header — title/subtitle left, primary page actions right. */}
        <Box
          sx={{
            display: "flex",
            flexDirection: { xs: "column", sm: "row" },
            alignItems: { xs: "stretch", sm: "center" },
            justifyContent: "space-between",
            gap: 1.5,
            mb: 1.5,
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography
              component="h1"
              sx={{
                fontSize: { xs: "1.15rem", md: "1.35rem" },
                fontWeight: 800,
                color: PFMS.ink,
                lineHeight: 1.2,
              }}
            >
              Purchase FMS
            </Typography>
            <Typography sx={{ fontSize: "0.8rem", color: PFMS.sub, mt: 0.25 }}>
              Manage the complete purchase workflow
            </Typography>
          </Box>
          <Box
            sx={{
              display: "flex",
              justifyContent: { xs: "flex-start", sm: "flex-end" },
              flexShrink: 0,
              gap: 1,
              flexWrap: "wrap",
            }}
          >
            {/* MD users only (renders nothing for anyone else) — on every step. */}
            <MdApprovalButton />
            {visibleActions.length > 0 && (
              <QuickActionsMenu actions={visibleActions} onOpen={setOpenQuick} />
            )}
          </Box>
        </Box>

        <PurchaseFmsStepper
          steps={visibleSteps}
          activeIndex={activeIndex}
          counts={counts}
          hints={countHints}
          onStepClick={(slug) => navigate(`/purchase-fms/${slug}`)}
        />
      </Box>

      {/* --pfms-hub-chrome stays the hub's own height, so a step that adds
          its own tab bar (StepWithQueue, GrnQcStep) can set --pfms-chrome to
          hub + tabs for the page under it. */}
      <Box style={{ "--pfms-chrome": `${chromeHeight}px`, "--pfms-hub-chrome": `${chromeHeight}px` }}>
        {/* Keyed by step: a NEW boundary per step, so a step switch shows the step
            skeleton at once instead of keeping the previous step on screen. */}
        <Suspense key={step} fallback={<PfmsStepSkeleton />}>
          <ActiveComponent />
        </Suspense>
      </Box>

      {/* Quick Action dialogs — the exact same components each module's own
          list page renders, with no preset source record. */}
      <IndentFormDrawer
        open={openQuick === "indent"}
        onClose={closeQuick("indents")}
      />
      <PurchaseOrderFormDrawer
        open={openQuick === "po"}
        onClose={closeQuick("purchase-orders")}
      />
      <GrnFormDialog open={openQuick === "grn"} onClose={closeQuick("grns")} />
      <BillPassingQuickAction
        open={openQuick === "voucher"}
        onClose={closeQuick("vouchers")}
        onReviewExisting={(v) => { setOpenQuick(null); setReviewVoucher(v); }}
      />
      {reviewVoucher && (
        <Suspense fallback={null}>
          <VoucherSignApproveDialog key={reviewVoucher._id || "new"} voucher={reviewVoucher} onClose={() => setReviewVoucher(null)} />
        </Suspense>
      )}
    </Box>
  );
};

export default PurchaseFmsHub;
