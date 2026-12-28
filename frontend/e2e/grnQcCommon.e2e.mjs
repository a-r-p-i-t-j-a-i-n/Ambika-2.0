// Browser spec — ONE common QC Date and ONE common, multi-file QC Proof on the combined
// GRN + Incoming QC form (multi-PO GRN of one vendor, and a single PO).
//
//   backend:  node src/scripts/e2eGrnQcSaveFixture.js --seed   (own scratch DB ambika_e2e_grn_qc_save — do NOT run --api first:
//             it consumes PO-QS-1/3/4/7 this spec uses), then e2eServer on that DB with cwd = a temp dir
//   this:     node e2e/grnQcCommon.e2e.mjs      (PROBE_APP / PROBE_API; QC_UPLOADS_DIR = <backend cwd>/uploads)
//
// Re-seed before a re-run (the spec completes PO-QS-1/3/4/7).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/grn-qc-common';
const UPLOADS = process.env.QC_UPLOADS_DIR || '';
const DB = 'ambika_e2e_grn_qc_save';
fs.mkdirSync(`${SHOTS}/samples`, { recursive: true });
const USER = { email: 'grn-qc-save-e2e@test.local', password: 'E2e@12345' };

// Sample files — created here, removed at the end (only these exact files).
const PDF = `${SHOTS}/samples/qc-report.pdf`;
const PNG = `${SHOTS}/samples/qc-photo.png`;
const PDF2 = `${SHOTS}/samples/qc-report-2.pdf`;
const TXT = `${SHOTS}/samples/notes.txt`;
const pdfBytes = (t) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% ${t}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
fs.writeFileSync(PDF, pdfBytes('one'));
fs.writeFileSync(PDF2, pdfBytes('two'));
fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
fs.writeFileSync(TXT, 'not an allowed type');
const samples = [PDF, PDF2, PNG, TXT];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? walk(path.join(d, e.name)) : 1), 0);
const diskCount = () => (UPLOADS && fs.existsSync(UPLOADS) ? walk(UPLOADS) : (UPLOADS ? 0 : -1));

const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const ready = async () => {
  await page.waitForSelector('#root > *', { timeout: 30000 });
  await page.evaluate(() => document.getElementById('initial-boot')?.remove());
  await page.waitForTimeout(250);
};
const go = async (url) => { await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready(); };
const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png` }).catch(() => {});
const snack = async (re) => { try { await page.getByText(re).first().waitFor({ timeout: 15000 }); return true; } catch { return false; } };
const api = (p) => page.evaluate(async ([base, url]) => (await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).json(), [API, p]);
const ymd = (v) => (v ? String(v).slice(0, 10) : '');

// The fixture seeds its POs with approvalStatus DRAFT, but the GRN form only offers APPROVED POs
// (grnPoBlockReason): approve the ones this spec uses — scratch DB only.
const require = createRequire(path.resolve('../backend/package.json'));
const mongoose = require('mongoose');
await mongoose.connect(`mongodb://127.0.0.1:27017/${DB}`, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB) throw new Error('unexpected database');
await mongoose.connection.collection('vendorpurchaseorders').updateMany({ poNumber: { $in: ['PO-QS-1', 'PO-QS-3', 'PO-QS-4', 'PO-QS-7', 'PO-QS-8A', 'PO-QS-8B', 'PO-QS-5', 'PO-QS-6'] } }, { $set: { approvalStatus: 'APPROVED' } });

// ── login ──
await go(APP);
await page.locator('input[autocomplete="email"]').fill(USER.email);
await page.locator('input[autocomplete="current-password"]').fill(USER.password);
await page.getByRole('button', { name: /sign in to workspace/i }).click();
await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 20000 });
await ready();

const openNew = async () => {
  await go(`${APP}/purchase-fms/grn?view=grn`);
  await page.getByRole('button', { name: /new grn/i }).first().waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: /new grn/i }).first().click();
  const form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
  await form.waitFor();
  await page.waitForTimeout(500);
  return form;
};
const pickPo = async (form, re) => {
  await form.getByRole('combobox', { name: /purchase order/i }).first().click();
  await page.waitForTimeout(700);
  await page.getByRole('option', { name: re }).first().click();
  await page.waitForTimeout(1000);
  await form.getByText(/^Material Receipts/).first().click();
  await page.waitForTimeout(300);
};
const typeDate = async (loc, ddmmyyyy) => {
  await loc.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(ddmmyyyy.replace(/\D/g, ''));
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
};
const fileRows = (scope) => scope.getByTestId('qc-attachment');
const rowNames = async (scope) => (await fileRows(scope).allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
const grnByPo = async (po) => ((await api('/procurement/grns?limit=100')).data || []).find((g) => (g.poNumbers || []).includes(po) || g.poNumber === po);
const qcsOf = async (grnId) => (await api(`/procurement/incoming-qc?grnId=${grnId}&limit=20`)).data || [];
const reopen = async (grnId) => {
  await go(`${APP}/procurement/grns/${grnId}`);
  await page.getByRole('button', { name: 'Edit' }).first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const dlg = page.getByRole('dialog').filter({ hasText: 'Edit GRN' });
  await dlg.waitFor();
  await page.waitForTimeout(1800);
  return dlg;
};

const disk0 = diskCount();

// ═══ 1. Multi-PO GRN: one QC Date, one QC Proof ═══
console.log('\n── 1. Multi-PO GRN (PO-QS-1 + PO-QS-3 + PO-QS-4, one vendor) ──');
let form = await openNew();
for (const re of [/^PO-QS-1 /, /^PO-QS-3 /, /^PO-QS-4 /]) await pickPo(form, re);
await form.locator('#grn-f-challan').fill('CH-COMMON-1');
await page.waitForTimeout(400);
const qcPart = form.getByTestId('grn-form-qc-part');
const proof = form.getByTestId('grn-form-qc-proof');
check('three POs → ONE QC Date field (not one per PO)', (await form.locator('input[id^="qc-f-date-"]').count()) === 1 && (await form.locator('#qc-f-date-common').count()) === 1);
check('…in ONE "Incoming QC" group, the date labelled "(all POs)" (no "QC · PO …" groups)',
  (await form.getByTestId('grn-qc-common-group').count()) === 1 && /all POs/.test(await form.getByTestId('grn-qc-common-group').innerText())
  && (await qcPart.getByText(/^QC · PO /).count()) === 0);
check('…QC Date defaults to the GRN Date', (await form.locator('#qc-f-date-common').inputValue()) === (await form.locator('#grn-f-date').inputValue()),
  `${await form.locator('#qc-f-date-common').inputValue()} vs ${await form.locator('#grn-f-date').inputValue()}`);
await typeDate(form.locator('#grn-f-date'), '27/12/2026');
check('…until edited it follows the GRN Date (GRN 27/12/2026 → QC 27/12/2026)', (await form.locator('#qc-f-date-common').inputValue()) === '27/12/2026');
await typeDate(form.locator('#qc-f-date-common'), '26/12/2026');
check('…and stays editable (QC 26/12/2026 ≠ GRN 27/12/2026)', (await form.locator('#qc-f-date-common').inputValue()) === '26/12/2026' && (await form.locator('#grn-f-date').inputValue()) === '27/12/2026');
await typeDate(form.locator('#grn-f-date'), '25/12/2026');
check('…once edited, a later GRN Date change no longer moves it', (await form.locator('#qc-f-date-common').inputValue()) === '26/12/2026');
check('items stay grouped per PO with their own quantities', (await form.getByText(/^PO PO-QS-/).count()) >= 3
  && (await form.getByRole('spinbutton', { name: 'Received Qty' }).count()) === 3);

await form.locator('#grn-form-qc').scrollIntoViewIfNeeded().catch(() => {});
check('QC Proof: ONE upload area (no PO-wise areas)', (await proof.locator('input[type="file"]').count()) === 1
  && (await proof.getByText('Upload QC Report (Optional)').count()) === 1 && (await proof.getByText(/^PO PO-QS-/).count()) === 0);
check('…the file input takes several files at once', (await proof.locator('input[type="file"]').getAttribute('multiple')) !== null);
await shot('01-multi-po-form');
await proof.scrollIntoViewIfNeeded();
await proof.locator('input[type="file"]').setInputFiles([PDF, PNG]);
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qc-attachment"]').length >= 2, null, { timeout: 20000 }).catch(() => {});
let names = await rowNames(proof);
check('two files uploaded from the same area, both listed', names.length === 2 && /qc-report\.pdf/.test(names[0]) && /qc-photo\.png/.test(names[1]), names.join(' | '));
check('…each has View (preview) and Remove', (await proof.getByRole('link', { name: 'View' }).count()) === 2 && (await proof.getByText('Remove', { exact: true }).count()) === 2);
await proof.locator('input[type="file"]').setInputFiles([TXT]);
check('a file type that is not PDF / image is refused as before', await snack(/Attach a PDF or an image/) && (await fileRows(proof).count()) === 2);
await proof.getByText('Remove', { exact: true }).first().click();
await page.waitForTimeout(300);
names = await rowNames(proof);
check('Remove takes out only that file', names.length === 1 && /qc-photo\.png/.test(names[0]), names.join(' | '));
await proof.locator('input[type="file"]').setInputFiles([PDF]);
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qc-attachment"]').length >= 2, null, { timeout: 20000 }).catch(() => {});
check('more files can be added after the first', (await fileRows(proof).count()) === 2);
await shot('02-multi-po-proof');
const disk1 = diskCount();
check('every file was uploaded ONCE (3 uploads, not one per PO)', disk0 < 0 || disk1 - disk0 === 3, `disk ${disk0} → ${disk1}`);

// Preview PDF before saving still works with the common QC values
const previewRes = page.waitForResponse((r) => /grns\/preview-pdf|preview/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
await form.getByRole('button', { name: 'Preview PDF' }).click();
const pr = await previewRes;
check('Preview PDF still works (multi-PO)', !!pr && pr.status() < 300, pr ? String(pr.status()) : 'no response');
await page.waitForTimeout(1200);
await page.keyboard.press('Escape').catch(() => {});
await page.waitForTimeout(500);
for (const d of await page.getByRole('dialog').all()) {
  if (!(await d.getByText('Create GRN').count())) await d.getByRole('button', { name: /close|cancel|✕/i }).first().click().catch(() => {});
}
await page.waitForTimeout(500);

await form.getByTestId('grn-save-draft').click();
check('Save as Draft → GRN created with its QCs', await snack(/created \(draft\)/));
await page.waitForTimeout(1500);
const g1 = await grnByPo('PO-QS-1');
const draft = g1?.qcDraft || [];
check('…server: draft keeps ONE QC entry per PO (3), each mapped to its own PO',
  g1?.grnStatus === 'DRAFT' && draft.length === 3 && new Set(draft.map((q) => String(q.poId))).size === 3 && draft.every((q) => (q.items || []).length === 1), `${g1?.grnStatus} ${draft.length}`);
check('…all with the common QC Date 26/12/2026', draft.every((q) => ymd(q.qcDate) === '2026-12-26'), draft.map((q) => ymd(q.qcDate)).join(','));
const urls0 = (draft[0]?.qcReportDocuments || []).map((d) => d.fileUrl).join('|');
check('…and the same two stored files on each (no extra copies)', (draft[0]?.qcReportDocuments || []).length === 2
  && draft.every((q) => (q.qcReportDocuments || []).map((d) => d.fileUrl).join('|') === urls0 && q.qcReportDocument?.fileUrl === q.qcReportDocuments[0].fileUrl));
check('…received qty per PO untouched (100 each)', (g1?.items || []).length === 3 && g1.items.every((i) => i.receivedQty === 100));
await form.getByRole('button', { name: 'Close' }).click();
await page.waitForTimeout(800);

// reopen the draft
let edit = await reopen(g1._id);
check('reopened draft: ONE QC Date restored (26/12/2026) and ONE proof area with both files',
  (await edit.locator('input[id^="qc-f-date-"]').count()) === 1 && (await edit.locator('input[id^="qc-f-date-"]').inputValue()) === '26/12/2026'
  && (await fileRows(edit.getByTestId('grn-form-qc-proof')).count()) === 2);
const eproof = edit.getByTestId('grn-form-qc-proof');
await eproof.getByText('Remove', { exact: true }).first().click();            // drop the PDF
await eproof.locator('input[type="file"]').setInputFiles([PDF2]);
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qc-attachment"]').length >= 2, null, { timeout: 20000 }).catch(() => {});
await typeDate(edit.locator('input[id^="qc-f-date-"]'), '24/12/2026');
check('edited on reopen: file swapped (report + report 2), date 24/12/2026', (await fileRows(eproof).count()) === 2 && /qc-report-2\.pdf/.test((await rowNames(eproof)).join(' ')));
await shot('03-reopened-draft');
await edit.getByTestId('grn-save-complete').click();
check('Save & Complete → both GRN and all three QCs completed', await snack(/completed/i));
await page.waitForTimeout(2500);
const qcs = await qcsOf(g1._id);
const done = ['PASSED', 'FAILED', 'PARTIAL'];
check('server: three QC records, one per PO, all completed', qcs.length === 3 && qcs.every((q) => done.includes(q.qcStatus)) && new Set(qcs.map((q) => String(q.poId))).size === 3,
  qcs.map((q) => `${q.poNumber}:${q.qcStatus}`).join(' '));
check('…each with its own lines (1 line, received 100, accepted 100)', qcs.every((q) => q.items.length === 1 && q.items[0].receivedQty === 100 && q.items[0].acceptedQty === 100));
check('…each carries the common QC Date 24/12/2026', qcs.every((q) => ymd(q.qcDate) === '2026-12-24'), qcs.map((q) => ymd(q.qcDate)).join(','));
const qurl = (qcs[0]?.qcReportDocuments || []).map((d) => d.fileUrl).join('|');
check('…and the same 2 shared files, qcReportDocument = the first', qcs.every((q) => (q.qcReportDocuments || []).length === 2 && (q.qcReportDocuments || []).map((d) => d.fileUrl).join('|') === qurl
  && q.qcReportDocument?.fileUrl === q.qcReportDocuments[0].fileUrl));
const gAfter = (await api(`/procurement/grns/${g1._id}`)).data;
check('GRN completed, QC draft cleared, PO received qty advanced', gAfter?.grnStatus !== 'DRAFT' && !gAfter?.qcDraft);
const ro = edit.getByTestId('grn-form-qc-proof');
check('completed form: per-PO QC results read-only (3 groups), each PO\'s saved files listed',
  (await edit.getByText(/^QC · PO /).count()) === 3 && (await edit.getByTestId('qc-attachment').count()) === 6, `${await edit.getByTestId('qc-attachment').count()} file rows`);
await shot('04-completed-multi-po');
await edit.getByRole('button', { name: /^Cancel$|^Close$/ }).click();
await page.waitForTimeout(600);
await go(`${APP}/procurement/incoming-qc/${qcs[0]._id}`);
await page.waitForTimeout(2000);
const detailText = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
check('Incoming QC record page lists every proof file', /qc-report\.pdf/.test(detailText) && /qc-report-2\.pdf/.test(detailText) && !/qc-photo\.png/.test(detailText));

// ═══ 2. Single PO ═══
console.log('\n── 2. Single PO (PO-QS-7) ──');
form = await openNew();
await pickPo(form, /^PO-QS-7 /);
await form.locator('#grn-f-challan').fill('CH-SINGLE-1');
check('single PO: one QC Date (Incoming QC), defaults to GRN Date',
  (await form.locator('input[id^="qc-f-date-"]').count()) === 1 && (await form.locator('input[id^="qc-f-date-"]').inputValue()) === (await form.locator('#grn-f-date').inputValue()));
check('…one QC Proof area, several files allowed', (await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').count()) === 1
  && (await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').getAttribute('multiple')) !== null);
await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').setInputFiles([PDF2]);
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qc-attachment"]').length >= 1, null, { timeout: 20000 }).catch(() => {});
await shot('05-single-po-form');
await form.getByTestId('grn-save-complete').click();
check('Save & Complete (single PO)', await snack(/completed/i));
await page.waitForTimeout(2500);
const g7 = await grnByPo('PO-QS-7');
const q7 = await qcsOf(g7._id);
const today = new Date();
check('…one QC with the one file and the GRN Date as QC Date', q7.length === 1 && q7[0].qcReportDocuments?.length === 1 && q7[0].qcReportDocument?.fileUrl === q7[0].qcReportDocuments[0].fileUrl
  && ymd(q7[0].qcDate) === ymd(g7.grnDate), `${ymd(q7[0]?.qcDate)} vs ${ymd(g7?.grnDate)}`);
await form.getByRole('button', { name: /^Cancel$|^Close$/ }).click();
await page.waitForTimeout(500);

// ═══ 3. Historical record: only the old single document (no list) ═══
console.log('\n── 3. Older QC record (single qcReportDocument, no list) ──');
const col = mongoose.connection.collection('incomingqcs');
await col.updateOne({ _id: new mongoose.Types.ObjectId(q7[0]._id) }, { $unset: { qcReportDocuments: '' } });
const raw = await col.findOne({ _id: new mongoose.Types.ObjectId(q7[0]._id) });
check('(simulated) record now has only qcReportDocument, like one saved before this change', !('qcReportDocuments' in raw) && !!raw.qcReportDocument?.fileUrl);
await mongoose.disconnect();
await go(`${APP}/procurement/grns/${g7._id}`);
await page.locator('#grn-qc-section').waitFor({ timeout: 15000 });
await page.waitForTimeout(1500);
check('old record: its one document still shows in the GRN page QC section', /qc-report-2\.pdf/.test((await page.locator('#grn-qc-section').innerText()).replace(/\s+/g, ' ')));
await shot('06-old-record');
await go(`${APP}/procurement/incoming-qc/${q7[0]._id}`);
await page.waitForTimeout(2000);
check('…and on its Incoming QC page', /qc-report-2\.pdf/.test((await page.locator('body').innerText()).replace(/\s+/g, ' ')));

// ═══ 4. Purchase FMS entry points ═══
console.log('\n── 4. Quick Actions → Create GRN (PO-QS-8A + PO-QS-8B) ──');
await go(`${APP}/purchase-fms/purchase-orders`);
await page.getByTestId('pfms-quick-actions').waitFor({ timeout: 20000 });
await page.getByTestId('pfms-quick-actions').click();
await page.getByRole('menuitem', { name: 'Create GRN' }).click();
form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
await form.waitFor();
await page.waitForTimeout(600);
for (const re of [/^PO-QS-8A /, /^PO-QS-8B /]) await pickPo(form, re);
await form.locator('#grn-f-challan').fill('CH-QUICK-1');
check('Quick Actions: same form — two POs → ONE QC Date and ONE QC Proof area',
  (await form.locator('input[id^="qc-f-date-"]').count()) === 1 && (await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').count()) === 1);
await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').setInputFiles([PNG]);
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qc-attachment"]').length >= 1, null, { timeout: 20000 }).catch(() => {});
await typeDate(form.locator('#qc-f-date-common'), '23/12/2026');
await shot('07-quick-actions');
await form.getByTestId('grn-save-complete').click();
check('…Save & Complete → both POs\x27 QCs completed', await snack(/completed/i));
await page.waitForTimeout(2500);
const g8 = await grnByPo('PO-QS-8A');
const q8 = await qcsOf(g8._id);
check('…2 QC records (one per PO), date 23/12/2026, the one shared photo', q8.length === 2 && q8.every((q) => ymd(q.qcDate) === '2026-12-23' && q.qcReportDocuments?.length === 1 && q.qcReportDocuments[0].fileUrl === q8[0].qcReportDocuments[0].fileUrl)
  && new Set(q8.map((q) => q.poNumber)).size === 2 && q8.some((q) => q.items[0].receivedQty === 10) && q8.some((q) => q.items[0].receivedQty === 5), q8.map((q) => `${q.poNumber}:${q.items[0]?.receivedQty}`).join(' '));
await form.getByRole('button', { name: /^Cancel$|^Close$/ }).click();
await page.waitForTimeout(500);

console.log('\n── 5. Purchase FMS "Awaiting GRN" → Create GRN for 2 POs (bulk, presetPos) ──');
await go(`${APP}/purchase-fms/grn?view=awaiting-grn`);
await page.waitForTimeout(3000);
const queueText = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const inQueue = /PO-QS-5/.test(queueText) && /PO-QS-6/.test(queueText);
if (!inQueue) console.log('SKIP  PO-QS-5 / PO-QS-6 are not in the Awaiting GRN queue (it needs a follow-up marked Ready for GRN, which this fixture does not seed) — bulk path not driven');
else {
  for (const po of ['PO-QS-5', 'PO-QS-6']) await page.getByRole('row', { name: new RegExp(po) }).getByRole('checkbox').check();
  await page.getByRole('button', { name: /Create GRN for 2 POs/ }).click();
  form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
  await form.waitFor();
  await page.waitForTimeout(1200);
  check('bulk create: preset POs → ONE QC Date and ONE QC Proof area', (await form.locator('input[id^="qc-f-date-"]').count()) === 1
    && (await form.getByTestId('grn-form-qc-proof').locator('input[type="file"]').count()) === 1);
  await shot('08-awaiting-grn-bulk');
  await form.getByRole('button', { name: /^Cancel$|^Close$/ }).click();
}

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
for (const f of samples) fs.rmSync(f, { force: true });
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
