/**
 * Browser + API spec — the MD's signing location (city printed under the signature).
 *
 * Everything runs against a scratch stack, with the geolocation API mocked in the page and a
 * local Nominatim-shaped geocoder (e2e/signingLocationGeoStub.mjs):
 *
 *   cd backend && node src/scripts/e2eMdDashboardFixture.js --seed          (own DB ambika_e2e_mddash; backend stopped)
 *   node e2e/signingLocationGeoStub.mjs                                       (:5096)
 *   GEOCODER_URL=http://127.0.0.1:5096 PORT=5097 MONGO_URI=mongodb://127.0.0.1:27017/ambika_e2e_mddash \
 *     AWS_*= BREVO_API_KEY= SMTP_*= node src/scripts/e2eServer.js            (guarded backend, :5097)
 *   cd frontend && VITE_API_URL=http://127.0.0.1:5097/api/v1 node node_modules/vite/bin/vite.js --port 3102 --host 127.0.0.1 --strictPort
 *   cd frontend && node e2e/signingLocation.e2e.mjs
 *
 * It signs the seeded GRN / vouchers / PI / PO, so re-seed (backend stopped) before a re-run.
 * Expected values come from the API and from the PDFs themselves (text read back with pdf.js),
 * never from the screen being checked.
 */
import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { assertE2ESetup } from './_e2eSafety.mjs';

const APP = process.env.APP || 'http://127.0.0.1:3102';
const API = process.env.API || 'http://127.0.0.1:5097/api/v1';
const STUB = process.env.STUB || 'http://127.0.0.1:5096';
await assertE2ESetup(APP, API, 'signingLocation.e2e.mjs');
const OUT = path.resolve('e2e/shots/signing-location');
fs.mkdirSync(OUT, { recursive: true });
const M = JSON.parse(fs.readFileSync(path.resolve('e2e/shots/md-dashboard-manifest.json'), 'utf8'));
const PASSWORD = M.password;

const PALGHAR = [19.69, 72.77];
const MUMBAI = [19.07, 72.87];
const PUNE = [18.52, 73.86];
const DISTRICT_ONLY = [19.0, 73.0];

const results = [];
const check = (name, pass, detail = '') => { results.push(!!pass); console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : ` — ${String(detail).slice(0, 300)}`}`); };
const section = (t) => console.log(`\n── ${t} ──`);

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
// The page's geolocation is replaced by a controllable mock (mode + position), and records how it is called.
const GEO_INIT = () => {
  window.__geo = { mode: 'ok', pos: [19.69, 72.77], acc: 20, calls: 0, opts: null };
  navigator.geolocation.getCurrentPosition = (ok, err, opts) => {
    window.__geo.calls += 1;
    window.__geo.opts = opts;
    const g = window.__geo;
    setTimeout(() => {
      if (g.mode === 'denied') err({ code: 1 });
      else if (g.mode === 'unavailable') err({ code: 2 });
      else if (g.mode === 'timeout') err({ code: 3 });
      else ok({ coords: { latitude: g.pos[0], longitude: g.pos[1], accuracy: g.acc } });
    }, 15);
  };
};
const newPage = async (viewport = { width: 1500, height: 950 }) => {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(GEO_INIT);
  const page = await ctx.newPage();
  return { ctx, page };
};
const ready = async (page) => { await page.waitForSelector('#root > *', { timeout: 30000 }); await page.evaluate(() => document.getElementById('initial-boot')?.remove()); };
const loginUi = async (page, email) => {
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await ready(page);
  await page.locator('input[autocomplete="email"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in to workspace/i }).click({ timeout: 90000 });
  await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 20000 });
};
const go = async (page, url) => { await page.goto(`${APP}${url}`, { waitUntil: 'domcontentloaded' }); await ready(page); await page.waitForTimeout(900); };
const api = (page, method, p, payload) => page.evaluate(async ({ base, method: m, q, b }) => {
  const r = await fetch(`${base}${q}`, { method: m, headers: { authorization: `Bearer ${localStorage.getItem('token')}`, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { base: API, method, q: p, b: payload });
const setGeo = (page, patch) => page.evaluate((p) => Object.assign(window.__geo, p), patch);
const geoCalls = (page) => page.evaluate(() => window.__geo.calls);
const waitState = (id, st, ms = 15000) => md.waitForFunction(([x, s]) => document.querySelector(`[data-testid="${x}"]`)?.dataset.state === s, [id, st], { timeout: ms });
const stub = (m) => fetch(`${STUB}/__mode?m=${m}`).then((r) => r.text());
const resolve = (page, pos, accuracy = 20, scope = '') => api(page, 'POST', '/approvals/resolve-location', { latitude: pos[0], longitude: pos[1], accuracy, scope });

// ── PDF text, read back with pdf.js (custom fonts make raw text parsing useless) ──
const pdfCtx = await browser.newContext();
const pdfPage = await pdfCtx.newPage();
await pdfPage.setContent('<canvas id="c"></canvas>');
await pdfPage.addScriptTag({
  type: 'module',
  content: `import * as p from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
    p.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
    window.pdfText = async (b64) => { const d = await p.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
      const out = []; for (let i = 1; i <= d.numPages; i++) { const t = await (await d.getPage(i)).getTextContent(); out.push(t.items.map(x => x.str).join(' ')); } return out; };
    window.pdfShot = async (b64, pageNo, scale) => { const d = await p.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
      const g = await d.getPage(pageNo); const v = g.getViewport({ scale }); const c = document.getElementById('c'); c.width = v.width; c.height = v.height;
      await g.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; };
    window.ready = true;`,
});
await pdfPage.waitForFunction('window.ready');
const fetchPdf = async (url) => Buffer.from(await (await fetch(url.replace('localhost', '127.0.0.1'))).arrayBuffer());
const pdfPages = async (buf) => pdfPage.evaluate((b) => window.pdfText(b), buf.toString('base64'));
const pdfLocations = async (buf) => (await pdfPages(buf)).join(' ').match(/Location:\s*[A-Za-z .'-]+?(?=\s{2,}|\s[A-Z][a-z]+:|$)/g) || [];
const pdfHasLocation = async (buf, city) => (await pdfPages(buf)).join(' ').replace(/\s+/g, ' ').includes(`Location: ${city}`);
const pdfAnyLocation = async (buf) => /Location:/.test((await pdfPages(buf)).join(' '));
const shot = async (buf, name) => {
  await pdfPage.evaluate((b) => window.pdfShot(b, 1, 1.6), buf.toString('base64'));
  await pdfPage.locator('#c').screenshot({ path: `${OUT}/${name}.png` });
};

const { page: md } = await newPage();
await loginUi(md, M.users.md);

/* ════════════════════════════ API: resolve-location ════════════════════════════ */
section('POST /approvals/resolve-location');
const rPal = await resolve(md, PALGHAR);
check('Palghar position → city Palghar, state Maharashtra (the town, not the district)', rPal.status === 200 && rPal.body.data.city === 'Palghar' && rPal.body.data.state === 'Maharashtra', JSON.stringify(rPal.body));
check('…the answer holds no coordinates, no street, no postcode', !/19\.6|72\.7|401404|latitude|longitude/i.test(JSON.stringify(rPal.body.data)));
const rMum = await resolve(md, MUMBAI);
check('Mumbai position → Mumbai (not the suburb / district)', rMum.body?.data?.city === 'Mumbai', JSON.stringify(rMum.body));
const rPun = await resolve(md, PUNE);
check('another city → resolved dynamically (Pune)', rPun.body?.data?.city === 'Pune');
const rDist = await resolve(md, DISTRICT_ONLY);
check('an address with only a district → 422, no guessed city', rDist.status === 422 && !rDist.body?.data?.city, `${rDist.status} ${rDist.body?.message}`);
await stub('down');
const rDown = await resolve(md, PALGHAR);
check('geocoder failure → 502, no city', rDown.status === 502 && !rDown.body?.data?.city, `${rDown.status} ${rDown.body?.message}`);
await stub('ok');
// (the app's validate middleware answers a failed body with 422)
check('latitude out of range → rejected (422)', (await resolve(md, [95, 10])).status === 422);
check('missing coordinates → rejected (422)', (await api(md, 'POST', '/approvals/resolve-location', {})).status === 422);
check('not signed in → 401', (await fetch(`${API}/approvals/resolve-location`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ latitude: 1, longitude: 1 }) })).status === 401);
const lowAcc = await resolve(md, PALGHAR, 4800);
check('accuracy 4.8 km → flagged lowAccuracy', lowAcc.body?.data?.lowAccuracy === true);

/* ════════════════════════════ API: signing events ═══════════════════════════════ */
section('Signing events keep their own location');
const SIGN = { signatureType: 'DEFAULT', includeStamp: true };
const grnSign = await api(md, 'POST', `/approvals/GRN/${M.grn}/sign`, { ...SIGN, locationToken: (await resolve(md, PALGHAR, 20, `GRN:${M.grn}`)).body.data.token });
check('GRN signed from Palghar', grnSign.status === 200, `${grnSign.status} ${grnSign.body?.message}`);
const pv1Sign = await api(md, 'POST', `/approvals/VOUCHER/${M.pv1}/sign`, { ...SIGN, locationToken: (await resolve(md, MUMBAI, 20, `VOUCHER:${M.pv1}`)).body.data.token });
check('voucher 1 signed from Mumbai', pv1Sign.status === 200, `${pv1Sign.status} ${pv1Sign.body?.message}`);
const grnRow = (await api(md, 'GET', `/approvals/GRN/${M.grn}`)).body.data;
const pv1Row = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv1}`)).body.data;
check('GRN approval stores city Palghar / Maharashtra / India with the server time', grnRow.signingLocation?.city === 'Palghar' && grnRow.signingLocation.state === 'Maharashtra' && grnRow.signingLocation.country === 'India' && grnRow.signingLocation.status === 'CAPTURED' && Boolean(grnRow.signingLocation.capturedAt), JSON.stringify(grnRow.signingLocation));
check('voucher approval stores Mumbai — GRN still Palghar (independent)', pv1Row.signingLocation?.city === 'Mumbai' && grnRow.signingLocation.city === 'Palghar');
check('the SIGNED history entry carries the same location', grnRow.history.at(-1).action === 'SIGNED' && grnRow.history.at(-1).signingLocation?.city === 'Palghar');
check('no coordinates anywhere in the stored approval', !/latitude|longitude|"lat"|"lon"|19\.6|72\.7/.test(JSON.stringify(grnRow)));
const grnPdf = await fetchPdf(grnRow.signedPdfUrl);
const pv1Pdf = await fetchPdf(pv1Row.signedPdfUrl);
check('GRN PDF prints "Location: Palghar" under the signature', await pdfHasLocation(grnPdf, 'Palghar'), (await pdfPages(grnPdf)).join(' ').slice(-300));
check('voucher PDF prints "Location: Mumbai"', await pdfHasLocation(pv1Pdf, 'Mumbai'));
check('…no lat/long, district or postcode in either PDF', !/19\.|72\.|401404|Konkan|Mumbai Suburban/.test((await pdfPages(grnPdf)).join(' ') + (await pdfPages(pv1Pdf)).join(' ')));
await shot(grnPdf, 'grn-palghar');
await shot(pv1Pdf, 'voucher-mumbai');

section('The location never follows the viewer');
// Later, from Mumbai: open / download the Palghar-signed GRN again, from every read path.
await setGeo(md, { pos: MUMBAI });
const before = await geoCalls(md);
const later = (await api(md, 'GET', `/approvals/GRN/${M.grn}`)).body.data;
const grnPdf2 = await fetchPdf(later.signedPdfUrl);
const grnGen = await api(md, 'POST', `/procurement/grns/${M.grn}/pdf`);
const grnPdf3 = grnGen.body?.data?.grnPdfUrl ? await fetchPdf(grnGen.body.data.grnPdfUrl) : grnPdf2;
check('re-downloaded / regenerated GRN PDF still says Palghar', await pdfHasLocation(grnPdf2, 'Palghar') && await pdfHasLocation(grnPdf3, 'Palghar'), grnGen.status);
check('…and Mumbai is not on it', !(await pdfHasLocation(grnPdf3, 'Mumbai')));
check('opening / downloading PDFs asks the browser for no position', (await geoCalls(md)) === before);
check('the stored location did not change', later.signingLocation.city === 'Palghar' && later.signingLocation.capturedAt === grnRow.signingLocation.capturedAt);

section('Token rules');
const mine = (await resolve(md, PALGHAR, 20, `PROFORMA_INVOICE:${M.pi}`)).body.data.token;
const [pl, sg] = mine.split('.');
const forged = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(pl, 'base64url')), c: 'Goa' })).toString('base64url')}.${sg}`;
const piSignForged = await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, locationToken: forged });
check('edited token (Palghar→Goa) → 400, nothing signed', piSignForged.status === 400 && /signing location/i.test(piSignForged.body?.message || ''), `${piSignForged.status} ${piSignForged.body?.message}`);
check('a made-up token → 400', (await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, locationToken: 'abc.def' })).status === 400);
const acc = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: M.users.accounts, password: PASSWORD }) }).then((r) => r.json());
const accToken = acc.data?.token;
const theirs = (await fetch(`${API}/approvals/resolve-location`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${accToken}` }, body: JSON.stringify({ latitude: PALGHAR[0], longitude: PALGHAR[1], accuracy: 10, scope: `PROFORMA_INVOICE:${M.pi}` }) }).then((r) => r.json())).data?.token;
check("someone else's token cannot be used by the MD → 400", Boolean(theirs) && (await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, locationToken: theirs })).status === 400);
const piAfter = (await api(md, 'GET', `/approvals/PROFORMA_INVOICE/${M.pi}`)).body.data;
check('…the PI is still unsigned after all those refusals', piAfter.status !== 'APPROVED' && !piAfter.history.some((h) => h.action === 'SIGNED'));

section('Duplicate clicks');
const piTok = (await resolve(md, PUNE, 20, `PROFORMA_INVOICE:${M.pi}`)).body.data.token;
const dup = await Promise.all([1, 2, 3].map(() => api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, locationToken: piTok })));
const oks = dup.filter((d) => d.status === 200).length;
const piRow = (await api(md, 'GET', `/approvals/PROFORMA_INVOICE/${M.pi}`)).body.data;
check('three simultaneous signs → exactly one succeeds', oks === 1, dup.map((d) => d.status).join(','));
check('…one SIGNED history entry, location Pune', piRow.history.filter((h) => h.action === 'SIGNED').length === 1 && piRow.signingLocation?.city === 'Pune');

section('Rejection / re-approval, skipped and legacy documents');
const rm = await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/remove`, { reason: 'e2e: re-sign from another place' });
const piRemoved = (await api(md, 'GET', `/approvals/PROFORMA_INVOICE/${M.pi}`)).body.data;
check('removing the signature clears the live location but history keeps Pune', rm.status === 200 && !piRemoved.signingLocation?.city && piRemoved.history.some((h) => h.action === 'SIGNED' && h.signingLocation?.city === 'Pune'));
const piResign = await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, locationSkipped: true });
const piSkipped = (await api(md, 'GET', `/approvals/PROFORMA_INVOICE/${M.pi}`)).body.data;
check('re-signed "without a location" → status SKIPPED, no city, no inherited Pune', piResign.status === 200 && piSkipped.signingLocation?.status === 'SKIPPED' && !piSkipped.signingLocation.city);
const piPdf = await fetchPdf(piSkipped.signedPdfUrl);
check('…its PDF prints no Location line and no "undefined"/"null"', !(await pdfAnyLocation(piPdf)) && !/undefined|null/.test((await pdfPages(piPdf)).join(' ')));
check('…history: SIGNED (Pune), REMOVED, SIGNED (skipped) — nothing overwritten', piSkipped.history.map((h) => h.action).join(',') === 'SIGNED,SIGNATURE_REMOVED,SIGNED' && piSkipped.history[0].signingLocation.city === 'Pune' && piSkipped.history[2].signingLocation.status === 'SKIPPED');
// An older client sends no location fields; a client that tries to supply its own city is simply ignored (stripped).
await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/remove`, { reason: 'e2e: sign as an older client' });
const pv2Sign = await api(md, 'POST', `/approvals/PROFORMA_INVOICE/${M.pi}/sign`, { ...SIGN, city: 'Goa', signingLocation: { city: 'Goa', status: 'CAPTURED' } });
const pv2Row = (await api(md, 'GET', `/approvals/PROFORMA_INVOICE/${M.pi}`)).body.data;
check('signing with no token (older client; a client-typed "Goa" is ignored) → signed, no signingLocation stored', pv2Sign.status === 200 && !pv2Row.signingLocation);
const pv2Pdf = await fetchPdf(pv2Row.signedPdfUrl);
check('…its PDF keeps the original layout: signed, no Location line, no Goa', !(await pdfAnyLocation(pv2Pdf)) && !/Goa/.test((await pdfPages(pv2Pdf)).join(' ')) && /Authorized Signatory/.test((await pdfPages(pv2Pdf)).join(' ')));
await shot(pv2Pdf, 'pi-legacy-nolocation');

/* ════════════════════════════ PO approval ═══════════════════════════════════════ */
section('PO approval carries the location');
const poBefore = (await api(md, 'GET', `/procurement/purchase-orders/${M.po.pending}`)).body.data;
const poApprove = await api(md, 'POST', `/procurement/purchase-orders/${M.po.pending}/approve`, { decision: 'APPROVED', locationToken: (await resolve(md, MUMBAI, 20, `PO:${M.po.pending}`)).body.data.token });
const poAfter = (await api(md, 'GET', `/procurement/purchase-orders/${M.po.pending}`)).body.data;
check(`PO ${poBefore?.draftNumber || ''} approved with Mumbai`, poApprove.status === 200 && poAfter.approval?.signingLocation?.city === 'Mumbai', `${poApprove.status} ${poApprove.body?.message}`);
const poPdfRes = await api(md, 'POST', `/procurement/purchase-orders/${M.po.pending}/pdf`);
const poPdf = await fetchPdf(poPdfRes.body.data.poPdfUrl);
check('PO PDF prints "Location: Mumbai"', await pdfHasLocation(poPdf, 'Mumbai'), poPdfRes.status);
await setGeo(md, { pos: PUNE });
const poPdfAgain = await fetchPdf((await api(md, 'POST', `/procurement/purchase-orders/${M.po.pending}/pdf`)).body.data.poPdfUrl);
check('regenerated from Pune → still Mumbai', await pdfHasLocation(poPdfAgain, 'Mumbai') && !(await pdfHasLocation(poPdfAgain, 'Pune')));
await shot(poPdf, 'po-mumbai');

/* ════════════════════════════ Browser: the signing dialog ═══════════════════════ */
section('Sign dialog — states');
// Re-open the voucher so there is something to sign in the UI.
await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/remove`, { reason: 'e2e: UI signing' });
await go(md, '/purchase-fms/md-approvals');
check('the dashboard asked the browser for no location when it loaded', (await geoCalls(md)) === 0);
// The split view opens the details panel of the row clicked (the first row is preselected).
const selectRow = async (n) => { await md.getByText(n, { exact: true }).first().click(); await md.waitForFunction((x) => document.querySelector('[data-testid="md-details-ref"]')?.innerText.trim() === x, n, { timeout: 10000 }); };
const openPhase = async (rx) => { await md.getByRole('button', { name: rx }).first().click(); await md.waitForTimeout(900); };
const pv2No = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data.documentNumber;
await openPhase(/Bill Passing/);
await selectRow(pv2No);
const drawer = md.getByTestId('md-details-panel');
await drawer.waitFor({ timeout: 10000 });
await drawer.getByTestId('md-review-approve').click();
const reviewSign = md.getByTestId('md-preview-approve');
await reviewSign.waitFor({ timeout: 20000 });
// The review PDF opens first (one-click Approve with the default signature).
await md.getByTestId('review-location').waitFor({ timeout: 10000 });
await md.waitForFunction(() => document.querySelector('[data-testid="review-location"]')?.dataset.state === 'ready', null, { timeout: 10000 }).catch(async () => { console.log('  review-location state:', await md.getByTestId('review-location').getAttribute('data-state'), (await md.getByTestId('review-location').innerText()).replace(/\s+/g, ' ')); await md.screenshot({ path: `${OUT}/_review-stuck.png` }); throw new Error('review location never became ready'); });
check('review: location detected — "Palghar, Maharashtra" shown', /Palghar, Maharashtra/.test(await md.getByTestId('review-location').innerText()));
check('geolocation called with high accuracy, 10 s timeout, no cached position', await md.evaluate(() => { const o = window.__geo.opts; return o.enableHighAccuracy === true && o.timeout === 10000 && o.maximumAge === 0; }));
await md.screenshot({ path: `${OUT}/ui-review-palghar.png` });
// Cancel after detection: nothing is signed.
await md.keyboard.press('Escape');
await md.waitForTimeout(500);
check('cancelled after the location was detected → still unsigned, no event', (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data.status !== 'APPROVED');

// Sign & Approve dialog: denied → message → retry → timeout → retry → low accuracy → ok.
await md.keyboard.press('Escape').catch(() => {});
await md.waitForTimeout(400);
if (!(await drawer.getByTestId('md-review-approve').isVisible().catch(() => false))) await selectRow(pv2No);
await drawer.getByTestId('md-review-approve').click();
// (let the review PDF finish loading first — clicking Sign & Approve while it still loads lets the late PDF re-open over the dialog)
await md.waitForSelector('iframe[title*="preview"]', { timeout: 20000 });
await md.getByTestId('md-preview-approve').click();
const dlg = md.getByTestId('sign-document-dialog');
await dlg.waitFor();
await setGeo(md, { mode: 'denied' });
const callsWhileOnSignatureStep = await geoCalls(md);
await md.waitForTimeout(600);
const callsBeforeConfirmStep = await geoCalls(md);
await dlg.getByRole('button', { name: 'Continue' }).click();
const locBox = dlg.getByTestId('sign-location');
await locBox.getByTestId('sign-location-error').waitFor({ timeout: 8000 });
check('the signature step read no location; the confirm step read one', callsBeforeConfirmStep === callsWhileOnSignatureStep && (await geoCalls(md)) === callsBeforeConfirmStep + 1, `${callsWhileOnSignatureStep} ${callsBeforeConfirmStep} ${await geoCalls(md)}`);
check('permission denied → the required message + Retry', /Location permission is required to include your signing location in the document\. Please enable location access and try again\./.test(await locBox.innerText()) && (await locBox.getByTestId('sign-location-refresh').innerText()) === 'Retry');
check('…Sign Document is disabled until a choice is made', await dlg.getByTestId('sign-confirm').isDisabled());
await setGeo(md, { mode: 'timeout' });
await locBox.getByTestId('sign-location-refresh').click();
await md.waitForFunction(() => /timed out/i.test(document.querySelector('[data-testid="sign-location"]')?.innerText || ''), null, { timeout: 8000 });
check('timeout → "timed out" message with Retry', /timed out/i.test(await locBox.innerText()) && (await locBox.getByTestId('sign-location-refresh').count()) === 1);
await setGeo(md, { mode: 'unavailable' });
await locBox.getByTestId('sign-location-refresh').click();
await md.waitForFunction(() => /unavailable/i.test(document.querySelector('[data-testid="sign-location"]')?.innerText || ''), null, { timeout: 8000 });
check('unavailable → message, no city invented', /unavailable/i.test(await locBox.innerText()) && !/Palghar|Mumbai|Pune/.test(await locBox.innerText()));
await stub('down');
await setGeo(md, { mode: 'ok', pos: PALGHAR });
await locBox.getByTestId('sign-location-refresh').click();
await md.waitForFunction(() => /location service is unavailable/i.test(document.querySelector('[data-testid="sign-location"]')?.innerText || ''), null, { timeout: 8000 });
check('geocoder down → retry offered, no wrong city shown', /location service is unavailable/i.test(await locBox.innerText()) && !/Palghar|Mumbai/.test(await locBox.innerText()));
await stub('ok');
await setGeo(md, { pos: DISTRICT_ONLY });
await locBox.getByTestId('sign-location-refresh').click();
await md.waitForFunction(() => /resolve the city/i.test(document.querySelector('[data-testid="sign-location"]')?.innerText || ''), null, { timeout: 8000 });
check('district-only answer → "Unable to resolve the city"', /Unable to resolve the city/.test(await locBox.innerText()));
await md.screenshot({ path: `${OUT}/ui-error-state.png` });
await setGeo(md, { pos: PALGHAR, acc: 4200 });
await locBox.getByTestId('sign-location-refresh').click();
await locBox.getByTestId('sign-location-low-accuracy').waitFor({ timeout: 8000 });
check('low accuracy → city shown with a warning and Refresh', /Palghar/.test(await locBox.innerText()) && /Low location accuracy/.test(await locBox.innerText()));
await setGeo(md, { pos: MUMBAI, acc: 15 });
await locBox.getByTestId('sign-location-refresh').click();
await md.waitForFunction(() => /Mumbai, Maharashtra/.test(document.querySelector('[data-testid="sign-location"]')?.innerText || ''), null, { timeout: 8000 });
check('Refresh re-reads a FRESH position → Mumbai, Maharashtra', /Mumbai, Maharashtra/.test(await locBox.innerText()) && !(await locBox.getByTestId('sign-location-low-accuracy').count()));
check('with a detected location, Sign Document is enabled', !(await dlg.getByTestId('sign-confirm').isDisabled()));
check('the location is display-only (no input / editable field)', (await locBox.locator('input[type=text], textarea').count()) === 0);
await md.screenshot({ path: `${OUT}/ui-sign-dialog-mumbai.png` });
// Double-click on Sign Document → one approval.
const signedReq = [];
md.on('request', (r) => { if (/\/approvals\/VOUCHER\/.*\/sign$/.test(r.url())) signedReq.push(r.postData()); });
await dlg.getByTestId('sign-confirm').dblclick();
await dlg.waitFor({ state: 'detached', timeout: 20000 });
await md.waitForTimeout(800);
const pv2Ui = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data;
check('double-click → one sign request, one SIGNED event', signedReq.length === 1 && pv2Ui.history.filter((h) => h.action === 'SIGNED').length === 2 /* API sign earlier + this one */, `${signedReq.length} ${pv2Ui.history.map((h) => h.action)}`);
check('the request carried a token, not a city or coordinates', signedReq[0] && /locationToken/.test(signedReq[0]) && !/Mumbai|latitude|longitude|city/.test(signedReq[0]), signedReq[0]?.slice(0, 120));
check('voucher signed from Mumbai via the UI', pv2Ui.signingLocation?.city === 'Mumbai' && pv2Ui.signingLocation.status === 'CAPTURED');
check('…its PDF prints Location: Mumbai', await pdfHasLocation(await fetchPdf(pv2Ui.signedPdfUrl), 'Mumbai'));

section('Continue without a location (explicit)');
await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/remove`, { reason: 'e2e: skip flow' });
await go(md, '/purchase-fms/md-approvals');
await openPhase(/Bill Passing/);
await selectRow(pv2No);
await md.getByTestId('md-details-panel').getByTestId('md-review-approve').click();
await md.waitForSelector('iframe[title*="preview"]', { timeout: 20000 });
await md.getByTestId('md-preview-approve').click();
await md.getByTestId('sign-document-dialog').waitFor();
await setGeo(md, { mode: 'denied' });
await md.getByTestId('sign-document-dialog').getByRole('button', { name: 'Continue' }).click();
await md.getByTestId('sign-location-error').waitFor({ timeout: 8000 });
await md.getByTestId('sign-location-skip').check();
check('ticking "continue without a signing location" enables Sign Document', !(await md.getByTestId('sign-confirm').isDisabled()));
await md.getByTestId('sign-confirm').click();
await md.getByTestId('sign-document-dialog').waitFor({ state: 'detached', timeout: 20000 });
const pv2Skip = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data;
check('signed with status SKIPPED and no city', pv2Skip.status === 'APPROVED' && pv2Skip.signingLocation?.status === 'SKIPPED' && !pv2Skip.signingLocation.city);
check('…PDF prints no location', !(await pdfAnyLocation(await fetchPdf(pv2Skip.signedPdfUrl))));

/* ════════════════════════════ Browser: one-click Approve in the review ════════ */
section('Review & Approve — one-click Approve');
await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/remove`, { reason: 'e2e: one-click approve' });
await go(md, '/purchase-fms/md-approvals');
await setGeo(md, { mode: 'ok', pos: PUNE, acc: 12 }); // (a page load resets the mock)
await openPhase(/Bill Passing/);
await selectRow(pv2No);
await md.getByTestId('md-details-panel').getByTestId('md-review-approve').click();
await md.waitForSelector('iframe[title*="preview"]', { timeout: 20000 });
await md.waitForFunction(() => document.querySelector('[data-testid="review-location"]')?.dataset.state === 'ready', null, { timeout: 10000 });
check('review shows Pune, Maharashtra', /Pune, Maharashtra/.test(await md.getByTestId('review-location').innerText()));
await md.getByTestId('md-preview-approve-default').dblclick();
await md.waitForTimeout(2500);
const pv2One = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data;
check('one-click Approve (double-clicked) → signed once, from Pune', pv2One.status === 'APPROVED' && pv2One.signingLocation?.city === 'Pune' && pv2One.history.filter((h) => h.action === 'SIGNED').length === 4 /* seed, UI, skipped, this one */, JSON.stringify(pv2One.history.map((h) => h.action)));
check('…its PDF prints Location: Pune', await pdfHasLocation(await fetchPdf(pv2One.signedPdfUrl), 'Pune'));

/* ════════════════════════════ Browser: voucher Approve dialog ═══════════════════ */
section('Voucher approve dialog (Step 1.11)');
// The row action of the one voucher waiting for the MD (pv1 — pv2 is a fully paid voucher, which the list no longer offers to sign).
const openVoucherDialog = async () => { await md.locator('[data-testid="voucher-sign-approve"]').first().click(); };

await api(md, 'POST', `/approvals/VOUCHER/${M.pv1}/remove`, { reason: 'e2e: voucher dialog' });
await go(md, '/procurement/vouchers');
await setGeo(md, { pos: MUMBAI, acc: 25 });
await openVoucherDialog();
const vdlg = md.getByTestId('voucher-approve-dialog');
await vdlg.waitFor();
await md.getByTestId('voucher-location').waitFor({ timeout: 15000 });
await waitState('voucher-location', 'ready');
check('voucher dialog shows "Mumbai, Maharashtra" before Approve', /Mumbai, Maharashtra/.test(await md.getByTestId('voucher-location').innerText()));
await setGeo(md, { mode: 'denied' });
await md.getByTestId('voucher-location-refresh').click();
await md.getByTestId('voucher-location-error').waitFor({ timeout: 8000 });
check('voucher: permission denied → message + Retry, Approve disabled', /Location permission is required/.test(await md.getByTestId('voucher-location').innerText()) && await md.getByTestId('voucher-approve').isDisabled());
await md.screenshot({ path: `${OUT}/ui-voucher-denied.png` });
await vdlg.getByRole('button', { name: 'Cancel' }).click();
await vdlg.waitFor({ state: 'detached' });
check('voucher: cancel → still unsigned, no event', (await api(md, 'GET', `/approvals/VOUCHER/${M.pv1}`)).body.data.status !== 'APPROVED');
await openVoucherDialog();
await md.getByTestId('voucher-location').waitFor();
await setGeo(md, { mode: 'ok', pos: PUNE, acc: 10 });
await md.getByTestId('voucher-location-refresh').click();
await waitState('voucher-location', 'ready');
check('voucher: re-opened dialog → fresh reading (Pune), not the cancelled Mumbai', /Pune, Maharashtra/.test(await md.getByTestId('voucher-location').innerText()));
await md.evaluate(() => { const real = Date.now; window.__real = real; Date.now = () => real() + 13 * 60 * 1000; });
const vreq = [];
md.on('request', (r) => { if (/\/approvals\/VOUCHER\/.*\/sign$/.test(r.url())) vreq.push(r.postData()); });
await md.getByTestId('voucher-approve').click();
await md.waitForTimeout(700);
check('voucher: Approve after the reading went stale → NOT signed, location refreshed, dialog stays', vreq.length === 0 && await vdlg.isVisible());
await md.evaluate(() => { Date.now = window.__real; });
await waitState('voucher-location', 'ready');
await md.getByTestId('voucher-approve').dblclick();
await md.waitForTimeout(3500);
const pv2Dlg = (await api(md, 'GET', `/approvals/VOUCHER/${M.pv1}`)).body.data;
check('voucher: Approve (double-click) → signed once with Pune', vreq.length === 1 && pv2Dlg.status === 'APPROVED' && pv2Dlg.signingLocation?.city === 'Pune', `${vreq.length} ${pv2Dlg.status} ${JSON.stringify(pv2Dlg.signingLocation)}`);
check('…its PDF prints Location: Pune', await pdfHasLocation(await fetchPdf(pv2Dlg.signedPdfUrl), 'Pune'));
await md.keyboard.press('Escape');

/* ════════════════════════════ Browser: PO approval dialog ═══════════════════════ */
section('PO approval dialog');
const poNew = (await api(md, 'GET', `/procurement/purchase-orders/${M.po.pendingNew}`)).body.data;
await go(md, '/purchase-fms/md-approvals');
await setGeo(md, { mode: 'ok', pos: MUMBAI, acc: 30 });
await selectRow(poNew.draftNumber || poNew.poNumber);
await md.getByTestId('md-po-approve').click();
const poLoc = md.getByTestId('po-location');
await poLoc.waitFor({ timeout: 30000 });
await md.waitForFunction(() => document.querySelector('[data-testid="po-location"]')?.dataset.state === 'ready', null, { timeout: 15000 });
check('PO dialog shows the detected city', /Mumbai, Maharashtra/.test(await poLoc.innerText()));
await md.waitForTimeout(1500);
await md.screenshot({ path: `${OUT}/ui-po-dialog.png` });
await setGeo(md, { mode: 'denied' });
await poLoc.getByTestId('po-location-refresh').click();
await poLoc.getByTestId('po-location-error').waitFor({ timeout: 8000 });
check('PO: denied → Approve disabled until a choice is made', await md.getByTestId('po-approve-confirm').isDisabled());
await setGeo(md, { mode: 'ok', pos: MUMBAI, acc: 30 });
await poLoc.getByTestId('po-location-refresh').click();
await md.waitForFunction(() => document.querySelector('[data-testid="po-location"]')?.dataset.state === 'ready', null, { timeout: 15000 });
check('PO: Approve enabled again once a city is detected', !(await md.getByTestId('po-approve-confirm').isDisabled()));
await md.getByTestId('po-approve-confirm').click();
await md.waitForTimeout(3000);
const poNewAfter = (await api(md, 'GET', `/procurement/purchase-orders/${M.po.pendingNew}`)).body.data;
check('PO approved through the dialog with Mumbai on its approval record', poNewAfter.approvalStatus === 'APPROVED' && poNewAfter.approval?.signingLocation?.city === 'Mumbai', `${poNewAfter.approvalStatus} ${JSON.stringify(poNewAfter.approval?.signingLocation)}`);
const poNewPdf = await fetchPdf((await api(md, 'POST', `/procurement/purchase-orders/${M.po.pendingNew}/pdf`)).body.data.poPdfUrl);
check('…PO PDF prints Location: Mumbai', await pdfHasLocation(poNewPdf, 'Mumbai'));

/* ════════════════════════════ One reading, one signing event ═══════════════════ */
section('A reading belongs to ONE signing event');
const scopeTok = async (scope, pos = PALGHAR) => (await api(md, 'POST', '/approvals/resolve-location', { latitude: pos[0], longitude: pos[1], accuracy: 10, scope })).body.data.token;
await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/remove`, { reason: 'e2e: reuse' });
const otherDoc = await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/sign`, { ...SIGN, locationToken: await scopeTok(`VOUCHER:${M.pv1}`) });
check('a token taken for one document cannot sign another → 400', otherDoc.status === 400 && /signing location/i.test(otherDoc.body?.message || ''), `${otherDoc.status} ${otherDoc.body?.message}`);
const T = await scopeTok(`VOUCHER:${M.pv2}`, MUMBAI);
check('…the right scope signs', (await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/sign`, { ...SIGN, locationToken: T })).status === 200);
await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/remove`, { reason: 'e2e: reuse 2' });
const reuse = await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/sign`, { ...SIGN, locationToken: T });
check('the SAME reading cannot sign the document a second time after the signature was removed → 400', reuse.status === 400, `${reuse.status} ${reuse.body?.message}`);
check('…still unsigned; a fresh reading works', (await api(md, 'GET', `/approvals/VOUCHER/${M.pv2}`)).body.data.status !== 'APPROVED' && (await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/sign`, { ...SIGN, locationToken: await scopeTok(`VOUCHER:${M.pv2}`, PUNE) })).status === 200);
check('the resolve endpoint accepts a scope but no scope is trusted without the HMAC (a hand-built token → 400)', (await api(md, 'POST', `/approvals/VOUCHER/${M.pv2}/replace`, { ...SIGN, reason: 'x', locationToken: `${Buffer.from(JSON.stringify({ u: 'x', z: `VOUCHER:${M.pv2}`, c: 'Goa', e: Date.now() + 1e6 })).toString('base64url')}.aaaa` })).status === 400);

await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed — screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
