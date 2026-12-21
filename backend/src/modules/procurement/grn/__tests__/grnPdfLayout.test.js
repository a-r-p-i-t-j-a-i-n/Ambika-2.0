/**
 * GRN PDF layout - content-height rendering, pagination and the reusable
 * measure / render split (grnPdf.js).
 *
 * Pure / DB-less. The PDF is inspected structurally: the page count from the
 * page tree, and the text runs of each page's content stream.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import PDFDocument from 'pdfkit';

import {
  buildGrnPdfBuffer, planGrnPages, GRN_BOTTOM_PAD, buildGrnLayout, measureGrnHeight, renderGrnContent, GRN_PAGE, GRN_MARGIN,
} from '../grnPdf.js';
import { buildGrnPdfBuffer as reExported } from '../grn.service.js';

const W = GRN_PAGE.width - GRN_MARGIN * 2;
const BOTTOM = GRN_PAGE.height - GRN_MARGIN;
const HALF_A4 = GRN_PAGE.height / 2;

const COMPANY = { name: 'M/s AMBIKA GLOBAL', address: 'Plot 14, MIDC, Boisar, Palghar - 401506', gstin: '27AAAFA1234C1Z5', email: 'p@ambika.in' };
const SIGNED = (location) => ({
  signedByName: 'Pranav Ambika', designation: 'Managing Director', signedAt: new Date('2026-12-11'),
  stamp: { generated: true }, ...(location ? { location } : {}),
});
const line = (n, over = {}) => ({
  itemName: `Aluminium Circle ${n + 1}mm`, invoiceQty: 10 + n, receivedQty: 10 + n, unit: 'Kgs', howItemReceived: 'FULL_MATERIAL_RECEIVED', ...over,
});
const grn = (k = 1, over = {}) => ({
  grnNumber: 'AGL/GRN-001/26-27', grnDate: new Date('2026-12-10'), poNumber: 'PO-45', poNumbers: ['PO-45'], challanNumber: 'CH-1',
  vendorName: 'Shree Metals', vendorGST: '27AABCS9999K1Z2', vendorAddress: 'Gala 5, Vasai East, Palghar', invoiceNumber: 'INV-9',
  remarks: 'Received in good condition.', preparedBy: 'Rahul', items: Array.from({ length: k }, (_, i) => line(i)), ...over,
});

/** Text runs of each page of a pdfkit PDF (one content stream per page). */
const pagesText = (buf) => {
  const pages = [];
  const raw = buf.toString('latin1');
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(raw))) {
    let s;
    try { s = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { continue; }
    const runs = [...s.matchAll(/\[([^\]]*)\]\s*TJ/g)]
      .map((tj) => [...tj[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join(''));
    if (runs.length) pages.push(runs);
  }
  return pages;
};
const pageCount = (buf) => (buf.toString('latin1').match(/\/Type \/Page(?!s)/g) || []).length;
const scratch = () => new PDFDocument({ size: 'A4', margin: 0 });

test('the service still exports buildGrnPdfBuffer (preview, download and approval engine keep one entry point)', () => {
  assert.equal(reExported, buildGrnPdfBuffer);
});

test('one-item GRN: single page, signed and with a signing location it fits in half an A4 sheet', async () => {
  const data = { grn: grn(1), company: COMPANY, signature: SIGNED('Palghar') };
  const buf = await buildGrnPdfBuffer(data.grn, COMPANY, data.signature);
  assert.equal(pageCount(buf), 1);
  const h = measureGrnHeight(scratch(), data, W, { bleed: true });
  assert.ok(h < HALF_A4, `height ${h.toFixed(1)}pt should be under half an A4 sheet (${HALF_A4.toFixed(1)}pt)`);
  // The unsigned draft is the same size or smaller (no location line).
  const draft = measureGrnHeight(scratch(), { grn: grn(1), company: COMPANY, signature: null }, W, { bleed: true });
  assert.ok(draft <= h);
});

test('every business field is still printed', async () => {
  const text = pagesText(await buildGrnPdfBuffer(
    grn(2, { vendorAddress: 'Gala 5, Vasai East' }), COMPANY, SIGNED('Palghar'),
  )).flat().join(' | ');
  [
    'M/s AMBIKA GLOBAL', 'Plot 14, MIDC', 'GSTIN: 27AAAFA1234C1Z5', 'p@ambika.in', 'GOODS RECEIVING &', 'INSPECTION REPORT', // the title wraps onto two lines
    'AGL/GRN-001/26-27', 'Date: 10 Dec 2026', 'PO No: PO-45', 'Challan No: CH-1', 'Shree Metals', '27AABCS9999K1Z2', 'Gala 5, Vasai East',
    'DESCRIPTION OF GOODS', 'RECEIPT TYPE', 'INVOICE QTY', 'RECEIVED QTY', 'UNIT', 'Aluminium Circle 1mm', 'FULL MATERIAL RECEIVED',
    'Invoice Received: Yes', 'Invoice No: INV-9', 'Material Receipt Type: FULL MATERIAL RECEIVED', 'Remarks:', 'Received in good condition.',
    'Prepared By: Rahul', 'AUTHORIZATION STAMP', 'Authorized Signatory', 'Location: Palghar',
  ].forEach((s) => assert.ok(text.includes(s), `missing "${s}"`));
});

test('empty remarks and no signing location reserve no extra space', () => {
  const base = measureGrnHeight(scratch(), { grn: grn(1), company: COMPANY, signature: SIGNED() }, W, { bleed: true });
  const empty = measureGrnHeight(scratch(), { grn: grn(1, { remarks: '' }), company: COMPANY, signature: SIGNED() }, W, { bleed: true });
  const withLoc = measureGrnHeight(scratch(), { grn: grn(1), company: COMPANY, signature: SIGNED('Palghar') }, W, { bleed: true });
  assert.equal(empty, base, 'empty remarks still print the "—" line, same height as a one-line remark');
  assert.ok(withLoc > base && withLoc - base < 20, 'the location line adds only its own height');
});

test('long item descriptions, a long supplier address and long remarks grow the sections, not the page count', async () => {
  const long = 'Aluminium alloy circle 3003 H14, 2.5mm x 300mm, mill finish, PE interleaved, edges deburred, wooden pallet, batch certificate attached. '.repeat(2);
  const g = grn(2, {
    items: [line(0, { itemName: long }), line(1, { itemName: long, batchNo: 'B-77' })],
    vendorAddress: 'Unit 301 to 306, 3rd Floor, Building B-2, Lodha Supremus, Road No. 22, Wagle Estate, Thane West, Maharashtra - 400604, India',
    remarks: 'Three bundles showed scratches and one pallet had a damaged wrapper. '.repeat(6),
  });
  const buf = await buildGrnPdfBuffer(g, COMPANY, SIGNED('Pune'));
  assert.equal(pageCount(buf), 1);
  const text = pagesText(buf).flat().join(' ');
  assert.ok(text.includes('Batch: B-77'));
  assert.ok(text.includes('400604, India'), 'the address is wrapped, not clipped');
});

test('page count follows the content: no blank page, no signature-only page, nothing past the bottom margin', async () => {
  for (let k = 1; k <= 45; k += 1) {
    const data = { grn: grn(k, { remarks: k % 3 ? 'ok' : 'long remark text '.repeat(40) }), company: COMPANY, signature: SIGNED('Palghar') };
    const buf = await buildGrnPdfBuffer(data.grn, COMPANY, data.signature);
    const pages = pagesText(buf);
    assert.equal(pageCount(buf), pages.length, `${k} items: a page without any text`);
    // The signature block is drawn once, on the last page, together with table rows.
    pages.forEach((runs, p) => {
      const signs = runs.filter((r) => r === 'Authorized Signatory').length;
      assert.equal(signs, p === pages.length - 1 ? 1 : 0, `${k} items: signature block on page ${p + 1}/${pages.length}`);
    });
    const last = pages[pages.length - 1];
    assert.ok(last.some((r) => /^Aluminium Circle \d+mm$/.test(r)), `${k} items: the signature page must carry at least the last item row`);
    // Page count is exactly what the renderer reports.
    const dry = scratch();
    const r = renderGrnContent(dry, data, 0, W, { x: GRN_MARGIN, bleed: true });
    assert.equal(r.pages, pages.length);
    assert.ok(r.endY <= BOTTOM + 0.01, `${k} items: ended at ${r.endY} past the bottom margin ${BOTTOM}`);
    dry.end();
  }
});

test('a GRN up to 15 items stays on one page (it was 12 before the compact layout)', async () => {
  assert.equal(pageCount(await buildGrnPdfBuffer(grn(15), COMPANY, SIGNED('Palghar'))), 1);
  assert.equal(pageCount(await buildGrnPdfBuffer(grn(15), COMPANY, null)), 1);
});

test('multi-page GRN repeats the table header and names the GRN on every continuation page', async () => {
  const pages = pagesText(await buildGrnPdfBuffer(grn(40), COMPANY, null));
  assert.ok(pages.length >= 2);
  pages.slice(1).forEach((runs) => {
    assert.ok(runs.includes('AGL/GRN-001/26-27 (continued)'));
    assert.ok(runs.includes('DESCRIPTION OF GOODS'));
  });
  const rows = pages.flat().filter((r) => /^Aluminium Circle \d+mm$/.test(r));
  assert.equal(rows.length, 40, 'every row printed exactly once');
});

test('measure and render agree: renderGrnContent consumes exactly measureGrnHeight', () => {
  for (const k of [1, 3, 10]) {
    for (const bleed of [true, false]) {
      const data = { grn: grn(k), company: COMPANY, signature: SIGNED('Palghar') };
      const doc = scratch();
      const h = measureGrnHeight(doc, data, W, { bleed });
      const r = renderGrnContent(doc, data, bleed ? 0 : GRN_MARGIN, W, { x: GRN_MARGIN, bleed });
      assert.equal(r.pages, 1);
      assert.ok(Math.abs(r.height - h) < 0.01, `${k} items bleed=${bleed}: measured ${h} vs rendered ${r.height}`);
      doc.end();
    }
  }
});

test('future multi-GRN sheets: GRNs are placed one under another while they fit, the next starts a new page', () => {
  // The packing loop a bulk-print feature would use, built only from the public pieces.
  const SEP = 12; const TOP = GRN_MARGIN; const LIMIT = BOTTOM; // the standard 10.6 mm safe margins
  const doc = scratch();
  const placed = [];
  let y = TOP;
  let sheet = 1;
  [grn(1), grn(2), grn(5)].forEach((g, i) => {
    const data = { grn: { ...g, grnNumber: `GRN-${i + 1}` }, company: COMPANY, signature: SIGNED('Palghar') };
    const layout = buildGrnLayout(doc, data, W, { bleed: false });
    const h = measureGrnHeight(doc, data, W, { layout });
    if (i > 0) {
      if (y + SEP + h <= LIMIT) y += SEP; else { doc.addPage(); sheet += 1; y = TOP; }
    }
    const r = renderGrnContent(doc, data, y, W, { x: GRN_MARGIN, layout, pageBottom: LIMIT, pageTop: TOP, onNewPage: () => { doc.addPage(); sheet += 1; return TOP; } });
    placed.push({ sheet, y0: y, endY: r.endY, pages: r.pages });
    y = r.endY;
  });
  doc.end();
  assert.deepEqual(placed.map((p) => p.sheet), [1, 1, 2], 'GRN 1 + GRN 2 share sheet 1; GRN 3 does not fit and starts sheet 2');
  assert.ok(placed.every((p) => p.pages === 1 && p.endY <= LIMIT + 0.01));
  assert.ok(placed[1].y0 > placed[0].endY, 'the second GRN starts below the end of the first');
});

test('two compact signed GRNs (with signing location) fit one A4 sheet inside the 10.6 mm margins, even with wrapped item names', () => {
  const wrapped = (n) => line(n, { itemName: 'Aluminium Circle 1100 O Temper, thickness 1.5mm, diameter 300mm, mill finish' });
  const a = { grn: grn(1, { items: [wrapped(0)] }), company: COMPANY, signature: SIGNED('Palghar') };
  const b = { grn: grn(2, { items: [wrapped(0), wrapped(1)] }), company: COMPANY, signature: SIGNED('Palghar') };
  const doc = scratch();
  const ha = measureGrnHeight(doc, a, W, { bleed: false });
  const hb = measureGrnHeight(doc, b, W, { bleed: false });
  const SEP = 12;
  assert.ok(GRN_MARGIN + ha + SEP + hb <= BOTTOM, `${(GRN_MARGIN + ha + SEP + hb).toFixed(1)}pt needed, ${BOTTOM.toFixed(1)}pt available`);
  doc.end();
});

test('signed and unsigned PDFs share one footprint: approving never moves or resizes anything (location line aside)', () => {
  const m = (sig) => measureGrnHeight(scratch(), { grn: grn(2), company: COMPANY, signature: sig }, W, { bleed: true });
  assert.equal(m(null), m(SIGNED()), 'placeholder block == signed block');
});

test('a GRN that does not fit the remaining sheet space is never split across a sheet change by accident', () => {
  const doc = scratch();
  const data = { grn: grn(3), company: COMPANY, signature: null };
  // Start low on the page: header+details+first row (keep group) cannot fit -> a page is requested first.
  let asked = 0;
  const r = renderGrnContent(doc, data, 700, W, { x: GRN_MARGIN, onNewPage: () => { asked += 1; doc.addPage(); return GRN_MARGIN; } });
  assert.ok(asked >= 1);
  assert.equal(r.pages, asked + 1);
  doc.end();
});

// ── Page size follows the content ──────────────────────────────────────────
const mediaBoxes = (buf) => [...buf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => ({ w: Number(m[1]), h: Number(m[2]) }));

test('page height: a one-page GRN is A4 wide and exactly as tall as its content + bottom pad', async () => {
  for (const sig of [null, SIGNED(), SIGNED('Palghar')]) {
    for (const k of [1, 2, 5, 12]) {
      const data = { grn: grn(k), company: COMPANY, signature: sig };
      const boxes = mediaBoxes(await buildGrnPdfBuffer(data.grn, COMPANY, sig));
      assert.equal(boxes.length, 1);
      assert.equal(boxes[0].w, 595.28, 'A4 width');
      const plan = planGrnPages(data);
      assert.ok(Math.abs(boxes[0].h - (plan.visibleEndY + GRN_BOTTOM_PAD)) < 0.02, `${k} items: page ${boxes[0].h} vs visible end ${plan.visibleEndY} + ${GRN_BOTTOM_PAD}`);
      assert.ok(boxes[0].h > plan.visibleEndY + 15 && boxes[0].h <= plan.endY + GRN_BOTTOM_PAD, 'ends 15-20pt below the last visible element');
      assert.ok(boxes[0].h < GRN_PAGE.height);
    }
  }
});

test('page height: a signing location makes the page taller by exactly its line, nothing is cropped', async () => {
  const h = async (sig) => mediaBoxes(await buildGrnPdfBuffer(grn(1), COMPANY, sig))[0].h;
  const d = (await h(SIGNED('Palghar'))) - (await h(SIGNED()));
  assert.ok(d > 12 && d < 14, `location line adds ${d}pt`);
});

test('page height: multi-page GRN keeps full A4 pages and trims only the last one', async () => {
  for (const k of [20, 32, 45]) {
    const g = grn(k);
    const boxes = mediaBoxes(await buildGrnPdfBuffer(g, COMPANY, SIGNED('Palghar')));
    const plan = planGrnPages({ grn: g, company: COMPANY, signature: SIGNED('Palghar') });
    assert.equal(boxes.length, plan.pages);
    boxes.slice(0, -1).forEach((b) => assert.deepEqual(b, { w: 595.28, h: 841.89 }));
    const last = boxes[boxes.length - 1];
    assert.equal(last.w, 595.28);
    assert.ok(last.h >= plan.visibleEndY + GRN_BOTTOM_PAD - 0.02 && last.h <= GRN_PAGE.height, `${k} items: last page ${last.h}, content ends ${plan.visibleEndY}`);
  }
});

test('page height: fitToContent=false still produces plain A4 pages', async () => {
  const boxes = mediaBoxes(await buildGrnPdfBuffer(grn(1), COMPANY, null, { fitToContent: false }));
  assert.deepEqual(boxes, [{ w: 595.28, h: 841.89 }]);
});
