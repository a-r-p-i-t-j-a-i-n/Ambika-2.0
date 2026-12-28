// Browser spec — (1) GRN page lists every QC proof file with View + Download, like the QC Details page;
// (2) a draft saved with DIFFERENT per-PO QC dates keeps them unless the user types a common QC Date.
//
//   backend:  node src/scripts/e2eGrnQcSaveFixture.js --seed (own scratch DB ambika_e2e_grn_qc_save), then e2eServer on it
//             with cwd = a temp dir;  this:  node e2e/grnQcFinalize.e2e.mjs   (PROBE_APP / PROBE_API)
// Re-seed before a re-run (it completes PO-QS-1/3/4/5).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/grn-qc-finalize';
const DB = 'ambika_e2e_grn_qc_save';
fs.mkdirSync(`${SHOTS}/samples`, { recursive: true });
const USER = { email: 'grn-qc-save-e2e@test.local', password: 'E2e@12345' };
const pdfBytes = (t) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% ${t}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
const FILES = ['po1-report.pdf', 'po3-report.pdf', 'po4-report.pdf', 'po5-report.pdf'];
FILES.forEach((f) => fs.writeFileSync(`${SHOTS}/samples/${f}`, pdfBytes(f)));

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
const ymd = (v) => (v ? String(v).slice(0, 10) : '');
const typeDate = async (loc, ddmmyyyy) => {
  await loc.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(ddmmyyyy.replace(/\D/g, ''));
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
};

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

// ── Build two drafts the way the OLDER form saved them: one QC per PO, each with its own date and its own single file ──
const upload = (file) => page.evaluate(async ([base, name, text]) => {
  const fd = new FormData();
  fd.append('file', new Blob([text], { type: 'application/pdf' }), name);
  const r = await fetch(`${base}/uploads/order-document`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
  const j = await r.json();
  return { fileName: j.data.fileName || name, fileUrl: j.data.url, fileType: 'application/pdf' };
}, [API, file, fs.readFileSync(`${SHOTS}/samples/${file}`, 'utf8')]);
const docs = {};
for (const f of FILES) docs[f] = await upload(f);
const pos = Object.fromEntries(((await api('/procurement/purchase-orders?limit=200')).data || []).map((p) => [p.poNumber, p]));
const draftBody = (list) => ({
  complete: false,
  grn: { poIds: list.map(([n]) => pos[n]._id), grnDate: '2026-12-28', challanNumber: `CH-${list[0][0]}`, items: list.map(([n]) => {
    const p = pos[n]; const it = p.items[0];
    return { poItemId: String(it._id), poId: String(p._id), poNumber: n, itemName: it.itemName, skuCode: it.skuCode, skuId: String(it.skuId), unit: it.unit, invoiceQty: 100, receivedQty: 100, rate: it.rate };
  }) },
  qcs: list.map(([n, date, file]) => ({
    poId: pos[n]._id, qcDate: date, checkedByName: 'QC Asha', preparedBy: 'Store Ravi', remarks: '',
    qcReportDocument: docs[file],               // the older form: ONE file per PO, no list
    items: [{ lineKey: String(pos[n].items[0]._id), poItemId: String(pos[n].items[0]._id), itemName: pos[n].items[0].itemName, receivedQty: 100, acceptedQty: 100, rejectedQty: 0 }],
  })),
});
const post = (body) => page.evaluate(async ([base, b]) => {
  const r = await fetch(`${base}/procurement/grns/save-with-qc`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify(b) });
  return { status: r.status, data: await r.json() };
}, [API, body]);
const d1 = await post(draftBody([['PO-QS-1', '2026-12-20', 'po1-report.pdf'], ['PO-QS-3', '2026-12-22', 'po3-report.pdf']]));
const d2 = await post(draftBody([['PO-QS-4', '2026-12-18', 'po4-report.pdf'], ['PO-QS-5', '2026-12-19', 'po5-report.pdf']]));
check('set-up: two drafts saved with different per-PO QC dates and one file per PO', d1.status === 201 && d2.status === 201, `${d1.status} ${d2.status}`);
const G1 = d1.data.data.grn._id;
const G2 = d2.data.data.grn._id;
const draftOf = async (id) => (await api(`/procurement/grns/${id}`)).data?.qcDraft || [];
const datesOf = (d) => d.map((q) => ymd(q.qcDate)).join(',');
check('…server holds 2026-12-20 / 2026-12-22 and 2026-12-18 / 2026-12-19', datesOf(await draftOf(G1)) === '2026-12-20,2026-12-22' && datesOf(await draftOf(G2)) === '2026-12-18,2026-12-19');

const reopen = async (id) => {
  await go(`${APP}/procurement/grns/${id}`);
  await page.getByRole('button', { name: 'Edit' }).first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const dlg = page.getByRole('dialog').filter({ hasText: 'Edit GRN' });
  await dlg.waitFor();
  await page.waitForTimeout(1800);
  return dlg;
};

// ═══ A. Historical drafts: per-PO dates preserved ═══
console.log('\n── A. Draft with different per-PO QC dates (PO-QS-1: 20/12, PO-QS-3: 22/12) ──');
let dlg = await reopen(G1);
const dateInput = dlg.locator('input[id^="qc-f-date-"]');
check('reopened: ONE common QC Date field, shown as "Differs by PO" (not one PO\'s date picked for all)',
  (await dateInput.count()) === 1 && /^(|dd\/mm\/yyyy)$/i.test(await dateInput.inputValue()), `value="${await dateInput.inputValue()}"`);
check('…the hint names it and hover lists each PO\'s own date', (await dlg.getByTestId('qc-dates-differ').count()) === 1 && (await dlg.getByText('Differs by PO').count()) === 1
  && /PO PO-QS-1: 20 Dec 26 · PO PO-QS-3: 22 Dec 26/.test((await dlg.getByTestId('qc-dates-differ').getAttribute('title')) || ''), await dlg.getByTestId('qc-dates-differ').getAttribute('title'));
await shot('01-differs-by-po');
await dlg.locator('#grn-f-challan').fill('CH-EDITED-1');
await dlg.getByTestId('grn-save-draft').click();
check('Save as Draft with the QC Date untouched', await snack(/draft/i));
await page.waitForTimeout(1500);
check('…each PO keeps its own date (20/12 and 22/12) — nothing overwritten', datesOf(await draftOf(G1)) === '2026-12-20,2026-12-22', datesOf(await draftOf(G1)));
await dlg.getByRole('button', { name: /^Close$|^Cancel$/ }).click();
await page.waitForTimeout(600);
dlg = await reopen(G1);
check('reopened again: still "Differs by PO"', (await dlg.getByText('Differs by PO').count()) === 1);
await dlg.getByTestId('grn-save-complete').click();
check('Save & Complete with the QC Date untouched', await snack(/completed/i));
await page.waitForTimeout(2500);
const q1 = ((await api(`/procurement/incoming-qc?grnId=${G1}&limit=20`)).data || []);
const byPo = Object.fromEntries(q1.map((q) => [q.poNumber, ymd(q.qcDate)]));
check('…the QC records keep their own dates: PO-QS-1 2026-12-20, PO-QS-3 2026-12-22', q1.length === 2 && byPo['PO-QS-1'] === '2026-12-20' && byPo['PO-QS-3'] === '2026-12-22', JSON.stringify(byPo));
check('…and both files kept (the shared proof list holds both older per-PO files)', q1.every((q) => (q.qcReportDocuments || []).length === 2));
await dlg.getByRole('button', { name: /^Close$|^Cancel$/ }).click();
await page.waitForTimeout(500);

console.log('\n── A2. Second draft (PO-QS-4: 18/12, PO-QS-5: 19/12) — user types a common date ──');
dlg = await reopen(G2);
check('shows "Differs by PO"', (await dlg.getByText('Differs by PO').count()) === 1);
await typeDate(dlg.locator('input[id^="qc-f-date-"]'), '21/12/2026');
check('typing a date replaces the hint with that date', (await dlg.getByText('Differs by PO').count()) === 0 && (await dateInput.inputValue()) === '21/12/2026');
await dlg.getByTestId('grn-save-complete').click();
check('Save & Complete after an explicit common date', await snack(/completed/i));
await page.waitForTimeout(2500);
const q2 = ((await api(`/procurement/incoming-qc?grnId=${G2}&limit=20`)).data || []);
check('…every QC now carries the typed date 2026-12-21', q2.length === 2 && q2.every((q) => ymd(q.qcDate) === '2026-12-21'), q2.map((q) => ymd(q.qcDate)).join(','));
await dlg.getByRole('button', { name: /^Close$|^Cancel$/ }).click();
await page.waitForTimeout(500);

// ═══ B. GRN page: every QC proof file with View + Download ═══
console.log('\n── B. GRN Details page ──');
await go(`${APP}/procurement/grns/${G1}`);
await page.locator('#grn-qc-section-' + pos['PO-QS-1']._id).waitFor({ timeout: 15000 });
await page.waitForTimeout(1500);
const sec1 = page.locator(`#grn-qc-section-${pos['PO-QS-1']._id}`);
check('PO-QS-1 QC section lists both proof files, each with View and Download',
  (await sec1.getByTestId('qc-attachment').count()) === 2 && (await sec1.getByTestId('qc-proof-view').count()) === 2 && (await sec1.getByTestId('qc-proof-download').count()) === 2,
  (await sec1.getByTestId('qc-attachment').allInnerTexts()).join(' | ').replace(/\s+/g, ' '));
await sec1.getByTestId('qc-proof-files').evaluate((el) => el.scrollIntoView({ block: 'center' }));
await page.waitForTimeout(300);
await shot('02-grn-page-proof-files');
const href = await sec1.getByTestId('qc-proof-view').first().getAttribute('href');
const viewRes = await page.request.get(href);
check('View opens the stored file (link resolves, 200)', viewRes.status() === 200 && /target|_blank/.test((await sec1.getByTestId('qc-proof-view').first().getAttribute('target')) || ''), `${viewRes.status()} ${href}`);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), sec1.getByTestId('qc-proof-download').nth(1).click()]);
const dlName = dl.suggestedFilename();
const saved = `${SHOTS}/samples/_downloaded.pdf`;
await dl.saveAs(saved);
check('Download saves the file under its own name with its content', /po(1|3)-report\.pdf$/.test(dlName) && /^%PDF/.test(fs.readFileSync(saved, 'utf8')), dlName);
fs.rmSync(saved, { force: true });
const sec3 = page.locator(`#grn-qc-section-${pos['PO-QS-3']._id}`);
check('PO-QS-3 section lists them too', (await sec3.getByTestId('qc-attachment').count()) === 2);

const qcId1 = q1.find((q) => q.poNumber === 'PO-QS-1')._id;
await go(`${APP}/procurement/incoming-qc/${qcId1}`);
await page.waitForTimeout(2500);
check('QC Details page: the same files, each with View and Download', (await page.getByTestId('qc-attachment').count()) === 2
  && (await page.getByTestId('qc-proof-view').count()) === 2 && (await page.getByTestId('qc-proof-download').count()) === 2);
await shot('03-qc-details-proof-files');

// older record: only the single document
const col = mongoose.connection.collection('incomingqcs');
await col.updateOne({ _id: new mongoose.Types.ObjectId(q2[0]._id) }, { $unset: { qcReportDocuments: '' } });
await go(`${APP}/procurement/grns/${G2}`);
await page.locator(`#grn-qc-section-${pos[q2[0].poNumber]._id}`).waitFor({ timeout: 15000 });
await page.waitForTimeout(1500);
const old = page.locator(`#grn-qc-section-${pos[q2[0].poNumber]._id}`);
check('older record (single document only): its file shows with View and Download', (await old.getByTestId('qc-attachment').count()) === 1
  && (await old.getByTestId('qc-proof-view').count()) === 1 && (await old.getByTestId('qc-proof-download').count()) === 1);
const nofile = page.locator(`#grn-qc-section-${pos[q2[1].poNumber]._id}`);
check('the other PO of that GRN (list intact) shows its 2 files', (await nofile.getByTestId('qc-attachment').count()) === 2);

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await mongoose.disconnect();
await browser.close();
fs.rmSync(`${SHOTS}/samples`, { recursive: true, force: true });
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
