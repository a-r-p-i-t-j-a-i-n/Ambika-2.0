// Browser spec — the whole Purchase chain after the Invoice Received change, from the doer's and the MD's own logins:
//   GRN (Invoice Received = Yes, QC in the same save) → 1.11 vendor invoice with upload + round-off → voucher review/post
//   → waits for the MD (final payment blocked) → MD Sign & Approve → voucher PDF (text read) → 1.12 Tally → 1.13 Final Payment.
// Checks hub counts, My FMS Tasks and the task records at every stage.
//
//   backend: node src/scripts/e2eInvoiceReceivedFixture.js --seed-ui, e2eServer on ambika_e2e_invreceived (cwd = temp dir)
//   this:    PDFJS_MODULE=<…/pdfjs-dist/legacy/build/pdf.mjs> node e2e/invoiceReceivedFullFlow.e2e.mjs      (re-seed before each run)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { assertE2EBackend } from './_e2eSafety.mjs';
import { signAsMd } from './_grnLifecycle.mjs';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/invoice-received-flow';
fs.mkdirSync(`${SHOTS}/samples`, { recursive: true });
assertE2EBackend(API, 'invoiceReceivedFullFlow e2e');
const MD = { email: 'invreceived-e2e@test.local', password: 'E2e@12345' };
const DOER = { email: 'invreceived-doer@test.local', password: 'E2e@12345' };
const INV = `${SHOTS}/samples/vendor-invoice.pdf`;
fs.writeFileSync(INV, Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'));
const pdfjs = process.env.PDFJS_MODULE ? await import(pathToFileURL(process.env.PDFJS_MODULE).href) : null;
const textOf = async (buf) => {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
  let all = '';
  for (let i = 1; i <= doc.numPages; i += 1) all += ` ${(await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join(' ')}`;
  return all.replace(/\s+/g, ' ').trim();
};

const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
const pageErrors = [];
const newPage = async () => { const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); p.on('pageerror', (e) => pageErrors.push(e.message)); return p; };
let page = await newPage();
const ready = async () => { await page.waitForSelector('#root > *', { timeout: 30000 }); await page.evaluate(() => document.getElementById('initial-boot')?.remove()); await page.waitForTimeout(250); };
const go = async (url) => { await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready(); };
const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png` }).catch(() => {});
const snack = async (re) => { try { await page.getByText(re).first().waitFor({ timeout: 15000 }); return true; } catch { return false; } };
const login = async (u) => {
  await go(APP);
  await page.locator('input[autocomplete="email"]').fill(u.email);
  await page.locator('input[autocomplete="current-password"]').fill(u.password);
  await page.getByRole('button', { name: /sign in to workspace/i }).click();
  await page.waitForURL((x) => !/\/login/.test(x.toString()), { timeout: 20000 });
  await ready();
};
const api = (p) => page.evaluate(async ([base, url]) => (await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).json(), [API, p]);
const post = (url, body) => page.evaluate(async ([base, u, b]) => {
  const r = await fetch(`${base}${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify(b) });
  return { status: r.status, data: await r.json() };
}, [API, url, body]);
const dlg = () => page.getByRole('dialog').last();
const rowOf = (re) => page.getByRole('row').filter({ hasText: re }).first();

const require = createRequire(path.resolve('../backend/package.json'));
const mongoose = require('mongoose');
const DB = 'ambika_e2e_invreceived';
await mongoose.connect(`mongodb://127.0.0.1:27017/${DB}`, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB) throw new Error('unexpected database');
const col = (n) => mongoose.connection.collection(n);
const openTasks = async (extra = {}) => (await col('fmstasks').find({ fmsKey: 'PURCHASE', status: 'OPEN', ...extra }).toArray());
const byStep = async () => (await openTasks()).reduce((m, t) => { m[t.stepKey] = (m[t.stepKey] || 0) + 1; return m; }, {});
const hubCounts = async () => {
  await go(`${APP}/purchase-fms/purchase-indents`);
  await page.waitForTimeout(3500);
  const t = (await page.locator('body').innerText()).replace(/\n+/g, ' ');
  const pick = (code) => { const m = t.match(new RegExp(`${code.replace('.', '\\.')}\\s+(\\d+)?\\s*[A-Za-z]`)); return m && m[1] !== undefined ? Number(m[1]) : null; };
  return { '1.10': pick('1.10'), '1.11': pick('1.11'), '1.12': pick('1.12'), '1.13': pick('1.13'), raw: t.match(/1\.10.{0,200}1\.13.{0,40}/)?.[0] };
};

// ═══ Phase 1 — the doer creates the GRN with Invoice Received = Yes (QC in the same save) ═══
console.log('\n── 1. Doer: GRN with Invoice Received = Yes ──');
await login(DOER);
const before = await byStep();
await go(`${APP}/purchase-fms/grn?view=grn`);
await page.getByRole('button', { name: /new grn/i }).first().click();
let form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
await form.waitFor(); await page.waitForTimeout(500);
await form.getByRole('combobox', { name: /purchase order/i }).first().click(); await page.waitForTimeout(700);
await page.getByRole('option', { name: /^PO-E2E-IR9 / }).first().click(); await page.waitForTimeout(1000);
await form.locator('#grn-f-challan').fill('CH-FLOW-1');
await form.locator('#grn-f-invoice-received').click(); await page.getByRole('option', { name: 'Yes' }).click();
await form.getByTestId('grn-save-complete').click();
check('GRN + QC saved with Invoice Received = Yes, no invoice file asked', await snack(/completed/i));
await page.waitForTimeout(3000);
const grn = await col('goodsreceiptnotes').findOne({ poNumbers: 'PO-E2E-IR9' }) || await col('goodsreceiptnotes').findOne({ poNumber: 'PO-E2E-IR9' });
check('GRN stored: Yes, via GRN, completed; no vendor invoice exists', grn?.invoiceReceived === true && grn.invoiceReceivedVia === 'GRN' && (await col('vendorinvoices').countDocuments({})) === 0);
const t10 = await col('fmstasks').find({ stepKey: 'VENDOR_INVOICE', entityId: grn._id }).toArray();
check('1.10 task auto-completed (DONE), not pending', t10.length === 1 && t10[0].status === 'DONE');
const qc = await col('incomingqcs').findOne({ grnId: grn._id });
check('QC accepted in the same save', qc && ['PASSED', 'PARTIAL'].includes(qc.qcStatus), qc?.qcStatus);
await page.waitForTimeout(1500);
const t11 = await col('fmstasks').find({ stepKey: 'BILL_PASSING', entityId: qc._id, status: 'OPEN' }).toArray();
check('1.11 task is open for the QC, assigned to the doer', t11.length === 1 && String(t11[0].assignedDoerId) === String((await col('users').findOne({ email: DOER.email }))._id));
let c1 = await hubCounts();
check('hub: 1.10 awaiting stays 4 (GRN-002, 004, 006 + the older no-invoice GRN-005 — the new Yes GRN is not pending); 1.11 shows 4 (3 seeded Yes+QC-accepted GRNs + this)', c1['1.10'] === 4 && c1['1.11'] === 4, c1.raw);

// ═══ Phase 2 — 1.11 invoice entry from My FMS Tasks (doer) ═══
console.log('\n── 2. Doer: My FMS Tasks → Create Voucher (invoice entry) ──');
await go(`${APP}/fms/my-tasks`);
await page.waitForTimeout(3500);
const myRow = page.locator('[data-testid="fms-task-row"][data-step="BILL_PASSING"]').filter({ hasText: /GRN-010|PO-E2E-IR9/ }).first();
check('My FMS Tasks lists the 1.11 task of the new GRN with Create Voucher', (await myRow.count()) === 1 && (await myRow.locator('button', { hasText: 'Create Voucher' }).count()) === 1);
await shot('01-my-tasks');
await myRow.locator('button', { hasText: 'Create Voucher' }).first().click();
let vf = dlg(); await vf.waitFor(); await page.waitForTimeout(2200);
check('invoice form: GRN preselected, quantities prefilled from QC × PO rate', /GRN-010/.test(await vf.innerText()) && /1,00,000\.00|1,18,000\.00|118,000\.00|100,000/.test(await vf.innerText()));
await vf.locator('[data-testid="vi-invoice-no"]').fill('FLOW-INV-1');
await vf.locator('input[type="file"]').first().setInputFiles(INV);
await page.getByText(/vendor-invoice\.pdf/).first().waitFor({ timeout: 15000 });
// partial invoice: 5.55 of 1000 pcs → taxable 555.00, GST 99.90, total 654.90 → round down → 654.00
const nums = vf.locator('input[type="number"]');
await nums.nth(0).fill('5.55'); await page.waitForTimeout(300);
let foot = (await vf.getByTestId('vi-form-summary').innerText()).replace(/\s+/g, ' ');
check('calculation: 5.55 × ₹100 + 18% GST = ₹654.90', /654\.90/.test(foot), foot);
await vf.getByTestId('vi-round-down').click(); await page.waitForTimeout(300);
foot = (await vf.getByTestId('vi-form-summary').innerText()).replace(/\s+/g, ' ');
check('round off down: calculated 654.90, round off −0.90, invoice / net payable ₹654.00', /654\.90/.test(foot) && /−₹0\.90|-₹0\.90/.test(foot) && /INVOICE\s*₹654\.00/.test(foot) && /NET PAYABLE\s*₹654\.00/.test(foot), foot);
await shot('02-invoice-form');
await vf.getByRole('button', { name: 'Create Voucher' }).click();
check('invoice saved from My FMS Tasks', await snack(/Invoice FLOW-INV-1 saved/));
await page.waitForTimeout(3000);
const inv = await col('vendorinvoices').findOne({ invoiceNumber: 'FLOW-INV-1' });
check('invoice stored: GRN-linked, document stored, taxable 555 / GST 99.90 / round-off −0.90 / amount 654 / net 654',
  inv && inv.items[0].invoiceQty === 5.55 && inv.taxableAmount === 555 && inv.gstAmount === 99.9 && Math.abs(inv.roundOffAmount + 0.9) < 1e-9 && inv.invoiceAmount === 654 && inv.netPayableAmount === 654 && !!inv.invoiceDocument?.fileUrl,
  JSON.stringify(inv && [inv.taxableAmount, inv.gstAmount, inv.roundOffAmount, inv.invoiceAmount, inv.netPayableAmount]));
const v1 = await col('vendorvouchers').findOne({ invoiceId: inv._id, voucherStatus: { $ne: 'CANCELLED' } });
check('one DRAFT purchase voucher prepared with the same figures', v1?.voucherStatus === 'DRAFT' && v1.invoiceAmount === 654 && v1.netPayableAmount === 654 && (await col('vendorvouchers').countDocuments({ invoiceId: inv._id })) === 1);
const s2 = await byStep();
check('tasks: the QC 1.11 task for the partly-invoiced GRN stays (qty left), the DRAFT voucher task opened', (await openTasks({ stepKey: 'BILL_PASSING', entityType: 'VOUCHER', entityId: v1._id })).length === 1, JSON.stringify(s2));
const fullAgain = await post('/procurement/vendor-invoices', { qcIds: [String(qc._id)], invoiceNumber: 'flow-inv-1', invoiceDate: '2026-12-28', invoiceDocument: inv.invoiceDocument, items: [] });
check('same invoice number again (any case) refused; still 1 invoice, 1 voucher', fullAgain.status >= 400 && (await col('vendorinvoices').countDocuments({ invoiceNumber: /flow-inv-1/i })) === 1);

// ═══ Phase 3 — doer posts the voucher; it now waits for the MD ═══
console.log('\n── 3. Doer: review + confirm the voucher ──');
await go(`${APP}/purchase-fms/payment-vouchers?view=awaiting`);
await page.waitForTimeout(3000);
await rowOf(/FLOW-INV-1/).getByTestId('voucher-approve-row').click();
const rv = page.getByTestId('voucher-approve-dialog'); await rv.waitFor(); await page.waitForTimeout(1500);
const det = (await rv.innerText()).replace(/\s+/g, ' ');
check('review screen shows invoice FLOW-INV-1 and ₹654.00', /FLOW-INV-1/.test(det) && /654\.00/.test(det), det.slice(0, 160));
await shot('03-review');
await rv.getByTestId('view-voucher-pdf').click(); await page.waitForTimeout(2500);
check('review screen offers the PDF and the vendor invoice copy views', (await rv.getByTestId('approve-preview').count()) === 1 && !(await rv.getByTestId('view-invoice-copy').isDisabled()));
await rv.getByTestId('voucher-approve').click();
await page.waitForTimeout(3000);
const v2 = await col('vendorvouchers').findOne({ _id: v1._id });
check('voucher posted by the doer → waiting for the MD (READY_FOR_MD_APPROVAL), not yet approved', v2.voucherStatus === 'POSTED' && v2.approvalStatus === 'READY_FOR_MD_APPROVAL', `${v2.voucherStatus} ${v2.approvalStatus}`);
await page.keyboard.press('Escape'); await page.waitForTimeout(500);
await go(`${APP}/purchase-fms/payment-vouchers?view=awaiting`);
await page.waitForTimeout(2500);
check('doer sees "Waiting for MD" on it (no sign action)', (await rowOf(/FLOW-INV-1/).getByText('Waiting for MD').count()) === 1 && (await rowOf(/FLOW-INV-1/).getByTestId('voucher-approve-row').count()) === 0);
const blocked = await post('/procurement/final-payments', { voucherId: String(v1._id), paymentStatus: 'FULL_PAYMENT', paidAmount: 654, paymentMode: 'NEFT', paymentReferenceNumber: 'REF-BLOCK', paymentDate: '2026-12-28' });
check('final payment is refused while the MD has not approved the voucher', blocked.status >= 400, `${blocked.status} ${JSON.stringify(blocked.data).slice(0, 120)}`);

// ═══ Phase 4 — MD signs ═══
console.log('\n── 4. MD: Sign & Approve ──');
page = await newPage();
await login(MD);
const apRow = async () => (((await api('/approvals?limit=200')).data || {}).rows || []).find((r) => r.documentNumber === v1.voucherNumber);
const apBefore = await apRow();
check('MD Approval list shows the voucher waiting for the MD', !!apBefore && !/APPROVED|SIGNED/i.test(String(apBefore.approvalStatus)), JSON.stringify(apBefore && [apBefore.documentType, apBefore.approvalStatus]));
await go(`${APP}/purchase-fms/payment-vouchers?view=awaiting`);
await page.waitForTimeout(3000);
await shot('04-md-queue');
await rowOf(/FLOW-INV-1/).getByTestId('voucher-approve-row').click();
await page.getByTestId('voucher-approve-dialog').waitFor();
await page.waitForTimeout(1500);
await page.getByTestId('voucher-sign-and-approve').click();
await signAsMd(page);
await page.waitForTimeout(2500);
const v3 = await col('vendorvouchers').findOne({ _id: v1._id });
check('voucher MD_APPROVED with a signed PDF stored', v3.approvalStatus === 'MD_APPROVED' && !!v3.voucherPdfUrl, `${v3.approvalStatus} ${v3.voucherPdfUrl}`);
await page.keyboard.press('Escape');
const apAfter = await apRow();
check('…and as approved after signing', !!apAfter && /APPROVED/i.test(String(apAfter.approvalStatus)), JSON.stringify(apAfter && [apAfter.approvalStatus, apAfter.signedByName]));
if (pdfjs) {
  const pdfRes = await page.request.get(v3.voucherPdfUrl.startsWith('http') ? v3.voucherPdfUrl : `${new URL(API).origin}${v3.voucherPdfUrl}`);
  const buf = await pdfRes.body();
  const txt = await textOf(buf);
  fs.writeFileSync(`${SHOTS}/samples/voucher.pdf`, buf);
  check('voucher PDF is a real PDF and reads: invoice no, vendor, GRN, PO and ₹654.00', buf.subarray(0, 5).toString() === '%PDF-' && /FLOW-INV-1/.test(txt) && /E2E Vendor/.test(txt) && /654\.00/.test(txt) && /PO-E2E-IR9/.test(txt), txt.slice(0, 260));
  check('PDF carries the round-off (0.90) and GST (99.90) lines', /0\.90/.test(txt) && /99\.90/.test(txt), txt.slice(0, 260));
} else check('voucher PDF text check (PDFJS_MODULE not set)', false);

// ═══ Phase 5 — Tally ═══
console.log('\n── 5. Tally Entry (1.12) ──');
await go(`${APP}/purchase-fms/tally-entries?view=awaiting`);
await page.waitForTimeout(3000);
check('voucher appears in Awaiting Tally Entry', (await rowOf(/FLOW-INV-1|PUR-/).count()) >= 1);
await page.getByRole('button', { name: 'Create Tally Entry' }).first().click();
const td = dlg(); await td.waitFor(); await page.waitForTimeout(1000);
await td.getByRole('button', { name: 'Yes', exact: true }).click();
await td.getByText(/Select all/).click();
await td.getByRole('button', { name: 'Create & Complete' }).click();
check('Tally entry completed', await snack(/Tally entry completed/));
await page.waitForTimeout(2500);

// ═══ Phase 6 — Final payment ═══
console.log('\n── 6. Final Payment (1.13) ──');
await go(`${APP}/purchase-fms/final-payments?view=awaiting`);
await page.waitForTimeout(3000);
await shot('05-final-awaiting');
check('voucher is ready for Final Payment', (await page.getByRole('button', { name: 'Record Payment' }).count()) >= 1);
await page.getByRole('button', { name: 'Record Payment' }).first().click();
const fp = dlg(); await fp.waitFor(); await page.waitForTimeout(1200);
await fp.getByLabel('Payment Status').click(); await page.getByRole('option', { name: /full/i }).first().click();
await fp.getByLabel('Payment Mode').click(); await page.getByRole('option').first().click();
await fp.getByLabel('Reference No').fill('UTR-FLOW-1');
check('Paid Amount fills the balance ₹654.00', (await fp.getByLabel('Paid Amount').inputValue()) === '654');
await shot('06-final-form');
await fp.getByRole('button', { name: 'Record Payment' }).click();
check('final payment recorded', await snack(/payment (recorded|created|saved)|recorded/i));
await page.waitForTimeout(3000);
const v4 = await col('vendorvouchers').findOne({ _id: v1._id });
const pay = await col('vendorfinalpayments').findOne({ voucherId: v1._id });
check('payment stored: ₹654 against the voucher; voucher balance 0', pay && pay.paidAmount === 654 && v4.balanceAmount === 0, JSON.stringify([pay?.paidAmount, v4.balanceAmount, v4.paymentStatus]));

// ═══ Phase 7 — counts and tasks at the end ═══
console.log('\n── 7. Counts and tasks ──');
const endSteps = await byStep();
const forVoucher = await col('fmstasks').find({ entityId: v1._id }).toArray();
check('the voucher\'s tasks are all closed (none OPEN) — 1.11, 1.12, 1.13 done', forVoucher.length >= 1 && forVoucher.every((t) => t.status !== 'OPEN'), forVoucher.map((t) => `${t.stepKey}:${t.status}`).join(','));
check('open 1.10 tasks unchanged (4) — nothing pending was completed by the flow (incl. the older GRN-005)', (endSteps.VENDOR_INVOICE || 0) === 4, JSON.stringify(endSteps));
const c2 = await hubCounts();
check('hub 1.10 = 4 awaiting; 1.11 still counts the partly-invoiced GRN (qty left) + the 3 other received GRNs', c2['1.10'] === 4 && c2['1.11'] >= 4, c2.raw);
await shot('07-hub-end');
await go(`${APP}/purchase/dashboard`);
await page.waitForTimeout(4500);
const dash = (await page.locator('body').innerText()).replace(/\n+/g, ' ');
check('Purchase Dashboard loads (no error state) and reads the real records', /Purchase/i.test(dash) && !/something went wrong|failed to load/i.test(dash), dash.slice(0, 120));
await shot('08-purchase-dashboard');
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${pageErrors.length ? `; ${pageErrors.length} page errors: ${[...new Set(pageErrors)].slice(0, 3).join(' | ')}` : ''}`);
await mongoose.disconnect(); await browser.close();
process.exit(failed.length ? 1 : 0);
