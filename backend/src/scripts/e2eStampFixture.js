/**
 * Fixture + API oracle for the OFFICIAL STAMPS (approvals/stampPolicy.js):
 *   GREEN "CHECKED"                  → JSL PO, Other PO, GRN
 *   PURPLE "AUTHORIZED FOR PAYMENT"  → Bill Passing Voucher, PI payment authorisation, advance payment advice
 *
 *   node src/scripts/e2eStampFixture.js --seed   seed ambika_e2e_stamp (own DB; clears only its own collections)
 *   node src/scripts/e2eStampFixture.js --api    against a running e2eServer on that DB (API env, default :5095)
 *
 * Order: --seed (backend stopped), start the guarded backend (e2eServer.js) on this DB, run --api.
 *
 * Missing-stamp protection (two phases against ONE running backend):
 *   --seed → rename src/assets/pdf/agl-checked-stamp.png to ".hidden" → start the backend → --stamp-missing
 *   → rename it back (backend still running) → --stamp-restored
 * Same for the PAYMENT stamp: hide agl-payment-stamp.png → --payment-missing → rename back → --payment-restored
 * Writes sample PDFs to $STAMP_OUT (default <repo>/../stamp-verification-2026-12-18/e2e-pdf).
 *
 * "Which stamp" is verified on the REAL embedded image: every image stream in each generated PDF is inflated and
 * hashed, and compared with the streams PDFKit produces for the two official PNGs — not a colour, not a filename.
 *
 * SAFETY: assertE2ESafe runs before anything connects — localhost, a DB whose name contains "e2e", S3 and email
 * off (nothing is ever sent). No database is dropped.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

export const E2E_URI = 'mongodb://127.0.0.1:27017/ambika_e2e_stamp';
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2eStampFixture.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST = path.resolve(HERE, '../../../frontend/e2e/shots/stamp-manifest.json');
const OUT = process.env.STAMP_OUT || path.resolve(HERE, '../../../../stamp-verification-2026-12-18/e2e-pdf');
const API = (process.env.API || 'http://127.0.0.1:5095/api/v1').replace(/\/+$/, '');
const PASSWORD = 'E2e@12345';
const USERS = {
  md: { email: 'stamp-md@test.local', name: 'Gaurav Rawatt', role: 'MD', roles: ['MD'], mobile: '9000000191' },
  accounts: { email: 'stamp-accounts@test.local', name: 'Accounts Clerk', role: 'Accountant', roles: ['FINANCE'], mobile: '9000000192' },
};
const ASSETS = path.resolve(HERE, '../assets/pdf');
// (the missing-stamp run hides agl-checked-stamp.png from the BACKEND as "<file>.hidden"; the oracle still needs its bytes)
const readAsset = (name) => { const f = path.join(ASSETS, name); return fs.readFileSync(fs.existsSync(f) ? f : `${f}.hidden`); };
const CHECKED_PNG = readAsset('agl-checked-stamp.png');
const PAYMENT_PNG = readAsset('agl-payment-stamp.png');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const MODE = (process.argv.find((a) => a.startsWith('--')) || '--seed').slice(2);
const results = [];
const check = (name, pass, detail = '') => {
  results.push(!!pass);
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 260)}` : ''}`);
};
const section = (t) => console.log(`\n── ${t} ──`);
const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== 'ambika_e2e_stamp') throw new Error('Connected to an unexpected database — aborting.');
};
const daysAgo = (n) => new Date(Date.now() - n * 86400000);

// ── PDF image streams: [{ w, h, hash }] — inflated bytes, so identical pixels ⇒ identical hash ──
const imageStreams = (pdf) => {
  const out = [];
  const text = pdf.toString('latin1');
  const re = /<<([^<>]*?\/Subtype \/Image[^<>]*?(?:<<[^<>]*>>[^<>]*?)?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(text))) {
    const dict = m[1];
    const len = Number((/\/Length (\d+)/.exec(dict) || [])[1]);
    const start = m.index + m[0].length;
    if (!len) continue;
    let data = pdf.subarray(start, start + len);
    try { data = zlib.inflateSync(data); } catch { /* stored as is */ }
    const w = Number((/\/Width (\d+)/.exec(dict) || [])[1]); const h = Number((/\/Height (\d+)/.exec(dict) || [])[1]);
    const gray = /\/DeviceGray/.test(dict);
    // alpha plane of a big stamp: top-left corner (background) and the share of fully transparent pixels
    const alpha = gray && w === 1254 && h === 1254 && data.length === w * h ? { corner: data[0], clearShare: data.reduce((n, b) => n + (b === 0 ? 1 : 0), 0) / data.length } : null;
    out.push({ w, h, hash: sha(data), smask: /\/SMask \d+ 0 R/.test(dict), alpha });
  }
  return out;
};
const refHashes = (png) => {
  const doc = new PDFDocument({ autoFirstPage: true });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.image(png, 10, 10, { fit: [80, 80] });
  doc.end();
  return new Promise((resolve) => doc.on('end', () => resolve(imageStreams(Buffer.concat(chunks)).map((s) => s.hash))));
};
let REF = null;
const stampsIn = async (pdf) => {
  REF ||= { checked: await refHashes(CHECKED_PNG), payment: await refHashes(PAYMENT_PNG) };
  const have = new Set(imageStreams(pdf).map((s) => s.hash));
  return { checked: REF.checked.every((h) => have.has(h)), payment: REF.payment.every((h) => have.has(h)) };
};
const bigImages = (pdf) => imageStreams(pdf).filter((s) => s.w === 1254 && s.h === 1254 && !s.alpha).length;
/** The embedded 1254px stamp is TRANSPARENT: it carries an alpha plane whose corner is 0 and which is mostly clear (no #F7F7F7 square). */
const stampTransparent = (pdf) => {
  const imgs = imageStreams(pdf);
  const base = imgs.filter((s) => s.w === 1254 && s.h === 1254 && !s.alpha);
  const alphas = imgs.filter((s) => s.alpha);
  return base.length >= 1 && base.every((b) => b.smask) && alphas.length === base.length && alphas.every((a) => a.alpha.corner === 0 && a.alpha.clearShare > 0.6);
};
const isPdf = (b) => b?.subarray(0, 5).toString() === '%PDF-';
const save = (name, buf) => { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), buf); };

// ─────────────────────────────── seed ───────────────────────────────
const seed = async () => {
  await connect();
  const db = mongoose.connection.db;
  for (const c of await db.listCollections().toArray()) {
    if (!c.name.startsWith('system.')) await db.collection(c.name).deleteMany({});
  }
  const User = (await import('../modules/auth/auth.model.js')).default;
  const VendorPurchaseOrder = (await import('../modules/procurement/purchase-order/purchaseOrder.model.js')).default;
  const VendorVoucher = (await import('../modules/procurement/voucher/voucher.model.js')).default;
  const { approvalService } = await import('../modules/approvals/approval.service.js');
  await import('../modules/procurement/voucher/voucher.service.js');
  await import('../modules/procurement/grn/grn.service.js');
  await import('../modules/procurement/proforma-invoice/proformaInvoice.service.js');

  const u = {};
  for (const [k, v] of Object.entries(USERS)) u[k] = await User.create({ ...v, password: PASSWORD, isActive: true });

  const sku = { skuId: new mongoose.Types.ObjectId(), skuCode: 'E2E-STAMP-ITEM', itemName: 'E2E Stamp Item', unit: 'PCS' };
  const otherLine = { ...sku, quantity: 3, rate: 2100, gstRate: 18, taxableAmount: 6300, taxAmount: 1134, totalAmount: 7434, receivedQty: 0, pendingQty: 3 };
  const jslLine = { ...sku, grade: 'J4', width: '1250', finish: '2B', quantity: 100, unit: 'Kgs', rate: 177, baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, finalPrice: 177, value: 17700, taxableAmount: 17700, gstRate: 18, taxAmount: 3186, totalAmount: 20886, receivedQty: 0, pendingQty: 100 };
  const mkPo = (tag, fmt, extra = {}) => VendorPurchaseOrder.create({
    draftNumber: `DRAFT-STAMP-${tag}`, vendorId: new mongoose.Types.ObjectId(), vendorName: `E2E Vendor ${tag}`, vendorEmail: `vendor-${tag.toLowerCase()}@test.local`,
    indentId: new mongoose.Types.ObjectId(), poFormatType: fmt, poDate: daysAgo(2),
    items: [fmt === 'JSL' ? jslLine : otherLine],
    totalTaxableValue: fmt === 'JSL' ? 17700 : 6300, totalGSTAmount: fmt === 'JSL' ? 3186 : 1134, grandTotal: fmt === 'JSL' ? 20886 : 7434, createdBy: u.accounts._id,
    approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED', submittedAt: daysAgo(1), submittedBy: u.accounts.name, submittedById: u.accounts._id, ...extra,
  });
  const po = { jsl: await mkPo('JSL', 'JSL'), other: await mkPo('OTH', 'OTHER') };
  // A PO released before this fix: its stored PDF is the vendor's copy and must come back untouched.
  const legacyPdf = Buffer.from('%PDF-1.3\n% historical stored copy — must never be regenerated\n%%EOF\n');
  const dir = path.resolve(process.cwd(), 'uploads', 'purchase-orders');
  fs.mkdirSync(dir, { recursive: true });
  const legacyName = 'stamp-e2e-legacy-released.pdf';
  fs.writeFileSync(path.join(dir, legacyName), legacyPdf);
  po.legacy = await mkPo('OLD', 'OTHER', {
    poNumber: 'AGL/PO-STAMP-OLD/26-27', approvalStatus: 'APPROVED', poStatus: 'RELEASED_TO_VENDOR', releaseStatus: 'RELEASED', releasedAt: daysAgo(3),
    approval: { decidedBy: u.md.name, decidedById: u.md._id, decidedAt: daysAgo(3), remarks: 'E2E' },
    poPdfUrl: `http://127.0.0.1:5095/uploads/purchase-orders/${legacyName}`, poPdfFileName: 'AGL-PO-STAMP-OLD.pdf',
  });

  const mkVoucher = async (n) => {
    const v = await VendorVoucher.create({
      voucherNumber: `AGL/PUR-STAMP-${n}/26-27`, voucherType: 'PURCHASE', invoiceId: new mongoose.Types.ObjectId(), vendorName: 'E2E Avani Products', invoiceNumber: `INV-STAMP-${n}`, poNumber: 'AGL/PO-STAMP/26-27',
      invoiceAmount: 7434, netPayableAmount: 7434, totalAmountPayable: 7434, balanceAmount: 7434, paidAmount: 0,
      voucherStatus: 'POSTED', postedAt: new Date(), tallyEntryStatus: 'PENDING', createdBy: u.accounts._id,
    });
    await approvalService.ensureReady({ documentType: 'VOUCHER', documentId: v._id, documentNumber: v.voucherNumber }, u.accounts);
    return v;
  };
  const mkGrn = async (n) => {
    const r = await db.collection('goodsreceiptnotes').insertOne({
      grnNumber: `AGL/GRN-STAMP-${n}/26-27`, grnDate: daysAgo(1), vendorName: 'E2E Beta Metals', poNumber: 'AGL/PO-STAMP/26-27',
      totalValue: 2500, grnStatus: 'COMPLETED', qcStatus: 'PENDING', items: [], isDeleted: false, createdBy: u.accounts._id, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await approvalService.ensureReady({ documentType: 'GRN', documentId: r.insertedId, documentNumber: `AGL/GRN-STAMP-${n}/26-27` }, u.accounts);
    return r.insertedId;
  };
  const mkPi = async (n) => {
    const r = await db.collection('proformainvoices').insertOne({
      piNumber: `AGL/PI-STAMP-${n}/26-27`, piDate: daysAgo(1), vendorName: 'E2E Gamma Supplies', poNumber: 'AGL/PO-STAMP/26-27',
      totalValue: 5000, paidAmount: 0, balanceAmount: 5000, piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvalStatus: 'APPROVED',
      items: [{ itemName: 'E2E Stamp Item', quantity: 2, unit: 'PCS', rate: 2118.64, gstRate: 18, lineAmount: 5000 }],
      isDeleted: false, createdBy: u.accounts._id, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await approvalService.ensureReady({ documentType: 'PROFORMA_INVOICE', documentId: r.insertedId, documentNumber: `AGL/PI-STAMP-${n}/26-27` }, u.accounts);
    return r.insertedId;
  };
  // Trio 1 is signed by the API run; trio 2 stays unsigned for the browser (MD signing preview) probe.
  const pv1 = await mkVoucher(1); const grn1 = await mkGrn(1); const pi1 = await mkPi(1);
  const pv2 = await mkVoucher(2); const grn2 = await mkGrn(2); const pi2 = await mkPi(2);
  // A voucher signed BEFORE this fix (historical): its approval row must come through the run unchanged.
  const pvOld = await VendorVoucher.create({
    voucherNumber: 'AGL/PUR-STAMP-OLD/26-27', voucherType: 'PURCHASE', invoiceId: new mongoose.Types.ObjectId(), vendorName: 'E2E Gamma Supplies', invoiceNumber: 'INV-STAMP-OLD',
    invoiceAmount: 500, netPayableAmount: 500, totalAmountPayable: 500, balanceAmount: 0, paidAmount: 500, voucherStatus: 'FULLY_PAID', tallyEntryStatus: 'COMPLETED', approvalStatus: 'MD_APPROVED', createdBy: u.accounts._id,
  });
  await db.collection('documentapprovals').insertOne({
    documentType: 'VOUCHER', documentId: pvOld._id, documentNumber: pvOld.voucherNumber, status: 'APPROVED',
    levels: [{ order: 1, roleKey: 'MD', label: 'Managing Director' }], currentLevelOrder: 1,
    signedByUserId: u.md._id, signedByName: u.md.name, designation: 'Managing Director', signedAt: daysAgo(10), signatureVersion: 1, stampSource: 'GENERATED',
    history: [{ action: 'SIGNED', levelOrder: 1, roleKey: 'MD', actorId: u.md._id, actorName: u.md.name, timestamp: daysAgo(10), stampSource: 'GENERATED' }],
    createdBy: u.accounts._id, isDeleted: false, isActive: true, createdAt: daysAgo(10), updatedAt: daysAgo(10),
  });

  const manifest = {
    password: PASSWORD, users: Object.fromEntries(Object.entries(USERS).map(([k, v]) => [k, v.email])),
    po: Object.fromEntries(Object.entries(po).map(([k, v]) => [k, String(v._id)])),
    pv1: String(pv1._id), grn1: String(grn1), pi1: String(pi1), pv2: String(pv2._id), grn2: String(grn2), pi2: String(pi2), pvOld: String(pvOld._id),
  };
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  check('seeded 3 POs, 6 engine approvals + 1 historical', (await VendorPurchaseOrder.countDocuments()) === 3 && (await db.collection('documentapprovals').countDocuments()) === 7);
  console.log(`\n[stamp] seeded ${E2E_URI} — manifest ${MANIFEST}`);
};

// ─────────────────────────────── api ───────────────────────────────
const makeCtx = async () => {
  await connect();
  const db = mongoose.connection.db;
  const oid = (s) => new mongoose.Types.ObjectId(s);
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const token = {};
  const call = async (who, method, p, body, { raw = false } = {}) => {
    const headers = { ...(token[who] ? { Authorization: `Bearer ${token[who]}` } : {}) };
    let payload;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${API}${p}`, { method, headers, body: payload });
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    if (!raw) { try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ } }
    return { status: res.status, body: json, buf, sigPreview: res.headers.get('x-signature-preview') };
  };
  const fetchUrl = async (url) => {
    const u = new URL(url);
    const res = await fetch(`${API.replace(/\/api\/v1$/, '')}${u.pathname}${u.search}`);
    return Buffer.from(await res.arrayBuffer());
  };
  for (const k of Object.keys(USERS)) token[k] = (await call(k, 'POST', '/auth/login', { email: USERS[k].email, password: PASSWORD })).body?.data?.token;
  check('logins (MD, accounts)', token.md && token.accounts);

  /** Assert a PDF carries exactly the expected official stamp (real embedded image) and not the other. */
  const expectStamp = async (label, pdf, kind, file) => {
    const s = await stampsIn(pdf);
    const want = kind === 'CHECKED' ? s.checked && !s.payment : s.payment && !s.checked;
    check(`${label}: embeds the official ${kind} image (1254px), not the other`, isPdf(pdf) && want && bigImages(pdf) >= 1, JSON.stringify(s));
    check(`${label}: the embedded ${kind} stamp is TRANSPARENT (alpha plane: corner clear, mostly clear)`, stampTransparent(pdf));
    if (file) save(file, pdf);
  };
  const noStamp = async (label, pdf) => {
    const s = await stampsIn(pdf);
    check(`${label}: no stamp image`, isPdf(pdf) && !s.checked && !s.payment && bigImages(pdf) === 0, JSON.stringify(s));
  };
  const versionOf = (fileName) => db.collection('signatureassetversions').findOne({ fileName });
  // A real, correctly-signed location token (the server's own HMAC) with the reverse-geocoder stubbed — so no network is used.
  const { resolveSigningLocation } = await import('../common/geo/signingLocation.js');
  const loc = async (scope) => {
    const md = await db.collection('users').findOne({ email: USERS.md.email });
    const r = await resolveSigningLocation({ latitude: 19.69, longitude: 72.76, accuracy: 25, scope }, md, { geocode: async () => ({ city: 'Palghar', state: 'Maharashtra', country: 'India' }) });
    return { locationToken: r.token };
  };
  return { db, oid, m, call, fetchUrl, expectStamp, noStamp, versionOf, loc };
};

const apiCheck = async () => {
  const { db, oid, m, call, fetchUrl, expectStamp, noStamp, versionOf, loc } = await makeCtx();

  section('Profile tells the signing preview which stamp each document prints');
  const prof = (await call('md', 'GET', '/approvals/signature-profile')).body?.data;
  const kinds = prof?.stampKinds || {};
  check('stampKinds: GRN/PO/rate change → CHECKED; voucher/PI → PAYMENT',
    kinds.GRN === 'CHECKED' && kinds.PURCHASE_ORDER === 'CHECKED' && kinds.RATE_CHANGE === 'CHECKED' && kinds.VOUCHER === 'PAYMENT' && kinds.PROFORMA_INVOICE === 'PAYMENT', JSON.stringify(kinds));

  section('Historical records are captured before anything runs');
  const snap = async () => JSON.stringify({
    po: await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.legacy) }),
    ap: await db.collection('documentapprovals').findOne({ documentId: oid(m.pvOld) }),
  });
  const before = await snap();

  for (const [key, fmt] of [['jsl', 'JSL'], ['other', 'Other']]) {
    section(`${fmt} Purchase Order — approve → preview → download → release → email attachment`);
    const id = m.po[key];
    const pending = await call('md', 'POST', `/procurement/purchase-orders/${id}/pdf`, undefined);
    // unsigned: placeholder only
    const pendingPdf = pending.body?.data?.poPdfUrl ? await fetchUrl(pending.body.data.poPdfUrl) : Buffer.alloc(0);
    await noStamp(`${fmt} PO before approval`, pendingPdf);
    const rev = await call('md', 'POST', `/procurement/purchase-orders/${id}/approval-preview-pdf`, { ...(await loc(`PO:${id}`)) }, { raw: true });
    await expectStamp(`${fmt} PO — approver's review PDF`, rev.buf, 'CHECKED', `${key}-po-approval-preview.pdf`);
    const ap = await call('md', 'POST', `/procurement/purchase-orders/${id}/approve`, { decision: 'APPROVED', remarks: 'E2E MD', ...(await loc(`PO:${id}`)) });
    const approved = await db.collection('vendorpurchaseorders').findOne({ _id: oid(id) });
    const checkedVer = await versionOf('agl-checked-stamp.png');
    check(`${fmt} PO approved (200)`, ap.status === 200 && approved.approvalStatus === 'APPROVED', `${ap.status} ${ap.body?.message}`);
    check(`${fmt} PO approval signing location stored as before (CAPTURED, Palghar)`, approved.approval?.signingLocation?.status === 'CAPTURED' && approved.approval.signingLocation.city === 'Palghar', JSON.stringify(approved.approval?.signingLocation));
    check(`${fmt} PO approval records the official CHECKED image version (not the payment one)`,
      checkedVer && String(approved.approval?.signatory?.stampAssetId) === String(checkedVer._id) && approved.approval.signatory.stampSha256 === sha(CHECKED_PNG),
      JSON.stringify(approved.approval?.signatory));
    const gen = await call('md', 'POST', `/procurement/purchase-orders/${id}/pdf`);
    const signed = await fetchUrl(gen.body?.data?.poPdfUrl);
    await expectStamp(`${fmt} PO — signed PDF preview`, signed, 'CHECKED', `${key}-po-signed-preview.pdf`);
    const rel = await call('md', 'POST', `/procurement/purchase-orders/${id}/release`, { sendEmail: false });
    const released = await db.collection('vendorpurchaseorders').findOne({ _id: oid(id) });
    check(`${fmt} PO released (200) with a stored PDF`, rel.status === 200 && released.releaseStatus === 'RELEASED' && !!released.poPdfUrl, `${rel.status} ${rel.body?.message}`);
    const relPdf = await fetchUrl(released.poPdfUrl);
    await expectStamp(`${fmt} PO — release PDF`, relPdf, 'CHECKED', `${key}-po-release.pdf`);
    const again = await call('md', 'POST', `/procurement/purchase-orders/${id}/pdf`);
    const dl = await fetchUrl(again.body?.data?.poPdfUrl);
    check(`${fmt} PO — download after release is the stored release copy, byte-identical`, again.body?.data?.poPdfUrl === released.poPdfUrl && dl.equals(relPdf));
    const prev = await call('md', 'POST', '/procurement/purchase-orders/release-preview', { poIds: [id] });
    const item = prev.body?.data?.items?.[0];
    check(`${fmt} PO — release-preview: attachment ready, recipient resolved (nothing is sent)`, item?.pdfReady === true && item?.emailStatus !== 'MISSING_RECIPIENT' && /\.pdf$/i.test(item?.attachmentName || ''), JSON.stringify(item));
    // The exact attachment the mailer would receive (email is disabled on the e2e backend, so nothing leaves the machine).
    const { emailService } = await import('../services/email.service.js');
    const [att] = await emailService.resolveStoredAttachments([{ filename: released.poPdfFileName, url: released.poPdfUrl }]);
    const attBytes = att ? await fetchUrl(att.path) : Buffer.alloc(0);
    await expectStamp(`${fmt} PO — email attachment`, attBytes, 'CHECKED', `${key}-po-email-attachment.pdf`);
  }

  section('GRN — MD signing preview, signature, signed PDF (CHECKED)');
  const grnPv = await call('md', 'POST', `/approvals/GRN/${m.grn1}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`GRN:${m.grn1}`)) }, { raw: true });
  await expectStamp('GRN signing preview', grnPv.buf, 'CHECKED', 'grn-signing-preview.pdf');
  const grnNo = await call('md', 'POST', `/approvals/GRN/${m.grn1}/preview`, { signatureType: 'DEFAULT', includeStamp: false, ...(await loc(`GRN:${m.grn1}`)) }, { raw: true });
  await noStamp('GRN preview with the stamp switched off', grnNo.buf);
  const gs = await call('md', 'POST', `/approvals/GRN/${m.grn1}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`GRN:${m.grn1}`)) });
  const gRow = await db.collection('documentapprovals').findOne({ documentId: oid(m.grn1) });
  const checkedVer = await versionOf('agl-checked-stamp.png');
  check('GRN signed (200)', gs.status === 200 && gRow.status === 'APPROVED', `${gs.status} ${gs.body?.message}`);
  check('GRN signing location stored as before (CAPTURED, Palghar)', gRow.signingLocation?.status === 'CAPTURED' && gRow.signingLocation?.city === 'Palghar', JSON.stringify(gRow.signingLocation));
  check('GRN approval records stampSource IMAGE → the official CHECKED version', gRow.stampSource === 'IMAGE' && String(gRow.stampAssetId) === String(checkedVer?._id) && gRow.stampSha256 === sha(CHECKED_PNG), `${gRow.stampSource} ${gRow.stampSha256}`);
  const grn = await db.collection('goodsreceiptnotes').findOne({ _id: oid(m.grn1) });
  await expectStamp('GRN signed PDF (download)', await fetchUrl(grn.grnPdfUrl), 'CHECKED', 'grn-signed.pdf');

  section('Bill Passing Voucher — preview, signature, signed PDF (PAYMENT)');
  const vPv = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv1}`)) }, { raw: true });
  await expectStamp('Voucher signing preview', vPv.buf, 'PAYMENT', 'voucher-signing-preview.pdf');
  const vs = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv1}`)) });
  const vRow = await db.collection('documentapprovals').findOne({ documentId: oid(m.pv1) });
  const payVer = await versionOf('agl-payment-stamp.png');
  check('Voucher signed (200) and records the official PAYMENT version', vs.status === 200 && vRow.stampSource === 'IMAGE' && String(vRow.stampAssetId) === String(payVer?._id) && vRow.stampSha256 === sha(PAYMENT_PNG), `${vs.status} ${vs.body?.message}`);
  check('voucher signing location stored as before (CAPTURED, Palghar)', vRow.signingLocation?.status === 'CAPTURED' && vRow.signingLocation?.city === 'Palghar');
  const voucher = await db.collection('vendorvouchers').findOne({ _id: oid(m.pv1) });
  await expectStamp('Voucher signed PDF (download)', await fetchUrl(voucher.voucherPdfUrl), 'PAYMENT', 'voucher-signed.pdf');

  section('PI payment authorisation + Advance Payment Advice (PAYMENT)');
  const pPv = await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi1}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`PROFORMA_INVOICE:${m.pi1}`)) }, { raw: true });
  await expectStamp('PI signing preview', pPv.buf, 'PAYMENT', 'pi-signing-preview.pdf');
  const ps = await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi1}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`PROFORMA_INVOICE:${m.pi1}`)) });
  const pRow = await db.collection('documentapprovals').findOne({ documentId: oid(m.pi1) });
  check('PI signed (200) and records the official PAYMENT version', ps.status === 200 && pRow.stampSource === 'IMAGE' && String(pRow.stampAssetId) === String(payVer?._id), `${ps.status} ${ps.body?.message}`);
  check('PI signing location stored as before (CAPTURED, Palghar)', pRow.signingLocation?.status === 'CAPTURED' && pRow.signingLocation?.city === 'Palghar');
  const pi = await db.collection('proformainvoices').findOne({ _id: oid(m.pi1) });
  await expectStamp('PI payment-authorisation sheet (signed PDF)', await fetchUrl(pi.mdApprovalPdfUrl), 'PAYMENT', 'pi-signed.pdf');
  // Link the PI to the released JSL PO so a real advance payment can be recorded (test setup only).
  const jsl = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.jsl) });
  await db.collection('proformainvoices').updateOne({ _id: oid(m.pi1) }, { $set: { poId: jsl._id, poNumber: jsl.poNumber, vendorId: jsl.vendorId } });
  const { advancePaymentService } = await import('../modules/procurement/advance-payment/advancePayment.service.js');
  const md = await db.collection('users').findOne({ email: USERS.md.email });
  let payment = null;
  try {
    payment = await advancePaymentService.create({ piId: m.pi1, paymentStatus: 'PART_PAYMENT', paymentDate: new Date(), paidAmount: 1000, paymentMode: 'NEFT', paymentReferenceNumber: 'UTR-STAMP-1' }, { _id: md._id, name: md.name });
  } catch (err) { console.log('  (advance payment create failed:', err.message, ')'); }
  check('advance payment recorded against the signed PI', !!payment?._id);
  if (payment?._id) {
    const adv = await call('md', 'GET', `/procurement/advance-payments/${payment._id}/pdf`, undefined, { raw: true });
    await expectStamp('Advance Payment Advice (preview)', adv.buf, 'PAYMENT', 'advance-payment-advice.pdf');
    const dl = await call('md', 'GET', `/procurement/advance-payments/${payment._id}/pdf?download=true`, undefined, { raw: true });
    await expectStamp('Advance Payment Advice (download)', dl.buf, 'PAYMENT');
  }

  section('Historical documents are untouched');
  const legacy = await call('md', 'POST', `/procurement/purchase-orders/${m.po.legacy}/pdf`);
  check('a PO released before the fix returns its stored PDF URL (no regeneration)', legacy.body?.data?.poPdfUrl === JSON.parse(before).po.poPdfUrl);
  check('historical released PO and historical signed voucher approval are byte-for-byte unchanged in the database', (await snap()) === before);

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  return failed;
};

// ─────────────── missing-stamp protection ───────────────
// Orchestrated by hand around ONE running backend (see the header):
//   hide src/assets/pdf/agl-checked-stamp.png → start the backend → --stamp-missing → restore the file → --stamp-restored
const MSG = 'The required stamp is currently unavailable. Please retry or contact your administrator.';
const STATE = path.resolve(HERE, '../../../frontend/e2e/shots/stamp-missing-state.json');

const missingPhase = async () => {
  const { db, oid, m, call, fetchUrl, expectStamp, noStamp, versionOf } = await makeCtx();
  const snap = async (coll, id, withApproval = true) => JSON.stringify({
    doc: await db.collection(coll).findOne({ _id: oid(id) }),
    ...(withApproval ? { approval: await db.collection('documentapprovals').findOne({ documentId: oid(id) }) } : {}),
  });
  const sigVersions = () => db.collection('signatureassetversions').countDocuments({ kind: 'SIGNATURE' });
  const approvalRows = () => db.collection('documentapprovals').countDocuments();
  const is503 = (r, label) => check(label, r.status === 503 && r.body?.message === MSG, `${r.status} ${r.body?.message}`);
  const state = { poNumbers: {} };

  section('PHASE A — the official CHECKED image is unavailable (PAYMENT image is fine)');
  const before = { versions: await sigVersions(), rows: await approvalRows() };

  section('GRN (CHECKED required): signing refused, nothing saved');
  const grnBefore = await snap('goodsreceiptnotes', m.grn2);
  is503(await call('md', 'POST', `/approvals/GRN/${m.grn2}/preview`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true }), 'GRN signing preview → 503 + the friendly message');
  is503(await call('md', 'POST', `/approvals/GRN/${m.grn2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true }), 'GRN sign (default signature) → 503 + the friendly message');
  const drawn = `data:image/png;base64,${CHECKED_PNG.toString('base64')}`;
  is503(await call('md', 'POST', `/approvals/GRN/${m.grn2}/sign`, { signatureType: 'DRAWN', signatureImageBase64: drawn, includeStamp: true, locationSkipped: true }), 'GRN sign with a drawn signature → 503 (refused before the signature is versioned)');
  check('GRN approval row + GRN document are byte-for-byte unchanged (no status change, no history, no signed PDF)', (await snap('goodsreceiptnotes', m.grn2)) === grnBefore);
  check('no signature version / approval row was created by the refused attempts', (await sigVersions()) === before.versions && (await approvalRows()) === before.rows);

  section('Stamp intentionally switched OFF by the MD: unchanged behaviour');
  const off = await call('md', 'POST', `/approvals/GRN/${m.grn1}/sign`, { signatureType: 'DEFAULT', includeStamp: false, locationSkipped: true });
  const offRow = await db.collection('documentapprovals').findOne({ documentId: oid(m.grn1) });
  check('GRN signed WITHOUT a stamp (includeStamp:false) → 200, stampSource NONE', off.status === 200 && offRow.status === 'APPROVED' && offRow.stampSource === 'NONE', `${off.status} ${off.body?.message}`);
  const grn1 = await db.collection('goodsreceiptnotes').findOne({ _id: oid(m.grn1) });
  await noStamp('GRN signed with the stamp off', await fetchUrl(grn1.grnPdfUrl));

  section('Payment documents are unaffected (their stamp is available)');
  const vs = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true });
  const voucher = await db.collection('vendorvouchers').findOne({ _id: oid(m.pv1) });
  check('voucher signed (200)', vs.status === 200, `${vs.status} ${vs.body?.message}`);
  await expectStamp('voucher signed PDF', await fetchUrl(voucher.voucherPdfUrl), 'PAYMENT');

  section('Purchase Orders: approval independent of the stamp; release / final PDF refused');
  const draftPdf = await call('md', 'POST', `/procurement/purchase-orders/${m.po.other}/pdf`);
  check('draft PO PDF (unsigned placeholder) still generated → 200', draftPdf.status === 200 && !!draftPdf.body?.data?.poPdfUrl, `${draftPdf.status}`);
  await noStamp('draft PO PDF', await fetchUrl(draftPdf.body.data.poPdfUrl));
  const rev = await call('md', 'POST', `/procurement/purchase-orders/${m.po.other}/approval-preview-pdf`, { locationSkipped: true }, { raw: true });
  check("approver's review PDF: honest UNSIGNED render (header 'withheld'), no stamp, no error — the approver can still decide", rev.status === 200 && rev.sigPreview === 'withheld' && (await stampsIn(rev.buf)).checked === false && bigImages(rev.buf) === 0, `${rev.status} ${rev.sigPreview}`);
  for (const key of ['jsl', 'other']) {
    const ap = await call('md', 'POST', `/procurement/purchase-orders/${m.po[key]}/approve`, { decision: 'APPROVED', remarks: 'E2E MD', locationSkipped: true });
    const po = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po[key]) });
    check(`${key.toUpperCase()} PO approval still works (200) with the stamp unavailable`, ap.status === 200 && po.approvalStatus === 'APPROVED' && !!po.poNumber, `${ap.status} ${ap.body?.message}`);
    state.poNumbers[key] = po.poNumber;
  }
  const poBefore = { jsl: await snap('vendorpurchaseorders', m.po.jsl, false), other: await snap('vendorpurchaseorders', m.po.other, false) };
  is503(await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/pdf`), 'approved PO: final PDF generation → 503');
  is503(await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/release`, { sendEmail: false }), 'approved PO: release → 503');
  const bulk = await call('md', 'POST', '/procurement/purchase-orders/bulk-release', { poIds: [m.po.jsl, m.po.other] });
  check('bulk release → both listed as failed with the friendly message, none released', bulk.status === 200 && bulk.body?.data?.released === 0 && bulk.body?.data?.failedCount === 2
    && bulk.body.data.failed.every((f) => f.reason === MSG), JSON.stringify(bulk.body?.data?.failed));
  check('both POs are byte-for-byte unchanged by the refused PDF / release attempts (still approved, not released, no timeline entry)',
    (await snap('vendorpurchaseorders', m.po.jsl, false)) === poBefore.jsl && (await snap('vendorpurchaseorders', m.po.other, false)) === poBefore.other);
  const jslNow = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.jsl) });
  check('…releaseStatus is still not RELEASED and no poPdfUrl was stored', jslNow.releaseStatus !== 'RELEASED' && !jslNow.poPdfUrl, `${jslNow.releaseStatus} ${jslNow.poPdfUrl}`);
  const rel = await call('md', 'POST', '/procurement/purchase-orders/release-preview', { poIds: [m.po.jsl] });
  check('read-only release preview is unaffected (200)', rel.status === 200);

  section('Historical records are untouched');
  const legacy = await call('md', 'POST', `/procurement/purchase-orders/${m.po.legacy}/pdf`);
  check('a PO released earlier still returns its stored PDF (200, no stamp needed)', legacy.status === 200 && !!legacy.body?.data?.poPdfUrl);
  const hist = await db.collection('documentapprovals').findOne({ documentId: oid(m.pvOld) });
  check('the historical signed voucher approval is unchanged', hist.status === 'APPROVED' && hist.stampSource === 'GENERATED' && hist.history.length === 1);

  state.sigVersionsAfterA = await sigVersions();
  state.approvalRowsAfterA = await approvalRows();
  state.grn2Hist = (await db.collection('documentapprovals').findOne({ documentId: oid(m.grn2) })).history.length;
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed (phase A)`);
  return failed;
};

const restoredPhase = async () => {
  const { db, oid, m, call, fetchUrl, expectStamp, versionOf } = await makeCtx();
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  section('PHASE B — the image is back (same running backend: a failed read was not cached) — retry the refused operations');
  const p = await call('md', 'POST', `/approvals/GRN/${m.grn2}/preview`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true }, { raw: true });
  await expectStamp('GRN signing preview', p.buf, 'CHECKED', 'missing-retry-grn-preview.pdf');
  const s1 = await call('md', 'POST', `/approvals/GRN/${m.grn2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true });
  const rows = await db.collection('documentapprovals').find({ documentId: oid(m.grn2) }).toArray();
  const checkedVer = await versionOf('agl-checked-stamp.png');
  check('GRN retry: signed (200) — exactly ONE approval row, exactly ONE SIGNED history event, official CHECKED version recorded',
    s1.status === 200 && rows.length === 1 && rows[0].status === 'APPROVED' && rows[0].history.filter((h) => h.action === 'SIGNED').length === 1
    && rows[0].history.length === state.grn2Hist + 1 && String(rows[0].stampAssetId) === String(checkedVer?._id), `${s1.status} ${s1.body?.message}`);
  const again = await call('md', 'POST', `/approvals/GRN/${m.grn2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, locationSkipped: true });
  check('a second sign is refused as before (400 already approved) — no duplicate record', again.status === 400 && (await db.collection('documentapprovals').countDocuments({ documentId: oid(m.grn2) })) === 1);
  const grn2 = await db.collection('goodsreceiptnotes').findOne({ _id: oid(m.grn2) });
  await expectStamp('GRN retry — signed PDF', await fetchUrl(grn2.grnPdfUrl), 'CHECKED', 'missing-retry-grn-signed.pdf');

  const rel = await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/release`, { sendEmail: false });
  const jsl = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.jsl) });
  check('JSL PO retry: released (200), same PO number, exactly ONE RELEASE timeline entry', rel.status === 200 && jsl.releaseStatus === 'RELEASED' && jsl.poNumber === state.poNumbers.jsl
    && jsl.activityTimeline.filter((t) => t.action === 'RELEASE').length === 1, `${rel.status} ${rel.body?.message}`);
  await expectStamp('JSL PO release PDF', await fetchUrl(jsl.poPdfUrl), 'CHECKED', 'missing-retry-jsl-po-release.pdf');
  check('a second release is refused as before (400)', (await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/release`, { sendEmail: false })).status === 400);
  const bulk = await call('md', 'POST', '/procurement/purchase-orders/bulk-release', { poIds: [m.po.other] });
  const other = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.other) });
  check('Other PO retry via bulk release: released, same PO number', bulk.status === 200 && bulk.body?.data?.released === 1 && other.releaseStatus === 'RELEASED' && other.poNumber === state.poNumbers.other, JSON.stringify(bulk.body?.data?.failed));
  await expectStamp('Other PO release PDF', await fetchUrl(other.poPdfUrl), 'CHECKED', 'missing-retry-other-po-release.pdf');
  check('only the expected approval row was added overall (the GRN-2 row existed from the seed)', (await db.collection('documentapprovals').countDocuments()) === state.approvalRowsAfterA);
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed (phase B)`);
  return failed;
};

// ── the same protection for the PAYMENT stamp (hide agl-payment-stamp.png; no company stamp is uploaded in this DB) ──
const PSTATE = path.resolve(HERE, '../../../frontend/e2e/shots/stamp-missing-payment-state.json');

const paymentMissingPhase = async () => {
  const { db, oid, m, call, fetchUrl, expectStamp, noStamp, loc } = await makeCtx();
  const snap = async (coll, id) => JSON.stringify({ doc: await db.collection(coll).findOne({ _id: oid(id) }), approval: await db.collection('documentapprovals').findOne({ documentId: oid(id) }) });
  const sigVersions = () => db.collection('signatureassetversions').countDocuments({ kind: 'SIGNATURE' });
  const approvalRows = () => db.collection('documentapprovals').countDocuments();
  const is503 = (r, label) => check(label, r.status === 503 && r.body?.message === MSG, `${r.status} ${r.body?.message}`);

  section('PHASE A — the official PAYMENT image is unavailable (CHECKED image is fine)');
  const before = { versions: await sigVersions(), rows: await approvalRows() };
  const pvBefore = await snap('vendorvouchers', m.pv2);
  const piBefore = await snap('proformainvoices', m.pi2);

  section('Voucher + PI (PAYMENT required): signing refused, nothing saved');
  is503(await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) }), 'voucher signing preview → 503 + the friendly message');
  is503(await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) }), 'voucher sign → 503 + the friendly message');
  const drawn = `data:image/png;base64,${PAYMENT_PNG.toString('base64')}`;
  is503(await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/sign`, { signatureType: 'DRAWN', signatureImageBase64: drawn, includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) }), 'voucher sign with a drawn signature → 503 (before the signature is versioned)');
  is503(await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi2}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`PROFORMA_INVOICE:${m.pi2}`)) }), 'PI signing preview → 503');
  is503(await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`PROFORMA_INVOICE:${m.pi2}`)) }), 'PI sign (advance payment authorisation) → 503');
  check('voucher + PI approval rows and documents are byte-for-byte unchanged', (await snap('vendorvouchers', m.pv2)) === pvBefore && (await snap('proformainvoices', m.pi2)) === piBefore);
  check('no signature version / approval row was created by the refused attempts', (await sigVersions()) === before.versions && (await approvalRows()) === before.rows);

  section('Stamp intentionally switched OFF by the MD: unchanged behaviour');
  const vOff = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT', includeStamp: false, ...(await loc(`VOUCHER:${m.pv1}`)) });
  const vRow = await db.collection('documentapprovals').findOne({ documentId: oid(m.pv1) });
  check('voucher signed WITHOUT a stamp → 200, stampSource NONE, location kept', vOff.status === 200 && vRow.stampSource === 'NONE' && vRow.signingLocation?.city === 'Palghar', `${vOff.status} ${vOff.body?.message}`);
  await noStamp('voucher signed with the stamp off', await fetchUrl((await db.collection('vendorvouchers').findOne({ _id: oid(m.pv1) })).voucherPdfUrl));
  const pOff = await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi1}/sign`, { signatureType: 'DEFAULT', includeStamp: false, ...(await loc(`PROFORMA_INVOICE:${m.pi1}`)) });
  check('PI signed WITHOUT a stamp → 200', pOff.status === 200, `${pOff.status} ${pOff.body?.message}`);

  section('CHECKED documents are unaffected (their stamp is available)');
  const gs = await call('md', 'POST', `/approvals/GRN/${m.grn1}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`GRN:${m.grn1}`)) });
  check('GRN signed (200)', gs.status === 200, `${gs.status} ${gs.body?.message}`);
  await expectStamp('GRN signed PDF', await fetchUrl((await db.collection('goodsreceiptnotes').findOne({ _id: oid(m.grn1) })).grnPdfUrl), 'CHECKED');
  const ap = await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/approve`, { decision: 'APPROVED', remarks: 'E2E MD', ...(await loc(`PO:${m.po.jsl}`)) });
  const rel = await call('md', 'POST', `/procurement/purchase-orders/${m.po.jsl}/release`, { sendEmail: false });
  const jsl = await db.collection('vendorpurchaseorders').findOne({ _id: oid(m.po.jsl) });
  check('JSL PO approved + released (200 / 200)', ap.status === 200 && rel.status === 200 && jsl.releaseStatus === 'RELEASED', `${ap.status} ${rel.status} ${rel.body?.message}`);
  await expectStamp('JSL PO release PDF', await fetchUrl(jsl.poPdfUrl), 'CHECKED');

  section('Historical records are untouched');
  const hist = await db.collection('documentapprovals').findOne({ documentId: oid(m.pvOld) });
  check('the historical signed voucher approval is unchanged', hist.status === 'APPROVED' && hist.stampSource === 'GENERATED' && hist.history.length === 1);
  const legacy = await call('md', 'POST', `/procurement/purchase-orders/${m.po.legacy}/pdf`);
  check('a PO released earlier still returns its stored PDF (200)', legacy.status === 200 && !!legacy.body?.data?.poPdfUrl);

  fs.writeFileSync(PSTATE, JSON.stringify({ rowsAfterA: await approvalRows(), pv2Hist: (await db.collection('documentapprovals').findOne({ documentId: oid(m.pv2) })).history.length, pi2Hist: (await db.collection('documentapprovals').findOne({ documentId: oid(m.pi2) })).history.length }, null, 2));
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed (payment phase A)`);
  return failed;
};

const paymentRestoredPhase = async () => {
  const { db, oid, m, call, fetchUrl, expectStamp, versionOf, loc } = await makeCtx();
  const state = JSON.parse(fs.readFileSync(PSTATE, 'utf8'));
  section('PHASE B — the PAYMENT image is back (same running backend) — retry the refused operations');
  const pp = await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/preview`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) }, { raw: true });
  await expectStamp('voucher signing preview', pp.buf, 'PAYMENT', 'payment-retry-voucher-preview.pdf');
  const payVer = await versionOf('agl-payment-stamp.png');
  const v = await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) });
  const vRows = await db.collection('documentapprovals').find({ documentId: oid(m.pv2) }).toArray();
  check('voucher retry: signed (200) — exactly ONE approval row, ONE SIGNED event, official PAYMENT version, location kept',
    v.status === 200 && vRows.length === 1 && vRows[0].status === 'APPROVED' && vRows[0].history.filter((h) => h.action === 'SIGNED').length === 1 && vRows[0].history.length === state.pv2Hist + 1
    && String(vRows[0].stampAssetId) === String(payVer?._id) && vRows[0].signingLocation?.city === 'Palghar', `${v.status} ${v.body?.message}`);
  await expectStamp('voucher retry — signed PDF', await fetchUrl((await db.collection('vendorvouchers').findOne({ _id: oid(m.pv2) })).voucherPdfUrl), 'PAYMENT', 'payment-retry-voucher-signed.pdf');
  const pi = await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`PROFORMA_INVOICE:${m.pi2}`)) });
  const pRows = await db.collection('documentapprovals').find({ documentId: oid(m.pi2) }).toArray();
  check('PI retry: signed (200) — exactly ONE approval row, ONE SIGNED event, official PAYMENT version', pi.status === 200 && pRows.length === 1 && pRows[0].history.filter((h) => h.action === 'SIGNED').length === 1
    && pRows[0].history.length === state.pi2Hist + 1 && String(pRows[0].stampAssetId) === String(payVer?._id), `${pi.status} ${pi.body?.message}`);
  await expectStamp('PI retry — signed PDF', await fetchUrl((await db.collection('proformainvoices').findOne({ _id: oid(m.pi2) })).mdApprovalPdfUrl), 'PAYMENT', 'payment-retry-pi-signed.pdf');
  const again = await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/sign`, { signatureType: 'DEFAULT', includeStamp: true, ...(await loc(`VOUCHER:${m.pv2}`)) });
  check('a second sign is refused as before (400) — no duplicate record', again.status === 400 && (await db.collection('documentapprovals').countDocuments({ documentId: oid(m.pv2) })) === 1);
  check('no approval row was added overall', (await db.collection('documentapprovals').countDocuments()) === state.rowsAfterA);
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed (payment phase B)`);
  return failed;
};

if (isEntry(import.meta.url)) {
  const run = { api: apiCheck, 'stamp-missing': missingPhase, 'stamp-restored': restoredPhase, 'payment-missing': paymentMissingPhase, 'payment-restored': paymentRestoredPhase }[MODE] || seed;
  run()
    .then(async (failed) => { await mongoose.disconnect(); process.exit(failed || results.some((r) => !r) ? 1 : 0); })
    .catch(async (e) => { console.error('[stamp] failed:', e); await mongoose.disconnect().catch(() => {}); process.exit(1); });
}
