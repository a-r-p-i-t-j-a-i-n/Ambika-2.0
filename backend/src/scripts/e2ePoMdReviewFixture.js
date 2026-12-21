/**
 * API oracle: the MD's REVIEW & SIGN of automatically approved POs (non-blocking, separate from MD approval).
 *
 *   PO CREATION        = unsigned, no location (unchanged, re-asserted here).
 *   NORMAL PO          = automatic approval + a queued, NON-BLOCKING MD review (mdReview PENDING).
 *   MD REVIEW & SIGN   = the MD's signature + official CHECKED stamp + HIS signing city, recorded on mdReview.
 *
 * Everything runs against a scratch DB (ambika_e2e_mdreview) and a DEDICATED temporary upload directory: the backend
 * AND this script are started with that directory as their working directory (uploads land in <cwd>/uploads).
 *
 *   UPLOAD_CWD=<fresh temp dir>
 *   node <repo>/backend/src/scripts/e2ePoMdReviewFixture.js --seed            (cwd = UPLOAD_CWD)
 *   backend: cwd = UPLOAD_CWD, AWS_*, BREVO_API_KEY, SMTP_* blank, GEOCODER_URL=http://127.0.0.1:5112 PORT=5111
 *            MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_mdreview node <repo>/backend/src/scripts/e2eServer.js
 *   PDFJS_MODULE=<…/pdfjs-dist/legacy/build/pdf.mjs> API=http://127.0.0.1:5111/api/v1 node … --api   (cwd = UPLOAD_CWD)
 *   --stamp-missing / --stamp-restored: hide src/assets/pdf/agl-checked-stamp.png (rename), restart the backend, run
 *   --stamp-missing, rename it back, run --stamp-restored.
 *   --prep-ui writes frontend/e2e/shots/po-md-review-manifest.json for the browser spec.
 *
 * SAFETY: the shared e2e guard (localhost scratch DB, S3 + e-mail off). Nothing outside the scratch DB, the temp upload
 * directory and the verification output folder is written; no database is dropped.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import http from 'http';
import { fileURLToPath, pathToFileURL } from 'url';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

export const DB_NAME = 'ambika_e2e_mdreview';
export const E2E_URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2ePoMdReviewFixture.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = (process.env.API || 'http://127.0.0.1:5111/api/v1').replace(/\/+$/, '');
const ORIGIN = new URL(API).origin;
const OUT = process.env.MDREVIEW_OUT || path.resolve(HERE, '../../../../po-md-review-verification-2026-12-20/pdf');
const UPLOADS = path.resolve(process.cwd(), 'uploads');
const STATE = path.join(UPLOADS, '.mdreview-state.json');
const PASSWORD = 'E2e@12345';
const RUN = Date.now().toString(36);
const MODE = (process.argv.find((a) => a.startsWith('--')) || '--api').slice(2);
const ASSETS = path.resolve(HERE, '../assets/pdf');
const readAsset = (name) => { const f = path.join(ASSETS, name); return fs.readFileSync(fs.existsSync(f) ? f : `${f}.hidden`); };
const CHECKED_PNG = readAsset('agl-checked-stamp.png');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const USERS = {
  MD:    { email: 'mdreview-md@test.local',    name: 'Gaurav Rawatt',   role: 'MD', roles: ['MD'],      mobile: '9000000401' },
  BUYER: { email: 'mdreview-buyer@test.local', name: 'Doer In Bhopal',  role: 'EA', roles: ['PLANNER'], mobile: '9000000402' },
};
const VENDORS = {
  V1:  { code: 'MR-V1',  name: 'MR Existing Vendor One' },
  V2:  { code: 'MR-V2',  name: 'MR Existing Vendor Two' },
  JIN: { code: 'MR-JIN', name: 'Jindal Stainless Ltd' },
};
const BACKDATE = new Date('2020-01-01T00:00:00Z');
const PO = '/procurement/purchase-orders';

let passes = 0;
let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        → ${String(detail).slice(0, 500)}` : ''}`);
};
const section = (t) => console.log(`\n${t}`);
const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== DB_NAME) throw new Error('Connected to an unexpected database — aborting.');
};

// ── PDF inspection ──────────────────────────────────────────────────────────
const imageHashes = (pdf) => {
  const out = [];
  const text = pdf.toString('latin1');
  const re = /<<([^<>]*?\/Subtype \/Image[^<>]*?(?:<<[^<>]*>>[^<>]*?)?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(text))) {
    const len = Number((/\/Length (\d+)/.exec(m[1]) || [])[1]);
    if (!len) continue;
    const start = m.index + m[0].length;
    let data = pdf.subarray(start, start + len);
    try { data = zlib.inflateSync(data); } catch { /* stored as is */ }
    out.push(sha(data));
  }
  return out;
};
let REF = null;
const hasCheckedStamp = async (pdf) => {
  if (!REF) {
    const doc = new PDFDocument({ autoFirstPage: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.image(CHECKED_PNG, 10, 10, { fit: [80, 80] });
    doc.end();
    await new Promise((r) => doc.on('end', r));
    REF = imageHashes(Buffer.concat(chunks));
  }
  const have = new Set(imageHashes(pdf));
  return REF.length > 0 && REF.every((h) => have.has(h));
};
let pdfjs = null;
const textOf = async (buf) => {
  if (!pdfjs) {
    if (!process.env.PDFJS_MODULE) throw new Error('Set PDFJS_MODULE to the absolute path of pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs = await import(pathToFileURL(process.env.PDFJS_MODULE).href);
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
  let all = '';
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    all += ` ${(await page.getTextContent()).items.map((it) => it.str).join(' ')}`;
  }
  return all.replace(/\s+/g, ' ').trim();
};
const save = (name, buf) => { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), buf); };
const isPdf = (b) => b?.subarray(0, 5).toString() === '%PDF-';

/** Everything that makes a PO PDF "signed" — read from the PDF itself. */
const inspect = async (buf) => {
  const text = await textOf(buf);
  // pdf.js reads the letter-spaced headings as "D I G I T A L L Y" — compare with all whitespace removed.
  const compact = text.replace(/\s+/g, '');
  return {
    stamp: await hasCheckedStamp(buf),
    signerBox: /DIGITALLYAUTHORIZED/.test(compact),
    location: (/Location:\s*([A-Za-z]+)/.exec(text) || [])[1] || '',
    hasLocationWord: /Location:/.test(text),
    placeholder: /Signature&stampappliedonMDsigning/.test(compact),
    authorized: /AuthorizedSignatory/.test(compact),
    text,
    compact,
  };
};
// ── geocoder stub (counts hits: creation must make none) ────────────────────
let geoHits = 0;
const startGeo = () => new Promise((resolve) => {
  const srv = http.createServer((req, res) => {
    geoHits += 1;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ address: { city: 'Mumbai', suburb: 'Andheri', state: 'Maharashtra', country: 'India' } }));
  });
  srv.on('error', (e) => { console.log(`  (geocoder stub not started: ${e.code} — hit counting disabled)`); resolve(null); });
  srv.listen(5112, '127.0.0.1', () => resolve(srv));
});

// ── HTTP ─────────────────────────────────────────────────────────────────────
const tokens = {};
const call = async (who, method, p, body, { raw = false } = {}) => {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who && tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  if (!raw) { try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ } }
  return { status: res.status, data: json?.data, message: json?.message || '', buf, sig: res.headers.get('x-signature-preview') };
};
const ok = async (who, method, p, body) => {
  const r = await call(who, method, p, body);
  if (r.status >= 400) throw new Error(`${method} ${p} → ${r.status} ${r.message}`);
  return r.data;
};
const fetchUrl = async (url) => Buffer.from(await (await fetch(url.replace(/^https?:\/\/[^/]+/, ORIGIN))).arrayBuffer());
const login = async () => {
  for (const [k, u] of Object.entries(USERS)) {
    const r = await call(null, 'POST', '/auth/login', { email: u.email, password: PASSWORD });
    tokens[k] = r.data?.token || '';
    if (!tokens[k]) throw new Error(`login ${u.email} failed: ${r.status} ${r.message} — run --seed first`);
  }
};

// ── models (loaded lazily so --seed/--api share one connection) ──────────────
let M = null;
const models = async () => {
  if (M) return M;
  M = {
    User: (await import('../modules/auth/auth.model.js')).default,
    Vendor: (await import('../modules/vendors/vendor.model.js')).default,
    SKU: (await import('../modules/skus/sku.model.js')).default,
    Indent: (await import('../modules/procurement/indent/indent.model.js')).default,
    PO: (await import('../modules/procurement/purchase-order/purchaseOrder.model.js')).default,
  };
  return M;
};
const due = () => new Date(Date.now() + 7 * 864e5).toISOString();
let seq = 0;
const mkSku = async (label) => {
  const { SKU } = await models();
  const code = `MR-${RUN}-${label}`.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 50);
  return SKU.findOneAndUpdate({ code }, { $setOnInsert: { code, name: `MR item ${label} ${RUN}`, unit: 'PCS', itemType: 'CONSUMABLE' } }, { upsert: true, new: true }).lean();
};
const row = (s, rate = 100) => ({ skuId: s._id, skuCode: s.code, productName: s.name, unit: 'Pcs', rate, gstRate: 18 });
/** A PO-ready indent (quotation not required) whose item is fixed to `vendorId`, which carries the SKU at ₹100/Pcs. */
const readyIndent = async (label, vendorId, { jsl = false } = {}) => {
  const { Vendor, Indent } = await models();
  const s = await mkSku(label);
  await Vendor.updateOne({ _id: vendorId, 'products.skuId': { $ne: s._id } }, { $push: { products: row(s) } });
  seq += 1;
  const ind = await ok('MD', 'POST', '/procurement/indents', {
    department: 'Stores', remarks: `po-md-review e2e ${RUN} ${label}`,
    items: [{ skuId: String(s._id), skuCode: s.code, itemName: s.name, quantity: 4 + (seq % 3), unit: jsl ? 'Kgs' : s.unit }],
  });
  await ok('MD', 'POST', `/procurement/indents/${ind._id}/submit`, {});
  const approved = await ok('MD', 'POST', `/procurement/indents/${ind._id}/approve`, {
    items: ind.items.map((it) => ({ _id: it._id, revisedQuantity: it.quantity, approvalStatus: 'APPROVED' })),
  });
  await ok('MD', 'POST', `/procurement/indents/${ind._id}/quote-comparative`, {
    statusDone: 'QUOTE_NOT_REQUIRED',
    itemQuotations: approved.items.map((it) => ({ itemId: it._id, itemName: it.itemName, statusDone: 'QUOTE_NOT_REQUIRED', vendorId: String(vendorId), quotationDocuments: [] })),
  });
  for (const it of approved.items) {
    await ok('MD', 'PATCH', `${PO}/approved-items/vendor`, { indentId: ind._id, indentItemId: it._id, vendorId: String(vendorId) });
  }
  return Indent.findById(ind._id).lean();
};
const lines = (ind, fmt, over = {}) => ind.items.map((it) => ({
  indentId: ind._id, indentItemId: it._id, itemName: it.itemName, skuCode: it.skuCode, skuId: it.skuId,
  quantity: it.approvedQuantity || it.quantity, unit: it.unit,
  ...(fmt === 'JSL' ? { grade: 'J4', width: '1250', finish: '2B', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1 } : { rate: 100, gstRate: 18 }),
  ...over,
}));
const create = (who, ind, vendorId, fmt, saveMode, extra = {}, lineOver = {}) => call(who, 'POST', `${PO}/create-from-items`, {
  poFormatType: fmt, vendorId: String(vendorId), expectedDeliveryDate: due(), items: lines(ind, fmt, lineOver), ...(saveMode ? { saveMode } : {}), ...extra,
});
const poNow = async (id) => (await models()).PO.findById(id).lean();
const pdfOf = async (who, id) => {
  const g = await call(who, 'POST', `${PO}/${id}/pdf`);
  return { status: g.status, message: g.message, buf: g.data?.poPdfUrl ? await fetchUrl(g.data.poPdfUrl) : Buffer.alloc(0), url: g.data?.poPdfUrl };
};
/** A genuine location token for `user` (the server's own HMAC) with the geocoder stubbed in-process — no network. */
const mintToken = async (email, scope, city = 'Mumbai') => {
  const { User } = await models();
  const { resolveSigningLocation } = await import('../common/geo/signingLocation.js');
  const u = await User.findOne({ email }).lean();
  return (await resolveSigningLocation({ latitude: 19.1, longitude: 72.9, accuracy: 20, scope }, u, { geocode: async () => ({ city, state: 'Maharashtra', country: 'India' }) })).token;
};

// ── seed ─────────────────────────────────────────────────────────────────────
const seed = async () => {
  await connect();
  const db = mongoose.connection.db;
  for (const c of await db.listCollections().toArray()) {
    if (!c.name.startsWith('system.')) await db.collection(c.name).deleteMany({});
  }
  const { User, Vendor, PO: POModel } = await models();
  const u = {};
  for (const [k, v] of Object.entries(USERS)) u[k] = await User.create({ ...v, password: PASSWORD, isActive: true });
  for (const v of Object.values(VENDORS)) await Vendor.updateOne({ code: v.code }, { $set: { name: v.name, isActive: true, isDeleted: false, creditPeriodDays: 30 } }, { upsert: true });
  // "Existing" vendors: back-dated, so a PO for them is not a new-vendor PO (it auto-approves when sent).
  await Vendor.collection.updateMany({ code: { $in: Object.values(VENDORS).map((v) => v.code) } }, { $set: { createdAt: BACKDATE } });
  // A PO approved BEFORE signing locations existed: no signing status, signatory recorded, stored PDF bytes fixed.
  const dir = path.join(UPLOADS, 'purchase-orders');
  fs.mkdirSync(dir, { recursive: true });
  const legacyBytes = Buffer.from('%PDF-1.3\n% historical stored copy — must never be regenerated\n%%EOF\n');
  fs.writeFileSync(path.join(dir, 'mdreview-legacy-released.pdf'), legacyBytes);
  const item = { skuId: new mongoose.Types.ObjectId(), skuCode: 'PS-OLD', itemName: 'PS old item', unit: 'PCS', quantity: 3, rate: 2100, gstRate: 18, taxableAmount: 6300, taxAmount: 1134, totalAmount: 7434, receivedQty: 0, pendingQty: 3 };
  const base = (tag, extra) => POModel.create({
    draftNumber: `DRAFT-PS-${tag}`, vendorId: new mongoose.Types.ObjectId(), vendorName: `PS Legacy ${tag}`, vendorEmail: `ps-${tag}@test.local`,
    indentId: new mongoose.Types.ObjectId(), poFormatType: 'OTHER', poDate: new Date(Date.now() - 3 * 864e5), items: [item],
    totalTaxableValue: 6300, totalGSTAmount: 1134, grandTotal: 7434, createdBy: u.BUYER._id, approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED', ...extra,
  });
  const legacyApproved = await base('APPROVED', {
    poNumber: 'AGL/PO-PS-OLD/26-27', approvalStatus: 'APPROVED', poStatus: 'APPROVED',
    approval: { decidedBy: u.MD.name, decidedById: u.MD._id, decidedAt: new Date(Date.now() - 2 * 864e5), remarks: 'legacy', signatory: { recordedAt: new Date(Date.now() - 2 * 864e5) } },
  });
  const legacyReleased = await base('RELEASED', {
    poNumber: 'AGL/PO-PS-REL/26-27', approvalStatus: 'APPROVED', poStatus: 'RELEASED_TO_VENDOR', releaseStatus: 'RELEASED', releasedAt: new Date(Date.now() - 864e5),
    approval: { decidedBy: u.MD.name, decidedById: u.MD._id, decidedAt: new Date(Date.now() - 2 * 864e5), remarks: 'legacy' },
    poPdfUrl: `${ORIGIN}/uploads/purchase-orders/mdreview-legacy-released.pdf`, poPdfFileName: 'AGL-PO-PS-REL.pdf',
  });
  // Approved by the system BEFORE reviews existed: AUTOMATIC, but no mdReview — historic, so never queued.
  const legacyAuto = await base('AUTO', {
    poNumber: 'AGL/PO-PS-AUTO/26-27', approvalStatus: 'APPROVED', poStatus: 'APPROVED',
    approval: { decidedBy: 'Buyer', decidedById: u.BUYER._id, decidedAt: new Date(Date.now() - 2 * 864e5), remarks: 'legacy auto', signingLocation: { status: 'AUTOMATIC', source: 'SYSTEM' } },
  });
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ legacyApproved: String(legacyApproved._id), legacyReleased: String(legacyReleased._id), legacyAuto: String(legacyAuto._id), legacyBytesSha: sha(legacyBytes) }, null, 2));
  console.log(`[mdreview] seeded ${E2E_URI} — users ${Object.values(USERS).map((x) => x.email).join(', ')} / ${PASSWORD}`);
};

// ── helpers specific to the review ───────────────────────────────────────────
const filesFor = (poNumber) => {
  const dir = path.join(UPLOADS, 'purchase-orders');
  const tag = `${String(poNumber).replace(/[^\w.-]/g, '_')}-MD-reviewed.pdf`;
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(tag)) : [];
};
const dashboard = async (qs = '') => (await call('MD', 'GET', `/approvals?limit=200${qs}`)).data;
const rowOf = (dash, id) => (dash?.rows || []).filter((r) => String(r.documentId) === String(id));
const notifCount = async () => (await import('../modules/notifications/notification.model.js')).default.countDocuments({});
const pick = (a) => ({ decidedBy: a?.decidedBy, decidedAt: a?.decidedAt && new Date(a.decidedAt).toISOString(), remarks: a?.remarks, loc: a?.signingLocation?.status, city: a?.signingLocation?.city, sig: Boolean(a?.signatory?.recordedAt) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── phase: stamp present ─────────────────────────────────────────────────────
const api = async () => {
  await connect();
  await login();
  const geo = await startGeo();
  const { Vendor, User } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const V2 = String((await Vendor.findOne({ code: VENDORS.V2.code }).lean())._id);
  const JIN = String((await Vendor.findOne({ code: VENDORS.JIN.code }).lean())._id);
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const md = await User.findOne({ email: USERS.MD.email }).lean();
  console.log(`run ${RUN} against ${API}  uploads ${UPLOADS}  (geocoder stub ${geo ? 'on :5112' : 'OFF'})`);
  const hits0 = geoHits;
  let explicit = 0;
  /** The MD's own deliberate device reading for one PO — what the browser's signing dialog does. */
  const readToken = async (id, who = 'MD') => {
    explicit += 1;
    const r = await call(who, 'POST', '/approvals/resolve-location', { latitude: 19.1, longitude: 72.9, accuracy: 20, scope: `PO:${id}` });
    if (!r.data?.token) throw new Error(`resolve-location failed: ${r.status} ${r.message}`);
    return r.data.token;
  };
  const queued = async (label, po, pdfBuf) => {
    const a = po.approval || {};
    check(`${label}: APPROVED by the system (AUTOMATIC, no city, no signatory) and QUEUED for the MD's review (mdReview PENDING)`,
      po.approvalStatus === 'APPROVED' && !!po.poNumber && a.signingLocation?.status === 'AUTOMATIC' && !a.signingLocation?.city && !a.signatory?.recordedAt
      && po.mdReview?.status === 'PENDING' && !!po.mdReview?.requestedAt && !po.mdReview?.signingLocation && !po.mdReview?.reviewedBy,
      JSON.stringify({ s: po.approvalStatus, loc: a.signingLocation, rev: po.mdReview }));
    const i = await inspect(pdfBuf);
    check(`${label}: its PDF is the regular unsigned PO (no stamp, no signer box, no "Location", placeholder kept)`,
      isPdf(pdfBuf) && !i.stamp && !i.signerBox && !i.hasLocationWord && i.placeholder && i.authorized, JSON.stringify({ ...i, text: i.text.slice(0, 80) }));
    return i;
  };
  const signedLook = async (label, buf, city = 'Mumbai') => {
    const i = await inspect(buf);
    check(`${label}: signature box + official CHECKED stamp + "Location: ${city}" under Authorized Signatory`,
      i.stamp && i.signerBox && i.location === city && i.authorized && !i.placeholder, JSON.stringify({ ...i, text: '' }));
    return i;
  };

  // ───────────────────────── R1: creation stays unsigned; each normal PO is queued ─────────────────────────
  section('R1  Creation (unchanged): unsigned, no location — and each normal PO joins the MD review queue');
  let ind = await readyIndent('R1a', V1);
  let r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT', { locationToken: 'forged.token', locationSkipped: true });
  check('R1 doer creates + sends an OTHER PO → 201 (forged location fields are ignored)', r.status === 201, `${r.status} ${r.message}`);
  const A = await poNow(r.data?._id);
  let g = await pdfOf('BUYER', A._id);
  await queued('R1 doer OTHER PO (A)', A, g.buf);
  save('R1-A-other-doer-unsigned.pdf', g.buf);
  ind = await readyIndent('R1b', JIN, { jsl: true });
  r = await create('BUYER', ind, JIN, 'JSL', 'SUBMIT');
  const B = await poNow(r.data?._id);
  check('R1 JSL format preserved', B?.poFormatType === 'JSL', B?.poFormatType);
  g = await pdfOf('BUYER', B._id);
  await queued('R1 doer JSL PO (B)', B, g.buf);
  save('R1-B-jsl-doer-unsigned.pdf', g.buf);
  const mixA = await readyIndent('R1c', V1);
  const mixB = await readyIndent('R1d', V2);
  const C = await poNow((await create('BUYER', mixA, V1, 'OTHER', 'SUBMIT')).data?._id);
  const D = await poNow((await create('BUYER', mixB, V2, 'OTHER', 'SUBMIT')).data?._id);
  await queued('R1 mixed vendors — PO for vendor 1 (C)', C, (await pdfOf('BUYER', C._id)).buf);
  await queued('R1 mixed vendors — PO for vendor 2 (D)', D, (await pdfOf('BUYER', D._id)).buf);
  check('R1 mixed vendors: two POs, two vendors, normal consecutive numbering', C.vendorName !== D.vendorName && /^AGL\/PO-/.test(C.poNumber) && /^AGL\/PO-/.test(D.poNumber));
  ind = await readyIndent('R1e', V1);
  const E = await poNow((await create('MD', ind, V1, 'OTHER', 'DIRECT')).data?._id);
  await queued('R1 MD Save Directly (E) — saving is not signing', E, (await pdfOf('MD', E._id)).buf);
  ind = await readyIndent('R1f', V1);
  const F = await poNow((await create('MD', ind, V1, 'OTHER', 'SUBMIT')).data?._id);
  await queued('R1 MD Send for PO Release (F)', F, (await pdfOf('MD', F._id)).buf);
  ind = await readyIndent('R1g', V1);
  const DR = await poNow((await create('BUYER', ind, V1, 'OTHER', 'DRAFT')).data?._id);
  check('R1 a Draft is neither approved nor queued', DR.approvalStatus === 'DRAFT' && !DR.mdReview?.status, JSON.stringify(DR.mdReview));
  check('R1 creation made ZERO reverse-geocoding calls', geo ? geoHits === hits0 : true, `${geoHits - hits0} hit(s)`);

  // ───────────────────────── R2: the queue on the MD Approval dashboard ─────────────────────────
  section('R2  MD Approval dashboard — Pending Approval vs Pending Review vs Reviewed & Signed');
  const dash = await dashboard('&phase=PO_APPROVAL');
  const queuedIds = [A, B, C, D, E, F].map((p) => String(p._id));
  check('R2 each queued PO appears exactly once, still APPROVED (review state is not the approval status), reviewStatus PENDING_REVIEW',
    queuedIds.every((id) => { const rs = rowOf(dash, id); return rs.length === 1 && rs[0].approvalStatus === 'APPROVED' && rs[0].reviewStatus === 'PENDING_REVIEW'; }),
    JSON.stringify(queuedIds.map((id) => rowOf(dash, id).map((x) => [x.approvalStatus, x.reviewStatus]))));
  const pendingApprovals = dash.rows.filter((x) => x.approvalStatus === 'PENDING').length;
  const poPhase = (dash.phases || []).find((p) => p.key === 'PO_APPROVAL');
  check('R2 the PO phase counts the reviews SEPARATELY: pendingReview >= 6, and pending (approvals) excludes them',
    poPhase.pendingReview >= 6 && poPhase.pending === pendingApprovals, JSON.stringify(poPhase));
  check('R2 summary: pendingReview counted on its own, never inside pending', dash.summary.pendingReview >= 6 && dash.summary.pending === pendingApprovals, JSON.stringify(dash.summary));
  const onlyReview = await dashboard('&phase=PO_APPROVAL&review=PENDING_REVIEW');
  check('R2 ?review=PENDING_REVIEW lists only the queued POs (all six)', onlyReview.rows.every((x) => x.reviewStatus === 'PENDING_REVIEW') && queuedIds.every((id) => rowOf(onlyReview, id).length === 1), onlyReview.rows.length);
  const pendApproval = await dashboard('&phase=PO_APPROVAL&status=PENDING');
  check('R2 ?status=PENDING (mandatory approvals) does not list any queued review', queuedIds.every((id) => rowOf(pendApproval, id).length === 0));
  const hist = await dashboard('');
  check('R2 historic POs (approved before reviews existed, even an AUTOMATIC one) are NOT enrolled', [state.legacyApproved, state.legacyReleased, state.legacyAuto].every((id) => { const rs = rowOf(hist, id); return rs.length === 1 && !rs[0].reviewStatus; }),
    JSON.stringify([state.legacyApproved, state.legacyReleased, state.legacyAuto].map((id) => rowOf(hist, id).map((x) => x.reviewStatus))));
  const buyerDash = await call('BUYER', 'GET', '/approvals?limit=5');
  check('R2 only the MD can open the dashboard (doer → 403)', buyerDash.status === 403, `${buyerDash.status}`);

  // ───────────────────────── R3: review never blocks anything ─────────────────────────
  section('R3  A pending review blocks nothing: release (single + bulk), PI choice and follow-up proceed');
  const rel = await call('BUYER', 'POST', `${PO}/${C._id}/release`, { sendEmail: false });
  let Cr = await poNow(C._id);
  check('R3 release of a PO whose MD review is still pending → 200, released, follow-up opens', rel.status === 200 && Cr.releaseStatus === 'RELEASED' && Cr.followUpStatus === 'PENDING' && Cr.mdReview?.status === 'PENDING', `${rel.status} ${rel.message}`);
  const bulk = await call('BUYER', 'POST', `${PO}/bulk-release`, { poIds: [String(D._id)] });
  check('R3 bulk release of a PO with a pending review → released', bulk.status === 200 && bulk.data?.released === 1 && bulk.data?.failedCount === 0, `${bulk.status} ${bulk.message}`);
  const piReq = await call('BUYER', 'PATCH', `${PO}/${C._id}/pi-required`, { piRequired: false });
  check('R3 the PI-Required choice (Step 1.4) still works with a pending review', piReq.status === 200, `${piReq.status} ${piReq.message}`);
  const Cpdf = await fetchUrl(Cr.poPdfUrl);
  const Ci = await inspect(Cpdf);
  check('R3 the vendor\'s release copy of a not-yet-reviewed PO is unsigned', !Ci.stamp && !Ci.signerBox && !Ci.hasLocationWord && Ci.placeholder);
  save('R3-C-release-copy-unsigned-before-review.pdf', Cpdf);

  // ───────────────────────── R4: Review & Sign BEFORE release ─────────────────────────
  section('R4  MD Review & Sign of an UNRELEASED PO (A), from Mumbai — and who may not');
  const before = await poNow(A._id);
  const notifBefore = await notifCount();
  const denied = await call('BUYER', 'POST', `${PO}/${A._id}/md-review/sign`, { locationToken: await readToken(A._id, 'BUYER') });
  check('R4 a non-MD (the doer) cannot sign — 403, nothing changed', denied.status === 403 && (await poNow(A._id)).mdReview.status === 'PENDING', `${denied.status} ${denied.message}`);
  const noLoc = await call('MD', 'POST', `${PO}/${A._id}/md-review/sign`, {});
  check('R4 signing without a location (or an explicit "continue without") → 400, still PENDING', noLoc.status === 400 && (await poNow(A._id)).mdReview.status === 'PENDING', `${noLoc.status} ${noLoc.message}`);
  const doerTok = await readToken(A._id, 'BUYER');
  const wrongUser = await call('MD', 'POST', `${PO}/${A._id}/md-review/sign`, { locationToken: doerTok });
  check('R4 the DOER\'s location token can never be the MD\'s signing location → 400, still PENDING', wrongUser.status === 400 && /location/i.test(wrongUser.message) && (await poNow(A._id)).mdReview.status === 'PENDING', `${wrongUser.status} ${wrongUser.message}`);
  const otherPoTok = await readToken(B._id);
  const wrongPo = await call('MD', 'POST', `${PO}/${A._id}/md-review/sign`, { locationToken: otherPoTok });
  check('R4 a token taken for ANOTHER PO is refused → 400, still PENDING', wrongPo.status === 400 && (await poNow(A._id)).mdReview.status === 'PENDING', `${wrongPo.status} ${wrongPo.message}`);
  check('R4 none of those failed attempts stored a file', filesFor(A.poNumber).length === 0);

  const tokA = await readToken(A._id);
  const prev = await call('MD', 'POST', `${PO}/${A._id}/approval-preview-pdf`, { locationToken: tokA }, { raw: true });
  const pvi = await inspect(prev.buf);
  check('R4 the MD\'s review PDF (preview) is signed: header "applied", stamp, signer box, "Location: Mumbai"', prev.status === 200 && prev.sig === 'applied' && pvi.stamp && pvi.signerBox && pvi.location === 'Mumbai', `${prev.status} ${prev.sig}`);
  save('R4-A-review-preview-signed.pdf', prev.buf);
  const stillPending = await poNow(A._id);
  check('R4 looking at the review PDF signed nothing: still PENDING, no file stored', stillPending.mdReview.status === 'PENDING' && filesFor(A.poNumber).length === 0);
  const buyerPrev = await call('BUYER', 'POST', `${PO}/${A._id}/approval-preview-pdf`, {}, { raw: true });
  check('R4 another user\'s "review PDF" of the same PO is the ordinary unsigned one (withheld)', buyerPrev.sig === 'withheld' && !(await inspect(buyerPrev.buf)).stamp);

  const sign = await call('MD', 'POST', `${PO}/${A._id}/md-review/sign`, { locationToken: tokA, remarks: 'reviewed in Mumbai' });
  const after = await poNow(A._id);
  check('R4 MD Review & Sign → 200', sign.status === 200, `${sign.status} ${sign.message}`);
  const rv = after.mdReview || {};
  check('R4 the signing event is recorded: SIGNED, reviewer = the authenticated MD, timestamp, CAPTURED Mumbai, signatory image versions',
    rv.status === 'SIGNED' && String(rv.reviewedById) === String(md._id) && rv.reviewedBy === md.name && !!rv.reviewedAt && rv.signingLocation?.status === 'CAPTURED' && rv.signingLocation.city === 'Mumbai' && !!rv.signatory?.recordedAt && rv.afterRelease === false,
    JSON.stringify(rv));
  check('R4 NOTHING operational changed: approvalStatus, poStatus, poNumber, the original approval record (still AUTOMATIC, same decider/time), release state',
    after.approvalStatus === before.approvalStatus && after.poStatus === before.poStatus && after.poNumber === before.poNumber && same(pick(after.approval), pick(before.approval)) && after.releaseStatus === 'NOT_RELEASED' && after.supplierEmailSent === false,
    JSON.stringify({ b: pick(before.approval), a: pick(after.approval) }));
  check('R4 no second approval event / notification / vendor e-mail / new number',
    (await notifCount()) === notifBefore
    && after.activityTimeline.filter((t) => t.action === 'APPROVE').length === before.activityTimeline.filter((t) => t.action === 'APPROVE').length
    && after.activityTimeline.filter((t) => t.action === 'MD_REVIEW').length === 1 && !after.activityTimeline.some((t) => /EMAIL/.test(t.action)),
    JSON.stringify(after.activityTimeline.map((t) => t.action)));
  check('R4 the doer\'s city was never stored in any signing-location record on the PO', !JSON.stringify([after.mdReview.signingLocation, after.approval.signingLocation]).includes('Bhopal'));
  const aPdf = await pdfOf('BUYER', A._id);
  const ai = await signedLook('R4 a download by ANOTHER user (the doer, in Bhopal)', aPdf.buf);
  check('R4 that PDF prints the MD as the signer, "Reviewed", and no Bhopal location', /Reviewed/.test(ai.compact) && !/Location:\s*Bhopal/.test(ai.text) && ai.compact.includes(md.name.replace(/\s+/g, '')), ai.text.slice(-300));
  save('R4-A-md-signed-mumbai-before-release.pdf', aPdf.buf);
  const hitsDl = geoHits;
  await pdfOf('BUYER', A._id);
  check('R4 downloading again triggers NO location lookup', geo ? geoHits === hitsDl : true);
  const relA = await call('BUYER', 'POST', `${PO}/${A._id}/release`, { sendEmail: false });
  const Ar = await poNow(A._id);
  const arPdf = await fetchUrl(Ar.poPdfUrl);
  check('R4 releasing it afterwards → 200', relA.status === 200 && Ar.releaseStatus === 'RELEASED', `${relA.status} ${relA.message}`);
  await signedLook('R4 the vendor\'s RELEASE copy carries the MD\'s signature, CHECKED stamp and Mumbai', arPdf);
  check('R4 the review (signing) record is untouched by the release and no e-mail went out', Ar.mdReview.reviewedPdfUrl === after.mdReview.reviewedPdfUrl && Ar.mdReview.signingLocation.city === 'Mumbai' && Ar.supplierEmailSent === false);
  save('R4-A-release-copy-signed.pdf', arPdf);

  // ───────────────────────── R5: Review & Sign AFTER release ─────────────────────────
  section('R5  MD Review & Sign of a PO ALREADY RELEASED (C) — the vendor\'s copy is preserved');
  Cr = await poNow(C._id);
  const keep = {
    poPdfUrl: Cr.poPdfUrl, poPdfFileName: Cr.poPdfFileName, releasedAt: String(Cr.releasedAt), releasedBy: Cr.releasedBy, followUp: Cr.followUpStatus,
    approval: pick(Cr.approval), email: Cr.supplierEmailSent, status: Cr.poStatus, sha: sha(Cpdf), timeline: Cr.activityTimeline.length,
  };
  const tokC = await readToken(C._id);
  const signC = await call('MD', 'POST', `${PO}/${C._id}/md-review/sign`, { locationToken: tokC });
  const Cs = await poNow(C._id);
  check('R5 MD Review & Sign of the released PO → 200, afterRelease = true, SIGNED, Mumbai', signC.status === 200 && Cs.mdReview.status === 'SIGNED' && Cs.mdReview.afterRelease === true && Cs.mdReview.signingLocation.city === 'Mumbai', `${signC.status} ${signC.message}`);
  check('R5 the released document and its audit record are UNCHANGED: poPdfUrl, file name, releasedAt/By, follow-up, approval record, e-mail flag, PO status',
    Cs.poPdfUrl === keep.poPdfUrl && Cs.poPdfFileName === keep.poPdfFileName && String(Cs.releasedAt) === keep.releasedAt && Cs.releasedBy === keep.releasedBy
    && Cs.followUpStatus === keep.followUp && same(pick(Cs.approval), keep.approval) && Cs.supplierEmailSent === keep.email && Cs.poStatus === keep.status,
    JSON.stringify({ url: [Cs.poPdfUrl, keep.poPdfUrl], a: [pick(Cs.approval), keep.approval] }));
  const origNow = await fetchUrl(Cs.poPdfUrl);
  check('R5 the originally released PDF file is byte-for-byte the same and still unsigned', sha(origNow) === keep.sha && !(await inspect(origNow)).stamp);
  const dlC = await pdfOf('MD', C._id);
  check('R5 a normal download still hands back the released copy (not re-rendered, not signed)', dlC.url === keep.poPdfUrl && sha(dlC.buf) === keep.sha);
  check('R5 the reviewed PDF is a SEPARATE file (different URL / name) and was stored once', !!Cs.mdReview.reviewedPdfUrl && Cs.mdReview.reviewedPdfUrl !== Cs.poPdfUrl && /MD-reviewed/.test(Cs.mdReview.reviewedPdfFileName) && filesFor(C.poNumber).length === 1, JSON.stringify([Cs.mdReview.reviewedPdfUrl, filesFor(C.poNumber)]));
  const revC = await fetchUrl(Cs.mdReview.reviewedPdfUrl);
  const rci = await signedLook('R5 the reviewed version', revC);
  check('R5 the reviewed version is clearly labelled "Reviewed"', /Reviewed/.test(rci.compact));
  save('R5-C-md-reviewed-signed-separate-version.pdf', revC);
  save('R5-C-original-released-copy-unsigned-preserved.pdf', origNow);
  const newTimeline = Cs.activityTimeline.slice(keep.timeline);
  check('R5 no vendor e-mail, no re-release: the only new timeline entry is MD_REVIEW', newTimeline.map((t) => t.action).join() === 'MD_REVIEW', JSON.stringify(newTimeline));
  const dashC = rowOf(await dashboard('&phase=PO_APPROVAL'), C._id)[0];
  check('R5 dashboard row: Reviewed & Signed, released-before-review flagged, reviewer + signed PDF link, approval status unchanged',
    dashC?.reviewStatus === 'REVIEWED' && dashC.releasedBeforeReview === true && dashC.reviewedByName === md.name && !!dashC.reviewedPdfUrl && dashC.approvalStatus === 'APPROVED', JSON.stringify(dashC));

  // ───────────────────────── R6: signed once, even concurrently ─────────────────────────
  section('R6  Duplicate / concurrent signing (E)');
  const tokE = await readToken(E._id);
  const burst = await Promise.all(Array.from({ length: 6 }, () => call('MD', 'POST', `${PO}/${E._id}/md-review/sign`, { locationToken: tokE })));
  const wins = burst.filter((x) => x.status === 200).length;
  const losers = burst.filter((x) => x.status === 409).length;
  const Es = await poNow(E._id);
  check('R6 six simultaneous signing requests → exactly one 200, the rest 409', wins === 1 && losers === 5, JSON.stringify(burst.map((x) => x.status)));
  check('R6 one signing event, one MD_REVIEW timeline entry, ONE stored file (losers cleaned up their own)', Es.mdReview.status === 'SIGNED' && Es.activityTimeline.filter((t) => t.action === 'MD_REVIEW').length === 1 && filesFor(E.poNumber).length === 1, JSON.stringify([Es.activityTimeline.map((t) => t.action), filesFor(E.poNumber)]));
  const again = await call('MD', 'POST', `${PO}/${E._id}/md-review/sign`, { locationToken: await readToken(E._id) });
  const Ee = await poNow(E._id);
  check('R6 a later repeat → 409 "already reviewed and signed by … on …", nothing changed', again.status === 409 && /already reviewed and signed/.test(again.message) && String(Ee.mdReview.reviewedAt) === String(Es.mdReview.reviewedAt) && Ee.mdReview.reviewedPdfUrl === Es.mdReview.reviewedPdfUrl, `${again.status} ${again.message}`);
  save('R6-E-md-direct-then-reviewed-signed.pdf', (await pdfOf('MD', E._id)).buf);

  // ───────────────────────── R7: fallback when the MD continues without a location ─────────────────────────
  section('R7  The existing "continue without location" fallback (F)');
  const skip = await call('MD', 'POST', `${PO}/${F._id}/md-review/sign`, { locationSkipped: true });
  const Fs = await poNow(F._id);
  const fi = await inspect((await pdfOf('MD', F._id)).buf);
  check('R7 signs with status SKIPPED, no city invented; the PDF has the stamp + signature but NO location line', skip.status === 200 && Fs.mdReview.signingLocation?.status === 'SKIPPED' && !Fs.mdReview.signingLocation.city && fi.stamp && fi.signerBox && !fi.hasLocationWord, `${skip.status} ${skip.message}`);

  // ───────────────────────── R8: not eligible ─────────────────────────
  section('R8  Ineligible POs cannot be review-signed (history untouched)');
  for (const [label, id] of [['a PO approved before reviews existed', state.legacyApproved], ['a historic AUTOMATIC PO with no review record', state.legacyAuto], ['a Draft', DR._id], ['a released historic PO', state.legacyReleased]]) {
    const x = await call('MD', 'POST', `${PO}/${id}/md-review/sign`, { locationSkipped: true });
    check(`R8 ${label} → 400, nothing written`, x.status === 400 && !(await poNow(id)).mdReview?.status, `${x.status} ${x.message}`);
  }
  const la = await inspect((await pdfOf('MD', state.legacyApproved)).buf);
  check('R8 the historic approved PO still prints exactly as it always did (signed, no location line)', la.stamp && la.signerBox && !la.hasLocationWord);
  const lr = await pdfOf('MD', state.legacyReleased);
  check('R8 the historic released PO still hands back its stored file untouched', sha(lr.buf) === state.legacyBytesSha);
  const missingPo = await call('MD', 'POST', `${PO}/${new mongoose.Types.ObjectId()}/md-review/sign`, { locationSkipped: true });
  check('R8 an unknown PO → 404', missingPo.status === 404, `${missingPo.status}`);

  // ───────────────────────── R9: mandatory approvals keep their own signing ─────────────────────────
  section('R9  New-vendor approval (explicit MD signing) — and no duplicate review afterwards');
  const nvSku = await mkSku('NV');
  const nv = await ok('MD', 'POST', '/vendors', { name: `MR New Vendor ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(nvSku)] });
  ind = await readyIndent('R9', nv._id);
  r = await create('BUYER', ind, nv._id, 'OTHER', 'SUBMIT');
  const nvId = r.data?._id;
  let nvPo = await poNow(nvId);
  check('R9 a new-vendor PO waits for the MD (DRAFT, not queued for review)', nvPo.approvalStatus === 'DRAFT' && !nvPo.mdReview?.status);
  const nvRow = rowOf(await dashboard('&phase=PO_APPROVAL'), nvId)[0];
  check('R9 on the dashboard it is Pending APPROVAL (not Pending Review)', nvRow?.approvalStatus === 'PENDING' && !nvRow.reviewStatus, JSON.stringify([nvRow?.approvalStatus, nvRow?.reviewStatus]));
  const preSign = await call('MD', 'POST', `${PO}/${nvId}/md-review/sign`, { locationSkipped: true });
  check('R9 it cannot be review-signed before it is approved → 400', preSign.status === 400, `${preSign.status} ${preSign.message}`);
  const nvTok = await readToken(nvId);
  const ap = await call('MD', 'POST', `${PO}/${nvId}/approve`, { decision: 'APPROVED', remarks: 'MD reviewed', locationToken: nvTok });
  nvPo = await poNow(nvId);
  check('R9 the MD\'s Approve & Sign still signs it (CAPTURED Mumbai) and creates NO review record', ap.status === 200 && nvPo.approval.signingLocation.status === 'CAPTURED' && nvPo.approval.signingLocation.city === 'Mumbai' && !nvPo.mdReview?.status, `${ap.status} ${ap.message}`);
  const dup = await call('MD', 'POST', `${PO}/${nvId}/md-review/sign`, { locationSkipped: true });
  check('R9 no duplicate MD signing request: a review of an already MD-approved PO → 400', dup.status === 400 && !(await poNow(nvId)).mdReview?.status, `${dup.status} ${dup.message}`);
  const nvRow2 = rowOf(await dashboard('&phase=PO_APPROVAL'), nvId)[0];
  check('R9 its dashboard row carries no review state', nvRow2?.approvalStatus === 'APPROVED' && !nvRow2.reviewStatus);
  await signedLook('R9 the PO the MD approved prints signed with Mumbai', (await pdfOf('BUYER', nvId)).buf);

  section('R10  Existing rate-change approval');
  ind = await readyIndent('R10', V1);
  r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT', {}, { rate: 112.5, rateChangeReason: 'Steel price rise' });
  const rcPoId = r.data?._id;
  check('R10 a changed rate holds the PO back (DRAFT) — not queued for review', (await poNow(rcPoId)).approvalStatus === 'DRAFT' && !(await poNow(rcPoId)).mdReview?.status);
  const RC = (await import('../modules/procurement/rate-change/rateChange.model.js')).default;
  const rq = await RC.findOne({ poId: rcPoId }).lean();
  const dec = await call('MD', 'POST', `/procurement/rate-changes/${rq?._id}/approve`, { remarks: 'ok' });
  let rcPo = await poNow(rcPoId);
  check('R10 MD approves the rate change → 200', dec.status === 200 && (await RC.findById(rq._id).lean()).status === 'APPROVED', `${dec.status} ${dec.message}`);
  if (rcPo.approvalStatus === 'DRAFT') {
    const t2 = await readToken(rcPoId);
    const ap2 = await call('MD', 'POST', `${PO}/${rcPoId}/approve`, { decision: 'APPROVED', remarks: 'MD reviewed', locationToken: t2 });
    rcPo = await poNow(rcPoId);
    check('R10 (the PO waits for the MD) his Approve & Sign signs it, and queues no second review', ap2.status === 200 && rcPo.approval.signingLocation.status === 'CAPTURED' && !rcPo.mdReview?.status, `${ap2.status} ${ap2.message}`);
  } else {
    check('R10 (released by the system) it is a normal automatic approval → queued for review', rcPo.approval.signingLocation.status === 'AUTOMATIC' && rcPo.mdReview?.status === 'PENDING');
  }
  check('R10 a review record exists exactly when the approval was the system\'s (never both signed and queued)', Boolean(rcPo.mdReview?.status) === (rcPo.approval.signingLocation?.status === 'AUTOMATIC'));

  check('R  every geocoder call in the whole run was a deliberate reading taken inside a signing step — none from creation, download or release', geo ? geoHits - hits0 === explicit : true, `${geoHits - hits0} vs ${explicit}`);
  // For the stamp phases: a fresh PO queued for review while the stamp is still present.
  ind = await readyIndent('R11', V1);
  const H = await poNow((await create('BUYER', ind, V1, 'OTHER', 'SUBMIT')).data?._id);
  fs.writeFileSync(STATE, JSON.stringify({ ...state, pendingReview: String(H._id), nv: nvId }, null, 2));
  geo?.close();
};

// ── phase: missing stamp asset ───────────────────────────────────────────────
const stampPhase = async (missing) => {
  await connect();
  await login();
  const geo = await startGeo();
  const { Vendor } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const H = state.pendingReview;
  console.log(`run ${RUN} against ${API} — ${missing ? 'stamp MISSING' : 'stamp RESTORED'}`);
  const tok = async (id) => (await call('MD', 'POST', '/approvals/resolve-location', { latitude: 19.1, longitude: 72.9, accuracy: 20, scope: `PO:${id}` })).data?.token;
  if (missing) {
    section('M1  Official CHECKED image unavailable — unsigned work is not blocked, signing is refused and retryable');
    const ind = await readyIndent('M1', V1);
    const r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT');
    const po = await poNow(r.data?._id);
    const g = await pdfOf('BUYER', po._id);
    check('M1 the doer creates + sends a PO → 201, approved, QUEUED for review; its PDF is generated normally (200, unsigned)',
      r.status === 201 && po.mdReview?.status === 'PENDING' && g.status === 200 && isPdf(g.buf) && !(await inspect(g.buf)).stamp, `${r.status} ${r.message} ${g.status} ${g.message}`);
    const rel = await call('BUYER', 'POST', `${PO}/${po._id}/release`, { sendEmail: false });
    check('M1 releasing a PO that still awaits review works (unsigned needs no stamp) → 200', rel.status === 200, `${rel.status} ${rel.message}`);
    const pre = await call('MD', 'POST', `${PO}/${H}/approval-preview-pdf`, { locationToken: await tok(H) }, { raw: true });
    check('M1 the MD\'s review PDF falls back to the honest unsigned render (withheld), so he can still see the PO', pre.status === 200 && pre.sig === 'withheld' && !(await inspect(pre.buf)).stamp, `${pre.status} ${pre.sig}`);
    const beforeH = await poNow(H);
    const x = await call('MD', 'POST', `${PO}/${H}/md-review/sign`, { locationToken: await tok(H) });
    const afterH = await poNow(H);
    check('M1 Review & Sign with the stamp missing → 503 with the stamp message', x.status === 503 && /stamp/i.test(x.message), `${x.status} ${x.message}`);
    check('M1 …and nothing changed: still PENDING, same record, same timeline, no file stored — the PO\'s operational status is untouched',
      afterH.mdReview.status === 'PENDING' && same(afterH.mdReview, beforeH.mdReview) && afterH.activityTimeline.length === beforeH.activityTimeline.length && afterH.approvalStatus === 'APPROVED' && afterH.poStatus === beforeH.poStatus && filesFor(beforeH.poNumber).length === 0);
    const dash = rowOf(await dashboard('&phase=PO_APPROVAL'), H)[0];
    check('M1 the dashboard still shows it Pending Review (retryable)', dash?.reviewStatus === 'PENDING_REVIEW');
  } else {
    section('M2  Stamp restored — the SAME pending review now signs (retry)');
    const x = await call('MD', 'POST', `${PO}/${H}/md-review/sign`, { locationToken: await tok(H) });
    const po = await poNow(H);
    check('M2 retry → 200, SIGNED, Mumbai', x.status === 200 && po.mdReview.status === 'SIGNED' && po.mdReview.signingLocation.city === 'Mumbai', `${x.status} ${x.message}`);
    const i = await inspect((await pdfOf('BUYER', H)).buf);
    check('M2 its PDF now carries the CHECKED stamp, the MD\'s signature box and Mumbai', i.stamp && i.signerBox && i.location === 'Mumbai');
    check('M2 exactly one reviewed file stored after the failed + successful attempts', filesFor(po.poNumber).length === 1, JSON.stringify(filesFor(po.poNumber)));
  }
  geo?.close();
};

// ── UI prep: queued POs (one per browser scenario) + a new-vendor PO waiting for the MD's approval ──
const prepUi = async () => {
  await connect();
  await login();
  const { Vendor } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const JIN = String((await Vendor.findOne({ code: VENDORS.JIN.code }).lean())._id);
  const manifest = { password: PASSWORD, users: { MD: USERS.MD.email, BUYER: USERS.BUYER.email }, pos: {} };
  const keep = async (key, who, fmt, vendor, mode, { release = false, jsl = false } = {}) => {
    const ind = await readyIndent(`UI ${key}`, vendor, { jsl });
    const r = await create(who, ind, vendor, fmt, mode);
    const po = await poNow(r.data?._id);
    if (release) await call('BUYER', 'POST', `${PO}/${po._id}/release`, { sendEmail: false });
    const fresh = await poNow(po._id);
    manifest.pos[key] = { id: String(fresh._id), poNumber: fresh.poNumber, vendorName: fresh.vendorName, released: fresh.releaseStatus === 'RELEASED', review: fresh.mdReview?.status || null };
  };
  // PO-ready indents for the creation screens (the spec creates these two POs through the form itself).
  const ref = (ind) => ({ indentId: String(ind._id), indentNumber: ind.indentNumber, itemRef: ind.indentNumber.replace(/\/(?=[^/]*$)/, '.1/') });
  manifest.items = { DOER_SEND: ref(await readyIndent('UI DOER_SEND', V1)), MD_DIRECT: ref(await readyIndent('UI MD_DIRECT', V1)) };
  await keep('SIGN_UNRELEASED', 'BUYER', 'OTHER', V1, 'SUBMIT');
  await keep('SIGN_RELEASED', 'BUYER', 'OTHER', V1, 'SUBMIT', { release: true });
  await keep('SIGN_JSL', 'BUYER', 'JSL', JIN, 'SUBMIT', { jsl: true });
  await keep('SIGN_DENIED', 'MD', 'OTHER', V1, 'DIRECT');
  await keep('SIGN_SKIP', 'BUYER', 'OTHER', V1, 'SUBMIT');
  const sku = await mkSku('UINV');
  const nv = await ok('MD', 'POST', '/vendors', { name: `MR UI New Vendor ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(sku)] });
  const r = await create('BUYER', await readyIndent('UI NV', nv._id), nv._id, 'OTHER', 'SUBMIT');
  const po = await poNow(r.data?._id);
  manifest.pos.NEW_VENDOR = { id: String(po._id), draftNumber: po.draftNumber, vendorName: po.vendorName, status: po.approvalStatus };
  const out = path.resolve(HERE, '../../../frontend/e2e/shots/po-md-review-manifest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log(`[prep-ui] ${Object.keys(manifest.pos).join(', ')} → ${out}`);
};

const main = async () => {
  if (MODE === 'seed') await seed();
  else if (MODE === 'prep-ui') await prepUi();
  else if (MODE === 'api') await api();
  else if (MODE === 'stamp-missing') await stampPhase(true);
  else if (MODE === 'stamp-restored') await stampPhase(false);
  else throw new Error(`unknown mode --${MODE}`);
  console.log(`\n${MODE}: ${passes} passed, ${failures} failed`);
  await mongoose.disconnect();
  process.exit(failures ? 1 : 0);
};
if (isEntry(import.meta.url)) main().catch(async (e) => { console.error(e); try { await mongoose.disconnect(); } catch { /* ignore */ } process.exit(2); });
