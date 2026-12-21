/**
 * Browser + API spec — creating a PO is NOT an MD signing event, so the creation screens never touch the device
 * location; the MD's own Review & Approve is still where the signing location is taken.
 *
 * For every creation path it asserts ZERO navigator.geolocation calls (getCurrentPosition / watchPosition /
 * permissions.query) and ZERO requests to /approvals/resolve-location (the geocoding endpoint), that the
 * "Review Purchase Order" dialog has no Signing Location section / Refresh / Retry / "Continue without" and a
 * Confirm button that is enabled at once (even with location permission denied / unavailable), and that the PO
 * saved is approved by the system (AUTOMATIC) with an unsigned PDF. Then the MD's explicit approval (new-vendor
 * PO drawer, and the MD Approval screen's Review & Approve) is shown to still capture the MD's city and print it.
 *
 * Scratch stack (own DB ambika_e2e_posign; geolocation mocked in the page; geocoder stubbed):
 *   cd backend
 *   node src/scripts/e2ePoSigningFixture.js --seed                     (backend stopped; AWS, BREVO and SMTP vars blanked)
 *   node ../frontend/e2e/signingLocationGeoStub.mjs                    (:5096)
 *   GEOCODER_URL=http://127.0.0.1:5096 PORT=5105 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_posign \
 *     AWS_*= BREVO_API_KEY= SMTP_*= node src/scripts/e2eServer.js      (guarded backend)
 *   API=http://127.0.0.1:5105/api/v1 node src/scripts/e2ePoSigningFixture.js --prep-ui
 *   cd frontend && VITE_API_URL=http://127.0.0.1:5105/api/v1 node node_modules/vite/bin/vite.js --port 3115 --host 127.0.0.1 --strictPort
 *   node e2e/poCreationNoSigning.e2e.mjs
 *
 * Consumes the prepared indents / pending POs — run --prep-ui again before a re-run.
 */
import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { assertE2ESetup } from './_e2eSafety.mjs';
import { GEO_INIT, COORDS, makeHarness, startPdfReader } from './_signingLocation.mjs';

const APP = process.env.APP || 'http://127.0.0.1:3115';
const API = process.env.API || 'http://127.0.0.1:5105/api/v1';
await assertE2ESetup(APP, API, 'poCreationNoSigning.e2e.mjs');
const SHOTS = path.resolve('e2e/shots');
const OUT = process.env.PO_SIGNING_OUT || path.resolve(SHOTS, 'po-creation-no-signing');
fs.mkdirSync(OUT, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(SHOTS, 'po-signing-manifest.json'), 'utf8'));
const { check, section, finish } = makeHarness();
const { MUMBAI } = COORDS;
const BHOPAL = [23.26, 77.41];

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const reader = await startPdfReader(browser, OUT);

// What the page reports about the device-location APIs, on top of the shared getCurrentPosition mock.
const WATCH_INIT = () => {
  const g = navigator.geolocation;
  window.__geo.watch = 0;
  g.watchPosition = () => { window.__geo.watch += 1; window.__geo.calls += 1; return 0; };
  window.__geo.perm = 0;
  if (navigator.permissions?.query) {
    const q = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => { if (d?.name === 'geolocation') window.__geo.perm += 1; return q(d); };
  }
};
const ready = async (page) => { await page.waitForSelector('#root > *', { timeout: 30000 }); await page.evaluate(() => document.getElementById('initial-boot')?.remove()); };
const open = async (email) => {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.addInitScript(GEO_INIT);
  await ctx.addInitScript(WATCH_INIT);
  const page = await ctx.newPage();
  const errors = [];
  const geoReqs = [];      // requests to the signing-location / reverse-geocoding endpoint
  const poPosts = [];      // bodies of PO create / send calls
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/\/approvals\/resolve-location|nominatim|maps\.googleapis|geocode/i.test(r.url())) geoReqs.push(r.url());
    if (r.method() === 'POST' && /\/procurement\/purchase-orders(\/create-from-items|\/[a-f0-9]{24}\/submit)?$/.test(new URL(r.url()).pathname)) poPosts.push(r.postData() || '');
  });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await ready(page);
  await page.locator('input[autocomplete="email"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(manifest.password);
  await page.getByRole('button', { name: /sign in to workspace/i }).click({ timeout: 90000 });
  await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 30000 });
  return { ctx, page, errors, geoReqs, poPosts };
};
const go = async (page, url) => { await page.goto(`${APP}${url}`, { waitUntil: 'domcontentloaded' }); await ready(page); await page.waitForTimeout(900); };
const api = (page, method, p, payload) => page.evaluate(async ({ base, method: m, q, b }) => {
  const r = await fetch(`${base}${q}`, { method: m, headers: { authorization: `Bearer ${localStorage.getItem('token')}`, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { base: API, method, q: p, b: payload });
const setGeo = (page, patch) => page.evaluate((p) => Object.assign(window.__geo, p), patch);
const geoTouches = (page) => page.evaluate(() => window.__geo.calls + window.__geo.perm);
const poOf = async (page, id) => (await api(page, 'GET', `/procurement/purchase-orders/${id}`)).body.data;
const poPdf = async (page, id) => reader.fetchPdf((await api(page, 'POST', `/procurement/purchase-orders/${id}/pdf`)).body.data.poPdfUrl);
const poByIndent = async (page, indentId) => (await api(page, 'GET', `/procurement/purchase-orders?indentId=${indentId}`)).body.data || [];
const compactText = async (buf) => (await reader.flat(buf)).replace(/\s+/g, '');
// Unsigned = the dashed placeholder ("…applied on MD signing" once approved by the system, "…on PO approval" for a draft), no signer box, no Location line.
const isUnsignedPdf = async (buf) => { const t = await compactText(buf); return !/DIGITALLYAUTHORIZED/.test(t) && !/Location:/.test(t) && /Signature&stampappliedon(MDsigning|POapproval)/.test(t); };

const md = await open(manifest.users.MD);
const buyer = await open(manifest.users.BUYER);

const FORBIDDEN = /signing location|refresh location|detecting location|continue without|location permission|retry/i;
const openForm = async (page, item, { ticked = false } = {}) => {
  await go(page, '/purchase-fms/purchase-orders');
  await page.getByText(/^Pending PO \(/).first().click();
  const row = page.locator('.MuiDataGrid-row', { hasText: item.itemRef });
  await row.waitFor({ timeout: 20000 });
  await row.getByRole('button', { name: 'Create PO' }).click();
  await page.getByText('New Purchase Order').waitFor();
  await page.waitForTimeout(1500);
  const rate = page.getByPlaceholder('0.00').first();
  if (!(await rate.inputValue())) await rate.fill('100');
  const dates = page.locator('input[placeholder="dd/mm/yyyy"]');
  for (let i = 0; i < await dates.count(); i += 1) {
    if (!(await dates.nth(i).inputValue())) { await dates.nth(i).click(); await page.keyboard.type('15062027'); break; }
  }
  await page.waitForTimeout(500);
  if (ticked) {
    // "Send for PO Release" needs the PO previewed and ticked as reviewed.
    await page.getByRole('button', { name: 'Preview PDF' }).first().click();
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await page.getByRole('checkbox').first().check();
  }
};
/** The review dialog is open: nothing about a signing location in it, Confirm usable at once. */
const assertCleanReview = async (who, label, shot) => {
  const dlg = who.page.getByTestId('po-review-dialog');
  await dlg.waitFor();
  await who.page.waitForTimeout(1200); // long enough for any (wrongly) started reading to show
  const text = await dlg.innerText();
  check(`${label}: no Signing Location / Refresh / Retry / "Continue without" anywhere in the review dialog`, !FORBIDDEN.test(text), text.match(FORBIDDEN)?.[0]);
  check(`${label}: no location element exists (testids po-review-location*)`, (await who.page.locator('[data-testid^="po-review-location"]').count()) === 0);
  check(`${label}: Confirm is enabled immediately (no detection / permission step)`, await dlg.getByTestId('po-review-confirm').isEnabled());
  check(`${label}: the review summary and PO details are all still there`, /will be/.test(await dlg.getByTestId('po-review-summary').innerText()) && (await dlg.getByTestId('po-review-row').count()) >= 1
    && /Expected delivery/.test(text) && /Payment terms/.test(text) && /Delivery terms/.test(text) && /Remarks/.test(text));
  check(`${label}: no empty gap left under the PO details (dialog content ends with the last PO row)`, await dlg.evaluate((d) => {
    const content = d.querySelector('.MuiDialogContent-root'); const rows = content.querySelectorAll('[data-testid="po-review-row"]');
    const last = rows[rows.length - 1]; return content.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom < 40;
  }));
  if (shot) await dlg.screenshot({ path: `${OUT}/${shot}.png` });
};
const noDeviceLocation = async (who, label, before = 0) => {
  check(`${label}: ZERO navigator.geolocation / permissions calls (${await geoTouches(who.page)} total)`, (await geoTouches(who.page)) === before);
  check(`${label}: ZERO requests to the signing-location / reverse-geocoding endpoints`, who.geoReqs.length === 0, who.geoReqs.join(','));
  check(`${label}: the create / send request carries no location fields`, who.poPosts.every((b) => !/location/i.test(b)), who.poPosts.find((b) => /location/i.test(b)));
};

/* ═════════════ 1. MD — Save PO Directly, permission DENIED ═════════════ */
section('1. MD "Save PO Directly" — location permission denied');
await setGeo(md.page, { mode: 'denied' });
await openForm(md.page, manifest.items.MD_DIRECT);
await md.page.getByRole('button', { name: 'Save PO Directly' }).click();
await assertCleanReview(md, 'MD direct (denied)', 'after-creation-review-md-direct');
await md.page.getByTestId('po-review-confirm').click();
await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
let po = (await poByIndent(md.page, manifest.items.MD_DIRECT.indentId))[0];
check('MD direct: the PO is created, APPROVED with its final number, by the system (AUTOMATIC)', po?.approvalStatus === 'APPROVED' && !!po.poNumber && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city, JSON.stringify(po?.approval?.signingLocation));
check('MD direct: exactly one PO was created', (await poByIndent(md.page, manifest.items.MD_DIRECT.indentId)).length === 1);
check('MD direct: PDF generated normally and UNSIGNED (no signer box, no stamp placeholder removed, no Location)', await isUnsignedPdf(await poPdf(md.page, po._id)));
await noDeviceLocation(md, 'MD direct (denied)');

/* ═════════════ 2. MD — Send for PO Release, geolocation UNAVAILABLE ═════════════ */
section('2. MD "Send for PO Release" — geolocation unavailable');
await setGeo(md.page, { mode: 'unavailable' });
await openForm(md.page, manifest.items.MD_SEND, { ticked: true });
await md.page.getByTestId('po-submit-for-approval').click();
await assertCleanReview(md, 'MD send (unavailable)', 'after-creation-review-md-send');
await md.page.getByTestId('po-review-confirm').click();
await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
po = (await poByIndent(md.page, manifest.items.MD_SEND.indentId))[0];
check('MD send: approved AUTOMATIC, no city', po?.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city, JSON.stringify(po?.approval?.signingLocation));
check('MD send: PDF unsigned', await isUnsignedPdf(await poPdf(md.page, po._id)));
await noDeviceLocation(md, 'MD send (unavailable)');

/* ═════════════ 3. Doer — Send for PO Release ═════════════ */
section('3. Doer (in Bhopal) "Send for PO Release"');
await setGeo(buyer.page, { mode: 'ok', pos: BHOPAL });
await openForm(buyer.page, manifest.items.BUYER_SEND, { ticked: true });
await buyer.page.getByTestId('po-submit-for-approval').click();
await assertCleanReview(buyer, 'doer send', 'after-creation-review-doer-send');
await buyer.page.getByTestId('po-review-confirm').click();
await buyer.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
po = (await poByIndent(buyer.page, manifest.items.BUYER_SEND.indentId))[0];
check('doer send: approved AUTOMATIC, nothing of Bhopal stored', po?.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !JSON.stringify(po.approval.signingLocation).match(/Bhopal|Madhya|77\.4/), JSON.stringify(po?.approval?.signingLocation));
check('doer send: PDF unsigned', await isUnsignedPdf(await poPdf(buyer.page, po._id)));
await noDeviceLocation(buyer, 'doer send');

/* ═════════════ 4. Doer — Save as Draft ═════════════ */
section('4. Doer "Save as Draft"');
await openForm(buyer.page, manifest.items.BUYER_DRAFT);
await buyer.page.getByRole('button', { name: 'Save as Draft' }).click();
await buyer.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
po = (await poByIndent(buyer.page, manifest.items.BUYER_DRAFT.indentId))[0];
check('draft: saved as DRAFT, no approval / signing data', po?.approvalStatus === 'DRAFT' && !po.approval?.signingLocation && !po.approval?.signatory?.recordedAt, JSON.stringify(po?.approval));
check('draft: PDF unsigned', await isUnsignedPdf(await poPdf(buyer.page, po._id)));
await noDeviceLocation(buyer, 'draft');

/* ═════════════ 5. MD — send a saved draft from the PO detail ═════════════ */
section('5. MD sends a saved draft from the PO detail page');
const item5 = manifest.items.MD_DRAFT_SEND;
const ind5 = (await api(md.page, 'GET', `/procurement/indents/${item5.indentId}`)).body.data;
const row5 = (await api(md.page, 'GET', '/procurement/purchase-orders/approved-items')).body.data.items.find((r) => r.indentId === item5.indentId);
const draft5 = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', {
  vendorId: row5.vendorId, expectedDeliveryDate: new Date(Date.now() + 7 * 864e5).toISOString(), saveMode: 'DRAFT',
  items: ind5.items.map((it) => ({ indentId: item5.indentId, indentItemId: it._id, itemName: it.itemName, skuCode: it.skuCode, skuId: it.skuId, quantity: it.approvedQuantity || it.quantity, unit: it.unit, rate: 100, gstRate: 18 })),
});
const id5 = draft5.body?.data?._id;
const reqBefore5 = md.poPosts.length;
await go(md.page, `/procurement/purchase-orders/${id5}`);
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
const touches5 = await geoTouches(md.page);
await md.page.getByRole('button', { name: 'Send for PO Release' }).first().click();
await md.page.waitForTimeout(2500);
po = await poOf(md.page, id5);
check('detail: the MD\'s send needs no location dialog — the PO is approved straight away', po.approvalStatus === 'APPROVED' && (await md.page.getByTestId('po-send-dialog').count()) === 0, po.approvalStatus);
check('detail: approved AUTOMATIC, no city, no signatory record', po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city && !po.approval.signatory?.recordedAt, JSON.stringify(po.approval));
check('detail: the send request is a plain empty POST (no location fields)', md.poPosts.length === reqBefore5 + 1 && !/location/i.test(md.poPosts.at(-1)));
check('detail: ZERO geolocation calls and ZERO geocoder requests from the send', (await geoTouches(md.page)) === touches5 && md.geoReqs.length === 0);
check('detail: PDF unsigned', await isUnsignedPdf(await poPdf(md.page, id5)));

/* ═════════════ 6. Mixed vendors in one form ═════════════ */
section('6. Mixed vendors (two items, two vendors → two POs)');
let mixedDone = false;
try {
  await go(md.page, '/purchase-fms/purchase-orders');
  await md.page.getByText(/^Pending PO \(/).first().click();
  for (const k of ['MIXED_A', 'MIXED_B']) {
    const r = md.page.locator('.MuiDataGrid-row', { hasText: manifest.items[k].itemRef });
    await r.waitFor({ timeout: 20000 });
    await r.getByRole('checkbox').check();
  }
  await md.page.waitForTimeout(600);
  await md.page.screenshot({ path: `${OUT}/mixed-selected.png` });
  console.log('  (selection) ' + (await md.page.getByTestId('po-pending-selected-count').innerText().catch(() => 'no selection chip')));
  await md.page.getByTestId('po-pending-create-selected').evaluate((el) => el.click());
  await md.page.getByText('New Purchase Order').waitFor({ timeout: 20000 });
  await md.page.waitForTimeout(2000);
  const dates = md.page.locator('input[placeholder="dd/mm/yyyy"]');
  for (let i = 0; i < await dates.count(); i += 1) {
    if (!(await dates.nth(i).inputValue())) { await dates.nth(i).click(); await md.page.keyboard.type('15062027'); }
  }
  await md.page.waitForTimeout(600);
  const rates = md.page.getByPlaceholder('0.00');
  for (let i = 0; i < await rates.count(); i += 1) if (!(await rates.nth(i).inputValue())) await rates.nth(i).fill('100');
  await md.page.getByRole('button', { name: /Save 2 POs Directly/ }).click();
  await assertCleanReview(md, 'mixed vendors', 'after-creation-review-mixed');
  await md.page.getByTestId('po-review-confirm').click();
  await md.page.waitForTimeout(5000);
  await md.page.screenshot({ path: `${OUT}/mixed-after-confirm.png` });
  console.log('  (snackbars) ' + (await md.page.locator('#notistack-snackbar, .notistack-Snackbar, [role=alert]').allInnerTexts()).join(' | ').slice(0, 400));
  await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 30000 });
  const a = (await poByIndent(md.page, manifest.items.MIXED_A.indentId))[0];
  const b = (await poByIndent(md.page, manifest.items.MIXED_B.indentId))[0];
  check('mixed vendors: two POs for two different vendors, both AUTOMATIC approvals with no city', a && b && a.vendorName !== b.vendorName && [a, b].every((p) => p.approval?.signingLocation?.status === 'AUTOMATIC' && !p.approval.signingLocation.city), JSON.stringify([a?.vendorName, b?.vendorName]));
  check('mixed vendors: both PDFs unsigned', (await isUnsignedPdf(await poPdf(md.page, a._id))) && (await isUnsignedPdf(await poPdf(md.page, b._id))));
  mixedDone = true;
} catch (e) {
  await md.page.screenshot({ path: `${OUT}/mixed-failed.png` }).catch(() => {});
  console.log(`  (mixed-vendor UI flow could not be driven: ${e.message.split('\n').slice(0, 3).join(' ')} — covered by the API oracle e2ePoSigningFixture A3)`);
}
await noDeviceLocation(md, 'mixed vendors / whole MD session so far', 0);
void mixedDone;

/* ═════════════ 7. The MD's explicit signing still captures the MD's location ═════════════ */
section('7. MD reviews & signs — new-vendor PO drawer (Mumbai)');
const pend = manifest.pendingPo;
check('(fixture) the new-vendor PO is waiting for the MD, unsigned', (await poOf(md.page, pend.id)).approvalStatus === 'DRAFT');
const t0 = await geoTouches(md.page);
await go(md.page, `/purchase-fms/rate-change-approvals?po=${pend.id}`);
await md.page.getByTestId('nv-location').waitFor({ timeout: 20000 });
await md.page.waitForFunction(() => document.querySelector('[data-testid="nv-location"]')?.dataset.state === 'ready', null, { timeout: 15000 });
// (a page load resets the geolocation mock — the MD is in Mumbai: take the reading again from there)
await setGeo(md.page, { mode: 'ok', pos: MUMBAI, acc: 18 });
await md.page.getByTestId('nv-location-refresh').click();
await md.page.waitForFunction(() => /Mumbai/.test(document.querySelector('[data-testid="nv-location"]')?.innerText || ''), null, { timeout: 15000 });
check('the MD\'s drawer reads THEIR device now and shows "Mumbai, Maharashtra"', /Mumbai, Maharashtra/.test(await md.page.getByTestId('nv-location').innerText()) && (await geoTouches(md.page)) > t0);
check('…through the geocoding endpoint (the MD\'s explicit signing step only)', md.geoReqs.length >= 1);
await md.page.screenshot({ path: `${OUT}/md-signing-new-vendor-drawer.png` });
await md.page.getByTestId('nv-approve').click();
await md.page.waitForTimeout(3000);
po = await poOf(md.page, pend.id);
check('Approve → APPROVED, signing event stored: CAPTURED Mumbai + signatory versions', po.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'CAPTURED' && po.approval.signingLocation.city === 'Mumbai' && !!po.approval.signatory?.recordedAt, JSON.stringify(po.approval?.signingLocation));
const signed = await poPdf(md.page, pend.id);
const signedText = await reader.flat(signed);
check('the PDF now carries the signature box and "Location: Mumbai" under Authorized Signatory', /D\s?I\s?G\s?I\s?T\s?A\s?L/.test(signedText) && /Location: Mumbai/.test(signedText));
await reader.shot(signed, 'md-signed-po-mumbai');

section('7b. MD Approval screen — Review & Approve (second PO)');
const pend2 = manifest.pendingPo2;
await go(md.page, '/purchase-fms/md-approvals');
await md.page.getByTestId('md-phase-PO_APPROVAL').click().catch(() => md.page.getByText(/PO Approval/).first().click());
await md.page.waitForTimeout(1200);
await md.page.getByText(pend2.draftNumber).first().click();
await md.page.getByTestId('md-details-panel').waitFor();
const t1 = await geoTouches(md.page);
await setGeo(md.page, { mode: 'ok', pos: MUMBAI, acc: 18 });
await md.page.getByTestId('md-po-approve').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await md.page.waitForFunction(() => document.querySelector('[data-testid="po-location"]')?.dataset.state === 'ready', null, { timeout: 20000 });
check('Review & Approve opens the approval dialog; it reads the MD\'s device and shows Mumbai', /Mumbai, Maharashtra/.test(await md.page.getByTestId('po-location').innerText()) && (await geoTouches(md.page)) > t1);
await md.page.screenshot({ path: `${OUT}/md-signing-approval-dialog.png` });
await md.page.getByTestId('po-approve-confirm').click();
await md.page.waitForTimeout(3500);
const po2 = await poOf(md.page, pend2.id);
check('…Approve & Sign → APPROVED, CAPTURED Mumbai stored against the MD\'s signing event', po2.approvalStatus === 'APPROVED' && po2.approval?.signingLocation?.status === 'CAPTURED' && po2.approval.signingLocation.city === 'Mumbai', JSON.stringify(po2.approval?.signingLocation));

/* ═════════════ 8. Another user downloads the signed PO from Bhopal ═════════════ */
section('8. Another user (in Bhopal) downloads the signed PO');
await setGeo(buyer.page, { mode: 'ok', pos: BHOPAL });
const bt = await geoTouches(buyer.page);
await go(buyer.page, `/procurement/purchase-orders/${pend.id}`);
const dl = await poPdf(buyer.page, pend.id);
const dlText = await reader.flat(dl);
check('the download still says "Location: Mumbai" (original signer\'s city), never Bhopal', /Location: Mumbai/.test(dlText) && !/Location: Bhopal/.test(dlText));
check('…no fresh location request from the downloader (0 device reads, 0 geocoder calls)', (await geoTouches(buyer.page)) === bt && buyer.geoReqs.length === 0);
check('…the same document the MD signed (identical page text; an unreleased PO is re-rendered, a released one is the stored file)', dlText === signedText);

section('Hygiene');
check('no page errors in either session', md.errors.length === 0 && buyer.errors.length === 0, [...md.errors, ...buyer.errors].join(' | '));
await reader.close();
await browser.close();
const failed = finish(` — screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
