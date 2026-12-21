/**
 * Fixture + API oracle for the MD Approval dashboard redesign — phase-wise
 * KPI counts, filters / pagination, and the default MD signature & stamp.
 *
 *   node src/scripts/e2eMdDashboardFixture.js --seed   seed ambika_e2e_mddash (own DB; clears only its own collections)
 *   node src/scripts/e2eMdDashboardFixture.js --api    against a running e2eServer on that DB (API env, default :5091)
 *
 * Order: --seed (backend stopped), start the guarded backend (e2eServer.js) on
 * this DB, run --api. The browser probe (frontend/e2e/shots/mdDashboard.probe.mjs)
 * runs after --api.
 *
 * Every expected count is computed HERE from the raw collections with plain
 * queries — never with the app's own classification code — so the oracle
 * checks the server rather than repeating it.
 *
 * SAFETY: assertE2ESafe runs before anything connects — localhost, a DB whose
 * name contains "e2e", S3 and email off. It never reads MONGO_URI. No database
 * is dropped (collections of this one DB are emptied with deleteMany).
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

export const E2E_URI = 'mongodb://127.0.0.1:27017/ambika_e2e_mddash';
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2eMdDashboardFixture.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST = path.resolve(HERE, '../../../frontend/e2e/shots/md-dashboard-manifest.json');
const API = (process.env.API || 'http://127.0.0.1:5091/api/v1').replace(/\/+$/, '');
const PASSWORD = 'E2e@12345';
const USERS = {
  md: { email: 'mddash-md@test.local', name: 'Gaurav Rawatt', role: 'MD', roles: ['MD'], mobile: '9000000181' },
  accounts: { email: 'mddash-accounts@test.local', name: 'Accounts Clerk', role: 'Accountant', roles: ['FINANCE'], mobile: '9000000182' },
  settings: { email: 'mddash-settings@test.local', name: 'Settings Admin', role: 'Accountant', roles: ['FINANCE'], permissionGrants: ['settings.edit'], mobile: '9000000183' },
};

const MODE = (process.argv.find((a) => a.startsWith('--')) || '--seed').slice(2);
const results = [];
const check = (name, pass, detail = '') => {
  results.push(!!pass);
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`);
};
const section = (t) => console.log(`\n── ${t} ──`);

// Solid-colour RGB PNG (no alpha → exactly one /Subtype /Image per embed).
export const solidPng = (w, h, [r, g, b]) => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(w * 3 + 1);
  for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== 'ambika_e2e_mddash') throw new Error('Connected to an unexpected database — aborting.');
};

const daysAgo = (n) => new Date(Date.now() - n * 86400000);

const seed = async () => {
  await connect();
  const db = mongoose.connection.db;
  // Empty this scratch DB's collections (no dropDatabase — see the mongod drop-pending log issue).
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

  const sku = { skuId: new mongoose.Types.ObjectId(), skuCode: 'E2E-MDD-ITEM', itemName: 'E2E MDD Item', unit: 'PCS' };
  const mkPo = (tag, vendorName, extra) => VendorPurchaseOrder.create({
    draftNumber: `DRAFT-MDD-${tag}`, vendorId: new mongoose.Types.ObjectId(), vendorName,
    indentId: new mongoose.Types.ObjectId(), poFormatType: 'OTHER', poDate: daysAgo(2),
    items: [{ ...sku, quantity: 3, rate: 2100, gstRate: 18, taxableAmount: 6300, taxAmount: 1134, totalAmount: 7434, receivedQty: 0, pendingQty: 3 }],
    totalTaxableValue: 6300, totalGSTAmount: 1134, grandTotal: 7434, createdBy: u.accounts._id, ...extra,
  });
  const decided = (by) => ({ decidedBy: by.name, decidedById: by._id, decidedAt: daysAgo(1), remarks: 'E2E' });
  const po = {
    pending: await mkPo('A', 'E2E Avani Products', { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED', submittedAt: daysAgo(1), submittedBy: u.accounts.name, submittedById: u.accounts._id }),
    pendingNew: await mkPo('B', 'E2E Beta Metals', { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'SUBMITTED', submittedAt: daysAgo(1), newVendorApproval: { isRequired: true, reason: 'E2E new vendor' } }),
    workingCopy: await mkPo('C', 'E2E Avani Products', { approvalStatus: 'DRAFT', poStatus: 'DRAFT', submissionStatus: 'NOT_SUBMITTED' }),
    released: await mkPo('D', 'E2E Avani Products', { poNumber: 'AGL/PO-MDD-D/26-27', approvalStatus: 'APPROVED', poStatus: 'RELEASED_TO_VENDOR', approval: decided(u.md) }),
    received: await mkPo('E', 'E2E Gamma Supplies', { poNumber: 'AGL/PO-MDD-E/26-27', approvalStatus: 'APPROVED', poStatus: 'FULLY_RECEIVED', approval: decided(u.md) }),
    rejected: await mkPo('F', 'E2E Beta Metals', { approvalStatus: 'REJECTED', poStatus: 'DRAFT', approval: decided(u.md) }),
    cancelledDraft: await mkPo('G', 'E2E Gamma Supplies', { approvalStatus: 'DRAFT', poStatus: 'CANCELLED', submissionStatus: 'SUBMITTED' }),
  };

  const inv = (n, invoiceStatus, vendorName, extra = {}) => ({
    invoiceNumber: `INV-MDD-${n}`, invoiceStatus, vendorName, invoiceAmount: 1000 * n, netPayableAmount: 1000 * n,
    invoiceDate: daysAgo(3), createdBy: u.accounts._id, isDeleted: false, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    poId: po.released._id, qcId: new mongoose.Types.ObjectId(), grnId: new mongoose.Types.ObjectId(),
    activityTimeline: [], items: [], ...extra,
  });
  const invRes = await db.collection('vendorinvoices').insertMany([
    inv(1, 'RECEIVED', 'E2E Avani Products', { invoiceDocument: { fileName: 'i.pdf', fileUrl: 'http://127.0.0.1/x.pdf', fileType: 'application/pdf' } }),
    inv(2, 'DRAFT', 'E2E Beta Metals'),
    inv(3, 'PAYMENT_PENDING', 'E2E Gamma Supplies', { approvedBy: u.md.name, approvedAt: daysAgo(1) }),
    inv(4, 'PAYMENT_COMPLETED', 'E2E Avani Products', { approvedBy: u.md.name, approvedAt: daysAgo(2) }),
    inv(5, 'REJECTED', 'E2E Beta Metals', { rejectedBy: u.md.name, rejectedAt: daysAgo(1) }),
  ]);

  const rc = (n, status, extra = {}) => ({
    requestNumber: `RC-MDD-${n}`, status, changeType: 'RATE', vendorId: new mongoose.Types.ObjectId(), vendorName: 'E2E Avani Products',
    itemName: 'E2E MDD Item', unit: 'PCS', requestedRate: 2100, quantity: 3, poId: po.pending._id, poLineId: new mongoose.Types.ObjectId(),
    poRef: po.pending.draftNumber, reason: 'E2E', requestedByName: u.accounts.name, requestedAt: daysAgo(2), createdAt: daysAgo(2), updatedAt: daysAgo(2), ...extra,
  });
  await db.collection('ratechangerequests').insertMany([
    rc(1, 'PENDING'), rc(2, 'APPROVED', { decidedByName: u.md.name, decidedAt: daysAgo(1) }),
    rc(3, 'REJECTED', { decidedByName: u.md.name, decidedAt: daysAgo(1), rejectionReason: 'Too high' }), rc(4, 'WITHDRAWN'),
  ]);

  // Approval engine documents — PDFs rendered by the real adapters.
  const pv1 = await VendorVoucher.create({
    voucherNumber: 'AGL/PUR-MDD-1/26-27', voucherType: 'PURCHASE', invoiceId: new mongoose.Types.ObjectId(), vendorName: 'E2E Avani Products', invoiceNumber: 'INV-MDD-1', poNumber: 'AGL/PO-MDD-D/26-27',
    invoiceAmount: 7434, netPayableAmount: 7434, totalAmountPayable: 7434, balanceAmount: 7434, paidAmount: 0,
    voucherStatus: 'POSTED', postedAt: new Date(), tallyEntryStatus: 'PENDING', createdBy: u.accounts._id,
  });
  await approvalService.ensureReady({ documentType: 'VOUCHER', documentId: pv1._id, documentNumber: pv1.voucherNumber }, u.accounts);
  const pv2 = await VendorVoucher.create({
    voucherNumber: 'AGL/PUR-MDD-0/26-27', voucherType: 'PURCHASE', invoiceId: new mongoose.Types.ObjectId(), vendorName: 'E2E Gamma Supplies', invoiceNumber: 'INV-MDD-0',
    invoiceAmount: 500, netPayableAmount: 500, totalAmountPayable: 500, balanceAmount: 0, paidAmount: 500,
    voucherStatus: 'FULLY_PAID', tallyEntryStatus: 'COMPLETED', approvalStatus: 'MD_APPROVED', createdBy: u.accounts._id,
  });
  const old = daysAgo(10);
  await db.collection('documentapprovals').insertOne({
    documentType: 'VOUCHER', documentId: pv2._id, documentNumber: pv2.voucherNumber, status: 'APPROVED',
    levels: [{ order: 1, roleKey: 'MD', label: 'Managing Director' }], currentLevelOrder: 1,
    signedByUserId: u.md._id, signedByName: u.md.name, designation: 'Managing Director', signedAt: old, signatureVersion: 1,
    history: [{ action: 'SIGNED', levelOrder: 1, roleKey: 'MD', actorId: u.md._id, actorName: u.md.name, timestamp: old }],
    createdBy: u.accounts._id, isDeleted: false, isActive: true, createdAt: old, updatedAt: old,
  });
  const grnRes = await db.collection('goodsreceiptnotes').insertOne({
    grnNumber: 'AGL/GRN-MDD-1/26-27', grnDate: daysAgo(1), vendorName: 'E2E Beta Metals', poNumber: 'AGL/PO-MDD-E/26-27',
    totalValue: 2500, grnStatus: 'COMPLETED', qcStatus: 'PENDING', items: [], isDeleted: false, createdBy: u.accounts._id, createdAt: daysAgo(1), updatedAt: daysAgo(1),
  });
  await approvalService.ensureReady({ documentType: 'GRN', documentId: grnRes.insertedId, documentNumber: 'AGL/GRN-MDD-1/26-27' }, u.accounts);
  const piRes = await db.collection('proformainvoices').insertOne({
    piNumber: 'AGL/PI-MDD-1/26-27', piDate: daysAgo(1), vendorName: 'E2E Gamma Supplies', poNumber: 'AGL/PO-MDD-D/26-27',
    totalValue: 5000, paidAmount: 0, balanceAmount: 5000, piStatus: 'READY_FOR_ADVANCE_PAYMENT', approvalStatus: 'APPROVED',
    items: [{ itemName: 'E2E MDD Item', quantity: 2, unit: 'PCS', rate: 2118.64, gstRate: 18, lineAmount: 5000 }],
    isDeleted: false, createdBy: u.accounts._id, createdAt: daysAgo(1), updatedAt: daysAgo(1),
  });
  await approvalService.ensureReady({ documentType: 'PROFORMA_INVOICE', documentId: piRes.insertedId, documentNumber: 'AGL/PI-MDD-1/26-27' }, u.accounts);

  const manifest = {
    password: PASSWORD, users: Object.fromEntries(Object.entries(USERS).map(([k, v]) => [k, v.email])),
    po: Object.fromEntries(Object.entries(po).map(([k, v]) => [k, String(v._id)])),
    invoices: invRes.insertedIds,
    pv1: String(pv1._id), pv2: String(pv2._id), grn: String(grnRes.insertedId), pi: String(piRes.insertedId),
  };
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  check('seeded 7 POs, 5 invoices, 4 rate changes, 4 engine approvals',
    (await VendorPurchaseOrder.countDocuments()) === 7 && (await db.collection('documentapprovals').countDocuments()) === 4);
  console.log(`\n[md-dashboard] seeded ${E2E_URI} — manifest ${MANIFEST}`);
};

// ── Expected counts straight from the collections (independent of the app) ──
const expectedCounts = async (db) => {
  const z = () => ({ total: 0, pending: 0, approved: 0, rejected: 0, completed: 0 });
  const by = { PO_APPROVAL: z(), RATE_CHANGE: z(), ADVANCE_PAYMENT: z(), GRN: z(), BILL_PASSING: z() };
  const add = (k, s) => { by[k].total += 1; by[k][s] += 1; };
  for (const p of await db.collection('vendorpurchaseorders').find({ isDeleted: { $ne: true } }).toArray()) {
    if (p.approvalStatus === 'APPROVED') add('PO_APPROVAL', ['FULLY_RECEIVED', 'CLOSED', 'CANCELLED'].includes(p.poStatus) ? 'completed' : 'approved');
    else if (p.approvalStatus === 'REJECTED') add('PO_APPROVAL', 'rejected');
    else if (p.submissionStatus !== 'NOT_SUBMITTED' && p.poStatus !== 'CANCELLED') add('PO_APPROVAL', 'pending');
  }
  for (const r of await db.collection('ratechangerequests').find().toArray()) {
    if (r.status !== 'WITHDRAWN') add('RATE_CHANGE', r.status.toLowerCase());
  }
  // Vendor invoices (1.10) are not an MD approval — their voucher is (1.11).
  const docColl = { VOUCHER: 'vendorvouchers', GRN: 'goodsreceiptnotes', PROFORMA_INVOICE: 'proformainvoices' };
  const phaseOf = { VOUCHER: 'BILL_PASSING', GRN: 'GRN', PROFORMA_INVOICE: 'ADVANCE_PAYMENT' };
  for (const a of await db.collection('documentapprovals').find({ isDeleted: { $ne: true } }).toArray()) {
    const d = await db.collection(docColl[a.documentType]).findOne({ _id: a.documentId });
    if (!d) continue;
    const closed = a.documentType === 'VOUCHER' ? ['FULLY_PAID', 'SHORT_CLOSED', 'CANCELLED'].includes(d.voucherStatus)
      : a.documentType === 'GRN' ? (d.grnStatus === 'CANCELLED' || (d.qcStatus && d.qcStatus !== 'PENDING'))
        : ['PAYMENT_COMPLETED', 'CANCELLED'].includes(d.piStatus);
    add(phaseOf[a.documentType], a.status !== 'APPROVED' ? 'pending' : closed ? 'completed' : 'approved');
  }
  const overall = z();
  for (const v of Object.values(by)) for (const k of Object.keys(overall)) overall[k] += v[k];
  return { by, overall };
};

// Images drawn on the page: every image XObject minus the alpha masks images
// point to (an RGBA PNG embeds as image + /SMask). Only masks referenced from an
// image dict count — the AGL header's gold strip uses a soft mask too (gradient
// transparency), which is not an image.
const imageCount = (buf) => {
  const dicts = buf.toString('latin1').match(/<<[^<>]*\/Subtype \/Image[^<>]*>>/g) || [];
  return dicts.length - dicts.filter((d) => /\/SMask \d+ 0 R/.test(d)).length;
};
// PO PDFs carry the AGL logo in their header (one JPEG — services/aglPdfTheme.js);
// signature / stamp counts on a PO are on top of it.
const LOGO_IMAGES = 1;
const poImages = (buf) => imageCount(buf) - LOGO_IMAGES;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// The two OFFICIAL stamps, each versioned on first use (company-pdf-assets.js): purple PAYMENT (default for
// payment documents until a stamp is uploaded) and green CHECKED (PO / GRN — never replaced by an upload).
const BUILTIN_STAMP = 'agl-payment-stamp.png';
const CHECKED_STAMP = 'agl-checked-stamp.png';
const OFFICIAL_STAMP_FILES = [BUILTIN_STAMP, CHECKED_STAMP];
const OFFICIAL_SHA = {
  payment: sha(fs.readFileSync(path.resolve(HERE, '../assets/pdf', BUILTIN_STAMP))),
  checked: sha(fs.readFileSync(path.resolve(HERE, '../assets/pdf', CHECKED_STAMP))),
};
const normPdf = (buf) => buf.toString('latin1').replace(/\(D:[^)]*\)/g, '(D:)').replace(/\/ID \[[^\]]*\]/g, '/ID []');

const apiCheck = async () => {
  await connect();
  const db = mongoose.connection.db;
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const token = {};
  const call = async (who, method, p, body, { raw = false, form } = {}) => {
    const headers = { ...(token[who] ? { Authorization: `Bearer ${token[who]}` } : {}) };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${API}${p}`, { method, headers, body: payload });
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    if (!raw) { try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ } }
    return { status: res.status, body: json, buf, type: res.headers.get('content-type') || '' };
  };
  for (const k of Object.keys(USERS)) {
    const r = await call(k, 'POST', '/auth/login', { email: USERS[k].email, password: PASSWORD });
    token[k] = r.body?.data?.token;
  }
  check('logins (MD, accounts, settings admin)', token.md && token.accounts && token.settings);

  const list = async (q = '', who = 'md') => call(who, 'GET', `/approvals${q}`);
  const compare = async (label) => {
    const exp = await expectedCounts(db);
    const r = await list('?limit=200');
    const s = r.body?.data?.summary || {};
    const phases = Object.fromEntries((r.body?.data?.phases || []).map((p) => [p.key, p]));
    check(`${label}: overall cards = DB (total/pending/approved/rejected/completed)`,
      ['total', 'pending', 'approved', 'rejected', 'completed'].every((k) => s[k] === exp.overall[k]),
      `api ${JSON.stringify(s)} vs db ${JSON.stringify(exp.overall)}`);
    const bad = Object.keys(exp.by).filter((k) => ['total', 'pending', 'approved', 'rejected', 'completed'].some((f) => phases[k]?.[f] !== exp.by[k][f]));
    check(`${label}: every phase card = DB`, bad.length === 0, bad.map((k) => `${k} api ${JSON.stringify(phases[k])} db ${JSON.stringify(exp.by[k])}`).join(' | '));
    check(`${label}: rows = total, no duplicates`, r.body?.data?.rows?.length === exp.overall.total && new Set(r.body.data.rows.map((x) => x._id)).size === exp.overall.total);
    return { exp, r };
  };

  section('Counts match the records');
  const { exp } = await compare('initial');
  check('excluded: working-copy PO, cancelled draft, withdrawn RC', exp.by.PO_APPROVAL.total === 5 && exp.by.RATE_CHANGE.total === 3);
  const all = (await list('?limit=200')).body.data.rows;
  check('each row in exactly one phase', all.every((x) => ['PO_APPROVAL', 'RATE_CHANGE', 'ADVANCE_PAYMENT', 'GRN', 'BILL_PASSING'].includes(x.phase)));
  check('voucher rows are "Bill Passing / Voucher" (not "Vendor Invoices")', all.filter((x) => x.documentType === 'VOUCHER').every((x) => x.module === 'Bill Passing / Voucher'));
  check('no PO working copy / cancelled draft listed', !all.some((x) => [m.po.workingCopy, m.po.cancelledDraft].includes(String(x.documentId))));
  check('badge counter mdSignPending = engine pending only (PV-1, GRN, PI = 3)', (await list('?limit=1')).body.data.summary.mdSignPending === 3);

  section('Phase / status filters, cross-filtered cards');
  for (const ph of Object.keys(exp.by)) {
    const r = await list(`?phase=${ph}&limit=200`);
    const rows = r.body.data.rows;
    check(`phase ${ph}: ${exp.by[ph].total} rows, all of it, overall cards follow the phase`,
      rows.length === exp.by[ph].total && rows.every((x) => x.phase === ph) && r.body.data.summary.total === exp.by[ph].total
      && r.body.data.phases.find((p) => p.key === 'PO_APPROVAL').total === exp.by.PO_APPROVAL.total);
  }
  const pr = await list('?phase=PO_APPROVAL&status=PENDING&limit=200');
  check('PO_APPROVAL + PENDING → the 2 submitted drafts', pr.body.data.rows.length === 2 && pr.body.data.rows.every((x) => x.approvalStatus === 'PENDING'));
  const rj = await list('?status=REJECTED&limit=200');
  // Vendor invoices are not an MD approval (see expectedCounts) — the phases holding a rejected record are read from the DB counts.
  const rejectedPhases = Object.keys(exp.by).filter((k) => exp.by[k].rejected > 0).sort();
  check('REJECTED across phases → PO + rate change (exactly the phases that hold a rejected record)', rj.body.data.rows.length === exp.overall.rejected
    && JSON.stringify([...new Set(rj.body.data.rows.map((x) => x.phase))].sort()) === JSON.stringify(rejectedPhases) && rejectedPhases.length === 2,
  JSON.stringify([...new Set(rj.body.data.rows.map((x) => x.phase))]));
  check('legacy documentType=GRN still filters to the GRN phase', (await list('?documentType=GRN')).body.data.rows.every((x) => x.phase === 'GRN'));
  check('invalid phase → 422 (validation)', (await list('?phase=NOPE')).status === 422);

  section('Search / vendor / date + pagination');
  check('search "Avani" → only Avani rows', (await list('?search=Avani&limit=200')).body.data.rows.every((x) => /Avani/.test(x.vendorName)));
  const vr = await list(`?vendor=${encodeURIComponent('E2E Beta Metals')}&limit=200`);
  check('vendor filter → only that vendor; phase cards follow it', vr.body.data.rows.every((x) => x.vendorName === 'E2E Beta Metals')
    && vr.body.data.phases.reduce((n, p) => n + p.total, 0) === vr.body.data.rows.length);
  const today = new Date().toISOString().slice(0, 10);
  check('date From today → drops the older requests', (await list(`?from=${today}&limit=200`)).body.data.rows.length < exp.overall.total);
  const pages = [];
  for (let p = 1; p <= Math.ceil(exp.overall.total / 5); p += 1) pages.push(...(await list(`?page=${p}&limit=5`)).body.data.rows.map((x) => x._id));
  check('pages of 5 cover every row exactly once', pages.length === exp.overall.total && new Set(pages).size === exp.overall.total);

  section('Access');
  check('non-MD cannot list approvals (403)', (await list('', 'accounts')).status === 403);
  check('non-MD cannot read the signature profile (403)', (await call('accounts', 'GET', '/approvals/signature-profile')).status === 403);
  check('settings.edit holder can read it (200)', (await call('settings', 'GET', '/approvals/signature-profile')).status === 200);
  const prof0 = (await call('md', 'GET', '/approvals/signature-profile')).body?.data;
  check('profile: nothing uploaded yet, generated stamp texts', prof0 && !prof0.signature && !prof0.stamp && /AMBIKA|AGL/.test(`${prof0.generatedStamp.top} ${prof0.generatedStamp.bottom}`), JSON.stringify(prof0?.generatedStamp));

  section('Sign with the built-in default (no images uploaded)');
  check('non-MD cannot preview (403)', (await call('accounts', 'POST', `/approvals/VOUCHER/${m.pv1}/preview`, { signatureType: 'DEFAULT' })).status === 403);
  check('non-MD cannot sign (403)', (await call('accounts', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT' })).status === 403);
  const pv = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/preview`, { signatureType: 'DEFAULT', includeStamp: true }, { raw: true });
  check('MD preview → a PDF, nothing saved', pv.status === 200 && pv.buf.subarray(0, 5).toString() === '%PDF-'
    && (await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.pv1) })).status === 'READY_FOR_APPROVAL');
  const s1 = await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT', includeStamp: true });
  const a1 = await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.pv1) });
  const builtinStampRow = await db.collection('signatureassetversions').findOne({ fileName: BUILTIN_STAMP });
  check('voucher signed: DEFAULT signature, built-in AGL stamp image (versioned), no signature asset, history records them', s1.status === 200 && a1.status === 'APPROVED'
    && a1.signatureType === 'DEFAULT' && a1.stampSource === 'IMAGE' && !a1.signatureAssetId
    && builtinStampRow && String(a1.stampAssetId) === String(builtinStampRow._id) && a1.history.at(-1).stampSource === 'IMAGE', `${s1.status} ${s1.body?.message}`);
  check('…and nothing stored at a public URL', !a1.signatureImageUrl);
  check('second sign is refused (already approved)', (await call('md', 'POST', `/approvals/VOUCHER/${m.pv1}/sign`, { signatureType: 'DEFAULT' })).status === 400);

  section('Upload default signature + stamp');
  const SIG1 = solidPng(300, 100, [20, 40, 160]);
  const STAMP1 = solidPng(200, 200, [109, 40, 217]);
  const up = (who, kind, buf, name) => { const f = new FormData(); f.append('file', new Blob([buf], { type: 'image/png' }), name); return call(who, 'PUT', `/pricing/settings/pdf-assets/${kind}`, undefined, { form: f }); };
  check('non-MD without settings.edit cannot upload (403)', (await up('accounts', 'signature', SIG1, 's.png')).status === 403);
  const u1 = await up('md', 'signature', SIG1, 'gaurav-signature.png');
  const u2 = await up('md', 'stamp', STAMP1, 'agl-stamp.png');
  check('MD uploads signature + stamp', u1.status === 200 && u2.status === 200, `${u1.status} ${u1.body?.message} / ${u2.status}`);
  const prof1 = (await call('md', 'GET', '/approvals/signature-profile')).body.data;
  const vers = await db.collection('signatureassetversions').find({ fileName: { $nin: OFFICIAL_STAMP_FILES } }).toArray();
  check('each upload kept as an immutable version referenced by settings', vers.length === 2 && String(prof1.signature.versionId) === String(vers.find((v) => v.kind === 'SIGNATURE')._id));
  const img = await call('md', 'GET', `/approvals/signature-assets/${prof1.signature.versionId}/image`, undefined, { raw: true });
  check('version image endpoint returns the exact bytes (MD)', img.status === 200 && sha(img.buf) === sha(SIG1));
  check('…403 for a non-MD', (await call('accounts', 'GET', `/approvals/signature-assets/${prof1.signature.versionId}/image`)).status === 403);

  section('PO approval applies the signature / stamp; unapproved POs carry none');
  const pdfOf = async (id) => {
    const r = await call('md', 'POST', `/procurement/purchase-orders/${id}/pdf`);
    const url = r.body?.data?.poPdfUrl;
    return url ? Buffer.from(await (await fetch(url)).arrayBuffer()) : Buffer.alloc(0);
  };
  check('pending PO PDF: no signature / stamp image', poImages(await pdfOf(m.po.pendingNew)) === 0);
  const ap = await call('md', 'POST', `/procurement/purchase-orders/${m.po.pending}/approve`, { decision: 'APPROVED', remarks: 'E2E MD' });
  const poA = await db.collection('vendorpurchaseorders').findOne({ _id: new mongoose.Types.ObjectId(m.po.pending) });
  check('MD approves the pending PO', ap.status === 200 && poA.approvalStatus === 'APPROVED', `${ap.status} ${ap.body?.message}`);
  const checkedRow = await db.collection('signatureassetversions').findOne({ fileName: CHECKED_STAMP });
  check('approval recorded the signature version and the OFFICIAL CHECKED stamp version (never the uploaded / payment stamp)', String(poA.approval?.signatory?.signatureAssetId) === String(prof1.signature.versionId)
    && checkedRow && String(poA.approval?.signatory?.stampAssetId) === String(checkedRow._id) && poA.approval.signatory.stampSha256 === OFFICIAL_SHA.checked
    && String(poA.approval.signatory.stampAssetId) !== String(prof1.stamp.versionId), JSON.stringify(poA.approval?.signatory));
  const poPdf1 = await pdfOf(m.po.pending);
  check('approved PO PDF: uploaded signature + the official CHECKED image embedded (not the uploaded stamp)', poImages(poPdf1) === 2, poImages(poPdf1));
  await compare('after PO approval');

  section('Sign GRN with defaults + images; PI with a drawn signature, no stamp');
  const g = await call('md', 'POST', `/approvals/GRN/${m.grn}/sign`, { signatureType: 'DEFAULT', includeStamp: true });
  const aG = await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.grn) });
  check('GRN signed with the default signature + the OFFICIAL CHECKED stamp version (not the uploaded company stamp)', g.status === 200 && String(aG.signatureAssetId) === String(prof1.signature.versionId)
    && aG.stampSource === 'IMAGE' && String(aG.stampAssetId) === String(checkedRow._id) && aG.stampSha256 === OFFICIAL_SHA.checked
    && String(aG.stampAssetId) !== String(prof1.stamp.versionId));
  const grnSignedPath = path.resolve(HERE, '../../uploads/grns', path.basename(new URL(aG.signedPdfUrl).pathname));
  const grnPdf = fs.readFileSync(grnSignedPath);
  check('signed GRN PDF embeds the uploaded signature + the official CHECKED image', imageCount(grnPdf) === 2, imageCount(grnPdf));
  const drawn = `data:image/png;base64,${solidPng(240, 80, [0, 0, 0]).toString('base64')}`;
  const p = await call('md', 'POST', `/approvals/PROFORMA_INVOICE/${m.pi}/sign`, { signatureType: 'DRAWN', signatureImageBase64: drawn, includeStamp: false });
  const aP = await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.pi) });
  check('PI signed: DRAWN signature versioned, stamp NONE, no public URL', p.status === 200 && aP.signatureType === 'DRAWN' && aP.stampSource === 'NONE'
    && aP.signatureAssetId && !aP.signatureImageUrl, `${p.status} ${p.body?.message}`);
  check('corrupt drawn image is refused (400), nothing signed', (await call('md', 'POST', `/approvals/VOUCHER/${m.pv2}/replace`, { signatureType: 'DRAWN', signatureImageBase64: 'data:image/png;base64,aGVsbG8=', reason: 'x' })).status === 400);
  await compare('after GRN + PI signatures');
  check('badge counter now 0', (await list('?limit=1')).body.data.summary.mdSignPending === 0);

  section('Replace the defaults — earlier documents do not change');
  const SIG2 = solidPng(300, 100, [200, 30, 30]);
  const STAMP2 = solidPng(200, 200, [30, 160, 60]);
  await up('settings', 'signature', SIG2, 'new-signature.png');
  await up('settings', 'stamp', STAMP2, 'new-stamp.png');
  const prof2 = (await call('md', 'GET', '/approvals/signature-profile')).body.data;
  check('settings.edit holder replaced both (new versions)', String(prof2.signature.versionId) !== String(prof1.signature.versionId)
    && (await db.collection('signatureassetversions').countDocuments({ fileName: { $nin: OFFICIAL_STAMP_FILES } })) === 5);
  check('signed GRN PDF file unchanged on disk', sha(fs.readFileSync(grnSignedPath)) === sha(grnPdf));
  const aG2 = await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.grn) });
  check('GRN approval still references the original versions', String(aG2.signatureAssetId) === String(prof1.signature.versionId) && String(aG2.stampAssetId) === String(checkedRow._id));
  const oldImg = await call('md', 'GET', `/approvals/signature-assets/${prof1.signature.versionId}/image`, undefined, { raw: true });
  check('original signature still retrievable for audit', sha(oldImg.buf) === sha(SIG1));
  const poPdf2 = await pdfOf(m.po.pending);
  check('approved PO PDF re-rendered after the change is identical (frozen versions)', normPdf(poPdf2) === normPdf(poPdf1));
  check('legacy approved PO (no recorded versions) prints the current default signature + the official CHECKED image', poImages(await pdfOf(m.po.released)) === 2);

  section('Reject / remove keep counts in step');
  const rjInv = await call('md', 'POST', `/procurement/vendor-invoices/${m.invoices['0']}/reject`, { remarks: 'E2E reject' });
  check('MD rejects a pending invoice', rjInv.status === 200, `${rjInv.status} ${rjInv.body?.message}`);
  const after = await compare('after invoice rejection');
  check('vendor invoices are not listed as MD approvals', !after.r.body.data.rows.some((x) => x.source === 'VENDOR_INVOICE'));
  const rm = await call('md', 'POST', `/approvals/GRN/${m.grn}/remove`, { reason: 'E2E re-check' });
  const aG3 = await db.collection('documentapprovals').findOne({ documentId: new mongoose.Types.ObjectId(m.grn) });
  check('removing a signature clears its asset refs, history keeps them', rm.status === 200 && !aG3.signatureAssetId && !aG3.stampSource
    && aG3.history.some((h) => String(h.signatureAssetId) === String(prof1.signature.versionId)));
  await compare('after signature removal');

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  return failed;
};

if (isEntry(import.meta.url)) {
  const run = MODE === 'api' ? apiCheck : seed;
  run()
    .then(async (failed) => { await mongoose.disconnect(); process.exit(failed || results.some((r) => !r) ? 1 : 0); })
    .catch(async (e) => { console.error('[md-dashboard] failed:', e); await mongoose.disconnect().catch(() => {}); process.exit(1); });
}
