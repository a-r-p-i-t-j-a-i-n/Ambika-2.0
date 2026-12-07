import VendorPurchaseOrder from '../procurement/purchase-order/purchaseOrder.model.js';
import VendorInvoice from '../procurement/vendor-invoice/vendorInvoice.model.js';
import RateChangeRequest from '../procurement/rate-change/rateChange.model.js';
import {
  PHASE_BY_KEY, classifyPo, classifyInvoice, classifyRateChange, RATE_CHANGE_LABEL,
} from './approvalPhases.js';

/**
 * The MD Approval dashboard rows of the approvals that are NOT in the Digital
 * Approval engine — read straight from their own records (no copy, no second
 * approval store). Same row shape as the engine rows built in approval.service,
 * plus `source` / `phase`. Ids are prefixed so they can never collide with an
 * engine row's id in the one table.
 */

const phaseFields = (key) => ({ phase: key, module: PHASE_BY_KEY[key].label, gatesPayment: false });

const poRows = async () => {
  const pos = await VendorPurchaseOrder.find({
    isDeleted: { $ne: true },
    $or: [
      { approvalStatus: { $in: ['APPROVED', 'REJECTED'] } },
      { approvalStatus: 'DRAFT', submissionStatus: { $ne: 'NOT_SUBMITTED' }, poStatus: { $ne: 'CANCELLED' } },
    ],
  })
    .select('poNumber draftNumber poDate vendorName grandTotal approvalStatus poStatus submissionStatus submittedAt submittedBy newVendorApproval approval createdAt createdBy')
    .populate('createdBy', 'name')
    .lean();
  const rows = [];
  for (const po of pos) {
    const c = classifyPo(po);
    if (!c) continue;
    const decided = po.approvalStatus !== 'DRAFT';
    rows.push({
      _id: `PO:${po._id}`,
      source: 'PO',
      ...phaseFields('PO_APPROVAL'),
      documentType: null,
      documentId: po._id,
      documentNumber: po.poNumber || po.draftNumber || '',
      documentLabel: po.newVendorApproval?.isRequired ? 'Purchase Order · New vendor' : 'Purchase Order',
      vendorName: po.vendorName || '',
      amount: Number(po.grandTotal) || 0,
      documentDate: po.poDate || null,
      ...c,
      requestedAt: po.submittedAt || po.createdAt,
      requestedByName: po.submittedBy || po.createdBy?.name || '',
      decidedByName: decided ? po.approval?.decidedBy || '' : '',
      decidedAt: decided ? po.approval?.decidedAt || null : null,
      decisionRemarks: decided ? po.approval?.remarks || '' : '',
      newVendor: Boolean(po.newVendorApproval?.isRequired),
      detailPath: `/procurement/purchase-orders/${po._id}`,
    });
  }
  return rows;
};

const invoiceRows = async () => {
  const invs = await VendorInvoice.find({ isDeleted: { $ne: true } })
    .select('invoiceNumber invoiceDate vendorName poNumber invoiceAmount netPayableAmount invoiceStatus approvedBy approvedAt approvalRemarks rejectedBy rejectedAt rejectionRemarks createdAt createdBy')
    .populate('createdBy', 'name')
    .lean();
  const rows = [];
  for (const inv of invs) {
    const c = classifyInvoice(inv);
    if (!c) continue;
    const rejected = inv.invoiceStatus === 'REJECTED';
    const approved = !rejected && c.approvalStatus !== 'PENDING';
    rows.push({
      _id: `VENDOR_INVOICE:${inv._id}`,
      source: 'VENDOR_INVOICE',
      ...phaseFields('VENDOR_INVOICE'),
      documentType: null,
      documentId: inv._id,
      documentNumber: inv.invoiceNumber || '',
      documentLabel: inv.poNumber ? `Vendor Invoice · ${inv.poNumber}` : 'Vendor Invoice',
      vendorName: inv.vendorName || '',
      amount: Number(inv.invoiceAmount) || 0,
      documentDate: inv.invoiceDate || null,
      ...c,
      requestedAt: inv.createdAt,
      requestedByName: inv.createdBy?.name || '',
      decidedByName: rejected ? inv.rejectedBy || '' : approved ? inv.approvedBy || '' : '',
      decidedAt: rejected ? inv.rejectedAt || null : approved ? inv.approvedAt || null : null,
      decisionRemarks: rejected ? inv.rejectionRemarks || '' : approved ? inv.approvalRemarks || '' : '',
      detailPath: `/procurement/vendor-invoices/${inv._id}`,
    });
  }
  return rows;
};

const rateChangeRows = async () => {
  const rcs = await RateChangeRequest.find({ status: { $in: ['PENDING', 'APPROVED', 'REJECTED'] } })
    .select('requestNumber status changeType vendorName itemName skuCode unit requestedRate quantity poRef requestedByName requestedAt decidedByName decidedAt decisionRemarks rejectionReason createdAt existingVendorRate originalPoRate existingVendorUnit requestedUnit')
    .lean();
  const rows = [];
  for (const rc of rcs) {
    const c = classifyRateChange(rc);
    if (!c) continue;
    const decided = rc.status !== 'PENDING';
    rows.push({
      _id: `RATE_CHANGE:${rc._id}`,
      source: 'RATE_CHANGE',
      ...phaseFields('RATE_CHANGE'),
      documentType: null,
      documentId: rc._id,
      documentNumber: rc.requestNumber || '',
      documentLabel: [RATE_CHANGE_LABEL[rc.changeType] || 'Rate Change', rc.itemName || rc.skuCode, rc.poRef].filter(Boolean).join(' · '),
      vendorName: rc.vendorName || '',
      // The PO line's value at the requested rate.
      amount: Math.round((Number(rc.requestedRate) || 0) * (Number(rc.quantity) || 0) * 100) / 100,
      documentDate: rc.requestedAt || rc.createdAt,
      ...c,
      requestedAt: rc.requestedAt || rc.createdAt,
      requestedByName: rc.requestedByName || '',
      decidedByName: decided ? rc.decidedByName || '' : '',
      decidedAt: decided ? rc.decidedAt || null : null,
      decisionRemarks: decided ? rc.rejectionReason || rc.decisionRemarks || '' : '',
      requestedRate: rc.requestedRate,
      unit: rc.unit || '',
      // What is being changed — the dashboard prints old → new for this phase.
      changeType: rc.changeType || 'RATE',
      itemName: rc.itemName || rc.skuCode || '',
      poRef: rc.poRef || '',
      oldRate: rc.existingVendorRate ?? rc.originalPoRate ?? null,
      oldUnit: rc.existingVendorUnit || '',
      newUnit: rc.requestedUnit || rc.unit || '',
      detailPath: '/purchase-fms/rate-change-approvals',
    });
  }
  return rows;
};

export const loadNonEngineApprovalRows = async () => {
  const [po, inv, rc] = await Promise.all([poRows(), invoiceRows(), rateChangeRows()]);
  return [...po, ...rc, ...inv];
};
