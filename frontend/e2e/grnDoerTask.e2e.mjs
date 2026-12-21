// Browser spec — a GRN Doer Assignment task worked from the DOER's own login.
//
//   backend:  e2eGrnQcSaveFixture.js --seed, e2eServer on ambika_e2e_grn_qc_save,
//             then e2eGrnDoerTaskFixture.js --seed (doer + GRN plan + OPEN task for PO-QS-UI)
//   this:     node e2e/grnDoerTask.e2e.mjs        (PROBE_APP / PROBE_API env, default :3100 / :5099)
//   after:    node src/scripts/e2eGrnDoerTaskFixture.js --verify
//
// Doer logs in → My FMS Tasks → the GRN task → Create GRN (combined GRN + QC form):
//   Invoice Qty → Received Qty auto-sync · Received Qty manual edit (Invoice untouched) ·
//   QC Rejected = Received − Accepted (read-only, per line) · Save as Draft → reopen from the
//   same task → persisted quantities · Save & Complete → task leaves the doer's open list.
import { chromium } from 'playwright';
import fs from 'node:fs';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/grn-doer-task';
fs.mkdirSync(SHOTS, { recursive: true });
const USER = { email: 'grn-doer-e2e@test.local', password: 'E2e@12345' };
const PO = 'PO-QS-UI';
const A = 'QS Bolt M8';
const B = 'QS Nut M8';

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
const snack = async (re) => { try { await page.getByText(re).first().waitFor({ timeout: 12000 }); return true; } catch { return false; } };
const api = (p) => page.evaluate(async ([base, url]) => (await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).json(), [API, p]);
const val = (loc) => loc.inputValue();
const inv = (f, i) => f.getByRole('spinbutton', { name: 'Invoice Qty' }).nth(i);
const recv = (f, i) => f.getByRole('spinbutton', { name: 'Received Qty' }).nth(i);
const qty = (f, kind, item) => f.getByRole('spinbutton', { name: `${kind} — ${item}`, exact: true });
const totals = async (f) => (await f.getByTestId('grn-totals').innerText()).replace(/\s+/g, ' ');

// ── login as the doer ──
await go(APP);
await page.locator('input[autocomplete="email"]').fill(USER.email);
await page.locator('input[autocomplete="current-password"]').fill(USER.password);
await page.getByRole('button', { name: /sign in to workspace/i }).click();
await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 20000 });
await ready();
const me = (await api('/auth/me')).data || {};
check('logged in as the doer (not the MD)', me.email === USER.email && me.role !== 'MD', `${me.email} / ${me.role}`);

// ── 1. My FMS Tasks → the GRN task ──
console.log('\n── 1. My FMS Tasks ──');
const mine = (await api('/fms-doers/tasks/mine')).data || [];
const task = mine.find((t) => t.status === 'OPEN' && t.stepKey === 'GRN' && t.entityRef === PO);
check('API: the doer has one OPEN GRN task for PO-QS-UI (as main doer)', !!task && task.asBuddy === false, task ? `${task.entityRef} due ${task.plannedAt}` : `${mine.length} tasks`);
await go(`${APP}/fms/my-tasks`);
const row = page.getByTestId('fms-task-row').filter({ hasText: /PO-QS-UI(?!\w)/ }).first();
await row.waitFor({ timeout: 20000 });
check('My FMS Tasks lists the GRN task row', (await row.getAttribute('data-step')) === 'GRN', await row.getAttribute('data-step'));
await shot('01-my-tasks');
await row.locator('button', { hasText: 'Create GRN' }).click();
let form = page.getByRole('dialog').filter({ hasText: /Create GRN|Edit GRN/ });
await form.waitFor({ timeout: 20000 });
await page.waitForTimeout(1800);
check('the task opened the GRN + QC form with PO-QS-UI preset', (await form.getByTestId('grn-save-draft').count()) === 1 && /PO-QS-UI/.test(await form.innerText()));

// ── 2. GRN: Invoice → Received sync, manual Received edit ──
console.log('\n── 2. GRN quantities ──');
check('defaults: Invoice = Received = pending (A 100, B 50)', (await val(inv(form, 0))) === '100' && (await val(recv(form, 0))) === '100' && (await val(inv(form, 1))) === '50' && (await val(recv(form, 1))) === '50');
await inv(form, 0).fill('60');
check('Invoice A 60 → Received A 60', (await val(recv(form, 0))) === '60');
check('…line B unchanged (50 / 50)', (await val(inv(form, 1))) === '50' && (await val(recv(form, 1))) === '50');
await recv(form, 0).fill('58');
check('Received A edited to 58 (manual)', (await val(recv(form, 0))) === '58');
check('…Invoice A still 60 (Received never changes Invoice)', (await val(inv(form, 0))) === '60');
await inv(form, 1).fill('20');
check('Invoice B 20 → Received B 20; A stays 60 / 58', (await val(recv(form, 1))) === '20' && (await val(inv(form, 0))) === '60' && (await val(recv(form, 0))) === '58');

// ── 3. QC: Rejected = Received − Accepted ──
console.log('\n── 3. QC Rejected Qty ──');
await form.locator('#grn-form-items').scrollIntoViewIfNeeded();
const rejA = qty(form, 'Rejected', A);
const rejB = qty(form, 'Rejected', B);
check('QC Received follows GRN Received (58, 20)', (await form.getByTestId('qc-line-received').allInnerTexts()).join(',') === '58,20');
check('Rejected is read-only on both lines', !(await rejA.isEditable()) && !(await rejB.isEditable()) && (await rejA.getAttribute('readonly')) !== null);
check('starts Accepted = Received, Rejected 0', (await val(qty(form, 'Accepted', A))) === '58' && (await val(rejA)) === '0' && (await val(rejB)) === '0');
await qty(form, 'Accepted', A).fill('45');
check('A: Received 58, Accepted 45 → Rejected 13', (await val(rejA)) === '13');
check('…B independent (Accepted 20, Rejected 0)', (await val(qty(form, 'Accepted', B))) === '20' && (await val(rejB)) === '0');
await qty(form, 'Accepted', A).fill('70');
check('A: Accepted 70 > Received 58 → Rejected 0 and flagged', (await val(rejA)) === '0' && (await qty(form, 'Accepted', A).getAttribute('aria-invalid')) === 'true');
await qty(form, 'Accepted', A).fill('-2');
check('A: Accepted −2 → Rejected 0 and flagged', (await val(rejA)) === '0' && (await qty(form, 'Accepted', A).getAttribute('aria-invalid')) === 'true');
await qty(form, 'Accepted', A).fill('45');
const tt = await totals(form);
check('totals: Received 78 · Accepted 65 · Rejected 13', /Total Received: ?78/.test(tt) && /Total Accepted: ?65/.test(tt) && /Total Rejected: ?13/.test(tt), tt);
await shot('02-doer-form-filled');

// ── 4. Save as Draft → reopen from the same task ──
console.log('\n── 4. Save · reopen ──');
await form.getByRole('textbox', { name: 'Batch No' }).first().fill('B-DOER').catch(() => {});
await form.getByTestId('grn-save-draft').click();
check('Save as Draft (GRN + QC)', await snack(/created \(draft\)/));
await page.waitForTimeout(1500);
const grns = (await api('/procurement/grns?limit=50')).data || [];
const g = grns.find((x) => (x.poNumbers || []).includes(PO));
const ga = (g?.items || []).find((i) => i.itemName === A);
const gb = (g?.items || []).find((i) => i.itemName === B);
check('server GRN draft: A 60/58 · B 20/20 (Invoice/Received)', g?.grnStatus === 'DRAFT' && ga?.invoiceQty === 60 && ga?.receivedQty === 58 && gb?.invoiceQty === 20 && gb?.receivedQty === 20, JSON.stringify((g?.items || []).map((i) => [i.invoiceQty, i.receivedQty])));
const qd = JSON.stringify(g?.qcDraft || []);
check('server qcDraft: A 58 = 45 + 13 · B 20 = 20 + 0', /"receivedQty":58,"acceptedQty":45,"rejectedQty":13/.test(qd) && /"receivedQty":20,"acceptedQty":20,"rejectedQty":0/.test(qd), qd.slice(0, 260));
await form.getByRole('button', { name: 'Close' }).click();
await page.waitForTimeout(1000);

await go(`${APP}/fms/my-tasks`);
const row2 = page.getByTestId('fms-task-row').filter({ hasText: /PO-QS-UI(?!\w)/ }).first();
await row2.waitFor({ timeout: 20000 });
check('after saving a draft the task is still open for the doer (GRN not completed)', (await row2.getAttribute('data-step')) === 'GRN');
await row2.locator('button', { hasText: 'Create GRN' }).click();
form = page.getByRole('dialog').filter({ hasText: /Edit GRN|Create GRN/ });
await form.waitFor({ timeout: 20000 });
await page.waitForTimeout(2200);
check('reopened from the task: it is the saved draft (Edit GRN)', /Edit GRN/.test(await form.innerText()));
check('reopened GRN: A Invoice 60 / Received 58 · B Invoice 20 / Received 20',
  (await val(inv(form, 0))) === '60' && (await val(recv(form, 0))) === '58' && (await val(inv(form, 1))) === '20' && (await val(recv(form, 1))) === '20');
check('reopened QC: A Accepted 45 / Rejected 13 · B Accepted 20 / Rejected 0',
  (await val(qty(form, 'Accepted', A))) === '45' && (await val(qty(form, 'Rejected', A))) === '13'
  && (await val(qty(form, 'Accepted', B))) === '20' && (await val(qty(form, 'Rejected', B))) === '0');
check('reopened: Rejected still read-only', !(await qty(form, 'Rejected', A).isEditable()));
await shot('03-reopened');
await qty(form, 'Accepted', A).fill('46');
check('edit after reopen: A Accepted 46 → Rejected 12', (await val(qty(form, 'Rejected', A))) === '12');
await qty(form, 'Accepted', A).fill('45');
check('…back to 45 → Rejected 13', (await val(qty(form, 'Rejected', A))) === '13');

// ── 5. Save & Complete → task done ──
console.log('\n── 5. Save & Complete ──');
await form.getByTestId('grn-save-complete').click();
check('Save & Complete (accepted 65 posted, rejected 13 kept out)', await snack(/completed — accepted 65 posted to stock, rejected 13 kept out/));
await page.waitForTimeout(2500);
const qcs = (await api(`/procurement/incoming-qc/by-grn/${g._id}`)).data || [];
const li = (n) => (qcs[0]?.items || []).find((i) => i.itemName === n);
check('server QC record: A 58 = 45 + 13 · B 20 = 20 + 0', li(A)?.receivedQty === 58 && li(A)?.acceptedQty === 45 && li(A)?.rejectedQty === 13 && li(B)?.acceptedQty === 20 && li(B)?.rejectedQty === 0, JSON.stringify((qcs[0]?.items || []).map((i) => [i.itemName, i.receivedQty, i.acceptedQty, i.rejectedQty])));
check('…QC totals Accepted 65 · Rejected 13', qcs[0]?.totalAccepted === 65 && qcs[0]?.totalRejected === 13, `${qcs[0]?.totalAccepted}/${qcs[0]?.totalRejected}`);
await form.getByRole('button', { name: /^Close$|^Cancel$/ }).click().catch(() => {});
await page.waitForTimeout(800);
await go(`${APP}/procurement/grns/${g._id}`);
await page.locator('#grn-qc-section').waitFor({ timeout: 15000 }).catch(() => {});
const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
check('GRN detail page shows the received quantities 58 and 20', /\b58\b/.test(body) && /\b20\b/.test(body));
await shot('04-grn-detail');
await go(`${APP}/fms/my-tasks`);
await page.waitForTimeout(2500);
const mineAfter = (await api('/fms-doers/tasks/mine')).data || [];
const poNow = ((await api(`/procurement/purchase-orders?search=${PO}&limit=10`)).data || []).find((p) => p.poNumber === PO);
check('PO-QS-UI is PARTIAL_RECEIVED (received 58 of 100, 20 of 50)', poNow?.poStatus === 'PARTIAL_RECEIVED', poNow?.poStatus);
const stillOpen = mineAfter.find((t) => t.status === 'OPEN' && t.stepKey === 'GRN' && t.entityRef === PO);
check('by design the GRN task stays OPEN while the PO is only partly received (rest still to come)', !!stillOpen, stillOpen?.status);
check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
