/**
 * SUPERSEDED (2026-12-20) for every PO CREATION path: creating / saving / sending a PO (Save PO Directly, Send for PO
 * Release, by the MD or anyone) is no longer an MD signing event — no location is read, sent or stored, the approval is
 * AUTOMATIC and the PDF unsigned. Those sections below (direct save / send / release-keeps-city / the review and send
 * dialogs) now fail by design; poCreationNoSigning.e2e.mjs + backend/src/scripts/e2ePoSigningFixture.js are the specs
 * for that. Only the new-vendor drawer / explicit-approval parts still describe live behaviour.
 *
 * Browser + API spec — the signing location on the PO signing paths the first spec (signingLocation.e2e.mjs)
 * could not reach: the MD's "Save PO Directly", "Send for PO Release" (by the MD, and by anyone else =
 * an automatic approval that must NEVER record the MD's / anyone's place), release keeping the original
 * location, token scope / expiry, and the PO form's data surviving a location refresh.
 *
 * Scratch stack (own DB ambika_e2e_podirect; geolocation mocked in the page, geocoder stubbed):
 *   cd backend
 *   node src/scripts/e2ePoDirectSaveFixture.js --seed                          (backend stopped)
 *   node ../frontend/e2e/signingLocationGeoStub.mjs                            (:5096)
 *   GEOCODER_URL=http://127.0.0.1:5096 PORT=5097 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_podirect \
 *     AWS_*= BREVO_API_KEY= SMTP_*= node src/scripts/e2eServer.js              (guarded backend)
 *   API=http://127.0.0.1:5097/api/v1 node src/scripts/e2ePoDirectSaveFixture.js --prep-ui   (run it TWICE; copy
 *     frontend/e2e/shots/po-direct-save-manifest.json to signing-po-manifest-1.json after the first run and
 *     signing-po-manifest-2.json after the second — 8 PO-ready indents)
 *   cd frontend && VITE_API_URL=http://127.0.0.1:5097/api/v1 node node_modules/vite/bin/vite.js --port 3102 --host 127.0.0.1 --strictPort
 *   node e2e/signingLocationPo.e2e.mjs
 *
 * Consumes the 8 indents — re-seed / re-prep before a re-run.
 */
import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { assertE2ESetup } from './_e2eSafety.mjs';
import { GEO_INIT, COORDS, makeHarness, startPdfReader } from './_signingLocation.mjs';

const APP = process.env.APP || 'http://127.0.0.1:3102';
const API = process.env.API || 'http://127.0.0.1:5097/api/v1';
const STUB = process.env.STUB || 'http://127.0.0.1:5096';
await assertE2ESetup(APP, API, 'signingLocationPo.e2e.mjs');
const OUT = path.resolve('e2e/shots/signing-location-po');
fs.mkdirSync(OUT, { recursive: true });
const SHOTS = path.resolve('e2e/shots');
const manifests = [1, 2, 3].map((i) => JSON.parse(fs.readFileSync(path.join(SHOTS, `signing-po-manifest-${i}.json`), 'utf8')));
const PASSWORD = manifests[0].password;
const MD_EMAIL = manifests[0].users.MD.email;
const BUYER_EMAIL = manifests[0].users.BUYER.email;
const ALL_ITEMS = manifests.flatMap((m) => Object.values(m.users)).map((u) => ({ indentId: u.indentId, ref: u.itemRef, number: u.indentNumber }));

const { check, section, finish } = makeHarness();
const { PALGHAR, MUMBAI, PUNE } = COORDS;

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const reader = await startPdfReader(browser, OUT);

const ready = async (page) => { await page.waitForSelector('#root > *', { timeout: 30000 }); await page.evaluate(() => document.getElementById('initial-boot')?.remove()); };
const open = async (email) => {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.addInitScript(GEO_INIT);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await ready(page);
  await page.locator('input[autocomplete="email"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in to workspace/i }).click({ timeout: 90000 });
  await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 30000 });
  return { ctx, page, errors };
};
const go = async (page, url) => { await page.goto(`${APP}${url}`, { waitUntil: 'domcontentloaded' }); await ready(page); await page.waitForTimeout(900); };
const api = (page, method, p, payload) => page.evaluate(async ({ base, method: m, q, b }) => {
  const r = await fetch(`${base}${q}`, { method: m, headers: { authorization: `Bearer ${localStorage.getItem('token')}`, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { base: API, method, q: p, b: payload });
const setGeo = (page, patch) => page.evaluate((p) => Object.assign(window.__geo, p), patch);
const geoCalls = (page) => page.evaluate(() => window.__geo.calls);
const stub = (m) => fetch(`${STUB}/__mode?m=${m}`).then((r) => r.text());
const resolve = (page, pos, scope, accuracy = 20) => api(page, 'POST', '/approvals/resolve-location', { latitude: pos[0], longitude: pos[1], accuracy, scope });
const state = (page, id) => page.evaluate((x) => document.querySelector(`[data-testid="${x}"]`)?.dataset.state, id);
const waitState = (page, id, st, ms = 15000) => page.waitForFunction(([x, s]) => document.querySelector(`[data-testid="${x}"]`)?.dataset.state === s, [id, st], { timeout: ms });
const md0Items = async () => {
  const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: MD_EMAIL, password: PASSWORD }) }).then((r) => r.json());
  return { body: await fetch(`${API}/procurement/purchase-orders/approved-items`, { headers: { authorization: `Bearer ${login.data.token}` } }).then((r) => r.json()) };
};
const iso = (d) => new Date(Date.now() + d * 864e5).toISOString();

// (cached: once a PO exists for an indent it is no longer in the Pending-for-PO list, but a body is wanted again)
const bodyCache = new Map();
const poBody = async (page, item, extra = {}) => {
  if (!bodyCache.has(item.indentId)) {
    const ind = (await api(page, 'GET', `/procurement/indents/${item.indentId}`)).body.data;
    const row = (await api(page, 'GET', '/procurement/purchase-orders/approved-items')).body.data.items.find((r) => r.indentId === item.indentId);
    bodyCache.set(item.indentId, { ind, row });
  }
  const { ind, row } = bodyCache.get(item.indentId);
  return {
    vendorId: row.vendorId, expectedDeliveryDate: iso(7),
    items: ind.items.map((it) => ({ indentId: item.indentId, indentItemId: it._id, itemName: it.itemName, skuCode: it.skuCode, skuId: it.skuId, quantity: it.approvedQuantity || it.quantity, unit: it.unit, rate: 100, gstRate: 18 })),
    ...extra,
  };
};
const poOf = async (page, id) => (await api(page, 'GET', `/procurement/purchase-orders/${id}`)).body.data;
const poPdf = async (page, id) => reader.fetchPdf((await api(page, 'POST', `/procurement/purchase-orders/${id}/pdf`)).body.data.poPdfUrl);
const poByIndent = async (page, indentId) => (await api(page, 'GET', `/procurement/purchase-orders?indentId=${indentId}`)).body.data || [];

// (an indent whose PO already exists is no longer Pending-for-PO — use only the ones still open)
const openIds = new Set(((await md0Items()).body?.data?.items || []).map((r) => r.indentId));
const ITEMS = ALL_ITEMS.filter((i) => openIds.has(i.indentId));
if (ITEMS.length < 10) throw new Error(`need 10 open PO-ready indents, found ${ITEMS.length} — re-seed and re-prep`);
const [I_DIRECT_UI, I_SEND_UI, I_DETAIL, I_BUYER, I_API_DIRECT, I_SCOPE, I_RELEASE, I_MD_AUTO, I_BUYER_UI, I_NV] = ITEMS;
const md = await open(MD_EMAIL);
const buyer = await open(BUYER_EMAIL);

/* ═════════════════ API: who may carry a location, and for what ═════════════════ */
section('Token scope — a token only works for the event it was taken for');
const tokNew = (await resolve(md.page, PALGHAR, 'PO:new')).body.data.token;
const before = (await poByIndent(md.page, I_SCOPE.indentId)).length;
const draftScope = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_SCOPE, { saveMode: 'DRAFT' }));
const draftScopeId = draftScope.body.data._id;
const wrongScope = await api(md.page, 'POST', `/procurement/purchase-orders/${draftScopeId}/submit`, { locationToken: tokNew });
check('a PO:new token sent for an existing PO → 400, the PO is not sent', wrongScope.status === 400 && /signing location/i.test(wrongScope.body?.message || ''), `${wrongScope.status} ${wrongScope.body?.message}`);
check('…and it is still an unsent draft', (await poOf(md.page, draftScopeId)).approvalStatus === 'DRAFT');
const tokOther = (await resolve(md.page, PALGHAR, 'PO:000000000000000000000000')).body.data.token;
check('a token for another PO → 400', (await api(md.page, 'POST', `/procurement/purchase-orders/${draftScopeId}/submit`, { locationToken: tokOther })).status === 400);
check('a token with no scope at all → 400 (every signing event names its own)', (await api(md.page, 'POST', `/procurement/purchase-orders/${draftScopeId}/submit`, { locationToken: (await api(md.page, 'POST', '/approvals/resolve-location', { latitude: PALGHAR[0], longitude: PALGHAR[1] })).body.data.token })).status === 400);
const badDirect = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_SCOPE, { saveMode: 'DIRECT', locationToken: tokOther }));
check('direct save with a wrong-scope token → 400 and NO PO is created', badDirect.status === 400 && (await poByIndent(md.page, I_SCOPE.indentId)).length === before + 1 /* only the draft above */, `${badDirect.status} ${badDirect.body?.message}`);

section('Direct save by the MD');
const dirTok = (await resolve(md.page, MUMBAI, 'PO:new')).body.data.token;
const direct = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_API_DIRECT, { saveMode: 'DIRECT', locationToken: dirTok }));
const directPo = direct.body?.data;
check('MD direct save with a PO:new token → APPROVED, Mumbai recorded on the approval', direct.status === 201 && directPo.approvalStatus === 'APPROVED' && directPo.approval?.signingLocation?.city === 'Mumbai' && directPo.approval.signingLocation.status === 'CAPTURED', `${direct.status} ${JSON.stringify(directPo?.approval?.signingLocation)}`);
check('…the approver is the MD (the signing actor)', directPo.approval.decidedById === (await api(md.page, 'GET', '/auth/me')).body?.data?._id || /MD/.test(directPo.approval.decidedBy), directPo.approval.decidedBy);
check('…its PDF prints Location: Mumbai', await reader.hasLocation(await poPdf(md.page, directPo._id), 'Mumbai'));
await reader.shot(await poPdf(md.page, directPo._id), 'po-direct-mumbai');
const noTokDirect = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_RELEASE, { saveMode: 'DIRECT' }));
check('MD direct save by an older client (no token) still works → approved, no location, no print', noTokDirect.status === 201 && noTokDirect.body.data.approvalStatus === 'APPROVED' && !noTokDirect.body.data.approval?.signingLocation);
check('…its PDF has no Location line', !(await reader.anyLocation(await poPdf(md.page, noTokDirect.body.data._id))));

section('Send for PO Release — who signs?');
// MD sends a saved draft with a token for THAT PO.
const tokDraft = (await resolve(md.page, PUNE, `PO:${draftScopeId}`)).body.data.token;
const mdSent = await api(md.page, 'POST', `/procurement/purchase-orders/${draftScopeId}/submit`, { locationToken: tokDraft });
const mdSentPo = await poOf(md.page, draftScopeId);
check('MD sends the draft with its own token → approved, Pune recorded (the MD signed)', mdSent.status === 200 && mdSentPo.approvalStatus === 'APPROVED' && mdSentPo.approval?.signingLocation?.city === 'Pune', `${mdSent.status} ${JSON.stringify(mdSentPo.approval)}`);
// Someone else sends: a token (even their own, even naming the right PO) is not a signing place.
const bd = await api(buyer.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(buyer.page, I_BUYER, { saveMode: 'DRAFT' }));
const bdId = bd.body.data._id;
const buyerTok = (await resolve(buyer.page, PALGHAR, `PO:${bdId}`)).body.data.token;
const buyerSent = await api(buyer.page, 'POST', `/procurement/purchase-orders/${bdId}/submit`, { locationToken: buyerTok });
const buyerPo = await poOf(buyer.page, bdId);
check('a buyer sends a draft (even with a token of their own) → approved AUTOMATICALLY, status AUTOMATIC, no city', buyerSent.status === 200 && buyerPo.approvalStatus === 'APPROVED' && buyerPo.approval?.signingLocation?.status === 'AUTOMATIC' && !buyerPo.approval.signingLocation.city, JSON.stringify(buyerPo.approval?.signingLocation));
check('…the buyer\'s Palghar was NOT recorded anywhere on the PO', !JSON.stringify(buyerPo.approval).includes('Palghar'));
check('…the PDF prints no Location line', !(await reader.anyLocation(await poPdf(buyer.page, bdId))));
// MD sends with no confirmation (e.g. an old client / the rate-change follow-up) → automatic, not a guess.
const md2 = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_MD_AUTO, { saveMode: 'DRAFT' }));
if (md2.status === 201) {
  await api(md.page, 'POST', `/procurement/purchase-orders/${md2.body.data._id}/submit`, {});
  const p2 = await poOf(md.page, md2.body.data._id);
  check('MD sends with no location fields → AUTOMATIC (no place invented for the MD)', p2.approval?.signingLocation?.status === 'AUTOMATIC' && !p2.approval.signingLocation.city, JSON.stringify(p2.approval?.signingLocation));
}

section('Release keeps the ORIGINAL signing location');
await setGeo(buyer.page, { pos: PUNE });
const relPo = directPo; // approved by the MD in Mumbai
const rel = await api(buyer.page, 'POST', `/procurement/purchase-orders/${relPo._id}/release`, { sendEmail: false });
const afterRel = await poOf(md.page, relPo._id);
check('another employee releases the MD-signed PO', rel.status === 200 && afterRel.releaseStatus === 'RELEASED', `${rel.status} ${rel.body?.message}`);
check('…the approval record is untouched (Mumbai, same capture time)', afterRel.approval.signingLocation.city === 'Mumbai' && afterRel.approval.signingLocation.capturedAt === directPo.approval.signingLocation.capturedAt);
const relPdf = await reader.fetchPdf(afterRel.poPdfUrl);
check('…the released PDF (the vendor copy) says Location: Mumbai, not Pune', await reader.hasLocation(relPdf, 'Mumbai') && !(await reader.hasLocation(relPdf, 'Pune')));
check('releasing read no position from the employee\'s device', (await geoCalls(buyer.page)) === 0);
await reader.shot(relPdf, 'po-released-mumbai');

/* ═════════════════ Browser: PO form — Save PO Directly ═════════════════ */
section('PO form — Save PO Directly (MD)');
const openForm = async (page, item, { ticked = false } = {}) => {
  await go(page, '/purchase-fms/purchase-orders');
  await page.getByText(/^Pending PO \(/).first().click();
  const row = page.locator('.MuiDataGrid-row', { hasText: item.ref });
  await row.waitFor({ timeout: 20000 });
  await row.getByRole('button', { name: 'Create PO' }).click();
  await page.getByText('New Purchase Order').waitFor();
  await page.waitForTimeout(1500);
  // The by-vendor form: the item has no vendor rate yet (typed here), and each PO needs its expected delivery date.
  await page.getByPlaceholder('0.00').first().fill('100');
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
await openForm(md.page, I_DIRECT_UI);
check('opening the form read no location', (await geoCalls(md.page)) === 0);
await setGeo(md.page, { mode: 'denied' });
await md.page.getByRole('button', { name: 'Save PO Directly' }).click();
const dlg = md.page.getByTestId('po-review-dialog');
await dlg.waitFor();
await dlg.getByTestId('po-review-location-error').waitFor({ timeout: 8000 });
check('review: permission denied → the message, Retry, and Confirm is disabled', /Location permission is required/.test(await dlg.getByTestId('po-review-location').innerText()) && await dlg.getByTestId('po-review-confirm').isDisabled());
await md.page.screenshot({ path: `${OUT}/ui-direct-denied.png` });
await setGeo(md.page, { mode: 'ok', pos: MUMBAI });
await dlg.getByTestId('po-review-location-refresh').click();
await waitState(md.page, 'po-review-location', 'ready');
check('Retry → "Mumbai, Maharashtra" and Confirm is enabled', /Mumbai, Maharashtra/.test(await dlg.getByTestId('po-review-location').innerText()) && !(await dlg.getByTestId('po-review-confirm').isDisabled()));
// Back to edit discards the reading; the form keeps what was typed.
await dlg.getByRole('button', { name: 'Back to edit' }).click();
await dlg.waitFor({ state: 'detached' });
check('"Back to edit" keeps the form as typed (rate 100 still there)', (await md.page.getByPlaceholder('0.00').first().inputValue()) === '100');
check('…and nothing was saved yet (cancel = no PO, no signing event)', (await poByIndent(md.page, I_DIRECT_UI.indentId)).length === 0);
await setGeo(md.page, { pos: PALGHAR });
await md.page.getByRole('button', { name: 'Save PO Directly' }).click();
await waitState(md.page, 'po-review-location', 'ready');
check('re-opening the review takes a FRESH reading (Palghar now, not the discarded Mumbai)', /Palghar, Maharashtra/.test(await md.page.getByTestId('po-review-location').innerText()));
// Token expiry while the review stays open: the form data is kept, the location is refreshed, confirm again.
await md.page.evaluate(() => { const real = Date.now; window.__real = real; Date.now = () => real() + 13 * 60 * 1000; });
const reqs = [];
md.page.on('request', (r) => { if (/purchase-orders(\/create-from-items)?$/.test(r.url()) && r.method() === 'POST') reqs.push(r.url()); });
await md.page.getByTestId('po-review-confirm').click();
await md.page.waitForTimeout(600);
check('confirming after the reading went stale → NOT sent, location re-read, review stays open', reqs.length === 0 && await md.page.getByTestId('po-review-dialog').isVisible());
await md.page.evaluate(() => { Date.now = window.__real; });
await waitState(md.page, 'po-review-location', 'ready');
await md.page.screenshot({ path: `${OUT}/ui-direct-review-palghar.png` });
await md.page.getByTestId('po-review-confirm').click();
await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
const uiDirect = (await poByIndent(md.page, I_DIRECT_UI.indentId))[0];
check('Save PO Directly via the form → APPROVED with Palghar on the approval', uiDirect?.approvalStatus === 'APPROVED' && uiDirect.approval?.signingLocation?.city === 'Palghar', JSON.stringify(uiDirect?.approval?.signingLocation));
check('…PDF prints Location: Palghar', await reader.hasLocation(await poPdf(md.page, uiDirect._id), 'Palghar'));
check('…exactly one PO was created', (await poByIndent(md.page, I_DIRECT_UI.indentId)).length === 1);

section('PO form — Send for PO Release (MD): continue without location');
await openForm(md.page, I_SEND_UI, { ticked: true });
await setGeo(md.page, { mode: 'denied' });
await md.page.getByTestId('po-submit-for-approval').click();
await md.page.getByTestId('po-review-dialog').waitFor();
await md.page.getByTestId('po-review-location-error').waitFor({ timeout: 8000 });
check('send: denied → Confirm disabled until a choice', await md.page.getByTestId('po-review-confirm').isDisabled());
await md.page.getByTestId('po-review-location-skip').check();
check('ticking "continue without a signing location" enables Confirm', !(await md.page.getByTestId('po-review-confirm').isDisabled()));
await md.page.getByTestId('po-review-confirm').click();
await md.page.getByText('New Purchase Order').waitFor({ state: 'detached', timeout: 20000 });
const uiSend = (await poByIndent(md.page, I_SEND_UI.indentId))[0];
check('sent → APPROVED with status SKIPPED and no city', uiSend?.approvalStatus === 'APPROVED' && uiSend.approval?.signingLocation?.status === 'SKIPPED' && !uiSend.approval.signingLocation.city, JSON.stringify(uiSend?.approval?.signingLocation));
check('…PDF prints no location', !(await reader.anyLocation(await poPdf(md.page, uiSend._id))));

/* ═════════════════ Browser: PO detail — Send for PO Release ═════════════════ */
section('PO detail — Send for PO Release (MD dialog)');
const dd = await api(md.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(md.page, I_DETAIL, { saveMode: 'DRAFT' }));
const ddId = dd.body.data._id;
await go(md.page, `/procurement/purchase-orders/${ddId}`);
await setGeo(md.page, { pos: PUNE });
const callsBefore = await geoCalls(md.page);
await md.page.getByRole('button', { name: 'Send for PO Release' }).first().click();
const sdlg = md.page.getByTestId('po-send-dialog');
await sdlg.waitFor();
await waitState(md.page, 'send-location', 'ready');
check('the MD\'s send opens a confirmation showing "Pune, Maharashtra"', /Pune, Maharashtra/.test(await sdlg.innerText()) && (await geoCalls(md.page)) === callsBefore + 1);
await md.page.screenshot({ path: `${OUT}/ui-send-dialog-pune.png` });
await sdlg.getByRole('button', { name: 'Cancel' }).click();
await sdlg.waitFor({ state: 'detached' });
check('cancel → the PO is still an unsent draft, no signing event', (await poOf(md.page, ddId)).approvalStatus === 'DRAFT');
await setGeo(md.page, { pos: MUMBAI });
await md.page.getByRole('button', { name: 'Send for PO Release' }).first().click();
await waitState(md.page, 'send-location', 'ready');
check('re-opening takes a new reading (Mumbai now) — no stale Pune after the cancel', /Mumbai, Maharashtra/.test(await md.page.getByTestId('po-send-dialog').innerText()));
await md.page.getByTestId('po-send-confirm').dblclick();
await md.page.waitForTimeout(2500);
const ddPo = await poOf(md.page, ddId);
check('Confirm (double-clicked) → approved once, Mumbai recorded', ddPo.approvalStatus === 'APPROVED' && ddPo.approval?.signingLocation?.city === 'Mumbai', JSON.stringify(ddPo.approval?.signingLocation));
check('…PDF prints Location: Mumbai', await reader.hasLocation(await poPdf(md.page, ddId), 'Mumbai'));

section('PO detail — Send for PO Release (non-MD): automatic, no location read');
const bd2 = await api(buyer.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(buyer.page, I_BUYER_UI, { saveMode: 'DRAFT' }));
const bd2Id = bd2.body.data._id;
await go(buyer.page, `/procurement/purchase-orders/${bd2Id}`);
await buyer.page.getByRole('button', { name: 'Send for PO Release' }).first().click();
await buyer.page.waitForTimeout(2500);
const bd2Po = await poOf(buyer.page, bd2Id);
check('buyer clicks Send → approved with NO dialog', bd2Po.approvalStatus === 'APPROVED' && (await buyer.page.getByTestId('po-send-dialog').count()) === 0);
check('…no location was read from the buyer\'s device and none was stored', (await geoCalls(buyer.page)) === 0 && bd2Po.approval.signingLocation?.status === 'AUTOMATIC' && !bd2Po.approval.signingLocation.city);

/* ═════════════════ Browser: new-vendor PO drawer ═════════════════ */
section('New-vendor PO drawer (MD or purchase approver decides)');
const nvVendor = await api(md.page, 'POST', '/vendors', { name: `SL New Vendor ${Date.now().toString(36)}`, isActive: true, creditPeriodDays: 15, products: [] });
check('(fixture) a vendor created now = a NEW vendor', nvVendor.status < 300 && Boolean(nvVendor.body?.data?._id), `${nvVendor.status} ${nvVendor.body?.message}`);
const nvPoRes = await api(buyer.page, 'POST', '/procurement/purchase-orders/create-from-items', await poBody(buyer.page, I_NV, { saveMode: 'SUBMIT', vendorId: nvVendor.body.data._id }));
const nvId = nvPoRes.body?.data?._id;
check('a buyer sends a NEW-vendor PO → it waits for the MD / purchase approver (not auto-approved)', nvPoRes.status === 201 && nvPoRes.body.data.approvalStatus === 'DRAFT', `${nvPoRes.status} ${nvPoRes.body?.message}`);
await go(md.page, `/purchase-fms/rate-change-approvals?po=${nvId}`);
await md.page.getByTestId('nv-location').waitFor({ timeout: 20000 });
await waitState(md.page, 'nv-location', 'ready');
check('drawer shows the MD\'s detected city (Palghar, Maharashtra) before Approve', /Palghar, Maharashtra/.test(await md.page.getByTestId('nv-location').innerText()));
await setGeo(md.page, { mode: 'denied' });
await md.page.getByTestId('nv-location-refresh').click();
await md.page.getByTestId('nv-location-error').waitFor({ timeout: 8000 });
check('drawer: denied → message + Retry, Approve disabled', /Location permission is required/.test(await md.page.getByTestId('nv-location').innerText()) && await md.page.getByTestId('nv-approve').isDisabled());
await md.page.screenshot({ path: `${OUT}/ui-nv-drawer-denied.png` });
await md.page.getByTestId('nv-location-skip').check();
check('drawer: "continue without" enables Approve', !(await md.page.getByTestId('nv-approve').isDisabled()));
await md.page.keyboard.press('Escape');
await md.page.waitForTimeout(600);
check('closing the drawer = cancel: the PO is still waiting, nothing signed', (await poOf(md.page, nvId)).approvalStatus === 'DRAFT');
await go(md.page, `/purchase-fms/rate-change-approvals?po=${nvId}`);
await setGeo(md.page, { mode: 'ok', pos: MUMBAI, acc: 18 });
await md.page.getByTestId('nv-location-refresh').click();
await waitState(md.page, 'nv-location', 'ready');
check('re-opened drawer → fresh reading and the earlier "continue without" is gone', /Mumbai, Maharashtra/.test(await md.page.getByTestId('nv-location').innerText()) && !(await md.page.getByTestId('nv-location-skip').count()));
await md.page.getByTestId('nv-approve').dblclick();
await md.page.waitForTimeout(3000);
const nvPo = await poOf(md.page, nvId);
check('Approve → the PO is approved with Mumbai (the MD\'s own device, not the buyer\'s)', nvPo.approvalStatus === 'APPROVED' && nvPo.approval?.signingLocation?.city === 'Mumbai', JSON.stringify(nvPo.approval?.signingLocation));
check('…the PDF prints Location: Mumbai', await reader.hasLocation(await poPdf(md.page, nvId), 'Mumbai'));
await reader.shot(await poPdf(md.page, nvId), 'po-new-vendor-mumbai');

/* ═════════════════ No leftovers ═════════════════ */
section('Hygiene');
check('no page errors in either session', md.errors.length === 0 && buyer.errors.length === 0, [...md.errors, ...buyer.errors].join(' | '));

await reader.close();
await browser.close();
const failed = finish(` — screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
