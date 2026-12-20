/**
 * Delegation Suite → ERP sign-in (POST /auth/sso): what a failed attempt MEANS,
 * and whether it is worth trying again. Pure functions — no React, no network —
 * so the rules can be tested on their own (see __tests__/ssoSignIn.test.js).
 *
 * The result of a failed attempt is `{ reason, transient, maxAttempts?, timedOut? }`:
 *
 *   reason     what the Suite shows (EmbedBridge → `erp:auth-failed { reason }`):
 *                no-account · inactive · incomplete-profile · invalid-ticket
 *                                    the ERP answered and said no — the user's
 *                                    account / ticket, never a connection problem
 *                erp-not-configured  the ERP answered "ERP sign-in is not configured"
 *                server-error        the ERP answered, but with an error or with
 *                                    something that is not the API at all (a proxy
 *                                    serving the web page instead of /api, a 500)
 *                network             no usable answer: no connection, a timeout,
 *                                    or a gateway error (502 / 503 / 504 / 429 / 408)
 *   transient  true  → the same request may well succeed a moment later (the
 *                      ERP restarting, a gateway blip), so it is retried a few
 *                      times with a growing pause before the Suite is told.
 *              false → the answer will not change by asking again.
 */

// Codes the ERP backend itself puts on a sign-in refusal (auth.controller `ssoFail`).
export const SSO_FAILURE_CODES = new Set(['no-account', 'inactive', 'invalid-ticket', 'incomplete-profile']);

// One sign-in episode may make at most this many attempts in total…
export const SSO_MAX_ATTEMPTS = 4;
// …and a request that hung until the timeout is tried again at most once.
export const SSO_MAX_TIMEOUTS = 2;
// Pause before attempt 2, 3, 4 (±20 % jitter, see ssoRetryDelayMs): about 10 s
// in all — long enough for a restarting backend to start listening again.
export const SSO_RETRY_DELAYS_MS = [1500, 3000, 6000];
// A ticket lives 60 s. With less than this left it is not sent again; a fresh
// one is asked for instead.
export const TICKET_MIN_LIFE_MS = 5000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {number} status  HTTP status of the response
 * @param {unknown} body   parsed JSON body, or null when it was not JSON
 */
export const classifySsoResponse = (status, body) => {
  const code = isObject(body) ? body.code : undefined;
  if (SSO_FAILURE_CODES.has(code)) return { reason: code, transient: false };

  // Answered by the ERP API itself (its error envelope is `{ success: false }`),
  // as opposed to a gateway / proxy / web server answering in its place.
  const fromApi = isObject(body) && body.success === false;

  if (status === 503 && fromApi) return { reason: 'erp-not-configured', transient: false };

  // Gateway / throttling: the request never reached a working ERP.
  if ([408, 429, 502, 503, 504].includes(status)) return { reason: 'network', transient: true };
  if (status >= 500) {
    return fromApi
      ? { reason: 'server-error', transient: true, maxAttempts: 2 } // a real error from the ERP: one more try, then say so
      : { reason: 'network', transient: true };
  }

  if (status === 400 || status === 401) return { reason: 'invalid-ticket', transient: false };
  // Any other answer — 403/404 without a code, or a 200 that is not a sign-in
  // (e.g. the host serving index.html for /api): nothing to retry, and not "offline".
  return { reason: 'server-error', transient: false };
};

/** fetch() itself rejected: no connection, the connection was cut, or our own timeout fired. */
export const classifySsoNetworkError = ({ timedOut = false } = {}) => ({
  reason: 'network',
  transient: true,
  timedOut,
});

/**
 * Should the sign-in be attempted again?
 * @param {{ transient: boolean, maxAttempts?: number, timedOut?: boolean }} failure
 * @param {{ attempts: number, timeouts: number }} episode  counts INCLUDING the attempt that just failed
 */
export const shouldRetrySso = (failure, episode) => {
  if (!failure?.transient) return false;
  if (episode.attempts >= (failure.maxAttempts ?? SSO_MAX_ATTEMPTS)) return false;
  if (episode.timeouts >= SSO_MAX_TIMEOUTS) return false;
  return true;
};

/** Pause (ms) before the next attempt; `attempts` = attempts made so far; `random` ∈ [0, 1). */
export const ssoRetryDelayMs = (attempts, random = Math.random()) => {
  const base = SSO_RETRY_DELAYS_MS[Math.min(Math.max(attempts, 1), SSO_RETRY_DELAYS_MS.length) - 1];
  return Math.round(base * (0.8 + random * 0.4));
};

/**
 * Expiry of a ticket (epoch ms) read from its payload, 0 when unreadable. It is
 * only used to decide whether to resend it or ask for a new one — the ERP
 * server still verifies the signature and expiry itself.
 */
export const ticketExpiryMs = (ticket) => {
  try {
    const part = String(ticket).split('.')[1];
    if (!part) return 0;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const exp = JSON.parse(json)?.exp;
    return typeof exp === 'number' ? exp * 1000 : 0;
  } catch {
    return 0;
  }
};

/** True when the ticket is still good for a resend: unknown expiry counts as good. */
export const ticketUsable = (ticket, now = Date.now()) => {
  const exp = ticketExpiryMs(ticket);
  return !exp || exp - now >= TICKET_MIN_LIFE_MS;
};
