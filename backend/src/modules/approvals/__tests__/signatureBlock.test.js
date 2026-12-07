/**
 * The authorisation block (stamp + signature) on the approval engine's PDFs —
 * nothing signed before approval, stamp image / generated stamp / no stamp,
 * signature image / "Digitally authorized" box. Pure rendering, no database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'zlib';
import PDFDocument from 'pdfkit';
import { buildVoucherPdfBuffer } from '../../procurement/voucher/voucher.pdf.js';
import { buildPiApprovalPdfBuffer } from '../../procurement/proforma-invoice/proformaInvoice.pdf.js';
import { stampBottomText, stampTopText, pdfDate } from '../signatureBlock.pdf.js';

const grayPng = (w, h) => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x99);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const imageCount = (buf) => (buf.toString('latin1').match(/\/Subtype \/Image/g) || []).length;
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

const SIG = grayPng(300, 100);
const STAMP = grayPng(200, 200);
const company = { name: 'Ms Ambika Global', address: 'Plot No.3, New Satpati Road, Shirgaon, Near Dhansar, Palghar (W) – 401 405' };
const voucher = { voucherType: 'PURCHASE', voucherNumber: 'AGL/PUR-494/26-27', voucherDate: new Date('2026-11-19'), vendorName: 'Avani Products', netPayableAmount: 7434, invoiceAmount: 7434 };
const signedAt = new Date('2026-11-19T10:00:00');
const base = { signedByName: 'Gaurav Rawatt', designation: 'Managing Director', signedAt };
// Every voucher PDF carries the AGL logo in its header (image + soft mask);
// these tests count the signature / stamp images on top of it.
const LOGO_IMAGES = imageCount(await buildVoucherPdfBuffer(voucher, company, null));
const sigImages = (buf) => imageCount(buf) - LOGO_IMAGES;

test('unsigned voucher: placeholders only — no image, no name, no "Digitally authorized"', async () => {
  const buf = await buildVoucherPdfBuffer(voucher, company, null);
  assert.equal(sigImages(buf), 0);
  const text = await drawnText(() => buildVoucherPdfBuffer(voucher, company, null));
  assert.ok(text.includes('Signature applied on MD approval'));
  assert.ok(text.includes('Stamp applied on approval'));
  assert.ok(!text.includes('DIGITALLY AUTHORIZED'));
  assert.ok(!text.includes('Gaurav Rawatt'));
});

test('signed with the default (no images uploaded): digital box + generated stamp', async () => {
  const sig = { ...base, imageBuffer: null, stamp: { generated: true } };
  const buf = await buildVoucherPdfBuffer(voucher, company, sig);
  assert.equal(sigImages(buf), 0, 'generated stamp is vector, not an image');
  assert.equal(pageCount(buf), 1);
  const text = await drawnText(() => buildVoucherPdfBuffer(voucher, company, sig));
  assert.ok(text.includes('DIGITALLY AUTHORIZED'));
  assert.ok(text.includes('Gaurav Rawatt'));
  assert.ok(text.some((t) => t.includes('19 / 11 / 2026')));
  assert.ok(text.includes('AUTHORIZATION STAMP'));
  assert.ok(text.includes('AUTHORIZED FOR') && text.includes('PAYMENT'), 'stamp band');
  assert.ok(text.includes('For Ms Ambika Global') && text.includes('Authorized Signatory'));
});

test('signed with uploaded signature + stamp images: both embedded', async () => {
  const buf = await buildVoucherPdfBuffer(voucher, company, { ...base, imageBuffer: SIG, stamp: { image: STAMP } });
  assert.equal(sigImages(buf), 2);
  assert.equal(pageCount(buf), 1);
});

test('signed without a stamp: no stamp area at all', async () => {
  const sig = { ...base, imageBuffer: SIG, stamp: null };
  assert.equal(sigImages(await buildVoucherPdfBuffer(voucher, company, sig)), 1);
  const text = await drawnText(() => buildVoucherPdfBuffer(voucher, company, sig));
  assert.ok(!text.includes('AUTHORIZATION STAMP'));
});

test('an unreadable image never breaks the PDF (stamp falls back to the generated one)', async () => {
  const buf = await buildVoucherPdfBuffer(voucher, company, { ...base, imageBuffer: Buffer.from('nope'), stamp: { image: Buffer.from('nope') } });
  assert.equal(pageCount(buf), 1);
  assert.equal(sigImages(buf), 0);
});

test('every voucher type and the PI sheet stay one page when signed', async () => {
  const sig = { ...base, imageBuffer: SIG, stamp: { image: STAMP } };
  for (const v of [voucher, { ...voucher, voucherType: 'EXPENSE' }, { ...voucher, voucherType: 'DIRECT_PURCHASE', items: [{ itemName: 'X', quantity: 1, rate: 1, lineTotal: 1 }] }]) {
    assert.equal(pageCount(await buildVoucherPdfBuffer(v, company, sig)), 1, v.voucherType);
  }
  assert.equal(pageCount(await buildPiApprovalPdfBuffer({ piNumber: 'PI-1', items: [{ itemName: 'X' }] }, company, sig)), 1);
});

test('stamp texts come from the company: name on top, code · town below', () => {
  assert.equal(stampTopText({ name: 'M/s AMBIKA GLOBAL' }), 'MS AMBIKA GLOBAL');
  assert.equal(stampBottomText(company), 'AGL · PALGHAR');
  assert.equal(stampBottomText({ address: '401 405' }), 'AGL', 'no usable town → code only');
  assert.equal(stampBottomText({ address: 'Unit 2, A very long industrial estate name' }), 'AGL');
  assert.equal(pdfDate(new Date('2026-12-03T05:00:00')), '03 / 12 / 2026');
});
