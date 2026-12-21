// Browser spec — GRN Invoice→Received sync and QC "Rejected = Received − Accepted" (auto, read-only).
//
//   backend:  node src/scripts/e2eGrnQcSaveFixture.js --seed, then e2eServer on ambika_e2e_grn_qc_save
//             (PO-QS-UI: A 100 / B 50, PO-QS-UI2: A 40 / B 30, PO-QS-7: A 100)
//   this:     node e2e/grnQcRejectedAuto.e2e.mjs        (PROBE_APP / PROBE_API env, default :3100 / :5099)
//             needs `pdftotext` on PATH for the PDF check (skipped with a note when absent)
//
// Covers: Invoice Qty drives Received Qty on the same line only; Received never changes Invoice;
// Rejected Qty is read-only and recalculated per line from Received / Accepted; over-accepting and
// negative Accepted are refused (Rejected stays 0, line flagged); footer totals; Preview PDF values;
// Save as Draft → reopen; Save & Complete → server QC record; the standalone QC dialog (GRN page →
// Start QC) behaves the same; the Quick Actions "+ Create → GRN" form is the same component.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const APP = process.env.PROBE_APP || 'http://127.0.0.1:3100';
const API = process.env.PROBE_API || 'http://127.0.0.1:5099/api/v1';
const SHOTS = process.env.SHOTS || 'e2e/shots/grn-qc-rejected-auto';
fs.mkdirSync(SHOTS, { recursive: true });
const USER = { email: 'grn-qc-save-e2e@test.local', password: 'E2e@12345' };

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
const snack = async (re) => { try { await page.getByText(re).first().waitFor({ timeout: 10000 }); return true; } catch { return false; } };
const api = (p, opts = {}) => page.evaluate(async ([base, url, o]) => {
  const res = await fetch(`${base}${url}`, {
    method: o.method || 'GET',
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  return res.json();
}, [API, p, opts]);

// ── login ──
await go(APP);
await page.locator('input[autocomplete="email"]').fill(USER.email);
await page.locator('input[autocomplete="current-password"]').fill(USER.password);
await page.getByRole('button', { name: /sign in to workspace/i }).click();
await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 20000 });
await ready();

const pickPo = async (form, re) => {
  await form.getByRole('combobox', { name: /purchase order/i }).first().click();
  await page.waitForTimeout(700);
  await page.getByRole('option', { name: re }).first().click();
  await page.waitForTimeout(1200);
  await form.getByText('GRN Details', { exact: true }).first().click();
  await page.waitForTimeout(300);
};
const openNew = async () => {
  await go(`${APP}/purchase-fms/grn?view=grn`);
  await page.getByRole('button', { name: /new grn/i }).first().waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: /new grn/i }).first().click();
  const form = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
  await form.waitFor();
  await page.waitForTimeout(500);
  return form;
};
const inv = (f, i) => f.getByRole('spinbutton', { name: 'Invoice Qty' }).nth(i);
const recv = (f, i) => f.getByRole('spinbutton', { name: 'Received Qty' }).nth(i);
const qty = (f, kind, item) => f.getByRole('spinbutton', { name: `${kind} — ${item}`, exact: true });
const val = async (loc) => (await loc.inputValue());
const foot = async (f) => (await f.getByTestId('grn-totals').innerText()).replace(/\s+/g, ' ');
const qfoot = async (d) => (await d.evaluate((el) => el.lastElementChild.innerText)).replace(/\s+/g, ' ');
const A = 'QS Bolt M8';
const B = 'QS Nut M8';

// ═══ 1. GRN section: Invoice Qty → Received Qty ═══
console.log('\n── 1. GRN: Invoice Qty drives Received Qty ──');
let form = await openNew();
await pickPo(form, /^PO-QS-UI /);
check('defaults: invoice = received = pending (A 100, B 50)', (await val(inv(form, 0))) === '100' && (await val(recv(form, 0))) === '100' && (await val(inv(form, 1))) === '50' && (await val(recv(form, 1))) === '50');
await inv(form, 0).fill('80');
check('Invoice A 80 → Received A 80', (await val(recv(form, 0))) === '80');
check('…line B untouched', (await val(inv(form, 1))) === '50' && (await val(recv(form, 1))) === '50');
await recv(form, 0).fill('75');
check('Received A 75 is editable on its own', (await val(recv(form, 0))) === '75');
check('…and Invoice A stays 80 (Received never changes Invoice)', (await val(inv(form, 0))) === '80');
await inv(form, 0).fill('90');
check('Invoice A 90 again → Received A 90 (overwrites the independent value)', (await val(recv(form, 0))) === '90');
await inv(form, 1).fill('45');
check('Invoice B 45 → Received B 45, A unchanged', (await val(recv(form, 1))) === '45' && (await val(recv(form, 0))) === '90');

// ═══ 2. QC section: Rejected = Received − Accepted ═══
console.log('\n── 2. QC: Rejected = Received − Accepted ──');
await inv(form, 0).fill('50');           // A: invoice 50 → received 50
await inv(form, 1).fill('30');           // B: invoice 30 → received 30
await page.waitForTimeout(300);
await form.locator('#grn-form-items').scrollIntoViewIfNeeded();
check('QC Received follows GRN Received (A 50, B 30)', (await form.getByTestId('qc-line-received').allInnerTexts()).join(',') === '50,30');
check('default: Accepted = Received, Rejected 0', (await val(qty(form, 'Accepted', A))) === '50' && (await val(qty(form, 'Rejected', A))) === '0');
const rejA = qty(form, 'Rejected', A);
const rejB = qty(form, 'Rejected', B);
check('Rejected input is read-only (readonly attr, not editable)', (await rejA.getAttribute('readonly')) !== null && !(await rejA.isEditable()));
await rejA.fill('7', { timeout: 1500, force: true }).catch(() => {});
check('…typing into it does nothing', (await val(rejA)) === '0');
await qty(form, 'Accepted', A).fill('40');
check('Received 50, Accepted 40 → Rejected 10', (await val(rejA)) === '10');
check('…line B did not move (Rejected 0)', (await val(rejB)) === '0' && (await val(qty(form, 'Accepted', B))) === '30');
await qty(form, 'Accepted', B).fill('12');
check('line B: Received 30, Accepted 12 → Rejected 18; line A still 10', (await val(rejB)) === '18' && (await val(rejA)) === '10');
await qty(form, 'Accepted', A).fill('45.5');
check('decimal: Received 50, Accepted 45.5 → Rejected 4.5', (await val(rejA)) === '4.5');
await qty(form, 'Accepted', A).fill('40');
let f1 = await foot(form);
check('totals: Total Received 80 · Total Accepted 52 · Total Rejected 28', /Total Received: ?80/.test(f1) && /Total Accepted: ?52/.test(f1) && /Total Rejected: ?28/.test(f1), f1);
await shot('01-qc-auto-rejected');

// over-accept and negative: Rejected stays 0, the line is flagged, Save refused
await qty(form, 'Accepted', A).fill('60');
check('Accepted 60 > Received 50 → Rejected 0 (never negative)', (await val(rejA)) === '0');
check('…line flagged invalid', (await qty(form, 'Accepted', A).getAttribute('aria-invalid')) === 'true');
await qty(form, 'Accepted', A).fill('-5');
check('Accepted −5 → Rejected 0 (never negative)', (await val(rejA)) === '0' && (await qty(form, 'Accepted', A).getAttribute('aria-invalid')) === 'true');
await form.getByTestId('grn-save-complete').click();
check('Save & Complete refused while the line is invalid', await snack(/Accepted \+ Rejected must equal Received|negative|balance/i));
await qty(form, 'Accepted', A).fill('');
check('Accepted cleared → Rejected = whole Received (50)', (await val(rejA)) === '50');
await qty(form, 'Accepted', A).fill('40');
check('back to Accepted 40 → Rejected 10', (await val(rejA)) === '10');

// GRN Received changes after a split: the line starts again from all-accepted, balanced
await recv(form, 0).fill('48');
await form.locator('#grn-form-items').scrollIntoViewIfNeeded();
check('Received A 50→48: QC Received 48, Accepted reset to 48, Rejected 0 (still balanced)',
  (await form.getByTestId('qc-line-received').first().innerText()) === '48' && (await val(qty(form, 'Accepted', A))) === '48' && (await val(rejA)) === '0');
await qty(form, 'Accepted', A).fill('40');
check('then Accepted 40 → Rejected 8', (await val(rejA)) === '8');

// ═══ 3. Preview PDF carries Invoice / Received ═══
console.log('\n── 3. PDF ──');
await form.getByRole('textbox', { name: 'Batch No' }).first().fill('B-1').catch(() => {});
const [pdfRes] = await Promise.all([
  page.waitForResponse((r) => /pdf/i.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).catch(() => null),
  form.getByRole('button', { name: 'Preview PDF' }).click(),
]);
if (pdfRes) {
  const buf = await pdfRes.body();
  const f = path.join(os.tmpdir(), `grn-prev-${Date.now()}.pdf`);
  fs.writeFileSync(f, buf);
  const t = spawnSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  if (t.error) { console.log('  (pdftotext not available — PDF text check skipped)'); }
  else {
    const txt = t.stdout.replace(/[ \t]+/g, ' ');
    const lines = txt.split('\n');
    const row = (name) => { const i = lines.findIndex((l) => l.includes(name)); return i < 0 ? '' : lines.slice(Math.max(0, i - 1), i + 3).join(' | '); };
    console.log('  PDF rows:', row('Bolt'), '||', row('Nut'));
    check('PDF is a PDF and lists both items', buf.slice(0, 4).toString() === '%PDF' && /Bolt/.test(txt) && /Nut/.test(txt));
    check('PDF A line: Invoice 50 · Received 48', /RECEIVED 50 48 PCS/.test(txt), row('Bolt'));
    check('PDF B line: Invoice 30 · Received 30', /RECEIVED 30 30 PCS/.test(txt), row('Nut'));
  }
  fs.unlinkSync(f);
} else check('Preview PDF requested', false, 'no PDF response seen');
await shot('02-preview');
await page.getByRole('button', { name: /back to edit/i }).click();
await page.waitForTimeout(600);

// ═══ 4. Draft → reopen → complete (server values) ═══
console.log('\n── 4. Draft · edit · save ──');
await qty(form, 'Accepted', B).fill('12');
await form.getByTestId('grn-save-draft').click();
check('Save as Draft', await snack(/created \(draft\)/));
await page.waitForTimeout(1500);
const grns = (await api('/procurement/grns?limit=50')).data || [];
const g = grns.find((x) => (x.poNumbers || []).includes('PO-QS-UI'));
const qd = JSON.stringify(g?.qcDraft || []);
check('server: draft GRN, A invoice 50 / received 48 saved', g?.grnStatus === 'DRAFT' && g.items.find((i) => /Bolt/.test(i.itemName))?.invoiceQty === 50 && g.items.find((i) => /Bolt/.test(i.itemName))?.receivedQty === 48, JSON.stringify(g?.items?.map((i) => [i.invoiceQty, i.receivedQty])));
check('server: qcDraft kept Accepted 40/Rejected 8 and Accepted 12/Rejected 18', /"acceptedQty":40,"rejectedQty":8/.test(qd) && /"acceptedQty":12,"rejectedQty":18/.test(qd), qd.slice(0, 300));
await form.getByRole('button', { name: 'Close' }).click();
await page.waitForTimeout(800);
await go(`${APP}/procurement/grns/${g._id}`);
await page.getByRole('button', { name: 'Edit' }).first().click();
const edit = page.getByRole('dialog').filter({ hasText: 'Edit GRN' });
await edit.waitFor();
await page.waitForTimeout(1500);
check('reopened: A Accepted 40 / Rejected 8, B Accepted 12 / Rejected 18 restored, Rejected read-only',
  (await val(qty(edit, 'Accepted', A))) === '40' && (await val(qty(edit, 'Rejected', A))) === '8'
  && (await val(qty(edit, 'Accepted', B))) === '12' && (await val(qty(edit, 'Rejected', B))) === '18'
  && !(await qty(edit, 'Rejected', A).isEditable()));
await qty(edit, 'Accepted', A).fill('44');
check('edit after reopen: Accepted 44 → Rejected 4', (await val(qty(edit, 'Rejected', A))) === '4');
await edit.getByTestId('grn-save-complete').click();
check('Save & Complete', await snack(/completed — accepted 56 posted to stock, rejected 22 kept out/));
await page.waitForTimeout(2000);
const qcs = (await api(`/procurement/incoming-qc/by-grn/${g._id}`)).data || [];
const qc = qcs[0];
const li = (n) => (qc?.items || []).find((i) => i.itemName === n);
check('server QC record: A 48 = 44 + 4, B 30 = 12 + 18', li(A)?.acceptedQty === 44 && li(A)?.rejectedQty === 4 && li(B)?.acceptedQty === 12 && li(B)?.rejectedQty === 18, JSON.stringify((qc?.items || []).map((i) => [i.itemName, i.receivedQty, i.acceptedQty, i.rejectedQty])));
check('…QC totals: accepted 56 · rejected 22', qc?.totalAccepted === 56 && qc?.totalRejected === 22, `${qc?.totalAccepted}/${qc?.totalRejected}`);
await shot('03-completed');
await edit.getByRole('button', { name: /^Cancel$|^Close$/ }).click().catch(() => {});

// ═══ 5. Do QC on an already-completed GRN (GRN page → Start QC) ═══
console.log('\n── 5. Do QC on a completed GRN ──');
const seed7 = (await api('/procurement/purchase-orders?limit=100')).data || [];
const po7 = seed7.find((p) => p.poNumber === 'PO-QS-7');
const full7 = po7 ? (await api(`/procurement/purchase-orders/${po7._id}`)).data : null;
const it7 = full7?.items?.[0];
if (it7) {
  const created = await api('/procurement/grns', { method: 'POST', body: {
    poIds: [String(full7._id)], grnDate: new Date().toISOString().slice(0, 10),
    items: [{ poItemId: String(it7._id), poId: String(full7._id), poNumber: full7.poNumber, itemName: it7.itemName, skuCode: it7.skuCode, skuId: String(it7.skuId), unit: it7.unit, invoiceQty: 100, receivedQty: 100, rate: it7.rate }],
  } });
  const gid = created?.data?._id;
  await api(`/procurement/grns/${gid}/complete`, { method: 'POST', body: {} });
  await go(`${APP}/procurement/grns/${gid}`);
  const start = page.getByRole('button', { name: 'Start QC' }).first();
  if (await start.count()) {
    await start.click();
    const qd2 = page.getByRole('dialog').filter({ hasText: /GRN/ }).first();
    await qd2.waitFor({ timeout: 10000 });
    await page.waitForTimeout(1500);
    const r = qd2.getByTestId('qc-rejected');
    const ac = qd2.getByRole('spinbutton', { name: /^Accepted — / });
    check('Do QC on a completed GRN: GRN part locked, Rejected read-only, starts 0', (await r.count()) === 1 && !(await r.isEditable()) && (await val(r)) === '0');
    await ac.fill('70');
    check('Received 100, Accepted 70 → Rejected 30', (await val(r)) === '30');
    check('…totals: Accepted 70 · Rejected 30', /Total Accepted: ?70/.test(await foot(qd2)) && /Total Rejected: ?30/.test(await foot(qd2)), await foot(qd2));
    await ac.fill('120');
    check('Accepted 120 > 100 → Rejected 0, balance alert shown', (await val(r)) === '0' && (await qd2.getByTestId('qc-balance').count()) === 1);
    await ac.fill('-1');
    check('Accepted −1 → Rejected 0, balance alert shown', (await val(r)) === '0' && (await qd2.getByTestId('qc-balance').count()) === 1);
    await ac.fill('70');
    await shot('04-do-qc');
    await qd2.getByTestId('grn-save-complete').click();
    check('Save & Complete QC', await snack(/QC|completed/i));
    await page.waitForTimeout(2000);
    const q2 = ((await api(`/procurement/incoming-qc/by-grn/${gid}`)).data || [])[0];
    check('server: accepted 70 · rejected 30', q2?.totalAccepted === 70 && q2?.totalRejected === 30, `${q2?.totalAccepted}/${q2?.totalRejected}`);
  } else check('GRN page offers Start QC', false);
} else check('PO-QS-7 available for the standalone QC check', false, 'not seeded / already used — reseed');

// ═══ 6. Quick Actions: + Create → GRN opens this same form ═══
console.log('\n── 6. Quick Actions ──');
await go(`${APP}/purchase-fms`);
const create = page.getByRole('button', { name: 'Quick Actions' });
await create.waitFor({ timeout: 20000 });
await create.click();
await page.getByRole('menuitem', { name: 'Create GRN' }).click();
const qdlg = page.getByRole('dialog').filter({ hasText: 'Create GRN' });
check('Quick Actions → GRN opens the GRN + QC form', await qdlg.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
if (await qdlg.count()) {
  await pickPo(qdlg, /^PO-QS-UI2 /);
  await inv(qdlg, 0).fill('36');
  check('Quick Actions form: Invoice 36 → Received 36', (await val(recv(qdlg, 0))) === '36');
  await qdlg.locator('#grn-form-items').scrollIntoViewIfNeeded();
  await qty(qdlg, 'Accepted', A).fill('30');
  check('Quick Actions form: Received 36, Accepted 30 → Rejected 6', (await val(qty(qdlg, 'Rejected', A))) === '6');
  await shot('05-quick-actions');
}

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
