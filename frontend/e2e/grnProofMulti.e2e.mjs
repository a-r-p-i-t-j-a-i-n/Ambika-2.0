// Browser spec — GRN Proof takes SEVERAL files, exactly like QC Proof (AttachmentListDrop: Add More Files, View,
// Download, Remove); all kept across draft / edit / reopen / completion / correction; every file listed on the GRN
// Details page; older GRNs (one `challanDocument`, no list) still show and edit.
//
//   backend:  node src/scripts/e2eGrnQcSaveFixture.js --seed (own scratch DB ambika_e2e_grn_qc_save), then e2eServer on it
//             with cwd = a temp dir;  this:  node e2e/grnProofMulti.e2e.mjs   (PROBE_APP / PROBE_API; QC_UPLOADS_DIR)
// Re-seed before a re-run (it completes PO-QS-1/3/4/5).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/grn-proof-multi';
const UPLOADS = process.env.QC_UPLOADS_DIR || '';
const DB = 'ambika_e2e_grn_qc_save';
fs.mkdirSync(`${SHOTS}/samples`, { recursive: true });
const USER = { email: 'grn-qc-save-e2e@test.local', password: 'E2e@12345' };
const pdfBytes = (t) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% ${t}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
const S = (n) => `${SHOTS}/samples/${n}`;
const PDF = S('challan.pdf'); const PNG = S('invoice-copy.png'); const PDF2 = S('lr-copy.pdf'); const PDF3 = S('weighbridge.pdf'); const TXT = S('notes.txt');
fs.writeFileSync(PDF, pdfBytes('challan'));
fs.writeFileSync(PDF2, pdfBytes('lr'));
fs.writeFileSync(PDF3, pdfBytes('weighbridge'));
fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
fs.writeFileSync(TXT, 'not an allowed type');
const samples = [PDF, PNG, PDF2, PDF3, TXT];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? walk(path.join(d, e.name)) : 1), 0);
const diskCount = () => (UPLOADS && fs.existsSync(UPLOADS) ? walk(UPLOADS) : (UPLOADS ? 0 : -1));

const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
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
const post = (url, body) => page.evaluate(async ([base, u, b]) => {
  const r = await fetch(`${base}${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify(b) });
  return { status: r.status, data: await r.json() };
}, [API, url, body]);

const require = createRequire(path.resolve('../backend/package.json'));
const mongoose = require('mongoose');
await mongoose.connect(`mongodb://127.0.0.1:27017/${DB}`, { serverSelectionTimeoutMS: 5000 });
if (mongoose.connection.name !== DB) throw new Error('unexpected database');
await mongoose.connection.collection('vendorpurchaseorders').updateMany({ poNumber: { $in: ['PO-QS-1', 'PO-QS-3', 'PO-QS-4', 'PO-QS-5'] } }, { $set: { approvalStatus: 'APPROVED' } });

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
const reopen = async (id) => {
  await go(`${APP}/procurement/grns/${id}`);
  await page.getByRole('button', { name: 'Edit' }).first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const dlg = page.getByRole('dialog').filter({ hasText: /Edit GRN|Complete GRN|Material Receipt/ }).first();
  await dlg.waitFor();
  await page.waitForTimeout(1800);
  return dlg;
};
const gp = (scope) => scope.getByTestId('grn-form-grn-proof');
const rows = (scope) => scope.getByTestId('grn-attachment');
const names = async (scope) => (await rows(scope).allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
const waitRows = (n) => page.waitForFunction((k) => document.querySelectorAll('[data-testid="grn-form-grn-proof"] [data-testid="grn-attachment"]').length >= k, n, { timeout: 20000 }).catch(() => {});
const grnById = async (id) => (await api(`/procurement/grns/${id}`)).data;
const proofUrls = (g) => (g?.challanDocuments || []).map((d) => d.fileName).join('|');
const closeForm = async (dlg) => { await dlg.getByRole('button', { name: /^Close$|^Cancel$/ }).click(); await page.waitForTimeout(600); };

const disk0 = diskCount();

// ═══ 1. New GRN, one PO: several GRN Proof files ═══
console.log('\n── 1. New GRN (PO-QS-1): GRN Proof with several files ──');
let form = await openNew();
await pickPo(form, /^PO-QS-1 /);
await form.locator('#grn-f-challan').fill('CH-PROOF-1');
const proof = gp(form);
await proof.scrollIntoViewIfNeeded();
check('GRN Proof file input takes several files at once', (await proof.getByTestId('grn-attachment-input').getAttribute('multiple')) !== null);
check('GRN Proof offers no "Add More Files" before the first file', (await proof.getByText('Add More Files').count()) === 0);
await proof.getByTestId('grn-attachment-input').setInputFiles([PDF, PNG]);
await waitRows(2);
let n = await names(proof);
check('two files uploaded from the same area, both listed', n.length === 2 && /challan\.pdf/.test(n[0]) && /invoice-copy\.png/.test(n[1]), n.join(' | '));
check('…"Add More Files" is offered', (await proof.getByText('Add More Files').count()) >= 1);
check('…each file has View, Download and Remove',
  (await proof.getByRole('link', { name: 'View' }).count()) === 2 && (await proof.getByTestId('grn-proof-download').count()) === 2 && (await proof.getByText('Remove', { exact: true }).count()) === 2);
await proof.getByTestId('grn-attachment-input').setInputFiles([TXT]);
check('a file type that is not PDF / image is refused as before', await snack(/Attach a PDF or an image/) && (await rows(proof).count()) === 2);
await proof.getByTestId('grn-attachment-input').setInputFiles([PDF2]);
await waitRows(3);
check('more files can be added after the first (3 now)', (await rows(proof).count()) === 3);
await proof.getByText('Remove', { exact: true }).nth(1).click();           // drop the PNG
await page.waitForTimeout(300);
n = await names(proof);
check('Remove takes out only that file (PNG gone; challan.pdf + lr-copy.pdf stay)', n.length === 2 && /challan\.pdf/.test(n[0]) && /lr-copy\.pdf/.test(n[1]), n.join(' | '));
await proof.getByTestId('grn-attachment-input').setInputFiles([PNG]);
await waitRows(3);
check('same file added again (re-upload) joins the list: challan, lr-copy, invoice-copy', (await rows(proof).count()) === 3);
check('QC Proof area untouched: still its own upload, no Download button added', (await form.getByTestId('grn-form-qc-proof').getByTestId('qc-proof-download').count()) === 0
  && (await form.getByTestId('grn-form-qc-proof').getByText('Upload QC Report (Optional)').count()) === 1);
await shot('01-form-grn-proof-3-files');
const [dlForm] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), proof.getByTestId('grn-proof-download').first().click()]);
const savedF = S('_dl-form.pdf'); await dlForm.saveAs(savedF);
check('Download (in the form) saves the file under its own name', dlForm.suggestedFilename() === 'challan.pdf' && /^%PDF/.test(fs.readFileSync(savedF, 'utf8')), dlForm.suggestedFilename());
fs.rmSync(savedF, { force: true });
const disk1 = diskCount();
check('every file uploaded ONCE (4 uploads: 2 + 1 + 1; the refused .txt never stored)', disk0 < 0 || disk1 - disk0 === 4, `disk ${disk0} → ${disk1}`);

await form.getByTestId('grn-save-draft').click();
check('Save as Draft → GRN created', await snack(/created \(draft\)/));
await page.waitForTimeout(1500);
const g1 = ((await api('/procurement/grns?limit=100')).data || []).find((g) => (g.poNumbers || []).includes('PO-QS-1') || g.poNumber === 'PO-QS-1');
const G1 = g1?._id;
let srv = await grnById(G1);
check('server: draft keeps all 3 GRN proof files, in order', (srv.challanDocuments || []).length === 3 && proofUrls(srv) === 'challan.pdf|lr-copy.pdf|invoice-copy.png', proofUrls(srv));
check('…legacy challanDocument mirrors the first file', srv.challanDocument?.fileUrl === srv.challanDocuments[0]?.fileUrl);
await closeForm(form);

// ── draft → edit → reopen ──
let dlg = await reopen(G1);
check('reopened draft: all 3 GRN proof files restored in the form', (await rows(gp(dlg)).count()) === 3, (await names(gp(dlg))).join(' | '));
await shot('02-reopened-draft');
await gp(dlg).getByText('Remove', { exact: true }).first().click();           // drop challan.pdf
await gp(dlg).getByTestId('grn-attachment-input').setInputFiles([PDF3]);
await waitRows(3);
check('edited on reopen: challan.pdf swapped for weighbridge.pdf', (await names(gp(dlg))).join(' ').includes('weighbridge.pdf') && !(await names(gp(dlg))).join(' ').includes('challan.pdf'));
await dlg.getByTestId('grn-save-draft').click();
check('Save as Draft again', await snack(/draft/i));
await page.waitForTimeout(1500);
srv = await grnById(G1);
check('server: [lr-copy, invoice-copy, weighbridge] persisted; mirror = first', proofUrls(srv) === 'lr-copy.pdf|invoice-copy.png|weighbridge.pdf' && srv.challanDocument?.fileName === 'lr-copy.pdf', proofUrls(srv));
await closeForm(dlg);

// ── complete ──
dlg = await reopen(G1);
check('reopened again: 3 files', (await rows(gp(dlg)).count()) === 3);
await dlg.getByTestId('grn-save-complete').click();
check('Save & Complete', await snack(/completed/i));
await page.waitForTimeout(2500);
srv = await grnById(G1);
check('completed GRN still holds all 3 proof files', (srv.challanDocuments || []).length === 3 && proofUrls(srv) === 'lr-copy.pdf|invoice-copy.png|weighbridge.pdf', `${srv.grnStatus} ${proofUrls(srv)}`);

// ── GRN Details page ──
console.log('\n── 2. GRN Details page ──');
await go(`${APP}/procurement/grns/${G1}?step=1.08`);
const sec = page.getByTestId('grn-proof-section');
await sec.waitFor({ timeout: 15000 });
await page.waitForTimeout(1200);
check('"GRN Proof (3)" section lists all files, each with View and Download',
  /GRN Proof \(3\)/i.test(await sec.innerText()) && (await sec.getByTestId('grn-attachment').count()) === 3 && (await sec.getByTestId('grn-proof-view').count()) === 3 && (await sec.getByTestId('grn-proof-download').count()) === 3,
  (await sec.getByTestId('grn-attachment').allInnerTexts()).join(' | ').replace(/\s+/g, ' '));
await sec.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await shot('03-grn-details-proof');
const href = await sec.getByTestId('grn-proof-view').first().getAttribute('href');
const vr = await page.request.get(href);
check('View opens the stored file (200, new tab)', vr.status() === 200 && (await sec.getByTestId('grn-proof-view').first().getAttribute('target')) === '_blank', `${vr.status()} ${href}`);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), sec.getByTestId('grn-proof-download').nth(2).click()]);
const savedD = S('_dl-detail.pdf'); await dl.saveAs(savedD);
check('Download saves the 3rd file under its own name with its content', dl.suggestedFilename() === 'weighbridge.pdf' && /weighbridge/.test(fs.readFileSync(savedD, 'utf8')), dl.suggestedFilename());
fs.rmSync(savedD, { force: true });
const detailText = await page.locator('body').innerText();
check('QC section on the page unaffected (own QC proof heading/files untouched)', !/GRN Proof/.test(await page.locator('[id^="grn-qc-section-"]').first().innerText().catch(() => '')));

// ═══ 3. Correction path (completed GRN) ═══
console.log('\n── 3. Correcting a completed GRN ──');
await go(`${APP}/procurement/grns/${G1}`);
await page.getByRole('button', { name: 'Edit GRN' }).first().click();
const cdlg = page.getByRole('dialog').filter({ has: page.getByTestId('grn-correction-panel') });
await cdlg.waitFor({ timeout: 15000 }).catch(() => {});
await page.waitForTimeout(1800);
const inCorrection = (await cdlg.count()) > 0;
check('correction form opens (completed GRN)', inCorrection);
if (inCorrection) {
  check('…GRN Proof shows the 3 saved files, editable', (await rows(gp(cdlg)).count()) === 3 && (await gp(cdlg).getByText('Remove', { exact: true }).count()) === 3);
  await gp(cdlg).getByTestId('grn-attachment-input').setInputFiles([PDF]);
  await waitRows(4);
  await gp(cdlg).getByText('Remove', { exact: true }).nth(1).click();          // drop invoice-copy.png
  await page.waitForTimeout(300);
  await cdlg.getByTestId('grn-correction-reason').fill('Add LR copy and challan scan');
  await shot('05-correction-form');
  await cdlg.getByTestId('grn-correction-save').click();
  check('Save Changes', await snack(/corrected/i));
  await page.waitForTimeout(2000);
  srv = await grnById(G1);
  check('server: corrected list = [lr-copy, weighbridge, challan]; mirror = first', proofUrls(srv) === 'lr-copy.pdf|weighbridge.pdf|challan.pdf' && srv.challanDocument?.fileName === 'lr-copy.pdf', proofUrls(srv));
  const hist = JSON.stringify((srv.activityTimeline || []).filter((a) => a.action === 'CORRECTED'));
  check('…the change is recorded in the activity history as "Attachment" (once)', (hist.match(/Attachment/g) || []).length === 1 && /Add LR copy/.test(hist), hist.slice(0, 200));
}

// ═══ 4. Older GRN: only the single challanDocument ═══
console.log('\n── 4. Older GRN (single document, no list) ──');
const up = (file) => page.evaluate(async ([base, name, text]) => {
  const fd = new FormData();
  fd.append('file', new Blob([text], { type: 'application/pdf' }), name);
  const r = await fetch(`${base}/uploads/order-document`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
  const j = await r.json();
  return { fileName: j.data.fileName || name, fileUrl: j.data.url, fileType: 'application/pdf' };
}, [API, path.basename(file), fs.readFileSync(file, 'utf8')]);
const oldDoc = await up(PDF2);
const pos = Object.fromEntries(((await api('/procurement/purchase-orders?limit=200')).data || []).map((p) => [p.poNumber, p]));
const p3 = pos['PO-QS-3']; const it3 = p3.items[0];
const legacy = await post('/procurement/grns/save-with-qc', {
  complete: false,
  grn: { poIds: [p3._id], grnDate: '2026-12-28', challanNumber: 'CH-OLD-1', challanDocument: oldDoc,         // the older shape — no list
    items: [{ poItemId: String(it3._id), poId: String(p3._id), poNumber: 'PO-QS-3', itemName: it3.itemName, skuCode: it3.skuCode, skuId: String(it3.skuId), unit: it3.unit, invoiceQty: 100, receivedQty: 100, rate: it3.rate }] },
  qcs: [],
});
check('set-up: draft created through the old single-document payload', legacy.status === 201, String(legacy.status));
const G3 = legacy.data.data.grn._id;
srv = await grnById(G3);
check('…server list holds that one file; mirror equal', (srv.challanDocuments || []).length === 1 && srv.challanDocument?.fileUrl === oldDoc.fileUrl, proofUrls(srv));
// make it a truly old record: no list field at all
await mongoose.connection.collection('goodsreceiptnotes').updateOne({ _id: new mongoose.Types.ObjectId(G3) }, { $unset: { challanDocuments: '' } });
srv = await grnById(G3);
check('…record now has ONLY challanDocument (list removed from the DB)', !(srv.challanDocuments || []).length && srv.challanDocument?.fileUrl === oldDoc.fileUrl);
dlg = await reopen(G3);
check('form: the one old file shows (View + Download + Remove)', (await rows(gp(dlg)).count()) === 1 && /lr-copy\.pdf/.test((await names(gp(dlg)))[0]) && (await gp(dlg).getByTestId('grn-proof-download').count()) === 1);
await shot('06-legacy-form');
await gp(dlg).getByTestId('grn-attachment-input').setInputFiles([PNG]);
await waitRows(2);
await dlg.getByTestId('grn-save-draft').click();
check('add a second file → Save as Draft', await snack(/draft/i));
await page.waitForTimeout(1500);
srv = await grnById(G3);
check('server: old file kept, new one added; list + mirror consistent', proofUrls(srv) === 'lr-copy.pdf|invoice-copy.png' && srv.challanDocument?.fileName === 'lr-copy.pdf', proofUrls(srv));
await closeForm(dlg);
// again legacy-only; open the page
await mongoose.connection.collection('goodsreceiptnotes').updateOne({ _id: new mongoose.Types.ObjectId(G3) }, { $unset: { challanDocuments: '' } });
await go(`${APP}/procurement/grns/${G3}?step=1.08`);
const sec3 = page.getByTestId('grn-proof-section');
await sec3.waitFor({ timeout: 15000 });
check('GRN page of an older record: "GRN Proof (1)" with its file, View + Download', /GRN Proof \(1\)/i.test(await sec3.innerText()) && (await sec3.getByTestId('grn-proof-view').count()) === 1 && (await sec3.getByTestId('grn-proof-download').count()) === 1);
await shot('07-legacy-details');
// a GRN without any proof shows no empty section
const noProof = await post('/procurement/grns/save-with-qc', {
  complete: false,
  grn: { poIds: [pos['PO-QS-4']._id], grnDate: '2026-12-28', challanNumber: 'CH-NONE', items: [{ poItemId: String(pos['PO-QS-4'].items[0]._id), poId: String(pos['PO-QS-4']._id), poNumber: 'PO-QS-4', itemName: pos['PO-QS-4'].items[0].itemName, skuCode: pos['PO-QS-4'].items[0].skuCode, skuId: String(pos['PO-QS-4'].items[0].skuId), unit: pos['PO-QS-4'].items[0].unit, invoiceQty: 100, receivedQty: 100, rate: pos['PO-QS-4'].items[0].rate }] },
  qcs: [],
});
const G4 = noProof.data.data.grn._id;
await go(`${APP}/procurement/grns/${G4}?step=1.08`);
await page.waitForTimeout(2000);
check('a GRN with no proof shows no "GRN Proof" section', (await page.getByTestId('grn-proof-section').count()) === 0);
// removing the only proof file clears it
dlg = await reopen(G3);
while ((await gp(dlg).getByText('Remove', { exact: true }).count()) > 0) await gp(dlg).getByText('Remove', { exact: true }).first().click();
await page.waitForTimeout(300);
await dlg.getByTestId('grn-save-draft').click();
await snack(/draft/i); await page.waitForTimeout(1500);
srv = await grnById(G3);
check('removing every file clears the proof (list empty, mirror empty)', !(srv.challanDocuments || []).length && !srv.challanDocument?.fileUrl, proofUrls(srv));
await closeForm(dlg);

// ═══ 5. Multi-PO GRN ═══
console.log('\n── 5. Multi-PO GRN (PO-QS-4 + PO-QS-5) ──');
form = await openNew();
await pickPo(form, /^PO-QS-5 /);
await pickPo(form, /^PO-QS-4 /).catch(() => {});
await form.locator('#grn-f-challan').fill('CH-MULTI-1');
await gp(form).getByTestId('grn-attachment-input').setInputFiles([PDF, PDF2]);
await waitRows(2);
check('multi-PO form: ONE GRN Proof area, two files', (await form.getByTestId('grn-form-grn-proof').count()) === 1 && (await rows(gp(form)).count()) === 2);
await shot('08-multi-po-form');
await form.getByTestId('grn-save-draft').click();
check('Save as Draft', await snack(/created \(draft\)/));
await page.waitForTimeout(1500);
const gm = ((await api('/procurement/grns?limit=100')).data || []).find((g) => (g.poNumbers || []).includes('PO-QS-5'));
srv = gm && await grnById(gm._id);
check('server: one GRN, both files, both POs', !!srv && (srv.poNumbers || []).length === 2 && proofUrls(srv) === 'challan.pdf|lr-copy.pdf', `${(srv?.poNumbers || []).join(',')} ${proofUrls(srv)}`);

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await mongoose.disconnect();
await browser.close();
for (const f of samples) fs.rmSync(f, { force: true });
try { fs.rmdirSync(`${SHOTS}/samples`); } catch { /* not empty */ }
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
