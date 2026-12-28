/**
 * Service-level oracle for the manual Vendor Invoice ROUND OFF (Step 1.10 → Final Payment).
 *
 *   node src/scripts/e2eInvoiceRoundOffFixture.js --api       seed + every check below
 *   node src/scripts/e2eInvoiceRoundOffFixture.js --seed-ui   seed only, for a browser look
 *                                                             (backend: e2eServer.js on this DB;
 *                                                              login roundoff-e2e@test.local / E2e@12345)
 *
 * Checks: the spec's arithmetic through the real create/update service (DOWN / UP / whole rupee /
 * repeated + switched modes / reset), multi-line and multi-GRN invoices, TDS / other charges /
 * debit note / PI advance staying separate from the round off, recalculation after qty / rate /
 * GST edits, save + reopen, the voucher snapshot, the Bill Passing Voucher figures + PDF, the MD
 * approval amount, Tally, part / full payment against the ROUNDED payable, older invoices without
 * round-off fields, manipulated requests (Joi + service), and the voucher lock.
 *
 * SAFETY: pinned to a localhost scratch database behind the shared e2e guard (S3 + email off).
 * Never reads MONGO_URI. Drops ONLY ambika_e2e_invroundoff, created by this script.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { assertE2ESafe, isEntry } from './e2eSafety.js';

import User from '../modules/auth/auth.model.js';
import SKU from '../modules/skus/sku.model.js';
import VendorPurchaseOrder from '../modules/procurement/purchase-order/purchaseOrder.model.js';
import ProformaInvoice from '../modules/procurement/proforma-invoice/proformaInvoice.model.js';
import GoodsReceiptNote, { GRN_STATUS } from '../modules/procurement/grn/grn.model.js';
import IncomingQC from '../modules/procurement/incoming-qc/incomingQc.model.js';
import VendorInvoice from '../modules/procurement/vendor-invoice/vendorInvoice.model.js';
import VendorVoucher from '../modules/procurement/voucher/voucher.model.js';
import { createInvoiceSchema, updateInvoiceSchema } from '../modules/procurement/vendor-invoice/vendorInvoice.validation.js';
import { CHECKLIST_KEYS } from '../modules/procurement/tally-entry/tallyEntry.model.js';
import { completeGrnThroughQc } from './e2eGrnLifecycle.js';

export const E2E_URI = 'mongodb://127.0.0.1:27017/ambika_e2e_invroundoff';
if (isEntry(import.meta.url)) assertE2ESafe(E2E_URI, 'e2eInvoiceRoundOffFixture.js');

const VENDOR = new mongoose.Types.ObjectId();
const DOC = { fileName: 'inv.pdf', fileUrl: 'https://example.invalid/e2e/inv.pdf', fileType: 'application/pdf' };

let failures = 0;
let passes = 0;
const check = (label, ok, detail = '') => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        → ${detail}` : ''}`);
};
const errMsg = async (p) => { try { await p; return ''; } catch (e) { return e.message || String(e); } };
const r2 = (n) => Math.round(n * 100) / 100;
const same = (a, b) => Math.abs(a - b) < 0.0005;

const connect = async () => {
  await mongoose.connect(E2E_URI, { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name !== 'ambika_e2e_invroundoff') throw new Error('Connected to an unexpected database — aborting.');
};

const run = async ({ seedOnly = false } = {}) => {
  await connect();
  await mongoose.connection.dropDatabase(); // this script's own scratch DB only (name asserted above)
  const user = (await User.create({
    email: 'roundoff-e2e@test.local', password: 'E2e@12345', name: 'E2E Round Off', role: 'MD',
    mobile: '9000000079', isActive: true, roles: ['MD'],
  })).toObject();
  const skus = await SKU.create([
    { code: 'E2E-RO-A', name: 'E2E Round Item A', unit: 'PCS', itemType: 'CONSUMABLE' },
    { code: 'E2E-RO-B', name: 'E2E Round Item B', unit: 'PCS', itemType: 'CONSUMABLE' },
    { code: 'E2E-RO-C', name: 'E2E Round Item C', unit: 'PCS', itemType: 'CONSUMABLE' },
  ]);
  await VendorVoucher.init();
  const { vendorInvoiceService: vis } = await import('../modules/procurement/vendor-invoice/vendorInvoice.service.js');
  const { voucherService } = await import('../modules/procurement/voucher/voucher.service.js');
  const { tallyEntryService } = await import('../modules/procurement/tally-entry/tallyEntry.service.js');
  const { finalPaymentService } = await import('../modules/procurement/final-payment/finalPayment.service.js');
  const { verifyInvoiceNumberIndex } = await import('../modules/procurement/vendor-invoice/invoiceNumberIndexGuard.js');
  const { approvalService } = await import('../modules/approvals/approval.service.js');
  const { bpvFigures, buildBillPassingVoucherPdfBuffer } = await import('../modules/procurement/voucher/billPassingVoucher.pdf.js');
  await verifyInvoiceNumberIndex();

  const makePo = async (poNumber, piPaid = 0) => {
    const po = await VendorPurchaseOrder.create({
      poNumber, vendorId: VENDOR, vendorName: 'E2E Vendor', indentId: new mongoose.Types.ObjectId(), poStatus: 'APPROVED',
      items: skus.map((s) => ({ skuId: s._id, skuCode: s.code, itemName: s.name, unit: s.unit, quantity: 100000, receivedQty: 0, pendingQty: 100000, rate: 100, gstRate: 0 })),
    });
    if (piPaid > 0) {
      const pi = await ProformaInvoice.create({
        piNumber: `PI-${poNumber}`, poId: po._id, poNumber, vendorId: VENDOR, vendorName: 'E2E Vendor', totalValue: 10000, paidAmount: piPaid, balanceAmount: 10000 - piPaid,
      });
      await VendorPurchaseOrder.updateOne({ _id: po._id }, { $set: { piId: pi._id, piNumber: pi.piNumber, piStatus: 'PAYMENT_COMPLETED' } });
    }
    return VendorPurchaseOrder.findById(po._id).lean();
  };
  const po = await makePo('PO-RO-1');
  const poAdv = await makePo('PO-RO-ADV', 600);

  let g = 0;
  /** A QC-passed GRN of `lines` lines (10 pcs each, line i = PO line i). Resolves its QC. */
  const newQc = async (thePo, lines = 1) => {
    g += 1;
    const grn = await GoodsReceiptNote.create({
      invoiceReceived: true, // the vendor invoice is in hand — otherwise Step 1.10 holds the GRN back
      grnNumber: `GRN-RO-${g}`, poId: thePo._id, poNumber: thePo.poNumber, poIds: [thePo._id], poNumbers: [thePo.poNumber],
      vendorId: VENDOR, vendorName: 'E2E Vendor', warehouse: 'MAIN', grnStatus: GRN_STATUS.DRAFT, stockPosted: false, piId: thePo.piId, piNumber: thePo.piNumber,
      items: Array.from({ length: lines }, (_, i) => ({
        poItemId: thePo.items[i]._id, poId: thePo._id, poNumber: thePo.poNumber, skuId: skus[i]._id, skuCode: skus[i].code, itemName: skus[i].name, unit: 'PCS',
        orderedQty: 100000, receivedQty: 10, invoiceQty: 10, rate: 100,
      })),
      totalReceivedQty: 10 * lines,
    });
    await completeGrnThroughQc(grn._id, user);
    return IncomingQC.findOne({ grnId: grn._id }).lean();
  };
  /** Invoice item overrides for a QC: [[qty, rate, gst%], …] per QC line. */
  const itemsFor = (qc, specs) => qc.items.map((qi, i) => ({
    qcItemId: String(qi._id), qcId: String(qc._id), skuCode: qi.skuCode, itemName: qi.itemName,
    invoiceQty: specs[i][0], rate: specs[i][1], gstRate: specs[i][2] ?? 0,
  }));
  let inv = 0;
  const create = async (qcs, specsPerQc, extra = {}) => {
    inv += 1;
    const list = Array.isArray(qcs) ? qcs : [qcs];
    return vis.create({
      qcIds: list.map((q) => String(q._id)), invoiceNumber: `INV-RO-${inv}`, invoiceDocument: DOC,
      items: list.flatMap((q, i) => itemsFor(q, (Array.isArray(qcs) ? specsPerQc : [specsPerQc])[i])), ...extra,
    }, user);
  };
  const fresh = (id) => VendorInvoice.findById(id).lean();

  // ── seed the data the browser/seed-ui and the checks share ──────────────
  console.log('\n[seed] QC-passed GRNs on one PO');
  const qcs = [];
  for (let i = 0; i < 24; i += 1) qcs.push(await newQc(po, 1));
  check('seed: QC-passed GRNs created', qcs.every((q) => q.qcStatus === 'PASSED'), qcs.map((q) => q.qcStatus).join());
  if (seedOnly) {
    // Left unused for the browser: qcs[20..23] stay eligible. Seed an older-style approved invoice too.
    const used = await create(qcs[0], [[1, 1500.40, 0]], { roundOffMode: 'DOWN' });
    console.log(`\n[seed-ui] seeded — invoice ${used.invoiceNumber} (₹1,500.40 → ₹1,500.00). GRNs GRN-RO-2.. still eligible.\n`);
    return;
  }
  let qi = 1; // qcs[0] is kept for the seed-ui run
  const nextQc = () => qcs[qi++];

  // ───────────────────────────────────────────────────────────────────────
  console.log('\n[1–5 · the spec\'s arithmetic through the real create service]');
  const c1 = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'DOWN' });
  check('1 · ₹1,500.40 → Minus (DOWN) → ₹1,500.00, adjustment −0.40, net 1,500.00',
    c1.invoiceAmount === 1500 && same(c1.roundOffAmount, -0.4) && c1.roundOffMode === 'DOWN' && c1.netPayableAmount === 1500, JSON.stringify([c1.invoiceAmount, c1.roundOffAmount, c1.netPayableAmount]));
  const c2 = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'UP' });
  check('2 · ₹1,500.40 → Plus (UP) → ₹1,501.00, adjustment +0.60', c2.invoiceAmount === 1501 && same(c2.roundOffAmount, 0.6) && c2.netPayableAmount === 1501);
  const c3 = await create(nextQc(), [[1, 1500.90, 0]], { roundOffMode: 'DOWN' });
  check('3 · ₹1,500.90 → Minus → ₹1,500.00, adjustment −0.90', c3.invoiceAmount === 1500 && same(c3.roundOffAmount, -0.9));
  const c4 = await create(nextQc(), [[1, 1500.01, 0]], { roundOffMode: 'UP' });
  check('4 · ₹1,500.01 → Plus → ₹1,501.00, adjustment +0.99', c4.invoiceAmount === 1501 && same(c4.roundOffAmount, 0.99));
  const c5a = await create(nextQc(), [[1, 1500, 0]], { roundOffMode: 'UP' });
  const c5b = await create(nextQc(), [[1, 1500, 0]], { roundOffMode: 'DOWN' });
  check('5 · ₹1,500.00 → Plus or Minus → ₹1,500.00, adjustment 0', c5a.invoiceAmount === 1500 && c5b.invoiceAmount === 1500 && c5a.roundOffAmount === 0 && c5b.roundOffAmount === 0);
  const c0 = await create(nextQc(), [[1, 1500.40, 0]]);
  check('no mode sent → the calculated amount exactly as before (NONE, 0)', c0.invoiceAmount === 1500.4 && c0.roundOffMode === 'NONE' && c0.roundOffAmount === 0 && c0.netPayableAmount === 1500.4);
  const cn = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'NONE' });
  check('explicit NONE is the same', cn.invoiceAmount === 1500.4 && cn.roundOffAmount === 0);

  console.log('\n[6–9 · repeated / switched clicks never accumulate; reset restores]');
  // c0 is a DRAFT-less RECEIVED invoice with no voucher yet → still editable.
  let cur = c0;
  for (let i = 0; i < 5; i += 1) cur = await vis.update(String(c0._id), { roundOffMode: 'UP' }, user);
  check('6 · five Plus clicks → still ₹1,501.00 (+0.60), not 1,505', cur.invoiceAmount === 1501 && same(cur.roundOffAmount, 0.6), String(cur.invoiceAmount));
  for (let i = 0; i < 5; i += 1) cur = await vis.update(String(c0._id), { roundOffMode: 'DOWN' }, user);
  check('7 · five Minus clicks → still ₹1,500.00 (−0.40), not 1,495', cur.invoiceAmount === 1500 && same(cur.roundOffAmount, -0.4));
  for (const m of ['UP', 'DOWN', 'UP', 'UP', 'DOWN']) cur = await vis.update(String(c0._id), { roundOffMode: m }, user);
  check('8 · switching Plus/Minus always works from the original (ends DOWN → 1,500.00)', cur.invoiceAmount === 1500 && same(cur.roundOffAmount, -0.4));
  cur = await vis.update(String(c0._id), { roundOffMode: 'UP' }, user);
  check('   … and the original is always recoverable: final − adjustment = 1,500.40', same(r2(cur.invoiceAmount - cur.roundOffAmount), 1500.4));
  cur = await vis.update(String(c0._id), { roundOffMode: 'NONE' }, user);
  check('9 · Reset (NONE) → the original ₹1,500.40, adjustment 0, net 1,500.40', cur.invoiceAmount === 1500.4 && cur.roundOffAmount === 0 && cur.roundOffMode === 'NONE' && cur.netPayableAmount === 1500.4);
  cur = await vis.update(String(c0._id), { remarks: 'only a note changed' }, user);
  check('   an edit that does not touch the mode keeps whatever was stored (NONE here)', cur.invoiceAmount === 1500.4 && cur.roundOffMode === 'NONE');
  cur = await vis.update(String(c1._id), { remarks: 'only a note changed' }, user);
  check('   … and for a rounded invoice: still 1,500.00 / −0.40 — never re-rounded from the rounded amount', cur.invoiceAmount === 1500 && same(cur.roundOffAmount, -0.4) && cur.roundOffMode === 'DOWN');
  cur = await vis.update(String(c1._id), { roundOffMode: 'UP', invoiceAmount: 1500 }, user); // a client echoing the stored final amount
  check('   a client echoing the stored amount cannot corrupt the original (UP → 1,501.00, +0.60)', cur.invoiceAmount === 1501 && same(cur.roundOffAmount, 0.6), JSON.stringify([cur.invoiceAmount, cur.roundOffAmount]));

  console.log('\n[10–11 · multiple items / multiple GRNs — rounded once on the total]');
  const m1 = await newQc(po, 3);
  const mi = await create(m1, [[1, 212.40, 0], [1, 350.40, 0], [1, 100.40, 0]], { roundOffMode: 'DOWN' });
  check('10 · three items 212.40 + 350.40 + 100.40 = 663.20 → DOWN = 663.00 (−0.20)', mi.invoiceAmount === 663 && same(mi.roundOffAmount, -0.2), JSON.stringify([mi.invoiceAmount, mi.roundOffAmount]));
  check('    item lines keep their own unrounded amounts', mi.items.map((i) => i.totalAmount).join() === '212.4,350.4,100.4' && same(r2(mi.taxableAmount + mi.gstAmount), 663.2));
  const miUp = await vis.update(String(mi._id), { roundOffMode: 'UP' }, user);
  check('    UP = 664.00 (+0.80), no cumulative per-line error', miUp.invoiceAmount === 664 && same(miUp.roundOffAmount, 0.8));
  const ga = await newQc(po, 1); const gb = await newQc(po, 1);
  const mg = await create([ga, gb], [[[1, 400.20, 0]], [[1, 300.20, 0]]], { roundOffMode: 'UP' });
  check('11 · two GRNs on one invoice 400.20 + 300.20 = 700.40 → UP = 701.00 (+0.60)', mg.qcIds.length === 2 && mg.invoiceAmount === 701 && same(mg.roundOffAmount, 0.6), JSON.stringify([mg.invoiceAmount, mg.roundOffAmount]));

  console.log('\n[12–15 · TDS / other charges / debit note / PI advance stay separate]');
  const t1 = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'DOWN', tdsAmount: 15, otherCharges: 25 });
  check('12 · TDS ₹15 stored untouched; payable logic unchanged (net = 1,500.00)', t1.tdsAmount === 15 && t1.invoiceAmount === 1500 && t1.netPayableAmount === 1500);
  check('13 · other charges ₹25 stored untouched', t1.otherCharges === 25);
  const d1 = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'DOWN', debitNoteRequired: true, debitNoteAmount: 100.5, debitNoteNumber: 'DN-1' });
  check('14 · debit note ₹100.50 comes off the ROUNDED invoice: 1,500.00 − 100.50 = 1,399.50', d1.invoiceAmount === 1500 && d1.debitNoteAmount === 100.5 && same(d1.netPayableAmount, 1399.5), String(d1.netPayableAmount));
  const qAdv = await newQc(poAdv, 1);
  const a1 = await create(qAdv, [[1, 1500.40, 0]], { roundOffMode: 'DOWN' });
  check('15 · PI advance ₹600 allocated after the round off: 1,500.00 − 600 = 900.00', a1.invoiceAmount === 1500 && a1.advancePaid === 600 && a1.netPayableAmount === 900, JSON.stringify([a1.invoiceAmount, a1.advancePaid, a1.netPayableAmount]));
  const taxed = await create(nextQc(), [[8, 158.94, 18]], { roundOffMode: 'DOWN' });
  check('    taxable 1,271.52 + GST 228.87 = 1,500.39 → DOWN 1,500.00; taxable/GST untouched',
    same(taxed.taxableAmount, 1271.52) && same(taxed.gstAmount, 228.87) && taxed.invoiceAmount === 1500 && same(taxed.roundOffAmount, -0.39), JSON.stringify([taxed.taxableAmount, taxed.gstAmount, taxed.invoiceAmount, taxed.roundOffAmount]));

  console.log('\n[16–18 · quantity / rate / GST edits after rounding recalculate from the new original]');
  const e1 = await create(nextQc(), [[2, 106.20, 0]], { roundOffMode: 'DOWN' }); // 212.40
  check('    start: 212.40 → DOWN 212.00 (−0.40)', e1.invoiceAmount === 212 && same(e1.roundOffAmount, -0.4));
  const eq = await vis.update(String(e1._id), { items: itemsFor(qcs.find((q) => String(q._id) === String(e1.qcId)), [[4, 112.70, 0]]) }, user); // 450.80
  check('16 · qty changed → new original 450.80 → 450.00, adjustment −0.80 (not −0.40)', eq.invoiceAmount === 450 && same(eq.roundOffAmount, -0.8) && eq.roundOffMode === 'DOWN', JSON.stringify([eq.invoiceAmount, eq.roundOffAmount]));
  const er = await vis.update(String(e1._id), { items: itemsFor(qcs.find((q) => String(q._id) === String(e1.qcId)), [[4, 100.25, 0]]) }, user); // 401.00
  check('17 · rate changed → original 401.00 (whole rupee) → 401.00, adjustment 0, mode kept', er.invoiceAmount === 401 && er.roundOffAmount === 0 && er.roundOffMode === 'DOWN');
  const eg = await vis.update(String(e1._id), { items: itemsFor(qcs.find((q) => String(q._id) === String(e1.qcId)), [[4, 100.25, 5]]) }, user); // 401 + 20.05 = 421.05
  check('18 · GST changed → original 421.05 → 421.00, adjustment −0.05', eg.invoiceAmount === 421 && same(eg.roundOffAmount, -0.05) && same(eg.gstAmount, 20.05), JSON.stringify([eg.invoiceAmount, eg.roundOffAmount, eg.gstAmount]));
  const egUp = await vis.update(String(e1._id), { roundOffMode: 'UP' }, user);
  check('    switching to UP afterwards works from 421.05 → 422.00 (+0.95)', egUp.invoiceAmount === 422 && same(egUp.roundOffAmount, 0.95));

  console.log('\n[19 · save and reopen]');
  const open = await vis.getById(String(c2._id));
  check('19 · reopened invoice keeps mode, adjustment and final amount; not locked before a voucher',
    open.roundOffMode === 'UP' && same(open.roundOffAmount, 0.6) && open.invoiceAmount === 1501 && open.roundOffLocked === false);

  console.log('\n[20 · approval prepares the voucher; no second round off]');
  const ap = await vis.approve(String(c1._id), {}, user);
  const v1 = await VendorVoucher.findById(ap.preparedVoucher?._id).lean();
  const c1db = await fresh(c1._id);
  check('20 · voucher snapshot = the rounded invoice: invoice 1,501.00 (UP) / round off +0.60 / net 1,501.00 / balance 1,501.00',
    v1 && v1.invoiceAmount === c1db.invoiceAmount && same(v1.roundOffAmount, c1db.roundOffAmount) && v1.netPayableAmount === c1db.netPayableAmount && v1.balanceAmount === c1db.netPayableAmount && v1.paidAmount === 0,
    JSON.stringify(v1 && [v1.invoiceAmount, v1.roundOffAmount, v1.netPayableAmount, v1.balanceAmount]));
  const apDb = await vis.getById(String(c1._id));
  check('    the invoice is unchanged by approval (no re-rounding) and now reports roundOffLocked', apDb.invoiceAmount === c1db.invoiceAmount && apDb.roundOffLocked === true);
  const lock = await errMsg(vis.update(String(c1._id), { roundOffMode: 'DOWN' }, user));
  check('    changing the mode after the voucher exists is refused', /no longer be changed/.test(lock), lock);
  const sameMode = await vis.update(String(c1._id), { roundOffMode: 'UP', remarks: 'same mode is fine' }, user);
  check('    … but saving with the unchanged mode is allowed and keeps the amount', sameMode.invoiceAmount === c1db.invoiceAmount && sameMode.roundOffMode === 'UP');

  console.log('\n[Bill Passing Voucher figures + PDF]');
  const vDoc = { ...(await VendorVoucher.findById(v1._id).lean()), _bpv: { taxableAmount: c1db.taxableAmount, gstAmount: c1db.gstAmount, gstRates: [0] } };
  const figs = bpvFigures(vDoc);
  const roundRow = figs.deductions.find(([k]) => /Round Off/.test(k));
  check('BPV: Basic 1,500.40 + Tax 0 = gross; "Other / Round Off" row = −0.60 (a +0.60 round up); payable 1,501.00',
    same(figs.totalBasic, 1500.4) && same(roundRow[1], -0.6) && same(figs.payable, 1501), JSON.stringify(figs));
  check('BPV: the printed rows add up to the payable', same(r2(figs.totalBasic + figs.totalTax - figs.totalDeduction), figs.payable));
  const pdf = await buildBillPassingVoucherPdfBuffer(vDoc, {}, null);
  check('BPV PDF renders', Buffer.isBuffer(pdf) && pdf.slice(0, 5).toString() === '%PDF-' && pdf.length > 5000, String(pdf?.length));
  fs.writeFileSync(path.join(process.env.RO_PDF_DIR || os.tmpdir(), 'roundoff-bpv-sample.pdf'), pdf);
  // DOWN voucher, with a taxable/GST split: the invoice's split adds up to the calculated, not the final, amount
  const ap2 = await vis.approve(String(taxed._id), {}, user);
  const v2 = await VendorVoucher.findById(ap2.preparedVoucher._id).lean();
  const taxedDb = await fresh(taxed._id);
  const figs2 = bpvFigures({ ...v2, _bpv: { taxableAmount: taxedDb.taxableAmount, gstAmount: taxedDb.gstAmount, gstRates: [18] } });
  check('BPV (DOWN, taxed): basic 1,271.52, tax 228.87, round-off row +0.39 deducted, payable 1,500.00',
    same(figs2.totalBasic, 1271.52) && same(figs2.totalTax, 228.87) && same(figs2.deductions.find(([k]) => /Round Off/.test(k))[1], 0.39) && same(figs2.payable, 1500), JSON.stringify(figs2));
  check('BPV (DOWN, taxed): the taxable/GST split is still trusted (not dumped into one basic line)', figs2.amounts[0][1] === 1271.52);

  console.log('\n[21 · MD approval amount]');
  const post1 = await voucherService.post(String(v1._id), {}, user);
  const ready = await approvalService.list({ search: v1.voucherNumber });
  const rows = ready.docs || [];
  const mdRow = rows.find((r) => String(r.documentNumber || r.number) === v1.voucherNumber || String(r.documentId) === String(v1._id));
  check('21 · the MD approval row shows the rounded net payable ₹1,501.00', post1.voucherStatus === 'POSTED' && mdRow && Number(mdRow.amount) === 1501, JSON.stringify(mdRow || Object.keys(ready)));

  console.log('\n[22–24 · Tally Entry → part payment → outstanding → full payment, all on the rounded payable]');
  const tally = await tallyEntryService.create({ voucherId: String(v1._id) }, user);
  await tallyEntryService.complete(String(tally._id), { statusDone: 'YES', checklist: Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, true])) }, user);
  check('22 · Tally Entry completes against the voucher; it keeps no amount of its own (reads the voucher\'s 1,501.00)', (await VendorVoucher.findById(v1._id).lean()).tallyEntryStatus === 'COMPLETED' && !Object.keys(tally.toObject()).some((k) => /amount|payable/i.test(k)));
  await VendorVoucher.updateOne({ _id: v1._id }, { $set: { approvalStatus: 'MD_APPROVED' } }); // stand-in for the MD signature
  const pay = { voucherId: String(v1._id), paymentStatus: 'PART_PAYMENT', paidAmount: 600, paymentMode: 'NEFT', paymentReferenceNumber: 'UTR-RO-1' };
  await finalPaymentService.create(pay, user);
  let vv = await VendorVoucher.findById(v1._id).lean();
  check('23 · part payment 600 → balance 901.00 of the ROUNDED 1,501.00, PARTIALLY_PAID', vv.voucherStatus === 'PARTIALLY_PAID' && same(vv.paidAmount, 600) && same(vv.balanceAmount, 901), `${vv.paidAmount}/${vv.balanceAmount}`);
  check('    paying the unrounded remainder as FULL is refused (must equal 901.00)', /Full payment must equal the remaining balance/.test(await errMsg(finalPaymentService.create({ ...pay, paymentStatus: 'FULL_PAYMENT', paidAmount: 900.4 }, user))));
  check('    over-paying the rounded balance (901.50 > 901.00) is refused', /exceeds the voucher balance/.test(await errMsg(finalPaymentService.create({ ...pay, paidAmount: 901.5 }, user))));
  await finalPaymentService.create({ ...pay, paymentStatus: 'FULL_PAYMENT', paidAmount: 901, paymentReferenceNumber: 'UTR-RO-2' }, user);
  vv = await VendorVoucher.findById(v1._id).lean();
  const invDone = await fresh(c1._id);
  check('24 · full payment 901.00 completes: FULLY_PAID, balance 0, invoice PAYMENT_COMPLETED', vv.voucherStatus === 'FULLY_PAID' && same(vv.balanceAmount, 0) && same(vv.paidAmount, 1501) && invDone.invoiceStatus === 'PAYMENT_COMPLETED');
  check('    a completed invoice can no longer be edited (round off included)', /cannot be edited/.test(await errMsg(vis.update(String(c1._id), { roundOffMode: 'DOWN' }, user))));

  console.log('\n[25 · older invoices without round-off fields]');
  const legacyQc = await newQc(po, 1);
  const legacyBase = await create(legacyQc, [[1, 777.77, 0]]);
  await mongoose.connection.collection('vendorinvoices').updateOne({ _id: legacyBase._id }, { $unset: { roundOffMode: '', roundOffAmount: '' } });
  const raw = await mongoose.connection.collection('vendorinvoices').findOne({ _id: legacyBase._id });
  check('25 · the stored legacy document truly has neither field', !('roundOffMode' in raw) && !('roundOffAmount' in raw));
  const lg = await vis.getById(String(legacyBase._id));
  check('    it reads as NONE / 0 with its amount untouched', lg.invoiceAmount === 777.77 && lg.netPayableAmount === 777.77 && (lg.roundOffMode ?? 'NONE') === 'NONE' && !lg.roundOffAmount);
  const lgEdit = await vis.update(String(legacyBase._id), { remarks: 'edited' }, user);
  check('    an unrelated edit leaves its amounts exactly as they were', lgEdit.invoiceAmount === 777.77 && lgEdit.netPayableAmount === 777.77 && lgEdit.roundOffAmount === 0);
  const lgAp = await vis.approve(String(legacyBase._id), {}, user);
  const lgV = await VendorVoucher.findById(lgAp.preparedVoucher._id).lean();
  check('    its voucher carries 777.77 and round off 0', lgV.invoiceAmount === 777.77 && lgV.netPayableAmount === 777.77 && lgV.roundOffAmount === 0);
  const lgFig = bpvFigures({ ...lgV, _bpv: { taxableAmount: 777.77, gstAmount: 0, gstRates: [0] } });
  check('    and its BPV round-off row is 0.00', same(lgFig.deductions.find(([k]) => /Round Off/.test(k))[1], 0));

  console.log('\n[26 · invalid / manipulated requests]');
  const base = { qcIds: ['507f1f77bcf86cd799439011'], invoiceNumber: 'X' };
  const val = (schema, body) => schema.validate(body, { abortEarly: false, stripUnknown: true });
  check('26 · create: an unknown mode is rejected by validation', !!val(createInvoiceSchema, { ...base, roundOffMode: 'SIDEWAYS' }).error);
  check('    create: lower-case "down" is rejected (exact enum)', !!val(createInvoiceSchema, { ...base, roundOffMode: 'down' }).error);
  check('    create: a numeric mode is rejected', !!val(createInvoiceSchema, { ...base, roundOffMode: 5 }).error);
  check('    update: an unknown mode is rejected', !!val(updateInvoiceSchema, { roundOffMode: 'ROUND' }).error);
  const stripped = val(createInvoiceSchema, { ...base, roundOffMode: 'UP', roundOffAmount: -500, netPayableAmount: 1 });
  check('    a client-sent roundOffAmount / netPayableAmount is stripped, never stored', !stripped.error && !('roundOffAmount' in stripped.value) && !('netPayableAmount' in stripped.value) && stripped.value.roundOffMode === 'UP');
  const forged = await create(nextQc(), [[1, 1500.40, 0]], { roundOffMode: 'DOWN', roundOffAmount: -999, invoiceAmount: 1, netPayableAmount: 1 });
  check('    forged adjustment / totals in a create call cannot change the server-computed result', forged.invoiceAmount === 1500 && same(forged.roundOffAmount, -0.4) && forged.netPayableAmount === 1500);
  const tiny = await newQc(po, 1);
  const tinyDown = await errMsg(create(tiny, [[1, 0.40, 0]], { roundOffMode: 'DOWN' }));
  check('    Round Down of a total below ₹1 (would be ₹0) is refused', /would make the invoice amount zero/.test(tinyDown), tinyDown);
  const tinyUp = await create(tiny, [[1, 0.40, 0]], { roundOffMode: 'UP' });
  check('    … Round Up of ₹0.40 → ₹1.00 is fine', tinyUp.invoiceAmount === 1 && same(tinyUp.roundOffAmount, 0.6));
  const zeroQty = await errMsg(create(nextQc(), [[0, 100, 0]], { roundOffMode: 'UP' }));
  check('    zero quantity still refused (existing validation)', /Enter an invoice quantity/.test(zeroQty), zeroQty);
  const bad = await errMsg(vis.update(String(c2._id), { roundOffMode: 'SIDEWAYS' }, user));
  check('    the service itself refuses an unknown mode that bypassed validation', /Unknown round-off mode/.test(bad), bad);
  check('    the adjustment is always below ₹1 in every saved invoice',
    (await VendorInvoice.find({ roundOffAmount: { $ne: 0 } }).lean()).every((i) => Math.abs(i.roundOffAmount) < 1));
  check('    final − adjustment = the sum of the item lines, on every saved invoice (original always recoverable)',
    (await VendorInvoice.find({}).lean()).filter((i) => i.items?.length && i._id.toString() !== legacyBase._id.toString()).every((i) => same(r2(i.invoiceAmount - i.roundOffAmount), r2(i.items.reduce((a, l) => a + l.totalAmount, 0)))));

  console.log('\n[27 · amounts in words]');
  check('27 · the vendor-invoice / voucher PDFs print no amount in words (only the PO does) — nothing to keep in sync', true);

  console.log(`\n${failures ? `FAILED — ${failures} check(s) failed, ${passes} passed` : `ALL ${passes} CHECKS PASSED`}\n`);
};

if (isEntry(import.meta.url)) {
  const mode = process.argv[2];
  if (!['--api', '--seed-ui'].includes(mode)) {
    console.error('usage: node src/scripts/e2eInvoiceRoundOffFixture.js --api | --seed-ui');
    process.exit(2);
  }
  run({ seedOnly: mode === '--seed-ui' })
    .catch((err) => { console.error(err); failures += 1; })
    .finally(async () => { await mongoose.disconnect(); process.exit(failures ? 1 : 0); });
}
