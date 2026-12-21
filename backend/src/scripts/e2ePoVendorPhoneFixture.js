/**
 * API oracle — PO vendor phone limit (live bug 2026-12-21: "Om Traders: vendorPhone length must be less than or
 * equal to 20 characters long" when creating a PO). The Vendor Master allows 30 characters; the PO schemas stopped
 * at 20. The PO now accepts exactly what the master can store, on every PO path, untruncated.
 *
 *   node src/scripts/e2ePoVendorPhoneFixture.js --seed     users + vendors with phones of 20/21/22(Om)/30/31 chars (never drops)
 *   (start the guarded backend on that DB:)
 *     AWS_ACCESS_KEY_ID= AWS_SECRET_ACCESS_KEY= AWS_S3_BUCKET_NAME= AWS_REGION= \
 *     BREVO_API_KEY= SMTP_HOST= SMTP_USER= SMTP_PASS= \
 *     PORT=5097 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_povphone node src/scripts/e2eServer.js
 *   API=http://127.0.0.1:5097/api/v1 node src/scripts/e2ePoVendorPhoneFixture.js --api
 *
 * --api makes fresh indents each run (re-runnable). For each phone length (20, 21, Om Traders' 22-char format, 30
 * accepted; 31 refused) and each format (OTHER, JSL) it drives: Preview PDF, Save as Draft, Save & Submit, edit,
 * legacy single-indent create, cancel → revise, approve → release → PDF; plus multi-item / multi-vendor POs and the
 * Vendor Master limit itself. The stored phone must equal the vendor's phone character for character.
 *
 * SAFETY: localhost scratch DB behind the shared e2e guard; never drops.
 */
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';
import User from '../modules/auth/auth.model.js';
import Vendor from '../modules/vendors/vendor.model.js';
import SKU from '../modules/skus/sku.model.js';
import VendorPurchaseOrder from '../modules/procurement/purchase-order/purchaseOrder.model.js';

export const DB_NAME = 'ambika_e2e_povphone';
export const E2E_URI = process.env.E2E_POVPHONE_URI || `mongodb://127.0.0.1:27017/${DB_NAME}`;
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2ePoVendorPhoneFixture.js');

const API = (process.env.API || 'http://127.0.0.1:5097/api/v1').replace(/\/+$/, '');
const PASSWORD = 'E2e@12345';
const USERS = {
  MD:    { email: 'povphone-md@test.local',    name: 'E2E Phone MD',    role: 'MD', roles: ['MD'], mobile: '9000000191' },
  BUYER: { email: 'povphone-buyer@test.local', name: 'E2E Phone Buyer', role: 'EA', roles: ['PLANNER'], mobile: '9000000192' },
};
// A phone of exactly n characters that starts and ends with a digit.
const phoneOf = (n) => '+91 98765 43210, 98765 43211 / 98765 43212 / 98765 43213'.slice(0, n).replace(/\D$/, '5');
const OM_PHONE = '9876543210, 9876543211'; // the live Om Traders shape: two numbers in one field (22 chars)
// kind OTHER → "Om Traders <tag>", JSL → "Jindal Stainless Ltd <tag>" (a Jindal vendor is the JSL vendor).
const CASES = [
  { tag: 'P20', phone: phoneOf(20), ok: true },
  { tag: 'P21', phone: phoneOf(21), ok: true },
  { tag: 'POM', phone: OM_PHONE,    ok: true },
  { tag: 'P30', phone: phoneOf(30), ok: true },
  { tag: 'P31', phone: phoneOf(31), ok: false },
];
const vendorName = (kind, tag) => (kind === 'JSL' ? `Jindal Stainless Ltd ${tag}` : (tag === 'POM' ? 'Om Traders' : `Om Traders ${tag}`));
const VENDORS = CASES.flatMap((c) => ['OTHER', 'JSL'].map((kind) => ({ code: `PHN-${kind}-${c.tag}`, name: vendorName(kind, c.tag), phone: c.phone, kind, tag: c.tag })));
const RUN = Date.now().toString(36);

let failures = 0;
let passes = 0;
const check = (label, ok, detail = '') => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        → ${detail}` : ''}`);
};
const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== DB_NAME) throw new Error('Connected to an unexpected database — aborting.');
};

const seed = async () => {
  await connect();
  for (const u of Object.values(USERS)) {
    if (!await User.findOne({ email: u.email })) await User.create({ ...u, password: PASSWORD, isActive: true });
  }
  for (const v of VENDORS) {
    // Direct upsert: the 31-character phone is legacy data the master API would refuse today — it must stay as stored.
    await Vendor.collection.updateOne({ code: v.code }, { $set: { name: v.name, phone: v.phone, isActive: true, isDeleted: false, email: `${v.code.toLowerCase()}@test.local` } }, { upsert: true });
  }
  console.log(`[seed] ${DB_NAME}: ${VENDORS.length} vendors (phones ${CASES.map((c) => c.phone.length).join('/')} chars)`);
};

// ── HTTP ─────────────────────────────────────────────────────────────────
const tokens = {};
const call = async (who, method, p, body) => {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  let json = null; let bytes = null;
  if (/pdf/.test(type)) bytes = Buffer.from(await res.arrayBuffer());
  else { try { json = await res.json(); } catch { /* empty */ } }
  return { status: res.status, data: json?.data, message: json?.message || '', bytes };
};
const ok = async (who, method, p, body) => {
  const r = await call(who, method, p, body);
  if (r.status >= 400) throw new Error(`${method} ${p} → ${r.status} ${r.message}`);
  return r.data;
};
const login = async () => {
  for (const [k, u] of Object.entries(USERS)) {
    const r = await call(k, 'POST', '/auth/login', { email: u.email, password: PASSWORD });
    tokens[k] = r.data?.token || '';
    if (!tokens[k]) throw new Error(`login ${u.email} failed: ${r.status} ${r.message} — run --seed first`);
  }
};

// ── data helpers ─────────────────────────────────────────────────────────
// One approved, PO-creatable indent with `n` fresh items; every vendor in `vendors` has supplied them before (so each is eligible).
let seq = 0;
const approvedIndent = async (n, vendors) => {
  const items = [];
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    const name = `Phone Item ${RUN} ${seq}`;
    const code = `E2E-PH-${RUN}-${seq}`.toUpperCase();
    const sku = await SKU.findOneAndUpdate({ code }, { $setOnInsert: { code, name, unit: 'PCS', itemType: 'CONSUMABLE' } }, { upsert: true, new: true }).lean();
    items.push({ skuId: String(sku._id), skuCode: sku.code, itemName: sku.name, quantity: 10 + i, unit: 'Pcs' });
    for (const v of vendors) await Vendor.updateOne({ _id: v._id }, { $push: { products: { skuId: sku._id, skuCode: sku.code, productName: sku.name, rate: 100 } } });
  }
  const ind = await ok('BUYER', 'POST', '/procurement/indents', { department: 'Stores', remarks: `po vendor phone e2e ${RUN}`, items });
  await ok('BUYER', 'POST', `/procurement/indents/${ind._id}/submit`, {});
  const appr = await ok('MD', 'POST', `/procurement/indents/${ind._id}/approve`, {
    items: ind.items.map((it) => ({ _id: it._id, revisedQuantity: it.quantity, approvalStatus: 'APPROVED' })),
  });
  await ok('BUYER', 'POST', `/procurement/indents/${ind._id}/quote-comparative`, { statusDone: 'QUOTE_NOT_REQUIRED' });
  return { indent: appr, items: appr.items };
};
// The line the New PO form sends (rate = the vendor's master rate, so no Rate Change request is raised).
const otherLine = (indent, it) => ({
  indentId: indent._id, indentItemId: it._id, itemName: it.itemName, skuCode: it.skuCode, skuId: it.skuId,
  quantity: it.approvedQuantity || it.quantity, unit: 'Pcs', rate: 100, gstRate: 18,
});
const jslLine = (indent, it) => ({ ...otherLine(indent, it), grade: 'J4', width: '1250', finish: '2B', baseRate: 100, upfrontDiscount: 0, bonanzaDiscount: 0 });
// The vendor snapshot the New PO form sends (PurchaseOrderFormDrawer.groupPayload) — the vendor's phone goes in as stored.
const snapshot = (v) => ({
  vendorId: String(v._id), vendorName: v.name, vendorGST: v.gstNo || '', vendorPAN: v.panNo || '',
  vendorAddress: v.location || v.address || '', vendorEmail: v.email || '', vendorPhone: v.phone || '',
});
const payload = (v, kind, lines, extra = {}) => ({
  ...snapshot(v), poFormatType: kind, expectedDeliveryDate: new Date(Date.now() + 7 * 864e5).toISOString(),
  poDate: new Date().toISOString(), items: lines, ...extra,
});
const poNow = (id) => VendorPurchaseOrder.findById(id).lean();
const msgPhone = (m) => /vendorPhone length must be less than or equal to 30 characters long/.test(m);
// Validation failures come back as 422.
const refused = (r) => r.status === 422 && msgPhone(r.message);

// ── API checks ───────────────────────────────────────────────────────────
const api = async () => {
  await connect();
  await login();
  console.log(`run ${RUN} against ${API}`);
  const V = {};
  for (const v of VENDORS) V[`${v.kind}-${v.tag}`] = await Vendor.findOne({ code: v.code }).lean();
  const approveAndRelease = async (id) => {
    const a = await call('MD', 'POST', `/procurement/purchase-orders/${id}/approve`, { decision: 'APPROVED' });
    const r = await call('BUYER', 'POST', `/procurement/purchase-orders/${id}/release`, { sendEmail: false });
    return { a, r };
  };

  for (const kind of ['OTHER', 'JSL']) {
    const mk = kind === 'JSL' ? jslLine : otherLine;
    for (const c of CASES) {
      const v = V[`${kind}-${c.tag}`];
      const n = c.phone.length;
      console.log(`\n${kind}  ${v.name} — phone ${n} chars ${c.ok ? '(accepted)' : '(over the 30 limit — refused)'}`);
      const { indent, items } = await approvedIndent(3, [v]);
      const [i1, i2, i3] = items;

      // Preview PDF (no save)
      const pv = await call('BUYER', 'POST', '/procurement/purchase-orders/preview-pdf', payload(v, kind, [mk(indent, i1)]));
      if (c.ok) check(`${kind}/${n} Preview PDF renders`, pv.status === 200 && pv.bytes?.subarray(0, 4).toString() === '%PDF', `${pv.status} ${pv.message}`);
      else check(`${kind}/${n} Preview PDF refused with the 30-char message`, refused(pv), `${pv.status} ${pv.message}`);

      // Save as Draft
      const dr = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, kind, [mk(indent, i1)], { saveMode: 'DRAFT' }));
      if (!c.ok) {
        check(`${kind}/${n} Save as Draft refused with the 30-char message`, refused(dr), `${dr.status} ${dr.message}`);
        const sb = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, kind, [mk(indent, i1)], { saveMode: 'SUBMIT' }));
        check(`${kind}/${n} Save & Submit refused likewise`, refused(sb), `${sb.status} ${sb.message}`);
        const upd = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, kind, [mk(indent, i1)], { saveMode: 'DRAFT', vendorPhone: phoneOf(30) }));
        check(`${kind}/${n} the same vendor with the phone cut by the user to 30 saves (nothing else blocks it)`, upd.status === 201 || upd.status === 200, `${upd.status} ${upd.message}`);
        continue;
      }
      check(`${kind}/${n} Save as Draft creates the PO`, dr.status === 201 || dr.status === 200, `${dr.status} ${dr.message}`);
      const draft = dr.data;
      let doc = await poNow(draft._id);
      check(`${kind}/${n} stored vendorPhone equals the vendor's, character for character`, doc.vendorPhone === c.phone && doc.vendorPhone.length === n, JSON.stringify(doc.vendorPhone));

      // Edit the draft (PATCH) — phone re-sent as the form does
      const ed = await call('BUYER', 'PATCH', `/procurement/purchase-orders/${draft._id}`, { vendorPhone: c.phone, remarks: `edit ${RUN}` });
      doc = await poNow(draft._id);
      check(`${kind}/${n} editing the draft keeps the phone`, ed.status === 200 && doc.vendorPhone === c.phone, `${ed.status} ${ed.message}`);
      const edLong = await call('BUYER', 'PATCH', `/procurement/purchase-orders/${draft._id}`, { vendorPhone: phoneOf(31) });
      check(`${kind}/${n} an edit to 31 characters is refused with the 30-char message`, refused(edLong), `${edLong.status} ${edLong.message}`);

      // Save & Submit → approve → release → PDF
      const sb = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, kind, [mk(indent, i2)], { saveMode: 'SUBMIT' }));
      check(`${kind}/${n} Save & Submit creates a submitted PO`, (sb.status === 201 || sb.status === 200) && sb.data?.submissionStatus === 'SUBMITTED', `${sb.status} ${sb.message}`);
      const { a, r } = await approveAndRelease(sb.data?._id);
      check(`${kind}/${n} approve (or already auto-approved) + release succeed`, (a.status === 200 || /already approved/.test(a.message)) && r.status === 200, `approve ${a.status} ${a.message} / release ${r.status} ${r.message}`);
      doc = await poNow(sb.data?._id);
      check(`${kind}/${n} released PO: RELEASED, PDF stored, phone intact`, doc.releaseStatus === 'RELEASED' && !!doc.poPdfUrl && doc.vendorPhone === c.phone, `${doc.releaseStatus} ${doc.poPdfUrl} ${doc.vendorPhone}`);
      const pdf = await call('BUYER', 'POST', `/procurement/purchase-orders/${sb.data?._id}/pdf`);
      check(`${kind}/${n} the released PO's PDF regenerates`, pdf.status === 200, `${pdf.status} ${pdf.message}`);

      // Cancel → Revise (revisePoSchema)
      const cx = await call('BUYER', 'POST', `/procurement/purchase-orders/${draft._id}/cancel`, { remarks: 'e2e' });
      const rv = await call('BUYER', 'POST', `/procurement/purchase-orders/${draft._id}/revise`, payload(v, kind, [mk(indent, i1)], { saveMode: 'DRAFT' }));
      check(`${kind}/${n} cancel → revise creates the new draft with the phone`, cx.status === 200 && (rv.status === 201 || rv.status === 200) && (await poNow(rv.data?._id))?.vendorPhone === c.phone, `cancel ${cx.status} ${cx.message} / revise ${rv.status} ${rv.message}`);

      // Phone left out of the payload → the Vendor Master phone is used, untruncated
      const np = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, kind, [mk(indent, i3)], { saveMode: 'DRAFT', vendorPhone: '' }));
      check(`${kind}/${n} no phone sent → the master's phone is stored as is`, (np.status === 201 || np.status === 200) && (await poNow(np.data?._id))?.vendorPhone === c.phone, `${np.status} ${np.message}`);

      // Legacy single-indent create (POST /)
      const lgi = await approvedIndent(1, [v]);
      const lg = await call('BUYER', 'POST', '/procurement/purchase-orders', { ...payload(v, kind, [mk(lgi.indent, lgi.items[0])], { saveMode: 'DRAFT' }), indentId: lgi.indent._id });
      check(`${kind}/${n} legacy single-indent create (POST /)`, [200, 201].includes(lg.status) ? (await poNow(lg.data?._id))?.vendorPhone === c.phone : false, `${lg.status} ${lg.message}`);
      if (n === 30) {
        const lg31 = await call('BUYER', 'POST', '/procurement/purchase-orders', { ...payload(v, kind, [mk(lgi.indent, lgi.items[0])]), indentId: lgi.indent._id, vendorPhone: phoneOf(31) });
        check('legacy create with 31 characters is refused', refused(lg31), `${lg31.status} ${lg31.message}`);
      }
    }
  }

  // ── Single vendor, several items from two indents (one PO) ──
  console.log('\nOTHER  one vendor, several items from two indents — phone 30 chars');
  {
    const v = V['OTHER-P30'];
    const a = await approvedIndent(2, [v]);
    const b = await approvedIndent(1, [v]);
    const lines = [...a.items.map((it) => otherLine(a.indent, it)), otherLine(b.indent, b.items[0])];
    const r = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items', payload(v, 'OTHER', lines, { saveMode: 'DRAFT' }));
    const doc = r.data?._id ? await poNow(r.data._id) : null;
    check('3 items / 2 indents → one PO with the 30-char phone', [200, 201].includes(r.status) && doc?.items.length === 3 && doc.vendorPhone === phoneOf(30), `${r.status} ${r.message}`);
  }

  // ── Multiple vendors on one indent: Om Traders (22) + Jindal (30) + Om 21 — one PO each, then bulk release ──
  console.log('\nMULTI  one indent awarded to three vendors (Om Traders 22, Om 21, Jindal 30) → one PO per vendor → bulk release');
  {
    const vs = [V['OTHER-POM'], V['OTHER-P21'], V['JSL-P30']];
    const { indent, items } = await approvedIndent(3, vs);
    const made = [];
    for (let i = 0; i < vs.length; i += 1) {
      const kind = vs[i].name.startsWith('Jindal') ? 'JSL' : 'OTHER';
      const r = await call('BUYER', 'POST', '/procurement/purchase-orders/create-from-items',
        payload(vs[i], kind, [(kind === 'JSL' ? jslLine : otherLine)(indent, items[i])], { saveMode: 'SUBMIT' }));
      made.push(r);
    }
    check('three vendor POs created (Other, Other, JSL)', made.every((r) => [200, 201].includes(r.status)), made.map((r) => `${r.status} ${r.message}`).join(' | '));
    const docs = await Promise.all(made.map((r) => poNow(r.data?._id)));
    check('each PO carries its own vendor phone untouched', docs.every((d, i) => d?.vendorPhone === vs[i].phone), docs.map((d) => d?.vendorPhone).join(' | '));
    for (const r of made) await call('MD', 'POST', `/procurement/purchase-orders/${r.data?._id}/approve`, { decision: 'APPROVED' });
    const bulk = await call('BUYER', 'POST', '/procurement/purchase-orders/bulk-release', { poIds: made.map((r) => r.data?._id) });
    const after = await Promise.all(made.map((r) => poNow(r.data?._id)));
    check('bulk release releases all three', bulk.status === 200 && after.every((d) => d.releaseStatus === 'RELEASED' && !!d.poPdfUrl), `${bulk.status} ${bulk.message} ${after.map((d) => d.releaseStatus).join(',')}`);
  }

  // ── Vendor Master limit itself is unchanged ──
  console.log('\nMASTER  Vendor Master phone limit is still 30');
  {
    const v = V['OTHER-P30'];
    const ok30 = await call('MD', 'PUT', `/vendors/${v._id}`, { phone: phoneOf(30) });
    const bad31 = await call('MD', 'PUT', `/vendors/${v._id}`, { phone: phoneOf(31) });
    check('master accepts 30', ok30.status === 200, `${ok30.status} ${ok30.message}`);
    check('master refuses 31', bad31.status === 400 || bad31.status === 422, `${bad31.status} ${bad31.message}`);
    check('the stored vendor phone was not modified by the checks', (await Vendor.findById(v._id).lean()).phone === phoneOf(30));
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exitCode = 1;
};

if (isEntry(import.meta.url)) {
  const mode = process.argv[2];
  try {
    if (mode === '--seed') await seed();
    else if (mode === '--api') await api();
    else { console.log('usage: --seed | --api'); process.exitCode = 2; }
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
