import crypto from 'crypto';
import { Schema } from 'mongoose';
import env from '../../config/env.js';
import { AppError } from '../../utils/apiResponse.js';
import { reverseGeocodeLocation } from './reverseGeocode.js';

/**
 * The place a document was signed from.
 *
 * Flow: the signer's browser reads its position (only inside the signing dialog),
 * sends the coordinates to `resolveSigningLocation`, which reverse-geocodes them
 * and answers with the city AND a short-lived signed `token`. The sign / approve
 * request carries only that token — so the stored city is one this server resolved
 * for this very user (never a free-typed string), and the coordinates are neither
 * stored nor logged. `buildSigningMetadata` turns the token into the sub-document
 * saved with the individual approval event. It is a browser-reported position,
 * not a tamper-proof or legally verified one.
 */

export const SIGNING_LOCATION_STATUS = Object.freeze({
  CAPTURED: 'CAPTURED',           // city resolved from the device position
  LOW_ACCURACY: 'LOW_ACCURACY',   // resolved, but the device reported a coarse fix
  SKIPPED: 'SKIPPED',             // the signer chose to continue without a location
  AUTOMATIC: 'AUTOMATIC',         // the system applied the signature with no signer at a device (e.g. an automatic release approval)
});
export const SIGNING_LOCATION_SOURCE = 'BROWSER_GEOLOCATION';
export const LOW_ACCURACY_METERS = 1000;
const TOKEN_TTL_MS = 15 * 60 * 1000;

/** Mongoose sub-document, shared by the approval row, its history and a PO's approval. */
export const signingLocationFields = {
  status:     { type: String, enum: Object.values(SIGNING_LOCATION_STATUS) },
  city:       { type: String, trim: true },
  state:      { type: String, trim: true },
  country:    { type: String, trim: true },
  accuracy:   { type: Number },        // metres, as reported by the device
  capturedAt: { type: Date },
  source:     { type: String, trim: true },
};
export const signingLocationSchema = () => new Schema(signingLocationFields, { _id: false });

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const mac = (payload) => crypto.createHmac('sha256', env.JWT_SECRET).update(`signing-location.${payload}`).digest('base64url');

const num = (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v);

/** Validate a raw device position. Throws AppError(400) on anything that is not a real fix. */
export const validateSigningLocation = ({ latitude, longitude, accuracy } = {}) => {
  const lat = num(latitude);
  const lon = num(longitude);
  const acc = accuracy == null || accuracy === '' ? null : Number(accuracy);
  const ok = (n, lim) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= lim;
  if (!ok(lat, 90) || !ok(lon, 180)) throw new AppError('The device position is not valid', 400);
  if (acc != null && (!Number.isFinite(acc) || acc < 0 || acc > 1e7)) throw new AppError('The device position accuracy is not valid', 400);
  return { latitude: lat, longitude: lon, accuracy: acc == null ? null : Math.round(acc) };
};

/**
 * Coordinates → { city, state, country, accuracy, capturedAt, lowAccuracy, token }.
 * `capturedAt` is the server's clock. The token binds the result to `user`.
 */
export const resolveSigningLocation = async (position, user, { geocode = reverseGeocodeLocation, now = () => Date.now() } = {}) => {
  const { latitude, longitude, accuracy } = validateSigningLocation(position);
  // What this location is for (`<DOCUMENT_TYPE>:<id>`, or `PO:new` for a PO about to be created):
  // a token only works for the signing event it was taken for.
  const scope = String(position?.scope || '').slice(0, 80);
  const place = await geocode({ latitude, longitude });
  const capturedAt = now();
  const payload = b64(JSON.stringify({
    u: String(user?._id || ''), z: scope, c: place.city, s: place.state, k: place.country, a: accuracy, t: capturedAt, e: capturedAt + TOKEN_TTL_MS,
  }));
  return {
    city: place.city, state: place.state, country: place.country, accuracy,
    capturedAt: new Date(capturedAt),
    lowAccuracy: accuracy != null && accuracy > LOW_ACCURACY_METERS,
    token: `${payload}.${mac(payload)}`,
  };
};

const BAD_TOKEN = 'The signing location is invalid or has expired — refresh the location and try again';

/**
 * The sub-document to save with a signing event, from the request's
 * `{ locationToken, locationSkipped }`:
 *   token   → CAPTURED / LOW_ACCURACY with the city this server resolved for this user
 *   skipped → { status: SKIPPED } (the signer knowingly continued without one)
 *   neither → null: the caller sent nothing (an older client / an automatic approval) — no location, no print.
 */
export const buildSigningMetadata = ({ locationToken, locationSkipped } = {}, user, { now = () => Date.now(), scope = '' } = {}) => {
  if (locationToken) {
    const [payload, sig] = String(locationToken).split('.');
    const expect = payload ? mac(payload) : '';
    const a = Buffer.from(String(sig || ''));
    const b = Buffer.from(expect);
    if (!payload || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new AppError(BAD_TOKEN, 400);
    let p;
    try { p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { throw new AppError(BAD_TOKEN, 400); }
    if (!p?.c || p.u !== String(user?._id || '') || (p.z || '') !== scope || !(p.e > now())) throw new AppError(BAD_TOKEN, 400);
    return {
      status: p.a != null && p.a > LOW_ACCURACY_METERS ? SIGNING_LOCATION_STATUS.LOW_ACCURACY : SIGNING_LOCATION_STATUS.CAPTURED,
      city: p.c, state: p.s || '', country: p.k || '', accuracy: p.a ?? undefined,
      capturedAt: new Date(p.t), source: SIGNING_LOCATION_SOURCE,
    };
  }
  if (locationSkipped) return { status: SIGNING_LOCATION_STATUS.SKIPPED, capturedAt: new Date(now()), source: SIGNING_LOCATION_SOURCE };
  return null;
};

/** Recorded when the system applies a signature without a signer at a device — no location, and none is ever inferred. */
export const automaticSigningMetadata = (now = Date.now()) => ({ status: SIGNING_LOCATION_STATUS.AUTOMATIC, capturedAt: new Date(now), source: 'SYSTEM' });

/** The city a PDF prints for a stored signing location — '' (print nothing) unless a city was really resolved. */
export const signingCityOf = (loc) => (loc && [SIGNING_LOCATION_STATUS.CAPTURED, SIGNING_LOCATION_STATUS.LOW_ACCURACY].includes(loc.status) ? String(loc.city || '').trim() : '');
