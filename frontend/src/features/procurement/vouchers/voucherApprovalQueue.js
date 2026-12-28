import { useMemo } from 'react';
import { useGetVouchersQuery, useGetVendorInvoicesQuery, useGetInvoiceableGrnsQuery } from '../../../store/api/procurementApi';

/**
 * Step 1.11 "Awaiting Voucher" — everything still to be created, approved or signed
 * (the step page and the hub's 1.11 card read this one hook, so they agree):
 *  · GRN         a GRN whose vendor invoice is marked received (Step 1.10) and whose QC is accepted → enter the
 *                invoice here (Create Voucher); saving it prepares the voucher
 *  · READY       a draft voucher (prepared by itself when the invoice was saved) → Approve
 *  · MD          an approved (posted) voucher still waiting for the MD's signature → MD: Sign & Approve
 *  · INVOICE     an invoice not approved yet (older / its voucher not prepared)  → Prepare Voucher
 *  · NO_VOUCHER  an approved invoice whose voucher was not created               → Create Voucher
 */
const LIST = { page: 1, limit: 100, sort: '-createdAt' };

export const APPROVAL_STAGES = {
  GRN: { label: 'Invoice received — create voucher', color: '#0f766e', bg: '#f0fdfa' },
  READY: { label: 'Voucher ready — approve', color: '#1d4ed8', bg: '#eff6ff' },
  MD: { label: 'Approved — MD signature pending', color: '#b45309', bg: '#fffbeb' },
  INVOICE: { label: 'Invoice received — voucher not prepared', color: '#7c3aed', bg: '#f5f3ff' },
  NO_VOUCHER: { label: 'Voucher not created', color: '#b91c1c', bg: '#fef2f2' },
};

const grnsOf = (r) => (r.grnNumbers?.length ? r.grnNumbers : [r.grnNumber]).filter(Boolean);

const voucherRow = (v) => ({
  _id: `v-${v._id}`, kind: 'voucher', stage: v.voucherStatus === 'DRAFT' ? 'READY' : 'MD', record: v,
  voucherNumber: v.voucherNumber, invoiceNumber: v.invoiceNumber || v.expenseInvoiceNo || '', poNumber: v.poNumber || '',
  grnNumbers: grnsOf(v), vendorName: v.vendorName || v.partyName || '', amount: v.netPayableAmount, date: v.voucherDate || v.createdAt,
});
// An invoiceable GRN/QC (its invoice is marked received, nothing invoiced yet or only partly): the invoice is entered at 1.11.
const grnRow = (g) => ({
  _id: `g-${g._id}`, kind: 'grn', stage: 'GRN', record: g,
  voucherNumber: '', invoiceNumber: '', poNumber: g.poNumber || '',
  grnNumbers: [g.grnNumber].filter(Boolean), vendorName: g.vendorName || '', amount: undefined, date: g.grnDate || g.qcDate,
});
const invoiceRow = (inv, stage) => ({
  _id: `i-${inv._id}`, kind: 'invoice', stage, record: inv,
  voucherNumber: '', invoiceNumber: inv.invoiceNumber, poNumber: inv.poNumber || '',
  grnNumbers: grnsOf(inv), vendorName: inv.vendorName || '', amount: inv.netPayableAmount, date: inv.invoiceDate,
});

export const useVoucherApprovalQueue = () => {
  const drafts = useGetVouchersQuery({ ...LIST, voucherStatus: 'DRAFT' });
  const posted = useGetVouchersQuery({ ...LIST, voucherStatus: 'POSTED' });
  const unapproved = useGetVendorInvoicesQuery({ ...LIST, workflow: 'AWAITING_INVOICE' });
  const noVoucher = useGetVendorInvoicesQuery({ ...LIST, workflow: 'AWAITING_VOUCHER' });
  const invoiceable = useGetInvoiceableGrnsQuery({});
  const all = [drafts, posted, unapproved, noVoucher, invoiceable];
  const loaded = all.every((q) => q.isSuccess);
  const rows = useMemo(() => [
    ...(invoiceable.data?.data || []).map(grnRow),
    ...(drafts.data?.data || []).map(voucherRow),
    ...(posted.data?.data || []).filter((v) => v.approvalStatus === 'READY_FOR_MD_APPROVAL').map(voucherRow),
    ...(unapproved.data?.data || []).map((i) => invoiceRow(i, 'INVOICE')),
    ...(noVoucher.data?.data || []).map((i) => invoiceRow(i, 'NO_VOUCHER')),
  ], [invoiceable.data, drafts.data, posted.data, unapproved.data, noVoucher.data]);
  return {
    rows,
    total: loaded ? rows.length : undefined,
    isLoading: all.some((q) => q.isLoading),
    isFetching: all.some((q) => q.isFetching),
  };
};
