/**
 * Signing location — device position → city (server-resolved, token-bound to the
 * signer) → printed under the signature. No database, no network: the geocoder is
 * stubbed with fetch fakes. Rendering is checked through the drawn text and through
 * page / geometry facts of the real PDFs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { pickNominatimPlace, pickGooglePlace, reverseGeocodeLocation, redactCoordinates } from '../../../common/geo/reverseGeocode.js';
import { logger } from '../../../utils/logger.js';
import {
  resolveSigningLocation, buildSigningMetadata, validateSigningLocation, signingCityOf, SIGNING_LOCATION_STATUS, automaticSigningMetadata,
} from '../../../common/geo/signingLocation.js';
import { buildVoucherPdfBuffer } from '../../procurement/voucher/voucher.pdf.js';
import { buildPiApprovalPdfBuffer } from '../../procurement/proforma-invoice/proformaInvoice.pdf.js';
import { buildOtherPoPdfBuffer, buildJslPoPdfBuffer } from '../../procurement/purchase-order/purchaseOrder.service.js';
import { renderSignatureWithLocation, approvalBlockH, APPROVAL_BLOCK_H } from '../signatureBlock.pdf.js';

const pageCount = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;
const drawnText = async (fn) => {
  const seen = [];
  const orig = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function (str, ...rest) {
    if (!this._inSpy) seen.push(String(str));
    this._inSpy = true;
    try { return orig.call(this, str, ...rest); } finally { this._inSpy = false; }
  };
  try { await fn(); } finally { PDFDocument.prototype.text = orig; }
  return seen;
};
const hasLocationLine = (texts) => texts.some((t) => t.startsWith('Location:'));

const md = { _id: '64b000000000000000000001', name: 'Gaurav Rawatt' };
const other = { _id: '64b000000000000000000002', name: 'Someone Else' };
const geocodeTo = (city, state = 'Maharashtra') => async () => ({ city, state, country: 'India' });
const where = { latitude: 19.69, longitude: 72.76, accuracy: 25 };

// ── City selection (never a district) ────────────────────────────────────────
test('nominatim: the city / town is picked, never the county / district', () => {
  assert.deepEqual(pickNominatimPlace({ town: 'Palghar', county: 'Palghar', state_district: 'Konkan', state: 'Maharashtra', country: 'India', postcode: '401404' }),
    { city: 'Palghar', state: 'Maharashtra', country: 'India' });
  assert.equal(pickNominatimPlace({ city: 'Mumbai', suburb: 'Andheri', county: 'Mumbai Suburban', state: 'Maharashtra' }).city, 'Mumbai');
  assert.equal(pickNominatimPlace({ city: 'Pune', state: 'Maharashtra' }).city, 'Pune');
  assert.equal(pickNominatimPlace({ village: 'Shirgaon', county: 'Palghar' }).city, 'Shirgaon');
  // Only district-level parts → no city rather than the wrong one.
  assert.equal(pickNominatimPlace({ county: 'Palghar', state_district: 'Konkan', state: 'Maharashtra' }).city, '');
});

test('google: locality first, district (level 2) never', () => {
  const comps = [
    { long_name: 'Palghar', types: ['locality', 'political'] },
    { long_name: 'Palghar', types: ['administrative_area_level_2', 'political'] },
    { long_name: 'Maharashtra', types: ['administrative_area_level_1', 'political'] },
    { long_name: 'India', types: ['country', 'political'] },
  ];
  assert.deepEqual(pickGooglePlace(comps), { city: 'Palghar', state: 'Maharashtra', country: 'India' });
  assert.equal(pickGooglePlace([{ long_name: 'Palghar', types: ['administrative_area_level_2'] }]).city, '');
});

test('reverse geocoding: a service failure or a city-less answer is an error — no guessed city', async () => {
  const ok = (body) => async () => ({ ok: true, json: async () => body });
  await assert.rejects(() => reverseGeocodeLocation(where, { fetchImpl: async () => { throw new Error('down'); } }), (e) => e.statusCode === 502);
  await assert.rejects(() => reverseGeocodeLocation(where, { fetchImpl: async () => ({ ok: false, status: 503 }) }), (e) => e.statusCode === 502);
  await assert.rejects(() => reverseGeocodeLocation(where, { fetchImpl: ok({ address: { county: 'Palghar' } }) }), (e) => e.statusCode === 422);
  assert.equal((await reverseGeocodeLocation(where, { fetchImpl: ok({ address: { town: 'Palghar', state: 'Maharashtra', country: 'India' } }) })).city, 'Palghar');
});

// ── Token: server-resolved, bound to the signer, expiring ────────────────────
test('validateSigningLocation rejects positions that are not real', () => {
  for (const bad of [{}, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: 181 }, { latitude: 'x', longitude: 1 }, { latitude: 1, longitude: 1, accuracy: -5 }]) {
    assert.throws(() => validateSigningLocation(bad), (e) => e.statusCode === 400);
  }
  assert.deepEqual(validateSigningLocation({ latitude: '19.7', longitude: '72.7', accuracy: 12.4 }), { latitude: 19.7, longitude: 72.7, accuracy: 12 });
});

test('a resolved location round-trips into the stored sub-document — city, state, country, no coordinates', async () => {
  const r = await resolveSigningLocation(where, md, { geocode: geocodeTo('Palghar') });
  assert.equal(r.city, 'Palghar');
  assert.equal(r.lowAccuracy, false);
  const meta = buildSigningMetadata({ locationToken: r.token }, md);
  assert.equal(meta.status, SIGNING_LOCATION_STATUS.CAPTURED);
  assert.deepEqual([meta.city, meta.state, meta.country, meta.source], ['Palghar', 'Maharashtra', 'India', 'BROWSER_GEOLOCATION']);
  assert.ok(meta.capturedAt instanceof Date);
  assert.ok(!JSON.stringify(meta).includes('19.69') && !JSON.stringify(r).includes('72.76'), 'coordinates are not kept');
});

test('the token cannot be forged, edited, replayed by someone else, or used after it expires', async () => {
  const r = await resolveSigningLocation(where, md, { geocode: geocodeTo('Mumbai') });
  const [payload, sig] = r.token.split('.');
  const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), c: 'Pune' })).toString('base64url');
  for (const bad of [`${edited}.${sig}`, `${payload}.${sig.slice(0, -2)}xx`, 'garbage', `${payload}.`]) {
    assert.throws(() => buildSigningMetadata({ locationToken: bad }, md), (e) => e.statusCode === 400);
  }
  assert.throws(() => buildSigningMetadata({ locationToken: r.token }, other), (e) => e.statusCode === 400, 'another user');
  assert.throws(() => buildSigningMetadata({ locationToken: r.token }, md, { now: () => Date.now() + 16 * 60 * 1000 }), (e) => e.statusCode === 400, 'expired');
});

test('no location sent → null (nothing printed); "continue without" → SKIPPED (nothing printed); low accuracy is flagged', async () => {
  assert.equal(buildSigningMetadata({}, md), null);
  const skipped = buildSigningMetadata({ locationSkipped: true }, md);
  assert.equal(skipped.status, 'SKIPPED');
  assert.equal(signingCityOf(skipped), '');
  const coarse = await resolveSigningLocation({ ...where, accuracy: 4500 }, md, { geocode: geocodeTo('Palghar') });
  assert.equal(coarse.lowAccuracy, true);
  const meta = buildSigningMetadata({ locationToken: coarse.token }, md);
  assert.equal(meta.status, 'LOW_ACCURACY');
  assert.equal(signingCityOf(meta), 'Palghar');
});

// ── Rendering ────────────────────────────────────────────────────────────────
const company = { name: 'Ms Ambika Global', address: 'Plot No.3, Shirgaon, Palghar (W) – 401 405' };
const voucher = { voucherType: 'PURCHASE', voucherNumber: 'AGL/PUR-494/26-27', voucherDate: new Date('2026-11-19'), vendorName: 'Avani Products', netPayableAmount: 7434, invoiceAmount: 7434 };
const signed = (location) => ({ signedByName: 'Gaurav Rawatt', designation: 'Managing Director', signedAt: new Date('2026-11-19T10:00:00'), stamp: { generated: true }, location });

test('voucher PDF: Palghar and Mumbai each print under the signature; none → no line', async () => {
  for (const city of ['Palghar', 'Mumbai', 'Nashik']) {
    const text = await drawnText(() => buildVoucherPdfBuffer(voucher, company, signed(city)));
    assert.ok(text.includes(`Location: ${city}`), city);
    assert.ok(text.includes('Authorized Signatory'));
  }
  for (const none of [undefined, '', '   ']) {
    assert.ok(!hasLocationLine(await drawnText(() => buildVoucherPdfBuffer(voucher, company, signed(none)))));
  }
  assert.ok(!hasLocationLine(await drawnText(() => buildVoucherPdfBuffer(voucher, company, null))), 'unsigned prints no location');
});

test('PI approval and advance sheets share the renderer — location prints there too', async () => {
  const pi = { piNumber: 'PI-1', vendorName: 'V', totalValue: 1000, items: [] };
  assert.ok((await drawnText(() => buildPiApprovalPdfBuffer(pi, company, signed('Pune')))).includes('Location: Pune'));
});

test('PO PDFs (OTHER and JSL): the location prints only on an approved PO and keeps the page count', async () => {
  const items = [{ itemName: 'Item', quantity: 10, unit: 'Kgs', rate: 100, taxableAmount: 1000, gstRate: 18, taxAmount: 180, totalAmount: 1180 }];
  const jslItems = [{ grade: 'J4', width: '1250', finish: '2B', quantity: 100, unit: 'Kgs', baseRate: 180, finalPrice: 177, value: 17700 }];
  const mk = (fmt, loc, status = 'APPROVED') => ({
    poNumber: 'AGL/PO-T/26-27', poFormatType: fmt, poDate: new Date('2026-10-20'), vendorName: 'Vendor', items: fmt === 'JSL' ? jslItems : items,
    approvalStatus: status,
    approval: { decidedBy: 'Gaurav Rawatt', decidedAt: new Date('2026-12-03'), ...(loc ? { signingLocation: loc } : {}) },
  });
  const palghar = { status: 'CAPTURED', city: 'Palghar', state: 'Maharashtra' };
  for (const [fmt, build] of [['OTHER', buildOtherPoPdfBuffer], ['JSL', buildJslPoPdfBuffer]]) {
    assert.ok((await drawnText(() => build(mk(fmt, palghar), {}))).includes('Location: Palghar'), fmt);
    assert.ok((await drawnText(() => build(mk(fmt, { ...palghar, city: 'Mumbai' }), {}))).includes('Location: Mumbai'), fmt);
    assert.ok(!hasLocationLine(await drawnText(() => build(mk(fmt, null), {}))), `${fmt}: an older approved PO prints the layout it always did`);
    assert.ok(!hasLocationLine(await drawnText(() => build(mk(fmt, { status: 'SKIPPED' }), {}))));
    assert.ok(!hasLocationLine(await drawnText(() => build(mk(fmt, palghar, 'DRAFT'), {}))), 'a draft is not signed');
    assert.equal(pageCount(await build(mk(fmt, palghar), {})), pageCount(await build(mk(fmt, null), {})), `${fmt}: no extra page`);
  }
});

test('the location line stays inside its width — a very long name shrinks, then is cut with "...", never overflows', () => {
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const calls = [];
  const orig = doc.text.bind(doc);
  doc.text = (str, x, y, opts) => { calls.push({ str, opts }); return orig(str, x, y, opts); };
  const h = renderSignatureWithLocation(doc, { location: 'Sri Jayawardenepura Kotte Metropolitan Municipal Corporation Area' }, 300, 700, 220);
  assert.ok(h > 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.width, 220);
  assert.equal(calls[0].opts.lineBreak, false);
  assert.ok(calls[0].str.startsWith('Location: Sri Jaya') && calls[0].str.endsWith('...'), calls[0].str);
  assert.equal(renderSignatureWithLocation(doc, { location: '' }, 300, 700, 220), 0);
  assert.equal(renderSignatureWithLocation(doc, null, 300, 700, 220), 0);
  doc.end();
});

test('block height grows only when a location prints (old documents keep their layout)', () => {
  assert.equal(approvalBlockH(null), APPROVAL_BLOCK_H);
  assert.equal(approvalBlockH({ location: '' }), APPROVAL_BLOCK_H);
  assert.ok(approvalBlockH({ location: 'Palghar' }) > APPROVAL_BLOCK_H);
});

// ── Provider failure modes, log hygiene, scope, automatic ────────────────────
test('a rate-limited provider (429) is a retryable 502, and no coordinates reach the log — even if the provider echoes them', async () => {
  const logged = [];
  const orig = logger.error;
  logger.error = (m) => logged.push(String(m));
  try {
    await assert.rejects(() => reverseGeocodeLocation({ latitude: 19.6967, longitude: 72.7699 }, { fetchImpl: async () => ({ ok: false, status: 429 }) }), (e) => e.statusCode === 502);
    await assert.rejects(() => reverseGeocodeLocation({ latitude: 19.6967, longitude: 72.7699 }, { fetchImpl: async () => { throw new Error('request to https://x/reverse?lat=19.6967&lon=72.7699 failed'); } }), (e) => e.statusCode === 502);
  } finally { logger.error = orig; }
  assert.equal(logged.length, 2);
  assert.ok(logged[0].includes('429'));
  assert.ok(!logged.join(' ').match(/19\.6967|72\.7699/), logged.join(' | '));
  assert.equal(redactCoordinates('lat=-23.2599&lon=77.4126'), 'lat=[redacted]&lon=[redacted]');
});

test('a token is bound to its signing event: another document, no scope, or the wrong user is refused', async () => {
  const r = await resolveSigningLocation({ ...where, scope: 'GRN:abc' }, md, { geocode: geocodeTo('Palghar') });
  assert.equal(buildSigningMetadata({ locationToken: r.token }, md, { scope: 'GRN:abc' }).city, 'Palghar');
  assert.throws(() => buildSigningMetadata({ locationToken: r.token }, md, { scope: 'GRN:other' }), (e) => e.statusCode === 400);
  assert.throws(() => buildSigningMetadata({ locationToken: r.token }, md), (e) => e.statusCode === 400, 'a scoped token without its scope');
  const bare = await resolveSigningLocation(where, md, { geocode: geocodeTo('Pune') });
  assert.throws(() => buildSigningMetadata({ locationToken: bare.token }, md, { scope: 'GRN:abc' }), (e) => e.statusCode === 400, 'an unscoped token for a scoped event');
  assert.throws(() => buildSigningMetadata({ locationToken: r.token }, other, { scope: 'GRN:abc' }), (e) => e.statusCode === 400);
});

test('an AUTOMATIC signing record never prints a city (and a city-less / SKIPPED one neither)', () => {
  const auto = automaticSigningMetadata();
  assert.equal(auto.status, 'AUTOMATIC');
  assert.equal(auto.city, undefined);
  assert.equal(signingCityOf(auto), '');
  assert.equal(signingCityOf({ status: 'AUTOMATIC', city: 'Pune' }), '', 'even if a city were somehow present');
  assert.equal(signingCityOf({ status: 'SKIPPED', city: 'Pune' }), '');
  assert.equal(signingCityOf({ status: 'CAPTURED', city: 'Pune' }), 'Pune');
});
