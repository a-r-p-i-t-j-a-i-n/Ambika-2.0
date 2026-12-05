import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import VendorPurchaseOrder, {
  PO_APPROVAL_STATUS,
  PO_RELEASE_STATUS,
  PO_STATUS,
  PO_FOLLOWUP_STATUS,
  PO_PI_STATUS,
  PO_ADVANCE_PAYMENT_STATUS,
} from './purchaseOrder.model.js';
import GoodsReceiptNote from '../grn/grn.model.js';
import PurchaseIndent, { INDENT_OVERALL_STATUS, ITEM_PROCUREMENT_STATUS, buildItemDisplayNumber, isItemApprovalEffective } from '../indent/indent.model.js';
import {
  ITEM_VENDOR_SOURCE, ITEM_VENDOR_STATE, QUOTATION_PATH,
  itemVendorState, itemVendorLocked, poVendorProblems, poPickedVendorProblems, fixedVendorIds, usesApprovedVendorList,
  quotedVendorsOf, keptVendorsOf, isJslVendorName,
} from '../indent/itemVendor.js';
import { previousVendorsForItems } from '../indent/itemVendorHistory.js';
import { heldQuoteItemIds } from '../indent/quotationSteps.js';
import { piRequiredChangeBlock } from './poPiRequired.js';
import { releaseDraftsById, applyReleaseDraft, messageToHtml } from './poReleaseEmailDraft.js';
import { lineIndentProblems, submitQuantityProblems } from './poLines.js';
import Party from '../../clients/party.model.js';
import Vendor from '../../vendors/vendor.model.js';
import { ApiFeatures } from '../../../utils/apiFeatures.js';
import { AppError } from '../../../utils/apiResponse.js';
import { generateVendorPoNumber, generateVendorPoDraftNumber } from '../../../utils/docNumberGenerator.js';
import { assertPurchasable, assertPurchaseUnits } from '../purchase-item-guard.js';
import { pricingHistoryService } from '../../vendors/pricingHistory.service.js';
import { inventoryService } from '../../inventory/inventory.service.js';
import { s3Enabled, buildKey, uploadBuffer } from '../../../common/uploads/s3.service.js';
import { emailService } from '../../../services/email.service.js';
import { logger } from '../../../utils/logger.js';
import { laterStepsOf, assertNothingAfter, deleteReason } from '../laterSteps.js';
import env from '../../../config/env.js';
import { loadPdfCompany, loadPoTermsDefaults } from '../../pricing/company-pdf-assets.js';
import { resolvePoTerms, defaultPoTerms, normalizePoTerms, pdfSafePoTerms, poTermsFormat } from './poTerms.js';
import { resolvePoDelivery } from './poLeadTime.js';
import {
  PO_SUBMISSION_STATUS, SUBMITTED_FILTER, NOT_SUBMITTED_FILTER, NOT_SUBMITTED_APPROVE_MESSAGE,
  submissionFieldsFor, createdNote, isPoSubmitted,
} from './poSubmission.js';
import {
  poApprovalBlock, canApprovePos, makerCheckApplies, PO_APPROVE_FORBIDDEN, NEW_VENDOR_APPROVE_FORBIDDEN, PO_APPROVAL_STEP,
} from './poApproval.js';
import { isStepDoer } from '../../fms-doers/fmsStepDoer.js';
import { computeEffectivePermissions } from '../../../middleware/permission.middleware.js';
import { rateChangeService } from '../rate-change/rateChange.service.js';
import { evaluateNewVendor, newVendorStamp, poNeedsNewVendorApproval } from '../approvers/newVendorRule.js';
import { isDesignatedApprover } from '../approvers/purchaseApprovers.js';
import { newVendorPoApprovalService, poApprovalRefKey } from '../approvers/newVendorPoApproval.js';
import { notificationsService } from '../../notifications/notification.service.js';
import mongoose from 'mongoose';
import { registerRestoreHook, binPlan } from '../../recycle-bin/recycleBin.restore.js';
import { binDeleted, indentLinksOf, relinkIndentToPo, asUser, refuse, inr } from '../recycleBin.js';

const SERVER_BASE = (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');

// Indent states that allow PO creation. PO_READY covers re-creation after a
// cancelled PO (the indent was already moved forward).
const PO_CREATABLE_INDENT_STATES = [
  INDENT_OVERALL_STATUS.QUOTATION_APPROVED,
  INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED, // still has un-POed approved vendors
  INDENT_OVERALL_STATUS.PO_READY,
];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Extract the day count from a free-text lead time like "7 days" / "10". */
export const parseLeadDays = (leadTime) => {
  const m = String(leadTime || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
};

const JSL_GST_RATE = 18; // JSL POs are GST @ 18%

/** Server-authoritative line + total computation, branched by PO format. */
const computeLines = (items = [], format = 'OTHER') => {
  const lines = (items || []).map((it) => {
    const quantity = Number(it.quantity) || 0;
    const receivedQty = Number(it.receivedQty) || 0;

    if (format === 'JSL') {
      // JSL pricing: finalPrice = baseRate − upfront − bonanza; value = qty × finalPrice.
      const baseRate = Number(it.baseRate) || 0;
      const upfrontDiscount = Number(it.upfrontDiscount) || 0;
      const bonanzaDiscount = Number(it.bonanzaDiscount) || 0;
      const finalPrice = round2(baseRate - upfrontDiscount - bonanzaDiscount);
      const value = round2(quantity * finalPrice);
      const taxAmount = round2(value * JSL_GST_RATE / 100);
      const grade = (it.grade || '').trim();
      const width = (it.width || '').trim();
      const finish = (it.finish || '').trim();
      const description = [grade, width, finish].filter(Boolean).join(' ') || (it.itemName || 'JSL Item');
      return {
        // per-line source indent (multi-indent PO)
        indentId: it.indentId || undefined, indentNumber: it.indentNumber || '',
        indentItemId: it.indentItemId || undefined,
        indentItemDisplayNumber: it.indentItemDisplayNumber || '',
        // canonical fields (keep GRN/inventory working: rate=finalPrice, taxable=value)
        itemName: description,
        // real item description (from the indent), kept separate from the Grade
        // Width Finish label above so GRN can show the correct Item Description.
        itemDescription: (it.itemName || '').trim(),
        skuCode: it.skuCode || '', skuId: it.skuId || undefined,
        quantity, unit: it.unit || 'Kgs', rate: finalPrice, gstRate: JSL_GST_RATE,
        taxableAmount: value, taxAmount, totalAmount: round2(value + taxAmount),
        // JSL-specific
        grade, width, finish, baseRate, upfrontDiscount, bonanzaDiscount, finalPrice, value,
        receivedQty, pendingQty: Math.max(0, round2(quantity - receivedQty)),
      };
    }

    const rate = Number(it.rate) || 0;
    const gstRate = Number(it.gstRate) || 0;
    const taxableAmount = round2(quantity * rate);
    const taxAmount = round2(taxableAmount * gstRate / 100);
    return {
      indentId: it.indentId || undefined, indentNumber: it.indentNumber || '',
      indentItemId: it.indentItemId || undefined,
      indentItemDisplayNumber: it.indentItemDisplayNumber || '',
      itemName: it.itemName,
      skuCode: it.skuCode || '',
      skuId: it.skuId || undefined,
      hsn: it.hsn || '',
      quantity, unit: it.unit || 'Pcs', rate, gstRate,
      rateSource: it.rateSource || '',
      taxableAmount, taxAmount,
      totalAmount: round2(taxableAmount + taxAmount),
      receivedQty,
      pendingQty: Math.max(0, round2(quantity - receivedQty)),
    };
  });
  const totalTaxableValue = round2(lines.reduce((s, l) => s + l.taxableAmount, 0));
  const totalGSTAmount = round2(lines.reduce((s, l) => s + l.taxAmount, 0));
  return { lines, totals: { totalTaxableValue, totalGSTAmount, grandTotal: round2(totalTaxableValue + totalGSTAmount) } };
};

/** Snapshot vendor fields from the Vendor/Party master, keeping any explicit overrides. */
const vendorSnapshot = (party, data = {}) => ({
  vendorName:    data.vendorName    || party?.name || '',
  vendorGST:     data.vendorGST     || party?.gstNo || '',
  vendorPAN:     data.vendorPAN     || party?.panNo || '',
  vendorAddress: data.vendorAddress || party?.location || party?.address || '',
  vendorEmail:   data.vendorEmail   || party?.email || '',
  vendorPhone:   data.vendorPhone   || party?.phone || '',
  creditPeriod:  data.creditPeriod ?? party?.creditPeriodDays ?? 0,
});

/**
 * Resolve a PO vendor from the Vendor master first, then fall back to the legacy
 * Party master — so new POs use Vendor records while existing Party-based POs
 * (and the multi-vendor approved-quotation flow, which uses Party ids) keep working.
 */
const resolveVendor = async (vendorId) => {
  let doc = await Vendor.findOne({ _id: vendorId, isDeleted: { $ne: true } }).lean();
  if (!doc) doc = await Party.findOne({ _id: vendorId, isDeleted: { $ne: true } }).lean();
  return doc;
};

/**
 * Resolve To/CC/BCC for a PO release email — prefers the Vendor/Party master's
 * routing lists (toEmails/ccEmails/bccEmails), falling back to the PO's
 * snapshotted vendorEmail when the vendor has none configured. `extraCc`/
 * `extraBcc` (e.g. from a bulk-release request) are merged in and deduped.
 */
const resolvePoEmailRecipients = async (po, { extraCc = [], extraBcc = [] } = {}) => {
  const vendor = await resolveVendor(po.vendorId).catch(() => null);
  const dedupe = (list) => [...new Set((list || []).filter(Boolean).map((e) => String(e).trim().toLowerCase()))];
  const to = dedupe(vendor?.toEmails?.length ? vendor.toEmails : (po.vendorEmail ? [po.vendorEmail] : []));
  const cc = dedupe([...(vendor?.ccEmails || []), ...extraCc]);
  const bcc = dedupe([...(vendor?.bccEmails || []), ...extraBcc]);
  return { to, cc, bcc };
};

// Subject line for a PO release email — shared by the actual send and the
// release-preview endpoint so the preview always matches what gets sent.
const buildPoEmailSubject = (po) => `Purchase Order ${po.poNumber} — ${env.COMPANY_NAME || 'Ambika Global'}`;

// Branded HTML email body for a PO release — mirrors the style used by the
// dispatch-schedule / invoice emails elsewhere in the app.
const buildPoEmailHtml = (po, message) => {
  const bodyHtml = message
    ? messageToHtml(message)
    : `<p>Dear ${po.vendorName || 'Vendor'},</p><p>Please find attached Purchase Order <b>${po.poNumber}</b> for your reference and processing.</p>`;
  const docChip = po.poPdfFileName
    ? `<tr><td style="padding:14px 24px 4px;font:600 13px Arial,Helvetica,sans-serif;color:#334155;">Attached documents</td></tr>`
      + `<tr><td style="padding:0 24px 18px;">`
      + `<span style="display:inline-block;margin:4px 6px 0 0;padding:5px 11px;border:1px solid #e2e8f0;border-radius:6px;background:#f8fafc;font:600 12px Arial,Helvetica,sans-serif;color:#0f172a;">📎 ${po.poPdfFileName}</span>`
      + `</td></tr>`
    : '';
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 0;">
      <tr><td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr><td style="background:#0f172a;padding:20px 24px;">
            <span style="font:700 18px Arial,Helvetica,sans-serif;color:#ffffff;letter-spacing:.3px;">${env.COMPANY_NAME || 'M/s AMBIKA GLOBAL'}</span>
          </td></tr>
          <tr><td style="padding:24px;font:400 14px/1.6 Arial,Helvetica,sans-serif;color:#1e293b;">${bodyHtml}</td></tr>
          ${docChip ? `<tr><td><div style="border-top:1px solid #eef2f6;"></div></td></tr>${docChip}` : ''}
          <tr><td style="background:#f8fafc;border-top:1px solid #eef2f6;padding:16px 24px;font:400 12px Arial,Helvetica,sans-serif;color:#94a3b8;">
            This is a system-generated email from ${env.COMPANY_NAME || 'Ambika Global'}. Please do not reply to this message.
          </td></tr>
        </table>
      </td></tr>
    </table>`;
};

/**
 * Send the PO release email to the vendor. Throws on failure (no recipient,
 * or the mail relay rejects) — callers decide whether that's fatal for their
 * flow (single release: non-fatal; bulk release: fails just that one PO).
 * Requires po.poPdfUrl to already be set for the PDF to ride along as a real
 * attachment (falls back to a plain email with no attachment otherwise).
 */
const sendReleaseEmail = async (po, { message, extraCc = [], extraBcc = [] } = {}) => {
  const { to, cc, bcc } = await resolvePoEmailRecipients(po, { extraCc, extraBcc });
  if (!to.length) throw new AppError('Vendor has no email address on file', 400);
  const attachments = po.poPdfUrl
    ? await emailService.resolveStoredAttachments([{ filename: po.poPdfFileName || `${po.poNumber}.pdf`, url: po.poPdfUrl }])
    : [];
  await emailService.sendEmail({
    to: to.join(', '),
    cc: cc.length ? cc.join(', ') : undefined,
    bcc: bcc.length ? bcc.join(', ') : undefined,
    subject: buildPoEmailSubject(po),
    html: buildPoEmailHtml(po, message),
    attachments,
  });
  return { to, cc, bcc };
};

/**
 * Set of indent line-item _ids (as strings) that are APPROVED for PO creation.
 * Caller must have already confirmed the indent is in a PO-creatable state.
 *  - Per-item approvals present (Step 1.3 itemApprovedQuotations) → YES (approved)
 *    and QUOTE_NOT_REQUIRED (carried from Step 1.2 — no quote to approve) rows.
 *    QUOTATION_NOT_APPROVED (rejected) and unlisted (pending) items are excluded.
 *  - No per-item rows (whole-indent approval / Quote-Not-Required skip / legacy) → all items.
 */
const approvedItemIdSet = (indent) => {
  const iaq = indent.quotationApprovalStep?.itemApprovedQuotations || [];
  // Items Step 1.2 marked "Quote Not Required" are PO-eligible without a Step 1.3
  // approval (there is no quotation to approve).
  const notRequiredIds = (indent.quoteComparativeStep?.itemQuotations || [])
    .filter((q) => q.statusDone === 'QUOTE_NOT_REQUIRED' && q.itemId)
    .map((q) => String(q.itemId));
  let set;
  // A Step 1.3 that is open for its quoted items (partial) with no decision saved yet approves NO quoted item —
  // only the "Quote Not Required" ones (added below) are PO-eligible then.
  if (iaq.length || indent.quotationApprovalStep?.partial) {
    set = new Set(
      iaq.filter((q) => ['YES', 'QUOTE_NOT_REQUIRED'].includes(q.statusDone) && q.itemId).map((q) => String(q.itemId)),
    );
    // Safety net for older records: include Step 1.2 not-required items even if
    // they were never carried into the Step 1.3 rows.
    notRequiredIds.forEach((id) => set.add(id));
  } else {
    set = new Set((indent.items || []).map((it) => String(it._id)));
  }
  // Item-level rejection at indent approval (Step 1.1) always wins — a rejected
  // item never reaches PO eligibility regardless of Step 1.2/1.3 state.
  const step1Approved = new Set(
    (indent.items || []).filter((it) => isItemApprovalEffective(indent, it)).map((it) => String(it._id)),
  );
  // An item held at Step 1.2 (unticked in Receive Quote) has not been through it
  // yet — never PO-eligible until the doer resumes it.
  const held = heldQuoteItemIds(indent);
  return new Set([...set].filter((id) => step1Approved.has(id) && !held.has(id)));
};

/**
 * Indent line-items already committed to an active (non-cancelled) PO. Returns both
 * the set of indent-item ids and skuCodes — the skuCode set covers legacy POs whose
 * lines predate `indentItemId`.
 */
const activePoedItemIds = async (indentId, { excludePoId, session } = {}) => {
  const pos = await VendorPurchaseOrder.find({
    $or: [{ indentId }, { indentIds: indentId }],
    isDeleted: { $ne: true },
    poStatus: { $ne: PO_STATUS.CANCELLED },
    ...(excludePoId ? { _id: { $ne: excludePoId } } : {}),
  }).select('poNumber draftNumber items.indentItemId items.skuCode').session(session || null).lean();
  const ids = new Map();   // indentItemId(string) → poNumber (or draftNumber pre-approval)
  const skus = new Map();  // skuCode(upper) → poNumber  (legacy fallback)
  for (const po of pos) {
    // A draft PO still occupies the item — poNumber isn't assigned yet, so fall
    // back to draftNumber (both are non-empty strings; either keeps the map
    // entry truthy for the "already on an active PO" exclusion check below).
    const ref = po.poNumber || po.draftNumber || 'DRAFT';
    for (const it of po.items || []) {
      if (it.indentItemId) ids.set(String(it.indentItemId), ref);
      else if (it.skuCode) skus.set(String(it.skuCode).toUpperCase(), ref);
    }
  }
  return { ids, skus };
};

/**
 * activePoedItemIds for many indents in ONE query (the approved-items list ran
 * one query per indent, which made the New PO item picker slow). Same result per
 * indent: every line of each active PO that names the indent (indentId or
 * indentIds). Returns Map(indentId string → { ids, skus }).
 */
const activePoedItemIdsByIndent = async (indentIds) => {
  const byIndent = new Map(indentIds.map((id) => [String(id), { ids: new Map(), skus: new Map() }]));
  if (!indentIds.length) return byIndent;
  const pos = await VendorPurchaseOrder.find({
    $or: [{ indentId: { $in: indentIds } }, { indentIds: { $in: indentIds } }],
    isDeleted: { $ne: true },
    poStatus: { $ne: PO_STATUS.CANCELLED },
  }).select('poNumber draftNumber indentId indentIds items.indentItemId items.skuCode').lean();
  for (const po of pos) {
    const ref = po.poNumber || po.draftNumber || 'DRAFT';
    const owners = new Set([po.indentId, ...(po.indentIds || [])].filter(Boolean).map(String));
    for (const owner of owners) {
      const maps = byIndent.get(owner);
      if (!maps) continue;
      for (const it of po.items || []) {
        if (it.indentItemId) maps.ids.set(String(it.indentItemId), ref);
        else if (it.skuCode) maps.skus.set(String(it.skuCode).toUpperCase(), ref);
      }
    }
  }
  return byIndent;
};

/** Item display reference (Ind-50.1/26-27) for an indent item. */
const itemRefOf = (indent, item) => {
  const i = (indent.items || []).findIndex((it) => String(it._id) === String(item._id));
  return buildItemDisplayNumber(indent.indentNumber, Number(item.itemLineNo) || (i + 1));
};

/**
 * Refuse a PO whose vendor cannot supply its indent items (itemVendor.js):
 *  - an item whose vendor was approved WITH its quotation (Step 1.3) is LOCKED to that vendor;
 *  - every other item — no vendor chosen yet, or a Quote Required = No preselection — takes the vendor
 *    the user chose on the PO, which must be an ACTIVE Vendor Master vendor. It is never limited to quoted
 *    or previous vendors: "Select Previous Vendor" and "Add New Vendor" are both just a choice of vendor.
 * Indents approved per vendor (Step 1.3 approvedVendors[]) are held to that list instead. Lines are matched
 * to indent items by indentItemId, falling back to skuCode for older payloads. `indents` are the PO's
 * source indents (mongoose docs or lean).
 */
const assertPoVendor = async (indents, lines, vendorId, opts = {}) => {
  // `opts.checkEligibility` (default true) — check the vendor chosen for the open items is an active Vendor
  // Master vendor (off when a draft edit leaves its saved vendor alone). Same rule for JSL and OTHER POs.
  // `opts.poFormatType` 'JSL' also holds the PO to its fixed vendor (Jindal).
  // `opts.ownPoId` — items whose vendor was written by THIS PO (vendorFromPoId) count as open again,
  // so a draft's own vendor can still be changed.
  const { checkEligibility = true, ownPoId = null, poFormatType = 'OTHER' } = opts;
  const reopened = (item) => {
    if (!ownPoId || !item?.vendorFromPoId || String(item.vendorFromPoId) !== String(ownPoId)) return item;
    const plain = item.toObject ? item.toObject() : { ...item };
    return { ...plain, vendorId: null, vendorName: '', vendorSource: '' };
  };
  const indentById = new Map(indents.map((i) => [String(i._id), i]));
  const single = indents.length === 1 ? indents[0] : null;
  const entries = [];
  const listChecked = new Set();
  const problems = [];
  for (const line of lines) {
    const indent = indentById.get(String(line.indentId || '')) || single;
    if (!indent) continue;
    if (usesApprovedVendorList(indent)) {
      if (listChecked.has(String(indent._id))) continue;
      listChecked.add(String(indent._id));
      const avs = indent.quotationApprovalStep.approvedVendors;
      if (!avs.some((av) => String(av.vendorId) === String(vendorId))) {
        problems.push(`${indent.indentNumber}: the PO vendor must be one of the vendors approved at Step 1.3 (${avs.map((av) => av.vendorName).filter(Boolean).join(', ')})`);
      }
      continue;
    }
    const item = line.indentItemId
      ? (indent.items || []).find((it) => String(it._id) === String(line.indentItemId))
      : (indent.items || []).find((it) => line.skuCode && String(it.skuCode || '').toUpperCase() === String(line.skuCode).toUpperCase());
    if (item) entries.push({ indent, item: reopened(item), ref: itemRefOf(indent, item) });
  }
  const ids = fixedVendorIds(entries);
  const fixed = ids.length
    ? await Vendor.find({ _id: { $in: ids } }).select('name isActive isDeleted').lean()
    : [];
  problems.push(...poVendorProblems(entries, vendorId, new Map(fixed.map((v) => [String(v._id), v]))));
  // The vendor chosen for the items that are not locked: any active Vendor Master vendor. (A legacy Party id
  // is not a Vendor Master vendor, so it is refused here exactly as before.)
  const open = checkEligibility ? entries.filter((e) => !itemVendorLocked(e.indent, e.item)) : [];
  let vendor = null;
  if (open.length || poFormatType === 'JSL') vendor = await Vendor.findOne({ _id: vendorId }).select('name isActive isDeleted').lean();
  if (poFormatType === 'JSL' && !isJslVendorName(vendor?.name)) {
    problems.push(`A JSL purchase order is always raised on Jindal Stainless Ltd — "${vendor?.name || 'this vendor'}" cannot be the vendor of a JSL PO. Use the Other format`);
  }
  problems.push(...poPickedVendorProblems(open, vendor));
  if (problems.length) throw new AppError(problems.join('; '), 400);
};

/** Recompute an indent's overall status from its per-item procurement status. */
const rollupIndentStatus = (indent) => {
  const approved = approvedItemIdSet(indent);
  if (!approved.size) return; // nothing approved yet — leave status as-is
  const items = (indent.items || []).filter((it) => approved.has(String(it._id)));
  const poed = items.filter((it) => it.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED).length;
  // Never PO_READY while items still wait at Step 1.2 (held) or Step 1.3 (partial).
  const owed = !!indent.quotationApprovalStep?.partial || heldQuoteItemIds(indent).size > 0;
  if (poed === 0) indent.overallStatus = INDENT_OVERALL_STATUS.QUOTATION_APPROVED;
  else if (poed === items.length && !owed) indent.overallStatus = INDENT_OVERALL_STATUS.PO_READY;
  else indent.overallStatus = INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED;
};

/**
 * Link a freshly-created PO back to one of its source indents and recompute that
 * indent's overall status.
 *  - Multi-vendor indents (Step 1.3 approvedVendors): stamp poId/poNumber on the
 *    matching approved vendor. The indent becomes PO_READY when every approved
 *    vendor is POed, else PARTIAL_PO_CREATED.
 *  - Item-level indents (no approvedVendors): stamp procurementStatus/poId/poNumber on
 *    the covered indent items and roll the overall status up from the item statuses.
 * Mutates and saves the passed mongoose indent document, inside the caller's
 * transaction when `session` is given. Throws when the PO could not be linked
 * (the approved vendor or an indent item is already taken by another PO), so
 * the PO creation that called it fails as a whole.
 * `refNumber` is the PO's current reference (draftNumber at creation time —
 * poNumber isn't assigned until approval; see syncIndentPoNumber below, which
 * re-stamps the final poNumber once it exists).
 */
const linkIndentToPo = async (indent, vendorId, po, refNumber, user, session = null) => {
  const approvedVendors = indent.quotationApprovalStep?.approvedVendors || [];
  if (approvedVendors.length) {
    approvedVendors.forEach((av) => {
      if (String(av.vendorId) === String(vendorId) && !av.poId) {
        av.poId = po._id;
        av.poNumber = refNumber;
      }
    });
    if (!approvedVendors.some((av) => String(av.poId) === String(po._id))) {
      throw new AppError(`Indent ${indent.indentNumber} already has a PO for this vendor — refresh and try again`, 409);
    }
    const allLinked = approvedVendors.every((av) => !!av.poId);
    indent.overallStatus = allLinked
      ? INDENT_OVERALL_STATUS.PO_READY
      : INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED;
  } else {
    // Item-level: stamp every indent item this PO covers (by indentItemId, with a
    // skuCode fallback for any line that lacks one), then roll the status up.
    const poItemIds = new Set((po.items || []).filter((l) => l.indentItemId).map((l) => String(l.indentItemId)));
    const poItemSkus = new Set((po.items || []).filter((l) => !l.indentItemId && l.skuCode).map((l) => String(l.skuCode).toUpperCase()));
    (indent.items || []).forEach((it) => {
      const hit = poItemIds.has(String(it._id)) || (poItemSkus.size && poItemSkus.has(String(it.skuCode || '').toUpperCase()));
      if (hit && it.procurementStatus !== ITEM_PROCUREMENT_STATUS.PO_CREATED) {
        // An item with no vendor fixed yet takes the vendor this PO was raised on, so later screens
        // (Indent detail, Pending for PO after a cancel) show it. A vendor approved with the quotation is
        // never touched, nor is a Quote Required = No preselection the PO keeps. A preselection the user
        // CHANGED on the PO (a different vendor) gives way to the PO's vendor, and the change is audited.
        // Every write is tagged with the PO so cancelling / deleting that PO gives the item its open vendor back.
        const vs = itemVendorState(indent, it);
        const changedPreselection = vs.state === ITEM_VENDOR_STATE.SET && !itemVendorLocked(indent, it)
          && !!vendorId && String(vs.vendorId) !== String(vendorId);
        if ((vs.state !== ITEM_VENDOR_STATE.SET || changedPreselection) && vendorId) {
          if (changedPreselection) {
            indent.activityTimeline.push({
              action: 'ITEM_VENDOR',
              description: `${itemRefOf(indent, it)}: vendor changed from ${vs.vendorName} to ${po.vendorName || 'the PO vendor'} on PO ${refNumber} (quotation not required)`,
              actorId: user?._id,
            });
          }
          it.vendorId = vendorId;
          it.vendorName = po.vendorName || '';
          it.vendorSource = vs.path === QUOTATION_PATH.REQUIRED ? ITEM_VENDOR_SOURCE.APPROVED_QUOTATION : ITEM_VENDOR_SOURCE.PO_PREPARATION;
          it.vendorSelectedAt = new Date();
          it.vendorSelectedById = user?._id || null;
          it.vendorFromPoId = po._id;
        }
        it.procurementStatus = ITEM_PROCUREMENT_STATUS.PO_CREATED;
        it.poId = po._id;
        it.poNumber = refNumber;
      }
    });
    // Every line raised against an item of this indent must now point at this PO.
    const taken = (po.items || [])
      .filter((l) => l.indentItemId && String(l.indentId) === String(indent._id))
      .map((l) => (indent.items || []).find((it) => String(it._id) === String(l.indentItemId)))
      .find((it) => !it || String(it.poId) !== String(po._id));
    if (taken !== undefined) {
      throw new AppError(`${taken ? taken.itemName : 'An item'} on indent ${indent.indentNumber} is already on another PO — refresh and try again`, 409);
    }
    rollupIndentStatus(indent);
  }
  indent.activityTimeline.push({
    action: 'PO_CREATED',
    description: `PO ${refNumber} created (draft — pending approval)`,
    actorId: user?._id,
  });
  indent.updatedBy = user?._id;
  await indent.save(session ? { session } : undefined);
};

/**
 * Every PO line that names an indent item must name one that is on its indent and is that
 * item's SKU — otherwise it could never be linked (and would dodge the vendor check). With
 * `requireItemId` (item-wise creation) every line must name its item (poLines.js).
 */
const assertLinesOnIndents = (indents, lines, opts = {}) => {
  const problems = lineIndentProblems(indents, lines, opts);
  if (problems.length) throw new AppError(problems.join('; '), 400);
};

/**
 * Only APPROVED items go on a PO. An item of an item-wise indent that Step 1.3 has not approved (on hold,
 * pending, rejected, or never decided) is refused here, whatever the form offered — the API cannot be used to
 * raise a PO for it. Indents approved per vendor (approvedVendors) are held to that list instead.
 */
const assertItemsApproved = (indents, lines) => {
  const problems = [];
  const single = indents.length === 1 ? indents[0] : null;
  const byId = new Map(indents.map((i) => [String(i._id), i]));
  const allowed = new Map();
  for (const l of lines) {
    if (!l.indentItemId) continue;
    const indent = byId.get(String(l.indentId || '')) || single
      || indents.find((ind) => (ind.items || []).some((it) => String(it._id) === String(l.indentItemId)));
    if (!indent || usesApprovedVendorList(indent)) continue;
    const key = String(indent._id);
    if (!allowed.has(key)) allowed.set(key, approvedItemIdSet(indent));
    if (!allowed.get(key).has(String(l.indentItemId))) {
      problems.push(`"${l.itemName || l.skuCode || 'An item'}" is not approved for a PO yet (Step 1.3) — only approved items can be put on a Purchase Order`);
    }
  }
  if (problems.length) throw new AppError(problems.join('; '), 400);
};

/**
 * Everything a draft must satisfy before it goes to PO Approval — ONE check shared by
 * POST /:id/submit and PATCH /:id {submit:true}: positive quantities on every line, every
 * indent-linked line on its own indent item (same SKU), and an eligible vendor for every
 * item (quoted or previously supplied; the JSL vendor rule for a JSL PO). `po` = the PO
 * as it will be saved (document or lean).
 */
const assertPoSubmittable = async (po) => {
  const ref = po.poNumber || po.draftNumber || '';
  const lines = (po.items || []).map((l) => (l.toObject ? l.toObject() : { ...l }));
  const qty = submitQuantityProblems(lines);
  if (qty.length) throw new AppError(`PO ${ref}: ${qty.join('; ')}`.replace('PO :', 'PO'), 400);
  const indentIds = (po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean);
  const indents = await PurchaseIndent.find({ _id: { $in: indentIds }, isDeleted: { $ne: true } }).lean();
  assertLinesOnIndents(indents, lines);
  await assertPoVendor(indents, lines, po.vendorId, { ownPoId: po._id, poFormatType: po.poFormatType });
};

/**
 * Insert a PO inside the caller's transaction (Model.create takes an array when
 * a session is passed).
 */
const insertPo = async (doc, session) => {
  const [po] = await VendorPurchaseOrder.create([doc], session ? { session } : undefined);
  return po;
};

/**
 * Run a PO creation as one unit — insert the PO and link every source indent,
 * or neither (inventoryService.runAtomically, as GRN and Incoming QC do). On a
 * replica set a concurrent write to one of the indents (a vendor change, a
 * Step 1.3 re-approval, another PO for the same item) makes this attempt fail
 * with a write conflict; the helper replays `work`, which re-reads and re-checks
 * the latest state. A standalone mongod has no transactions: the helper then
 * runs `work` once without a session — the same, non-atomic, behaviour as
 * before. The returned PO is detached from the (ended) session so callers can
 * save it again.
 */
const createPoAtomically = async (work) => {
  const po = await inventoryService.runAtomically(work);
  po?.$session?.(null);
  return po;
};

/**
 * Re-stamp the final poNumber onto every indent this PO covers, replacing the
 * draftNumber reference that was stamped at creation. Called once, right after
 * approve() assigns po.poNumber. Non-fatal — the approval itself already stands.
 */
const syncIndentPoNumber = async (po, user) => {
  const indentIds = (po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean);
  if (!indentIds.length) return;
  await PurchaseIndent.updateMany(
    { _id: { $in: indentIds } },
    { $set: { 'quotationApprovalStep.approvedVendors.$[v].poNumber': po.poNumber } },
    { arrayFilters: [{ 'v.poId': po._id }] },
  );
  await PurchaseIndent.updateMany(
    { _id: { $in: indentIds } },
    { $set: { 'items.$[it].poNumber': po.poNumber } },
    { arrayFilters: [{ 'it.poId': po._id }] },
  );
  await PurchaseIndent.updateMany(
    { _id: { $in: indentIds } },
    { $push: { activityTimeline: { action: 'PO_APPROVED', description: `PO ${po.poNumber} approved`, actorId: user?._id, timestamp: new Date() } } },
  );
};

/**
 * Keep each line's _id across a draft edit (matched by indent item, else by
 * SKU for a plain line), so an open rate change request still points at it.
 */
const carryLineIds = (prevItems = [], lines = []) => {
  const used = new Set();
  const take = (pred) => {
    const hit = prevItems.find((l) => l._id && !used.has(String(l._id)) && pred(l));
    if (hit) used.add(String(hit._id));
    return hit;
  };
  const sku = (s) => String(s || '').trim().toUpperCase();
  for (const line of lines) {
    const prev = line.indentItemId
      ? take((l) => l.indentItemId && String(l.indentItemId) === String(line.indentItemId))
      : take((l) => !l.indentItemId && ((line.skuCode && sku(l.skuCode) === sku(line.skuCode))
        || (line.skuId && l.skuId && String(l.skuId) === String(line.skuId))));
    if (prev) line._id = prev._id;
  }
};

const findOrThrow = async (id) => {
  const po = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!po) throw new AppError('Purchase Order not found', 404);
  return po;
};

/**
 * Stamp the display-only item reference (e.g. Ind-50.1/26-27) onto each PO line
 * from its source indent item's stable line number. Falls back to array position
 * for older indent items that predate `itemLineNo`. Lines without a matching
 * indent item are left as-is.
 */
const stampLineDisplayNumbers = (lines = [], indents = []) => {
  const byItemId = new Map(); // indentItemId(string) → display reference
  for (const ind of indents) {
    (ind?.items || []).forEach((it, i) => {
      if (it?._id) {
        const lineNo = Number(it.itemLineNo) || (i + 1);
        byItemId.set(String(it._id), buildItemDisplayNumber(ind.indentNumber, lineNo));
      }
    });
  }
  lines.forEach((l) => {
    if (l.indentItemId) {
      const ref = byItemId.get(String(l.indentItemId));
      if (ref) l.indentItemDisplayNumber = ref;
    }
  });
};

// ─────────────────────────────────────────────────────────────
// PDF — professional A4 purchase order
// ─────────────────────────────────────────────────────────────
const PAGE = { w: 595.28, h: 841.89, m: 40 };
const INR = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// ── Authorised signatory block (both formats) ──
// "For <Company>", the company stamp + authorised signature (uploaded once in
// Company Settings — see pricing/company-pdf-assets.js), then "Authorized
// Signatory". The block is the same height with or without the images, so a
// PO without them keeps a clean space for a wet signature and nothing shifts.
const SIGN_W = 180;
const SIGN_IMG_H = 64;
const signatoryName = (company) => `For ${company.name || env.COMPANY_NAME}`;
const signatoryHeight = (doc, company) => {
  doc.font('Helvetica-Bold').fontSize(9);
  return doc.heightOfString(signatoryName(company), { width: SIGN_W }) + 4 + SIGN_IMG_H + 6 + 10;
};

const drawPoSignatory = (doc, company, x, y, navy) => {
  doc.font('Helvetica-Bold').fontSize(9).fill(navy)
    .text(signatoryName(company), x, y, { width: SIGN_W, align: 'center' });
  const imgTop = y + doc.heightOfString(signatoryName(company), { width: SIGN_W }) + 4;

  // Stamp left + signature right when both exist; a lone image is centred.
  const { stampImage, signatureImage } = company;
  const both = stampImage && signatureImage;
  const place = (img, label, bx, by, fit) => {
    if (!img) return;
    try { doc.image(img, bx, by, { fit, align: 'center', valign: 'center' }); }
    catch (err) { logger.error(`[po] ${label} could not be drawn on the PDF: ${err.message}`); }
  };
  place(stampImage, 'company stamp', both ? x + 8 : x + (SIGN_W - SIGN_IMG_H) / 2, imgTop, [SIGN_IMG_H, SIGN_IMG_H]);
  place(signatureImage, 'authorised signature', both ? x + 78 : x + 25, imgTop + 4, both ? [98, SIGN_IMG_H - 8] : [130, SIGN_IMG_H - 8]);

  doc.font('Helvetica').fontSize(8).fill(navy)
    .text('Authorized Signatory', x, imgTop + SIGN_IMG_H + 6, { width: SIGN_W, align: 'center' });
};

/**
 * Terms (left) + signatory block (right). Moves to a fresh page only when the
 * taller of the two would cross `limitY`, so the block never overlaps the
 * totals above or the page footer below.
 *
 * Terms too long for one page (they are editable per PO) flow paragraph by
 * paragraph onto further pages, each kept above `limitY`; the signatory then
 * sits beside the terms on the last page.
 */
const drawTermsAndSignatory = (doc, { y, W, terms: rawTerms, company, navy, blue, limitY }) => {
  const terms = pdfSafePoTerms(rawTerms);
  const width = W - 200;
  const termsFont = () => doc.font('Helvetica').fontSize(7.5).fill(navy);
  const heading = (label, at) => doc.font('Helvetica-Bold').fontSize(8).fill(blue).text(label, PAGE.m, at);
  termsFont();
  const termsH = 12 + doc.heightOfString(terms, { width });
  const sigH = 6 + signatoryHeight(doc, company);

  if (Math.max(termsH, sigH) <= limitY - PAGE.m) {
    if (y + Math.max(termsH, sigH) > limitY) { doc.addPage(); y = PAGE.m; }
    heading('TERMS & CONDITIONS', y);
    termsFont().text(terms, PAGE.m, y + 12, { width });
    drawPoSignatory(doc, company, PAGE.m + W - SIGN_W, y + 6, navy);
    return;
  }

  // A paragraph is at most PO_TERMS_MAX characters, which always fits a page.
  const paragraphs = terms.split('\n').map((p) => p || ' ');
  const heightOf = (p) => { termsFont(); return doc.heightOfString(p, { width }); };
  if (y + 12 + heightOf(paragraphs[0]) > limitY) { doc.addPage(); y = PAGE.m; }
  heading('TERMS & CONDITIONS', y);
  let pageTop = y;
  let cursor = y + 12;
  for (const p of paragraphs) {
    const h = heightOf(p);
    if (cursor + h > limitY) {
      doc.addPage();
      pageTop = PAGE.m;
      heading('TERMS & CONDITIONS (continued)', pageTop);
      cursor = pageTop + 12;
    }
    termsFont().text(p, PAGE.m, cursor, { width });
    cursor += h;
  }
  if (pageTop + sigH > limitY) { doc.addPage(); pageTop = PAGE.m; }
  drawPoSignatory(doc, company, PAGE.m + W - SIGN_W, pageTop + 6, navy);
};

export const buildOtherPoPdfBuffer = (po, company = {}) => new Promise((resolve, reject) => {
  try {
    const doc = new PDFDocument({ size: 'A4', margin: PAGE.m });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const W = PAGE.w - PAGE.m * 2; // usable width
    const navy = '#0b2545';
    const blue = '#1d4ed8';
    const line = '#dbe4f3';

    // ── Header band ──
    doc.rect(0, 0, PAGE.w, 86).fill(navy);
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(18).text(company.name || env.COMPANY_NAME, PAGE.m, 18);
    doc.font('Helvetica').fontSize(8.5).fill('#cdd9f0');
    const headerBits = [company.address || env.COMPANY_ADDRESS, company.gstin ? `GSTIN: ${company.gstin}` : '', company.email || env.COMPANY_EMAIL, company.phone || env.COMPANY_PHONE]
      .filter(Boolean).join('   •   ');
    doc.text(headerBits || ' ', PAGE.m, 44, { width: W - 150 });
    doc.font('Helvetica-Bold').fontSize(15).fill('#ffffff').text('PURCHASE ORDER', PAGE.m, 40, { width: W, align: 'right' });

    let y = 104;

    // ── PO info + vendor blocks ──
    // Content is drawn first so the bordered boxes can size to the taller column
    // (long addresses / emails wrap instead of overflowing a fixed-height box).
    const half = W / 2 - 8;
    const boxTop = y;
    const leftX = PAGE.m;
    const rightBoxX = PAGE.m + half + 16;
    const leftInnerX = leftX + 10;
    const rightInnerX = rightBoxX + 10;
    const innerW = half - 20;

    // LEFT — PO DETAILS
    let ly = boxTop + 10;
    doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('PO DETAILS', leftInnerX, ly); ly += 14;
    doc.font('Helvetica-Bold').fontSize(11).fill(navy).text(po.poNumber || '', leftInnerX, ly, { width: innerW }); ly += 17;
    doc.font('Helvetica').fontSize(8.5).fill(navy);
    [
      `PO Date: ${fmtDate(po.poDate)}`,
      `Expected Delivery: ${fmtDate(po.expectedDeliveryDate)}`,
      `Indent No: ${po.indentNumber || '—'}`,
      `Lead Time: ${po.leadTime || '—'}`,
      `Credit Period: ${po.creditPeriod ? `${po.creditPeriod} days` : '—'}`,
    ].forEach((t) => { doc.text(t, leftInnerX, ly, { width: innerW }); ly += 13; });
    const leftBottom = ly;

    // RIGHT — VENDOR / SUPPLIER (fixed label column, wrapping values)
    const vLabelW = 52;       // fixed-width label column → colons + values align
    const vValX = rightInnerX + vLabelW + 8;
    const vValW = innerW - vLabelW - 8;
    let ry = boxTop + 10;
    doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('VENDOR / SUPPLIER', rightInnerX, ry); ry += 14;
    doc.font('Helvetica-Bold').fontSize(10.5).fill(navy);
    const vNameH = doc.heightOfString(po.vendorName || '—', { width: innerW });
    doc.text(po.vendorName || '—', rightInnerX, ry, { width: innerW }); ry += vNameH + 6;

    // One label:value row; value wraps within its column, row height auto-adjusts.
    const vRow = (label, value) => {
      doc.font('Helvetica').fontSize(8.5);
      doc.fill('#475a8a').text(label, rightInnerX, ry, { width: vLabelW, lineBreak: false });
      doc.fill('#475a8a').text(':', rightInnerX + vLabelW, ry);
      const vh = doc.fill(navy).heightOfString(value || '—', { width: vValW });
      doc.text(value || '—', vValX, ry, { width: vValW });
      ry += Math.max(11, vh) + 2;
    };
    vRow('GST No.', po.vendorGST || '—');
    vRow('PAN No.', po.vendorPAN || '—');
    ry += 4;
    vRow('Address', po.vendorAddress || '—');
    ry += 4;
    vRow('Phone No.', po.vendorPhone || '—');
    vRow('Email', po.vendorEmail || '—');
    const rightBottom = ry;

    // Borders sized to the taller of the two columns.
    const boxH = Math.max(leftBottom, rightBottom) - boxTop + 10;
    doc.roundedRect(leftX, boxTop, half, boxH, 6).stroke(line);
    doc.roundedRect(rightBoxX, boxTop, half, boxH, 6).stroke(line);

    y = boxTop + boxH + 14;

    // ── Terms strip ──
    doc.roundedRect(PAGE.m, y, W, 30, 6).fill('#f5f8ff');
    doc.font('Helvetica').fontSize(8.5).fill(navy)
      .text(`Delivery Terms: ${po.deliveryTerms || '—'}`, PAGE.m + 10, y + 6, { width: W / 2 - 20 })
      .text(`Payment Terms: ${po.paymentTerms || '—'}`, PAGE.m + W / 2, y + 6, { width: W / 2 - 10 });
    y += 44;

    // ── Items table ──
    const cols = [
      { key: 'sr',      label: 'SR',                w: 24,  align: 'center' },
      { key: 'name',    label: 'DESCRIPTION OF GOODS', w: 150, align: 'left' },
      { key: 'qty',     label: 'QTY',               w: 44,  align: 'right' },
      { key: 'unit',    label: 'UNIT',              w: 34,  align: 'center' },
      { key: 'rate',    label: 'RATE',              w: 52,  align: 'right' },
      { key: 'taxable', label: 'TAXABLE',           w: 62,  align: 'right' },
      { key: 'gst',     label: 'GST %',             w: 34,  align: 'center' },
      { key: 'tax',     label: 'TAX AMT',           w: 52,  align: 'right' },
      { key: 'total',   label: 'AMOUNT',            w: 63,  align: 'right' },
    ];
    const drawHeaderRow = () => {
      doc.rect(PAGE.m, y, W, 20).fill(navy);
      let x = PAGE.m;
      doc.font('Helvetica-Bold').fontSize(7).fill('#ffffff');
      cols.forEach((c) => { doc.text(c.label, x + 3, y + 6.5, { width: c.w - 6, align: c.align }); x += c.w; });
      y += 20;
    };
    drawHeaderRow();

    const nameCol = cols.find((c) => c.key === 'name');
    const PADY = 5; // top/bottom cell padding
    (po.items || []).forEach((it, i) => {
      // Measure the description cell: item name (primary) + optional SKU line
      // (secondary). Row height auto-adjusts so long names wrap cleanly.
      const nameStr = it.itemName || '';
      // Secondary line: item-level indent reference (Ind-50.1/26-27) + SKU.
      const refStr = it.indentItemDisplayNumber ? `Ref: ${it.indentItemDisplayNumber}` : '';
      const skuStr = it.skuCode ? `SKU: ${it.skuCode}` : '';
      const subStr = [refStr, skuStr].filter(Boolean).join('   ·   ');
      doc.font('Helvetica').fontSize(8);
      const nameH = doc.heightOfString(nameStr, { width: nameCol.w - 6 });
      const skuH = subStr ? 10 : 0;
      const rowH = Math.max(18, nameH + skuH + PADY * 2 - 2);

      if (y + rowH > PAGE.h - 150) { doc.addPage(); y = PAGE.m; drawHeaderRow(); }

      if (i % 2 === 1) doc.rect(PAGE.m, y, W, rowH).fill('#f8fafc');

      const cells = {
        sr: String(i + 1),
        qty: String(it.quantity), unit: it.unit || 'Pcs',
        rate: Number(it.rate || 0).toFixed(2), taxable: Number(it.taxableAmount || 0).toFixed(2),
        gst: `${it.gstRate || 0}%`, tax: Number(it.taxAmount || 0).toFixed(2),
        total: Number(it.totalAmount || 0).toFixed(2),
      };
      let x = PAGE.m;
      cols.forEach((c) => {
        if (c.key === 'name') {
          doc.font('Helvetica').fontSize(8).fill(navy).text(nameStr, x + 3, y + PADY, { width: c.w - 6 });
          if (subStr) {
            doc.font('Helvetica').fontSize(7).fill('#64748b')
              .text(subStr, x + 9, y + PADY + nameH + 1, { width: c.w - 12 });
          }
        } else {
          doc.font('Helvetica').fontSize(8).fill(navy)
            .text(cells[c.key], x + 3, y + PADY, { width: c.w - 6, align: c.align, ellipsis: true });
        }
        x += c.w;
      });
      doc.moveTo(PAGE.m, y + rowH).lineTo(PAGE.m + W, y + rowH).strokeColor(line).lineWidth(0.5).stroke();
      y += rowH;
    });

    // ── Totals block ──
    y += 10;
    const totX = PAGE.m + W - 220;
    const totRow = (label, value, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.5).fill(navy);
      doc.text(label, totX, y, { width: 120, align: 'right' });
      doc.text(value, totX + 124, y, { width: 96, align: 'right' });
      y += bold ? 18 : 14;
    };
    totRow('Total Taxable Value:', INR(po.totalTaxableValue));
    totRow('Total GST:', INR(po.totalGSTAmount));
    doc.moveTo(totX, y).lineTo(PAGE.m + W, y).strokeColor(navy).lineWidth(1).stroke(); y += 5;
    totRow('GRAND TOTAL:', INR(po.grandTotal), true);

    // ── Terms & signature footer ──
    drawTermsAndSignatory(doc, {
      y: y + 12, W, company, navy, blue,
      terms: resolvePoTerms(po, company.poTerms),
      limitY: PAGE.h - PAGE.m - 2,
    });

    doc.end();
  } catch (err) { reject(err); }
});

// ─────────────────────────────────────────────────────────────
// PDF — JSL format (grade/width/finish + discount pricing)
// ─────────────────────────────────────────────────────────────
export const buildJslPoPdfBuffer = (po, company = {}) => new Promise((resolve, reject) => {
  try {
    const doc = new PDFDocument({ size: 'A4', margin: PAGE.m });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const W = PAGE.w - PAGE.m * 2;
    const navy = '#0b2545';
    const blue = '#1d4ed8';
    const line = '#dbe4f3';

    // ── Header band ──
    doc.rect(0, 0, PAGE.w, 86).fill(navy);
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(18).text(company.name || env.COMPANY_NAME, PAGE.m, 18);
    doc.font('Helvetica').fontSize(8.5).fill('#cdd9f0');
    const headerBits = [company.address || env.COMPANY_ADDRESS, company.gstin ? `GSTIN: ${company.gstin}` : '', company.email || env.COMPANY_EMAIL, company.phone || env.COMPANY_PHONE]
      .filter(Boolean).join('   •   ');
    doc.text(headerBits || ' ', PAGE.m, 44, { width: W - 150 });
    doc.font('Helvetica-Bold').fontSize(15).fill('#ffffff').text('PURCHASE ORDER', PAGE.m, 40, { width: W, align: 'right' });

    let y = 104;

    // ── PO info + supplier blocks ──
    const half = W / 2 - 8;
    const boxTop = y;
    const leftX = PAGE.m;
    const rightBoxX = PAGE.m + half + 16;
    const leftInnerX = leftX + 10;
    const rightInnerX = rightBoxX + 10;
    const innerW = half - 20;

    let ly = boxTop + 10;
    doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('PO DETAILS', leftInnerX, ly); ly += 14;
    doc.font('Helvetica-Bold').fontSize(11).fill(navy).text(po.poNumber || '', leftInnerX, ly, { width: innerW }); ly += 17;
    doc.font('Helvetica').fontSize(8.5).fill(navy);
    [
      `PO Date: ${fmtDate(po.poDate)}`,
      `Expected Delivery: ${fmtDate(po.expectedDeliveryDate)}`,
      `Indent No: ${po.indentNumber || '—'}`,
      `GSTIN: ${po.vendorGST || '—'}`,
      `Delivery Terms: ${po.deliveryTerms || '—'}`,
      `Payment Terms: ${po.paymentTerms || '—'}`,
    ].forEach((t) => { doc.text(t, leftInnerX, ly, { width: innerW }); ly += 13; });
    const leftBottom = ly;

    const vLabelW = 52;
    const vValX = rightInnerX + vLabelW + 8;
    const vValW = innerW - vLabelW - 8;
    let ry = boxTop + 10;
    doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('SUPPLIER', rightInnerX, ry); ry += 14;
    doc.font('Helvetica-Bold').fontSize(10.5).fill(navy);
    const vNameH = doc.heightOfString(po.vendorName || '—', { width: innerW });
    doc.text(po.vendorName || '—', rightInnerX, ry, { width: innerW }); ry += vNameH + 6;
    const vRow = (label, value) => {
      doc.font('Helvetica').fontSize(8.5);
      doc.fill('#475a8a').text(label, rightInnerX, ry, { width: vLabelW, lineBreak: false });
      doc.fill('#475a8a').text(':', rightInnerX + vLabelW, ry);
      const vh = doc.fill(navy).heightOfString(value || '—', { width: vValW });
      doc.text(value || '—', vValX, ry, { width: vValW });
      ry += Math.max(11, vh) + 2;
    };
    vRow('GST No.', po.vendorGST || '—');
    vRow('PAN No.', po.vendorPAN || '—');
    ry += 4;
    vRow('Address', po.vendorAddress || '—');
    vRow('Phone No.', po.vendorPhone || '—');
    vRow('Email', po.vendorEmail || '—');
    const rightBottom = ry;

    const boxH = Math.max(leftBottom, rightBottom) - boxTop + 10;
    doc.roundedRect(leftX, boxTop, half, boxH, 6).stroke(line);
    doc.roundedRect(rightBoxX, boxTop, half, boxH, 6).stroke(line);
    y = boxTop + boxH + 16;

    // ── Items table (JSL columns) ──
    const cols = [
      { key: 'sr',       label: 'SR',       w: 22, align: 'center' },
      { key: 'grade',    label: 'GRADE',    w: 58, align: 'left' },
      { key: 'width',    label: 'WIDTH',    w: 42, align: 'center' },
      { key: 'finish',   label: 'FINISH',   w: 50, align: 'left' },
      { key: 'qty',      label: 'QTY',      w: 44, align: 'right' },
      { key: 'unit',     label: 'UNITS',    w: 32, align: 'center' },
      { key: 'base',     label: 'BASE RATE', w: 50, align: 'right' },
      { key: 'upfront',  label: 'UPFRONT DISC.', w: 52, align: 'right' },
      { key: 'bonanza',  label: 'BONANZA DISC.', w: 52, align: 'right' },
      { key: 'final',    label: 'FINAL PRICE', w: 50, align: 'right' },
      { key: 'value',    label: 'VALUE',    w: 62, align: 'right' },
    ];
    const HHT = 26; // header height (two-line labels)
    const drawHeaderRow = () => {
      doc.rect(PAGE.m, y, W, HHT).fill(navy);
      let x = PAGE.m;
      doc.font('Helvetica-Bold').fontSize(6.5).fill('#ffffff');
      cols.forEach((c) => { doc.text(c.label, x + 2, y + 6, { width: c.w - 4, align: c.align }); x += c.w; });
      y += HHT;
    };
    drawHeaderRow();

    const PADY = 5;
    (po.items || []).forEach((it, i) => {
      const gradeStr = it.grade || it.itemName || '';
      doc.font('Helvetica').fontSize(8);
      const gradeH = doc.heightOfString(gradeStr, { width: cols[1].w - 4 });
      const rowH = Math.max(18, gradeH + PADY * 2 - 2);
      if (y + rowH > PAGE.h - 150) { doc.addPage(); y = PAGE.m; drawHeaderRow(); }
      if (i % 2 === 1) doc.rect(PAGE.m, y, W, rowH).fill('#f8fafc');

      const cells = {
        sr: String(i + 1),
        grade: gradeStr,
        width: it.width || '—',
        finish: it.finish || '—',
        qty: String(it.quantity ?? 0),
        unit: it.unit || 'Kgs',
        base: Number(it.baseRate || 0).toFixed(2),
        upfront: Number(it.upfrontDiscount || 0).toFixed(2),
        bonanza: Number(it.bonanzaDiscount || 0).toFixed(2),
        final: Number(it.finalPrice || 0).toFixed(2),
        value: Number(it.value || 0).toFixed(2),
      };
      let x = PAGE.m;
      cols.forEach((c) => {
        doc.font('Helvetica').fontSize(8).fill(navy).text(cells[c.key], x + 2, y + PADY, { width: c.w - 4, align: c.align, ellipsis: true });
        x += c.w;
      });
      doc.moveTo(PAGE.m, y + rowH).lineTo(PAGE.m + W, y + rowH).strokeColor(line).lineWidth(0.5).stroke();
      y += rowH;
    });

    // ── Totals ──
    y += 10;
    const totX = PAGE.m + W - 220;
    const totRow = (label, value, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.5).fill(navy);
      doc.text(label, totX, y, { width: 120, align: 'right' });
      doc.text(value, totX + 124, y, { width: 96, align: 'right' });
      y += bold ? 18 : 14;
    };
    totRow('Total Taxable Value:', INR(po.totalTaxableValue));
    totRow('GST @ 18%:', INR(po.totalGSTAmount));
    doc.moveTo(totX, y).lineTo(PAGE.m + W, y).strokeColor(navy).lineWidth(1).stroke(); y += 5;
    totRow('Total Amount:', INR(po.grandTotal), true);

    // ── Terms & signature footer (kept clear of the jurisdiction note below) ──
    drawTermsAndSignatory(doc, {
      y: y + 12, W, company, navy, blue,
      terms: resolvePoTerms(po, company.poTerms),
      limitY: PAGE.h - 66,
    });

    // ── Jurisdiction / computer-generated note ──
    // Drawn inside the bottom margin, so zero it for these two trailing lines —
    // otherwise PDFKit's margin-based page-break check pushed the last line onto
    // a spurious, otherwise-empty extra page (same fix as the voucher footer).
    doc.page.margins.bottom = 0;
    doc.font('Helvetica-Bold').fontSize(8).fill(navy)
      .text('SUBJECT TO MUMBAI JURISDICTION', PAGE.m, PAGE.h - 60, { width: W, align: 'center' });
    // The PO now carries the authorised signature + stamp, so it no longer says
    // "no signature required".
    doc.font('Helvetica').fontSize(7.5).fill('#475a8a')
      .text('This is a computer generated Purchase Order.', PAGE.m, PAGE.h - 48, { width: W, align: 'center' });

    doc.end();
  } catch (err) { reject(err); }
});

// The Terms & Conditions a PO stores: the buyer's text, or — left blank — the
// format's current default, copied so a later default change never moves it.
const termsToStore = async (text, fmt) => normalizePoTerms(text) || defaultPoTerms(fmt, await loadPoTermsDefaults());

// A PO saved before it had its own terms prints its Remarks (see poTerms.js).
// Release / cancel overwrite Remarks with their own note, so pin the terms the
// PO has been printing first.
const pinLegacyTerms = async (po) => {
  if (po.termsAndConditions == null) po.termsAndConditions = resolvePoTerms(po, await loadPoTermsDefaults());
};

// Dispatch to the right layout based on the PO's format.
const buildPoPdfBuffer = (po, company = {}) => (
  po?.poFormatType === 'JSL' ? buildJslPoPdfBuffer(po, company) : buildOtherPoPdfBuffer(po, company)
);

// ─────────────────────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────────────────────
export const purchaseOrderService = {
  /**
   * Global approved-item picker for the New PO form. Returns one flat row per
   * APPROVED, not-yet-PO'd indent line item across every PO-creatable indent, each
   * carrying its item-level reference (Ind-52.1/26-27) so the user can pick items
   * individually and raise a PO for just those — the same indent can feed several
   * POs. Multi-vendor (approvedVendors / Step 1.3) indents are excluded; those use
   * the dedicated multi-vendor drawer. Rows:
   *   - pending-quotation / never-approved items → excluded (approvedItemIdSet)
   *   - rejected (QUOTATION_NOT_APPROVED) items → excluded (approvedItemIdSet)
   *   - already on an active (non-cancelled) PO → excluded
   */
  async getAllApprovedItems() {
    const indents = await PurchaseIndent.find({
      isDeleted: { $ne: true },
      overallStatus: { $in: PO_CREATABLE_INDENT_STATES },
    }).sort({ createdAt: -1 }).lean();
    // The items already on an active PO, for every indent at once.
    const poedByIndent = await activePoedItemIdsByIndent(indents.map((ind) => ind._id));

    const items = [];
    for (const indent of indents) {
      // Multi-vendor approvals are committed at the vendor grain — skip here.
      if ((indent.quotationApprovalStep?.approvedVendors?.length || 0) > 0) continue;
      const approvedIds = approvedItemIdSet(indent);
      if (!approvedIds.size) continue;
      // Items that came through the "Quote Not Required" path (whole-indent skip or
      // per-item in Step 1.2) — surfaced so the PO picker can badge them.
      const stepSkipped = !!indent.quotationApprovalStep?.skipped
        || indent.quoteComparativeStep?.statusDone === 'QUOTE_NOT_REQUIRED';
      const notRequiredItemIds = new Set(
        (indent.quoteComparativeStep?.itemQuotations || [])
          .filter((q) => q.statusDone === 'QUOTE_NOT_REQUIRED' && q.itemId)
          .map((q) => String(q.itemId)),
      );
      const { ids: poedIds, skus: poedSkus } = poedByIndent.get(String(indent._id));
      (indent.items || []).forEach((it, i) => {
        if (!approvedIds.has(String(it._id))) return;
        const poNumber = poedIds.get(String(it._id)) || poedSkus.get(String(it.skuCode || '').toUpperCase()) || '';
        if (poNumber) return; // already PO-created — exclude
        const approvedQuantity = Number(it.approvedQuantity) || Number(it.revisedQuantity) || Number(it.quantity) || 0;
        if (approvedQuantity <= 0) return; // only items with an approved qty
        const lineNo = Number(it.itemLineNo) || (i + 1);
        const display = buildItemDisplayNumber(indent.indentNumber, lineNo);
        const vs = itemVendorState(indent, it);
        // Who quoted (Step 1.2) and, for the fixed vendor, its kept quotation's terms.
        const quotedVendors = quotedVendorsOf(indent, it);
        const keptQuote = vs.vendorId
          ? keptVendorsOf(indent, it).find((q) => String(q.vendorId) === String(vs.vendorId))
            || quotedVendors.find((q) => String(q.vendorId) === String(vs.vendorId))
          : null;
        items.push({
          indentId: indent._id,
          indentNumber: indent.indentNumber,
          indentItemId: it._id,
          itemLineNo: lineNo,
          indentItemDisplayNumber: display,
          itemDisplayNumber: display, // alias for any older reads
          skuId: it.skuId || null,
          skuCode: it.skuCode || '',
          itemName: it.itemName || '',
          unit: it.unit || 'Pcs',
          approvedQuantity,
          quoteNotRequired: stepSkipped || notRequiredItemIds.has(String(it._id)),
          // Vendor selection (itemVendor.js): the vendor the PO must use, if fixed.
          quotationPath: vs.path,
          vendorState: vs.state,
          vendorId: vs.vendorId,
          vendorName: vs.vendorName,
          vendorSource: vs.vendorSource,
          quotedVendors,
          quotedRate: keptQuote?.quotedRate ?? null,
          quotedDeliveryDays: keptQuote?.deliveryDays ?? null,
        });
      });
    }
    // "Select Previous Vendor" — the active vendors that really supplied each item before (a placed PO line for
    // its SKU), latest first, with the purchase reference. NOT a quotation's vendor tag and NOT a Vendor Master
    // item list. Nothing here selects a vendor: the user picks one (or "Add New Vendor" from the whole active
    // Vendor Master). One batch lookup for the whole list.
    const previous = await previousVendorsForItems(items.map((r) => ({ _id: r.indentItemId, skuId: r.skuId, skuCode: r.skuCode })));
    items.forEach((r) => {
      r.previousVendors = (previous.get(String(r.indentItemId)) || []).map((h) => ({
        vendorId: h.vendorId, vendorName: h.vendorName, vendorCode: h.vendorCode, location: h.location,
        poCount: h.poCount, lastPoNumber: h.lastPoNumber, lastPoDate: h.lastPoDate || null, lastRate: h.lastRate ?? null,
      }));
    });
    // Flag fixed vendors since deleted / deactivated in the Vendor Master — the
    // PO would be refused for them (assertPoVendor), so say so up front.
    const ids = [...new Set(items.filter((r) => r.vendorId).map((r) => String(r.vendorId)))];
    if (ids.length) {
      const vendors = await Vendor.find({ _id: { $in: ids } }).select('isActive isDeleted').lean();
      const usable = new Set(vendors.filter((v) => !v.isDeleted && v.isActive !== false).map((v) => String(v._id)));
      items.forEach((r) => { if (r.vendorId) r.vendorUnavailable = !usable.has(String(r.vendorId)); });
    }
    return { items };
  },

  /**
   * Pending for PO — fix the vendor for one approved, not-yet-PO'd indent item.
   *  - Quotation NOT required: pick, change or clear (vendorId null) the vendor
   *    the PO starts from (vendorSource PO_PREPARATION).
   *  - Quotation required: only CONFIRM the approved vendor of a quotation that
   *    was approved before vendors were recorded. A vendor already set by the
   *    Step 1.3 approval is never overwritten here (same vendor = no-op).
   * The vendor must be an active Vendor Master record. Refused once the item is
   * on an active PO (cancel the PO first) or the indent is not PO-ready. The save
   * is conditional on the item's state as read, so a concurrent PO or change
   * gets a 409 instead of being overwritten.
   */
  async setItemVendor({ indentId, indentItemId, vendorId }, user) {
    const indent = await PurchaseIndent.findOne({ _id: indentId, isDeleted: { $ne: true } }).lean();
    if (!indent) throw new AppError('Indent not found', 404);
    if (!PO_CREATABLE_INDENT_STATES.includes(indent.overallStatus)) {
      throw new AppError(`Indent ${indent.indentNumber} is not ready for PO (${indent.overallStatus}) — its vendor cannot be set yet`, 400);
    }
    if (usesApprovedVendorList(indent)) {
      throw new AppError(`Indent ${indent.indentNumber} was approved per vendor at Step 1.3 — pick one of those vendors in the PO form`, 400);
    }
    const item = (indent.items || []).find((it) => String(it._id) === String(indentItemId));
    if (!item || !approvedItemIdSet(indent).has(String(item._id))) {
      throw new AppError('This item is not approved for PO', 400);
    }
    const ref = itemRefOf(indent, item);
    const { ids: poedIds, skus: poedSkus } = await activePoedItemIds(indent._id);
    const onPo = poedIds.get(String(item._id)) || (item.skuCode && poedSkus.get(String(item.skuCode).toUpperCase()));
    if (onPo || item.procurementStatus === ITEM_PROCUREMENT_STATUS.PO_CREATED) {
      const poRef = onPo || item.poNumber;
      throw new AppError(`${ref} is already on ${poRef ? `PO ${poRef}` : 'a PO'} — cancel that PO to change its vendor`, 400);
    }

    const current = itemVendorState(indent, item);
    // Same field names as the Pending-for-PO rows (getAllApprovedItems).
    const asRow = (st) => ({ indentId: indent._id, indentItemId: item._id, quotationPath: st.path, vendorState: st.state, vendorId: st.vendorId, vendorName: st.vendorName, vendorSource: st.vendorSource });
    const required = current.path === QUOTATION_PATH.REQUIRED;
    if (!vendorId) {
      if (required) throw new AppError(`${ref} needs the vendor from its approved quotation — it cannot be cleared`, 400);
      if (current.state !== ITEM_VENDOR_STATE.SET) return asRow(current);
    }
    let vendor = null;
    if (vendorId) {
      vendor = await Vendor.findOne({ _id: vendorId, isDeleted: { $ne: true } }).select('name isActive').lean();
      if (!vendor) throw new AppError('Vendor not found in the Vendor Master', 400);
      if (vendor.isActive === false) throw new AppError(`Vendor "${vendor.name}" is inactive in the Vendor Master`, 400);
      if (current.state === ITEM_VENDOR_STATE.SET && String(current.vendorId) === String(vendor._id)) {
        return asRow(current); // retry / same pick — no change
      }
      // Any ACTIVE Vendor Master vendor (checked above): a previous vendor of the item or a new one — the
      // same rule as the vendor chosen on the PO itself (assertPoVendor).
      if (required && current.state === ITEM_VENDOR_STATE.SET) {
        throw new AppError(`${ref} was approved for vendor "${current.vendorName}" at Step 1.3 — the approved vendor cannot be changed here`, 400);
      }
    }

    const source = required ? ITEM_VENDOR_SOURCE.APPROVED_QUOTATION : ITEM_VENDOR_SOURCE.PO_PREPARATION;
    const set = vendor
      ? { vendorId: vendor._id, vendorName: vendor.name, vendorSource: source, vendorSelectedAt: new Date(), vendorSelectedById: user?._id || null }
      : { vendorId: null, vendorName: '', vendorSource: '', vendorSelectedAt: new Date(), vendorSelectedById: user?._id || null };
    const $set = Object.fromEntries(Object.entries(set).map(([k, v]) => [`items.$[it].${k}`, v]));
    let description;
    if (!vendor) description = `${ref}: vendor selection cleared (was ${current.vendorName})`;
    else if (required) description = `${ref}: approved vendor confirmed — ${vendor.name} (quotation approved before vendors were recorded)`;
    else description = `${ref}: vendor ${current.state === ITEM_VENDOR_STATE.SET ? `changed from ${current.vendorName} to` : 'selected —'} ${vendor.name} (quotation not required)`;

    // Conditional on what was read: indent still PO-ready, item still off any PO
    // and still carrying the vendor it had.
    const res = await PurchaseIndent.updateOne(
      {
        _id: indent._id,
        overallStatus: { $in: PO_CREATABLE_INDENT_STATES },
        items: { $elemMatch: { _id: item._id, procurementStatus: { $ne: ITEM_PROCUREMENT_STATUS.PO_CREATED }, vendorId: item.vendorId ?? null } },
      },
      {
        $set: { ...$set, updatedBy: user?._id },
        $push: { activityTimeline: { action: 'ITEM_VENDOR', description, actorId: user?._id, timestamp: new Date() } },
      },
      { arrayFilters: [{ 'it._id': item._id }] },
    );
    if (!res.matchedCount) throw new AppError(`${ref} was just changed by someone else — refresh and try again`, 409);
    return asRow(itemVendorState(indent, { ...item, ...set }));
  },

  async create(data, user) {
    // Expected Delivery Date + Lead Time are re-derived from the PO Date, never
    // taken from the form as sent (a refusal here burns no draft number).
    const poDate = data.poDate || new Date();
    const delivery = resolvePoDelivery({ ...data, poDate });
    // Every check runs once before a draft number is taken (so a refused request
    // never consumes one) and again inside the transaction, on the latest state.
    const plan = async (session) => {
      // Rule: PO only from Approved Indent + Approved Quotation.
      const indent = await PurchaseIndent.findOne({ _id: data.indentId, isDeleted: { $ne: true } }).session(session || null);
      if (!indent) throw new AppError('Indent not found', 404);
      if (!PO_CREATABLE_INDENT_STATES.includes(indent.overallStatus)) {
        throw new AppError('Purchase Order can only be created after the quotation is approved (Step 1.3)', 400);
      }

      // Rule: one active PO per vendor on an indent. When the indent approved
      // multiple vendors (Step 1.3), each approved vendor may have its own PO, so
      // the guard is scoped to (indent + vendor). For legacy single-vendor indents
      // the scope collapses to one active PO per indent. Only a CANCELLED PO frees
      // the slot — draft/approved/released/received POs all block re-creation.
      const isMultiVendor = (indent.quotationApprovalStep?.approvedVendors?.length || 0) > 0;
      const activePo = await VendorPurchaseOrder.findOne({
        indentId: indent._id,
        ...(isMultiVendor ? { vendorId: data.vendorId } : {}),
        isDeleted: { $ne: true },
        poStatus: { $ne: PO_STATUS.CANCELLED },
      }).select('poNumber draftNumber poStatus vendorName').session(session || null).lean();
      if (activePo) {
        const scope = isMultiVendor ? `vendor ${activePo.vendorName || ''}`.trim() : `Indent ${indent.indentNumber}`;
        throw new AppError(`${scope} already has an active PO (${activePo.poNumber || activePo.draftNumber}). Cancel it before creating a new one.`, 400);
      }

      const party = await resolveVendor(data.vendorId);
      if (!party) throw new AppError('Vendor not found', 404);

      // Finished Goods are sell-side only — never purchasable.
      await assertPurchasable(data.items);

      const poFormatType = data.poFormatType === 'JSL' ? 'JSL' : 'OTHER';
      const { lines, totals } = computeLines(data.items, poFormatType);
      // A line of a SKU bought in a Purchase Unit must be in that unit or its stock unit.
      await assertPurchaseUnits(lines);
      // Single-indent PO: a line naming an indent item must name one of THIS indent (checked as sent),
      // then every line is stamped with this indent.
      assertLinesOnIndents([indent], lines);
      assertItemsApproved([indent], lines);
      lines.forEach((l) => { l.indentId = indent._id; l.indentNumber = indent.indentNumber; });
      // The vendor must be the one fixed for the indent's items (approved quotation
      // / Pending-for-PO pick) — never silently substituted.
      await assertPoVendor([indent], lines, party._id, { poFormatType });
      // Stamp the item-level display reference (Ind-50.1/26-27) from the indent.
      stampLineDisplayNumbers(lines, [indent]);
      // A rate that differs from the vendor's Vendor Master rate needs a reason
      // and goes to Rate Change Approvals (never straight into the Vendor Master).
      const rates = await rateChangeService.planPoRates({
        vendorId: party._id, poFormatType, lines, items: data.items, indents: [indent], session,
      });
      return { indent, party, poFormatType, lines, totals, rates };
    };
    await plan(null);
    const termsAndConditions = await termsToStore(data.termsAndConditions, poTermsFormat(data.poFormatType));
    // Draft-only reference — the final poNumber is assigned on approval so the
    // sequence follows approval order, not draft-creation order.
    const draftNumber = await generateVendorPoDraftNumber(poDate);

    let rateWrites = null;
    const created = await createPoAtomically(async (session) => {
      const { indent, party, poFormatType, lines, totals, rates } = await plan(session);
      const poId = new mongoose.Types.ObjectId();
      rateWrites = await rateChangeService.preparePoRates(rates, { lines, poId, poRef: draftNumber, user });
      const po = await insertPo({
        _id: poId,
        draftNumber,
        poFormatType,
        poDate,
        indentId: indent._id,
        indentNumber: indent.indentNumber,
        indentIds: [indent._id],
        indentNumbers: [indent.indentNumber],
        vendorId: party._id,
        ...vendorSnapshot(party, data),
        deliveryTerms: data.deliveryTerms || '',
        paymentTerms: data.paymentTerms || '',
        leadTime: delivery.leadTime ?? (data.leadTime || ''),
        leadTimeDays: delivery.leadTimeDays ?? null,
        expectedDeliveryDate: delivery.expectedDeliveryDate ?? (data.expectedDeliveryDate || null),
        remarks: data.remarks || '',
        termsAndConditions,
        items: lines,
        ...totals,
        approvalStatus: PO_APPROVAL_STATUS.DRAFT,
        releaseStatus: PO_RELEASE_STATUS.NOT_RELEASED,
        poStatus: PO_STATUS.DRAFT,
        ...submissionFieldsFor(data.saveMode, user),
        newVendorApproval: newVendorStamp(await evaluateNewVendor(party._id, { session })),
        createdBy: user?._id,
        activityTimeline: [{ action: 'CREATE', description: `PO created from ${indent.indentNumber} (draft ${draftNumber}) — ${createdNote(data.saveMode)}`, actorId: user?._id }],
      }, session);
      // Link the indent (approved vendor or items + status roll-up) in the same
      // unit — a failure here fails the PO.
      await linkIndentToPo(indent, party._id, po, draftNumber, user, session);
      // Its rate change requests are part of the same unit too.
      await rateChangeService.commitPoRates(rateWrites, { user, session });
      return po;
    });
    await rateChangeService.afterPoSave(rateWrites, user);
    return created;
  },

  /**
   * Multi-indent PO: one vendor, items drawn from one or more approved indents.
   * Business rule — one PO = one vendor; a PO may combine same-vendor items from
   * several indents. The caller (form) groups items by vendor and submits one
   * vendor group at a time, each item tagged with its source indentId.
   */
  async createMulti(data, user, { requireItemId = true } = {}) {
    const indentIds = [...new Set((data.indentIds || []).map(String))];
    if (!indentIds.length) throw new AppError('Select at least one approved indent', 400);
    if (!data.items?.length) throw new AppError('At least one item is required', 400);
    // Same delivery rule as create() — also covers createFromItems and revise.
    const poDate = data.poDate || new Date();
    const delivery = resolvePoDelivery({ ...data, poDate });

    // Every check runs once before a draft number is taken (so a refused request
    // never consumes one) and again inside the transaction, on the latest state.
    const plan = async (session) => {
      // Load + validate every selected indent.
      const indents = await PurchaseIndent.find({ _id: { $in: indentIds }, isDeleted: { $ne: true } }).session(session || null);
      if (indents.length !== indentIds.length) throw new AppError('One or more indents not found', 404);
      const indentById = new Map(indents.map((i) => [String(i._id), i]));
      for (const ind of indents) {
        if (!PO_CREATABLE_INDENT_STATES.includes(ind.overallStatus)) {
          throw new AppError(`Indent ${ind.indentNumber} is not ready for PO (approve its quotation first)`, 400);
        }
      }

      const party = await resolveVendor(data.vendorId);
      if (!party) throw new AppError('Vendor not found', 400);

      // Every item row must belong to one of the selected indents.
      if (data.items.some((it) => !indentById.has(String(it.indentId || '')))) {
        throw new AppError('Every PO item must belong to one of the selected indents', 400);
      }

      // Conflict guard, scoped per indent:
      //  - Multi-vendor (approvedVendors) indents keep the "one active PO per (indent,
      //    vendor)" rule, since items are committed at the vendor grain.
      //  - Item-level indents reject only the specific items already on an active PO,
      //    so the same indent's remaining approved items can still be POed separately.
      for (const ind of indents) {
        const isMulti = (ind.quotationApprovalStep?.approvedVendors?.length || 0) > 0;
        if (isMulti) {
          const activePo = await VendorPurchaseOrder.findOne({
            $or: [{ indentIds: ind._id }, { indentId: ind._id }],
            vendorId: party._id,
            isDeleted: { $ne: true },
            poStatus: { $ne: PO_STATUS.CANCELLED },
          }).select('poNumber draftNumber').session(session || null).lean();
          if (activePo) {
            throw new AppError(`Indent ${ind.indentNumber} already has an active PO (${activePo.poNumber || activePo.draftNumber}) for this vendor. Cancel it before creating a new one.`, 400);
          }
        } else {
          const { ids: poedIds, skus: poedSkus } = await activePoedItemIds(ind._id, { session });
          const offenders = data.items
            .filter((it) => String(it.indentId) === String(ind._id))
            .filter((it) => (it.indentItemId && poedIds.has(String(it.indentItemId)))
              || (!it.indentItemId && it.skuCode && poedSkus.has(String(it.skuCode).toUpperCase())));
          if (offenders.length) {
            const names = offenders.map((o) => o.itemName || o.skuCode).filter(Boolean).join(', ');
            throw new AppError(`Already on an active PO for ${ind.indentNumber}: ${names}. Refresh and try again.`, 400);
          }
        }
      }

      await assertPurchasable(data.items);

      const poFormatType = data.poFormatType === 'JSL' ? 'JSL' : 'OTHER';
      const { lines, totals } = computeLines(data.items, poFormatType);
      // A line of a SKU bought in a Purchase Unit must be in that unit or its stock unit.
      await assertPurchaseUnits(lines);
      lines.forEach((l) => {
        if (!l.indentNumber && l.indentId) l.indentNumber = indentById.get(String(l.indentId))?.indentNumber || '';
      });
      assertLinesOnIndents(indents, lines, { requireItemId });
      assertItemsApproved(indents, lines);
      // One PO = one vendor, and it must be the vendor fixed (or an eligible vendor) for every item on it.
      await assertPoVendor(indents, lines, party._id, { poFormatType });
      // Stamp each line's item-level display reference from its source indent item.
      stampLineDisplayNumbers(lines, indents);

      const orderedIndents = indentIds.map((id) => indentById.get(id)).filter(Boolean);
      // A rate that differs from the vendor's Vendor Master rate needs a reason
      // and goes to Rate Change Approvals (never straight into the Vendor Master).
      const rates = await rateChangeService.planPoRates({
        vendorId: party._id, poFormatType, lines, items: data.items, indents, session,
      });
      return { party, poFormatType, lines, totals, orderedIndents, rates };
    };
    await plan(null);
    const termsAndConditions = await termsToStore(data.termsAndConditions, poTermsFormat(data.poFormatType));
    // Draft-only reference — the final poNumber is assigned on approval so the
    // sequence follows approval order, not draft-creation order.
    const draftNumber = await generateVendorPoDraftNumber(poDate);

    let rateWrites = null;
    const created = await createPoAtomically(async (session) => {
      const { party, poFormatType, lines, totals, orderedIndents, rates } = await plan(session);
      const poId = new mongoose.Types.ObjectId();
      rateWrites = await rateChangeService.preparePoRates(rates, { lines, poId, poRef: draftNumber, user });
      const po = await insertPo({
        _id: poId,
        draftNumber,
        poFormatType,
        poDate,
        indentId: orderedIndents[0]._id,
        indentNumber: orderedIndents[0].indentNumber,
        indentIds: orderedIndents.map((i) => i._id),
        indentNumbers: orderedIndents.map((i) => i.indentNumber),
        vendorId: party._id,
        ...vendorSnapshot(party, data),
        deliveryTerms: data.deliveryTerms || '',
        paymentTerms: data.paymentTerms || '',
        leadTime: delivery.leadTime ?? (data.leadTime || ''),
        leadTimeDays: delivery.leadTimeDays ?? null,
        expectedDeliveryDate: delivery.expectedDeliveryDate ?? (data.expectedDeliveryDate || null),
        remarks: data.remarks || '',
        termsAndConditions,
        items: lines,
        ...totals,
        approvalStatus: PO_APPROVAL_STATUS.DRAFT,
        releaseStatus: PO_RELEASE_STATUS.NOT_RELEASED,
        poStatus: PO_STATUS.DRAFT,
        ...submissionFieldsFor(data.saveMode, user),
        newVendorApproval: newVendorStamp(await evaluateNewVendor(party._id, { session })),
        createdBy: user?._id,
        activityTimeline: [{ action: 'CREATE', description: `PO created from ${orderedIndents.map((i) => i.indentNumber).join(', ')} (draft ${draftNumber}) — ${createdNote(data.saveMode)}`, actorId: user?._id }],
      }, session);
      // Link every involved indent and recompute its status in the same unit — a
      // failure on any indent fails the PO.
      for (const ind of orderedIndents) {
        await linkIndentToPo(ind, party._id, po, draftNumber, user, session);
      }
      // Its rate change requests are part of the same unit too.
      await rateChangeService.commitPoRates(rateWrites, { user, session });
      return po;
    });
    await rateChangeService.afterPoSave(rateWrites, user);
    return created;
  },

  /**
   * Item-wise PO creation from the New PO form's "Approved Item(s)" picker. The
   * client sends one vendor + a hand-picked set of approved items (each tagged with
   * its source indentId / indentItemId). We derive the distinct source indents and
   * delegate to createMulti, which enforces "one PO = one vendor", the per-item
   * already-PO'd guard, and the indent status roll-up. The same indent can thus
   * feed several POs (different items → different vendors), one PO at a time.
   */
  async createFromItems(data, user) {
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new AppError('Select at least one approved item', 400);
    if (items.some((it) => !it.indentId)) throw new AppError('Every selected item must reference its source indent', 400);
    const indentIds = [...new Set(items.map((it) => String(it.indentId)))];
    return this.createMulti({ ...data, indentIds }, user);
  },

  /**
   * Render a PO PDF from in-progress form data WITHOUT saving anything. Used by the
   * "Preview PDF" button so the user can review before Save-as-Draft. Reuses the
   * same JSL / OTHER builders as the released-PO PDF, so the layout matches 1:1.
   */
  async previewPdf(data = {}) {
    const poFormatType = data.poFormatType === 'JSL' ? 'JSL' : 'OTHER';
    const { lines, totals } = computeLines(data.items || [], poFormatType);

    // Vendor snapshot — prefer the explicit form fields, fall back to a lookup by id.
    let party = null;
    if (data.vendorId) { try { party = await resolveVendor(data.vendorId); } catch { /* preview is best-effort */ } }

    // Print the dates a save would store; an unfinished pair prints as typed.
    const poDate = data.poDate || new Date();
    let delivery = {};
    try { delivery = resolvePoDelivery({ ...data, poDate }); } catch { /* preview is best-effort */ }

    const poLike = {
      poNumber: data.poNumber || 'DRAFT — PREVIEW',
      poFormatType,
      poDate,
      expectedDeliveryDate: delivery.expectedDeliveryDate ?? (data.expectedDeliveryDate || null),
      ...vendorSnapshot(party, data),
      deliveryTerms: data.deliveryTerms || '',
      paymentTerms: data.paymentTerms || '',
      leadTime: delivery.leadTime ?? (data.leadTime || ''),
      remarks: data.remarks || '',
      // Blank prints the format's default, same as a saved PO.
      termsAndConditions: normalizePoTerms(data.termsAndConditions),
      items: lines,
      ...totals,
    };

    // Company header + signatory images (same source as the saved-PO PDF).
    return buildPoPdfBuffer(poLike, await loadPdfCompany());
  },

  async getAll(query) {
    // submissionStatus: a PO with no value is submitted (poSubmission.js), so
    // SUBMITTED means "not NOT_SUBMITTED" rather than an equality match.
    const { submissionStatus, ...rest } = query || {};
    const submissionFilter = submissionStatus === PO_SUBMISSION_STATUS.NOT_SUBMITTED ? NOT_SUBMITTED_FILTER
      : submissionStatus === PO_SUBMISSION_STATUS.SUBMITTED ? SUBMITTED_FILTER : {};
    const features = new ApiFeatures(
      VendorPurchaseOrder.find({ isDeleted: { $ne: true }, ...submissionFilter }),
      rest,
    )
      .filter()
      .search(['poNumber', 'draftNumber', 'indentNumber', 'vendorName'])
      .sort()
      .select()
      .paginate()
      .populateRefs([{ path: 'createdBy', select: 'name' }]);
    return features.exec();
  },

  async getById(id) {
    // vendorId is intentionally NOT populated — it may reference either the Vendor
    // master or the legacy Party master. The PO stores vendor* snapshot fields for
    // display, and keeping the raw id lets the edit form re-match it.
    const po = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } })
      .populate('createdBy', 'name')
      .lean();
    if (!po) throw new AppError('Purchase Order not found', 404);
    // Resolve the "revised as" link by query so the cancelled PO stays unmutated.
    const revision = await VendorPurchaseOrder.findOne({ revisedFromPoId: po._id, isDeleted: { $ne: true } })
      .select('poNumber poStatus').sort({ createdAt: -1 }).lean();
    if (revision) { po.revisedToPoId = revision._id; po.revisedToPoNumber = revision.poNumber; }
    return po;
  },

  async getStats() {
    const rows = await VendorPurchaseOrder.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          total:           { $sum: 1 },
          approved:        { $sum: { $cond: [{ $eq: ['$approvalStatus', PO_APPROVAL_STATUS.APPROVED] }, 1, 0] } },
          released:        { $sum: { $cond: [{ $eq: ['$releaseStatus', PO_RELEASE_STATUS.RELEASED] }, 1, 0] } },
          // Approved, not yet released to the supplier (Step 1.4 Release PO).
          pendingRelease:  { $sum: { $cond: [{ $and: [
            { $eq: ['$approvalStatus', PO_APPROVAL_STATUS.APPROVED] }, { $eq: ['$poStatus', PO_STATUS.APPROVED] },
          ] }, 1, 0] } },
          partialReceived: { $sum: { $cond: [{ $eq: ['$poStatus', PO_STATUS.PARTIAL_RECEIVED] }, 1, 0] } },
          fullyReceived:   { $sum: { $cond: [{ $eq: ['$poStatus', PO_STATUS.FULLY_RECEIVED] }, 1, 0] } },
          // Drafts (not cancelled): kept back by the buyer vs waiting in PO Approval.
          notSubmitted:    { $sum: { $cond: [{ $and: [
            { $eq: ['$approvalStatus', PO_APPROVAL_STATUS.DRAFT] }, { $ne: ['$poStatus', PO_STATUS.CANCELLED] },
            { $eq: ['$submissionStatus', PO_SUBMISSION_STATUS.NOT_SUBMITTED] },
          ] }, 1, 0] } },
          awaitingApproval: { $sum: { $cond: [{ $and: [
            { $eq: ['$approvalStatus', PO_APPROVAL_STATUS.DRAFT] }, { $ne: ['$poStatus', PO_STATUS.CANCELLED] },
            { $ne: ['$submissionStatus', PO_SUBMISSION_STATUS.NOT_SUBMITTED] },
          ] }, 1, 0] } },
          totalValue:      { $sum: '$grandTotal' },
        },
      },
    ]);
    return rows[0] || { total: 0, approved: 0, released: 0, pendingRelease: 0, partialReceived: 0, fullyReceived: 0, notSubmitted: 0, awaitingApproval: 0, totalValue: 0 };
  },

  async update(id, data, user) {
    const po = await findOrThrow(id);
    if (po.approvalStatus !== PO_APPROVAL_STATUS.DRAFT) {
      throw new AppError('Only draft purchase orders can be edited', 400);
    }
    const vendorChanged = !!data.vendorId && String(data.vendorId) !== String(po.vendorId);
    if (vendorChanged) {
      const party = await resolveVendor(data.vendorId);
      if (!party) throw new AppError('Vendor not found', 404);
      Object.assign(po, { vendorId: party._id }, vendorSnapshot(party, data));
    }
    // `submit: true` — "Save & Submit for Approval" from the edit form: the edit
    // and the submission land in the one conditional save below.
    const { vendorId: _v, items, submit, ...rest } = data;
    const submitting = submit === true && !isPoSubmitted(po);
    let newLines = null;
    Object.assign(po, rest); // applies poFormatType (if sent) before recompute
    // Any date change re-derives the delivery pair from the (possibly new) PO
    // Date: a sent Expected Delivery Date wins, else a sent Lead Time moves the
    // date, else the stored date stays and the Lead Time follows it.
    if (['poDate', 'expectedDeliveryDate', 'leadTimeDays'].some((k) => k in data)) {
      const leadOnly = !('expectedDeliveryDate' in data) && data.leadTimeDays != null;
      const delivery = resolvePoDelivery({
        poDate: po.poDate,
        expectedDeliveryDate: leadOnly ? null : po.expectedDeliveryDate,
        leadTimeDays: data.leadTimeDays,
      });
      if (delivery.leadTimeDays != null) Object.assign(po, delivery);
    }
    if (items) {
      // A draft edit may change, drop or add plain lines, but never attach an
      // indent item that isn't already on this PO — that would skip the
      // already-on-a-PO check, the item link and the vendor check. New indent
      // items go on a new PO from Pending for PO.
      const onPo = new Set((po.items || []).filter((l) => l.indentItemId).map((l) => String(l.indentItemId)));
      const poIndents = new Set((po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean).map(String));
      const foreign = items.find((it) => (it.indentItemId && !onPo.has(String(it.indentItemId)))
        || (it.indentId && !poIndents.has(String(it.indentId))));
      if (foreign) {
        throw new AppError(`"${foreign.itemName || foreign.skuCode || 'An item'}" is not on this PO — raise a new PO for it from Pending for PO`, 400);
      }
      await assertPurchasable(items);
      const { lines, totals } = computeLines(items, po.poFormatType);
      await assertPurchaseUnits(lines);
      carryLineIds(po.items, lines);
      newLines = lines;
      Object.assign(po, totals);
    }
    // A draft edit must not move the PO off the vendor fixed for its items.
    let rateWrites = null;
    if (data.vendorId || items) {
      const indentIds = (po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean);
      const indents = await PurchaseIndent.find({ _id: { $in: indentIds }, isDeleted: { $ne: true } }).lean();
      const previousLines = po.items.map((l) => (l.toObject ? l.toObject() : { ...l }));
      const rateLines = newLines || previousLines.map((l) => ({ ...l }));
      // Lines naming an indent item must name one of this PO's indents (same SKU); a vendor change must
      // land on an active Vendor Master vendor, JSL POs stay on Jindal.
      assertLinesOnIndents(indents, rateLines);
      await assertPoVendor(indents, rateLines, po.vendorId, {
        checkEligibility: vendorChanged, ownPoId: po._id, poFormatType: po.poFormatType,
      });
      // A rate that differs from the vendor's rate needs a reason and goes to
      // Rate Change Approvals; an open request the edit no longer stands behind
      // is withdrawn. A refusal here saves nothing.
      const ratePlan = await rateChangeService.planPoRates({
        vendorId: po.vendorId, poFormatType: po.poFormatType, lines: rateLines, items: items || [], indents, poId: po._id,
      });
      rateWrites = await rateChangeService.preparePoRates(ratePlan, {
        lines: rateLines, poId: po._id, poRef: po.poNumber || po.draftNumber || '', user, previousLines,
      });
      po.items = rateLines;
    }
    // The new-vendor rule is judged again on the vendor this draft now goes to.
    po.newVendorApproval = newVendorStamp(await evaluateNewVendor(po.vendorId));
    // Terms sent blank go back to the format's (current) default.
    if ('termsAndConditions' in data) po.termsAndConditions = await termsToStore(data.termsAndConditions, po.poFormatType);
    // Drop a PDF stored by an earlier preview so the next one shows this edit.
    po.poPdfUrl = '';
    po.poPdfFileName = '';
    po.updatedBy = user?._id;
    po.activityTimeline.push({ action: 'UPDATE', description: 'Draft PO updated', actorId: user?._id });
    if (submitting) {
      Object.assign(po, submissionFieldsFor('SUBMIT', user));
      po.activityTimeline.push({ action: 'SUBMIT', description: 'Submitted for approval', actorId: user?._id });
    }
    // "Save & Submit" runs exactly the checks of POST /:id/submit (assertPoSubmittable) on the PO as
    // it will be saved — a draft can never reach PO Approval by this route with less.
    if (submitting) await assertPoSubmittable(po);
    // Save only while the PO is still a draft: an approval / rejection / delete
    // that landed after this edit read the PO wins, instead of the edit changing
    // an approved PO underneath it.
    po.$where = { approvalStatus: PO_APPROVAL_STATUS.DRAFT, isDeleted: { $ne: true } };
    let saved;
    try {
      saved = await po.save();
    } catch (err) {
      if (['DocumentNotFoundError', 'VersionError', 'ParallelSaveError'].includes(err?.name)) {
        throw new AppError(`PO ${po.poNumber || po.draftNumber || ''} was just approved, rejected or deleted — refresh and try again`.replace('  ', ' '), 409);
      }
      throw err;
    }
    // The vendor this draft supplied to its indent items (chosen on the PO) follows a vendor change.
    if (vendorChanged) await purchaseOrderService._restampItemVendors(saved);
    // The PO cannot be approved with an unapproved rate whatever happens here
    // (approve() re-checks the live rates and requests), so a failure to record
    // the request is reported rather than leaving a half-saved edit unnoticed.
    if (rateWrites) {
      try {
        await rateChangeService.commitPoRates(rateWrites, { user });
      } catch (err) {
        logger.error(`[po] rate change requests for ${po.draftNumber} not recorded: ${err.message}`);
        throw new AppError('The draft was saved, but its rate change request could not be recorded — save it again', 500);
      }
      await rateChangeService.afterPoSave(rateWrites, user);
    }
    return saved;
  },

  /**
   * Change ONLY a PO's Terms & Conditions (PO detail "Edit Terms & Conditions").
   * Allowed until the PO is released: a draft by anyone who may edit drafts, an
   * approved PO by the MD only (`canEditApproved`, checked by the controller) —
   * the terms were part of what was approved. A released PO's PDF is the copy
   * the vendor received, so its terms are final. Blank resets to the default.
   */
  async updateTerms(id, data, user, { canEditApproved = false } = {}) {
    const po = await findOrThrow(id);
    if (po.poStatus === PO_STATUS.CANCELLED) {
      throw new AppError('This PO is cancelled — revise it to change its terms', 400);
    }
    if (po.releaseStatus === PO_RELEASE_STATUS.RELEASED) {
      throw new AppError('This PO is already released — its terms are on the PDF the vendor received and cannot be changed', 400);
    }
    if (po.approvalStatus === PO_APPROVAL_STATUS.APPROVED && !canEditApproved) {
      throw new AppError('Only the MD can change the terms of an approved PO', 403);
    }
    if (![PO_APPROVAL_STATUS.DRAFT, PO_APPROVAL_STATUS.APPROVED].includes(po.approvalStatus)) {
      throw new AppError(`The terms of a ${String(po.approvalStatus).toLowerCase()} PO cannot be changed`, 400);
    }

    const terms = await termsToStore(data.termsAndConditions, po.poFormatType);
    if (terms === po.termsAndConditions) return po;
    // Only these fields change, and only while the PO is still in the state
    // checked above (an approval / release / cancel that lands first wins).
    const updated = await VendorPurchaseOrder.findOneAndUpdate(
      {
        _id: po._id,
        isDeleted: { $ne: true },
        approvalStatus: po.approvalStatus,
        releaseStatus: { $ne: PO_RELEASE_STATUS.RELEASED },
        poStatus: { $ne: PO_STATUS.CANCELLED },
      },
      {
        $set: { termsAndConditions: terms, updatedBy: user?._id, poPdfUrl: '', poPdfFileName: '' },
        $push: { activityTimeline: { action: 'UPDATE_TERMS', description: 'Terms & Conditions updated', actorId: user?._id } },
      },
      { new: true },
    );
    if (!updated) {
      throw new AppError(`PO ${po.poNumber || po.draftNumber || ''} was just approved, released or cancelled — refresh and try again`.replace('  ', ' '), 409);
    }
    return updated;
  },

  /**
   * Delete a PO. A draft simply goes; an approved / released / cancelled one
   * needs a reason (procurement.deletePurchaseOrder) and goes only while no
   * follow-up, PI, advance, GRN, invoice or voucher rests on it. Either way its
   * rate changes are withdrawn and the indent items it held are released.
   */
  /**
   * Submit a saved draft for approval (poSubmission.js). It moves into PO
   * Approval as it is — nothing is approved, numbered or released here. Only a
   * live, not-yet-submitted draft; submitting one that is already submitted is a
   * no-op (a retried click). Conditional on the state read, so it cannot land on
   * a PO that was deleted or cancelled in the meantime.
   */
  async submit(id, user) {
    const po = await findOrThrow(id);
    const ref = po.poNumber || po.draftNumber || '';
    if (po.approvalStatus !== PO_APPROVAL_STATUS.DRAFT || po.poStatus === PO_STATUS.CANCELLED) {
      throw new AppError(`PO ${ref} is ${po.poStatus === PO_STATUS.CANCELLED ? 'cancelled' : po.approvalStatus.toLowerCase()} — only a draft can be submitted for approval`.replace('  ', ' '), 400);
    }
    if (isPoSubmitted(po)) return po;
    // The same gate as PATCH /:id {submit:true}: quantities, indent lines, eligible vendors (poLines.js,
    // assertPoVendor).
    await assertPoSubmittable(po);
    const newVendorApproval = newVendorStamp(await evaluateNewVendor(po.vendorId));
    const updated = await VendorPurchaseOrder.findOneAndUpdate(
      {
        _id: po._id, isDeleted: { $ne: true }, approvalStatus: PO_APPROVAL_STATUS.DRAFT,
        poStatus: { $ne: PO_STATUS.CANCELLED }, ...NOT_SUBMITTED_FILTER,
      },
      {
        $set: { ...submissionFieldsFor('SUBMIT', user), newVendorApproval, updatedBy: user?._id },
        $push: { activityTimeline: { action: 'SUBMIT', description: 'Submitted for approval', actorId: user?._id, timestamp: new Date() } },
      },
      { new: true },
    );
    if (updated) return updated;
    const now = await VendorPurchaseOrder.findOne({ _id: po._id, isDeleted: { $ne: true } });
    if (now && now.approvalStatus === PO_APPROVAL_STATUS.DRAFT && isPoSubmitted(now)) return now;
    throw new AppError(`PO ${ref} was just changed by someone else — refresh and try again`.replace('  ', ' '), 409);
  },

  async remove(id, user, { reason } = {}) {
    const po = await findOrThrow(id);
    const draft = po.approvalStatus === PO_APPROVAL_STATUS.DRAFT;
    const label = `Purchase Order ${po.poNumber || po.draftNumber || ''}`.trim();
    const why = draft ? String(reason || '').trim() : deleteReason(reason, label);
    assertNothingAfter(label, await laterStepsOf.po(po._id));
    // The indent slots this PO holds — released below, given back on restore.
    const indentIds = (po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean);
    const links = (await PurchaseIndent.find({ _id: { $in: indentIds }, isDeleted: { $ne: true } }).lean())
      .map((ind) => ({ ...indentLinksOf(ind, po._id), indentNumber: ind.indentNumber || '' }))
      .filter((l) => l.vendors.length || l.items.length);
    po.isDeleted = true;
    po.deletedAt = new Date();
    po.deletedBy = user?._id;
    po.activityTimeline.push({ action: 'DELETE', description: why ? `Purchase order deleted. Reason: ${why}` : 'Purchase order deleted', actorId: user?._id });
    const saved = await po.save();
    await rateChangeService.withdrawForPo(po._id, `PO ${po.poNumber || po.draftNumber || ''} was deleted`.trim(), user);
    await notificationsService.settleByRef(poApprovalRefKey(po._id));
    await purchaseOrderService._releaseIndentLinks(po, user, 'deleted');
    // Pending rate changes stay withdrawn on restore (send them again if needed).
    await binDeleted('purchaseOrder', VendorPurchaseOrder, po, {
      title: po.poNumber || po.draftNumber || 'Purchase Order',
      subtitle: [po.vendorName, po.grandTotal ? inr(po.grandTotal) : '', po.indentNumber].filter(Boolean).join(' · '),
      keywords: [po.draftNumber, po.poNumber, (po.items || []).map((it) => [it.itemName, it.skuCode])],
      reason: why,
      user,
      ...(links.length ? {
        before: [binPlan.hook('procurement.po.checkIndents', { poId: po._id, links })],
        after: [binPlan.hook('procurement.po.relinkIndents', { poId: po._id, links })],
      } : {}),
    });
    return saved;
  },

  // `permissions` — the caller's effective permission set (the route passes
  // req.userPermissions, which includes Delegation Suite session grants); left
  // out, it is computed from the user record. Either way the service itself
  // enforces who may decide — procurement.approve, or being a doer of the PO
  // Approval step in Doer Assignment — and maker-checker (poApproval.js).
  async approve(id, data, user, { permissions, autoRelease = false } = {}) {
    const approved = data.decision !== 'REJECTED';
    // autoRelease: "Send for PO Release" — the PO is approved as it is sent (there is
    // no separate PO approval step any more), so the approver / maker-checker checks
    // do not apply. A NEW-vendor PO still waits for the MD / purchase approver, and a
    // line with a pending rate change still blocks it (assertPoRatesApproved).
    if (autoRelease && !approved) throw new AppError('Only an approval can be automatic', 400);
    const perms = permissions || await computeEffectivePermissions(user);
    // Who may decide depends on the PO:
    //   - a PO for a NEW vendor (approvers/newVendorRule.js): only the MD or the
    //     purchase approver — either one is enough (one decision);
    //   - any other PO: a procurement.approve holder, or a doer / buddy of the PO
    //     Approval step in Doer Assignment (Doer Assignment decides who approves
    //     POs) — who may decide even a PO they prepared (poApproval.js).
    const designated = isDesignatedApprover(user);
    let checkedAt = null;
    const current = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    const newVendor = !current ? false
      : current.approvalStatus === PO_APPROVAL_STATUS.DRAFT ? await poNeedsNewVendorApproval(current)
        : current.newVendorApproval?.isRequired === true;
    const isApprovalDoer = newVendor
      ? false
      : await isStepDoer({ ...PO_APPROVAL_STEP, entityId: id, userId: user?._id });
    if (autoRelease && newVendor) return current; // waits for the MD / purchase approver
    if (!autoRelease && (newVendor ? !designated : !canApprovePos(perms, { isApprovalDoer }))) {
      throw new AppError(newVendor ? NEW_VENDOR_APPROVE_FORBIDDEN : PO_APPROVE_FORBIDDEN, 403);
    }
    const approval = {
      decidedBy: user?.name || '',
      decidedById: user?._id,
      decidedAt: new Date(),
      remarks: data.remarks || '',
    };

    // Atomically flip DRAFT → APPROVED/REJECTED, filtered on approvalStatus still
    // being DRAFT. MongoDB applies findOneAndUpdate as a single atomic operation
    // per document, so of two concurrent approve calls on the same PO only one can
    // match-and-flip; the other's filter re-evaluates against the now-updated doc,
    // finds no match, and falls through to the "not draft" error below — so only
    // one caller ever proceeds to mint a poNumber.
    //
    // Approving also needs every line's rate to be the vendor's rate or an
    // approved rate change (Rate Change Approvals). The flip is conditional on
    // the PO being exactly as checked (updatedAt), so a draft edit landing in
    // between can't slip an unchecked rate through.
    //
    // Only a SUBMITTED draft can be decided (poSubmission.js): a draft the buyer
    // saved but has not submitted is still their working copy. The flip filters
    // on it too, so a draft can never be decided in the same instant it is
    // saved back as not submitted.
    //
    // Maker-checker: whoever created, edited or submitted the PO cannot decide
    // it (the MD excepted). The flip is conditional on the PO being exactly as
    // checked (updatedAt) and on the creator / submitter not being this user,
    // so an edit or a re-submission landing in between can't slip through.
    if (current?.approvalStatus === PO_APPROVAL_STATUS.DRAFT && !isPoSubmitted(current)) {
      throw new AppError(NOT_SUBMITTED_APPROVE_MESSAGE, 400);
    }
    const makerFilter = {};
    if (current?.approvalStatus === PO_APPROVAL_STATUS.DRAFT) {
      const block = autoRelease ? null : poApprovalBlock(user, current, perms, { newVendor, designated, isApprovalDoer });
      if (block) throw new AppError(block.message, block.status);
      // isApprovalDoer is already false for a new-vendor PO (full maker-checker there).
      if (!autoRelease && makerCheckApplies(user, { isApprovalDoer })) {
        makerFilter.createdBy = { $ne: user._id };
        makerFilter.submittedById = { $ne: user._id };
      }
      checkedAt = current.updatedAt;
    }
    if (approved && current?.approvalStatus === PO_APPROVAL_STATUS.DRAFT) {
      await rateChangeService.assertPoRatesApproved(current);
    }
    const claimed = await VendorPurchaseOrder.findOneAndUpdate(
      {
        _id: id, isDeleted: { $ne: true }, approvalStatus: PO_APPROVAL_STATUS.DRAFT,
        ...SUBMITTED_FILTER,
        ...makerFilter,
        ...(checkedAt ? { updatedAt: checkedAt } : {}),
      },
      {
        $set: {
          approvalStatus: approved ? PO_APPROVAL_STATUS.APPROVED : PO_APPROVAL_STATUS.REJECTED,
          poStatus: approved ? PO_STATUS.APPROVED : PO_STATUS.DRAFT,
          approval,
          updatedBy: user?._id,
        },
      },
      { new: true },
    );
    if (!claimed) {
      const now = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } }).select('approvalStatus submissionStatus createdBy submittedById activityTimeline approval poNumber draftNumber').lean();
      if (!now) throw new AppError('Purchase Order not found', 404);
      if (now.approvalStatus === PO_APPROVAL_STATUS.DRAFT && !isPoSubmitted(now)) {
        throw new AppError(NOT_SUBMITTED_APPROVE_MESSAGE, 400);
      }
      const lateBlock = now.approvalStatus === PO_APPROVAL_STATUS.DRAFT && !autoRelease ? poApprovalBlock(user, now, perms, { newVendor, designated, isApprovalDoer }) : null;
      if (lateBlock) throw new AppError(lateBlock.message, lateBlock.status);
      if (now.approvalStatus === PO_APPROVAL_STATUS.DRAFT) {
        throw new AppError('This PO was changed while it was being approved — refresh and approve again', 409);
      }
      // Already decided — by someone else a moment ago (the other approver), or earlier. Name them, change nothing.
      const decided = now.approvalStatus === PO_APPROVAL_STATUS.APPROVED ? 'approved' : String(now.approvalStatus || '').toLowerCase();
      const by = now.approval?.decidedBy ? ` by ${now.approval.decidedBy}` : '';
      const at = now.approval?.decidedAt ? ` on ${fmtDate(now.approval.decidedAt)}` : '';
      throw new AppError(`PO ${now.poNumber || now.draftNumber || ''} was already ${decided}${by}${at} — only a draft PO can be approved or rejected, nothing was changed`.replace('PO  ', 'PO '), 400);
    }

    // The final PO number is minted here, on approval — not at draft creation —
    // so the sequence follows approval order (generateVendorPoNumber's counter
    // increment is atomic, so concurrent approvals of different POs never collide).
    if (approved && !claimed.poNumber) {
      claimed.poNumber = await generateVendorPoNumber(claimed.poDate || new Date());
    }
    claimed.activityTimeline.push({
      action: approved ? 'APPROVE' : 'REJECT',
      description: approved
        ? (autoRelease ? `PO sent for release — approved automatically, assigned ${claimed.poNumber}` : `PO approved — assigned ${claimed.poNumber}`)
        : 'PO rejected',
      actorId: user?._id,
    });
    const saved = await claimed.save();

    // Decided: the approvers' "awaiting approval" notifications are settled for
    // both of them at once, and (new-vendor POs) the preparer is told who decided.
    await notificationsService.settleByRef(poApprovalRefKey(saved._id));
    if (newVendor) await newVendorPoApprovalService.notifyDecision(saved, approved, user);

    if (approved) {
      try { await syncIndentPoNumber(saved, user); }
      catch (err) { logger.error(`[po] indent poNumber sync failed for ${saved.poNumber}: ${err.message}`); }
      // Vendor Master + Pricing History are updated only once the PO is approved
      // (never from a draft that may still be edited, rejected or deleted), so
      // every PO-sourced history row carries the final PO number.
      await pricingHistoryService.recordPoLines(saved, user);
    } else {
      await rateChangeService.withdrawForPo(saved._id, `PO ${saved.draftNumber || ''} was rejected`.trim(), user);
    }

    return saved;
  },

  /**
   * Generate the PO PDF, store to S3 (or local fallback) and persist its URL.
   *
   * A released PO's stored PDF is the copy the vendor received, so an on-demand
   * request (Preview / Download PDF) hands that file back instead of re-rendering
   * it — a later Company Settings change (e.g. a new signature or stamp) never
   * silently rewrites an issued PO. Only release()/bulkRelease() pass
   * `{ regenerate: true }`, to render the release copy itself.
   */
  async generatePdf(id, { regenerate = false } = {}) {
    const po = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    if (!po) throw new AppError('Purchase Order not found', 404);
    const fileName = `${String(po.poNumber || 'PO').replace(/[^\w.-]/g, '_')}.pdf`;
    if (!regenerate && po.releaseStatus === PO_RELEASE_STATUS.RELEASED && po.poPdfUrl) {
      return { poPdfUrl: po.poPdfUrl, poPdfFileName: po.poPdfFileName || fileName };
    }

    const buffer = await buildPoPdfBuffer(po, await loadPdfCompany());

    let poPdfUrl;
    if (s3Enabled) {
      const key = buildKey('purchase-orders', fileName);
      await uploadBuffer({ buffer, key, contentType: 'application/pdf' });
      poPdfUrl = `${SERVER_BASE}/api/v1/uploads/file?key=${encodeURIComponent(key)}`;
    } else {
      const dir = path.resolve(process.cwd(), 'uploads', 'purchase-orders');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const fp = path.join(dir, `${Date.now()}-${fileName}`);
      fs.writeFileSync(fp, buffer);
      poPdfUrl = `${SERVER_BASE}/uploads/purchase-orders/${path.basename(fp)}`;
    }
    await VendorPurchaseOrder.updateOne({ _id: id }, { $set: { poPdfUrl, poPdfFileName: fileName } });
    return { poPdfUrl, poPdfFileName: fileName };
  },

  async release(id, data, user) {
    const po = await findOrThrow(id);
    if (po.approvalStatus !== PO_APPROVAL_STATUS.APPROVED) {
      throw new AppError('PO must be approved before it can be released', 400);
    }
    if (po.releaseStatus === PO_RELEASE_STATUS.RELEASED) {
      throw new AppError('PO is already released', 400);
    }

    po.releaseStatus = PO_RELEASE_STATUS.RELEASED;
    po.poStatus = PO_STATUS.RELEASED_TO_VENDOR;
    po.releasedBy = user?.name || '';
    po.releasedById = user?._id;
    po.releasedAt = new Date();
    // Step 1.5 — open the material follow-up window.
    po.followUpStatus = PO_FOLLOWUP_STATUS.PENDING;
    // The vendor's initial commitment is captured at PO creation now (required);
    // this auto-estimate is only a fallback for legacy POs that somehow still
    // have none by release time — it must never overwrite a real commitment.
    if (!po.expectedDeliveryDate) {
      const leadDays = parseLeadDays(po.leadTime);
      if (leadDays > 0) {
        po.expectedDeliveryDate = new Date(po.releasedAt.getTime() + leadDays * 86400000);
      }
    }
    if (data.supplierAcknowledgement) po.supplierAcknowledgement = data.supplierAcknowledgement;
    await pinLegacyTerms(po);
    if (data.remarks) po.remarks = data.remarks;
    po.updatedBy = user?._id;
    po.activityTimeline.push({ action: 'RELEASE', description: 'PO released to vendor', actorId: user?._id });
    await po.save();

    // Generate + store the PDF (non-fatal — release stands even if PDF fails;
    // the email below needs this URL to attach it, so it happens first).
    try {
      const { poPdfUrl, poPdfFileName } = await this.generatePdf(id, { regenerate: true });
      po.poPdfUrl = poPdfUrl;
      po.poPdfFileName = poPdfFileName;
    } catch (err) { logger.error(`[po] PDF generation failed for ${po.poNumber}: ${err.message}`); }

    // Email the vendor (non-fatal — the release itself already stands either way).
    if (data.sendEmail) {
      try {
        await sendReleaseEmail(po, { message: data.emailMessage, extraCc: data.ccEmails, extraBcc: data.bccEmails });
        po.supplierEmailSent = true;
        po.supplierEmailSentAt = new Date();
        po.activityTimeline.push({ action: 'EMAIL_SENT', description: `PO email sent to ${po.vendorEmail || 'vendor'}`, actorId: user?._id });
        await po.save();
      } catch (err) {
        logger.error(`[po] release email failed for ${po.poNumber}: ${err.message}`);
        po.activityTimeline.push({ action: 'EMAIL_FAILED', description: `PO email failed: ${err.message}`, actorId: user?._id });
        await po.save();
      }
    }

    return po;
  },

  /**
   * Bulk-release multiple approved, not-yet-released POs to their vendors in
   * one request (Step 1.4 — "Bulk Release PO"). Each PO is processed fully
   * independently. The release status is flipped as soon as a PO's own
   * eligibility is confirmed — PDF generation and the vendor email are
   * best-effort side effects that can never block the release itself (same
   * semantics as the single-PO release below), so a mail-transport outage or
   * a vendor with no email on file can no longer make the entire batch fail
   * while every PO stays stuck looking "eligible". One PO's failure never
   * stops or affects any other PO in the batch.
   */
  async bulkRelease(data, user) {
    const poIds = [...new Set((data.poIds || []).map(String))];
    const result = { total: poIds.length, released: 0, failedCount: 0, success: [], failed: [] };
    // Each PO's email as set in its row's Preview (To / CC / BCC / subject / message).
    const drafts = releaseDraftsById(data.emails);

    for (const poId of poIds) {
      let poNumberForError = '';
      try {
        const po = await VendorPurchaseOrder.findOne({ _id: poId, isDeleted: { $ne: true } });
        if (!po) throw new AppError('Purchase Order not found', 404);
        poNumberForError = po.poNumber;

        // Rule: only APPROVED + NOT_RELEASED POs can be released.
        if (po.releaseStatus === PO_RELEASE_STATUS.RELEASED) {
          throw new AppError('Already released', 400);
        }
        if (po.approvalStatus !== PO_APPROVAL_STATUS.APPROVED || po.poStatus !== PO_STATUS.APPROVED) {
          throw new AppError('Invalid status — PO must be approved and awaiting release', 400);
        }

        // 1) Flip the release status — this is the release, and it stands
        // regardless of what happens with the PDF/email below.
        po.releaseStatus = PO_RELEASE_STATUS.RELEASED;
        po.poStatus = PO_STATUS.RELEASED_TO_VENDOR;
        po.releasedBy = user?.name || '';
        po.releasedById = user?._id;
        po.releasedAt = new Date();
        po.followUpStatus = PO_FOLLOWUP_STATUS.PENDING;
        // See release(): never overwrite a user-provided commitment.
        if (!po.expectedDeliveryDate) {
          const leadDays = parseLeadDays(po.leadTime);
          if (leadDays > 0) {
            po.expectedDeliveryDate = new Date(po.releasedAt.getTime() + leadDays * 86400000);
          }
        }
        await pinLegacyTerms(po);
        po.updatedBy = user?._id;
        po.activityTimeline.push({ action: 'RELEASE', description: 'PO released to vendor (bulk release)', actorId: user?._id });
        await po.save();

        // 2) Generate + store the PDF (non-fatal — release already stands).
        try {
          const { poPdfUrl, poPdfFileName } = await this.generatePdf(poId, { regenerate: true });
          po.poPdfUrl = poPdfUrl;
          po.poPdfFileName = poPdfFileName;
        } catch (err) {
          logger.error(`[po] bulk-release PDF generation failed for ${po.poNumber}: ${err.message}`);
        }

        // 3) Email the vendor (non-fatal — release already stands either way).
        let emailedTo = '';
        try {
          const resolved = await resolvePoEmailRecipients(po, { extraCc: data.ccEmails, extraBcc: data.bccEmails });
          const { to, cc, bcc, subject, message } = applyReleaseDraft(resolved, drafts.get(poId));
          if (!to.length) throw new Error('Missing vendor email');
          await emailService.sendEmail({
            to: to.join(', '),
            cc: cc.length ? cc.join(', ') : undefined,
            bcc: bcc.length ? bcc.join(', ') : undefined,
            subject: subject || buildPoEmailSubject(po),
            html: buildPoEmailHtml(po, message || data.emailMessage),
            attachments: await emailService.resolveStoredAttachments([{ filename: po.poPdfFileName || `${po.poNumber}.pdf`, url: po.poPdfUrl }]),
          });
          emailedTo = to.join(', ');
          po.supplierEmailSent = true;
          po.supplierEmailSentAt = new Date();
          po.activityTimeline.push({ action: 'EMAIL_SENT', description: `PO email sent to ${emailedTo}`, actorId: user?._id });
        } catch (err) {
          logger.error(`[po] bulk-release email failed for ${po.poNumber}: ${err.message}`);
          po.activityTimeline.push({ action: 'EMAIL_FAILED', description: `PO email failed: ${err.message}`, actorId: user?._id });
        }
        await po.save();

        result.released += 1;
        result.success.push({ poId: po._id, poNumber: po.poNumber, vendorName: po.vendorName, email: emailedTo });
      } catch (err) {
        result.failedCount += 1;
        result.failed.push({ poId, poNumber: poNumberForError, reason: err.message });
      }
    }

    return result;
  },

  /**
   * Read-only preview of who a bulk-release will actually email, and what the
   * subject/attachment will be — mirrors the exact recipient resolution and
   * subject template `bulkRelease` uses, without sending anything or writing
   * anything. Best-effort: a PO that no longer exists is silently skipped
   * rather than failing the whole preview.
   */
  async getReleasePreview({ poIds, ccEmails = [], bccEmails = [] } = {}) {
    const ids = [...new Set((poIds || []).map(String))];
    const pos = await VendorPurchaseOrder.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).lean();
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const items = await Promise.all(pos.map(async (po) => {
      const { to, cc, bcc } = await resolvePoEmailRecipients(po, { extraCc: ccEmails, extraBcc: bccEmails });
      let emailStatus;
      if (po.releaseStatus === PO_RELEASE_STATUS.RELEASED) emailStatus = 'ALREADY_RELEASED';
      else if (!to.length) emailStatus = 'MISSING_RECIPIENT';
      else if (to.some((e) => !emailRe.test(e))) emailStatus = 'INVALID_EMAIL';
      else emailStatus = 'READY';

      return {
        poId: po._id,
        poNumber: po.poNumber || po.draftNumber || '',
        vendorId: po.vendorId,
        vendorName: po.vendorName || '',
        to,
        cc,
        bcc,
        emailStatus,
        subject: buildPoEmailSubject(po),
        attachmentName: po.poPdfFileName || `${po.poNumber || po.draftNumber || 'PO'}.pdf`,
        pdfReady: !!po.poPdfUrl,
      };
    }));

    return { from: env.MAIL_FROM || env.COMPANY_NAME || '', items };
  },

  /**
   * Mark PI as Not Required — the audited "PI is optional" path.
   * Only valid for a RELEASED PO that has no PI in progress and no GRN yet.
   * Records reason/remarks/who/when forever and advances the PI gate so a GRN
   * can proceed without a proforma invoice or advance payment.
   */
  // Step 1.4 — "PI Required?" (poPiRequired.js decides when it may change).
  async setPiRequired(id, data, user) {
    const po = await findOrThrow(id);
    const next = data.piRequired === true;
    const block = piRequiredChangeBlock(po, next);
    if (block) throw new AppError(block, 400);
    if (Boolean(po.piRequired) === next) return po;
    po.piRequired = next;
    po.updatedBy = user?._id;
    po.activityTimeline.push({
      action: 'PI_REQUIRED',
      description: next
        ? 'PI Required: Yes — after release: PI (1.06) → Advance Payment (1.07) → Follow-up (1.05)'
        : 'PI Required: No — after release: Follow-up (1.05) → GRN',
      actorId: user?._id,
    });
    return po.save();
  },

  async markPiNotRequired(id, data, user) {
    const po = await findOrThrow(id);

    if (po.poStatus !== PO_STATUS.RELEASED_TO_VENDOR) {
      throw new AppError('PI can only be marked Not Required after the PO is released to the vendor', 400);
    }
    if (po.piStatus === PO_PI_STATUS.PI_NOT_REQUIRED) {
      throw new AppError('PI is already marked as Not Required', 400);
    }
    // A PI already exists / is in progress → cannot skip it.
    if (po.piStatus !== PO_PI_STATUS.NOT_RECEIVED || po.piId) {
      throw new AppError('A proforma invoice already exists for this PO — it cannot be marked Not Required', 400);
    }
    // No downstream document may exist yet (GRN is the gateway to QC/Invoice/Voucher).
    const grnCount = await GoodsReceiptNote.countDocuments({ poId: po._id, isDeleted: { $ne: true } });
    if (grnCount > 0) {
      throw new AppError('A GRN already exists for this PO — PI cannot be marked Not Required', 400);
    }

    po.piStatus = PO_PI_STATUS.PI_NOT_REQUIRED;
    po.advancePaymentStatus = PO_ADVANCE_PAYMENT_STATUS.NOT_REQUIRED;
    po.piNotRequiredReason = data.reason;
    po.piNotRequiredRemarks = data.remarks || '';
    po.piNotRequiredBy = user?._id;
    po.piNotRequiredByName = user?.name || '';
    po.piNotRequiredAt = new Date();
    po.updatedBy = user?._id;
    po.activityTimeline.push({
      action: 'PI_NOT_REQUIRED',
      description: `PI marked as Not Required. Reason: ${data.reason}${data.remarks ? ` | Remarks: ${data.remarks}` : ''}`,
      actorId: user?._id,
    });
    return po.save();
  },

  async cancel(id, data, user) {
    const po = await findOrThrow(id);
    if ([PO_STATUS.FULLY_RECEIVED, PO_STATUS.CLOSED, PO_STATUS.CANCELLED].includes(po.poStatus)) {
      throw new AppError(`Cannot cancel a PO in ${po.poStatus} state`, 400);
    }
    po.poStatus = PO_STATUS.CANCELLED;
    await pinLegacyTerms(po);
    if (data.remarks) po.remarks = data.remarks;
    po.updatedBy = user?._id;
    po.activityTimeline.push({ action: 'CANCEL', description: 'PO cancelled', actorId: user?._id });
    await po.save();
    await rateChangeService.withdrawForPo(po._id, `PO ${po.poNumber || po.draftNumber || ''} was cancelled`.trim(), user);

    await purchaseOrderService._releaseIndentLinks(po, user, 'cancelled');
    return po;
  },

  /**
   * A draft PO's vendor changed: the indent items whose vendor this PO supplied (vendorFromPoId)
   * follow it. Items with a vendor fixed earlier (Step 1.3 / Pending for PO) are never touched.
   * Non-fatal — the PO edit already stands.
   */
  async _restampItemVendors(po) {
    try {
      await PurchaseIndent.updateMany(
        { 'items.vendorFromPoId': po._id },
        { $set: {
          'items.$[it].vendorId': po.vendorId,
          'items.$[it].vendorName': po.vendorName || '',
          'items.$[it].vendorSelectedAt': new Date(),
        } },
        { arrayFilters: [{ 'it.vendorFromPoId': po._id }] },
      );
    } catch (err) { logger.error(`[po] item vendor re-stamp failed for ${po.draftNumber}: ${err.message}`); }
  },

  /**
   * Release every indent item / approved vendor this PO had committed, so the
   * freed items become selectable again and the indent status rolls back.
   * Used when a PO is cancelled or deleted. Non-fatal — the cancel / delete
   * itself already stands.
   */
  async _releaseIndentLinks(po, user, verb) {
    try {
      const indentIds = (po.indentIds?.length ? po.indentIds : [po.indentId]).filter(Boolean);
      for (const indId of indentIds) {
        const indent = await PurchaseIndent.findOne({ _id: indId, isDeleted: { $ne: true } });
        if (!indent) continue;
        const avs = indent.quotationApprovalStep?.approvedVendors || [];
        if (avs.length) {
          let touched = false;
          avs.forEach((av) => {
            if (String(av.poId) === String(po._id)) { av.poId = null; av.poNumber = ''; touched = true; }
          });
          if (touched) {
            indent.overallStatus = avs.some((av) => !!av.poId)
              ? INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED
              : INDENT_OVERALL_STATUS.QUOTATION_APPROVED;
          }
        } else {
          (indent.items || []).forEach((it) => {
            if (String(it.poId) === String(po._id)) {
              it.procurementStatus = ITEM_PROCUREMENT_STATUS.PENDING;
              it.poId = null;
              it.poNumber = '';
              // The vendor this PO supplied (chosen on the PO form) goes with it; a vendor fixed earlier stays.
              if (it.vendorFromPoId && String(it.vendorFromPoId) === String(po._id)) {
                it.vendorId = null; it.vendorName = ''; it.vendorSource = '';
                it.vendorSelectedAt = null; it.vendorSelectedById = null; it.vendorFromPoId = null;
              }
            }
          });
          rollupIndentStatus(indent);
        }
        indent.activityTimeline.push({
          action: verb === 'deleted' ? 'PO_DELETED' : 'PO_CANCELLED',
          description: `PO ${po.poNumber || po.draftNumber} ${verb} — items released`,
          actorId: user?._id,
        });
        indent.updatedBy = user?._id;
        await indent.save();
      }
    } catch (err) { logger.error(`[po] ${verb} item release failed: ${err.message}`); }
  },

  /**
   * Revise a CANCELLED PO into a NEW draft PO. The cancelled PO is never edited —
   * a fresh record is created (new number, DRAFT) from the submitted (possibly
   * edited) payload, linked back via revisedFromPoId / revisionNo. Reuses
   * createMulti so the one-PO-per-vendor + per-item already-PO'd guards and the
   * indent status roll-up all apply (an item can't land on two active POs).
   */
  async revise(id, data, user) {
    const src = await VendorPurchaseOrder.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!src) throw new AppError('Purchase Order not found', 404);
    if (src.poStatus !== PO_STATUS.CANCELLED) {
      throw new AppError('Only a cancelled purchase order can be revised', 400);
    }

    // Default each line's source indent to the cancelled PO's indent when missing
    // (covers manually-added lines), then derive the distinct source indents.
    const items = (Array.isArray(data.items) ? data.items : []).map((it) => ({
      ...it,
      indentId: it.indentId || src.indentId,
      indentNumber: it.indentNumber || src.indentNumber || '',
    }));
    if (!items.length) throw new AppError('At least one item is required to revise the PO', 400);
    const indentIds = [...new Set(items.map((it) => String(it.indentId)).filter(Boolean))];

    const po = await this.createMulti({
      ...data,
      vendorId: data.vendorId || src.vendorId,
      poFormatType: data.poFormatType || src.poFormatType,
      indentIds,
      items,
    }, user, { requireItemId: false }); // a revision may carry the source PO's manual (non-indent) lines

    // Stamp the revision linkage onto the freshly-created draft. The cancelled
    // source may itself have been cancelled before ever being approved, in which
    // case it never got a final poNumber — fall back to its draftNumber.
    const srcRef = src.poNumber || src.draftNumber;
    po.revisedFromPoId = src._id;
    po.revisedFromPoNumber = srcRef;
    po.revisionNo = (Number(src.revisionNo) || 0) + 1;
    po.activityTimeline.push({
      action: 'REVISE',
      description: `Revised from ${srcRef} (revision ${po.revisionNo})`,
      actorId: user?._id,
    });
    await po.save();
    return po;
  },
};

// ── Recycle Bin: a restored PO takes its indent slots back ───────────────────
// Refused when the indent is gone / no longer takes POs, or another PO has the
// vendor or item now. The indent status rolls up as on PO creation.
const indentsForRelink = async ({ poId, links }, session) => {
  const po = await VendorPurchaseOrder.findById(poId).session(session || null).lean();
  if (!po) refuse('The purchase order no longer exists.');
  const ref = po.poNumber || po.draftNumber || '';
  const indents = [];
  for (const l of links || []) {
    const indent = await PurchaseIndent.findOne({ _id: l.indentId }).session(session || null);
    if (!indent || indent.isDeleted) refuse(`Can't restore PO ${ref} — indent ${l.indentNumber || ''} is deleted. Restore the indent first.`.replace('  ', ' '));
    if (!PO_CREATABLE_INDENT_STATES.includes(indent.overallStatus)) {
      refuse(`Can't restore PO ${ref} — indent ${indent.indentNumber} no longer takes POs (${String(indent.overallStatus).replace(/_/g, ' ').toLowerCase()}).`);
    }
    const problem = relinkIndentToPo(indent, po, l, ITEM_PROCUREMENT_STATUS);
    if (problem) refuse(`Can't restore PO ${ref} — ${problem}`);
    indents.push(indent);
  }
  return { ref, indents, po };
};

registerRestoreHook('procurement.po.checkIndents', async (args, { session }) => {
  await indentsForRelink(args, session);
});

registerRestoreHook('procurement.po.relinkIndents', async (args, { session, actor }) => {
  const { ref, indents, po } = await indentsForRelink(args, session);
  const user = asUser(actor);
  for (const indent of indents) {
    const avs = indent.quotationApprovalStep?.approvedVendors || [];
    if (avs.length) {
      indent.overallStatus = avs.every((av) => !!av.poId) ? INDENT_OVERALL_STATUS.PO_READY : INDENT_OVERALL_STATUS.PARTIAL_PO_CREATED;
    } else {
      // The delete gave back the vendor this PO had written onto its items; the restored PO writes it
      // again onto items whose vendor is still open (a vendor fixed meanwhile is never touched).
      (indent.items || []).forEach((it) => {
        if (String(it.poId) !== String(po._id) || !po.vendorId) return;
        const vs = itemVendorState(indent, it);
        if (vs.state === ITEM_VENDOR_STATE.SET) return;
        it.vendorId = po.vendorId;
        it.vendorName = po.vendorName || '';
        it.vendorSource = vs.path === QUOTATION_PATH.REQUIRED ? ITEM_VENDOR_SOURCE.APPROVED_QUOTATION : ITEM_VENDOR_SOURCE.PO_PREPARATION;
        it.vendorSelectedAt = new Date();
        it.vendorSelectedById = user._id || null;
        it.vendorFromPoId = po._id;
      });
      rollupIndentStatus(indent);
    }
    indent.activityTimeline.push({ action: 'PO_RESTORED', description: `PO ${ref} restored from the Recycle Bin — items linked again`, actorId: user._id });
    indent.updatedBy = user._id;
    await indent.save(session ? { session } : undefined);
  }
});
