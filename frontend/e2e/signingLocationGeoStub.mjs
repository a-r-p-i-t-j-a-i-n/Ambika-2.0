/**
 * A Nominatim-shaped geocoder for the signing-location spec (signingLocation.e2e.mjs):
 * answers /reverse?lat=&lon= from a small table, so the backend's REAL reverse-geocoding
 * code path runs without the internet. `GET /__mode?m=down` makes it fail (503), `m=ok` restores it.
 *
 *   node e2e/signingLocationGeoStub.mjs        (listens on 127.0.0.1:5096)
 */
import http from 'http';

// Keyed by lat,lon rounded to 1 decimal. Palghar's answer is the realistic one: a TOWN inside a
// county/district of the same name — the district must never be what gets printed.
const PLACES = {
  '19.7,72.8': { town: 'Palghar', county: 'Palghar', state_district: 'Konkan Division', state: 'Maharashtra', country: 'India', postcode: '401404' },
  '19.1,72.9': { city: 'Mumbai', suburb: 'Andheri', county: 'Mumbai Suburban', state: 'Maharashtra', country: 'India' },
  '18.5,73.9': { city: 'Pune', state: 'Maharashtra', country: 'India' },
  '19.0,73.0': { county: 'Thane', state: 'Maharashtra', country: 'India' }, // district only → no city
};
let mode = 'ok';
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__mode') { mode = u.searchParams.get('m'); res.end(mode); return; }
  if (mode === 'down') { res.statusCode = 503; res.end('{}'); return; }
  const k = `${Number(u.searchParams.get('lat')).toFixed(1)},${Number(u.searchParams.get('lon')).toFixed(1)}`;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ address: PLACES[k] || {} }));
}).listen(5096, '127.0.0.1', () => console.log('geocoder stub on 127.0.0.1:5096'));
