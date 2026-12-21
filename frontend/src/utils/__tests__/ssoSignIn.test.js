/**
 * Delegation Suite sign-in failures — what each outcome means and whether it is
 * retried. Plain node:test:
 *   node --test src/utils/__tests__/ssoSignIn.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SSO_MAX_ATTEMPTS,
  SSO_MAX_TIMEOUTS,
  SSO_RETRY_DELAYS_MS,
  TICKET_MIN_LIFE_MS,
  classifySsoNetworkError,
  classifySsoResponse,
  shouldRetrySso,
  ssoRetryDelayMs,
  ticketExpiryMs,
  ticketUsable,
} from '../ssoSignIn.js';

const api = (extra = {}) => ({ success: false, message: 'x', ...extra });

test('the ERP refusing the account is final and keeps its own reason', () => {
  for (const [status, code] of [[403, 'no-account'], [403, 'inactive'], [403, 'incomplete-profile'], [401, 'invalid-ticket']]) {
    assert.deepEqual(classifySsoResponse(status, api({ code })), { reason: code, transient: false });
  }
});

test('503 from the ERP API itself is "not configured" — a setup problem, not connectivity', () => {
  assert.deepEqual(classifySsoResponse(503, api()), { reason: 'erp-not-configured', transient: false });
});

test('gateway / throttling answers are connectivity and retried', () => {
  for (const status of [408, 429, 502, 503, 504]) {
    const failure = classifySsoResponse(status, null); // HTML from nginx / Netlify: not JSON
    assert.equal(failure.reason, 'network', `status ${status}`);
    assert.equal(failure.transient, true, `status ${status}`);
  }
  assert.equal(classifySsoResponse(429, api()).transient, true);
});

test('a real 500 from the ERP is a server error, retried once, never "network"', () => {
  const failure = classifySsoResponse(500, api());
  assert.equal(failure.reason, 'server-error');
  assert.equal(failure.transient, true);
  assert.equal(failure.maxAttempts, 2);
  // …whereas a 500 from a proxy (not the API's envelope) is a connectivity problem.
  assert.equal(classifySsoResponse(500, null).reason, 'network');
});

test('a ticket the ERP rejects without a code is invalid-ticket, not offline, not retried', () => {
  for (const status of [400, 401]) {
    assert.deepEqual(classifySsoResponse(status, null), { reason: 'invalid-ticket', transient: false });
  }
});

test('an answer that is not the API (host serving index.html for /api, 404, 403 w/o code) is a server error, not retried', () => {
  for (const status of [200, 403, 404, 405]) {
    assert.deepEqual(classifySsoResponse(status, null), { reason: 'server-error', transient: false }, `status ${status}`);
  }
});

test('an unknown "code" is ignored; array / primitive bodies do not throw', () => {
  assert.equal(classifySsoResponse(502, { code: 'whatever' }).reason, 'network');
  assert.equal(classifySsoResponse(200, []).reason, 'server-error');
  assert.equal(classifySsoResponse(200, 'text').reason, 'server-error');
});

test('fetch rejection is a transient network failure; timeouts are flagged', () => {
  assert.deepEqual(classifySsoNetworkError(), { reason: 'network', transient: true, timedOut: false });
  assert.equal(classifySsoNetworkError({ timedOut: true }).timedOut, true);
});

test('retries are bounded: total attempts, per-failure cap, and timeouts', () => {
  const net = classifySsoNetworkError();
  assert.equal(shouldRetrySso(net, { attempts: 1, timeouts: 0 }), true);
  assert.equal(shouldRetrySso(net, { attempts: SSO_MAX_ATTEMPTS - 1, timeouts: 0 }), true);
  assert.equal(shouldRetrySso(net, { attempts: SSO_MAX_ATTEMPTS, timeouts: 0 }), false, 'no infinite loop');

  const hung = classifySsoNetworkError({ timedOut: true });
  assert.equal(shouldRetrySso(hung, { attempts: 1, timeouts: SSO_MAX_TIMEOUTS - 1 }), true);
  assert.equal(shouldRetrySso(hung, { attempts: 2, timeouts: SSO_MAX_TIMEOUTS }), false, 'a hanging server is not waited on forever');

  const app500 = classifySsoResponse(500, api());
  assert.equal(shouldRetrySso(app500, { attempts: 1, timeouts: 0 }), true);
  assert.equal(shouldRetrySso(app500, { attempts: 2, timeouts: 0 }), false);

  // Answers that will not change are never retried.
  for (const failure of [classifySsoResponse(401, api({ code: 'invalid-ticket' })), classifySsoResponse(503, api()), classifySsoResponse(200, null)]) {
    assert.equal(shouldRetrySso(failure, { attempts: 1, timeouts: 0 }), false);
  }
});

test('backoff grows, is jittered ±20 %, and the whole budget stays near 10 s', () => {
  assert.equal(ssoRetryDelayMs(1, 0.5), SSO_RETRY_DELAYS_MS[0]);
  assert.equal(ssoRetryDelayMs(2, 0.5), SSO_RETRY_DELAYS_MS[1]);
  assert.equal(ssoRetryDelayMs(3, 0.5), SSO_RETRY_DELAYS_MS[2]);
  assert.equal(ssoRetryDelayMs(99, 0.5), SSO_RETRY_DELAYS_MS[2], 'never indexes past the table');
  assert.equal(ssoRetryDelayMs(0, 0.5), SSO_RETRY_DELAYS_MS[0]);
  assert.equal(ssoRetryDelayMs(1, 0), Math.round(SSO_RETRY_DELAYS_MS[0] * 0.8));
  assert.equal(ssoRetryDelayMs(1, 0.999), Math.round(SSO_RETRY_DELAYS_MS[0] * (0.8 + 0.999 * 0.4)));
  assert.ok(ssoRetryDelayMs(1, 0.999) <= SSO_RETRY_DELAYS_MS[0] * 1.2);
  const worst = SSO_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) * 1.2;
  assert.ok(worst <= 13000, `retry pauses total ${worst} ms`);
});

const ticketWithExp = (expSeconds) => {
  const enc = (o) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${enc({ alg: 'HS256' })}.${enc({ email: 'a@b.c', exp: expSeconds })}.sig`;
};

test('ticket expiry is read from the payload; unreadable tickets count as usable', () => {
  const now = Date.now();
  assert.equal(ticketExpiryMs(ticketWithExp(1700000000)), 1700000000 * 1000);
  assert.equal(ticketExpiryMs('garbage'), 0);
  assert.equal(ticketExpiryMs('a.b.c'), 0);
  assert.equal(ticketExpiryMs(undefined), 0);

  assert.equal(ticketUsable(ticketWithExp(Math.floor(now / 1000) + 40), now), true);
  assert.equal(ticketUsable(ticketWithExp(Math.floor((now + TICKET_MIN_LIFE_MS - 1500) / 1000)), now), false);
  assert.equal(ticketUsable(ticketWithExp(Math.floor(now / 1000) - 5), now), false, 'already expired');
  assert.equal(ticketUsable('opaque-ticket', now), true, 'cannot tell → let the server decide');
});
