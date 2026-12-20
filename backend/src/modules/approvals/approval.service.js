import fs from 'fs';
import path from 'path';
import DocumentApproval, {
  APPROVAL_STATUS, APPROVAL_HISTORY_ACTION, APPROVAL_SIGNATURE_TYPE, APPROVAL_STAMP_SOURCE,
} from './approval.model.js';
import { getApprovalDocument, getRegisteredApprovalDocuments } from './approval.registry.js';
import {
  approvalViewStatus, scopeApprovalRows, summarizeApprovalRows, sortApprovalRows,
} from './approval.policy.js';
import { ENGINE_PHASE_BY_TYPE, summarizeByPhase, phaseOfRow } from './approvalPhases.js';
import { loadNonEngineApprovalRows } from './approvalSources.js';
import { signatureAssetsService, sha256Of } from './signatureAssets.service.js';
import { SIGNATURE_ASSET_KIND } from './signatureAsset.model.js';
import { stampTopText, stampBottomText } from './signatureBlock.pdf.js';
import { STAMP_KIND, DOCUMENT_STAMP_KIND, stampKindFor, assertStampAvailable } from './stampPolicy.js';
import { builtinCheckedStamp } from '../../services/aglPdfTheme.js';
import Role from '../access-control/role.model.js';
import CompanySettings from '../pricing/company-settings.model.js';
import { loadPdfCompany, isRenderablePdfImage } from '../pricing/company-pdf-assets.js';
import { AppError } from '../../utils/apiResponse.js';
import { s3Enabled, buildKey, uploadBuffer } from '../../common/uploads/s3.service.js';
import { logger } from '../../utils/logger.js';
import { notificationsService } from '../notifications/notification.service.js';
import { resolveDesignatedApprovers } from '../procurement/approvers/purchaseApprovers.js';
import { holdsApprovalRole } from './approval.middleware.js';
import { buildSigningMetadata, resolveSigningLocation, signingCityOf } from '../../common/geo/signingLocation.js';

/**
 * Generic Digital Approval & Signature engine — see approval.model.js for the
 * schema and approval.registry.js for the adapter pattern that keeps this file
 * free of any document-specific (GRN/Voucher/…) logic. Mirrors the shape of
 * `inventoryService` (one service, many callers, ledger + denormalized mirror
 * written together in the same call).
 */

const SERVER_BASE = (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');

/** Store a buffer via the same S3/local-disk pattern used across this codebase. */
const storeBuffer = async (buffer, folder, fileName, contentType) => {
  if (s3Enabled) {
    const key = buildKey(folder, fileName);
    await uploadBuffer({ buffer, key, contentType });
    return `${SERVER_BASE}/api/v1/uploads/file?key=${encodeURIComponent(key)}`;
  }
  const dir = path.resolve(process.cwd(), 'uploads', folder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `${Date.now()}-${fileName}`);
  fs.writeFileSync(fp, buffer);
  return `${SERVER_BASE}/uploads/${folder}/${path.basename(fp)}`;
};

/** Accepts either a raw base64 string or a `data:image/png;base64,...` URL. */
const decodeBase64Png = (dataUrlOrBase64) => {
  if (!dataUrlOrBase64) throw new AppError('Signature image is required', 400);
  const match = /^data:image\/png;base64,(.+)$/.exec(dataUrlOrBase64);
  const raw = match ? match[1] : dataUrlOrBase64;
  const buffer = Buffer.from(raw, 'base64');
  if (!buffer.length) throw new AppError('Signature image is invalid', 400);
  return buffer;
};

const safeFileToken = (v) => String(v || '').replace(/[^\w.-]/g, '_');

/** Resolve a role key to its display name (e.g. 'MD' -> 'Managing Director'). */
const resolveDesignation = async (roleKey) => {
  const role = await Role.findOne({ key: roleKey, isDeleted: { $ne: true } }).select('name').lean();
  return role?.name || roleKey;
};

const findOrThrow = async (documentType, documentId) => {
  const row = await DocumentApproval.findOne({ documentType, documentId });
  if (!row) throw new AppError('No approval record found for this document — it may not be ready yet', 404);
  return row;
};

const currentLevel = (row) => row.levels.find((l) => l.order === row.currentLevelOrder) || row.levels[0];

/** One bell notification per document awaiting the MD's sign-off (GRN · Bill Passing voucher · advance PI). */
export const mdSignRefKey = (documentType, documentId) => `md-sign:${documentType}:${String(documentId)}`;
const MD_APPROVAL_LINK = '/purchase-fms/md-approvals';

/**
 * Tell the MD(s) a document now waits for their sign-off — the same bell the new-vendor PO and
 * rate-change approvals use. Only users who HOLD the MD role (the sign gate's own test) are told, and not
 * the person who just raised it. A user with this still unread is not told twice. Non-fatal.
 */
const notifyMdSignOff = async (adapter, documentType, row, doc, actor) => {
  try {
    const { approvers } = await resolveDesignatedApprovers();
    const s = (typeof adapter.summarize === 'function' ? adapter.summarize(doc) : null) || {};
    const ref = row.documentNumber || documentType;
    const title = `${s.documentLabel || s.module || documentType} ${ref} awaits MD approval`;
    const body = [
      s.vendorName,
      Number(s.amount) ? `₹${Number(s.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '',
      s.gatesPayment || adapter.gatesPayment ? 'payment on hold until approved' : '',
    ].filter(Boolean).join(' · ');
    for (const u of approvers.filter((a) => holdsApprovalRole(a, 'MD'))) {
      if (String(u._id) === String(actor?._id)) continue;
      await notificationsService.notifyOnce(u._id, {
        type: 'APPROVAL_REQUIRED', title, body, link: MD_APPROVAL_LINK, refKey: mdSignRefKey(documentType, row.documentId),
      });
    }
  } catch (err) {
    logger.error(`[approvals] MD notification failed for ${documentType} ${row?.documentNumber}: ${err.message}`);
  }
};

const DEFAULT_STAMP_BAND = ['AUTHORIZED FOR', 'PAYMENT'];

/**
 * The signature + stamp a sign / replace / preview will put on the PDF, and the
 * references that record them.
 *
 *   signatureType DEFAULT   the company's default signature image (Company
 *                           Settings), or — none uploaded — the "Digitally
 *                           authorized <name>" box without an image
 *   DRAWN / UPLOADED        the image the MD supplied for this one document
 *   includeStamp (true)     the stamp the DOCUMENT TYPE calls for (stampPolicy.js): the official green
 *                           CHECKED image, or — for a payment authorisation — the uploaded / official
 *                           purple "AUTHORIZED FOR PAYMENT" image. Both are images, none is drawn from
 *                           code; an unmapped type gets no stamp.
 *
 * `persist: false` (preview) writes nothing — no version row, no file.
 */
const resolveSignature = async ({ signatureType, signatureImageBase64, includeStamp = true }, { documentType, adapter, designation, signedByName, signedAt, documentNumber, user, persist = true, signingLocation = null }) => {
  const company = await loadPdfCompany();
  // Stamp required (mapped type) AND switched on: refuse with a 503 HERE — before a drawn / uploaded signature is
  // versioned, before any PDF is rendered or stored, and before the approval is claimed — so nothing is half-saved
  // and the same request can simply be retried. (includeStamp === false is the MD's own choice and is left alone.)
  if (includeStamp !== false) assertStampAvailable(documentType, company);
  const refs = { signatureAssetId: null, signatureSha256: '', stampSource: APPROVAL_STAMP_SOURCE.NONE, stampAssetId: null, stampSha256: '' };
  let imageBuffer = null;
  let signatureImageUrl = '';

  if (signatureType === APPROVAL_SIGNATURE_TYPE.DEFAULT) {
    imageBuffer = company.signatureImage || null;
    refs.signatureAssetId = imageBuffer ? company.signatureVersionId || null : null;
    refs.signatureSha256 = imageBuffer ? company.signatureSha256 || sha256Of(imageBuffer) : '';
  } else {
    imageBuffer = decodeBase64Png(signatureImageBase64);
    // PDFKit throws asynchronously (and takes the process down) on an image it
    // cannot decode — prove it renders before it gets near a PDF.
    if (!isRenderablePdfImage(imageBuffer)) throw new AppError('The signature image could not be read — draw or upload it again', 400);
    refs.signatureSha256 = sha256Of(imageBuffer);
    if (persist) {
      refs.signatureAssetId = (await signatureAssetsService.ensureVersion(SIGNATURE_ASSET_KIND.SIGNATURE, {
        data: imageBuffer, sha256: refs.signatureSha256, mimeType: 'image/png',
        fileName: `${safeFileToken(documentNumber)}-signature.png`,
        uploadedBy: user?._id, uploadedByName: user?.name || '', uploadedAt: signedAt,
      })).versionId;
    }
  }

  let stamp = null;
  if (includeStamp !== false) {
    const kind = stampKindFor(documentType);
    if (kind === STAMP_KIND.CHECKED) {
      // A document the MD only CHECKS (a GRN) gets the official green "CHECKED" image, never the payment stamp
      // (and never a drawn one). Its availability was asserted above.
      if (company.checkedStampImage) {
        stamp = { checked: true, image: company.checkedStampImage };
        Object.assign(refs, { stampSource: APPROVAL_STAMP_SOURCE.IMAGE, stampAssetId: company.checkedStampVersionId || null, stampSha256: company.checkedStampSha256 || sha256Of(company.checkedStampImage) });
      }
    } else if (kind !== STAMP_KIND.PAYMENT) {
      // Unmapped document type: no stamp — the payment stamp is never a fallback.
    } else if (company.stampImage) {
      stamp = { image: company.stampImage };
      Object.assign(refs, { stampSource: APPROVAL_STAMP_SOURCE.IMAGE, stampAssetId: company.stampVersionId || null, stampSha256: company.stampSha256 || sha256Of(company.stampImage) });
    }
    // (a PAYMENT document with no usable stamp image was refused above — nothing is drawn from code in its place)
  }

  return {
    company,
    refs,
    signatureImageUrl,
    imageBuffer,
    pdfSig: { imageBuffer, signedByName, designation, signedAt, stamp, stampBand: adapter.stampBand || DEFAULT_STAMP_BAND, location: signingCityOf(signingLocation) },
  };
};

/**
 * Rebuild the PDF signature of an already-signed approval row from the exact
 * versions it recorded — for documents that print the MD's sign-off later
 * (e.g. the advance payment advice). Rows signed before versioning have no
 * references: they print the name box only, as they did.
 */
export const pdfSignatureOf = async (row, { stampBand, documentType = row?.documentType } = {}) => {
  if (!row || row.status !== APPROVAL_STATUS.APPROVED) return null;
  const sig = row.signatureAssetId ? await signatureAssetsService.load(row.signatureAssetId) : null;
  // The stamp follows the document type (stampPolicy.js); the row only says whether one was applied.
  const stamped = row.stampSource === APPROVAL_STAMP_SOURCE.IMAGE || row.stampSource === APPROVAL_STAMP_SOURCE.GENERATED;
  const kind = stamped ? stampKindFor(documentType) : null;
  let stamp = null;
  // CHECKED: always the official green image (a GRN row never carries a payment image forward).
  if (kind === STAMP_KIND.CHECKED) stamp = builtinCheckedStamp() ? { checked: true, image: builtinCheckedStamp() } : null;
  else if (kind === STAMP_KIND.PAYMENT) {
    if (row.stampSource === APPROVAL_STAMP_SOURCE.IMAGE) {
      const st = row.stampAssetId ? await signatureAssetsService.load(row.stampAssetId) : null;
      stamp = st?.data ? { image: st.data } : { generated: true };
    } else if (row.stampSource === APPROVAL_STAMP_SOURCE.GENERATED) stamp = { generated: true };
  }
  return {
    imageBuffer: sig?.data || null,
    signedByName: row.signedByName || '',
    designation: row.designation || '',
    signedAt: row.signedAt || null,
    stamp,
    stampBand: stampBand || DEFAULT_STAMP_BAND,
    // The place it was signed from — read back from the signing event, never re-detected.
    location: signingCityOf(row.signingLocation),
  };
};

/**
 * A location reading belongs to ONE signing event: if this document's history already holds an event taken from
 * the very same reading (a signature removed, then signed again with an old dialog's token), refuse it — the new
 * event needs a fresh reading.
 */
const assertLocationNotReused = (row, loc) => {
  if (!loc?.capturedAt || loc.status === 'SKIPPED') return;
  const at = new Date(loc.capturedAt).getTime();
  if ((row.history || []).some((h) => h.signingLocation?.capturedAt && new Date(h.signingLocation.capturedAt).getTime() === at)) {
    throw new AppError('The signing location is invalid or has expired — refresh the location and try again', 400);
  }
};

/** Non-fatal — the approval ledger is the source of truth; this is a read-model courtesy. */
const updateMirror = async (adapter, documentId, fields) => {
  try {
    await adapter.model.updateOne({ _id: documentId }, { $set: fields });
  } catch (err) {
    logger.error(`[approvals] mirror update failed for ${documentId}: ${err.message}`);
  }
};

export const approvalService = {
  /**
   * Idempotent: called by a document module the moment it becomes finalized
   * (GRN completed, Voucher posted, …). Creates the approval row if missing,
   * lazily generates the unsigned PDF snapshot if one doesn't exist yet, and
   * flips the parent document's mirror to READY_FOR_MD_APPROVAL. Never
   * regresses an already-signed document.
   */
  async ensureReady({ documentType, documentId, documentNumber }, user) {
    const adapter = getApprovalDocument(documentType);
    let row = await DocumentApproval.findOne({ documentType, documentId });
    if (row && row.status === APPROVAL_STATUS.APPROVED) return row;

    const doc = await adapter.model.findOne({ _id: documentId, isDeleted: { $ne: true } }).lean();
    if (!doc) throw new AppError('Source document not found', 404);

    if (!row) {
      row = new DocumentApproval({
        documentType,
        documentId,
        documentNumber: documentNumber || doc[adapter.numberField] || '',
        createdBy: user?._id,
      });
    }

    if (!row.unsignedPdfUrl) {
      const buffer = await adapter.buildPdfBuffer(doc, { signature: null });
      const fileName = `${safeFileToken(row.documentNumber || documentType)}-unsigned.pdf`;
      row.unsignedPdfUrl = await storeBuffer(buffer, adapter.uploadFolder, fileName, 'application/pdf');
      row.unsignedPdfFileName = fileName;
    }
    // Newly waiting for the MD (first time, or reopened after a removed signature) — not a repeat call.
    const newlyReady = row.isNew || row.status !== APPROVAL_STATUS.READY_FOR_APPROVAL;
    row.status = APPROVAL_STATUS.READY_FOR_APPROVAL;
    row.updatedBy = user?._id;
    await row.save();
    if (newlyReady) await notifyMdSignOff(adapter, documentType, row, doc, user);

    await updateMirror(adapter, documentId, { [adapter.mirrorStatusField]: 'READY_FOR_MD_APPROVAL' });
    return row;
  },

  async getByDocument(documentType, documentId) {
    return DocumentApproval.findOne({ documentType, documentId }).lean();
  },

  /**
   * MD Approval screen — every approval the engine tracks, joined with its
   * parent document through that document's own adapter `summarize`. Volumes
   * are one row per GRN / voucher, so the rows are assembled in memory and
   * filtered, counted and paged here. `summary` counts the rows in the current
   * module / vendor / date / search scope, before the status filter.
   */
  async list({ status, review, documentType, phase, vendor, from, to, search, page = 1, limit = 25 } = {}) {
    // Every phase is always loaded: the phase cards count all of them while the
    // table shows one. `documentType` (older callers) selects its engine phase.
    const adapters = getRegisteredApprovalDocuments();
    const rows = [];
    for (const [type, adapter] of adapters) {
      if (typeof adapter.summarize !== 'function') continue;
      const approvals = await DocumentApproval.find({ documentType: type, isDeleted: { $ne: true } })
        .select('-history').populate('createdBy', 'name').lean();
      if (!approvals.length) continue;
      const docs = await adapter.model.find({ _id: { $in: approvals.map((a) => a.documentId) }, isDeleted: { $ne: true } })
        .select(adapter.summaryFields || '').lean();
      const byId = new Map(docs.map((d) => [String(d._id), d]));
      for (const a of approvals) {
        const doc = byId.get(String(a.documentId));
        if (!doc) continue; // parent deleted — nothing left to approve
        const s = adapter.summarize(doc);
        // e.g. a PI cancelled before the MD signed: nothing left to approve.
        if (s.withdrawn && a.status !== 'APPROVED') continue;
        const signed = a.status === APPROVAL_STATUS.APPROVED;
        rows.push({
          _id: a._id,
          source: 'ENGINE',
          phase: ENGINE_PHASE_BY_TYPE[type] || null,
          documentType: type,
          documentId: a.documentId,
          documentNumber: a.documentNumber || doc[adapter.numberField] || '',
          ...s,
          gatesPayment: Boolean(adapter.gatesPayment),
          engineStatus: a.status,
          approvalStatus: approvalViewStatus(a.status, s.workflowCompleted),
          requestedAt: a.createdAt,
          requestedByName: a.createdBy?.name || '',
          signedByName: a.signedByName || '',
          signedAt: a.signedAt || null,
          decidedByName: signed ? a.signedByName || '' : '',
          decidedAt: signed ? a.signedAt || null : null,
          unsignedPdfUrl: a.unsignedPdfUrl || '',
          signedPdfUrl: a.signedPdfUrl || '',
        });
      }
    }
    // PO / rate change / vendor invoice approvals, read from their own records.
    for (const r of await loadNonEngineApprovalRows()) {
      rows.push({ ...r, signedByName: r.decidedByName, signedAt: r.decidedAt });
    }

    const phaseFilter = phase || (documentType ? ENGINE_PHASE_BY_TYPE[documentType] : '') || '';
    const scoped = scopeApprovalRows(rows, { vendor, from, to, search });
    const inPhase = phaseFilter ? scoped.filter((r) => phaseOfRow(r) === phaseFilter) : scoped;
    const byStatus = status ? inPhase.filter((r) => r.approvalStatus === status) : inPhase;
    const filtered = sortApprovalRows(review ? byStatus.filter((r) => r.reviewStatus === review) : byStatus);
    const vendors = [...new Set(rows.map((r) => r.vendorName).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    const pageNo = Math.max(1, Number(page) || 1);
    const size = Math.max(1, Number(limit) || 25);
    return {
      docs: filtered.slice((pageNo - 1) * size, pageNo * size),
      pagination: { total: filtered.length, page: pageNo, limit: size, totalPages: Math.ceil(filtered.length / size) },
      // Overall cards: the selected phase (or all) within search / vendor / dates.
      summary: summarizeApprovalRows(inPhase),
      // Phase cards: every phase within search / vendor / dates, by status.
      phases: summarizeByPhase(scoped),
      vendors,
    };
  },

  /**
   * What the MD's sign dialog and the Signature & Stamp manager show: the
   * current default images (metadata only — the bytes come from the
   * role-checked image endpoint) and what is printed when none is uploaded.
   */
  async signatureProfile(user) {
    const s = await CompanySettings.findOne().select('companyName companyAddress authorisedSignature companyStamp').lean();
    const meta = (a) => (a?.sha256 ? {
      fileName: a.fileName, mimeType: a.mimeType, width: a.width, height: a.height, sizeBytes: a.sizeBytes,
      sha256: a.sha256, uploadedByName: a.uploadedByName, uploadedAt: a.uploadedAt, versionId: a.versionId || null,
    } : null);
    const company = { name: s?.companyName, address: s?.companyAddress };
    return {
      signature: meta(s?.authorisedSignature),
      stamp: meta(s?.companyStamp),
      generatedStamp: { top: stampTopText(company), bottom: stampBottomText(company), band: DEFAULT_STAMP_BAND },
      // Which official stamp each document type prints (stampPolicy.js) — the sign dialog previews the same one.
      stampKinds: DOCUMENT_STAMP_KIND,
      companyName: s?.companyName || '',
      signerName: user?.name || '',
      designation: await resolveDesignation('MD'),
    };
  },

  /**
   * The PDF exactly as signing would produce it, with the chosen signature and
   * stamp — nothing is stored, signed or versioned. Lets the MD check the
   * placement before approving.
   */
  async previewSigned({ documentType, documentId, signatureImageBase64, signatureType, includeStamp, locationToken, locationSkipped }, user) {
    const adapter = getApprovalDocument(documentType);
    const row = await findOrThrow(documentType, documentId);
    const level = currentLevel(row);
    const { pdfSig } = await resolveSignature({ signatureType, signatureImageBase64, includeStamp }, {
      documentType, adapter, designation: await resolveDesignation(level.roleKey), signedByName: user?.name || '',
      signedAt: new Date(), documentNumber: row.documentNumber || documentType, user, persist: false,
      signingLocation: buildSigningMetadata({ locationToken, locationSkipped }, user, { scope: `${documentType}:${documentId}` }),
    });
    const doc = await adapter.model.findOne({ _id: documentId, isDeleted: { $ne: true } }).lean();
    if (!doc) throw new AppError('Source document not found', 404);
    return { buffer: await adapter.buildPdfBuffer(doc, { signature: pdfSig }), fileName: `${safeFileToken(row.documentNumber || documentType)}-preview.pdf` };
  },

  /** Browser position → city + a signed token to send with the sign request (see common/geo/signingLocation.js). Stores nothing. */
  resolveLocation(position, user) {
    return resolveSigningLocation(position, user);
  },

  /** MD signs the document for the first time. */
  async sign({ documentType, documentId, signatureImageBase64, signatureType = APPROVAL_SIGNATURE_TYPE.DRAWN, includeStamp = true, remarks, locationToken, locationSkipped }, user) {
    const adapter = getApprovalDocument(documentType);
    const row = await findOrThrow(documentType, documentId);
    if (row.status === APPROVAL_STATUS.APPROVED) throw new AppError('This document is already MD Approved', 400);

    const level = currentLevel(row);
    const nextVersion = row.signatureVersion + 1;
    const signedByName = user?.name || '';
    const designation = await resolveDesignation(level.roleKey);
    const signedAt = new Date();
    // Validated before anything is rendered or stored: a bad / foreign / expired / other-document token refuses the sign.
    const signingLocation = buildSigningMetadata({ locationToken, locationSkipped }, user, { scope: `${documentType}:${documentId}` });
    assertLocationNotReused(row, signingLocation);
    const { pdfSig, refs, signatureImageUrl } = await resolveSignature({ signatureType, signatureImageBase64, includeStamp }, {
      documentType, adapter, designation, signedByName, signedAt, documentNumber: row.documentNumber || documentType, user, signingLocation,
    });

    const doc = await adapter.model.findOne({ _id: documentId, isDeleted: { $ne: true } }).lean();
    const pdfBuffer = await adapter.buildPdfBuffer(doc, { signature: pdfSig });
    const pdfFileName = `${safeFileToken(row.documentNumber || documentType)}-signed.pdf`;
    const signedPdfUrl = await storeBuffer(pdfBuffer, adapter.uploadFolder, pdfFileName, 'application/pdf');

    // Claim the approval atomically: of two concurrent signs only one flips the
    // row; the other is refused and its PDF is simply never referenced.
    const claimed = await DocumentApproval.findOneAndUpdate(
      { _id: row._id, status: { $ne: APPROVAL_STATUS.APPROVED } },
      {
        $set: {
          status: APPROVAL_STATUS.APPROVED,
          signedByUserId: user?._id,
          signedByName,
          designation,
          signatureImageUrl,
          signatureType,
          signatureVersion: nextVersion,
          ...refs,
          // Set (or cleared) with every signing event — a re-sign never inherits an older place.
          ...(signingLocation ? { signingLocation } : {}),
          signedAt,
          signedPdfUrl,
          signedPdfFileName: pdfFileName,
          updatedBy: user?._id,
        },
        $push: {
          history: {
            action: APPROVAL_HISTORY_ACTION.SIGNED, levelOrder: level.order, roleKey: level.roleKey,
            actorId: user?._id, actorName: signedByName, designation,
            signatureImageUrl, signatureType, signatureVersion: nextVersion, ...refs, pdfSnapshotUrl: signedPdfUrl,
            ...(signingLocation ? { signingLocation } : {}),
            reason: remarks || '', timestamp: signedAt,
          },
        },
      },
      { new: true },
    );
    if (!claimed) throw new AppError('This document is already MD Approved', 400);
    // Decided: the MD's unread copy of the request is settled.
    await notificationsService.settleByRef(mdSignRefKey(documentType, documentId));

    await updateMirror(adapter, documentId, {
      [adapter.mirrorStatusField]: 'MD_APPROVED',
      [adapter.pdfUrlField]: signedPdfUrl,
      [adapter.pdfFileNameField]: pdfFileName,
    });
    return claimed;
  },

  /** MD replaces an existing signature — requires a reason, keeps full history. */
  async replaceSignature({ documentType, documentId, signatureImageBase64, signatureType = APPROVAL_SIGNATURE_TYPE.DRAWN, includeStamp = true, reason, locationToken, locationSkipped }, user) {
    if (!reason?.trim()) throw new AppError('A reason is required to replace a signature', 400);
    const adapter = getApprovalDocument(documentType);
    const row = await findOrThrow(documentType, documentId);
    if (row.status !== APPROVAL_STATUS.APPROVED) throw new AppError('Only a signed document can have its signature replaced', 400);

    const level = currentLevel(row);
    const nextVersion = row.signatureVersion + 1;
    const signedByName = user?.name || '';
    const designation = await resolveDesignation(level.roleKey);
    const signedAt = new Date();
    const previousPdfUrl = row.signedPdfUrl;
    // A replacement is a new signing event: it carries its own location (none if none was given).
    const signingLocation = buildSigningMetadata({ locationToken, locationSkipped }, user, { scope: `${documentType}:${documentId}` });
    assertLocationNotReused(row, signingLocation);
    const { pdfSig, refs, signatureImageUrl } = await resolveSignature({ signatureType, signatureImageBase64, includeStamp }, {
      documentType, adapter, designation, signedByName, signedAt, documentNumber: row.documentNumber || documentType, user, signingLocation,
    });

    const doc = await adapter.model.findOne({ _id: documentId, isDeleted: { $ne: true } }).lean();
    const pdfBuffer = await adapter.buildPdfBuffer(doc, { signature: pdfSig });
    const pdfFileName = `${safeFileToken(row.documentNumber || documentType)}-signed.pdf`;
    const signedPdfUrl = await storeBuffer(pdfBuffer, adapter.uploadFolder, pdfFileName, 'application/pdf');

    row.signedByUserId = user?._id;
    row.signedByName = signedByName;
    row.designation = designation;
    row.signatureImageUrl = signatureImageUrl;
    row.signatureType = signatureType;
    row.signatureVersion = nextVersion;
    Object.assign(row, refs);
    row.signedAt = signedAt;
    row.signingLocation = signingLocation || undefined;
    row.signedPdfUrl = signedPdfUrl;
    row.signedPdfFileName = pdfFileName;
    row.updatedBy = user?._id;
    row.history.push({
      action: APPROVAL_HISTORY_ACTION.SIGNATURE_REPLACED, levelOrder: level.order, roleKey: level.roleKey,
      actorId: user?._id, actorName: signedByName, designation,
      signatureImageUrl, signatureType, signatureVersion: nextVersion, ...refs, pdfSnapshotUrl: signedPdfUrl,
      ...(signingLocation ? { signingLocation } : {}),
      previousPdfUrl, reason, timestamp: signedAt,
    });
    await row.save();

    await updateMirror(adapter, documentId, {
      [adapter.pdfUrlField]: signedPdfUrl,
      [adapter.pdfFileNameField]: pdfFileName,
    });
    return row;
  },

  /**
   * A document was corrected after it reached the approval engine. A signature
   * on the old content no longer stands, so it is removed (kept in history with
   * the reason) and the unsigned PDF is rebuilt from the document as it is now —
   * the MD signs what is actually there. Returns null when the document never
   * reached the engine (nothing to refresh).
   */
  async documentChanged({ documentType, documentId, reason }, user) {
    const adapter = getApprovalDocument(documentType);
    const existing = await DocumentApproval.findOne({ documentType, documentId });
    if (!existing) return null;
    if (existing.status === APPROVAL_STATUS.APPROVED) {
      await approvalService.removeSignature({ documentType, documentId, reason: reason || 'Document corrected' }, user);
    }
    const row = await DocumentApproval.findOne({ documentType, documentId });
    row.unsignedPdfUrl = '';
    row.unsignedPdfFileName = '';
    await row.save();
    const ready = await approvalService.ensureReady({ documentType, documentId }, user);
    await updateMirror(adapter, documentId, {
      [adapter.pdfUrlField]: ready.unsignedPdfUrl,
      [adapter.pdfFileNameField]: ready.unsignedPdfFileName,
    });
    return ready;
  },

  /** MD removes a signature — requires a reason, reopens the document for signing. */
  async removeSignature({ documentType, documentId, reason }, user) {
    if (!reason?.trim()) throw new AppError('A reason is required to remove a signature', 400);
    const adapter = getApprovalDocument(documentType);
    const row = await findOrThrow(documentType, documentId);
    if (row.status !== APPROVAL_STATUS.APPROVED) throw new AppError('This document is not currently signed', 400);

    const level = currentLevel(row);
    const previousPdfUrl = row.signedPdfUrl;
    const priorDesignation = row.designation;

    row.status = APPROVAL_STATUS.READY_FOR_APPROVAL;
    row.signedByUserId = undefined;
    row.signedByName = '';
    row.designation = '';
    row.signatureImageUrl = '';
    row.signatureType = undefined;
    Object.assign(row, { signatureAssetId: null, signatureSha256: '', stampSource: null, stampAssetId: null, stampSha256: '' });
    row.signedAt = null;
    row.signingLocation = undefined; // the place belonged to the removed signature (it stays in history)
    row.signedPdfUrl = '';
    row.signedPdfFileName = '';
    row.updatedBy = user?._id;
    row.history.push({
      action: APPROVAL_HISTORY_ACTION.SIGNATURE_REMOVED, levelOrder: level.order, roleKey: level.roleKey,
      actorId: user?._id, actorName: user?.name || '', designation: priorDesignation,
      previousPdfUrl, reason, timestamp: new Date(),
    });
    await row.save();

    await updateMirror(adapter, documentId, {
      [adapter.mirrorStatusField]: 'READY_FOR_MD_APPROVAL',
      [adapter.pdfUrlField]: row.unsignedPdfUrl,
      [adapter.pdfFileNameField]: row.unsignedPdfFileName,
    });
    return row;
  },
};
