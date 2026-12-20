/**
 * PO PDF authorised signatory block + Company Settings image validation —
 * pure rendering, no database. The images here are plain grey blocks built in
 * the test; they stand in for "an uploaded PNG/JPEG" and are not a signature.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'zlib';
import PDFDocument from 'pdfkit';

import { buildOtherPoPdfBuffer, buildJslPoPdfBuffer } from '../purchaseOrder.service.js';
import { builtinCheckedStamp, builtinPaymentStamp } from '../../../../services/aglPdfTheme.js';
import {
  inspectPdfAssetImage, isRenderablePdfImage, sniffImageType, PDF_ASSET_MAX_BYTES,
} from '../../../pricing/company-pdf-assets.js';

// Minimal PNG encoder (solid grey) — enough for PDFKit to embed.
const pngOf = (w, h, colorType, idat) => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colorType;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]);
};
const grayPng = (w, h, channels = 3) => {
  const raw = Buffer.alloc((w * channels + 1) * h, 0x99);
  for (let y = 0; y < h; y++) raw[y * (w * channels + 1)] = 0; // filter byte: none
  return pngOf(w, h, channels === 4 ? 6 : 2, zlib.deflateSync(raw));
};

const pageCount = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;
const imageCount = (buf) => (buf.toString('latin1').match(/\/Subtype \/Image/g) || []).length;

// Collect every string drawn by a builder (content streams are compressed).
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

const items = (n, fmt) => Array.from({ length: n }, (_, i) => (fmt === 'JSL'
  ? { grade: 'J4', width: '1250', finish: '2B', quantity: 100 + i, unit: 'Kgs', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, finalPrice: 177, value: 17700 }
  : { itemName: `Item ${i + 1}`, quantity: 10, unit: 'Kgs', rate: 100, taxableAmount: 1000, gstRate: 18, taxAmount: 180, totalAmount: 1180 }));
// Approved: the signatory images print only on an approved PO (see the "not approved" tests below).
const po = (fmt, n, approvalStatus = 'APPROVED') => ({
  poNumber: 'AGL/PO-T/26-27', poFormatType: fmt, poDate: new Date('2026-10-20'), vendorName: 'Vendor', items: items(n, fmt),
  approvalStatus, approval: { decidedBy: 'Gaurav Rawatt', decidedAt: new Date('2026-12-03') },
});

// Every PDF carries the AGL logo in its header (an RGBA PNG: image + soft mask);
// these tests count the signatory images on top of it.
const LOGO_IMAGES = imageCount(await buildOtherPoPdfBuffer(po('OTHER', 1, 'DRAFT'), {}));
const sigImages = (buf) => imageCount(buf) - LOGO_IMAGES;
// An approved PO also embeds the official green CHECKED image (RGBA → image + soft mask); count the signature alone.
const STAMP_IMAGES = sigImages(await buildOtherPoPdfBuffer(po('OTHER', 1), { name: 'Co' }));
const approvedSigImages = (buf) => sigImages(buf) - STAMP_IMAGES;
assert.ok(STAMP_IMAGES > 0, 'the official CHECKED image is embedded in an approved PO');

// Every image handed to doc.image() while a builder runs — the REAL embedded bytes, not a colour or a file name.
const embeddedImages = async (fn) => {
  const seen = [];
  const orig = PDFDocument.prototype.image;
  PDFDocument.prototype.image = function (src, ...rest) { if (Buffer.isBuffer(src)) seen.push(src); return orig.call(this, src, ...rest); };
  try { await fn(); } finally { PDFDocument.prototype.image = orig; }
  return seen;
};
const sameBytes = (a, b) => Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);

const SIG = grayPng(300, 100);
const STAMP = grayPng(200, 200);
const BUILDERS = { OTHER: buildOtherPoPdfBuffer, JSL: buildJslPoPdfBuffer };

for (const [fmt, build] of Object.entries(BUILDERS)) {
  // The signature is the company's image; the PO's stamp is always the official green CHECKED image (approvals/stampPolicy.js).
  test(`${fmt}: the signature image is embedded; a company stamp image is not (the PO stamp is the official CHECKED one)`, async () => {
    const buf = await build(po(fmt, 2), { name: 'Co', signatureImage: SIG, stampImage: STAMP });
    assert.equal(approvedSigImages(buf), 1);
  });

  test(`${fmt}: a missing signature is simply left out`, async () => {
    assert.equal(approvedSigImages(await build(po(fmt, 2), { name: 'Co', signatureImage: SIG })), 1);
    assert.equal(approvedSigImages(await build(po(fmt, 2), { name: 'Co', stampImage: STAMP })), 0);
    assert.equal(approvedSigImages(await build(po(fmt, 2), { name: 'Co' })), 0);
  });

  test(`${fmt}: an unreadable stored signature does not break PDF generation`, async () => {
    const buf = await build(po(fmt, 2), { name: 'Co', signatureImage: Buffer.from('not an image'), stampImage: STAMP });
    assert.equal(approvedSigImages(buf), 0);
  });

  test(`${fmt}: an approved PO embeds the official green CHECKED image — never the payment image, whatever stamp the company has`, async () => {
    const checked = builtinCheckedStamp(); const payment = builtinPaymentStamp();
    for (const company of [{ name: 'Co' }, { name: 'Co', stampImage: payment, stampBuiltin: true }, { name: 'Co', stampImage: STAMP }, { name: 'Co', checkedStampImage: checked }]) {
      const imgs = await embeddedImages(() => build(po(fmt, 2), company));
      assert.ok(imgs.some((b) => sameBytes(b, checked)), 'the official CHECKED image bytes are embedded');
      assert.ok(!imgs.some((b) => sameBytes(b, payment) || sameBytes(b, STAMP)), 'no payment / uploaded stamp image on a PO');
      const text = await drawnText(() => build(po(fmt, 2), company));
      assert.ok(!text.some((t) => /AUTHORIZED FOR|CHECKED/.test(t)), 'the stamp is an image — no stamp wording is drawn from code');
    }
  });

  test(`${fmt}: the approver's review render stamps; an unapproved PO does not — stamp only once approved`, async () => {
    const checked = builtinCheckedStamp();
    const preview = await embeddedImages(() => build({ ...po(fmt, 2), approvalPreview: true }, { name: 'Co', stampImage: STAMP }));
    assert.ok(preview.some((b) => sameBytes(b, checked)));
    for (const status of ['DRAFT', 'REJECTED']) {
      const imgs = await embeddedImages(() => build(po(fmt, 2, status), { name: 'Co', stampImage: STAMP }));
      assert.ok(!imgs.some((b) => sameBytes(b, checked) || sameBytes(b, STAMP)), status);
    }
  });

  test(`${fmt}: a short PO is one page, with or without images`, async () => {
    assert.equal(pageCount(await build(po(fmt, 2), { name: 'Co', signatureImage: SIG, stampImage: STAMP })), 1);
    assert.equal(pageCount(await build(po(fmt, 2), { name: 'Co' })), 1);
  });

  test(`${fmt}: images never change the page count of a long PO`, async () => {
    for (const n of [9, 10, 16, 17, 30, 45]) {
      const withImgs = pageCount(await build(po(fmt, n), { name: 'Co', signatureImage: SIG, stampImage: STAMP }));
      const without = pageCount(await build(po(fmt, n), { name: 'Co' }));
      assert.equal(withImgs, without, `n=${n}`);
    }
  });

  test(`${fmt}: a PO that is not approved prints no signature or stamp — only the placeholder`, async () => {
    for (const status of ['DRAFT', 'REJECTED']) {
      const p = po(fmt, 2, status);
      assert.equal(sigImages(await build(p, { name: 'Co', signatureImage: SIG, stampImage: STAMP })), 0, status);
      const text = await drawnText(() => build(p, { name: 'Co', signatureImage: SIG, stampImage: STAMP }));
      assert.ok(text.includes('Signature & stamp applied on PO approval'), status);
      assert.ok(!text.includes('DIGITALLY AUTHORIZED'), status);
      assert.ok(!text.includes('Gaurav Rawatt'), status);
    }
  });

  test(`${fmt}: approved with no signature image → "DIGITALLY AUTHORIZED <approver>" box`, async () => {
    const text = await drawnText(() => build(po(fmt, 2), { name: 'Co' }));
    assert.ok(text.includes('DIGITALLY AUTHORIZED'));
    assert.ok(text.includes('Gaurav Rawatt'));
    assert.ok(text.some((t) => t.includes('03 / 12 / 2026')));
  });

  test(`${fmt}: the approver's review render carries the signature, marked "Approval preview"`, async () => {
    const p = { ...po(fmt, 2), approvalPreview: true };
    assert.equal(approvedSigImages(await build(p, { name: 'Co', signatureImage: SIG, stampImage: STAMP })), 1);
    const text = await drawnText(() => build(p, { name: 'Co' }));
    assert.ok(text.some((t) => t.includes('Approval preview')));
    assert.ok(!text.some((t) => t.includes('Approved') && !t.includes('preview')));
    assert.ok(!text.includes('Signature & stamp applied on PO approval'));
  });

  test(`${fmt}: the signatory block still reads "For <company>" / "Authorized Signatory"`, async () => {
    const text = await drawnText(() => build(po(fmt, 2), { name: 'Acme Ltd', signatureImage: SIG, stampImage: STAMP }));
    assert.ok(text.includes('For Acme Ltd'));
    assert.ok(text.includes('Authorized Signatory'));
  });
}

test('JSL no longer says "no signature required"', async () => {
  const text = await drawnText(() => buildJslPoPdfBuffer(po('JSL', 2), { name: 'Co', signatureImage: SIG, stampImage: STAMP }));
  assert.ok(!text.some((t) => /no signature required/i.test(t)));
  assert.ok(text.includes('This is a computer generated Purchase Order.'));
  assert.ok(text.includes('SUBJECT TO MUMBAI JURISDICTION'));
});

// ── Upload validation (Company Settings) ──
test('sniffImageType reads PNG / JPEG by content only', () => {
  assert.equal(sniffImageType(SIG), 'image/png');
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('GIF89a......')), null);
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
});

test('a valid PNG is accepted with its dimensions and hash', async () => {
  const meta = await inspectPdfAssetImage(SIG);
  assert.equal(meta.mimeType, 'image/png');
  assert.equal(meta.width, 300);
  assert.equal(meta.height, 100);
  assert.equal(meta.sizeBytes, SIG.length);
  assert.match(meta.sha256, /^[0-9a-f]{64}$/);
});

test('empty, non-image, oversize, tiny and corrupt files are refused', async () => {
  await assert.rejects(inspectPdfAssetImage(Buffer.alloc(0)), { statusCode: 400 });
  await assert.rejects(inspectPdfAssetImage(Buffer.from('this is text renamed to .png')), { statusCode: 415 });
  await assert.rejects(inspectPdfAssetImage(Buffer.alloc(PDF_ASSET_MAX_BYTES + 1, 0x89)), { statusCode: 413 });
  await assert.rejects(inspectPdfAssetImage(grayPng(10, 10)), { statusCode: 422 });
  const truncated = SIG.subarray(0, 40); // valid PNG signature, broken body
  await assert.rejects(inspectPdfAssetImage(truncated), { statusCode: 422 });
});

// PDFKit decodes alpha PNGs in an async zlib callback that throws — an
// uncaught exception that would kill the server. Such files must be refused
// before PDFKit sees them (this test would crash the runner otherwise).
test('a corrupt RGBA PNG is refused, never handed to PDFKit', async () => {
  assert.equal((await inspectPdfAssetImage(grayPng(64, 64, 4))).mimeType, 'image/png');
  const corrupt = pngOf(64, 64, 6, Buffer.from('not deflate data at all'));
  await assert.rejects(inspectPdfAssetImage(corrupt), { statusCode: 422 });
  assert.equal(isRenderablePdfImage(corrupt), false);
  const short = pngOf(64, 64, 6, zlib.deflateSync(Buffer.alloc(100)));
  await assert.rejects(inspectPdfAssetImage(short), { statusCode: 422 });
});

test('a PNG header claiming huge dimensions is refused before inflating', async () => {
  const bomb = pngOf(60000, 60000, 6, zlib.deflateSync(Buffer.alloc(1000)));
  await assert.rejects(inspectPdfAssetImage(bomb), { statusCode: 422, message: /too large/ });
});

// ── Approved ≠ signed: only an approver's signing event puts the signature, stamp and location on the PO ──
const approvedAutomatic = (fmt, n = 2) => ({
  ...po(fmt, n), approval: { decidedBy: 'Buyer', decidedAt: new Date('2026-12-03'), signingLocation: { status: 'AUTOMATIC', source: 'SYSTEM' } },
});
const approvedSigned = (fmt, n = 2, city = 'Mumbai') => ({
  ...po(fmt, n), approval: { decidedBy: 'Gaurav Rawatt', decidedAt: new Date('2026-12-03'), signingLocation: { status: 'CAPTURED', city, source: 'BROWSER_GEOLOCATION' } },
});

for (const [fmt, build] of Object.entries(BUILDERS)) {
  test(`${fmt}: a PO approved by the system (created / sent, no signing event) prints NO signature, stamp, name or location`, async () => {
    const checked = builtinCheckedStamp();
    const p = approvedAutomatic(fmt);
    const company = { name: 'Co', signatureImage: SIG, stampImage: STAMP, checkedStampImage: checked };
    const imgs = await embeddedImages(() => build(p, company));
    assert.ok(!imgs.some((b) => sameBytes(b, checked) || sameBytes(b, STAMP) || sameBytes(b, SIG)), 'no stamp / signature image');
    assert.equal(sigImages(await build(p, company)), 0);
    const text = await drawnText(() => build(p, company));
    assert.ok(text.includes('Signature & stamp applied on MD signing'), 'placeholder, not "applied on PO approval"');
    assert.ok(!text.includes('DIGITALLY AUTHORIZED'));
    assert.ok(!text.some((t) => t.includes('Buyer') || t.includes('Location')), 'no signer name, no location line');
    assert.ok(text.includes('Authorized Signatory'), 'the block itself is unchanged');
  });

  test(`${fmt}: an approver-signed PO prints the signature, the CHECKED stamp and the stored signing city`, async () => {
    const checked = builtinCheckedStamp();
    const p = approvedSigned(fmt);
    const company = { name: 'Co', signatureImage: SIG, checkedStampImage: checked };
    const imgs = await embeddedImages(() => build(p, company));
    assert.ok(imgs.some((b) => sameBytes(b, checked)));
    assert.equal(approvedSigImages(await build(p, company)), 1);
    const text = await drawnText(() => build(p, company));
    assert.ok(text.some((t) => /Location:\s*Mumbai/.test(t)));
  });

  test(`${fmt}: the signing city is the stored one — never taken from anywhere else`, async () => {
    const text = await drawnText(() => build(approvedSigned(fmt, 2, 'Pune'), { name: 'Co', city: 'Bhopal' }));
    assert.ok(text.some((t) => /Location:\s*Pune/.test(t)));
    assert.ok(!text.some((t) => /Bhopal.*Location|Location:\s*Bhopal/.test(t)));
  });

  test(`${fmt}: an approved PO from before signing locations existed (no signing status) still prints as it always did`, async () => {
    const checked = builtinCheckedStamp();
    const imgs = await embeddedImages(() => build(po(fmt, 2), { name: 'Co', signatureImage: SIG, checkedStampImage: checked }));
    assert.ok(imgs.some((b) => sameBytes(b, checked)));
  });

  test(`${fmt}: the unsigned and the signed PO have the same page count and layout height`, async () => {
    for (const n of [2, 9, 16, 30]) {
      const a = pageCount(await build(approvedAutomatic(fmt, n), { name: 'Co' }));
      const b = pageCount(await build(po(fmt, n, 'DRAFT'), { name: 'Co' }));
      assert.equal(a, b, `n=${n}`);
    }
  });
}

test('poSigning: approved is not signed — only a non-AUTOMATIC approval carries the signature', async () => {
  const { poCarriesSignature, poApprovedWithoutSigning } = await import('../poSigning.js');
  const base = { approvalStatus: 'APPROVED' };
  assert.equal(poCarriesSignature({ ...base, approval: { signingLocation: { status: 'AUTOMATIC' } } }), false);
  assert.equal(poApprovedWithoutSigning({ ...base, approval: { signingLocation: { status: 'AUTOMATIC' } } }), true);
  for (const status of ['CAPTURED', 'LOW_ACCURACY', 'SKIPPED']) {
    assert.equal(poCarriesSignature({ ...base, approval: { signingLocation: { status } } }), true, status);
  }
  assert.equal(poCarriesSignature({ ...base, approval: {} }), true, 'legacy approval, no signing status');
  assert.equal(poCarriesSignature(base), true, 'legacy approval, no approval record');
  for (const approvalStatus of ['DRAFT', 'REJECTED']) {
    assert.equal(poCarriesSignature({ approvalStatus, approval: { signingLocation: { status: 'CAPTURED' } } }), false, approvalStatus);
  }
  assert.equal(poCarriesSignature(null), false);
});

// ── MD Review & Sign: a system-approved PO the MD later reviewed and signed ──────────────────────────────────────
const reviewedSigned = (fmt, n = 2, city = 'Mumbai') => ({
  ...approvedAutomatic(fmt, n),
  mdReview: {
    status: 'SIGNED', reviewedBy: 'Gaurav Rawatt', reviewedAt: new Date('2026-12-05'),
    signingLocation: { status: 'CAPTURED', city, source: 'BROWSER_GEOLOCATION' },
  },
});
const reviewPending = (fmt, n = 2) => ({ ...approvedAutomatic(fmt, n), mdReview: { status: 'PENDING', requestedAt: new Date('2026-12-03') } });

for (const [fmt, build] of Object.entries(BUILDERS)) {
  test(`${fmt}: a PO waiting for the MD's review still prints unsigned — queued is not signed`, async () => {
    const checked = builtinCheckedStamp();
    const company = { name: 'Co', signatureImage: SIG, checkedStampImage: checked };
    const imgs = await embeddedImages(() => build(reviewPending(fmt), company));
    assert.ok(!imgs.some((b) => sameBytes(b, checked) || sameBytes(b, SIG)));
    const text = await drawnText(() => build(reviewPending(fmt), company));
    assert.ok(text.includes('Signature & stamp applied on MD signing'));
    assert.ok(!text.some((t) => t.includes('DIGITALLY AUTHORIZED') || t.includes('Location')));
  });

  test(`${fmt}: after the MD reviews and signs, the PO prints the signature, CHECKED stamp, the MD's name and HIS city`, async () => {
    const checked = builtinCheckedStamp();
    const company = { name: 'Co', city: 'Bhopal', signatureImage: SIG, checkedStampImage: checked };
    const p = reviewedSigned(fmt, 2, 'Mumbai');
    const imgs = await embeddedImages(() => build(p, company));
    assert.ok(imgs.some((b) => sameBytes(b, checked)), 'the official CHECKED stamp');
    assert.equal(approvedSigImages(await build(p, company)), 1, 'the signature image');
    const text = await drawnText(() => build(p, company));
    assert.ok(text.some((t) => /Location:\s*Mumbai/.test(t)), 'the MD\'s city');
    assert.ok(text.some((t) => t.includes('Gaurav Rawatt')), 'the reviewer, not the approval\'s decider');
    assert.ok(!text.some((t) => t.includes('Buyer')), 'the system approval\'s actor is not printed as the signer');
    assert.ok(text.some((t) => /·\s+Reviewed\s*$/.test(t)), 'designation: Reviewed (not Approved)');
    assert.ok(text.includes('Authorized Signatory'));
  });
}

test('poSigning: review state — queued only for a system approval, signed only by the MD\'s own review', async () => {
  const { poCarriesSignature, poAwaitsMdReview, poReviewSigned, poSigningEvent } = await import('../poSigning.js');
  const auto = { approvalStatus: 'APPROVED', poStatus: 'APPROVED', approval: { decidedBy: 'Buyer', signingLocation: { status: 'AUTOMATIC' } } };
  assert.equal(poAwaitsMdReview({ ...auto, mdReview: { status: 'PENDING' } }), true);
  assert.equal(poCarriesSignature({ ...auto, mdReview: { status: 'PENDING' } }), false);
  assert.equal(poAwaitsMdReview({ ...auto, mdReview: { status: 'SIGNED' } }), false);
  assert.equal(poReviewSigned({ ...auto, mdReview: { status: 'SIGNED' } }), true);
  assert.equal(poCarriesSignature({ ...auto, mdReview: { status: 'SIGNED' } }), true);
  assert.equal(poAwaitsMdReview(auto), false, 'AUTOMATIC without a review record (historic) is not queued');
  assert.equal(poAwaitsMdReview({ ...auto, poStatus: 'CANCELLED', mdReview: { status: 'PENDING' } }), false);
  assert.equal(poAwaitsMdReview({ approvalStatus: 'DRAFT', mdReview: { status: 'PENDING' } }), false);
  const ev = poSigningEvent({ ...auto, mdReview: { status: 'SIGNED', reviewedBy: 'MD', signingLocation: { city: 'Mumbai' } } });
  assert.deepEqual([ev.decidedBy, ev.signingLocation.city, ev.reviewed], ['MD', 'Mumbai', true]);
  const ap = poSigningEvent({ approvalStatus: 'APPROVED', approval: { decidedBy: 'MD2', signingLocation: { status: 'CAPTURED', city: 'Pune' } } });
  assert.deepEqual([ap.decidedBy, ap.signingLocation.city, ap.reviewed], ['MD2', 'Pune', false], 'an approver-signed PO reads its approval');
});
