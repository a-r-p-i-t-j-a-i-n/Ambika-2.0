/**
 * API oracle: creating / sending a PO is NOT an MD signing event.
 *
 *   PO CREATION  = no signing location, no MD signature, no MD stamp.
 *   MD REVIEW / APPROVE & SIGN = MD signature + official CHECKED stamp + the MD's signing city.
 *
 *   node src/scripts/e2ePoSigningFixture.js --seed            seed ambika_e2e_posign (own DB; clears only its own collections)
 *   (start the guarded backend on that DB, geocoder pointed at the stub this script hosts on :5106:)
 *     AWS_ACCESS_KEY_ID= AWS_SECRET_ACCESS_KEY= AWS_S3_BUCKET_NAME= AWS_REGION= BREVO_API_KEY= SMTP_HOST= SMTP_USER= SMTP_PASS= \
 *     GEOCODER_URL=http://127.0.0.1:5106 PORT=5105 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_posign node src/scripts/e2eServer.js
 *   PDFJS_MODULE=<abs path of pdfjs-dist/legacy/build/pdf.mjs> API=http://127.0.0.1:5105/api/v1 node src/scripts/e2ePoSigningFixture.js --api
 *
 * Missing-stamp phases against ONE running backend (as e2eStampFixture):
 *   --seed → --api → hide src/assets/pdf/agl-checked-stamp.png (rename to ".hidden") → restart the backend
 *   → --stamp-missing → rename it back (backend still running) → --stamp-restored
 *
 * What is verified (real HTTP, real PDFs: embedded image streams are hashed against the official CHECKED PNG and
 * the page text is read with pdf.js — not a status flag, not a filename):
 *   A  doer / MD creation paths: Other, JSL, mixed vendors, Draft, Send for Release, MD Save Directly, edit+send —
 *      AUTOMATIC approval, no city, no signatory record, no stamp, no signer, no "Location"; a forged / stale location
 *      token in the body changes nothing; the geocoder stub is called ZERO times.
 *   B  an explicit approver decision (new-vendor PO) still signs: stamp + "Location: Mumbai" (the MD's city) stored
 *      against that event, downloads from elsewhere reprint it without a new geocoder call, the release copy keeps it;
 *      a doer's token can never become the MD's; the rate-change release stays unsigned; historical rows untouched.
 *   C  missing stamp asset: unsigned creation / PDF / release unaffected; a SIGNED PO's PDF / release still refuse (503).
 *
 * SAFETY: pinned to a localhost scratch database behind the shared e2e guard (S3 + email off). No database is dropped.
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

export const DB_NAME = 'ambika_e2e_posign';
export const E2E_URI = `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2ePoSigningFixture.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = (process.env.API || 'http://127.0.0.1:5105/api/v1').replace(/\/+$/, '');
const ORIGIN = new URL(API).origin;
const OUT = process.env.POSIGN_OUT || path.resolve(HERE, '../../../../po-signing-verification-2026-12-20/pdf');
const STATE = path.resolve(HERE, '../../uploads/.posign-state.json');
const PASSWORD = 'E2e@12345';
const RUN = Date.now().toString(36);
const MODE = (process.argv.find((a) => a.startsWith('--')) || '--api').slice(2);
const ASSETS = path.resolve(HERE, '../assets/pdf');
const readAsset = (name) => { const f = path.join(ASSETS, name); return fs.readFileSync(fs.existsSync(f) ? f : `${f}.hidden`); };
const CHECKED_PNG = readAsset('agl-checked-stamp.png');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const USERS = {
  MD:    { email: 'posign-md@test.local',    name: 'Gaurav Rawatt',   role: 'MD', roles: ['MD'],      mobile: '9000000301' },
  BUYER: { email: 'posign-buyer@test.local', name: 'Doer In Bhopal',  role: 'EA', roles: ['PLANNER'], mobile: '9000000302' },
};
const VENDORS = {
  V1:  { code: 'PS-V1',  name: 'PS Existing Vendor One' },
  V2:  { code: 'PS-V2',  name: 'PS Existing Vendor Two' },
  JIN: { code: 'PS-JIN', name: 'Jindal Stainless Ltd' },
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
  srv.listen(5106, '127.0.0.1', () => resolve(srv));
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
  const code = `PS-${RUN}-${label}`.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 50);
  return SKU.findOneAndUpdate({ code }, { $setOnInsert: { code, name: `PS item ${label} ${RUN}`, unit: 'PCS', itemType: 'CONSUMABLE' } }, { upsert: true, new: true }).lean();
};
const row = (s, rate = 100) => ({ skuId: s._id, skuCode: s.code, productName: s.name, unit: 'Pcs', rate, gstRate: 18 });
/** A PO-ready indent (quotation not required) whose item is fixed to `vendorId`, which carries the SKU at ₹100/Pcs. */
const readyIndent = async (label, vendorId, { jsl = false } = {}) => {
  const { Vendor, Indent } = await models();
  const s = await mkSku(label);
  await Vendor.updateOne({ _id: vendorId, 'products.skuId': { $ne: s._id } }, { $push: { products: row(s) } });
  seq += 1;
  const ind = await ok('MD', 'POST', '/procurement/indents', {
    department: 'Stores', remarks: `po-signing e2e ${RUN} ${label}`,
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
  const dir = path.resolve(process.cwd(), 'uploads', 'purchase-orders');
  fs.mkdirSync(dir, { recursive: true });
  const legacyBytes = Buffer.from('%PDF-1.3\n% historical stored copy — must never be regenerated\n%%EOF\n');
  fs.writeFileSync(path.join(dir, 'posign-legacy-released.pdf'), legacyBytes);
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
    poPdfUrl: `${ORIGIN}/uploads/purchase-orders/posign-legacy-released.pdf`, poPdfFileName: 'AGL-PO-PS-REL.pdf',
  });
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ legacyApproved: String(legacyApproved._id), legacyReleased: String(legacyReleased._id), legacyBytesSha: sha(legacyBytes) }, null, 2));
  console.log(`[posign] seeded ${E2E_URI} — users ${Object.values(USERS).map((x) => x.email).join(', ')} / ${PASSWORD}`);
};

// ── phase A/B: stamp present ─────────────────────────────────────────────────
const api = async () => {
  await connect();
  await login();
  const geo = await startGeo();
  const { Vendor, User, PO: POModel } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const V2 = String((await Vendor.findOne({ code: VENDORS.V2.code }).lean())._id);
  const JIN = String((await Vendor.findOne({ code: VENDORS.JIN.code }).lean())._id);
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const md = await User.findOne({ email: USERS.MD.email }).lean();
  console.log(`run ${RUN} against ${API}  (geocoder stub ${geo ? 'on :5106' : 'OFF'})`);
  const hits0 = geoHits;

  const autoUnsigned = async (label, po, pdfBuf) => {
    const a = po.approval || {};
    check(`${label}: APPROVED by the system — signing status AUTOMATIC, no city, no signatory record`,
      po.approvalStatus === 'APPROVED' && !!po.poNumber && a.signingLocation?.status === 'AUTOMATIC' && !a.signingLocation?.city && !a.signatory?.recordedAt,
      JSON.stringify({ s: po.approvalStatus, n: po.poNumber, loc: a.signingLocation, sig: a.signatory }));
    const i = await inspect(pdfBuf);
    check(`${label}: PDF is the regular PO — no CHECKED stamp, no signer box, no "Location", placeholder + "Authorized Signatory" kept`,
      isPdf(pdfBuf) && !i.stamp && !i.signerBox && !i.hasLocationWord && i.placeholder && i.authorized, JSON.stringify({ ...i, text: i.text.slice(0, 80) }));
    check(`${label}: PDF carries the final PO number, the vendor and the total`, i.compact.includes(po.poNumber.replace(/\s+/g, '')) && i.compact.includes(po.vendorName.replace(/\s+/g, '')) && /TOTALAMOUNT|GrandTotal/i.test(i.compact), i.text.slice(-200));
    return i;
  };

  // ───────────────────────── A: creation paths ─────────────────────────
  section('A1  Doer creates an OTHER PO and sends it (Send for PO Release)');
  const forged = { locationToken: 'forged.token', locationSkipped: true, locationScope: 'PO:new', signingLocation: { status: 'CAPTURED', city: 'Bhopal' } };
  let ind = await readyIndent('A1', V1);
  let r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT', forged);
  check('A1 create+send with forged/stale location fields in the body → 201 (nothing location-related is read)', r.status === 201, `${r.status} ${r.message}`);
  let po = await poNow(r.data?._id);
  let g = await pdfOf('BUYER', po._id);
  await autoUnsigned('A1 doer OTHER PO', po, g.buf);
  save('A1-other-doer-unsigned.pdf', g.buf);
  check('A1 the doer\'s city can never be stored (no "Bhopal" in the stored signing record)', !JSON.stringify(po.approval.signingLocation).includes('Bhopal'), JSON.stringify(po.approval.signingLocation));

  section('A2  Doer creates a JSL PO');
  ind = await readyIndent('A2', JIN, { jsl: true });
  r = await create('BUYER', ind, JIN, 'JSL', 'SUBMIT');
  po = await poNow(r.data?._id);
  check('A2 JSL PO created + sent → 201', r.status === 201 && po?.poFormatType === 'JSL', `${r.status} ${r.message}`);
  g = await pdfOf('BUYER', po._id);
  await autoUnsigned('A2 doer JSL PO', po, g.buf);
  save('A2-jsl-doer-unsigned.pdf', g.buf);

  section('A3  Mixed vendors — one PO per vendor, each created and sent');
  const mixA = await readyIndent('A3a', V1);
  const mixB = await readyIndent('A3b', V2);
  const rA = await create('BUYER', mixA, V1, 'OTHER', 'SUBMIT');
  const rB = await create('BUYER', mixB, V2, 'OTHER', 'SUBMIT');
  for (const [lbl, rr] of [['vendor 1', rA], ['vendor 2', rB]]) {
    const p = await poNow(rr.data?._id);
    const pg = await pdfOf('BUYER', p._id);
    await autoUnsigned(`A3 mixed-vendor PO (${lbl})`, p, pg.buf);
  }
  check('A3 the two POs are different vendors with consecutive normal numbering', rA.status === 201 && rB.status === 201 && rA.data.vendorName !== rB.data.vendorName
    && /^AGL\/PO-/.test((await poNow(rA.data._id)).poNumber) && /^AGL\/PO-/.test((await poNow(rB.data._id)).poNumber));

  section('A4  MD creates a PO without explicitly signing (Send / Save Directly / Draft / edit+send / send later)');
  ind = await readyIndent('A4a', V1);
  const mdTok = await mintToken(USERS.MD.email, 'PO:new', 'Bhopal'); // a VALID MD token — an old client would have sent it
  r = await create('MD', ind, V1, 'OTHER', 'SUBMIT', { locationToken: mdTok });
  po = await poNow(r.data?._id);
  g = await pdfOf('MD', po._id);
  await autoUnsigned('A4 MD Send for PO Release (valid MD token in the body is ignored)', po, g.buf);
  ind = await readyIndent('A4b', V1);
  r = await create('MD', ind, V1, 'OTHER', 'DIRECT', { locationToken: await mintToken(USERS.MD.email, 'PO:new', 'Bhopal') });
  po = await poNow(r.data?._id);
  g = await pdfOf('MD', po._id);
  check('A4 MD Save Directly → 201, APPROVED with its final PO number', r.status === 201 && po.approvalStatus === 'APPROVED' && !!po.poNumber && po.approval?.remarks === 'Saved directly by the MD — no separate approval step', `${r.status} ${r.message}`);
  await autoUnsigned('A4 MD Save Directly (valid MD token ignored)', po, g.buf);
  save('A4-md-direct-unsigned.pdf', g.buf);
  ind = await readyIndent('A4c', V1);
  r = await create('MD', ind, V1, 'OTHER', 'DIRECT');
  po = await poNow(r.data?._id);
  await autoUnsigned('A4 MD Save Directly (no location sent, new client)', po, (await pdfOf('MD', po._id)).buf);

  section('A5  Draft, edit + send, send a saved draft later');
  ind = await readyIndent('A5a', V1);
  r = await create('BUYER', ind, V1, 'OTHER', 'DRAFT');
  po = await poNow(r.data?._id);
  g = await pdfOf('BUYER', po._id);
  const gi = await inspect(g.buf);
  check('A5 Save as Draft → DRAFT, no approval record, no signing data', po.approvalStatus === 'DRAFT' && !po.poNumber && !po.approval?.signingLocation && !po.approval?.signatory?.recordedAt, JSON.stringify(po.approval));
  check('A5 draft PDF generated normally (placeholder, no stamp / signer / location)', isPdf(g.buf) && !gi.stamp && !gi.signerBox && !gi.hasLocationWord, JSON.stringify({ ...gi, text: '' }));
  const sendLater = await call('BUYER', 'POST', `${PO}/${po._id}/submit`, {});
  po = await poNow(po._id);
  check('A5 Send for PO Release of a saved draft (empty body) → approved, AUTOMATIC, no city', sendLater.status === 200 && po.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval?.signingLocation?.city, `${sendLater.status} ${sendLater.message} ${JSON.stringify(po.approval?.signingLocation)}`);
  ind = await readyIndent('A5b', V1);
  r = await create('MD', ind, V1, 'OTHER', 'DRAFT');
  po = await poNow(r.data?._id);
  const mdSend = await call('MD', 'POST', `${PO}/${po._id}/submit`, { locationToken: await mintToken(USERS.MD.email, `PO:${po._id}`, 'Bhopal') });
  po = await poNow(po._id);
  check('A5 MD sends a saved draft (even with a valid MD token) → AUTOMATIC, no city, no signatory', mdSend.status === 200 && po.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city && !po.approval.signatory?.recordedAt, `${mdSend.status} ${mdSend.message}`);
  ind = await readyIndent('A5c', V1);
  r = await create('BUYER', ind, V1, 'OTHER', 'DRAFT');
  const edit = await call('BUYER', 'PATCH', `${PO}/${r.data._id}`, { remarks: 'edited', submit: true, locationToken: 'x.y' });
  po = await poNow(r.data._id);
  check('A5 edit + send (PATCH submit:true, stale token field) → approved AUTOMATIC', edit.status === 200 && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city, `${edit.status} ${edit.message}`);

  section('A6  Release of an unsigned PO — stored copy, bulk release, review PDF');
  const relPo = await poNow(rA.data._id);
  const rel = await call('BUYER', 'POST', `${PO}/${relPo._id}/release`, { sendEmail: false });
  const released = await poNow(relPo._id);
  check('A6 release → 200 (no stamp needed for an unsigned PO), follow-up opens', rel.status === 200 && released.releaseStatus === 'RELEASED' && released.followUpStatus === 'PENDING', `${rel.status} ${rel.message}`);
  const relPdf = await fetchUrl(released.poPdfUrl);
  const ri = await inspect(relPdf);
  check('A6 the release copy (the file the vendor / e-mail gets) is unsigned', !ri.stamp && !ri.signerBox && !ri.hasLocationWord && ri.placeholder, JSON.stringify({ ...ri, text: '' }));
  save('A6-release-copy-unsigned.pdf', relPdf);
  const dl = await pdfOf('MD', relPo._id);
  check('A6 a later download hands back the stored release copy byte-for-byte', dl.url === released.poPdfUrl && dl.buf.equals(relPdf));
  const bulk = await call('BUYER', 'POST', `${PO}/bulk-release`, { poIds: [rB.data._id] });
  check('A6 bulk release of an unsigned PO → released', bulk.status === 200 && bulk.data?.released === 1 && bulk.data?.failedCount === 0, `${bulk.status} ${bulk.message} ${JSON.stringify(bulk.data?.failed)}`);
  // (the MD now gets a signed REVIEW preview of an approved PO that awaits his Review & Sign — e2ePoMdReviewFixture.js; anyone else gets the unsigned one)
  const prv = await call('BUYER', 'POST', `${PO}/${(await poNow(rA.data._id))._id}/approval-preview-pdf`, {}, { raw: true });
  const pvi = await inspect(prv.buf);
  check('A6 the review PDF of an already-approved unsigned PO is not signed either (header "withheld")', prv.status === 200 && prv.sig === 'withheld' && !pvi.stamp && !pvi.signerBox, `${prv.status} ${prv.sig}`);

  check('A  ZERO reverse-geocoding calls for every creation / send / release above', geo ? geoHits === hits0 : true, `${geoHits - hits0} hit(s)`);

  // ───────────────────────── B: the MD's explicit signing ─────────────────────────
  section('B1  A new-vendor PO is NOT auto-approved — it waits for the MD (no signature before that)');
  const nvSku = await mkSku('NV');
  const nv = await ok('MD', 'POST', '/vendors', { name: `PS New Vendor ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(nvSku)] });
  ind = await readyIndent('B1', nv._id);
  r = await create('BUYER', ind, nv._id, 'OTHER', 'SUBMIT');
  const nvId = r.data?._id;
  po = await poNow(nvId);
  check('B1 new-vendor PO sent by the doer stays DRAFT (awaiting the MD) — nothing signed', r.status === 201 && po.approvalStatus === 'DRAFT' && !po.approval?.signingLocation && !po.approval?.signatory?.recordedAt, `${r.status} ${r.message}`);
  g = await pdfOf('BUYER', nvId);
  let i = await inspect(g.buf);
  check('B1 its PDF before the MD signs is unsigned', !i.stamp && !i.signerBox && !i.hasLocationWord, '');

  section('B2  The MD reviews it from Mumbai — review PDF, then Approve & Sign');
  const hitsB = geoHits;
  let explicitReadings = 1; // the MD's own, deliberate readings taken inside a signing step
  const loc = await call('MD', 'POST', '/approvals/resolve-location', { latitude: 19.1, longitude: 72.9, accuracy: 20, scope: `PO:${nvId}` });
  check('B2 the MD\'s own device reading resolves through the real geocoder path (stub answers "Mumbai")', loc.status === 200 && loc.data?.city === 'Mumbai' && !!loc.data?.token, `${loc.status} ${loc.message}`);
  check('B2 that is the ONLY geocoder call so far in this phase', geo ? geoHits === hitsB + 1 : true, `${geoHits - hitsB}`);
  const token = loc.data?.token;
  const rev = await call('MD', 'POST', `${PO}/${nvId}/approval-preview-pdf`, { locationToken: token }, { raw: true });
  const rvi = await inspect(rev.buf);
  check('B2 the approver\'s review PDF shows the signature box, CHECKED stamp and "Location: Mumbai" (header applied)', rev.sig === 'applied' && rvi.stamp && rvi.signerBox && rvi.location === 'Mumbai', JSON.stringify({ ...rvi, text: '' }));
  save('B2-md-review-preview-signed.pdf', rev.buf);
  // A token the DOER took can never be the MD's signing location.
  const buyerTok = await mintToken(USERS.BUYER.email, `PO:${nvId}`, 'Bhopal');
  const bad = await call('MD', 'POST', `${PO}/${nvId}/approve`, { decision: 'APPROVED', locationToken: buyerTok });
  check('B2 the doer\'s token (taken at the doer\'s device) is refused for the MD\'s approval (400, bound to its user)', bad.status === 400 && /location/i.test(bad.message) && (await poNow(nvId)).approvalStatus === 'DRAFT', `${bad.status} ${bad.message}`);
  const ap = await call('MD', 'POST', `${PO}/${nvId}/approve`, { decision: 'APPROVED', remarks: 'MD reviewed', locationToken: token });
  po = await poNow(nvId);
  check('B2 MD Approve & Sign → 200, APPROVED with its final number', ap.status === 200 && po.approvalStatus === 'APPROVED' && !!po.poNumber, `${ap.status} ${ap.message}`);
  check('B2 the signing event stores the MD\'s city (Mumbai, CAPTURED) + the signatory image versions', po.approval?.signingLocation?.status === 'CAPTURED' && po.approval.signingLocation.city === 'Mumbai' && !!po.approval.signatory?.recordedAt && String(po.approval.decidedById) === String(md._id), JSON.stringify(po.approval));
  const signedStamp = await pdfOf('MD', nvId);
  i = await inspect(signedStamp.buf);
  check('B2 the signed PDF: CHECKED stamp + signature box + "Location: Mumbai" under Authorized Signatory', i.stamp && i.signerBox && i.location === 'Mumbai' && i.authorized && !i.placeholder, JSON.stringify({ ...i, text: '' }));
  save('B2-md-signed-mumbai.pdf', signedStamp.buf);

  section('B3  Another user downloads the signed PO (from Bhopal)');
  const hitsC = geoHits;
  const other = await pdfOf('BUYER', nvId);
  const oi = await inspect(other.buf);
  check('B3 same stamp, same signature, same location (Mumbai) — nothing re-captured', oi.stamp && oi.signerBox && oi.location === 'Mumbai' && !/Location:\s*Bhopal/.test(oi.text), JSON.stringify({ ...oi, text: '' }));
  check('B3 no new geocoder request and the stored location is unchanged', (geo ? geoHits === hitsC : true) && (await poNow(nvId)).approval.signingLocation.city === 'Mumbai');
  const rel2 = await call('MD', 'POST', `${PO}/${nvId}/release`, { sendEmail: false });
  const rp = await poNow(nvId);
  const relSigned = await fetchUrl(rp.poPdfUrl);
  const rsi = await inspect(relSigned);
  check('B3 release of the SIGNED PO → 200, the release copy keeps stamp + signature + Mumbai', rel2.status === 200 && rsi.stamp && rsi.signerBox && rsi.location === 'Mumbai', `${rel2.status} ${rel2.message}`);
  save('B3-release-copy-signed.pdf', relSigned);
  const dl2 = await pdfOf('BUYER', nvId);
  check('B3 download after release = the stored signed copy, byte-identical', dl2.buf.equals(relSigned));

  section('B4  Existing rate-change approval: the PO then goes on by itself — still not an MD signing');
  ind = await readyIndent('B4', V1);
  r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT', {}, { rate: 112.5, rateChangeReason: 'Steel price rise' });
  const rcPoId = r.data?._id;
  po = await poNow(rcPoId);
  check('B4 a changed rate holds the PO back (DRAFT) and raises a rate-change request', r.status === 201 && po.approvalStatus === 'DRAFT', `${r.status} ${r.message}`);
  const RC = (await import('../modules/procurement/rate-change/rateChange.model.js')).default;
  const rq = await RC.findOne({ poId: rcPoId }).lean();
  const dec = await call('MD', 'POST', `/procurement/rate-changes/${rq?._id}/approve`, { remarks: 'ok' });
  po = await poNow(rcPoId);
  check('B4 MD approves the rate change → 200, request APPROVED', dec.status === 200 && (await RC.findById(rq._id).lean()).status === 'APPROVED', `${dec.status} ${dec.message}`);
  if (po.approvalStatus === 'APPROVED') {
    // The rate-change controller's automatic release went through: a system approval, not a signing.
    g = await pdfOf('BUYER', rcPoId);
    await autoUnsigned('B4 PO released automatically after the rate change', po, g.buf);
  } else {
    // (Observed on the unmodified code too: rateChange.controller passes an ObjectId to approveForRelease, which mistakes
    // it for a PO document, so the PO keeps waiting for the MD's own approval.) Until the MD decides it, nothing is signed.
    console.log('  (note) the PO is still awaiting the MD after the rate change was approved — the explicit approval path:');
    g = await pdfOf('BUYER', rcPoId);
    const wi = await inspect(g.buf);
    check('B4 while it waits for the MD, its PDF is unsigned', !wi.stamp && !wi.signerBox && !wi.hasLocationWord, '');
    explicitReadings += 1;
    const t2 = (await call('MD', 'POST', '/approvals/resolve-location', { latitude: 19.1, longitude: 72.9, accuracy: 20, scope: `PO:${rcPoId}` })).data?.token;
    const ap2 = await call('MD', 'POST', `${PO}/${rcPoId}/approve`, { decision: 'APPROVED', remarks: 'MD reviewed', locationToken: t2 });
    const p2 = await poNow(rcPoId);
    const si = await inspect((await pdfOf('BUYER', rcPoId)).buf);
    check('B4 the MD\'s Approve & Sign signs it: CAPTURED Mumbai, stamp + signature box + Location: Mumbai', ap2.status === 200 && p2.approval?.signingLocation?.status === 'CAPTURED' && si.stamp && si.signerBox && si.location === 'Mumbai', `${ap2.status} ${ap2.message}`);
  }

  section('B5  Historical records are never reinterpreted');
  const la = await pdfOf('MD', state.legacyApproved);
  const lai = await inspect(la.buf);
  check('B5 a PO approved before signing locations existed (no signing status) still prints signed, with no location line', lai.stamp && lai.signerBox && !lai.hasLocationWord, JSON.stringify({ ...lai, text: '' }));
  const lr = await pdfOf('MD', state.legacyReleased);
  check('B5 a historical released PO hands back its stored file untouched', lr.buf.length > 0 && sha(lr.buf) === state.legacyBytesSha);

  check('B  every geocoder call in the whole run was an MD\'s explicit signing reading — none came from a creation', geo ? geoHits - hits0 === explicitReadings : true, `${geoHits - hits0} vs ${explicitReadings}`);
  fs.writeFileSync(STATE, JSON.stringify({ ...state, nv: nvId }, null, 2));
  geo?.close();
};

// ── phase C: missing stamp asset ─────────────────────────────────────────────
const stampPhase = async (missing) => {
  await connect();
  await login();
  const { Vendor } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const tag = missing ? 'stamp MISSING' : 'stamp RESTORED';
  console.log(`run ${RUN} against ${API} — ${tag}`);
  if (missing) {
    section('C1  Official CHECKED image unavailable — unsigned PO work is not blocked');
    const ind = await readyIndent('C1', V1);
    const r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT');
    const po = await poNow(r.data?._id);
    check('C1 doer creates + sends a PO → 201, APPROVED (AUTOMATIC)', r.status === 201 && po.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC', `${r.status} ${r.message}`);
    const g = await pdfOf('BUYER', po._id);
    check('C1 the PO PDF is generated normally (200, unsigned placeholder) — no 503', g.status === 200 && isPdf(g.buf) && !(await inspect(g.buf)).stamp, `${g.status} ${g.message}`);
    const rel = await call('BUYER', 'POST', `${PO}/${po._id}/release`, { sendEmail: false });
    check('C1 releasing it works → 200', rel.status === 200, `${rel.status} ${rel.message}`);
    const ind2 = await readyIndent('C1b', V1);
    const r2 = await create('MD', ind2, V1, 'OTHER', 'DIRECT');
    const d2 = await poNow(r2.data?._id);
    check('C1 MD Save Directly → 201 APPROVED; bulk release works', r2.status === 201 && d2.approvalStatus === 'APPROVED'
      && (await call('MD', 'POST', `${PO}/bulk-release`, { poIds: [d2._id] })).data?.released === 1);

    section('C2  …but a PO an approver SIGNED still needs its stamp (protection kept)');
    const nvSku = await mkSku('C2');
    const nv = await ok('MD', 'POST', '/vendors', { name: `PS New Vendor C ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(nvSku)] });
    const ind3 = await readyIndent('C2', nv._id);
    const r3 = await create('BUYER', ind3, nv._id, 'OTHER', 'SUBMIT');
    const id3 = r3.data?._id;
    const rev = await call('MD', 'POST', `${PO}/${id3}/approval-preview-pdf`, {}, { raw: true });
    check('C2 the approver\'s review PDF falls back to the honest unsigned render (withheld) so approval still works', rev.status === 200 && rev.sig === 'withheld', `${rev.status} ${rev.sig}`);
    const ap = await call('MD', 'POST', `${PO}/${id3}/approve`, { decision: 'APPROVED', remarks: 'approve without stamp' });
    check('C2 the MD\'s approval itself still succeeds', ap.status === 200 && (await poNow(id3)).approvalStatus === 'APPROVED', `${ap.status} ${ap.message}`);
    const gp = await call('MD', 'POST', `${PO}/${id3}/pdf`);
    check('C2 generating the SIGNED PO\'s PDF → 503 with the stamp message', gp.status === 503 && /stamp/i.test(gp.message), `${gp.status} ${gp.message}`);
    const rl = await call('MD', 'POST', `${PO}/${id3}/release`, { sendEmail: false });
    check('C2 releasing the SIGNED PO → 503; it stays unreleased', rl.status === 503 && (await poNow(id3)).releaseStatus !== 'RELEASED', `${rl.status} ${rl.message}`);
    fs.writeFileSync(STATE, JSON.stringify({ ...state, pendingSigned: id3 }, null, 2));
  } else {
    section('C3  Stamp restored — the held signed PO now releases, with its stamp, on the same server');
    const id3 = state.pendingSigned;
    const g = await pdfOf('MD', id3);
    const i = await inspect(g.buf);
    check('C3 the signed PO\'s PDF generates again (200) with the CHECKED stamp and the MD\'s signature box', g.status === 200 && i.stamp && i.signerBox, `${g.status} ${g.message}`);
    const rl = await call('MD', 'POST', `${PO}/${id3}/release`, { sendEmail: false });
    check('C3 release → 200', rl.status === 200, `${rl.status} ${rl.message}`);
    const ind = await readyIndent('C3', V1);
    const r = await create('BUYER', ind, V1, 'OTHER', 'SUBMIT');
    const po = await poNow(r.data?._id);
    const pg = await pdfOf('BUYER', po._id);
    check('C3 an unsigned PO stays unsigned even with the stamp present (approved ≠ signed)', po.approval?.signingLocation?.status === 'AUTOMATIC' && !(await inspect(pg.buf)).stamp);
  }
};

// ── UI prep: PO-ready indents (one per browser scenario) + one new-vendor PO waiting for the MD ──
// Writes frontend/e2e/shots/po-signing-manifest.json (git-ignored). Re-runnable (fresh indents each time).
const prepUi = async () => {
  await connect();
  await login();
  const { Vendor } = await models();
  const V1 = String((await Vendor.findOne({ code: VENDORS.V1.code }).lean())._id);
  const V2 = String((await Vendor.findOne({ code: VENDORS.V2.code }).lean())._id);
  const ref = (ind) => ({ indentId: String(ind._id), indentNumber: ind.indentNumber, itemRef: ind.indentNumber.replace(/\/(?=[^/]*$)/, '.1/') });
  const manifest = { password: PASSWORD, users: { MD: USERS.MD.email, BUYER: USERS.BUYER.email }, items: {} };
  for (const [key, vendor] of [['MD_DIRECT', V1], ['MD_SEND', V1], ['BUYER_SEND', V1], ['BUYER_DRAFT', V1], ['MD_DRAFT_SEND', V1], ['MIXED_A', V1], ['MIXED_B', V2], ['SPARE', V1]]) {
    manifest.items[key] = ref(await readyIndent(`UI ${key}`, vendor));
  }
  // An MD-approval PO: a NEW vendor's PO waits for the MD's own decision (the explicit signing event).
  const sku = await mkSku('UINV');
  const nv = await ok('MD', 'POST', '/vendors', { name: `PS UI New Vendor ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(sku)] });
  const nvInd = await readyIndent('UI NV', nv._id);
  const r = await create('BUYER', nvInd, nv._id, 'OTHER', 'SUBMIT');
  const po = await poNow(r.data?._id);
  manifest.pendingPo = { id: String(po._id), draftNumber: po.draftNumber, vendorName: po.vendorName, status: po.approvalStatus };
  // …and a second one, for the MD Approval screen's "Review & Approve" path.
  const sku2 = await mkSku('UINV2');
  const nv2 = await ok('MD', 'POST', '/vendors', { name: `PS UI New Vendor B ${RUN}`, isActive: true, creditPeriodDays: 15, products: [row(sku2)] });
  const r2 = await create('BUYER', await readyIndent('UI NV2', nv2._id), nv2._id, 'OTHER', 'SUBMIT');
  const po2 = await poNow(r2.data?._id);
  manifest.pendingPo2 = { id: String(po2._id), draftNumber: po2.draftNumber, vendorName: po2.vendorName, status: po2.approvalStatus };
  const out = path.resolve(HERE, '../../../frontend/e2e/shots/po-signing-manifest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log(`[prep-ui] ${Object.values(manifest.items).map((x) => x.itemRef).join(', ')} + pending PO ${po.draftNumber} → ${out}`);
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
