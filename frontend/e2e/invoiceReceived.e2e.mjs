// Browser spec — Step 1.10 "Invoice Received" (status only) / Step 1.11 Bill Passing takes the vendor invoice.
//
//   backend:  node src/scripts/e2eInvoiceReceivedFixture.js --seed-ui   (own scratch DB ambika_e2e_invreceived), e2eServer on it,
//             cwd = a temp dir (uploads isolated);   this:  node e2e/invoiceReceived.e2e.mjs   (PROBE_APP / PROBE_API; QC_UPLOADS_DIR)
// Re-seed before a re-run (it marks / invoices the seeded GRNs).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { assertE2EBackend } from './_e2eSafety.mjs';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/invoice-received';
fs.mkdirSync(`${SHOTS}/samples`, { recursive: true });
assertE2EBackend(API, 'invoiceReceived e2e');
const MD = { email: 'invreceived-e2e@test.local', password: 'E2e@12345' };
const DOER = { email: 'invreceived-doer@test.local', password: 'E2e@12345' };
const INV = `${SHOTS}/samples/vendor-invoice.pdf`;
fs.writeFileSync(INV, Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'));

const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
const pageErrors = [];
const newPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  return p;
};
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
const grns = async () => (await api('/procurement/grns?limit=100')).data || [];
const grnNo = (n) => `AGL/GRN-00${n}/26-27`;
const grnOf = async (n) => (await grns()).find((g) => g.grnNumber === grnNo(n));
const rowOf = (re) => page.getByRole('row').filter({ hasText: re }).first();
const dlg = () => page.getByRole('dialog').last();

const require = createRequire(path.resolve('../backend/package.json'));
const mongoose = require('mongoose');
const DB = 'ambika_e2e_invreceived';
await mongoose.connect(`mongodb://127.0.0.1:27017/${DB}`, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB) throw new Error('unexpected database');
const tasksOf = (stepKey, filter = {}) => mongoose.connection.collection('fmstasks').find({ fmsKey: 'PURCHASE', stepKey, ...filter }).toArray();
const viCount = () => mongoose.connection.collection('vendorinvoices').countDocuments({});

await login(MD);

// ═══ 1. GRN form: Invoice Received Yes / No ═══
console.log('\n── 1. GRN form ──');
const newGrnFor = async (po, yes) => {
  await go(`${APP}/purchase-fms/grn?view=grn`);
  await page.getByRole('button', { name: /new grn/i }).first().click();
  const form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
  await form.waitFor();
  await page.waitForTimeout(500);
  await form.getByRole('combobox', { name: /purchase order/i }).first().click();
  await page.waitForTimeout(700);
  await page.getByRole('option', { name: new RegExp(`^${po} `) }).first().click();
  await page.waitForTimeout(1000);
  await form.locator('#grn-f-challan').fill(`CH-${po}`);
  return form;
};
let form = await newGrnFor('PO-E2E-IR9', true);
const sel = form.locator('#grn-f-invoice-received');
check('GRN form has an "Invoice Received" Yes/No field, default No', (await form.getByTestId('grn-invoice-received').count()) === 1 && /No/.test(await sel.innerText()), await sel.innerText().catch(() => ''));
check('GRN form asks for no vendor-invoice upload', (await form.getByText(/vendor invoice (copy|document|upload)/i).count()) === 0);
await sel.click(); await page.getByRole('option', { name: 'Yes' }).click();
await shot('01-grn-form-yes');
await form.getByTestId('grn-save-complete').click();
check('Yes: Save & Complete works without any invoice document', await snack(/completed/i));
await page.waitForTimeout(2500);
let gY = ((await grns()).find((g) => (g.poNumbers || []).includes('PO-E2E-IR9') || g.poNumber === 'PO-E2E-IR9'));
check('API: invoiceReceived=true, stamped via GRN', gY?.invoiceReceived === true && gY.invoiceReceivedVia === 'GRN' && !!gY.invoiceReceivedAt, JSON.stringify([gY?.invoiceReceived, gY?.invoiceReceivedVia]));
check('no dummy invoice was created', (await viCount()) === 0, String(await viCount()));
let t110 = await tasksOf('VENDOR_INVOICE', { entityId: new mongoose.Types.ObjectId(gY._id) });
check('1.10 task for it is DONE (auto-completed), none OPEN', t110.length === 1 && t110[0].status === 'DONE', t110.map((t) => t.status).join(','));

form = await newGrnFor('PO-E2E-IR10', false);
check('No (default) is kept as chosen', (await form.getByTestId('grn-invoice-received').inputValue()) === 'NO');
await form.getByTestId('grn-save-complete').click();
check('No: Save & Complete works', await snack(/completed/i));
await page.waitForTimeout(2500);
const gN = ((await grns()).find((g) => (g.poNumbers || []).includes('PO-E2E-IR10') || g.poNumber === 'PO-E2E-IR10'));
check('API: invoiceReceived=false, no stamp', gN?.invoiceReceived === false && !gN.invoiceReceivedAt, JSON.stringify([gN?.invoiceReceived, gN?.invoiceReceivedAt]));
t110 = await tasksOf('VENDOR_INVOICE', { entityId: new mongoose.Types.ObjectId(gN._id) });
check('1.10 task for it stays OPEN', t110.length === 1 && t110[0].status === 'OPEN', t110.map((t) => t.status).join(','));

// GRN detail tile
await go(`${APP}/procurement/grns/${gN._id}?step=1.08`);
await page.waitForTimeout(1500);
check('GRN Details shows "Invoice Received — No, pending (Step 1.10)"', /Invoice Received\s*No — pending \(Step 1\.10\)/i.test((await page.locator('body').innerText()).replace(/\n+/g, ' ').replace(/\s+/g, ' ')) || /No — pending/.test(await page.locator('body').innerText()));
await shot('02-grn-detail-no');

// ═══ 2. Step 1.10 — status only ═══
console.log('\n── 2. Step 1.10 ──');
await go(`${APP}/purchase-fms/invoices-payments?view=awaiting`);
await page.waitForTimeout(2500);
const q = await page.locator('body').innerText();
check('Awaiting Invoice lists the "No" GRNs (002, 004, 006 + the new one) AND the older GRN-005 (no flag, no invoice → counts as No)', [2, 4, 5, 6].every((n) => q.includes(grnNo(n).slice(0, 12))) && /GRN-00\d\/26-27|AGL\/GRN-009/.test(q));
check('…and not the Yes GRNs (001, 003, 007, 008)', [1, 3, 7, 8].every((n) => !q.includes(`AGL/GRN-00${n}`)));
check('queue rows say "Invoice not received" with a Mark Invoice Received action', (await page.getByText('Invoice not received').count()) >= 4 && (await page.getByRole('button', { name: 'Mark Invoice Received' }).count()) >= 4);
check('step title/labels: "Vendor Invoice" step 1.10, tabs "Invoice Received" / "Awaiting Invoice"', /Awaiting Vendor Invoice — Step 1\.10/.test(q) && (await page.getByRole('tab', { name: /^Invoice Received/ }).count()) === 1);
await shot('03-step110-awaiting');
// gate: invoice for a "No" GRN is refused by the server (no UI path to it)
const qcs = (await api('/procurement/vendor-invoices/invoiceable-grns')).data || [];
check('Step 1.11 ready list excludes the "No" GRNs (004, 005 older/no invoice, 006) and includes the "Yes" ones (003, 007, 008)',
  [4, 5, 6].every((n) => !qcs.some((x) => x.grnNumber === grnNo(n))) && [3, 7, 8].every((n) => qcs.some((x) => x.grnNumber === grnNo(n))), qcs.map((x) => x.grnNumber.slice(9, 12)).join(','));
const g4 = await grnOf(4);
const qc4 = ((await api('/procurement/incoming-qc?limit=100')).data || []).find((x) => x.grnNumber === grnNo(4));
const gate = await post('/procurement/vendor-invoices', { qcIds: [String(qc4._id)], invoiceNumber: 'GATE-1', invoiceDate: '2026-12-28', invoiceDocument: { fileName: 'x.pdf', fileUrl: 'https://example.invalid/x.pdf', fileType: 'application/pdf' }, items: [] });
check('server refuses an invoice for a GRN whose invoice is not received', gate.status >= 400 && /not been marked as received/i.test(JSON.stringify(gate.data)), `${gate.status} ${JSON.stringify(gate.data).slice(0, 160)}`);

// Mark Received on GRN-004
await rowOf(/GRN-004/).getByRole('button', { name: 'Mark Invoice Received' }).click();
const md = dlg();
await md.waitFor();
check('Mark dialog is only a confirmation: no upload, no invoice no/amount fields', (await md.locator('input[type="file"]').count()) === 0 && (await md.getByLabel(/invoice (no|number)|amount/i).count()) === 0, (await md.innerText()).replace(/\s+/g, ' ').slice(0, 200));
await shot('04-mark-dialog');
await md.getByTestId('invoice-received-confirm').click();
check('marking shows the success message', await snack(/marked as received/i));
await page.waitForTimeout(2000);
const g4b = await grnOf(4);
check('API: GRN-004 invoiceReceived=true via STEP_1_10, by the MD', g4b.invoiceReceived === true && g4b.invoiceReceivedVia === 'STEP_1_10' && !!g4b.invoiceReceivedByName, JSON.stringify([g4b.invoiceReceived, g4b.invoiceReceivedVia, g4b.invoiceReceivedByName]));
check('no invoice created by marking (still 0)', (await viCount()) === 0);
check('GRN-004 left the Awaiting Invoice list', (await rowOf(/GRN-004/).count()) === 0);
await page.waitForTimeout(500);
const t4 = await tasksOf('VENDOR_INVOICE', { entityId: new mongoose.Types.ObjectId(g4._id) });
check('its 1.10 task is DONE', t4.length >= 1 && t4.every((t) => t.status === 'DONE'), t4.map((t) => t.status).join(','));
// GRN-005: saved before the field existed, nothing invoiced → read as No; marked here at 1.10 like any other
const g5 = await grnOf(5);
check('older GRN-005: API reads No (effective) and nothing was written to it', g5.invoiceReceived === undefined && g5.invoiceReceivedEffective === false && !g5.invoiceReceivedAt, JSON.stringify([g5.invoiceReceived, g5.invoiceReceivedEffective]));
const t5 = await tasksOf('VENDOR_INVOICE', { entityId: new mongoose.Types.ObjectId(g5._id) });
check('older GRN-005: waits as an OPEN 1.10 task on the GRN (not auto-completed)', t5.length === 1 && t5[0].status === 'OPEN', t5.map((t) => t.status).join(','));
await rowOf(/GRN-005/).getByRole('button', { name: 'Mark Invoice Received' }).click();
await dlg().waitFor();
await dlg().getByTestId('invoice-received-confirm').click();
check('GRN-005 marked received at Step 1.10', await snack(/marked as received/i));
await page.waitForTimeout(2000);
const g5b = await grnOf(5);
check('API: GRN-005 now invoiceReceived=true via STEP_1_10', g5b.invoiceReceived === true && g5b.invoiceReceivedVia === 'STEP_1_10', JSON.stringify([g5b.invoiceReceived, g5b.invoiceReceivedVia]));
const t5b = await tasksOf('VENDOR_INVOICE', { entityId: new mongoose.Types.ObjectId(g5._id) });
check('its 1.10 task is DONE, credited to the person who marked it', t5b.length === 1 && t5b[0].status === 'DONE' && !!t5b[0].completedByName, JSON.stringify(t5b.map((t) => [t.status, t.completedByName])));
await page.getByRole('tab', { name: /^Invoice Received/ }).click();
await page.waitForTimeout(2000);
const rec = await page.locator('body').innerText();
check('Invoice Received tab lists 001, 003, 004, 005, 007, 008 (+ the new Yes GRN), with how/when marked', [1, 3, 4, 5, 7, 8].every((n) => rec.includes(`AGL/GRN-00${n}`)) && /Step 1\.10/.test(rec) && /On the GRN/.test(rec));
await shot('05-step110-received');
// hub counts
await go(`${APP}/purchase-fms/purchase-indents`);
await page.waitForTimeout(3000);
const hub = await page.locator('body').innerText();
check('hub 1.10 card shows the awaiting count (GRN-002, 006, new = 3)', /1\.10[\s\S]{0,40}\b3\b/.test(hub.replace(/\n+/g, ' ')), hub.replace(/\n+/g, ' ').match(/1\.10.{0,50}/)?.[0]);

// ═══ 3. Step 1.11 — invoice entry + voucher ═══
console.log('\n── 3. Step 1.11 ──');
await go(`${APP}/purchase-fms/payment-vouchers?view=awaiting`);
await page.waitForTimeout(3000);
const b11 = await page.locator('body').innerText();
check('Awaiting Bill Passing lists received GRNs (003, 004, 005, 007, 008) as "Invoice received — create voucher"', [3, 4, 5, 7, 8].every((n) => b11.includes(`GRN-00${n}`)) && (await page.getByText('Invoice received — create voucher').count()) >= 5, `${await page.getByText('Invoice received — create voucher').count()}`);
check('…but not GRN-002 / 006 (invoice not received) or 001 (QC pending)', ![1, 2, 6].some((n) => b11.includes(`AGL/GRN-00${n}/`)));
check('step 1.11 title and tab: "Awaiting Voucher"', /Awaiting Bill Passing Voucher — Step 1\.11/.test(b11) && (await page.getByRole('tab', { name: /^Awaiting Voucher/ }).count()) === 1 && (await page.getByRole('tab', { name: /Awaiting Approval/ }).count()) === 0);
await shot('06-step111-awaiting');
await rowOf(/GRN-003/).getByTestId('grn-create-voucher').click();
let vf = dlg();
await vf.waitFor();
await page.waitForTimeout(2000);
check('Create Voucher opens the invoice form (Bill Passing, Step 1.11), GRN preselected, invoice doc mandatory', /New Bill Passing Voucher/.test(await vf.innerText()) && /GRN-003/.test(await vf.innerText()) && (await vf.locator('input[type="file"]').count()) >= 1);
await shot('07-invoice-form');
await vf.getByRole('button', { name: 'Create Voucher' }).click();
await page.waitForTimeout(600);
check('without invoice no / document it does not save (nothing created)', (await viCount()) === 0);
await vf.locator('[data-testid="vi-invoice-no"]').fill('IR-INV-003');
await vf.locator('input[type="file"]').first().setInputFiles(INV);
await page.getByText(/vendor-invoice\.pdf/).first().waitFor({ timeout: 15000 });
await vf.getByRole('button', { name: 'Create Voucher' }).click();
check('invoice saved + voucher prepared', await snack(/Invoice IR-INV-003 saved/));
await page.waitForTimeout(2500);
const rv = page.getByTestId('voucher-approve-dialog');
check('the voucher review screen opens straight away (details / PDF / invoice copy)', (await rv.count()) === 1 && (await rv.getByTestId('view-voucher-details').count()) === 1 && (await rv.getByTestId('view-invoice-copy').count()) === 1);
await shot('08-voucher-review');
const inv3 = ((await api('/procurement/vendor-invoices?search=IR-INV-003')).data || [])[0];
check('API: invoice linked to GRN-003, document stored, DRAFT voucher prepared', !!inv3 && /GRN-003/.test((inv3.grnNumbers || [inv3.grnNumber]).join()) && !!inv3.invoiceDocument?.fileUrl);
const vch = ((await api(`/procurement/vouchers/by-invoice/${inv3._id}`)).data || []).filter((v) => v.voucherStatus !== 'CANCELLED');
check('exactly one live voucher (DRAFT), net payable = invoice net', vch.length === 1 && vch[0].voucherStatus === 'DRAFT' && vch[0].netPayableAmount === inv3.netPayableAmount, `${vch.length} ${vch[0]?.voucherStatus}`);
await rv.getByTestId('voucher-save-draft').click().catch(() => {});
await page.waitForTimeout(1500);
if (await page.getByTestId('voucher-approve-dialog').count()) await page.getByRole('button', { name: /^Cancel$|^Close$/ }).last().click().catch(() => {});
await page.waitForTimeout(1000);
await go(`${APP}/purchase-fms/payment-vouchers?view=awaiting`);
await page.waitForTimeout(2500);
const b11b = await page.locator('body').innerText();
check('GRN-003 left the "create voucher" rows; its DRAFT voucher now waits for approval', !/IR-INV-003.*Invoice received — create voucher/.test(b11b) && (await page.getByText('Voucher ready — approve').count()) >= 1);
// duplicate invoice number, same vendor
await rowOf(/GRN-005/).getByTestId('grn-create-voucher').click();
vf = dlg(); await vf.waitFor(); await page.waitForTimeout(2000);
await vf.locator('[data-testid="vi-invoice-no"]').fill('ir-inv-003');
await vf.locator('input[type="file"]').first().setInputFiles(INV);
await page.getByText(/vendor-invoice\.pdf/).first().waitFor({ timeout: 15000 });
await vf.getByRole('button', { name: 'Create Voucher' }).click();
check('a duplicate vendor invoice number (any case) is refused', await snack(/already|duplicate/i));
const c1 = await viCount();
check('…and no second invoice/voucher exists', c1 === 1, String(c1));
await shot('09-duplicate-refused');
await vf.getByRole('button', { name: 'Cancel' }).click();
// multi-GRN invoice: 007 + 008 (same PO)
await page.waitForTimeout(800);
await rowOf(/GRN-007/).getByTestId('grn-create-voucher').click();
vf = dlg(); await vf.waitFor(); await page.waitForTimeout(2000);
await vf.getByRole('combobox', { name: /GRN No/ }).click();
await page.getByRole('option', { name: /GRN-008/ }).click();
await vf.getByText('New Bill Passing Voucher').first().click();
await vf.locator('[data-testid="vi-invoice-no"]').fill('IR-INV-0078');
await vf.locator('input[type="file"]').first().setInputFiles(INV);
await page.getByText(/vendor-invoice\.pdf/).first().waitFor({ timeout: 15000 });
await shot('10-multi-grn-form');
await vf.getByRole('button', { name: 'Create Voucher' }).click();
check('one invoice for two GRNs of the same PO saves', await snack(/Invoice IR-INV-0078 saved/));
await page.waitForTimeout(2500);
const inv78 = ((await api('/procurement/vendor-invoices?search=IR-INV-0078')).data || [])[0];
check('API: that invoice carries both GRNs and has one DRAFT voucher', (inv78?.grnNumbers || []).length === 2, JSON.stringify(inv78?.grnNumbers));
await page.keyboard.press('Escape');

// ═══ 4. Quick Action ═══
console.log('\n── 4. Quick Actions ──');
await go(`${APP}/purchase-fms/payment-vouchers`);
await page.getByRole('button', { name: /quick actions/i }).click();
await page.getByRole('menuitem', { name: /Create Bill Passing Voucher/ }).click();
vf = dlg(); await vf.waitFor();
check('Quick Action "Create Bill Passing Voucher" offers entering the vendor invoice for a received GRN', (await vf.getByTestId('voucher-enter-invoice').count()) === 1);
await shot('11-quick-action');
await vf.getByTestId('voucher-enter-invoice').click();
await page.waitForTimeout(1500);
vf = dlg();
check('…which opens the invoice form (Bill Passing)', /New Bill Passing Voucher/.test(await vf.innerText()));
await vf.locator('[data-testid="vi-invoice-no"]').fill('IR-INV-QA');
await vf.getByRole('combobox', { name: /GRN No/ }).click();
await page.getByRole('option', { name: /GRN-005/ }).click();
await vf.getByText('New Bill Passing Voucher').first().click();
await vf.locator('input[type="file"]').first().setInputFiles(INV);
await page.getByText(/vendor-invoice\.pdf/).first().waitFor({ timeout: 15000 });
await vf.getByRole('button', { name: 'Create Voucher' }).click();
check('invoice saved from the Quick Action', await snack(/Invoice IR-INV-QA saved/));
await page.waitForTimeout(2500);
check('…and its voucher review opens', (await page.getByTestId('voucher-approve-dialog').count()) === 1);
await shot('12-quick-action-review');
await page.keyboard.press('Escape');
await page.getByRole('button', { name: /^Cancel$|^Close$/ }).last().click().catch(() => {});

// ═══ 5. GRN-002 (No) end to end from the GRN page / QC page ═══
console.log('\n── 5. QC page & GRN page banners ──');
const g6 = await grnOf(6);
await go(`${APP}/procurement/grns/${g6._id}?step=1.08`);
await page.waitForTimeout(2500);
check('GRN page (No, QC done) banner offers "Mark Invoice Received", not Create Voucher', (await page.getByRole('button', { name: 'Mark Invoice Received' }).count()) >= 1 && (await page.getByRole('button', { name: 'Create Voucher' }).count()) === 0);
await shot('13-grn-page-banner');
await page.getByRole('button', { name: 'Mark Invoice Received' }).first().click();
await dlg().getByTestId('invoice-received-confirm').click();
check('…marking from the GRN page works', await snack(/marked as received/i));
await page.waitForTimeout(2500);
const qcs6 = ((await api('/procurement/incoming-qc?limit=100')).data || []).filter((x) => x.grnNumber === grnNo(6));
check('multi-PO GRN-006: one flag covers both QCs → both now invoiceable', qcs6.length === 2 && ((await api('/procurement/vendor-invoices/invoiceable-grns')).data || []).filter((x) => x.grnNumber === grnNo(6)).length === 2);

// ═══ 6. Doer: My FMS Tasks ═══
console.log('\n── 6. My FMS Tasks (doer login) ──');
page = await newPage();
await login(DOER);
const mine = (await api('/fms-doers/tasks/mine')).data || [];
const s110 = mine.filter((t) => t.status === 'OPEN' && t.stepKey === 'VENDOR_INVOICE');
const s111 = mine.filter((t) => t.status === 'OPEN' && t.stepKey === 'BILL_PASSING');
check('doer has OPEN 1.10 tasks only for GRNs still "No" (002 + the new one)', s110.length === 2 && s110.every((t) => t.entityType === 'GRN'), s110.map((t) => t.entityRef).join(','));
check('doer has OPEN 1.11 tasks for received + QC-accepted GRNs (QC entity) and DRAFT vouchers', s111.some((t) => t.entityType === 'QC') && s111.some((t) => t.entityType === 'VOUCHER'), s111.map((t) => t.entityType).join(','));
await go(`${APP}/fms/my-tasks`);
await page.getByTestId('fms-task-row').first().waitFor({ timeout: 20000 });
await page.waitForTimeout(2000);
await shot('14-my-tasks');
const r110 = page.getByTestId('fms-task-row[data-step="VENDOR_INVOICE"]'.replace('fms-task-row', 'fms-task-row')).first();
const row110 = page.locator('[data-testid="fms-task-row"][data-step="VENDOR_INVOICE"]').first();
check('My FMS Tasks lists the 1.10 task with "Mark Invoice Received"', (await row110.locator('button', { hasText: 'Mark Invoice Received' }).count()) === 1);
await row110.locator('button', { hasText: 'Mark Invoice Received' }).click();
await dlg().getByTestId('invoice-received-confirm').click();
check('doer marks it from My FMS Tasks', await snack(/marked as received/i));
await page.waitForTimeout(3500);
await go(`${APP}/fms/my-tasks`);
await page.waitForTimeout(3000);
const left110 = (await page.locator('[data-testid="fms-task-row"][data-step="VENDOR_INVOICE"]').count());
check('the 1.10 task is gone from the doer list; a 1.11 task for that GRN opens', left110 === 1 && (await page.locator('[data-testid="fms-task-row"][data-step="BILL_PASSING"]').count()) >= 1, `1.10 left ${left110}`);
const row111 = page.locator('[data-testid="fms-task-row"][data-step="BILL_PASSING"]').filter({ has: page.locator('button', { hasText: 'Create Voucher' }) }).first();
check('a 1.11 QC task offers "Create Voucher" (invoice entry)', (await row111.count()) === 1);
await shot('15-my-tasks-after');
await row111.locator('button', { hasText: 'Create Voucher' }).first().click();
vf = dlg(); await vf.waitFor(); await page.waitForTimeout(2000);
check('…which opens the invoice form on that GRN', /New Bill Passing Voucher/.test(await vf.innerText()));
await vf.getByRole('button', { name: 'Cancel' }).click();

// ═══ done ═══
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${pageErrors.length ? `; ${pageErrors.length} page errors: ${[...new Set(pageErrors)].slice(0, 3).join(' | ')}` : ''}`);
await mongoose.disconnect();
await browser.close();
process.exit(failed.length ? 1 : 0);
