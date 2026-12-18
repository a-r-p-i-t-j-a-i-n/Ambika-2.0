import env from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { AppError } from '../../utils/apiResponse.js';

/**
 * Reverse geocoding for the signing location: (latitude, longitude) → the CITY the
 * MD is in. Nothing here stores or logs coordinates, and an address that has no
 * city-level part resolves to `null` — never to a district / county, which would
 * print the wrong place (Palghar town must not become "Palghar district" and the
 * Thane-district suburbs must not all become "Thane").
 *
 * Providers (env.GEOCODER_PROVIDER): `nominatim` (any Nominatim-compatible server)
 * and `google`. Both are called server-side so no key is exposed to the browser.
 */

// An upstream error can echo the request URL — which holds the coordinates. Never let them reach a log line.
export const redactCoordinates = (m) => String(m).replace(/-?\d{1,3}\.\d{3,}/g, '[redacted]');

const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();

// Nominatim address keys that name a settlement, most to least specific "city".
// `county`, `state_district` and `district` are administrative areas, not places.
const NOMINATIM_CITY_KEYS = ['city', 'town', 'municipality', 'village', 'hamlet'];

/** { city, state, country } from a Nominatim `address` object; city is '' when there is none. */
export const pickNominatimPlace = (address = {}) => {
  let city = '';
  for (const k of NOMINATIM_CITY_KEYS) {
    if (clean(address[k])) { city = clean(address[k]); break; }
  }
  return { city, state: clean(address.state), country: clean(address.country) };
};

/** Same, from Google's `address_components`. locality → postal_town → taluka (level 3); never the district (level 2). */
export const pickGooglePlace = (components = []) => {
  const find = (type) => clean(components.find((c) => (c.types || []).includes(type))?.long_name);
  return {
    city: find('locality') || find('postal_town') || find('administrative_area_level_3'),
    state: find('administrative_area_level_1'),
    country: find('country'),
  };
};

const fetchJson = async (url, headers, fetchImpl) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), env.GEOCODER_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers, signal: ctl.signal });
    if (!res.ok) throw new Error(`geocoder answered HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};

const GEOCODE_FAILED = 'The location service is unavailable right now — please retry';
export const CITY_UNRESOLVED = 'Could not work out the city for this location — please retry';

/**
 * Resolve a position to { city, state, country }. Throws AppError(502) when the
 * service fails and AppError(422) when it answers but names no city.
 * `fetchImpl` is injectable for tests.
 */
export const reverseGeocodeLocation = async ({ latitude, longitude }, { fetchImpl = globalThis.fetch } = {}) => {
  let place;
  try {
    if (env.GEOCODER_PROVIDER === 'google') {
      if (!env.GEOCODER_API_KEY) throw new Error('GEOCODER_API_KEY is not set');
      const base = env.GEOCODER_URL || 'https://maps.googleapis.com/maps/api/geocode/json';
      const url = `${base}?latlng=${latitude},${longitude}&result_type=locality|administrative_area_level_3&language=en&key=${encodeURIComponent(env.GEOCODER_API_KEY)}`;
      const body = await fetchJson(url, {}, fetchImpl);
      if (body.status !== 'OK' && body.status !== 'ZERO_RESULTS') throw new Error(`google geocoder status ${body.status}`);
      place = pickGooglePlace(body.results?.[0]?.address_components);
    } else {
      const base = env.GEOCODER_URL || 'https://nominatim.openstreetmap.org';
      const key = env.GEOCODER_API_KEY ? `&key=${encodeURIComponent(env.GEOCODER_API_KEY)}` : '';
      // zoom 14 returns the FULL address hierarchy (suburb + city). Lower zooms can name a nested town instead of the
      // city (verified on the public service: zoom 12 at central Pune answers "Khadki", zoom 14 answers city Pune).
      // accept-language keeps names in English.
      const url = `${base}/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=14&addressdetails=1&accept-language=en${key}`;
      const body = await fetchJson(url, { 'User-Agent': env.GEOCODER_USER_AGENT, Accept: 'application/json' }, fetchImpl);
      place = pickNominatimPlace(body?.address);
    }
  } catch (err) {
    // Deliberately no coordinates in the log line.
    logger.error(`[geo] reverse geocoding failed (${env.GEOCODER_PROVIDER}): ${err.name === 'AbortError' ? 'timed out' : redactCoordinates(err.message)}`);
    throw new AppError(GEOCODE_FAILED, 502);
  }
  if (!place.city) throw new AppError(CITY_UNRESOLVED, 422);
  return place;
};
