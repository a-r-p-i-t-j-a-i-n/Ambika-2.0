/**
 * Real-provider validation of the signing-location reverse geocoder (common/geo/reverseGeocode.js).
 *
 *   node src/scripts/geocoderRealCheck.js                 4 public city coordinates against the CONFIGURED provider
 *   node src/scripts/geocoderRealCheck.js --raw           also prints the shape of the provider's address block (keys only)
 *   GEOCODER_URL=http://127.0.0.1:9 node ... --fail       network-failure path (nothing listens there)
 *   GEOCODER_TIMEOUT_MS=1 node ... --timeout              timeout path
 *
 * Uses well-known PUBLIC city-centre coordinates only (no personal location). One request per second and a
 * handful in total, as the public Nominatim usage policy requires (max 1 req/s, identifying User-Agent).
 * Coordinates are never printed by the geocoder's own logging; this script prints them only as the test input.
 */
import env from '../config/env.js';
import { reverseGeocodeLocation } from '../common/geo/reverseGeocode.js';

const CASES = [
  { name: 'Bhopal', lat: 23.2599, lon: 77.4126, city: 'Bhopal', state: 'Madhya Pradesh' },
  { name: 'Palghar', lat: 19.6967, lon: 72.7699, city: 'Palghar', state: 'Maharashtra' },
  { name: 'Mumbai', lat: 19.076, lon: 72.8777, city: 'Mumbai', state: 'Maharashtra' },
  { name: 'Pune', lat: 18.5204, lon: 73.8567, city: 'Pune', state: 'Maharashtra' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mode = process.argv[2] || '';
console.log(`provider=${env.GEOCODER_PROVIDER} url=${env.GEOCODER_URL || '(provider default)'} key=${env.GEOCODER_API_KEY ? 'set' : 'not set'} ua=${env.GEOCODER_USER_AGENT} timeoutMs=${env.GEOCODER_TIMEOUT_MS}`);

let bad = 0;
const check = (n, ok, d = '') => { if (!ok) bad += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); };

if (mode === '--fail' || mode === '--timeout') {
  const t0 = Date.now();
  try { await reverseGeocodeLocation({ latitude: CASES[1].lat, longitude: CASES[1].lon }); check(`${mode}: expected an error`, false); }
  catch (e) { check(`${mode} → AppError ${e.statusCode} "${e.message}" after ${Date.now() - t0} ms`, e.statusCode === 502); }
  process.exit(bad ? 1 : 0);
}

for (const c of CASES) {
  try {
    const p = await reverseGeocodeLocation({ latitude: c.lat, longitude: c.lon });
    check(`${c.name} → ${p.city}, ${p.state}, ${p.country}`, p.city === c.city && p.state === c.state, `expected ${c.city}, ${c.state}`);
  } catch (e) { check(`${c.name} → error ${e.statusCode} ${e.message}`, false); }
  await sleep(1100);
}
// Open sea (0,0): the provider answers "Unable to geocode" → no address → no city, never a guess.
try { await reverseGeocodeLocation({ latitude: 0, longitude: 0 }); check('open sea → error expected', false); }
catch (e) { check(`open sea (0,0) → ${e.statusCode} "${e.message}" (no city invented)`, e.statusCode === 422); }
process.exit(bad ? 1 : 0);
