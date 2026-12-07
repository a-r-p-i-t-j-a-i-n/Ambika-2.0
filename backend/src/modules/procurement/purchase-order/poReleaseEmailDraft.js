/**
 * Bulk Release (Step 1.4) — the email of one PO as the user set it in that
 * row's Preview window: To / CC / BCC, subject and message. Pure rules, no DB.
 *
 * A PO without one is emailed as before (Vendor Master recipients + the batch
 * CC/BCC, default subject and message). A list the user did not send
 * (undefined) keeps the Vendor Master value; an empty list they did send means
 * "nobody" — e.g. every CC removed.
 */

const cleanList = (list) => [...new Set((list || [])
  .map((e) => String(e || '').trim().toLowerCase())
  .filter(Boolean))];

/** { poId → email the user set } from the request's `emails` array. */
export const releaseDraftsById = (drafts = []) => new Map((drafts || [])
  .filter((d) => d?.poId)
  .map((d) => [String(d.poId), d]));

/**
 * The email to send for a PO: `resolved` = { to, cc, bcc } from the Vendor
 * Master; `draft` = what the user set in Preview (or nothing). subject /
 * message are null when the defaults should be used.
 */
export const applyReleaseDraft = (resolved, draft) => {
  const base = { to: resolved?.to || [], cc: resolved?.cc || [], bcc: resolved?.bcc || [], subject: null, message: null };
  if (!draft) return base;
  return {
    to: Array.isArray(draft.to) ? cleanList(draft.to) : base.to,
    cc: Array.isArray(draft.cc) ? cleanList(draft.cc) : base.cc,
    bcc: Array.isArray(draft.bcc) ? cleanList(draft.bcc) : base.bcc,
    subject: String(draft.subject || '').trim() || null,
    message: String(draft.message || '').trim() || null,
  };
};

/** Plain text typed by a user → safe HTML for the email body. */
export const messageToHtml = (text) => String(text || '').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/\n/g, '<br/>');
