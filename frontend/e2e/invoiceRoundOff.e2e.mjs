/**
 * Browser spec — manual Round Off on the Vendor Invoice form (Step 1.11 Bill Passing) and its
 * propagation to the invoice, voucher, Tally-ready voucher and the detail screens.
 *
 *   backend (own scratch DB, guarded):
 *     node src/scripts/e2eInvoiceRoundOffFixture.js --seed-ui
 *     PORT=5097 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_invroundoff node src/scripts/e2eServer.js   (AWS, BREVO and SMTP vars blanked)
 *   frontend: VITE_API_URL=http://127.0.0.1:5097/api/v1 node node_modules/vite/bin/vite.js --port 3102 --host 127.0.0.1 --strictPort
 *   run:      node e2e/invoiceRoundOff.e2e.mjs        (APP / API env override the defaults)
 * Login: roundoff-e2e@test.local / E2e@12345 (MD). Needs --seed-ui again before every run.
 */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { assertE2ESetup } from './_e2eSafety.mjs';

const APP = process.env.APP || 'http://127.0.0.1:3102';
const API = process.env.API || 'http://127.0.0.1:5097/api/v1';
const SHOTS = process.env.SHOT_DIR || 'e2e/shots';
await assertE2ESetup(APP, API, 'invoiceRoundOff.e2e.mjs');
fs.mkdirSync(SHOTS, { recursive: true });

let fails = 0; let passes = 0;
const check = (label, ok, detail = '') => { if (ok) passes += 1; else fails += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        → ${String(detail).slice(0, 400)}` : ''}`); };
const consoleErrors = []; const apiErrors = [];

const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${page.url().replace(APP, '')} :: ${m.text().slice(0, 160)}`); });
page.on('response', (r) => { if (r.url().includes('/api/v1') && r.status() >= 400) apiErrors.push(`${r.status()} ${r.request().method()} ${r.url().split('/api/v1')[1].split('?')[0]}`); });
const flat = (t) => t.replace(/\s+/g, ' ');
const body = async () => flat(await page.locator('body').innerText());
const boot = () => page.evaluate(() => document.getElementById('initial-boot')?.remove());
const go = async (u) => { await page.goto(`${APP}${u}`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('#root > *'); await boot(); await page.waitForTimeout(1200); };
const waitText = async (rx, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (rx.test(await body())) return true; await page.waitForTimeout(250); } return false; };
const shot = (name) => page.screenshot({ path: `${SHOTS}/roundoff-${name}.png` });
const money = (s) => Number(String(s).replace(/[^0-9.\-]/g, ''));

await page.goto(APP, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#root > *'); await boot();
await page.locator('input[autocomplete="email"]').fill('roundoff-e2e@test.local');
await page.locator('input[autocomplete="current-password"]').fill('E2e@12345');
await page.getByRole('button', { name: /sign in to workspace/i }).click({ timeout: 90000 });
await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 20000 });
const token = await page.evaluate(() => Object.values(localStorage).find((v) => /^eyJ/.test(v)) || null);
const api = async (p) => (await (await fetch(`${API}${p}`, { headers: { Authorization: `Bearer ${token}` } })).json());
const invByNo = async (no) => (await api(`/procurement/vendor-invoices?search=${encodeURIComponent(no)}&limit=5`)).data.find((i) => i.invoiceNumber === no);
const voucherOf = async (id) => (await api(`/procurement/vouchers/by-invoice/${id}`)).data.find((v) => v.voucherStatus !== 'CANCELLED');

const dlg = () => page.getByRole('dialog');
const amountText = async () => money(await page.getByTestId('vi-round-amount').innerText());
const adjText = async () => ((await page.getByTestId('vi-round-adjustment').count()) ? flat(await page.getByTestId('vi-round-adjustment').innerText()) : '');
const numInputs = () => dlg().locator('input[type="number"]');
const setNum = async (i, v) => { const el = numInputs().nth(i); await el.fill(String(v)); await page.waitForTimeout(150); };
const rowInputs = { qty: 0, rate: 1, gst: 2 };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

console.log('\n[open the New Invoice form, pick the GRN, enter ₹1,500.40]');
await go('/procurement/vendor-invoices');
await page.getByRole('button', { name: 'New Invoice' }).click();
await dlg().waitFor();
await page.getByLabel('GRN No').click();
await page.getByRole('option', { name: /GRN-RO-2\b/ }).click();
await dlg().getByText('Step 1.11').click();
await dlg().locator('[data-testid="vi-invoice-no"]').fill('UI-RO-1');
await dlg().locator('input[type="file"]').first().setInputFiles({ name: 'vendor-invoice.pdf', mimeType: 'application/pdf', buffer: PDF });
await waitText(/vendor-invoice\.pdf/);
check('the items table appears with a round-off control beside the invoice amount', await page.getByTestId('vi-round-off').count() === 1 && await page.getByTestId('vi-round-down').count() === 1 && await page.getByTestId('vi-round-up').count() === 1);
await setNum(rowInputs.qty, 1); await setNum(rowInputs.rate, 1500.40); await setNum(rowInputs.gst, 0);
check('calculated total shows ₹1,500.40 with no Round Off line yet', (await amountText()) === 1500.4 && (await adjText()) === '' && await page.getByTestId('vi-round-reset').count() === 0, String(await amountText()));
check('Round Off is optional — footer has no round-off figure when untouched', await page.getByTestId('vi-footer-round-off').count() === 0);
await shot('1-form-untouched');

console.log('\n[buttons: size, tooltips, layout]');
const bd = await page.getByTestId('vi-round-down').boundingBox(); const bu = await page.getByTestId('vi-round-up').boundingBox();
check('buttons are compact (24–28 px)', bd.width >= 24 && bd.width <= 28 && bd.height >= 24 && bd.height <= 28 && bu.width >= 24 && bu.width <= 28, JSON.stringify([bd, bu]));
const amtBox = await page.getByTestId('vi-round-amount').boundingBox();
check('layout [ − ]  amount  [ + ]: minus left of the amount, plus right of it, same line',
  bd.x + bd.width <= amtBox.x + 1 && bu.x >= amtBox.x + amtBox.width - 1 && Math.abs((bd.y + bd.height / 2) - (amtBox.y + amtBox.height / 2)) < 6, JSON.stringify([bd, amtBox, bu]));
await page.getByTestId('vi-round-down').hover(); await page.waitForTimeout(500);
check('minus tooltip says "Round Down"', /Round Down/.test(await page.getByRole('tooltip').innerText().catch(() => '')));
await page.mouse.move(5, 5); await page.waitForTimeout(300);
await page.getByTestId('vi-round-up').hover(); await page.waitForTimeout(500);
check('plus tooltip says "Round Up"', /Round Up/.test(await page.getByRole('tooltip').innerText().catch(() => '')));
await page.mouse.move(5, 5);
const noHScroll = await dlg().evaluate((d) => { const c = d; const scroller = [...c.querySelectorAll('*')].find((e) => getComputedStyle(e).overflowY === 'auto' && e.scrollHeight > 0); return { paper: c.scrollWidth <= c.clientWidth + 1, scroller: !scroller || scroller.scrollWidth <= scroller.clientWidth + 1 }; });
check('no horizontal scrolling introduced in the dialog', noHScroll.paper && noHScroll.scroller, JSON.stringify(noHScroll));

console.log('\n[Round Down / Up / repeated clicks / switching / reset — always from the original]');
await page.getByTestId('vi-round-down').click();
check('Minus → ₹1,500.00 with "Round Off: −₹0.40"', (await amountText()) === 1500 && /−₹0\.40/.test(await adjText()), `${await amountText()} ${await adjText()}`);
check('Minus button is shown active; Reset appears', (await page.getByTestId('vi-round-down').getAttribute('aria-pressed')) === 'true' && await page.getByTestId('vi-round-reset').count() === 1);
let sum = flat(await page.getByTestId('vi-form-summary').innerText());
check('footer summary: CALCULATED ₹1,500.40 · ROUND OFF −₹0.40 · = INVOICE ₹1,500.00 · NET PAYABLE ₹1,500.00', /CALCULATED\s*₹1,500\.40/.test(sum) && /ROUND OFF\s*−₹0\.40/.test(sum) && /= INVOICE\s*₹1,500\.00/.test(sum) && /NET PAYABLE\s*₹1,500\.00/.test(sum), sum);
await shot('2-rounded-down');
for (let i = 0; i < 4; i += 1) await page.getByTestId('vi-round-down').click();
check('repeated Minus clicks → still ₹1,500.00 (no cumulative decrease)', (await amountText()) === 1500 && /−₹0\.40/.test(await adjText()));
await page.getByTestId('vi-round-up').click();
check('Plus → ₹1,501.00 with "Round Off: +₹0.60"', (await amountText()) === 1501 && /\+₹0\.60/.test(await adjText()), `${await amountText()} ${await adjText()}`);
await shot('3-rounded-up');
for (let i = 0; i < 4; i += 1) await page.getByTestId('vi-round-up').click();
check('repeated Plus clicks → still ₹1,501.00 (no cumulative increase)', (await amountText()) === 1501);
await page.getByTestId('vi-round-down').click(); await page.getByTestId('vi-round-up').click(); await page.getByTestId('vi-round-down').click();
check('switching Plus ↔ Minus always works from the original (ends ₹1,500.00)', (await amountText()) === 1500 && /−₹0\.40/.test(await adjText()));
await page.getByTestId('vi-round-reset').click();
check('Reset → original ₹1,500.40, no Round Off line, no Reset link, buttons inactive',
  (await amountText()) === 1500.4 && (await adjText()) === '' && await page.getByTestId('vi-round-reset').count() === 0
  && (await page.getByTestId('vi-round-down').getAttribute('aria-pressed')) === 'false');

console.log('\n[recalculation after rounding: qty / rate / GST]');
await page.getByTestId('vi-round-down').click();
await setNum(rowInputs.qty, 2); await setNum(rowInputs.rate, 225.40); // 450.80
check('qty + rate changed after Minus → 450.80 → ₹450.00, adjustment −₹0.80 (not −0.40)', (await amountText()) === 450 && /−₹0\.80/.test(await adjText()), `${await amountText()} ${await adjText()}`);
await setNum(rowInputs.gst, 5); // 450.80 + 22.54 = 473.34
check('GST changed → 473.34 → ₹473.00, adjustment −₹0.34', (await amountText()) === 473 && /−₹0\.34/.test(await adjText()), `${await amountText()} ${await adjText()}`);
await page.getByTestId('vi-round-up').click();
check('Plus → ₹474.00, +₹0.66', (await amountText()) === 474 && /\+₹0\.66/.test(await adjText()));
await setNum(rowInputs.qty, 1); await setNum(rowInputs.rate, 1500.40); await setNum(rowInputs.gst, 0);
check('back to 1 × 1,500.40 with Plus still selected → ₹1,501.00', (await amountText()) === 1501);

console.log('\n[create with Round Down; the saved invoice + auto voucher carry the rounded amount]');
await page.getByTestId('vi-round-down').click();
await page.getByRole('button', { name: 'Create Voucher' }).click();
const saved = await waitText(/Invoice UI-RO-1 saved/);
check('invoice saved (and its voucher prepared)', saved, (await body()).slice(0, 300));
await page.waitForTimeout(800);
const i1 = await invByNo('UI-RO-1');
check('API: invoiceAmount 1500, roundOffMode DOWN, roundOffAmount −0.4, net 1500',
  i1 && i1.invoiceAmount === 1500 && i1.roundOffMode === 'DOWN' && Math.abs(i1.roundOffAmount + 0.4) < 1e-9 && i1.netPayableAmount === 1500, JSON.stringify(i1 && [i1.invoiceAmount, i1.roundOffMode, i1.roundOffAmount, i1.netPayableAmount]));
const v1 = i1 && await voucherOf(i1._id);
check('API: its voucher = 1500 / round off −0.4 / net 1500 / balance 1500', v1 && v1.invoiceAmount === 1500 && Math.abs(v1.roundOffAmount + 0.4) < 1e-9 && v1.netPayableAmount === 1500 && v1.balanceAmount === 1500, JSON.stringify(v1 && [v1.invoiceAmount, v1.roundOffAmount, v1.netPayableAmount, v1.balanceAmount]));
await page.waitForTimeout(600);
const listTxt = await body();
check('invoice list shows ₹1,500.00 (not 1,500.40)', /UI-RO-1/.test(listTxt) && !/1,500\.40/.test(listTxt.split('UI-RO-1')[1]?.slice(0, 200) || ''));

console.log('\n[reopen: the selected rounding is preserved; locked once a voucher exists]');
await go(`/procurement/vendor-invoices/${i1._id}?step=1.10`);
await waitText(/UI-RO-1/);
let t = await body();
check('detail page shows Invoice Amount ₹1,500.00 and a Round Off tile −₹0.40', /Invoice Amount\s*₹1,500\.00/i.test(t) && /Round Off\s*−₹0\.40/i.test(t), t.slice(0, 300));
await shot('4-detail');
await page.getByRole('button', { name: 'Edit' }).first().click();
await dlg().waitFor();
await page.waitForTimeout(1200);
check('Edit reopens with ₹1,500.00 and "Round Off: −₹0.40" preserved', (await amountText()) === 1500 && /−₹0\.40/.test(await adjText()), `${await amountText()} ${await adjText()}`);
check('both buttons are disabled (voucher already prepared) and Reset is hidden', await page.getByTestId('vi-round-down').isDisabled() && await page.getByTestId('vi-round-up').isDisabled() && await page.getByTestId('vi-round-reset').count() === 0);
await page.getByTestId('vi-round-down').locator('..').hover({ force: true }); await page.waitForTimeout(600);
check('tooltip explains why it is locked', /locked/i.test(await page.getByRole('tooltip').innerText().catch(() => '')));
await shot('5-locked');
await page.getByRole('button', { name: 'Cancel' }).click();

console.log('\n[voucher + MD approval screens show the rounded payable]');
await go(`/procurement/vouchers/${v1._id}`);
await waitText(/Net Payable/);
t = await body();
check('voucher shows Invoice Amount ₹1,500.00, Round Off (incl.) −₹0.40, Net Payable ₹1,500.00', /Invoice Amount\s*₹1,500\.00/i.test(t) && /Round Off \(incl\.\)\s*−₹0\.40/i.test(t) && /Net Payable\s*₹1,500\.00/i.test(t), t.slice(0, 400));
await shot('6-voucher');

console.log('\n[an invoice still without a voucher: change the rounding, then save]');
const seeded = await invByNo('INV-RO-1');
await go('/procurement/vendor-invoices');
await waitText(/INV-RO-1/);
await page.getByRole('row', { name: /INV-RO-1/ }).getByRole('button', { name: /edit|upload/i }).first().click().catch(async () => { await go(`/procurement/vendor-invoices/${seeded._id}`); await page.getByRole('button', { name: 'Edit' }).first().click(); });
await dlg().waitFor(); await page.waitForTimeout(1200);
check('seeded invoice reopens with Minus active: ₹1,500.00, −₹0.40, controls enabled',
  (await amountText()) === 1500 && /−₹0\.40/.test(await adjText()) && !(await page.getByTestId('vi-round-up').isDisabled()) && (await page.getByTestId('vi-round-down').getAttribute('aria-pressed')) === 'true');
await page.getByTestId('vi-round-up').click();
check('switch to Plus → ₹1,501.00 (+₹0.60)', (await amountText()) === 1501 && /\+₹0\.60/.test(await adjText()));
await page.getByRole('button', { name: 'Save Changes' }).click();
await waitText(/INV-RO-1 saved/);
await page.waitForTimeout(800);
const s2 = await invByNo('INV-RO-1'); const sv2 = s2 && await voucherOf(s2._id);
check('API: seeded invoice now 1501 (UP, +0.6); its voucher 1501', s2.invoiceAmount === 1501 && s2.roundOffMode === 'UP' && sv2 && sv2.netPayableAmount === 1501 && sv2.balanceAmount === 1501, JSON.stringify([s2.invoiceAmount, s2.roundOffMode, sv2 && sv2.netPayableAmount]));

console.log('\n[small screens: no horizontal overflow of the dialog]');
await go('/procurement/vendor-invoices');
await page.setViewportSize({ width: 820, height: 900 });
await page.getByRole('button', { name: 'New Invoice' }).click(); await dlg().waitFor();
await page.getByLabel('GRN No').click(); await page.getByRole('option', { name: /GRN-RO-3\b/ }).click(); await dlg().getByText('Step 1.11').click();
await page.waitForTimeout(600);
await page.getByTestId('vi-round-up').click();
const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
check('820px: the page itself does not scroll sideways; the controls stay visible', docOverflow && await page.getByTestId('vi-round-up').isVisible());
await shot('7-narrow');

console.log(`\n${fails ? `FAILED — ${fails} check(s) failed, ${passes} passed` : `ALL ${passes} CHECKS PASSED`}`);
const realErr = consoleErrors.filter((e) => !/favicon|ResizeObserver|Failed to load resource/.test(e));
console.log(`console errors: ${realErr.length}${realErr.length ? `\n  ${realErr.slice(0, 5).join('\n  ')}` : ''}`);
console.log(`API 4xx/5xx: ${apiErrors.length}${apiErrors.length ? `\n  ${[...new Set(apiErrors)].slice(0, 8).join('\n  ')}` : ''}`);
await browser.close();
process.exit(fails ? 1 : 0);
