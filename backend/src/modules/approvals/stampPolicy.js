/**
 * Which official stamp a document prints — ONE backend-controlled mapping.
 *
 *   CHECKED   green "CHECKED"                 — the approver verified / approved the
 *                                               document; no money is authorised by it
 *   PAYMENT   purple "AUTHORIZED FOR PAYMENT" — the approval releases a payment
 *
 * The stamp follows the document's APPROVAL PURPOSE, never its content: a Purchase
 * Order carries amounts and payment terms but only commits the buyer to an order,
 * so it is CHECKED. Nothing here is a default — a document type that is not listed
 * prints NO stamp (and logs why) instead of quietly receiving the payment stamp.
 *
 * Keys are the approval engine's documentType, plus the non-engine documents that
 * print a stamp (PO) or are decided elsewhere (rate / unit change, new-vendor PO).
 */
import { logger } from '../../utils/logger.js';
import { AppError } from '../../utils/apiResponse.js';

export const STAMP_KIND = Object.freeze({ CHECKED: 'CHECKED', PAYMENT: 'PAYMENT' });

export const DOCUMENT_STAMP_KIND = Object.freeze({
  // — verification / approval only —
  PURCHASE_ORDER:    STAMP_KIND.CHECKED, // JSL and Other format alike; direct-MD, auto-approved, new-vendor and manual approval
  NEW_VENDOR_PO:     STAMP_KIND.CHECKED,
  RATE_CHANGE:       STAMP_KIND.CHECKED, // rate / unit change approval
  GRN:               STAMP_KIND.CHECKED, // inspection and verification
  // — payment authorisation —
  VOUCHER:           STAMP_KIND.PAYMENT, // Bill Passing / Purchase Voucher (all voucher types)
  PROFORMA_INVOICE:  STAMP_KIND.PAYMENT, // Advance Payment Authorization sheet and the advance payment advice
});

/** The stamp kind for a document type, or null (print no stamp) when it is not mapped. */
export const stampKindFor = (documentType) => {
  const kind = DOCUMENT_STAMP_KIND[documentType] || null;
  if (!kind) logger.error(`[stamp] no stamp is defined for document type "${documentType}" — printing none (add it to approvals/stampPolicy.js)`);
  return kind;
};

// ── Missing-stamp protection ──────────────────────────────────────────────────────────────
// A document whose stamp is required AND switched on must never be signed / finalised without it:
// the operation is refused (503) BEFORE any record is written, and can simply be retried.
export const STAMP_UNAVAILABLE_MESSAGE = 'The required stamp is currently unavailable. Please retry or contact your administrator.';

/**
 * Is the stamp this document type needs available? `company` is what loadPdfCompany() returns.
 *   CHECKED → the official green image          PAYMENT → the uploaded company stamp, else the official purple image
 * An unmapped type needs no stamp (none is ever printed for it). Never answers "yes" because some OTHER stamp exists.
 */
export const stampAvailableFor = (documentType, company = {}) => {
  const kind = DOCUMENT_STAMP_KIND[documentType] || null;
  if (kind === STAMP_KIND.CHECKED) return Boolean(company.checkedStampImage);
  if (kind === STAMP_KIND.PAYMENT) return Boolean(company.stampImage);
  return true;
};

/** Throws a 503 (friendly message) when the stamp this document type requires is unavailable. */
export const assertStampAvailable = (documentType, company = {}) => {
  if (stampAvailableFor(documentType, company)) return;
  logger.error(`[stamp] refused: the ${DOCUMENT_STAMP_KIND[documentType]} stamp image required for "${documentType}" is unavailable — nothing was signed / generated`);
  throw new AppError(STAMP_UNAVAILABLE_MESSAGE, 503);
};
