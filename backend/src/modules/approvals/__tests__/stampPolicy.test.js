/**
 * Which stamp each document prints (approvals/stampPolicy.js) — the mapping, the
 * "no payment default" rule, and the engine's signed-PDF stamp for each document type.
 * Pure: no database (rows are built in the test, generated stamps only).
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';

import { STAMP_KIND, DOCUMENT_STAMP_KIND, stampKindFor, stampAvailableFor, assertStampAvailable, STAMP_UNAVAILABLE_MESSAGE } from '../stampPolicy.js';
import { pdfSignatureOf } from '../approval.service.js';
import { buildVoucherPdfBuffer } from '../../procurement/voucher/voucher.pdf.js';
import { buildGrnPdfBuffer } from '../../procurement/grn/grnPdf.js';
import { builtinCheckedStamp, builtinPaymentStamp } from '../../../services/aglPdfTheme.js';
import { isRenderablePdfImage } from '../../pricing/company-pdf-assets.js';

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

test('PO, new-vendor PO, rate / unit change and GRN are CHECKED; voucher and advance payment are PAYMENT', () => {
  for (const t of ['PURCHASE_ORDER', 'NEW_VENDOR_PO', 'RATE_CHANGE', 'GRN']) assert.equal(stampKindFor(t), STAMP_KIND.CHECKED, t);
  for (const t of ['VOUCHER', 'PROFORMA_INVOICE']) assert.equal(stampKindFor(t), STAMP_KIND.PAYMENT, t);
});

test('an unmapped document type gets NO stamp — the payment stamp is not a default', () => {
  for (const t of ['QC', 'SOMETHING_NEW', '', undefined, null]) assert.equal(stampKindFor(t), null, String(t));
});

test('the payment stamp is only ever mapped to documents that authorise a payment', () => {
  const payment = Object.entries(DOCUMENT_STAMP_KIND).filter(([, k]) => k === STAMP_KIND.PAYMENT).map(([t]) => t).sort();
  assert.deepEqual(payment, ['PROFORMA_INVOICE', 'VOUCHER']);
  assert.ok(!('PURCHASE_ORDER' in DOCUMENT_STAMP_KIND) || DOCUMENT_STAMP_KIND.PURCHASE_ORDER === STAMP_KIND.CHECKED);
});

const embeddedImages = async (fn) => {
  const seen = [];
  const orig = PDFDocument.prototype.image;
  PDFDocument.prototype.image = function (src, ...rest) { if (Buffer.isBuffer(src)) seen.push(src); return orig.call(this, src, ...rest); };
  try { await fn(); } finally { PDFDocument.prototype.image = orig; }
  return seen;
};
const has = (imgs, buf) => imgs.some((b) => b.equals(buf));
const CHECKED = builtinCheckedStamp();
const PAYMENT = builtinPaymentStamp();

const pngChunks = (b) => { const out = {}; let off = 8; while (off < b.length) { const len = b.readUInt32BE(off); out[b.toString('latin1', off + 4, off + 8)] = b.subarray(off + 8, off + 8 + len); off += 12 + len; } return out; };

test('the two official stamp files exist, are different 1254px PNGs, PDFKit can embed them', () => {
  for (const b of [CHECKED, PAYMENT]) {
    assert.ok(Buffer.isBuffer(b) && b.subarray(1, 4).toString() === 'PNG');
    assert.equal(b.readUInt32BE(16), 1254); assert.equal(b.readUInt32BE(20), 1254);
    assert.ok(isRenderablePdfImage(b));
  }
  assert.ok(!CHECKED.equals(PAYMENT));
});

test('the official stamps have a TRANSPARENT background and stay optimised (no opaque #F7F7F7 square, no 1 MB files)', () => {
  for (const b of [CHECKED, PAYMENT]) {
    const c = pngChunks(b); const colorType = b[25];
    // palette + tRNS (smallest lossless form of a single-ink stamp) with a fully transparent entry, or RGBA
    assert.ok(colorType === 6 || (colorType === 3 && c.tRNS && c.tRNS[0] === 0), 'has an alpha channel with fully transparent pixels');
    assert.ok(b.length < 300 * 1024, `${b.length} bytes`);
  }
});

const approved = (extra = {}) => ({
  status: 'APPROVED', signedByName: 'MD', designation: 'MD', signedAt: new Date('2026-12-18'), stampSource: 'GENERATED', ...extra,
});

test('pdfSignatureOf: a GRN row re-prints the official green CHECKED image; a legacy voucher / advance row its recorded payment stamp', async () => {
  const grn = (await pdfSignatureOf(approved(), { documentType: 'GRN' })).stamp;
  assert.equal(grn.checked, true); assert.ok(grn.image.equals(CHECKED));
  // even a GRN signed before the green stamp existed (payment image recorded) is never re-printed purple
  const old = (await pdfSignatureOf(approved({ stampSource: 'IMAGE', stampAssetId: 'x' }), { documentType: 'GRN' })).stamp;
  assert.ok(old.image.equals(CHECKED));
  assert.deepEqual((await pdfSignatureOf(approved({ documentType: 'VOUCHER' }))).stamp, { generated: true });
  assert.deepEqual((await pdfSignatureOf(approved(), { documentType: 'PROFORMA_INVOICE' })).stamp, { generated: true });
});

test('pdfSignatureOf: no stamp recorded (NONE) or an unmapped type → no stamp', async () => {
  assert.equal((await pdfSignatureOf(approved({ stampSource: 'NONE' }), { documentType: 'GRN' })).stamp, null);
  assert.equal((await pdfSignatureOf(approved(), { documentType: 'MYSTERY' })).stamp, null);
  assert.equal(await pdfSignatureOf(approved({ status: 'PENDING' }), { documentType: 'GRN' }), null);
});

const sigWith = (stamp) => ({ imageBuffer: null, signedByName: 'MD', designation: 'MD', signedAt: new Date('2026-12-18'), stamp, stampBand: ['AUTHORIZED FOR', 'PAYMENT'] });

test('rendered voucher: embeds the official PAYMENT image, never the CHECKED one', async () => {
  const v = { voucherType: 'PURCHASE', voucherNumber: 'V/1', voucherDate: new Date('2026-12-18'), vendorName: 'Vendor', netPayableAmount: 100, items: [] };
  const imgs = await embeddedImages(() => buildVoucherPdfBuffer(v, { name: 'Co' }, sigWith({ image: PAYMENT })));
  assert.ok(has(imgs, PAYMENT) && !has(imgs, CHECKED));
});

test('rendered GRN signed with the CHECKED stamp embeds the official CHECKED image, not the payment image, and draws no stamp from code', async () => {
  const grn = { grnNumber: 'GRN/1', grnDate: new Date('2026-12-18'), vendorName: 'Vendor', items: [] };
  const sig = { ...sigWith({ checked: true, image: CHECKED }), stampBand: 'MD APPROVED' };
  let text;
  const imgs = await embeddedImages(async () => { text = await drawnText(() => buildGrnPdfBuffer(grn, { name: 'Co' }, sig)); });
  assert.ok(has(imgs, CHECKED) && !has(imgs, PAYMENT));
  assert.ok(!text.includes('CHECKED') && !text.includes('AUTHORIZED FOR') && !text.includes('MD APPROVED'));
});

test('a CHECKED stamp with no readable image prints NOTHING — no generated stamp, no payment stamp', async () => {
  const grn = { grnNumber: 'GRN/1', grnDate: new Date('2026-12-18'), vendorName: 'Vendor', items: [] };
  for (const stamp of [{ checked: true, image: Buffer.from('nope') }, { checked: true }]) {
    let text;
    const imgs = await embeddedImages(async () => { text = await drawnText(() => buildGrnPdfBuffer(grn, { name: 'Co' }, sigWith(stamp))); });
    assert.ok(!has(imgs, PAYMENT) && !has(imgs, CHECKED));
    assert.ok(!text.some((t) => /AUTHORIZED FOR|CHECKED/.test(t)), 'nothing drawn from code');
  }
});

// ── Missing-stamp protection ──

test('the 503 message is the agreed user-friendly text', () => {
  assert.equal(STAMP_UNAVAILABLE_MESSAGE, 'The required stamp is currently unavailable. Please retry or contact your administrator.');
});

test('CHECKED documents need the official green image — a payment / uploaded stamp never counts', () => {
  const onlyPayment = { stampImage: PAYMENT, stampBuiltin: true };
  for (const t of ['PURCHASE_ORDER', 'GRN', 'NEW_VENDOR_PO', 'RATE_CHANGE']) {
    assert.equal(stampAvailableFor(t, onlyPayment), false, t);
    assert.equal(stampAvailableFor(t, {}), false, t);
    assert.equal(stampAvailableFor(t, { ...onlyPayment, checkedStampImage: CHECKED }), true, t);
  }
});

test('PAYMENT documents need an uploaded or the official purple image — the green one never counts', () => {
  for (const t of ['VOUCHER', 'PROFORMA_INVOICE']) {
    assert.equal(stampAvailableFor(t, { checkedStampImage: CHECKED }), false, t);
    assert.equal(stampAvailableFor(t, {}), false, t);
    assert.equal(stampAvailableFor(t, { stampImage: PAYMENT }), true, t);
  }
});

test('an unmapped type needs no stamp (none is ever printed for it)', () => {
  assert.equal(stampAvailableFor('SOMETHING_NEW', {}), true);
});

test('assertStampAvailable throws a 503 with the friendly message, and nothing when available', () => {
  assert.throws(() => assertStampAvailable('GRN', {}), (e) => e.statusCode === 503 && e.message === STAMP_UNAVAILABLE_MESSAGE);
  assert.throws(() => assertStampAvailable('VOUCHER', { checkedStampImage: CHECKED }), (e) => e.statusCode === 503);
  assert.doesNotThrow(() => assertStampAvailable('GRN', { checkedStampImage: CHECKED }));
  assert.doesNotThrow(() => assertStampAvailable('VOUCHER', { stampImage: PAYMENT }));
});
