/**
 * GRN Proof — the files uploaded against a GRN (the challan / invoice copy).
 *
 * A GRN keeps ALL its proof files in `challanDocuments`; `challanDocument` always mirrors the FIRST of
 * them so every older reader keeps working. A GRN saved before the list existed has only
 * `challanDocument`: it is read as a list of one (grnProofOf) and gains the list on its next proof edit.
 * Pure helpers — no DB.
 */

export const MAX_GRN_PROOF_FILES = 10;

/** Only real files, one entry per stored file, at most 10; an upload time already known is kept. */
export const stampGrnDocs = (docs = [], { now = new Date(), existing = [] } = {}) => {
  const known = new Map((existing || []).filter((d) => d?.fileUrl).map((d) => [d.fileUrl, d.uploadedAt]));
  const seen = new Set();
  const out = [];
  for (const d of docs || []) {
    const url = d?.fileUrl;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ fileName: d.fileName || '', fileUrl: url, fileType: d.fileType || '', uploadedAt: d.uploadedAt || known.get(url) || now });
  }
  return out.slice(0, MAX_GRN_PROOF_FILES);
};

/** The proof files a GRN holds: its list, else its one older document. */
export const grnProofOf = (grn) => (grn?.challanDocuments?.length ? [...grn.challanDocuments] : [grn?.challanDocument])
  .filter((d) => d?.fileUrl)
  .map((d) => ({ fileName: d.fileName || '', fileUrl: d.fileUrl, fileType: d.fileType || '', uploadedAt: d.uploadedAt || null }));

/** Proof fields for a GRN create: the list wins; a lone document from an older caller is a list of one. */
export const grnProofForCreate = (data = {}) => {
  const list = data.challanDocuments !== undefined
    ? stampGrnDocs(data.challanDocuments)
    : stampGrnDocs(data.challanDocument?.fileUrl ? [data.challanDocument] : []);
  return { challanDocuments: list, challanDocument: list[0] || undefined };
};

/**
 * The proof list a request wants, or null when it says nothing about proof.
 *   challanDocuments  the whole list (removed files drop out)
 *   challanDocument   an older caller's single document — the same file as the first one leaves the list
 *                     untouched (so extra files are never dropped by an unrelated edit); another file
 *                     replaces it; an empty one clears it
 */
export const wantedGrnProof = (data = {}, grn) => {
  const current = grnProofOf(grn);
  if (data.challanDocuments !== undefined) return stampGrnDocs(data.challanDocuments, { existing: current });
  if (data.challanDocument === undefined || data.challanDocument === null) return null;
  if (!data.challanDocument.fileUrl) return [];
  if (data.challanDocument.fileUrl === current[0]?.fileUrl) return current;
  return stampGrnDocs([data.challanDocument]);
};

/** The fields to store for a wanted list. */
export const grnProofFields = (list) => ({ challanDocuments: list, challanDocument: list[0] || {} });

/** Did the request change the stored proof (by files, in order)? */
export const grnProofChanged = (wanted, grn) => wanted !== null
  && wanted.map((d) => d.fileUrl).join('|') !== grnProofOf(grn).map((d) => d.fileUrl).join('|');
