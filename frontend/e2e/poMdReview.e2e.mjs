/**
 * Browser + API spec — the MD's REVIEW & SIGN of automatically approved POs (non-blocking, separate from approval).
 *
 *   PO CREATION      = unsigned, no location (re-asserted through the real forms: zero geolocation, zero geocoder).
 *   NORMAL PO        = automatic approval, then a queued "Pending Review" on the MD Approval screen (PO phase).
 *   MD REVIEW & SIGN = the existing review screen in its sign-only mode: his own device location, signature,
 *                      official CHECKED stamp; no Reject, no second approval; a released PO's copy is preserved.
 *
 * Scratch stack (own DB ambika_e2e_mdreview, DEDICATED upload directory = the backend's working directory):
 *   UPLOAD_CWD=<fresh temp dir>
 *   cd $UPLOAD_CWD && node <repo>/backend/src/scripts/e2ePoMdReviewFixture.js --seed          (AWS/BREVO/SMTP blanked)
 *   node <repo>/frontend/e2e/signingLocationGeoStub.mjs                                       (:5096)
 *   cd $UPLOAD_CWD && GEOCODER_URL=http://127.0.0.1:5096 PORT=5111 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_mdreview \
 *        AWS_*= BREVO_API_KEY= SMTP_*= node <repo>/backend/src/scripts/e2eServer.js
 *   cd $UPLOAD_CWD && API=http://127.0.0.1:5111/api/v1 node <repo>/backend/src/scripts/e2ePoMdReviewFixture.js --prep-ui
 *   cd <repo>/frontend && VITE_API_URL=http://127.0.0.1:5111/api/v1 node node_modules/vite/bin/vite.js --port 3121 --host 127.0.0.1 --strictPort
 *   cd <repo>/frontend && APP=http://127.0.0.1:3121 API=http://127.0.0.1:5111/api/v1 node e2e/poMdReview.e2e.mjs
 *
 * Consumes the prepared POs / indents — run --prep-ui again before a re-run.
 */
import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { assertE2ESetup } from './_e2eSafety.mjs';
import { GEO_INIT, COORDS, makeHarness, startPdfReader } from './_signingLocation.mjs';

const APP = process.env.APP || 'http://127.0.0.1:3121';
const API = process.env.API || 'http://127.0.0.1:5111/api/v1';
await assertE2ESetup(APP, API, 'poMdReview.e2e.mjs');
const SHOTS = path.resolve('e2e/shots');
const OUT = process.env.PO_MD_REVIEW_OUT || path.resolve(SHOTS, 'po-md-review');
fs.mkdirSync(OUT, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(SHOTS, 'po-md-review-manifest.json'), 'utf8'));
const { check, section, finish } = makeHarness();
const { MUMBAI } = COORDS;
const BHOPAL = [23.26, 77.41];
const P = manifest.pos;

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const reader = await startPdfReader(browser, OUT);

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
  const geoReqs = [];
  const poPosts = [];
  const signPosts = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/\/approvals\/resolve-location|nominatim|maps\.googleapis|geocode/i.test(r.url())) geoReqs.push(r.url());
    const p = new URL(r.url()).pathname;
    if (r.method() === 'POST' && /\/procurement\/purchase-orders(\/create-from-items|\/[a-f0-9]{24}\/submit)?$/.test(p)) poPosts.push(r.postData() || '');
    if (r.method() === 'POST' && /\/md-review\/sign$/.test(p)) signPosts.push(r.postData() || '');
  });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await ready(page);
  await page.locator('input[autocomplete="email"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(manifest.password);
  await page.getByRole('button', { name: /sign in to workspace/i }).click({ timeout: 90000 });
  await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 30000 });
  return { ctx, page, errors, geoReqs, poPosts, signPosts };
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
const compact = async (buf) => (await reader.flat(buf)).replace(/\s+/g, '');
const isUnsignedPdf = async (buf) => { const t = await compact(buf); return !/DIGITALLYAUTHORIZED/.test(t) && !/Location:/.test(t) && /Signature&stampappliedon(MDsigning|POapproval)/.test(t); };
const dashboard = async (page, qs = '') => (await api(page, 'GET', `/approvals?limit=200&phase=PO_APPROVAL${qs}`)).body.data;

const md = await open(manifest.users.MD);
const buyer = await open(manifest.users.BUYER);

const FORBIDDEN = /signing location|refresh location|detecting location|continue without|location permission|retry/i;
const tabCount = async (page, key) => Number((await page.getByTestId(`md-status-tab-${key}`).locator('[data-count]').innerText()).trim());
const gotoDashboard = async (page) => {
  await go(page, '/purchase-fms/md-approvals');
  await page.getByTestId('md-phase-PO_APPROVAL').click();
  await page.getByTestId('md-status-tabs').waitFor();
  await page.waitForTimeout(1200);
};
const pickTab = async (page, key) => { await page.getByTestId(`md-status-tab-${key}`).click(); await page.waitForTimeout(1100); };
const search = async (page, text) => { await page.getByTestId('md-search').fill(text); await page.waitForTimeout(1400); };
const selectPo = async (page, poNumber) => {
  await search(page, poNumber);
  await page.locator('[data-testid="md-row"]', { hasText: poNumber }).first().click();
  await page.getByTestId('md-details-panel').waitFor();
  await page.waitForTimeout(700);
};
const waitLoc = (page, state = 'ready') => page.waitForFunction((s) => document.querySelector('[data-testid="po-location"]')?.dataset.state === s, state, { timeout: 20000 });
const closeSnack = (page) => page.keyboard.press('Escape').catch(() => {});

/* ═════════════ 1. Creation through the real forms: unsigned, no location, then queued ═════════════ */
section('1. Creation screens — no signing location, then the PO is queued for the MD\'s review');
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
    await page.getByRole('button', { name: 'Preview PDF' }).first().click();
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await page.getByRole('checkbox').first().check();
  }
};
const reviewBefore = (await dashboard(md.page)).summary.pendingReview;
await setGeo(buyer.page, { mode: 'ok', pos: BHOPAL });
await openForm(buyer.page, manifest.items.DOER_SEND, { ticked: true });
await buyer.page.getByTestId('po-submit-for-approval').click();
const dlg = buyer.page.getByTestId('po-review-dialog');
await dlg.waitFor();
await buyer.page.waitForTimeout(1200);
const dlgText = await dlg.innerText();
check('doer\'s "Review Purchase Order" dialog: no Signing Location / Refresh / Retry / "Continue without"', !FORBIDDEN.test(dlgText) && (await buyer.page.locator('[data-testid^="po-review-location"]').count()) === 0, dlgText.match(FORBIDDEN)?.[0]);
await dlg.screenshot({ path: `${OUT}/creation-review-dialog-no-location.png` });
await buyer.page.getByTestId('po-review-confirm').click();
await buyer.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
let po = (await poByIndent(buyer.page, manifest.items.DOER_SEND.indentId))[0];
check('doer\'s PO: created, APPROVED by the system (AUTOMATIC), nothing of Bhopal, queued for the MD (mdReview PENDING)',
  po?.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signingLocation.city && po.mdReview?.status === 'PENDING', JSON.stringify([po?.approval?.signingLocation, po?.mdReview]));
check('doer\'s PO PDF: unsigned', await isUnsignedPdf(await poPdf(buyer.page, po._id)));
check('creation: ZERO geolocation / permissions calls, ZERO geocoder requests, no location fields in the request', (await geoTouches(buyer.page)) === 0 && buyer.geoReqs.length === 0 && buyer.poPosts.every((b) => !/location/i.test(b)), `${await geoTouches(buyer.page)} ${buyer.geoReqs}`);
const doerPo = po;

await setGeo(md.page, { mode: 'denied' });
await openForm(md.page, manifest.items.MD_DIRECT);
await md.page.getByRole('button', { name: 'Save PO Directly' }).click();
await md.page.getByTestId('po-review-dialog').waitFor();
await md.page.waitForTimeout(1000);
check('MD\'s "Save PO Directly" dialog (permission denied): no location section, Confirm enabled at once', !FORBIDDEN.test(await md.page.getByTestId('po-review-dialog').innerText()) && await md.page.getByTestId('po-review-confirm').isEnabled());
await md.page.getByTestId('po-review-confirm').click();
await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
po = (await poByIndent(md.page, manifest.items.MD_DIRECT.indentId))[0];
check('MD direct save: approved (AUTOMATIC, no city, no signatory) and queued — saving is not signing', po?.approvalStatus === 'APPROVED' && po.approval?.signingLocation?.status === 'AUTOMATIC' && !po.approval.signatory?.recordedAt && po.mdReview?.status === 'PENDING');
check('MD direct save PDF: unsigned; ZERO geolocation calls / geocoder requests in the whole creation session', await isUnsignedPdf(await poPdf(md.page, po._id)) && (await geoTouches(md.page)) === 0 && md.geoReqs.length === 0);
const mdDirectPo = po;

/* ═════════════ 2. The MD Approval dashboard: three clearly separate things ═════════════ */
section('2. MD Approval dashboard — Pending Approval vs Pending Review vs Reviewed & Signed');
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
await gotoDashboard(md.page);
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
const touchesBrowse = await geoTouches(md.page);
const reqBrowse = md.geoReqs.length;
const d0 = await dashboard(md.page);
const tPending = await tabCount(md.page, 'PENDING');
const tReview = await tabCount(md.page, 'PENDING_REVIEW');
check('the tabs are labelled "Pending Approval", "Pending Review" and "Reviewed & Signed" — three different things',
  /Pending Approval/.test(await md.page.getByTestId('md-status-tab-PENDING').innerText()) && /Pending Review/.test(await md.page.getByTestId('md-status-tab-PENDING_REVIEW').innerText()) && /Reviewed & Signed/.test(await md.page.getByTestId('md-status-tab-REVIEWED').innerText()));
check('Pending Approval counts only mandatory approvals (the new-vendor PO), Pending Review counts only the queued POs — from the server\'s own summary',
  tPending === d0.summary.pending && tReview === d0.summary.pendingReview && tPending >= 1 && tReview >= 7 && d0.rows.filter((r) => r.approvalStatus === 'PENDING').every((r) => !r.reviewStatus), JSON.stringify([tPending, tReview, d0.summary]));
check('the PO phase card shows the review count separately ("n review"), not added into its pending count', (await md.page.getByTestId('md-phase-PO_APPROVAL').locator('[data-phase-count="review"]').innerText()).startsWith(String(tReview)) && Number(await md.page.getByTestId('md-phase-PO_APPROVAL').locator('[data-phase-count="pending"]').innerText()) === tPending);
await pickTab(md.page, 'PENDING_REVIEW');
const rowsReview = md.page.getByTestId('md-row');
const nRows = await rowsReview.count();
check('Pending Review tab: every row carries the "Pending Review" chip and is still APPROVED; the new-vendor PO is not here',
  nRows >= 1 && (await md.page.locator('[data-testid="md-row"] [data-testid="md-review-chip"][data-review="PENDING_REVIEW"]').count()) === nRows
  && (await md.page.getByTestId('md-row').filter({ hasText: P.NEW_VENDOR.draftNumber }).count()) === 0 && (await md.page.getByTestId('md-row').first().getAttribute('data-status')) === 'approved');
check('each queued PO is listed once (no duplicate rows for one PO)', await md.page.evaluate(() => { const ids = [...document.querySelectorAll('[data-testid="md-row"]')].map((r) => r.dataset.rowId); return new Set(ids).size === ids.length; }));
check('rows are not cramped: the two chips fit inside every row', await md.page.evaluate(() => [...document.querySelectorAll('[data-testid="md-row"]')].every((row) => {
  const rb = row.getBoundingClientRect(); return [...row.querySelectorAll('[data-testid="md-review-chip"], [data-testid="md-review-chip"] ~ *')].every((c) => { const b = c.getBoundingClientRect(); return b.top >= rb.top - 1 && b.bottom <= rb.bottom + 1; });
})));
await md.page.screenshot({ path: `${OUT}/pending-review-list.png` });
await pickTab(md.page, 'PENDING');
check('Pending Approval tab: shows the new-vendor PO (a mandatory approval) and no review chip', (await md.page.getByTestId('md-row').filter({ hasText: P.NEW_VENDOR.draftNumber }).count()) === 1 && (await md.page.getByTestId('md-review-chip').count()) === 0);
await md.page.screenshot({ path: `${OUT}/pending-approval-list.png` });
check('simply browsing the dashboard read NO device location and made NO geocoder request', (await geoTouches(md.page)) === touchesBrowse && md.geoReqs.length === reqBrowse);

/* ═════════════ 3. Review & Sign — an unreleased PO ═════════════ */
section('3. Review & Sign an UNRELEASED PO (MD in Mumbai)');
const U = P.SIGN_UNRELEASED;
await pickTab(md.page, 'PENDING_REVIEW');
await selectPo(md.page, U.poNumber);
const panelText = await md.page.getByTestId('md-details-panel').innerText();
check('details panel: "Pending Review" chip + "Approved automatically — no approval is needed from you and nothing is held back"', /Pending Review/.test(panelText) && /Approved automatically/.test(panelText) && /nothing is held back/.test(panelText), panelText.slice(0, 300));
check('the one primary action is "Review & Sign" (not Review & Approve)', /Review & Sign/.test(await md.page.getByTestId('md-po-review-sign').innerText()) && (await md.page.getByTestId('md-po-approve').count()) === 0);
await md.page.screenshot({ path: `${OUT}/review-sign-details-panel.png` });
const preTouches = await geoTouches(md.page);
await md.page.getByTestId('md-po-review-sign').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page);
const dTitle = await md.page.getByRole('dialog').first().innerText();
check('opens the existing review screen in its sign-only mode: "Review & Sign Purchase Order", already-approved note, NO Reject button', /Review & Sign Purchase Order/.test(dTitle) && (await md.page.getByTestId('po-review-note').count()) === 1 && !/Reject/.test(dTitle) && (await md.page.getByRole('button', { name: 'Reject' }).count()) === 0, dTitle.slice(0, 200));
check('the dialog\'s PDF is the signed review render (signature + stamp + location as signing will print)', (await md.page.getByTestId('po-approval-pdf-signature').getAttribute('data-signed')) === 'yes');
check('the MD\'s device is read only now (inside the signing step) and shows "Mumbai, Maharashtra"', /Mumbai, Maharashtra/.test(await md.page.getByTestId('po-location').innerText()) && (await geoTouches(md.page)) > preTouches && md.geoReqs.length > reqBrowse);
await md.page.screenshot({ path: `${OUT}/review-sign-dialog.png` });
const beforeU = await poOf(md.page, U.id);
await md.page.getByTestId('po-review-sign-confirm').click();
await md.page.getByTestId('po-review-sign-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1500);
let afterU = await poOf(md.page, U.id);
check('Review & Sign → SIGNED by the MD with his city (CAPTURED Mumbai), signatory versions, timestamp', afterU.mdReview?.status === 'SIGNED' && afterU.mdReview.signingLocation?.status === 'CAPTURED' && afterU.mdReview.signingLocation.city === 'Mumbai' && !!afterU.mdReview.reviewedAt && !!afterU.mdReview.signatory?.recordedAt, JSON.stringify(afterU.mdReview));
check('the sign request carried only his location token (no city string, no skip flag)', md.signPosts.length === 1 && /locationToken/.test(md.signPosts[0]) && !/"city"|locationSkipped":true/.test(md.signPosts[0]), md.signPosts[0]);
check('NOTHING operational changed: still APPROVED, same number, original approval record intact (AUTOMATIC), not released, no e-mail',
  afterU.approvalStatus === 'APPROVED' && afterU.poNumber === beforeU.poNumber && afterU.poStatus === beforeU.poStatus && afterU.approval.signingLocation.status === 'AUTOMATIC' && afterU.approval.decidedAt === beforeU.approval.decidedAt && afterU.releaseStatus === 'NOT_RELEASED' && afterU.supplierEmailSent === false);
const sPdf = await poPdf(md.page, U.id);
const sText = await reader.flat(sPdf);
check('its PDF now carries the signature box, the stamp and "Location: Mumbai" under Authorized Signatory', /D\s?I\s?G\s?I\s?T\s?A\s?L/.test(sText) && /Location: Mumbai/.test(sText));
await reader.shot(sPdf, 'md-signed-po-mumbai-unreleased');
await search(md.page, '');
await pickTab(md.page, 'PENDING_REVIEW');
const tReview2 = await tabCount(md.page, 'PENDING_REVIEW');
check('the row left Pending Review (count down by one)', tReview2 === tReview - 1, `${tReview} -> ${tReview2}`);
await pickTab(md.page, 'REVIEWED');
await selectPo(md.page, U.poNumber);
const rp = await md.page.getByTestId('md-details-panel').innerText();
check('Reviewed & Signed tab: the PO is there once, "Reviewed & Signed", reviewer named, still "Approved" in approval status', (await md.page.getByTestId('md-row').filter({ hasText: U.poNumber }).count()) === 1 && /Reviewed & Signed/.test(rp) && new RegExp('Reviewed & signed by').test(rp) && /Approved/.test(rp), rp.slice(0, 400));
check('no "Review & Sign" action remains for a reviewed PO', (await md.page.getByTestId('md-po-review-sign').count()) === 0);
await md.page.screenshot({ path: `${OUT}/reviewed-signed-details.png` });
// release afterwards → the vendor's copy carries the MD's signing
const relU = await api(md.page, 'POST', `/procurement/purchase-orders/${U.id}/release`, { sendEmail: false });
const relUpo = await poOf(md.page, U.id);
const relUtext = await reader.flat(await reader.fetchPdf(relUpo.poPdfUrl));
check('releasing it afterwards works; the vendor\'s release copy carries the MD\'s signature and "Location: Mumbai"', relU.status === 200 && /D\s?I\s?G\s?I\s?T\s?A\s?L/.test(relUtext) && /Location: Mumbai/.test(relUtext), `${relU.status}`);

/* ═════════════ 4. Review & Sign — released BEFORE the review ═════════════ */
section('4. Review & Sign a PO that was ALREADY RELEASED to the vendor');
const R = P.SIGN_RELEASED;
const relBefore = await poOf(md.page, R.id);
const origBytes = await reader.fetchPdf(relBefore.poPdfUrl);
check('(fixture) released PO is queued for review and its vendor copy is unsigned', relBefore.releaseStatus === 'RELEASED' && relBefore.mdReview?.status === 'PENDING' && await isUnsignedPdf(origBytes));
await pickTab(md.page, 'PENDING_REVIEW');
await selectPo(md.page, R.poNumber);
await md.page.getByTestId('md-po-review-sign').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page);
check('the dialog says: already released, the vendor\'s copy stays as sent, the signed PDF is a separate version, nothing re-sent', /Already approved and released/.test(await md.page.getByTestId('po-review-note').innerText()) && /separate version/.test(await md.page.getByTestId('po-review-note').innerText()));
await md.page.screenshot({ path: `${OUT}/review-sign-dialog-released.png` });
await md.page.getByTestId('po-review-sign-confirm').click();
await md.page.getByTestId('po-review-sign-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1500);
const relAfter = await poOf(md.page, R.id);
check('signed: afterRelease = true, CAPTURED Mumbai', relAfter.mdReview.status === 'SIGNED' && relAfter.mdReview.afterRelease === true && relAfter.mdReview.signingLocation.city === 'Mumbai');
check('the released document + audit are UNCHANGED (poPdfUrl, file name, releasedAt/By, e-mail flag, follow-up, status)', relAfter.poPdfUrl === relBefore.poPdfUrl && relAfter.poPdfFileName === relBefore.poPdfFileName && relAfter.releasedAt === relBefore.releasedAt && relAfter.releasedBy === relBefore.releasedBy && relAfter.supplierEmailSent === relBefore.supplierEmailSent && relAfter.followUpStatus === relBefore.followUpStatus && relAfter.poStatus === relBefore.poStatus);
const origAfter = await reader.fetchPdf(relAfter.poPdfUrl);
check('the originally released PDF is byte-for-byte unchanged and still unsigned', origAfter.equals(origBytes) && await isUnsignedPdf(origAfter));
const revPdf = await reader.fetchPdf(relAfter.mdReview.reviewedPdfUrl);
const revText = await reader.flat(revPdf);
check('the reviewed PDF is a separate file: signature box, stamp, "Location: Mumbai", labelled Reviewed', relAfter.mdReview.reviewedPdfUrl !== relAfter.poPdfUrl && /D\s?I\s?G\s?I\s?T\s?A\s?L/.test(revText) && /Location: Mumbai/.test(revText) && /Reviewed/.test(revText));
await reader.shot(revPdf, 'md-reviewed-signed-separate-version');
await reader.shot(origAfter, 'original-released-copy-unsigned');
await pickTab(md.page, 'REVIEWED');
await selectPo(md.page, R.poNumber);
const docs = await md.page.getByTestId('md-details-documents').innerText();
check('details panel keeps BOTH documents, clearly named: "Purchase order (as released to the vendor)" and "MD-reviewed PDF (signed · separate version)"', /as released to the vendor/.test(docs) && /MD-reviewed PDF \(signed · separate version\)/.test(docs), docs);
check('and says the vendor\'s copy is unchanged', /that copy is unchanged/.test(await md.page.getByTestId('md-details-banner').innerText()));
await md.page.screenshot({ path: `${OUT}/reviewed-released-details.png` });
await go(md.page, `/procurement/purchase-orders/${R.id}`);
await md.page.getByTestId('po-reviewed-pdf').waitFor({ timeout: 15000 }).catch(() => {});
check('PO detail page: "Reviewed & Signed" chip, the normal PO PDF button AND a separate "MD-reviewed PDF" button',
  (await md.page.getByTestId('md-review-chip').count()) >= 1 && (await md.page.getByTestId('po-reviewed-pdf').count()) === 1 && (await md.page.getByRole('button', { name: /^PO PDF$/ }).count()) === 1,
  `chip=${await md.page.getByTestId('md-review-chip').count()} reviewed=${await md.page.getByTestId('po-reviewed-pdf').count()} pdfbtn=${await md.page.getByRole('button', { name: /PDF/ }).allInnerTexts()}`);
await md.page.screenshot({ path: `${OUT}/po-detail-reviewed-released.png` });

/* ═════════════ 5. Location denied / retry / continue without ═════════════ */
section('5. Existing location handling is kept: denied → retry; denied → continue without');
await gotoDashboard(md.page);
await pickTab(md.page, 'PENDING_REVIEW');
await setGeo(md.page, { mode: 'denied' });
await selectPo(md.page, P.SIGN_DENIED.poNumber);
await md.page.getByTestId('md-po-review-sign').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page, 'error');
check('permission denied: the dialog explains it, offers Retry and "Continue without a signing location"; Review & Sign is disabled until one is chosen',
  (await md.page.getByTestId('po-location-error').count()) === 1 && (await md.page.getByTestId('po-location-skip').count()) === 1 && await md.page.getByTestId('po-review-sign-confirm').isDisabled());
await md.page.screenshot({ path: `${OUT}/review-sign-location-denied.png` });
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
await md.page.getByTestId('po-location-refresh').click();
await waitLoc(md.page);
check('Retry after allowing location → "Mumbai, Maharashtra" and Review & Sign is enabled', /Mumbai, Maharashtra/.test(await md.page.getByTestId('po-location').innerText()) && await md.page.getByTestId('po-review-sign-confirm').isEnabled());
await md.page.getByTestId('po-review-sign-confirm').click();
await md.page.getByTestId('po-review-sign-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1200);
let x = await poOf(md.page, P.SIGN_DENIED.id);
check('signed with the retried reading: CAPTURED Mumbai', x.mdReview.status === 'SIGNED' && x.mdReview.signingLocation.status === 'CAPTURED' && x.mdReview.signingLocation.city === 'Mumbai');

await setGeo(md.page, { mode: 'denied' });
await pickTab(md.page, 'PENDING_REVIEW');
await selectPo(md.page, P.SIGN_SKIP.poNumber);
await md.page.getByTestId('md-po-review-sign').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page, 'error');
await md.page.getByTestId('po-location-skip').check();
check('"Continue without a signing location" enables Review & Sign', await md.page.getByTestId('po-review-sign-confirm').isEnabled());
await md.page.getByTestId('po-review-sign-confirm').click();
await md.page.getByTestId('po-review-sign-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1200);
x = await poOf(md.page, P.SIGN_SKIP.id);
const skipText = await reader.flat(await poPdf(md.page, P.SIGN_SKIP.id));
check('signed with status SKIPPED: no city stored, the PDF is signed but prints no Location line', x.mdReview.signingLocation.status === 'SKIPPED' && !x.mdReview.signingLocation.city && /D\s?I\s?G\s?I\s?T\s?A\s?L/.test(skipText) && !/Location:/.test(skipText));

/* ═════════════ 6. JSL format ═════════════ */
section('6. JSL PO — format preserved through review & signing');
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
await pickTab(md.page, 'PENDING_REVIEW');
await selectPo(md.page, P.SIGN_JSL.poNumber);
await md.page.getByTestId('md-po-review-sign').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page);
check('the review dialog shows the JSL format', /JSL/.test(await md.page.getByRole('dialog').first().innerText()));
await md.page.getByTestId('po-review-sign-confirm').click();
await md.page.getByTestId('po-review-sign-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1200);
const jsl = await poOf(md.page, P.SIGN_JSL.id);
const jslText = await reader.flat(await poPdf(md.page, P.SIGN_JSL.id));
check('JSL PO signed (Mumbai); still a JSL PO; its PDF is signed with the location', jsl.poFormatType === 'JSL' && jsl.mdReview.status === 'SIGNED' && /Location: Mumbai/.test(jslText));

/* ═════════════ 7. Mandatory approval is untouched ═════════════ */
section('7. New-vendor PO — still "Review & Approve" (mandatory approval), one signing event');
await pickTab(md.page, 'PENDING');
await selectPo(md.page, P.NEW_VENDOR.draftNumber);
check('primary action is "Review & Approve"; there is no Review & Sign for it', /Review & Approve/.test(await md.page.getByTestId('md-po-approve').innerText()) && (await md.page.getByTestId('md-po-review-sign').count()) === 0);
await md.page.getByTestId('md-po-approve').click();
await md.page.getByTestId('po-location').waitFor({ timeout: 20000 });
await waitLoc(md.page);
check('its dialog is the approval one: "Review & Approve Purchase Order", Reject + Approve', /Review & Approve Purchase Order/.test(await md.page.getByRole('dialog').first().innerText()) && (await md.page.getByRole('button', { name: 'Reject' }).count()) === 1 && (await md.page.getByTestId('po-approve-confirm').count()) === 1);
await md.page.getByTestId('po-approve-confirm').click();
await md.page.getByTestId('po-approve-confirm').waitFor({ state: 'detached', timeout: 20000 });
await md.page.waitForTimeout(1500);
const nv = await poOf(md.page, P.NEW_VENDOR.id);
check('approved & signed in the same step (CAPTURED Mumbai) — and NO review record is created, so no second signing is ever requested', nv.approvalStatus === 'APPROVED' && nv.approval.signingLocation.status === 'CAPTURED' && nv.approval.signingLocation.city === 'Mumbai' && !nv.mdReview?.status);
const nvRow = (await dashboard(md.page)).rows.find((r) => r.documentId === P.NEW_VENDOR.id);
check('its dashboard row carries no review state', nvRow?.approvalStatus === 'APPROVED' && !nvRow.reviewStatus);

/* ═════════════ 8. Who may and may not ═════════════ */
section('8. Only the MD');
const bd = await api(buyer.page, 'GET', '/approvals?limit=5');
const bs = await api(buyer.page, 'POST', `/procurement/purchase-orders/${doerPo._id}/md-review/sign`, { locationSkipped: true });
check('the doer cannot open the dashboard (403) or review-sign (403)', bd.status === 403 && bs.status === 403 && (await poOf(buyer.page, doerPo._id)).mdReview.status === 'PENDING', `${bd.status} ${bs.status}`);
await go(buyer.page, '/purchase-fms/md-approvals');
check('a non-MD sees no review queue in the UI', (await buyer.page.getByTestId('md-status-tab-PENDING_REVIEW').count()) === 0 && (await buyer.page.getByTestId('md-po-review-sign').count()) === 0);
const doerRow = (await dashboard(md.page)).rows.find((r) => r.documentId === doerPo._id);
const mdRow = (await dashboard(md.page)).rows.find((r) => r.documentId === mdDirectPo._id);
check('the two POs created through the forms in step 1 are in the MD\'s queue (the doer\'s and the MD\'s own), once each', doerRow?.reviewStatus === 'PENDING_REVIEW' && mdRow?.reviewStatus === 'PENDING_REVIEW' && (await dashboard(md.page)).summary.pendingReview >= 1, JSON.stringify([doerRow?.reviewStatus, mdRow?.reviewStatus, reviewBefore]));

section('Hygiene');
check('no page errors in either session', md.errors.length === 0 && buyer.errors.length === 0, [...md.errors, ...buyer.errors].join(' | '));
void closeSnack;
await reader.close();
await browser.close();
const failed = finish(` — screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
