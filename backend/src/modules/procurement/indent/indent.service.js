import PurchaseIndent, {
  INDENT_APPROVAL_STATUS,
  INDENT_OVERALL_STATUS,
  INDENT_REQUEST_TYPE,
  QUOTE_STEP_STATUS,
  QUOTATION_APPROVAL_STATUS,
  VENDOR_QUOTE_STATUS,
  ITEM_APPROVAL_STATUS,
  ITEM_PROCUREMENT_STATUS,
  buildItemDisplayNumber,
  isItemApprovalEffective,
} from './indent.model.js';
import { ApiFeatures } from '../../../utils/apiFeatures.js';
import { AppError } from '../../../utils/apiResponse.js';
import { generateIndentNumber } from '../../../utils/docNumberGenerator.js';
import { assertPurchasable } from '../purchase-item-guard.js';
import {
  QUOTATION_FMS_STEPS, QUOTATION_STEP_STATES, quotationStepFilter, isDownstreamOfQuotation,
  quoteComparativePlannedAt, quotationStepDone, heldQuoteItemIds,
} from './quotationSteps.js';
import { ITEM_VENDOR_SOURCE } from './itemVendor.js';
import {
  quotedItemIds, mergeApprovalRows, approvalProgress, statusAfterApproval,
} from './approvalProgress.js';
import { bindIndentItemsToSkuMaster } from './itemSku.js';
import { vendorHistoryForItems, historyVendorProblem, eligibleVendorsForItems } from './itemVendorHistory.js';
import { splitByQuoteNeed } from './approvalProgress.js';
import Vendor from '../../vendors/vendor.model.js';
import { laterStepsOf, assertNothingAfter, deleteReason } from '../laterSteps.js';
import { binDeleted } from '../recycleBin.js';
import { recycleBinService } from '../../recycle-bin/recycleBin.service.js';
import { registerRestoreHook } from '../../recycle-bin/recycleBin.restore.js';

// Human-readable delay between a planned and actual date.
const computeDelay = (plannedAt, actualAt) => {
  if (!plannedAt || !actualAt) return '';
  const ms = new Date(actualAt).getTime() - new Date(plannedAt).getTime();
  const days = Math.round(ms / 86400000);
  if (days === 0) return 'On time';
  return days > 0 ? `${days} day(s) late` : `${Math.abs(days)} day(s) early`;
};

const findOrThrow = async (id) => {
  const indent = await PurchaseIndent.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!indent) throw new AppError('Indent not found', 404);
  return indent;
};

/**
 * Persist an approve/reject decision only if the indent is STILL awaiting
 * approval in the database — of two concurrent approve/reject calls on the same
 * indent, the second gets a clean 409 instead of silently overwriting the first.
 */
const saveAwaitingApproval = async (indent) => {
  indent.$where = { approvalStatus: { $in: [INDENT_APPROVAL_STATUS.DRAFT, INDENT_APPROVAL_STATUS.PENDING_APPROVAL] } };
  try {
    return await indent.save();
  } catch (err) {
    if (['DocumentNotFoundError', 'VersionError', 'ParallelSaveError'].includes(err?.name)) {
      throw new AppError(`Indent ${indent.indentNumber || ''} was just approved or rejected by someone else`.replace('  ', ' '), 409);
    }
    throw err;
  }
};

/**
 * Pre-items legacy indents store one product on the header (productNameRevised /
 * skuCode / quantity / unit) and have no items[]. Before an approval decision,
 * rebuild that single item row from the header so the decision has something to
 * act on. A header that only carries an aggregate label ("X +2 more") or no
 * quantity cannot be reconstructed safely — the approval is refused instead.
 */
const ensureLegacyItemRow = (indent) => {
  if (indent.items?.length) return;
  const name = String(indent.productNameRevised || '').trim();
  if (!name || /\s\+\d+ more$/.test(name) || !(num(indent.quantity) > 0)) {
    throw new AppError(
      `Indent ${indent.indentNumber || ''} is an old record without item details — edit it to add its item(s) before approving`,
      400,
    );
  }
  indent.items = buildItems({
    productNameRevised: name, skuCode: indent.skuCode, skuId: indent.skuId,
    quantity: indent.quantity, unit: indent.unit, remarks: '',
  });
  indent.activityTimeline.push({ action: 'LEGACY_ITEM_RESTORED', description: `Item row rebuilt from legacy fields (${name}, qty ${num(indent.quantity)})` });
};

/** Resolve an approval row to its indent item — never guess by position when an id was sent. */
const resolveDecisionItem = (indent, key, i) => {
  if (key) {
    const target = indent.items.id?.(key);
    if (!target) throw new AppError(`An item on indent ${indent.indentNumber || ''} has changed since it was loaded — refresh and try again`, 409);
    return target;
  }
  return indent.items[i];
};

const num = (n) => Number(n) || 0;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const cleanFile = (f = {}) => (f && f.fileUrl
  ? { fileName: f.fileName || '', fileUrl: f.fileUrl, fileType: f.fileType || '', uploadedAt: f.uploadedAt ? new Date(f.uploadedAt) : new Date() }
  : { fileName: '', fileUrl: '', fileType: '', uploadedAt: null });

// Step 1.2 — normalise incoming vendor quotes, computing item + vendor totals
// server-side so the comparative figures are authoritative.
const buildVendorQuotes = (vendors = []) => vendors.map((v) => {
  const items = (v.items || []).map((it) => {
    const requestedQty = num(it.requestedQty);
    const quotedRate = num(it.quotedRate);
    const gstRate = num(it.gstRate);
    const taxable = round2(requestedQty * quotedRate);
    return {
      skuId: it.skuId || undefined,
      skuCode: (it.skuCode || '').trim().toUpperCase(),
      itemName: (it.itemName || '').trim(),
      unit: (it.unit || '').trim() || 'Pcs',
      requestedQty,
      quotedRate,
      gstRate,
      deliveryDays: num(it.deliveryDays),
      paymentTerms: (it.paymentTerms || '').trim(),
      remarks: (it.remarks || '').trim(),
      totalAmount: round2(taxable + (taxable * gstRate) / 100),
    };
  });
  return {
    vendorId: v.vendorId,
    vendorName: (v.vendorName || '').trim(),
    vendorEmail: (v.vendorEmail || '').trim().toLowerCase(),
    vendorPhone: (v.vendorPhone || '').trim(),
    quotationStatus: v.quotationStatus || VENDOR_QUOTE_STATUS.PENDING,
    quotationDocument: cleanFile(v.quotationDocument),
    items,
    totalQuotationValue: round2(items.reduce((s, it) => s + it.totalAmount, 0)),
    remarks: (v.remarks || '').trim(),
  };
});

// Step 1.3 — normalise approved-vendor selection (one vendor for all items or
// item-wise splits), computing line + roll-up totals.
const buildApprovedVendors = (vendors = []) => vendors.map((v) => {
  const items = (v.items || []).map((it) => {
    const approvedQty = num(it.approvedQty);
    const approvedRate = num(it.approvedRate);
    const gstRate = num(it.gstRate);
    const taxable = round2(approvedQty * approvedRate);
    return {
      skuId: it.skuId || undefined,
      skuCode: (it.skuCode || '').trim().toUpperCase(),
      itemName: (it.itemName || '').trim(),
      unit: (it.unit || '').trim() || 'Pcs',
      approvedQty,
      approvedRate,
      gstRate,
      totalAmount: round2(taxable + (taxable * gstRate) / 100),
    };
  });
  return {
    vendorId: v.vendorId,
    vendorName: (v.vendorName || '').trim(),
    items,
    approvedQuotationDocument: cleanFile(v.approvedQuotationDocument),
    approvalRemarks: (v.approvalRemarks || '').trim(),
    poId: null,
    poNumber: '',
  };
});

// Item-wise quotation file + who quoted (vendor name is filled from the Vendor
// Master later — tagQuotationVendors — never trusted from the client).
const optNum = (n) => (n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? null : Number(n));
const cleanQuoteFile = (f = {}) => ({
  ...cleanFile(f),
  vendorId: f?.vendorId ? String(f.vendorId) : null,
  vendorName: '',
  quotedRate: optNum(f?.quotedRate),
  deliveryDays: optNum(f?.deliveryDays),
  actualAt: f?.actualAt ? new Date(f.actualAt) : null,
});
const NO_VENDOR = { vendorId: null, vendorName: '', quotedRate: null, deliveryDays: null };

// Step 1.2 — resolve the vendor named on each quotation file against the Vendor
// Master (the name comes from the master). A vendor that is gone is refused; an
// inactive one only where the file already carried it (an edit that re-saves an
// earlier quote), never as a new tag.
const tagQuotationVendors = async (indent, itemQuotations) => {
  const docs = itemQuotations.flatMap((iq) => iq.quotationDocuments.map((d) => ({ iq, d })));
  const ids = [...new Set(docs.filter(({ d }) => d.vendorId).map(({ d }) => d.vendorId))];
  if (!ids.length) return;
  const vendors = await Vendor.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select('name isActive').lean();
  const byId = new Map(vendors.map((v) => [String(v._id), v]));
  const prevTags = new Set((indent.quoteComparativeStep?.itemQuotations || [])
    .flatMap((iq) => (iq.quotationDocuments || []).map((d) => (d.vendorId ? `${d.fileUrl}|${d.vendorId}` : ''))));
  for (const { iq, d } of docs) {
    if (!d.vendorId) continue;
    const v = byId.get(d.vendorId);
    const where = `quotation "${d.fileName || 'file'}" of "${iq.itemName || 'item'}"`;
    if (!v) throw new AppError(`The vendor on ${where} was not found in the Vendor Master`, 400);
    if (v.isActive === false && !prevTags.has(`${d.fileUrl}|${d.vendorId}`)) {
      throw new AppError(`Vendor "${v.name}" (on ${where}) is inactive in the Vendor Master`, 400);
    }
    d.vendorName = v.name;
  }
};

// Step 1.3 — the kept (approved) files reuse Step 1.2's files, so each one's
// vendor / quoted rate is copied from the same item's Step 1.2 file (by URL).
// A file Step 1.2 does not hold for that item carries no vendor.
const tagApprovedFilesFromStep12 = (indent, itemApprovedQuotations) => {
  const step12 = indent.quoteComparativeStep?.itemQuotations || [];
  itemApprovedQuotations.forEach((iq) => {
    const row = iq.itemId ? step12.find((r) => r?.itemId && String(r.itemId) === String(iq.itemId)) : null;
    const byUrl = new Map((row?.quotationDocuments || []).map((d) => [d.fileUrl, d]));
    iq.approvedQuotationDocuments = iq.approvedQuotationDocuments.map((d) => {
      const src = byUrl.get(d.fileUrl);
      return src?.vendorId
        ? { ...d, vendorId: String(src.vendorId), vendorName: src.vendorName || '', quotedRate: optNum(src.quotedRate), deliveryDays: optNum(src.deliveryDays) }
        : { ...d, ...NO_VENDOR };
    });
  });
};

// Step 1.2 — normalise item-wise quotation uploads (one entry per indent line
// item, each with its own document list, strictly keyed by itemId/skuCode/
// itemName as submitted — no cross-item merging happens here).
const buildItemQuotations = (items = []) => items.map((it) => {
  const statusDone = it.statusDone === 'QUOTE_NOT_REQUIRED' ? 'QUOTE_NOT_REQUIRED' : 'YES';
  return {
    itemId: it.itemId || undefined,
    skuId: it.skuId || undefined,
    skuCode: (it.skuCode || '').trim().toUpperCase(),
    itemName: (it.itemName || '').trim(),
    statusDone,
    // Quote Not Required items never carry quotation files — enforced here even
    // if the client sent stale/mis-hydrated files for this row.
    quotationDocuments: statusDone === 'QUOTE_NOT_REQUIRED'
      ? []
      : (Array.isArray(it.quotationDocuments) ? it.quotationDocuments : [])
        .filter((d) => d?.fileUrl)
        .map(cleanQuoteFile),
    actualAt: it.actualAt ? new Date(it.actualAt) : null,
    remarks: (it.remarks || '').trim(),
  };
});

// Step 1.3 — normalise item-wise approved quotation uploads (one entry per
// indent line item, each with its own approved-document list, strictly keyed
// by itemId/skuCode/itemName as submitted — no cross-item merging happens here).
const buildItemApprovedQuotations = (items = []) => items.map((it) => {
  // Carried from Step 1.2: YES needs a file; QUOTATION_NOT_APPROVED / QUOTE_NOT_REQUIRED don't.
  // ON_HOLD / PENDING are the item-wise partial-approval states (approvalProgress.js).
  const statusDone = ['QUOTATION_NOT_APPROVED', 'QUOTE_NOT_REQUIRED', 'ON_HOLD', 'PENDING'].includes(it.statusDone) ? it.statusDone : 'YES';
  return {
    itemId: it.itemId || undefined,
    skuId: it.skuId || undefined,
    skuCode: (it.skuCode || '').trim().toUpperCase(),
    itemName: (it.itemName || '').trim(),
    statusDone,
    // Quote Not Required items never carry approved files — same defense-in-depth as Step 1.2.
    approvedQuotationDocuments: statusDone === 'QUOTE_NOT_REQUIRED'
      ? []
      : (Array.isArray(it.approvedQuotationDocuments) ? it.approvedQuotationDocuments : [])
        .filter((d) => d?.fileUrl)
        .map(cleanQuoteFile),
    actualAt: it.actualAt ? new Date(it.actualAt) : null,
    remarks: (it.remarks || '').trim(),
  };
});

// Step 1.3 — the approved vendor of every quoted (YES) item in an item-wise
// approval. Two ways to choose, as on the PO: a PREVIOUS vendor (quoted for the item at
// Step 1.2 / supplied it before — the dialog lists them first) or ANY other active
// Vendor Master vendor ("Add New Vendor", including one created from the dialog). So the
// server asks only that the vendor is an active, non-deleted Vendor Master record; its
// name is taken from the master, never from the client. `locked` = items already on a PO
// (their approval no longer changes). `built` is buildItemApprovedQuotations(raw).
const resolveApprovedVendorPicks = async (indent, raw, built, { locked = new Set() } = {}) => {
  const picks = [];
  built.forEach((iq, i) => {
    if (iq.statusDone !== 'YES' || !iq.itemId) return;
    if (locked.has(String(iq.itemId))) return;
    const item = indent.items.id?.(iq.itemId);
    if (!item || !isItemApprovalEffective(indent, item)) return;
    const vendorId = raw[i]?.vendorId;
    // The vendor is optional at Step 1.3: an approved item without one proceeds to PO creation,
    // where the PO's vendor is chosen from the item's previous vendors (and checked there).
    if (!vendorId) return;
    picks.push({
      item,
      vendorId: String(vendorId),
      unchanged: item.vendorSource === ITEM_VENDOR_SOURCE.APPROVED_QUOTATION && String(item.vendorId || '') === String(vendorId),
    });
  });
  const ids = [...new Set(picks.map((p) => p.vendorId))];
  const vendors = ids.length
    ? await Vendor.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select('name isActive').lean()
    : [];
  const byId = new Map(vendors.map((v) => [String(v._id), v]));
  picks.forEach((p) => {
    const v = byId.get(p.vendorId);
    if (!v) throw new AppError(`The vendor selected for "${p.item.itemName}" was not found in the Vendor Master`, 400);
    if (v.isActive === false) throw new AppError(`Vendor "${v.name}" (selected for "${p.item.itemName}") is inactive in the Vendor Master`, 400);
    p.vendorName = v.name;
  });
  return picks;
};

// Step 1.2 — the vendor of every item answered "Quote Required? = No". The buyer
// already knows who supplies it, so the vendor is mandatory and must be one of
// the item's previous vendors (itemVendorHistory.js) — checked here against the
// stored purchase history, never trusting the client's list. An item already on
// a PO keeps what it has (its vendor can no longer change). `raw` = the incoming
// itemQuotations rows (they carry vendorId; buildItemQuotations drops it).
// Returns [{ item, ref, vendorId, vendorName }] for the items whose vendor is set.
const resolveNotRequiredVendorPicks = async (indent, raw, eligibleItemIds) => {
  const rows = raw.filter((q) => q.statusDone === 'QUOTE_NOT_REQUIRED' && q.itemId && eligibleItemIds.has(String(q.itemId)));
  const picks = [];
  const open = [];
  for (const q of rows) {
    const item = indent.items.id?.(q.itemId);
    if (!item) continue;
    const vendorId = q.vendorId ? String(q.vendorId) : '';
    if (item.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED) {
      const same = vendorId && String(item.vendorId || '') === vendorId;
      if (vendorId && !same) {
        throw new AppError(`"${item.itemName}" is already on ${item.poNumber ? `PO ${item.poNumber}` : 'a PO'} — cancel that PO to change its vendor`, 400);
      }
      continue;
    }
    open.push({ item, vendorId, newVendor: q.newVendor === true });
  }
  if (!open.length) return picks;
  const history = await vendorHistoryForItems(open.map((o) => o.item));
  // "Select New Vendor" picks: any ACTIVE vendor of the Vendor Master.
  const newIds = [...new Set(open.filter((o) => o.newVendor && o.vendorId).map((o) => o.vendorId))];
  const masters = newIds.length
    ? new Map((await Vendor.find({ _id: { $in: newIds }, isDeleted: { $ne: true } }).select('name isActive').lean())
      .map((v) => [String(v._id), v]))
    : new Map();
  for (const { item, vendorId, newVendor } of open) {
    const list = history.get(String(item._id)) || [];
    const lineNo = num(item.itemLineNo) || (indent.items.findIndex((it) => String(it._id) === String(item._id)) + 1);
    const ref = buildItemDisplayNumber(indent.indentNumber, lineNo);
    const chosen = list.find((h) => String(h.vendorId) === vendorId);
    if (!chosen && newVendor && vendorId) {
      const v = masters.get(vendorId);
      if (!v || v.isActive === false) {
        throw new AppError(`The vendor selected for "${item.itemName}" is not an active vendor in the Vendor Master`, 400);
      }
      picks.push({ item, ref, vendorId, vendorName: v.name || '', isNewVendor: true });
      continue;
    }
    const problem = historyVendorProblem({ history: list, vendorId, itemName: item.itemName });
    if (problem) throw new AppError(problem, 400);
    picks.push({ item, ref, vendorId, vendorName: chosen.vendorName });
  }
  return picks;
};

/**
 * Put each "Quote Required? = No" vendor pick on its item (the same place — and PO_PREPARATION source — as the
 * Pending-for-PO pick), so Step 1.3 and the PO use it with no further selection. Logs each change.
 */
const applyNotRequiredPicks = (indent, picks, user, pickedAt = new Date()) => {
  picks.forEach((p) => {
    const it = p.item;
    if (String(it.vendorId || '') === p.vendorId && it.vendorSource === ITEM_VENDOR_SOURCE.PO_PREPARATION) return;
    const was = it.vendorId && it.vendorName ? ` (was ${it.vendorName})` : '';
    it.vendorId = p.vendorId;
    it.vendorName = p.vendorName;
    it.vendorSource = ITEM_VENDOR_SOURCE.PO_PREPARATION;
    it.vendorSelectedAt = pickedAt;
    it.vendorSelectedById = user?._id || null;
    indent.activityTimeline.push({
      action: 'ITEM_VENDOR',
      description: `${p.ref}: vendor selected — ${p.vendorName} (quotation not required, ${p.isNewVendor ? 'new vendor for this item, from the Vendor Master' : 'from purchase history'})${was}`,
      actorId: user?._id,
    });
  });
};

// Normalise an incoming payload into the canonical items[] shape. Falls back to
// the legacy single-product fields so older clients keep working.
const buildItems = (data = {}) => {
  const src = Array.isArray(data.items) && data.items.length
    ? data.items
    : (data.productNameRevised
      ? [{
        itemName: data.productNameRevised, skuCode: data.skuCode, skuId: data.skuId,
        quantity: data.quantity, unit: data.unit, remarks: data.remarks,
      }]
      : []);
  return src.map((it, i) => ({
    skuId: it.skuId || undefined,
    skuCode: (it.skuCode || '').trim().toUpperCase(),
    itemName: (it.itemName || '').trim(),
    quantity: num(it.quantity),
    unit: (it.unit || '').trim() || 'Pcs',
    revisedQuantity: num(it.revisedQuantity),
    approvedQuantity: num(it.approvedQuantity),
    remarks: (it.remarks || '').trim(),
    // Stable 1-based line number — preserve a provided value, else use order.
    itemLineNo: num(it.itemLineNo) || (i + 1),
  }));
};

// Decorate a lean indent with display-only item references (itemDisplayNumber),
// derived from the indentNumber + each item's stable itemLineNo (falling back to
// position for older records). Also stamps the matching reference onto the Step
// 1.2 / 1.3 item-wise quotation rows so every item-level view shares one number.
const decorateItemDisplayNumbers = (indent) => {
  if (!indent) return indent;
  const items = indent.items || [];
  // itemId(string) → display reference, for the step quotation rows.
  const refById = new Map();
  items.forEach((it, i) => {
    const lineNo = num(it.itemLineNo) || (i + 1);
    it.itemDisplayNumber = buildItemDisplayNumber(indent.indentNumber, lineNo);
    if (it._id) refById.set(String(it._id), it.itemDisplayNumber);
  });
  const stampRows = (rows = []) => rows.forEach((r) => {
    if (r && r.itemId && refById.has(String(r.itemId))) {
      r.itemDisplayNumber = refById.get(String(r.itemId));
    }
  });
  stampRows(indent.quoteComparativeStep?.itemQuotations);
  stampRows(indent.quotationApprovalStep?.itemApprovedQuotations);
  return indent;
};

// Approval qty rule: Approved Qty always mirrors Revised Qty — the server is
// authoritative here, so any `approvedQuantity` sent by the client is ignored
// (prevents a frontend bypass). If Revised Qty is blank/0, default to the
// requested quantity. Revised Qty must be > 0; it may be lower than, equal
// to, or greater than the requested quantity (over-approval is allowed).
const resolveApprovedQty = (revisedInput, requestedQty, itemLabel) => {
  const requested = num(requestedQty);
  const revised = num(revisedInput) > 0 ? num(revisedInput) : requested;
  const label = itemLabel ? ` for "${itemLabel}"` : '';
  if (revised <= 0) {
    throw new AppError(`Revised quantity must be greater than 0${label}`, 400);
  }
  return revised;
};

// Keep the legacy single-product fields + aggregates in sync with items[] so
// search, the PO option label and any older reads stay consistent.
const mirrorLegacy = (indent) => {
  const items = indent.items || [];
  // A legacy record with no item rows keeps its own product fields — never
  // overwrite them with blanks derived from an empty items[].
  if (!items.length) return;
  const first = items[0] || {};
  indent.productNameRevised = items.length > 1
    ? `${first.itemName || ''} +${items.length - 1} more`
    : (first.itemName || '');
  indent.skuCode = first.skuCode || '';
  indent.skuId = first.skuId || undefined;
  indent.unit = first.unit || 'Pcs';
  indent.quantity = items.reduce((s, it) => s + num(it.quantity), 0);
  indent.revisedQuantity = items.reduce((s, it) => s + num(it.revisedQuantity), 0);
  indent.approvedQuantity = items.reduce((s, it) => s + num(it.approvedQuantity), 0);
};

export const indentService = {
  async create(data, user) {
    const raw = buildItems(data);
    if (!raw.length) throw new AppError('Add at least one item to the indent', 400);
    // Item Name / SKU Code come from the SKU Master record, not the request.
    const items = await bindIndentItemsToSkuMaster(raw);
    // Finished Goods are sell-side only — never indentable.
    await assertPurchasable(items.map((it) => ({ skuId: it.skuId, skuCode: it.skuCode })));

    const indentNumber = await generateIndentNumber();
    const indent = new PurchaseIndent({
      indentNumber,
      timestamp: data.timestamp || new Date(),
      requestType: data.requestType === INDENT_REQUEST_TYPE.INTERNAL_SERVICE
        ? INDENT_REQUEST_TYPE.INTERNAL_SERVICE
        : INDENT_REQUEST_TYPE.MATERIAL_PURCHASE,
      items,
      raisedBy: data.raisedBy || user?.name || '',
      raisedById: user?._id,
      department: data.department || '',
      remarks: data.remarks || '',
      approvalStatus: INDENT_APPROVAL_STATUS.DRAFT,
      overallStatus: INDENT_OVERALL_STATUS.INDENT_GENERATED,
      createdBy: user?._id,
      activityTimeline: [{ action: 'CREATE', description: `Indent created (draft) — ${items.length} item(s)`, actorId: user?._id }],
    });
    mirrorLegacy(indent);
    return indent.save();
  },

  async getAll(query) {
    // Step 1.2 / 1.3 workflow views (?fmsStep=QUOTE_COMPARATIVE&stepState=PENDING)
    // — resolved here, never passed to ApiFeatures as raw field filters.
    const { fmsStep, stepState, ...rest } = query;
    const base = { isDeleted: { $ne: true } };
    const stepFilter = fmsStep ? quotationStepFilter(fmsStep, stepState) : null;
    const features = new ApiFeatures(
      PurchaseIndent.find(stepFilter ? { ...base, ...stepFilter } : base),
      rest,
    )
      .filter()
      .search(['indentNumber', 'productNameRevised', 'skuCode', 'raisedBy', 'department', 'items.itemName', 'items.skuCode'])
      .sort()
      .select()
      .paginate();
    const result = await features.exec();
    // Decorate list rows too (not just detail) so the Products/Items column can
    // render item-level references (Ind-52.1/26-27) without a per-row fetch.
    (result.docs || []).forEach(decorateItemDisplayNumbers);
    return result;
  },

  async getById(id) {
    const indent = await PurchaseIndent.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    if (!indent) throw new AppError('Indent not found', 404);
    return decorateItemDisplayNumbers(indent);
  },

  // Stats for the KPI cards.
  async getStats() {
    const rows = await PurchaseIndent.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total:             { $sum: 1 },
          pendingApproval:   { $sum: { $cond: [{ $eq: ['$approvalStatus', INDENT_APPROVAL_STATUS.PENDING_APPROVAL] }, 1, 0] } },
          approved:          { $sum: { $cond: [{ $eq: ['$approvalStatus', INDENT_APPROVAL_STATUS.APPROVED] }, 1, 0] } },
          quotePending:      { $sum: { $cond: [{ $eq: ['$overallStatus', INDENT_OVERALL_STATUS.QUOTE_PENDING] }, 1, 0] } },
          quotationApproved: { $sum: { $cond: [{ $eq: ['$overallStatus', INDENT_OVERALL_STATUS.QUOTATION_APPROVED] }, 1, 0] } },
        },
      },
    ]);
    const stats = rows[0] || { total: 0, pendingApproval: 0, approved: 0, quotePending: 0, quotationApproved: 0 };

    // Step 1.2 / 1.3 state counts for the main-workflow step lists — counted with
    // the exact filters those lists use, so a tile always matches its rows.
    const pairs = QUOTATION_FMS_STEPS.flatMap((step) => QUOTATION_STEP_STATES.map((state) => [step, state]));
    const counts = await Promise.all(pairs.map(([step, state]) => PurchaseIndent.countDocuments({
      isDeleted: { $ne: true }, ...quotationStepFilter(step, state),
    })));
    stats.quotationSteps = {};
    pairs.forEach(([step, state], i) => {
      stats.quotationSteps[step] = { ...stats.quotationSteps[step], [state]: counts[i] };
    });
    QUOTATION_FMS_STEPS.forEach((step) => {
      const c = stats.quotationSteps[step];
      c.ALL = c.PENDING + c.HOLD + c.DONE + c.NOT_REQUIRED;
    });
    return stats;
  },

  async update(id, data, user) {
    const indent = await findOrThrow(id);
    if (indent.approvalStatus !== INDENT_APPROVAL_STATUS.DRAFT) {
      throw new AppError('Only draft indents can be edited', 400);
    }

    // Items (replace wholesale when provided in either shape).
    if (Array.isArray(data.items) || data.productNameRevised !== undefined) {
      const raw = buildItems(data);
      if (!raw.length) throw new AppError('Add at least one item to the indent', 400);
      // Same rule as create: every item resolves to an active SKU Master record.
      const items = await bindIndentItemsToSkuMaster(raw);
      await assertPurchasable(items.map((it) => ({ skuId: it.skuId, skuCode: it.skuCode })));
      indent.items = items;
      mirrorLegacy(indent);
    }

    // Header fields.
    if (data.raisedBy !== undefined) indent.raisedBy = data.raisedBy;
    if (data.department !== undefined) indent.department = data.department;
    if (data.requestType !== undefined) indent.requestType = data.requestType;
    if (data.remarks !== undefined) indent.remarks = data.remarks;
    if (data.timestamp) indent.timestamp = data.timestamp;

    indent.updatedBy = user?._id;
    indent.activityTimeline.push({ action: 'UPDATE', description: 'Draft indent updated', actorId: user?._id });
    return indent.save();
  },

  /**
   * Delete an indent. A draft simply goes; a submitted / approved one needs a
   * reason (procurement.deleteIndent) and goes only while no live PO or
   * service QC rests on it (laterSteps.js).
   */
  async remove(id, user, { reason } = {}) {
    const indent = await findOrThrow(id);
    const draft = indent.approvalStatus === INDENT_APPROVAL_STATUS.DRAFT;
    const label = `Indent ${indent.indentNumber || ''}`.trim();
    const why = draft ? String(reason || '').trim() : deleteReason(reason, label);
    if (!draft) assertNothingAfter(label, await laterStepsOf.indent(indent._id));
    indent.isDeleted = true;
    indent.deletedAt = new Date();
    indent.deletedBy = user?._id;
    indent.activityTimeline.push({ action: 'DELETE', description: why ? `Indent deleted. Reason: ${why}` : 'Indent deleted', actorId: user?._id });
    const saved = await indent.save();
    // Nothing else changed — the restore just brings it back.
    await binDeleted('indent', PurchaseIndent, indent, {
      title: indent.indentNumber || 'Draft indent',
      subtitle: [indent.department, indent.raisedBy, `${(indent.items || []).length} item(s)`].filter(Boolean).join(' · '),
      keywords: [(indent.items || []).map((it) => [it.itemName, it.skuCode])],
      reason: why,
      user,
    });
    return saved;
  },

  async submit(id, user) {
    const indent = await findOrThrow(id);
    if (indent.approvalStatus !== INDENT_APPROVAL_STATUS.DRAFT) {
      throw new AppError('Only draft indents can be submitted', 400);
    }
    indent.approvalStatus = INDENT_APPROVAL_STATUS.PENDING_APPROVAL;
    indent.overallStatus = INDENT_OVERALL_STATUS.INDENT_GENERATED;
    indent.updatedBy = user?._id;
    indent.activityTimeline.push({ action: 'SUBMIT', description: 'Submitted for approval', actorId: user?._id });
    return indent.save();
  },

  async approve(id, data, user) {
    const indent = await findOrThrow(id);
    if (![INDENT_APPROVAL_STATUS.PENDING_APPROVAL, INDENT_APPROVAL_STATUS.DRAFT].includes(indent.approvalStatus)) {
      throw new AppError('Indent is not awaiting approval', 400);
    }
    ensureLegacyItemRow(indent); // pre-items record → rebuild its single item row (or refuse)
    const now = new Date();
    let approvedCount = 0;
    let rejectedCount = 0;
    // Apply per-item decisions — Approved Qty always mirrors Revised Qty
    // (resolveApprovedQty), so any approvedQuantity in the payload is ignored.
    // Items not mentioned in the payload default to APPROVED (unchanged from
    // the prior all-or-nothing behavior).
    if (Array.isArray(data.items) && data.items.length) {
      data.items.forEach((row, i) => {
        const target = resolveDecisionItem(indent, row._id, i);
        if (!target) return;
        if (row.approvalStatus === ITEM_APPROVAL_STATUS.REJECTED) {
          if (!row.rejectionReason?.trim()) {
            throw new AppError(`Rejection reason is required for "${target.itemName}"`, 400);
          }
          target.approvalStatus = ITEM_APPROVAL_STATUS.REJECTED;
          target.rejectionReason = row.rejectionReason.trim();
          target.revisedQuantity = 0;
          target.approvedQuantity = 0;
          rejectedCount += 1;
        } else {
          const approvedQty = resolveApprovedQty(row.revisedQuantity, target.quantity, target.itemName);
          target.revisedQuantity = approvedQty;
          target.approvedQuantity = approvedQty;
          target.approvalStatus = ITEM_APPROVAL_STATUS.APPROVED;
          target.rejectionReason = '';
          approvedCount += 1;
        }
        target.approvedAt = now;
        target.approvedBy = user?.name || '';
      });
    } else if (indent.items[0]) {
      // Legacy single-product approval — no per-item rejection UI for this shape.
      const approvedQty = resolveApprovedQty(data.revisedQuantity, indent.items[0].quantity, indent.items[0].itemName);
      indent.items[0].revisedQuantity = approvedQty;
      indent.items[0].approvedQuantity = approvedQty;
      indent.items[0].approvalStatus = ITEM_APPROVAL_STATUS.APPROVED;
      indent.items[0].rejectionReason = '';
      indent.items[0].approvedAt = now;
      indent.items[0].approvedBy = user?.name || '';
      approvedCount += 1;
    }
    mirrorLegacy(indent); // refresh aggregate approved/revised quantities

    indent.approval = {
      approvedBy: data.approvedBy || user?.name || '',
      approvedById: user?._id,
      approvedAt: now,
      remarks: data.remarks || '',
    };
    if (approvedCount > 0) {
      // At least one item approved — advance the workflow: approved → quote pending.
      // Step 1.2 is planned 3 working days after this approval; an already
      // stamped planned date is never moved.
      indent.approvalStatus = INDENT_APPROVAL_STATUS.APPROVED;
      indent.overallStatus = INDENT_OVERALL_STATUS.QUOTE_PENDING;
      indent.quoteStep = {
        ...(indent.quoteStep?.toObject?.() || indent.quoteStep || {}),
        status: QUOTE_STEP_STATUS.PENDING,
        plannedAt: indent.quoteStep?.plannedAt || quoteComparativePlannedAt(now),
      };
    } else {
      // Every item was rejected — the indent itself is rejected and closed.
      indent.approvalStatus = INDENT_APPROVAL_STATUS.REJECTED;
      indent.overallStatus = INDENT_OVERALL_STATUS.CLOSED;
    }
    indent.updatedBy = user?._id;
    indent.activityTimeline.push({
      action: approvedCount > 0 ? 'APPROVE' : 'REJECT',
      description: rejectedCount > 0
        ? `Indent approved (${approvedCount} approved, ${rejectedCount} rejected)`
        : `Indent approved (total qty ${indent.approvedQuantity})`,
      actorId: user?._id,
    });
    return saveAwaitingApproval(indent);
  },

  async reject(id, data, user) {
    const indent = await findOrThrow(id);
    if (![INDENT_APPROVAL_STATUS.PENDING_APPROVAL, INDENT_APPROVAL_STATUS.DRAFT].includes(indent.approvalStatus)) {
      throw new AppError('Indent is not awaiting approval', 400);
    }
    const now = new Date();
    (indent.items || []).forEach((it) => {
      it.approvalStatus = ITEM_APPROVAL_STATUS.REJECTED;
      it.rejectionReason = data.remarks?.trim() || 'Indent rejected';
      it.revisedQuantity = 0;
      it.approvedQuantity = 0;
      it.approvedAt = now;
      it.approvedBy = user?.name || '';
    });
    mirrorLegacy(indent);
    indent.approvalStatus = INDENT_APPROVAL_STATUS.REJECTED;
    indent.overallStatus = INDENT_OVERALL_STATUS.CLOSED;
    indent.approval = {
      approvedBy: data.approvedBy || user?.name || '',
      approvedById: user?._id,
      approvedAt: now,
      remarks: data.remarks || '',
    };
    indent.updatedBy = user?._id;
    indent.activityTimeline.push({ action: 'REJECT', description: 'Indent rejected', actorId: user?._id });
    return saveAwaitingApproval(indent);
  },

  // Bulk approve multiple pending indents (item-wise quantities). Each indent is
  // processed independently so one bad indent doesn't fail the whole batch.
  async bulkApprove(data, user) {
    const result = { approvedCount: 0, approved: [], failed: [] };
    for (const row of data.indents || []) {
      try {
        const indent = await PurchaseIndent.findOne({ _id: row.indentId, isDeleted: { $ne: true } });
        if (!indent) throw new AppError('Indent not found', 404);
        // Mirror the single-approve flow: DRAFT or PENDING_APPROVAL are approvable.
        if (![INDENT_APPROVAL_STATUS.PENDING_APPROVAL, INDENT_APPROVAL_STATUS.DRAFT].includes(indent.approvalStatus)) {
          throw new AppError('Only indents awaiting approval can be approved', 400);
        }
        ensureLegacyItemRow(indent); // pre-items record → rebuild its single item row (or refuse)

        // Apply per-item decisions (match by item _id, else index) — Approved
        // Qty always mirrors Revised Qty, ignoring any approvedQuantity the
        // client sent. Items not mentioned default to APPROVED.
        const now = new Date();
        let approvedCount = 0;
        let rejectedCount = 0;
        if (Array.isArray(row.items) && row.items.length) {
          row.items.forEach((r, i) => {
            const key = r.itemId || r._id;
            const target = resolveDecisionItem(indent, key, i);
            if (!target) return;
            if (r.approvalStatus === ITEM_APPROVAL_STATUS.REJECTED) {
              if (!r.rejectionReason?.trim()) {
                throw new AppError(`Rejection reason is required for "${target.itemName}"`, 400);
              }
              target.approvalStatus = ITEM_APPROVAL_STATUS.REJECTED;
              target.rejectionReason = r.rejectionReason.trim();
              target.revisedQuantity = 0;
              target.approvedQuantity = 0;
              rejectedCount += 1;
            } else {
              const approvedQty = resolveApprovedQty(r.revisedQuantity, target.quantity, target.itemName);
              target.revisedQuantity = approvedQty;
              target.approvedQuantity = approvedQty;
              target.approvalStatus = ITEM_APPROVAL_STATUS.APPROVED;
              target.rejectionReason = '';
              approvedCount += 1;
            }
            target.approvedAt = now;
            target.approvedBy = user?.name || '';
          });
        } else {
          // No item-wise payload — approve every item exactly as single approve
          // does (approved qty = requested qty, any stale reason cleared).
          (indent.items || []).forEach((it) => {
            const approvedQty = resolveApprovedQty(undefined, it.quantity, it.itemName);
            it.revisedQuantity = approvedQty;
            it.approvedQuantity = approvedQty;
            it.rejectionReason = '';
            it.approvalStatus = ITEM_APPROVAL_STATUS.APPROVED;
            it.approvedAt = now;
            it.approvedBy = user?.name || '';
          });
          approvedCount = (indent.items || []).length;
        }
        mirrorLegacy(indent); // refresh aggregate approved/revised quantities

        indent.approval = {
          approvedBy: row.approvedBy || user?.name || '',
          approvedById: user?._id,
          approvedAt: now,
          remarks: row.remarks || '',
        };
        if (approvedCount > 0) {
          indent.approvalStatus = INDENT_APPROVAL_STATUS.APPROVED;
          indent.overallStatus = INDENT_OVERALL_STATUS.QUOTE_PENDING;
          indent.quoteStep = {
            ...(indent.quoteStep?.toObject?.() || indent.quoteStep || {}),
            status: QUOTE_STEP_STATUS.PENDING,
            plannedAt: indent.quoteStep?.plannedAt || quoteComparativePlannedAt(now), // same rule as approve()
          };
        } else {
          indent.approvalStatus = INDENT_APPROVAL_STATUS.REJECTED;
          indent.overallStatus = INDENT_OVERALL_STATUS.CLOSED;
        }
        indent.updatedBy = user?._id;
        indent.activityTimeline.push({
          action: approvedCount > 0 ? 'APPROVE' : 'REJECT',
          description: rejectedCount > 0
            ? `Bulk approval (${approvedCount} approved, ${rejectedCount} rejected)`
            : 'Approved via bulk approval',
          actorId: user?._id,
        });
        await saveAwaitingApproval(indent);

        const items = indent.items || [];
        const productsSummary = items.length
          ? (items.length > 1 ? `${items[0].itemName} +${items.length - 1} more` : items[0].itemName)
          : (indent.productNameRevised || '—');

        if (approvedCount > 0) result.approvedCount += 1; // fully-rejected indents are not "approved"
        result.approved.push({
          _id: indent._id,
          indentNumber: indent.indentNumber,
          productsSummary,
          itemsCount: items.length || (indent.productNameRevised ? 1 : 0),
          department: indent.department || '',
          approvedQty: num(indent.approvedQuantity),
          approvalStatus: indent.approvalStatus,
          overallStatus: indent.overallStatus,
          approvedItemCount: approvedCount,
          rejectedItemCount: rejectedCount,
        });
      } catch (err) {
        result.failed.push({ indentId: row.indentId, message: err.message });
      }
    }
    return result;
  },

  // Bulk reject multiple pending indents.
  async bulkReject(data, user) {
    const result = { rejectedCount: 0, rejected: [], failed: [] };
    for (const id of data.indentIds || []) {
      try {
        const indent = await PurchaseIndent.findOne({ _id: id, isDeleted: { $ne: true } });
        if (!indent) throw new AppError('Indent not found', 404);
        // Mirror the single-reject flow: DRAFT or PENDING_APPROVAL are rejectable.
        if (![INDENT_APPROVAL_STATUS.PENDING_APPROVAL, INDENT_APPROVAL_STATUS.DRAFT].includes(indent.approvalStatus)) {
          throw new AppError('Only indents awaiting approval can be rejected', 400);
        }
        const now = new Date();
        (indent.items || []).forEach((it) => {
          it.approvalStatus = ITEM_APPROVAL_STATUS.REJECTED;
          it.rejectionReason = data.remarks?.trim() || 'Rejected via bulk reject';
          it.revisedQuantity = 0;
          it.approvedQuantity = 0;
          it.approvedAt = now;
          it.approvedBy = user?.name || '';
        });
        mirrorLegacy(indent);
        indent.approvalStatus = INDENT_APPROVAL_STATUS.REJECTED;
        indent.overallStatus = INDENT_OVERALL_STATUS.CLOSED;
        indent.approval = {
          approvedBy: data.approvedBy || user?.name || '',
          approvedById: user?._id,
          approvedAt: now,
          remarks: data.remarks || '',
        };
        indent.updatedBy = user?._id;
        indent.activityTimeline.push({ action: 'REJECT', description: 'Rejected via bulk reject', actorId: user?._id });
        await saveAwaitingApproval(indent);

        result.rejectedCount += 1;
        result.rejected.push({ indentId: indent._id, indentNumber: indent.indentNumber });
      } catch (err) {
        result.failed.push({ indentId: id, message: err.message });
      }
    }
    return result;
  },

  async receiveQuote(id, data, user) {
    const indent = await findOrThrow(id);
    if (indent.approvalStatus !== INDENT_APPROVAL_STATUS.APPROVED) {
      throw new AppError('Quote can only be recorded for an approved indent', 400);
    }
    const status = data.status || QUOTE_STEP_STATUS.RECEIVED;
    const actualAt = data.actualAt ? new Date(data.actualAt) : new Date();
    const plannedAt = indent.quoteStep?.plannedAt || null;

    indent.quoteStep = {
      plannedAt,
      actualAt,
      status,
      quotationUploaded: !!data.quotationUploaded,
      formLink: data.formLink || '',
      timeDelay: computeDelay(plannedAt, actualAt),
      remarks: data.remarks || '',
    };
    if (data.vendorId) indent.vendorId = data.vendorId;
    if (data.vendorName) indent.vendorName = data.vendorName;

    // Move overall status + open the quotation-approval step.
    indent.overallStatus = status === QUOTE_STEP_STATUS.NOT_REQUIRED
      ? INDENT_OVERALL_STATUS.QUOTE_NOT_REQUIRED
      : INDENT_OVERALL_STATUS.QUOTE_RECEIVED;
    indent.updatedBy = user?._id;
    indent.activityTimeline.push({ action: 'RECEIVE_QUOTE', description: `Quote ${status}`, actorId: user?._id });
    return indent.save();
  },

  // The vendors of each item. `vendors` = previous vendors only (purchase history + Vendor
  // Master catalog) — what a Step 1.2 "Quote Required? = No" item can be assigned to.
  // `eligibleVendors` = quoted at Step 1.2 OR previously supplied — what Step 1.3 and the PO
  // accept. Items come from the stored indent, so the SKU is never taken from the client.
  async getItemVendorHistory(id) {
    const indent = await PurchaseIndent.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    if (!indent) throw new AppError('Indent not found', 404);
    const items = (indent.items || []).filter((it) => isItemApprovalEffective(indent, it));
    const history = await vendorHistoryForItems(items);
    const eligible = await eligibleVendorsForItems(items.map((it) => ({ indent, item: it })));
    return {
      items: items.map((it) => ({
        itemId: it._id, skuId: it.skuId || null, skuCode: it.skuCode || '', itemName: it.itemName || '',
        vendors: (history.get(String(it._id)) || []).map((h) => ({ ...h, lastPoDate: h.lastPoDate || null })),
        eligibleVendors: (eligible.get(String(it._id)) || []).map((h) => ({ ...h, lastPoDate: h.lastPoDate || null })),
      })),
    };
  },

  // Step 1.2 — Receive Quote & Make Comparative (multi-vendor + legacy upload).
  async quoteComparative(id, data, user) {
    const indent = await findOrThrow(id);
    if (indent.approvalStatus !== INDENT_APPROVAL_STATUS.APPROVED) {
      throw new AppError('Quote can only be recorded for an approved indent', 400);
    }

    // Step 1.3 (Approved Quotation) already done? Then Step 1.2 edits must not
    // move the workflow backwards or discard that approval.
    // A partial Step 1.3 that already approved items (and so released them to PO) counts too:
    // Step 1.2 can only be corrected, never moved back.
    // A step that is only OPEN for its quoted items — opened by Step 1.2 itself when some items need no quotation — has
    // approved nothing yet and may still be reshaped here; once an item was approved there or any item is on a PO, it may
    // only be corrected.
    const step13Rows = indent.quotationApprovalStep?.itemApprovedQuotations || [];
    const step13HoldsDecisions = step13Rows.some((r) => r.statusDone === 'YES')
      || (indent.items || []).some((it) => it.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED);
    const step13Approved = (indent.quotationApprovalStep?.statusDone === QUOTATION_APPROVAL_STATUS.YES
      && !indent.quotationApprovalStep?.skipped)
      || (!!indent.quotationApprovalStep?.partial && step13HoldsDecisions
        && [INDENT_OVERALL_STATUS.QUOTATION_APPROVED, INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED].includes(indent.overallStatus));
    // Save only if no other request moved the indent since it was read (a
    // concurrent Step 1.3 approval or PO creation) — see saveGuarded.
    const statusWhenRead = indent.overallStatus;
    const saveGuarded = async () => {
      indent.$where = { overallStatus: statusWhenRead };
      try {
        return await indent.save();
      } catch (err) {
        if (['DocumentNotFoundError', 'VersionError', 'ParallelSaveError'].includes(err?.name)) {
          throw new AppError(`Indent ${indent.indentNumber || ''} was just updated by someone else — refresh and try again`.replace('  ', ' '), 409);
        }
        throw err;
      }
    };
    const plain = (v) => (v?.toObject ? v.toObject() : (v || {}));
    const isServiceIndent = indent.requestType === INDENT_REQUEST_TYPE.INTERNAL_SERVICE;

    const vendors = Array.isArray(data.vendors) && data.vendors.length
      ? buildVendorQuotes(data.vendors)
      : [];
    const multiVendor = vendors.length > 0;
    const upload = data.quotationUploaded || {};

    // Item-wise quotation uploads — one entry per indent line item. Rejected
    // items (Step 1.1) are dropped even if a stale client submits one — they
    // must never reach Step 1.2/1.3/PO.
    const eligibleItemIds = new Set(
      (indent.items || []).filter((it) => isItemApprovalEffective(indent, it)).map((it) => String(it._id)),
    );
    const incomingItemQuotations = Array.isArray(data.itemQuotations)
      ? data.itemQuotations.filter((q) => !q.itemId || eligibleItemIds.has(String(q.itemId)))
      : [];

    // ── HOLD (item-wise) ──
    // Items the doer left unticked are HELD at Step 1.2; the ticked ones go on as
    // submitted (quoted → Step 1.3, "Quote Not Required" → PO creation). Held items
    // are in no later step and never PO-eligible (heldQuoteItemIds) until resumed;
    // the indent stays on the Step 1.2 queue meanwhile. Item-wise needs keyed rows
    // on a material indent — anything else holds the whole indent (below).
    const heldItemIds = [...new Set((Array.isArray(data.heldItemIds) ? data.heldItemIds : [])
      .map(String).filter((hid) => eligibleItemIds.has(hid)))];
    const heldSet = new Set(heldItemIds);
    const prevHeld = heldQuoteItemIds(indent);
    const itemWiseHold = !isServiceIndent && !multiVendor && incomingItemQuotations.length > 0
      && incomingItemQuotations.every((q) => q.itemId);
    const nameOf = (hid) => indent.items.id?.(hid)?.itemName || 'item';

    // ── RESUME — items held earlier while the rest of the indent already moved on
    // (Step 1.3 decided something, or a PO was raised). Only the held items are
    // processed; every item that went ahead keeps exactly what it has.
    const decided = step13Approved || step13HoldsDecisions || isDownstreamOfQuotation(indent);
    if (prevHeld.size && decided && itemWiseHold) {
      const extra = heldItemIds.filter((hid) => !prevHeld.has(hid));
      if (extra.length) {
        throw new AppError(`${extra.map(nameOf).join(', ')} already moved on from Receive Quote — only the items on hold can stay on hold`, 400);
      }
      const released = [...prevHeld].filter((hid) => !heldSet.has(hid) && eligibleItemIds.has(hid));
      const releasedSet = new Set(released);
      const built = buildItemQuotations(incomingItemQuotations
        .filter((q) => releasedSet.has(String(q.itemId)) || heldSet.has(String(q.itemId))));
      await tagQuotationVendors(indent, built);
      const releasedRows = built.filter((r) => releasedSet.has(String(r.itemId)));
      const heldRows = built.filter((r) => heldSet.has(String(r.itemId)));
      const notSent = released.find((hid) => !releasedRows.some((r) => String(r.itemId) === hid));
      if (notSent) {
        throw new AppError(`"${nameOf(notSent)}" was ticked but its quotation details were not sent — refresh and try again`, 400);
      }
      const noFile = releasedRows.find((r) => r.statusDone === 'YES' && !r.quotationDocuments.length);
      if (noFile) {
        throw new AppError(`At least one quotation file is required for each item marked Yes (missing for "${noFile.itemName || 'item'}")`, 400);
      }
      const picks = await resolveNotRequiredVendorPicks(indent, incomingItemQuotations, releasedSet);
      applyNotRequiredPicks(indent, picks, user);

      const prevStep = plain(indent.quoteComparativeStep);
      const quotedReleased = releasedRows.filter((r) => r.statusDone !== 'QUOTE_NOT_REQUIRED');
      const keptRows = (prevStep.itemQuotations || []).filter((r) => !releasedSet.has(String(r.itemId)));
      const stillHeld = heldItemIds.length > 0;
      indent.quoteComparativeStep = {
        ...prevStep,
        statusDone: quotedReleased.length ? 'YES' : (prevStep.statusDone || 'YES'),
        itemQuotations: [...keptRows, ...releasedRows],
        quotationDocuments: [...(prevStep.quotationDocuments || []), ...releasedRows.flatMap((r) => r.quotationDocuments)],
        hold: stillHeld,
        heldItemIds,
        heldItemQuotations: heldRows,
        holdAt: stillHeld ? (prevStep.holdAt || new Date()) : null,
        holdBy: stillHeld ? (prevStep.holdBy || user?._id || null) : null,
        updatedBy: user?._id,
      };
      // A resumed QUOTED item owes Step 1.3 a decision: the step reopens as partial
      // (its earlier decisions — and the items already on POs — are kept).
      if (quotedReleased.length) {
        indent.quoteStep = { ...plain(indent.quoteStep), status: QUOTE_STEP_STATUS.RECEIVED };
        const prev13 = plain(indent.quotationApprovalStep);
        indent.quotationApprovalStep = prev13.skipped
          ? { stepNo: 'Step 1.3', stepName: 'Approved Quotation 1.03', statusDone: null, partial: true, skipped: false, skippedReason: '', updatedBy: user?._id }
          : { ...prev13, statusDone: null, partial: true, updatedBy: user?._id };
      }
      // A newly released item has no PO yet.
      if (released.length && indent.overallStatus === INDENT_OVERALL_STATUS.PO_READY) {
        indent.overallStatus = INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED;
      }
      indent.updatedBy = user?._id;
      const nrCount = releasedRows.length - quotedReleased.length;
      const outcome = [
        quotedReleased.length ? `${quotedReleased.length} quoted → Approved Quotation (1.3)` : '',
        nrCount ? `${nrCount} quotation not required → PO creation` : '',
      ].filter(Boolean).join(', ');
      indent.activityTimeline.push({
        action: 'QUOTE_COMPARATIVE_RESUME',
        description: released.length
          ? `Step 1.2 — resumed ${released.length} held item${released.length === 1 ? '' : 's'} (${released.map(nameOf).join(', ')}): ${outcome}${stillHeld ? ` · ${heldItemIds.length} still on hold` : ''}`
          : `Step 1.2 — ${heldItemIds.length} item${heldItemIds.length === 1 ? '' : 's'} still on hold (details saved)`,
        actorId: user?._id,
      });
      return saveGuarded();
    }

    if (step13Approved && data.statusDone !== 'YES') {
      throw new AppError('The quotation has already been approved (Step 1.3) — Step 1.2 cannot be changed to "Quote Not Required"', 400);
    }
    // Once a PO was raised (or the service moved on), the only Step 1.2 edit left
    // is the file correction after an approved quotation, which keeps the status.
    // Anything else would move the indent back (PO_READY → QUOTATION_APPROVED /
    // QUOTE_RECEIVED) — e.g. a retried "Quote Not Required" submit.
    if (isDownstreamOfQuotation(indent) && !(step13Approved && data.statusDone === 'YES')) {
      throw new AppError(`Indent ${indent.indentNumber || ''} has already moved past the quotation steps (${indent.overallStatus}) — Step 1.2 can no longer be changed`.replace('  ', ' '), 400);
    }
    // An item already on a PO cannot change between "quote required" and "not required" any more.
    const savedQuotePath = new Map((indent.quoteComparativeStep?.itemQuotations || []).filter((q) => q.itemId).map((q) => [String(q.itemId), q.statusDone]));
    const pathChanged = incomingItemQuotations.find((q) => {
      const it = q.itemId ? indent.items.id?.(q.itemId) : null;
      return it && it.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED
        && savedQuotePath.has(String(q.itemId)) && savedQuotePath.get(String(q.itemId)) !== q.statusDone;
    });
    if (pathChanged) {
      const it = indent.items.id(pathChanged.itemId);
      throw new AppError(`"${it.itemName}" is already on ${it.poNumber ? `PO ${it.poNumber}` : 'a PO'} — cancel that PO before changing whether it needs a quotation`, 400);
    }
    const itemQuotations = incomingItemQuotations.length
      ? buildItemQuotations(incomingItemQuotations)
      : [];
    // Who quoted: each file's vendor resolved against the Vendor Master.
    await tagQuotationVendors(indent, itemQuotations);

    const activeIds = [...eligibleItemIds].filter((hid) => !heldSet.has(hid));
    // HOLD, whole indent — every item unticked (or a shape that cannot be held
    // item-wise): saves which items are held and the files given so far, and
    // nothing else: statusDone stays null, the indent stays QUOTE_PENDING, its doer
    // task stays open, nothing reaches Step 1.3 / PO. Ticking items and submitting
    // again sends them on.
    if (heldItemIds.length && (!activeIds.length || !itemWiseHold)) {
      if (indent.overallStatus !== INDENT_OVERALL_STATUS.QUOTE_PENDING) {
        throw new AppError(`Indent ${indent.indentNumber || ''} is past Receive Quote (${indent.overallStatus}) — its items can no longer be put on hold`.replace('  ', ' '), 400);
      }
      const prevStep = plain(indent.quoteComparativeStep);
      indent.quoteComparativeStep = {
        ...prevStep,
        stepNo: 'Step 1.2',
        stepName: 'Receive Quote & Make Comparative 1.02',
        statusDone: null,
        itemQuotations: itemQuotations.length ? itemQuotations : (prevStep.itemQuotations || []),
        heldItemQuotations: [],
        updatedBy: user?._id,
        remarks: data.remarks ?? prevStep.remarks ?? '',
        hold: true,
        heldItemIds,
        holdAt: new Date(),
        holdBy: user?._id || null,
      };
      indent.updatedBy = user?._id;
      indent.activityTimeline.push({
        action: 'QUOTE_COMPARATIVE_HOLD',
        description: `Step 1.2 on hold — ${heldItemIds.length} item${heldItemIds.length === 1 ? '' : 's'} held (${heldItemIds.map(nameOf).join(', ')}); the indent waits at Receive Quote`,
        actorId: user?._id,
      });
      return saveGuarded();
    }
    if (heldItemIds.length && decided) {
      throw new AppError(`Indent ${indent.indentNumber || ''} has already moved on from Receive Quote — its items can no longer be put on hold`.replace('  ', ' '), 400);
    }

    // The items going ahead in this submit (all of them when nothing is held).
    const activeSet = new Set(activeIds);
    const incomingActive = heldItemIds.length
      ? incomingItemQuotations.filter((q) => !heldSet.has(String(q.itemId)))
      : incomingItemQuotations;
    const activeQuotations = heldItemIds.length
      ? itemQuotations.filter((r) => !heldSet.has(String(r.itemId)))
      : itemQuotations;
    const heldDraftRows = heldItemIds.length ? itemQuotations.filter((r) => heldSet.has(String(r.itemId))) : [];
    // The step's outcome is that of the items going ahead.
    const statusDone = heldItemIds.length
      ? (incomingActive.every((q) => q.statusDone === 'QUOTE_NOT_REQUIRED') ? 'QUOTE_NOT_REQUIRED' : 'YES')
      : data.statusDone;
    const wasOnHold = prevHeld.size > 0 || !!indent.quoteComparativeStep?.hold;
    // "Quote Required? = No" items: the mandatory vendor, validated against the
    // item's purchase history.
    const notRequiredPicks = await resolveNotRequiredVendorPicks(indent, incomingActive, activeSet);
    const hasItemQuotations = activeQuotations.length > 0;
    // Quote path of the items: "no quotation" items are released to PO now, quoted ones wait for Step 1.3.
    // Material indents only (an internal-service indent is approved in full), item-wise only.
    const split = splitByQuoteNeed(activeIds, incomingActive);
    const releaseNotRequired = split.mixed && hasItemQuotations && !multiVendor
      && indent.requestType !== INDENT_REQUEST_TYPE.INTERNAL_SERVICE;
    // Aggregate all item-wise files so the legacy quotationDocuments[] field
    // stays populated for older screens.
    const itemDocs = activeQuotations.flatMap((iq) => iq.quotationDocuments);

    // Simple multi-file upload: collect all valid documents (fall back to the
    // single legacy upload if only that was sent).
    const documents = (Array.isArray(data.quotationDocuments) ? data.quotationDocuments : [])
      .filter((d) => d?.fileUrl)
      .map(cleanFile);
    if (!documents.length && upload.fileUrl) documents.push(cleanFile(upload));

    // Legacy flat files (saved before item-wise uploads existed) that no item now
    // carries are retained at quotation level — never dropped, never guessed onto
    // an item. Carried forward across later saves.
    let retainedLegacyDocs = [];
    if (hasItemQuotations) {
      const prev = indent.quoteComparativeStep?.toObject?.() || indent.quoteComparativeStep || {};
      const prevHadItemFiles = (prev.itemQuotations || []).some((iq) => iq.quotationDocuments?.length);
      const prevFlat = prev.quotationDocuments?.length
        ? prev.quotationDocuments
        : (prev.quotationUploaded?.fileUrl ? [prev.quotationUploaded] : []);
      const pool = [...(prev.legacyQuotationDocuments || []), ...(prevHadItemFiles ? [] : prevFlat)];
      const used = new Set(itemDocs.map((d) => d.fileUrl));
      const seen = new Set();
      retainedLegacyDocs = pool.filter((d) => {
        if (!d?.fileUrl || used.has(d.fileUrl) || seen.has(d.fileUrl)) return false;
        seen.add(d.fileUrl);
        return true;
      }).map(cleanFile);
    }

    // The document set mirrored into legacy fields: item-wise files take
    // precedence, else the flat multi-file upload.
    const legacyDocuments = hasItemQuotations ? [...itemDocs, ...retainedLegacyDocs] : documents;

    // Step 1.2 is complete when statusDone = YES with proof of a received quote,
    // or QUOTE_NOT_REQUIRED. Proof = ≥1 file per item (item-wise) OR ≥1 uploaded
    // document (flat) OR ≥1 vendor RECEIVED (multi-vendor).
    const hasReceivedVendor = vendors.some((v) => v.quotationStatus === VENDOR_QUOTE_STATUS.RECEIVED);
    if (statusDone === 'YES') {
      if (multiVendor) {
        if (!hasReceivedVendor) {
          throw new AppError('At least one vendor quotation must be marked RECEIVED when status is Yes', 400);
        }
      } else if (hasItemQuotations) {
        // Only items marked YES need a file; QUOTE_NOT_REQUIRED items are optional.
        const missing = activeQuotations.find((iq) => iq.statusDone === 'YES' && !iq.quotationDocuments.length);
        if (missing) {
          throw new AppError(`At least one quotation file is required for each item marked Yes (missing for "${missing.itemName || 'item'}")`, 400);
        }
      } else if (!documents.length) {
        throw new AppError('At least one quotation document is required when status is Yes', 400);
      }
    }
    const actualAt = data.actualAt ? new Date(data.actualAt) : new Date();

    // Mirror the first document into the legacy single-upload field so older
    // views keep rendering a quotation. In multi-vendor mode, mirror the first
    // received vendor's document instead.
    const mirrorDoc = multiVendor
      ? (vendors.find((v) => v.quotationStatus === VENDOR_QUOTE_STATUS.RECEIVED && v.quotationDocument?.fileUrl)?.quotationDocument || cleanFile())
      : (legacyDocuments[0] || cleanFile());

    indent.quoteComparativeStep = {
      stepNo: 'Step 1.2',
      stepName: 'Receive Quote & Make Comparative 1.02',
      statusDone,
      quotationUploaded: mirrorDoc,
      quotationDocuments: multiVendor ? [] : legacyDocuments,
      itemQuotations: activeQuotations,
      legacyQuotationDocuments: retainedLegacyDocs,
      vendors,
      actualAt,
      updatedBy: user?._id,
      remarks: data.remarks || '',
      // Items left unticked wait at Step 1.2 (held) while the rest go on.
      hold: heldItemIds.length > 0,
      heldItemIds,
      heldItemQuotations: heldDraftRows,
      holdAt: heldItemIds.length ? new Date() : null,
      holdBy: heldItemIds.length ? (user?._id || null) : null,
    };

    // Vendor for every "Quote Required? = No" item, held on the item itself (the
    // same place — and PO_PREPARATION source — as the Pending-for-PO pick), so
    // Step 1.3 and the PO use it with no further selection. An item whose quote
    // is required again drops a vendor pre-selected this way.
    const pickedAt = new Date();
    applyNotRequiredPicks(indent, notRequiredPicks, user, pickedAt);
    incomingActive.forEach((q) => {
      if (q.statusDone === 'QUOTE_NOT_REQUIRED' || !q.itemId) return;
      const it = indent.items.id?.(q.itemId);
      if (!it || it.vendorSource !== ITEM_VENDOR_SOURCE.PO_PREPARATION || it.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED) return;
      it.vendorId = null;
      it.vendorName = '';
      it.vendorSource = '';
      it.vendorSelectedAt = pickedAt;
      it.vendorSelectedById = user?._id || null;
    });

    // Keep the legacy quoteStep in sync so the quotation-approval guard and
    // existing views stay consistent.
    const quoteStatus = statusDone === 'YES' ? QUOTE_STEP_STATUS.RECEIVED : QUOTE_STEP_STATUS.NOT_REQUIRED;
    indent.quoteStep = {
      ...(indent.quoteStep?.toObject?.() || indent.quoteStep || {}),
      status: quoteStatus,
      actualAt,
      quotationUploaded: !!mirrorDoc.fileUrl,
      formLink: mirrorDoc.fileUrl || indent.quoteStep?.formLink || '',
      timeDelay: computeDelay(indent.quoteStep?.plannedAt, actualAt),
      remarks: data.remarks || indent.quoteStep?.remarks || '',
    };

    indent.updatedBy = user?._id;
    indent.activityTimeline.push({
      action: 'QUOTE_COMPARATIVE',
      description: `Step 1.2 — ${statusDone}${multiVendor ? ` (${vendors.length} vendor quote(s))` : ''}`
        + (heldItemIds.length
          ? ` · ${activeIds.length} item${activeIds.length === 1 ? '' : 's'} submitted and moved on; ${heldItemIds.length} on hold at Receive Quote (${heldItemIds.map(nameOf).join(', ')})`
          : (wasOnHold ? ' · released from hold' : '')),
      actorId: user?._id,
    });

    if (statusDone === 'YES' && step13Approved) {
      // Correction to Step 1.2 after the quotation was approved: keep the
      // downstream workflow status and the Step 1.3 approval exactly as they are.
      indent.activityTimeline.push({
        action: 'QUOTE_COMPARATIVE',
        description: `Step 1.2 updated after quotation approval — workflow status kept at ${indent.overallStatus}`,
        actorId: user?._id,
      });
    } else if (statusDone === 'YES' && releaseNotRequired) {
      // MIXED indent: the items answered "Quote Required? = No" (vendor picked above) have no quotation to approve, so they
      // go STRAIGHT to PO creation (Pending for PO); only the quoted items wait for Step 1.3. The step is opened as a
      // PARTIAL one — it stays on the Step 1.3 queue, and the status rolls up as the items get their POs.
      const prev = indent.quotationApprovalStep?.toObject?.() || indent.quotationApprovalStep || {};
      indent.quotationApprovalStep = {
        ...(prev.skipped ? {} : prev),
        stepNo: 'Step 1.3',
        stepName: 'Approved Quotation 1.03',
        statusDone: null,
        partial: true,
        skipped: false,
        skippedReason: '',
        updatedBy: user?._id,
      };
      indent.overallStatus = INDENT_OVERALL_STATUS.QUOTATION_APPROVED;
      indent.activityTimeline.push({
        action: 'QUOTE_COMPARATIVE',
        description: `Step 1.2 — ${split.notRequired.length} item${split.notRequired.length === 1 ? '' : 's'} need no quotation and moved straight to PO creation; ${split.quoted.length} quoted item${split.quoted.length === 1 ? '' : 's'} wait for Approved Quotation (Step 1.3)`,
        actorId: user?._id,
      });
    } else if (statusDone === 'YES') {
      indent.overallStatus = INDENT_OVERALL_STATUS.QUOTE_RECEIVED;
      // Every item needs a quotation again (an earlier "no quotation" split is gone): the open Step 1.3 is a plain pending one.
      if (indent.quotationApprovalStep?.partial && !indent.quotationApprovalStep?.skipped) {
        const prev = indent.quotationApprovalStep?.toObject?.() || indent.quotationApprovalStep;
        indent.quotationApprovalStep = { ...prev, partial: false, updatedBy: user?._id };
      }
      // If Step 1.3 was previously skipped (Step 1.2 had been "Quote Not Required"),
      // a quote is now required again — reopen the Approved Quotation step. Clearing
      // the skip + statusDone drops PO eligibility until the approval is completed.
      if (indent.quotationApprovalStep?.skipped) {
        indent.quotationApprovalStep = {
          stepNo: 'Step 1.3',
          stepName: 'Approved Quotation 1.03',
          statusDone: null,
          skipped: false,
          skippedReason: '',
          updatedBy: user?._id,
        };
        indent.activityTimeline.push({
          action: 'APPROVE_QUOTATION',
          description: 'Quote required again — Approved Quotation step reopened',
          actorId: user?._id,
        });
      }
    } else {
      // QUOTE_NOT_REQUIRED — skip Step 1.3 (Approved Quotation) entirely and move
      // straight to PO eligibility (or service-pending for internal-service indents).
      // No approveQuotation call is needed for this flow.
      const isService = indent.requestType === INDENT_REQUEST_TYPE.INTERNAL_SERVICE;
      indent.quotationApprovalStep = {
        stepNo: 'Step 1.3',
        stepName: 'Approved Quotation 1.03',
        statusDone: null,
        skipped: true,
        skippedReason: 'Quotation Not Required',
        actualAt,
        updatedBy: user?._id,
        remarks: 'Quotation not required — Approved Quotation step skipped',
      };
      indent.overallStatus = isService
        ? INDENT_OVERALL_STATUS.SERVICE_PENDING
        : INDENT_OVERALL_STATUS.QUOTATION_APPROVED;
      indent.activityTimeline.push({
        action: 'APPROVE_QUOTATION',
        description: isService
          ? 'Quotation marked as Not Required. Approved Quotation step skipped. Ready for service.'
          : 'Quotation marked as Not Required. Approved Quotation step skipped. Ready for Purchase Order.',
        actorId: user?._id,
      });
    }
    indent.$where = { overallStatus: statusWhenRead };
    try {
      return await indent.save();
    } catch (err) {
      if (['DocumentNotFoundError', 'VersionError', 'ParallelSaveError'].includes(err?.name)) {
        throw new AppError(`Indent ${indent.indentNumber || ''} was just updated by someone else — refresh and try again`.replace('  ', ' '), 409);
      }
      throw err;
    }
  },

  // Step 1.3 — Approved Quotation 1.03 (with approved-quotation upload).
  async approveQuotation(id, data, user) {
    const indent = await findOrThrow(id);
    if (indent.approvalStatus !== INDENT_APPROVAL_STATUS.APPROVED) {
      throw new AppError('Quotation can only be approved for an approved indent', 400);
    }
    // A PO was raised (or the service moved on): re-approving would reset the
    // indent to QUOTATION_APPROVED and drop the approved vendors' PO links. A PARTIAL
    // item-wise approval is the exception: it stays open for its remaining items even
    // after POs were raised for the approved ones (those items stay locked below).
    const resuming = !!indent.quotationApprovalStep?.partial && indent.overallStatus === INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED;
    const statusWhenRead = indent.overallStatus;
    if (isDownstreamOfQuotation(indent) && !resuming) {
      throw new AppError(`The quotation for indent ${indent.indentNumber || ''} is already approved and the indent has moved on (${indent.overallStatus})`.replace('  ', ' '), 400);
    }

    // Step 1.3 does not exist when Step 1.2 was "Quote Not Required" — it was
    // auto-skipped and the indent went straight to PO eligibility. Reject any
    // approval / upload here until Step 1.2 is changed back to "Quote Received".
    if (indent.quotationApprovalStep?.skipped
      || indent.quoteComparativeStep?.statusDone === 'QUOTE_NOT_REQUIRED') {
      throw new AppError('Approved Quotation (Step 1.3) was skipped because the quotation is not required. Change Step 1.2 back to "Quote Received" to approve a quotation.', 400);
    }

    // Step 1.2 must be completed first.
    const step12Done = ['YES', 'QUOTE_NOT_REQUIRED'].includes(indent.quoteComparativeStep?.statusDone)
      || [QUOTE_STEP_STATUS.RECEIVED, QUOTE_STEP_STATUS.NOT_REQUIRED].includes(indent.quoteStep?.status);
    if (!step12Done) {
      throw new AppError('Complete Step 1.2 (Receive Quote) before approving the quotation', 400);
    }

    // Step 1.3 carries its status from Step 1.2 — the user is not asked to pick it
    // again. The skip case (Step 1.2 = "Quote Not Required") is already rejected
    // above, so reaching here means Step 1.2 was YES → Step 1.3 is YES. (The
    // frontend no longer sends statusDone; this is derived, not trusted.)
    const statusDone = QUOTATION_APPROVAL_STATUS.YES;

    const upload = data.approvedQuotation || {};
    const approvedVendors = Array.isArray(data.approvedVendors) && data.approvedVendors.length
      ? buildApprovedVendors(data.approvedVendors)
      : [];
    const multiVendor = approvedVendors.length > 0;

    // Item-wise approved quotation uploads — one entry per indent line item.
    const itemApprovedQuotations = Array.isArray(data.itemApprovedQuotations) && data.itemApprovedQuotations.length
      ? buildItemApprovedQuotations(data.itemApprovedQuotations)
      : [];
    // The kept files keep the vendor / rate Step 1.2 recorded for them.
    tagApprovedFilesFromStep12(indent, itemApprovedQuotations);
    const hasItemQuotations = itemApprovedQuotations.length > 0;
    // Aggregate all item-wise files so the legacy approvedQuotationDocuments[]
    // field stays populated for older screens / the PO flow.
    // ── Item-wise progress (approvalProgress.js) ──
    // Each quoted item is decided on its own: APPROVED (YES + vendor), ON_HOLD or
    // PENDING. Rows saved by an earlier submit are kept unless this request names the
    // item; an item already on a PO keeps its approval untouched.
    const itemWise = hasItemQuotations && !multiVendor;
    const itemWiseKeyed = itemWise && itemApprovedQuotations.every((r) => r.itemId);
    const isServiceIndent = indent.requestType === INDENT_REQUEST_TYPE.INTERNAL_SERVICE;
    const lockedIds = new Set();
    let incomingRows = itemApprovedQuotations;
    if (itemWise) {
      incomingRows.forEach((r, i) => {
        if (['ON_HOLD', 'PENDING'].includes(r.statusDone) && !r.itemId) {
          throw new AppError(`Item "${r.itemName || 'item'}": a hold / pending row needs its item`, 400);
        }
        const item = r.itemId ? indent.items.id?.(r.itemId) : null;
        if (!item || item.procurementStatus !== ITEM_PROCUREMENT_STATUS.PO_CREATED) return;
        if (!['YES', 'ON_HOLD', 'PENDING'].includes(r.statusDone)) return;
        const sameVendor = r.statusDone === 'YES' && String(item.vendorId || '') === String(data.itemApprovedQuotations[i]?.vendorId || '');
        if (!sameVendor) {
          throw new AppError(`"${item.itemName}" is already on ${item.poNumber ? `PO ${item.poNumber}` : 'a PO'} — cancel that PO to change or hold it`, 400);
        }
        lockedIds.add(String(item._id));
      });
      const savedRows = (indent.quotationApprovalStep?.itemApprovedQuotations || []).map((r) => (r.toObject ? r.toObject() : r));
      incomingRows = itemApprovedQuotations.filter((r) => !lockedIds.has(String(r.itemId)) || !savedRows.some((s) => String(s.itemId) === String(r.itemId)));
      incomingRows = mergeApprovalRows(savedRows, incomingRows);
    }
    const quotedIds = itemWise ? quotedItemIds(indent, isItemApprovalEffective) : [];
    const progress = approvalProgress(incomingRows, quotedIds);
    // Complete = every quoted item approved. Older clients (rows without item ids) and
    // indents with nothing to approve keep the original all-or-nothing behaviour.
    const complete = !itemWise || !itemWiseKeyed || !quotedIds.length || progress.complete;
    if (!complete && isServiceIndent) {
      throw new AppError('An internal-service indent must be approved in full — select a vendor for every quoted item', 400);
    }
    const itemDocs = (itemWise ? incomingRows.filter((r) => !['ON_HOLD', 'PENDING'].includes(r.statusDone)) : itemApprovedQuotations)
      .flatMap((iq) => iq.approvedQuotationDocuments);

    // Simple multi-file upload: collect all valid documents (fall back to the
    // single legacy upload if only that was sent).
    const documents = (Array.isArray(data.approvedQuotationDocuments) ? data.approvedQuotationDocuments : [])
      .filter((d) => d?.fileUrl)
      .map(cleanFile);
    if (!documents.length && upload.fileUrl) documents.push(cleanFile(upload));

    // The document set mirrored into legacy fields: item-wise files take
    // precedence, else the flat multi-file upload.
    const legacyDocuments = hasItemQuotations ? itemDocs : documents;

    if (statusDone === QUOTATION_APPROVAL_STATUS.YES) {
      if (multiVendor) {
        if (approvedVendors.some((v) => !v.items.length)) {
          throw new AppError('Each approved vendor must have at least one item', 400);
        }
      } else if (hasItemQuotations) {
        // Only items carried YES need a file; QUOTATION_NOT_APPROVED / QUOTE_NOT_REQUIRED optional.
        const missing = itemApprovedQuotations.find((iq) => iq.statusDone === 'YES' && !iq.approvedQuotationDocuments.length);
        if (missing) {
          throw new AppError(`At least one approved quotation file is required for each item marked Yes (missing for "${missing.itemName || 'item'}")`, 400);
        }
      } else if (!documents.length) {
        throw new AppError('At least one approved quotation document is required when status is Yes', 400);
      }
    }
    // Item-wise approval names the vendor each quoted item is approved for; the
    // PO for that item is held to it (itemVendor.js).
    const vendorPicks = hasItemQuotations && !multiVendor
      ? await resolveApprovedVendorPicks(indent, data.itemApprovedQuotations, itemApprovedQuotations, { locked: lockedIds })
      : [];
    // An item put on hold / left pending — or approved with its vendor cleared — gives up the vendor it was approved for (never one already on a PO).
    const vendorClears = itemWise
      ? itemApprovedQuotations
        .filter((r, i) => r.itemId && !lockedIds.has(String(r.itemId))
          && (['ON_HOLD', 'PENDING'].includes(r.statusDone) || (r.statusDone === 'YES' && !data.itemApprovedQuotations[i]?.vendorId)))
        .map((r) => indent.items.id?.(r.itemId))
        .filter((it) => it && it.vendorSource === ITEM_VENDOR_SOURCE.APPROVED_QUOTATION && it.procurementStatus !== ITEM_PROCUREMENT_STATUS.PO_CREATED)
      : [];
    const actualAt = data.actualAt ? new Date(data.actualAt) : new Date();

    // Mirror the first document into the legacy single field so older PO/views
    // keep working. In multi-vendor mode, mirror the first vendor's document.
    const mirrorDoc = multiVendor
      ? (approvedVendors.find((v) => v.approvedQuotationDocument?.fileUrl)?.approvedQuotationDocument || cleanFile())
      : (legacyDocuments[0] || cleanFile());

    const quotationApprovalStep = {
      stepNo: 'Step 1.3',
      stepName: 'Approved Quotation 1.03',
      // A partial item-wise approval is NOT a completed step: no statusDone until every quoted item is approved.
      statusDone: complete ? statusDone : null,
      partial: !complete,
      approvedQuotation: mirrorDoc,
      approvedQuotationDocuments: multiVendor ? [] : legacyDocuments,
      itemApprovedQuotations: itemWise ? incomingRows : itemApprovedQuotations,
      approvedVendors,
      actualAt,
      updatedBy: user?._id,
      remarks: data.remarks || '',
    };
    // Internal-service indents skip the PO/PI/GRN chain — an approved quotation
    // goes straight to SERVICE_PENDING (awaiting the service Incoming QC, Step 1.9).
    const isService = isServiceIndent;
    let overallStatus = statusDone === QUOTATION_APPROVAL_STATUS.YES
      ? (isService ? INDENT_OVERALL_STATUS.SERVICE_PENDING : INDENT_OVERALL_STATUS.QUOTATION_APPROVED)
      : INDENT_OVERALL_STATUS.QUOTATION_NOT_APPROVED;
    if (itemWise && itemWiseKeyed && !isService) {
      // Material, item-wise: the indent follows its approved items. Approved + "Quote Not
      // Required" items are PO-eligible; the status rolls up their PO progress and is never
      // PO_READY while Step 1.3 still owes an item a decision. Nothing approved yet → still waiting.
      const nrIds = (indent.quoteComparativeStep?.itemQuotations || [])
        .filter((q) => q.statusDone === 'QUOTE_NOT_REQUIRED' && q.itemId).map((q) => String(q.itemId));
      const eligible = new Set([...progress.approved, ...nrIds.filter((id) => {
        const it = indent.items.id?.(id);
        return it && isItemApprovalEffective(indent, it);
      })]);
      const poed = [...eligible].filter((id) => indent.items.id?.(id)?.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED).length;
      overallStatus = eligible.size
        // Items still held at Step 1.2 keep the indent from PO_READY, like a partial Step 1.3.
        ? statusAfterApproval({ partial: !complete || heldQuoteItemIds(indent).size > 0, approvedItemCount: eligible.size, poedItemCount: poed })
        : INDENT_OVERALL_STATUS.QUOTE_RECEIVED;
    }

    // Timeline: how many Step 1.2 quotations were kept (approved) vs removed
    // (rejected). Step 1.3 reuses Step 1.2's files, so the difference is the
    // rejected count.
    const step12 = indent.quoteComparativeStep;
    const step12DocCount = (step12?.itemQuotations || []).reduce((n, iq) => n + (iq.quotationDocuments?.length || 0), 0)
      || (step12?.quotationDocuments?.length || 0);
    const approvedDocCount = multiVendor
      ? approvedVendors.filter((v) => v.approvedQuotationDocument?.fileUrl).length
      : legacyDocuments.length;
    const rejectedDocCount = Math.max(0, step12DocCount - approvedDocCount);
    const vendorNote = vendorPicks.length
      ? ` · approved vendor: ${[...new Set(vendorPicks.map((p) => p.vendorName))].join(', ')}`
      : '';
    const timelineDesc = multiVendor
      ? `Step 1.3 — ${approvedVendors.length} approved vendor(s)`
      : (itemWise && itemWiseKeyed && !complete)
        ? `Step 1.3 (partial) — ${progress.approved.length} approved, ${progress.onHold.length} on hold, ${progress.pending.length} pending${vendorNote}`
        : `Step 1.3 — ${approvedDocCount} quotation(s) approved (reused from Step 1.2)${rejectedDocCount ? `, ${rejectedDocCount} rejected` : ''}${vendorNote}`;

    // Approved vendor onto each quoted item, in the same update as the approval.
    const now = new Date();
    const vendorSet = {};
    const arrayFilters = [];
    vendorPicks.forEach((p, k) => {
      Object.assign(vendorSet, {
        [`items.$[v${k}].vendorId`]: p.vendorId,
        [`items.$[v${k}].vendorName`]: p.vendorName,
        [`items.$[v${k}].vendorSource`]: ITEM_VENDOR_SOURCE.APPROVED_QUOTATION,
        [`items.$[v${k}].vendorSelectedAt`]: now,
        [`items.$[v${k}].vendorSelectedById`]: user?._id || null,
      });
      arrayFilters.push({ [`v${k}._id`]: p.item._id });
    });
    vendorClears.forEach((it, k) => {
      Object.assign(vendorSet, {
        [`items.$[c${k}].vendorId`]: null,
        [`items.$[c${k}].vendorName`]: '',
        [`items.$[c${k}].vendorSource`]: '',
        [`items.$[c${k}].vendorSelectedAt`]: null,
        [`items.$[c${k}].vendorSelectedById`]: null,
      });
      arrayFilters.push({ [`c${k}._id`]: it._id });
    });

    // Use $set so the whole sub-document is replaced at the DB level. This
    // overwrites any legacy shape (older docs stored `approvedQuotation` as a
    // String) instead of merging onto it, which would throw a cast error.
    // Conditional on the state checked above, so a PO created in the meantime
    // is never overwritten.
    const updated = await PurchaseIndent.findOneAndUpdate(
      { _id: id, isDeleted: { $ne: true }, overallStatus: statusWhenRead },
      {
        $set: { quotationApprovalStep, overallStatus, updatedBy: user?._id, ...vendorSet },
        $push: {
          activityTimeline: {
            action: 'APPROVE_QUOTATION',
            description: timelineDesc,
            actorId: user?._id,
            timestamp: new Date(),
          },
        },
      },
      { new: true, runValidators: true, ...(arrayFilters.length ? { arrayFilters } : {}) },
    );
    if (!updated) throw new AppError(`Indent ${indent.indentNumber || ''} was just updated by someone else — refresh and try again`.replace('  ', ' '), 409);
    return updated;
  },

  /**
   * Take back Step 1.2 or Step 1.3 — the last step of a cascade delete
   * (cascade-delete/), which has already removed every PO / service QC that
   * rested on it. 1.3: the approval, its approved vendors and the vendor it set
   * on each item go; the indent waits at Step 1.3 again with its 1.2 quotes
   * kept. 1.2: both quotation steps and every item vendor pick go; the indent
   * waits at Step 1.2 (its stamped planned date is kept). Item PO links are
   * cleared either way. Refused while a live PO / service QC still uses it.
   */
  async resetQuotationStep(id, fmsStep, user, { reason } = {}) {
    const indent = await findOrThrow(id);
    const isStep12 = fmsStep === 'QUOTE_COMPARATIVE';
    const label = `${isStep12 ? 'Receive Quote & Make Comparative (Step 1.2)' : 'Quotation Approval (Step 1.3)'} of indent ${indent.indentNumber || ''}`.trim();
    if (!quotationStepDone(indent, fmsStep)) throw new AppError(`${label} has not been done — there is nothing to delete`, 400);
    const why = deleteReason(reason, label);
    assertNothingAfter(label, await laterStepsOf.indent(indent._id));

    const statusWhenRead = indent.overallStatus;
    // Recycle Bin: what this reset clears, to put back on Restore.
    const before = indent.toObject();
    const saved = {
      overallStatus: before.overallStatus, items: before.items,
      quoteStep: before.quoteStep, quoteComparativeStep: before.quoteComparativeStep, quotationApprovalStep: before.quotationApprovalStep,
    };
    const clearVendor = isStep12
      ? [ITEM_VENDOR_SOURCE.APPROVED_QUOTATION, ITEM_VENDOR_SOURCE.PO_PREPARATION]
      : [ITEM_VENDOR_SOURCE.APPROVED_QUOTATION];
    (indent.items || []).forEach((it) => {
      if (it.poId || it.procurementStatus !== ITEM_PROCUREMENT_STATUS.PENDING) {
        it.procurementStatus = ITEM_PROCUREMENT_STATUS.PENDING;
        it.poId = null;
        it.poNumber = '';
      }
      if (clearVendor.includes(it.vendorSource)) {
        it.vendorId = null;
        it.vendorName = '';
        it.vendorSource = '';
        it.vendorSelectedAt = null;
        it.vendorSelectedById = null;
        it.vendorFromPoId = null;
      }
    });
    indent.quotationApprovalStep = {
      stepNo: 'Step 1.3', stepName: 'Approved Quotation 1.03', statusDone: null, skipped: false, skippedReason: '', updatedBy: user?._id,
    };
    if (isStep12) {
      indent.quoteComparativeStep = { stepNo: 'Step 1.2', stepName: 'Receive Quote & Make Comparative 1.02', statusDone: null, updatedBy: user?._id };
      indent.quoteStep = {
        plannedAt: indent.quoteStep?.plannedAt || null, actualAt: null, status: QUOTE_STEP_STATUS.PENDING, quotationUploaded: false, formLink: '', timeDelay: '',
      };
    }
    indent.overallStatus = isStep12 ? INDENT_OVERALL_STATUS.QUOTE_PENDING : INDENT_OVERALL_STATUS.QUOTE_RECEIVED;
    indent.updatedBy = user?._id;
    indent.activityTimeline.push({
      action: isStep12 ? 'DELETE_QUOTE_COMPARATIVE' : 'DELETE_QUOTATION_APPROVAL',
      description: `${isStep12 ? 'Step 1.2 Receive Quote & Make Comparative' : 'Step 1.3 Quotation Approval'} deleted — indent back at ${isStep12 ? 'Step 1.2' : 'Step 1.3'}. Reason: ${why}`,
      actorId: user?._id,
    });
    indent.$where = { overallStatus: statusWhenRead };
    try {
      const done = await indent.save();
      await recycleBinService.record('quotationStep', {
        recordId: indent._id,
        title: `${isStep12 ? 'Step 1.2 Quote & Comparative' : 'Step 1.3 Quotation Approval'} · ${indent.indentNumber || 'indent'}`,
        subtitle: [indent.department, `${(indent.items || []).length} item(s)`].filter(Boolean).join(' · '),
        keywords: [indent.indentNumber, (indent.items || []).map((it) => [it.itemName, it.skuCode])],
        reason: why,
        actor: user,
        plan: {
          steps: [{ kind: 'set', model: PurchaseIndent.modelName, ids: [indent._id], set: {}, optional: true }],
          after: [{ hook: 'indent.restoreQuotationStep', args: { indentId: indent._id, statusAfter: indent.overallStatus, saved } }],
          afterCommit: [{ hook: 'procurement.fmsResync', args: {} }],
        },
      });
      return done;
    } catch (err) {
      if (['DocumentNotFoundError', 'VersionError', 'ParallelSaveError'].includes(err?.name)) {
        throw new AppError(`Indent ${indent.indentNumber || ''} was just updated by someone else — refresh and try again`.replace('  ', ' '), 409);
      }
      throw err;
    }
  },
};

// Recycle Bin → put a deleted Step 1.2 / 1.3 back on its indent, if the indent has not moved on since.
registerRestoreHook('indent.restoreQuotationStep', async ({ indentId, statusAfter, saved }, { session, actor }) => {
  const q = PurchaseIndent.findOne({ _id: indentId, isDeleted: { $ne: true } });
  if (session) q.session(session);
  const indent = await q;
  if (!indent) throw new AppError("Can't restore — the indent no longer exists.", 409);
  if (indent.overallStatus !== statusAfter) {
    throw new AppError(`Can't restore — indent ${indent.indentNumber || ''} has moved on since (it is now ${indent.overallStatus}).`.replace('  ', ' '), 409);
  }
  indent.set(saved);
  indent.activityTimeline.push({ action: 'RESTORE', description: 'Quotation step restored from the Recycle Bin', actorId: actor?.id || null });
  await (session ? indent.save({ session }) : indent.save());
});
