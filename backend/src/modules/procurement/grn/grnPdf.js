import PDFDocument from 'pdfkit';
import env from '../../../config/env.js';
import { drawApprovalBlock, approvalBlockH } from '../../approvals/signatureBlock.pdf.js';

/**
 * Goods Receiving & Inspection Report (GRN) PDF.
 *
 * The document is built in three separate steps so the same GRN can later be
 * placed on a shared sheet next to other GRNs:
 *
 *   1. LAYOUT      buildGrnLayout()   - measures every section from its real
 *                                       content and returns a list of blocks
 *                                       ({ h, gap, keep, draw }). Nothing is
 *                                       drawn and no fixed heights or Y
 *                                       positions exist anywhere.
 *   2. MEASURE     measureGrnHeight() - the height the GRN needs, unpaginated.
 *                                       A caller packing several GRNs onto one
 *                                       A4 sheet asks this to see if the next
 *                                       one still fits.
 *   3. RENDER      renderGrnContent() - draws the blocks from a start Y and
 *                                       returns where it ended. It adds a page
 *                                       only when the next block cannot fit,
 *                                       through the caller's `onNewPage`.
 *
 * `buildGrnPdfBuffer` (preview, download, the stored/signed PDF) is the
 * standalone A4 case: one GRN, full-bleed header band, started at the top.
 *
 * Keep-together rules: the header stays with the details cards and the first
 * table row; the LAST table row stays with the invoice/remarks block and the
 * signature block. The signature block therefore never lands alone on a page
 * and is never split.
 */

export const GRN_PAGE = { width: 595.28, height: 841.89 };
/** ~10.6 mm printable margin on every side (inside typical printer margins). */
export const GRN_MARGIN = 30;
const GAP = 10;
/** Measured: the approval block ends this far below its last drawn line. */
const APPROVAL_TRAIL = 16;

const NAVY = '#0b2545';
const BLUE = '#1d4ed8';
const LINE = '#dbe4f3';
const MUTED = '#475a8a';

const BODY = 9;
const SMALL = 8;

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const receiptTypeLabel = (v) => String(v || '').replace(/_/g, ' ');

/** Height of `str` set in `font`/`size` inside `width` (PDFKit never breaks a page while measuring). */
const textH = (doc, str, font, size, width, opts = {}) => {
  doc.font(font).fontSize(size);
  return str ? doc.heightOfString(String(str), { width, ...opts }) : 0;
};
const lineH = (doc, font, size) => doc.font(font).fontSize(size).currentLineHeight();

/**
 * Measure a GRN and return its drawable blocks, in order:
 *   header, details, tableHead, row..., tail (invoice/remarks), approval.
 *
 * `bleed` paints the header band edge to edge across the page (the standalone
 * A4 PDF); otherwise the band is inset to the content box so it can sit
 * anywhere on a shared sheet.
 */
export const buildGrnLayout = (doc, { grn, company = {}, signature = null }, width, { bleed = false } = {}) => {
  const blocks = [];

  // ── Header: company (left) + report title (right) ─────────────────────────
  {
    const padX = bleed ? 0 : 10;
    const innerW = width - padX * 2;
    const leftW = Math.round(innerW * 0.58);
    const titleW = innerW - leftW - 12;
    const padTop = bleed ? 14 : 8;
    const padBottom = 8;
    const nameStr = company.name || env.COMPANY_NAME || '';
    const addrStr = company.address || env.COMPANY_ADDRESS || '';
    const gstStr = company.gstin ? `GSTIN: ${company.gstin}` : '';
    const emailStr = company.email || env.COMPANY_EMAIL || '';
    const TITLE = 'GOODS RECEIVING & INSPECTION REPORT';

    const nameH = textH(doc, nameStr, 'Helvetica-Bold', 16, leftW);
    const addrH = textH(doc, addrStr, 'Helvetica', 8.5, leftW);
    // GSTIN and e-mail share one line when they fit the column, else one line each.
    const infoLines = [];
    const joined = [gstStr, emailStr].filter(Boolean).join('   |   ');
    doc.font('Helvetica').fontSize(8.5);
    if (joined && doc.widthOfString(joined) <= leftW) infoLines.push(joined);
    else infoLines.push(...[gstStr, emailStr].filter(Boolean));
    const infoLineH = lineH(doc, 'Helvetica', 8.5);
    const leftH = nameH + (addrH || infoLines.length ? 3 : 0) + addrH + infoLines.length * infoLineH;
    const titleH = textH(doc, TITLE, 'Helvetica-Bold', 14, titleW, { align: 'right' });
    const contentH = Math.max(leftH, titleH);

    blocks.push({
      kind: 'header', gap: 0, h: padTop + contentH + padBottom,
      draw: (x, y, page) => {
        const h = padTop + contentH + padBottom;
        if (bleed) doc.rect(0, y, page.width, h).fill(NAVY);
        else doc.rect(x, y, width, h).fill(NAVY);
        const tx = x + padX;
        let ty = y + padTop;
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(nameStr, tx, ty, { width: leftW });
        ty += nameH + 3;
        doc.font('Helvetica').fontSize(8.5).fillColor('#cdd9f0');
        if (addrStr) { doc.text(addrStr, tx, ty, { width: leftW }); ty += addrH; }
        infoLines.forEach((s) => { doc.text(s, tx, ty, { width: leftW }); ty += infoLineH; });
        doc.font('Helvetica-Bold').fontSize(14).fillColor('#ffffff')
          .text(TITLE, tx + leftW + 12, y + padTop + (contentH - titleH) / 2, { width: titleW, align: 'right' });
      },
    });
  }

  // ── GRN details | Supplier cards (one height, set by the taller column) ───
  {
    const half = (width - 14) / 2;
    const pad = 6;
    const innerX = 10;
    const innerW = half - innerX * 2;
    const poNoLabel = grn.isWithoutPo
      ? 'Without PO'
      : ((grn.poNumbers?.length ? grn.poNumbers : [grn.poNumber]).filter(Boolean).join(', ') || '—');

    const L = [
      { s: 'GRN DETAILS', font: 'Helvetica-Bold', size: 8, color: BLUE },
      { s: grn.grnNumber || '', font: 'Helvetica-Bold', size: 11, color: NAVY },
      { s: `Date: ${fmtDate(grn.grnDate)}`, font: 'Helvetica', size: BODY, color: NAVY },
      { s: `PO No: ${poNoLabel}`, font: 'Helvetica', size: BODY, color: NAVY },
      { s: `Challan No: ${grn.challanNumber || '—'}`, font: 'Helvetica', size: BODY, color: NAVY },
    ].map((r) => ({ ...r, h: textH(doc, r.s, r.font, r.size, innerW) || lineH(doc, r.font, r.size) }));

    const sLabelW = 42;
    const vAddr = grn.vendorAddress || '—';
    const R = [
      { s: 'SUPPLIER', font: 'Helvetica-Bold', size: 8, color: BLUE },
      { s: grn.vendorName || '—', font: 'Helvetica-Bold', size: 10.5, color: NAVY },
      { label: 'GST', s: grn.vendorGST || '—', font: 'Helvetica', size: BODY, color: NAVY },
      { label: 'Address', s: vAddr, font: 'Helvetica', size: BODY, color: NAVY },
    ].map((r) => ({ ...r, h: textH(doc, r.s, r.font, r.size, r.label ? innerW - sLabelW : innerW) || lineH(doc, r.font, r.size) }));

    const LG = 2.5; // gap between lines inside a card
    const colH = (rows) => rows.reduce((s, r) => s + r.h, 0) + LG * (rows.length - 1);
    const cardH = Math.max(colH(L), colH(R)) + pad * 2;

    blocks.push({
      kind: 'details', gap: GAP, h: cardH,
      draw: (x, y) => {
        doc.lineWidth(0.7).roundedRect(x, y, half, cardH, 5).stroke(LINE);
        doc.roundedRect(x + half + 14, y, half, cardH, 5).stroke(LINE);
        let ly = y + pad;
        L.forEach((r) => {
          doc.font(r.font).fontSize(r.size).fillColor(r.color).text(r.s, x + innerX, ly, { width: innerW });
          ly += r.h + LG;
        });
        const rx = x + half + 14 + innerX;
        let ry = y + pad;
        R.forEach((r) => {
          if (r.label) {
            doc.font('Helvetica').fontSize(r.size).fillColor(MUTED).text(r.label, rx, ry, { width: sLabelW });
            doc.fillColor(r.color).text(r.s, rx + sLabelW, ry, { width: innerW - sLabelW });
          } else {
            doc.font(r.font).fontSize(r.size).fillColor(r.color).text(r.s, rx, ry, { width: innerW });
          }
          ry += r.h + LG;
        });
      },
    });
  }

  // ── Material receipt table ────────────────────────────────────────────────
  // Each line's own Material Receipt Type; a line saved before the type moved
  // off the header reads the header's value.
  const lineType = (it) => it.howItemReceived || grn.howItemReceived || '';
  const fixed = { sr: 26, receipt: 118, invoice: 68, received: 76, unit: 50 };
  const nameW = Math.max(120, width - Object.values(fixed).reduce((a, b) => a + b, 0));
  const cols = [
    { key: 'sr', label: 'SR', w: fixed.sr, align: 'center' },
    { key: 'name', label: 'DESCRIPTION OF GOODS', w: nameW, align: 'left' },
    // Wide enough for the longest label (FULL MATERIAL RECEIVED) on one line.
    { key: 'receipt', label: 'RECEIPT TYPE', w: fixed.receipt, align: 'left' },
    { key: 'invoice', label: 'INVOICE QTY', w: fixed.invoice, align: 'right' },
    { key: 'received', label: 'RECEIVED QTY', w: fixed.received, align: 'right' },
    { key: 'unit', label: 'UNIT', w: width - nameW - fixed.sr - fixed.receipt - fixed.invoice - fixed.received, align: 'center' },
  ];
  const tableW = cols.reduce((s, c) => s + c.w, 0);
  const nameCol = cols.find((c) => c.key === 'name');
  const receiptCol = cols.find((c) => c.key === 'receipt');

  const headH = Math.max(...cols.map((c) => textH(doc, c.label, 'Helvetica-Bold', SMALL, c.w - 8))) + 7;
  const drawHead = (x, y) => {
    doc.rect(x, y, tableW, headH).fill(NAVY);
    let cx = x;
    doc.font('Helvetica-Bold').fontSize(SMALL).fillColor('#ffffff');
    cols.forEach((c) => { doc.text(c.label, cx + 4, y + 3.5, { width: c.w - 8, align: c.align }); cx += c.w; });
  };
  blocks.push({ kind: 'head', gap: GAP, h: headH, draw: (x, y) => drawHead(x, y) });

  const PADY = 4;
  const cellLineH = lineH(doc, 'Helvetica', BODY);
  // A multi-PO GRN shows each line's own PO number — a single-PO (or W/O PO)
  // GRN's layout is completely unaffected (nothing extra is ever drawn).
  const isMultiPo = !grn.isWithoutPo && (grn.poNumbers?.length || 0) > 1;
  (grn.items || []).forEach((it, i) => {
    const itemName = it.itemName || '';
    const subParts = [];
    if (isMultiPo && it.poNumber) subParts.push(`PO: ${it.poNumber}`);
    if (it.batchNo) subParts.push(`Batch: ${it.batchNo}`);
    const subStr = subParts.join('  ·  ');
    const nameH = textH(doc, itemName, 'Helvetica', BODY, nameCol.w - 8);
    const subH = subStr ? textH(doc, subStr, 'Helvetica', 7, nameCol.w - 12) + 1 : 0;
    const receiptStr = receiptTypeLabel(lineType(it)) || '—';
    const receiptH = textH(doc, receiptStr, 'Helvetica', SMALL, receiptCol.w - 8);
    const rowH = Math.max(nameH + subH, receiptH, cellLineH) + PADY * 2;
    const cells = {
      sr: String(i + 1), invoice: String(it.invoiceQty || 0), received: String(it.receivedQty || 0), unit: it.unit || 'Pcs',
    };

    blocks.push({
      kind: 'row', gap: 0, h: rowH,
      draw: (x, y) => {
        if (i % 2 === 1) doc.rect(x, y, tableW, rowH).fill('#f8fafc');
        let cx = x;
        cols.forEach((c) => {
          if (c.key === 'name') {
            doc.font('Helvetica').fontSize(BODY).fillColor(NAVY).text(itemName, cx + 4, y + PADY, { width: c.w - 8 });
            if (subStr) doc.font('Helvetica').fontSize(7).fillColor('#64748b').text(subStr, cx + 8, y + PADY + nameH + 1, { width: c.w - 12 });
          } else if (c.key === 'receipt') {
            doc.font('Helvetica').fontSize(SMALL).fillColor(NAVY).text(receiptStr, cx + 4, y + PADY, { width: c.w - 8 });
          } else {
            doc.font('Helvetica').fontSize(BODY).fillColor(NAVY)
              .text(cells[c.key], cx + 4, y + PADY, { width: c.w - 8, align: c.align, ellipsis: true });
          }
          cx += c.w;
        });
        doc.moveTo(x, y + rowH).lineTo(x + tableW, y + rowH).lineWidth(0.5).strokeColor(LINE).stroke();
      },
    });
  });

  // ── Invoice information + remarks / prepared by (content-height) ──────────
  {
    // The Step 1.10 Yes / No when it was recorded; a GRN saved before it keeps the old reading (an invoice number was typed).
    const invoiceReceived = (typeof grn.invoiceReceived === 'boolean' ? grn.invoiceReceived : Boolean(grn.invoiceNumber)) ? 'Yes' : 'No';
    const allTypes = [...new Set((grn.items || []).map(lineType).filter(Boolean))];
    const typeSummary = allTypes.length > 1 ? 'Per item (see table)' : receiptTypeLabel(allTypes[0] || grn.howItemReceived);
    // Three cells on one line; each wraps inside its own width if it has to.
    const c1W = 128;
    const c2W = Math.round((width - c1W) * 0.42);
    const c3W = width - c1W - c2W;
    const info = [
      { s: `Invoice Received: ${invoiceReceived}`, font: 'Helvetica-Bold', w: c1W - 8 },
      { s: `Invoice No: ${grn.invoiceNumber || '—'}`, font: 'Helvetica', w: c2W - 8 },
      { s: `Material Receipt Type: ${typeSummary}`, font: 'Helvetica', w: c3W },
    ].map((c) => ({ ...c, h: textH(doc, c.s, c.font, BODY, c.w) }));
    const infoH = Math.max(...info.map((c) => c.h));

    const remarksStr = grn.remarks || '—';
    const preparedStr = `Prepared By: ${grn.preparedBy || grn.receivedBy || '—'}`;
    const prepW = 170;
    const labelW = (doc.font('Helvetica-Bold').fontSize(BODY), doc.widthOfString('Remarks:')) + 5;
    const remW = width - prepW - 12 - labelW;
    const remH = textH(doc, remarksStr, 'Helvetica', BODY, remW);
    const prepH = textH(doc, preparedStr, 'Helvetica', BODY, prepW, { align: 'right' });
    const labelH = lineH(doc, 'Helvetica-Bold', BODY);
    const remRowH = Math.max(remH, prepH, labelH);

    const h = infoH + 4 + remRowH;
    blocks.push({
      kind: 'tail', gap: GAP, h,
      draw: (x, y) => {
        const xs = [x, x + c1W, x + c1W + c2W];
        info.forEach((c, k) => doc.font(c.font).fontSize(BODY).fillColor(NAVY).text(c.s, xs[k], y, { width: c.w }));
        const ry = y + infoH + 4;
        doc.font('Helvetica-Bold').fontSize(BODY).fillColor(NAVY).text('Remarks:', x, ry, { lineBreak: false });
        doc.font('Helvetica').fontSize(BODY).text(remarksStr, x + labelW, ry, { width: remW });
        doc.font('Helvetica').fontSize(BODY).text(preparedStr, x + width - prepW, ry, { width: prepW, align: 'right' });
      },
    });
  }

  // ── MD authorisation: stamp + signature + signing location ────────────────
  // Always drawn so the unsigned PDF shows exactly where the stamp and
  // signature will land; nothing is signed or stamped until the MD approves.
  blocks.push({
    // `trail`: empty space the shared block reserves under its last visible line
    // ("Authorized Signatory" / "Location:"). Real, but not ink - the page height
    // is taken from the visible end so the PDF does not carry it as blank paper.
    kind: 'approval', gap: GAP, h: approvalBlockH(signature), trail: APPROVAL_TRAIL,
    draw: (x, y) => drawApprovalBlock(doc, {
      x, y, w: width, company, sig: signature || null,
      band: signature?.stampBand || 'MD APPROVED', pendingText: 'Signature applied on MD approval',
    }),
  });

  // Keep-together groups (see the module header).
  blocks[0].keep = Math.min(3, blocks.length - 1);            // header + details + table head + first row
  blocks[2].keep = Math.min(1, blocks.length - 3);            // table head + first row
  const lastRow = blocks.map((b) => b.kind).lastIndexOf('row');
  if (lastRow > 0) blocks[lastRow].keep = blocks.length - 1 - lastRow; // last row + tail + approval
  blocks[blocks.length - 2].keep = 1;                          // tail + approval
  const firstRow = blocks.findIndex((b) => b.kind === 'row');
  blocks.forEach((b) => { b.keep = b.keep || 0; });
  return { blocks, drawHead: (x, y) => drawHead(x, y), headH, firstRow, continuedLabel: grn.grnNumber || 'GRN' };
};

/**
 * The height this GRN needs on one uninterrupted stretch (the table header
 * counted once, nothing paginated). A caller that wants to put several GRNs on
 * one sheet adds a GRN only while `y + measureGrnHeight(...) <= pageBottom`.
 */
export const measureGrnHeight = (doc, data, width, opts = {}) => {
  const { blocks } = opts.layout || buildGrnLayout(doc, data, width, { bleed: !!opts.bleed });
  return blocks.reduce((s, b, i) => s + (i === 0 ? 0 : b.gap) + b.h, 0);
};

/**
 * Draw the GRN from `startY`; returns { endY, height, pages }.
 *
 * Sections are placed from the real end of the previous one. A new page is
 * requested from `opts.onNewPage()` (it must return the new top Y) only when the
 * next block - together with the blocks it has to be kept with - does not fit
 * above `opts.pageBottom`. On a continuation page the GRN number and the table
 * header are repeated above the rows.
 *
 * opts: { x, bleed, pageBottom, pageTop, onNewPage, layout }
 */
export const renderGrnContent = (doc, data, startY, width, opts = {}) => {
  const {
    x = GRN_MARGIN,
    bleed = false,
    pageBottom = GRN_PAGE.height - GRN_MARGIN,
    pageTop = bleed ? 0 : GRN_MARGIN,
    onNewPage = () => { doc.addPage(); return GRN_MARGIN; },
  } = opts;
  const layout = opts.layout || buildGrnLayout(doc, data, width, { bleed });
  const { blocks } = layout;
  const page = { width: doc.page.width, height: doc.page.height };

  // Text is positioned explicitly and every block is checked against
  // `pageBottom` first, so PDFKit's own flow-onto-a-new-page must never trigger.
  const ownBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;

  let y = startY;
  let pages = 1;
  let fresh = startY <= pageTop; // nothing drawn on this page yet and we are at its top
  let tableOpen = false;

  blocks.forEach((b, i) => {
    let need = (fresh ? 0 : b.gap) + b.h;
    for (let k = 1; k <= b.keep; k += 1) need += blocks[i + k].gap + blocks[i + k].h;

    if (!fresh && y + need > pageBottom) {
      doc.page.margins.bottom = ownBottom;
      y = onNewPage();
      doc.page.margins.bottom = 0;
      pages += 1;
      fresh = true;
      if (i > 0) {
        doc.font('Helvetica-Bold').fontSize(BODY).fillColor(NAVY)
          .text(`${layout.continuedLabel} (continued)`, x, y, { width, lineBreak: false });
        y += lineH(doc, 'Helvetica-Bold', BODY) + 6;
        if (tableOpen && b.kind === 'row') { layout.drawHead(x, y); y += layout.headH; }
      }
    } else if (!fresh) {
      y += b.gap;
    }
    b.draw(x, y, page);
    if (b.kind === 'head') tableOpen = true;
    if (b.kind === 'tail') tableOpen = false;
    y += b.h;
    fresh = false;
  });

  doc.page.margins.bottom = ownBottom;
  // `endY` is the reserved end (what the next GRN on a shared sheet starts below);
  // `visibleEndY` is where the last visible element stops.
  const trail = blocks.length ? (blocks[blocks.length - 1].trail || 0) : 0;
  return { endY: y, visibleEndY: y - trail, height: y - startY, pages };
};

/** Clear space left under the last element of the (last) page. */
export const GRN_BOTTOM_PAD = 20;

/**
 * Where the content of a standalone GRN ends: how many A4-wide pages it needs
 * and the Y at which the LAST page's last visible element stops. A dry run on a scratch
 * document - pagination is deterministic, so the real run lands identically.
 */
export const planGrnPages = (data, width = GRN_PAGE.width - GRN_MARGIN * 2) => {
  const dry = new PDFDocument({ size: 'A4', margin: 0 });
  dry.on('data', () => {});
  const r = renderGrnContent(dry, data, 0, width, {
    x: GRN_MARGIN, bleed: true, onNewPage: () => { dry.addPage(); return GRN_MARGIN; },
  });
  dry.end();
  return { pages: r.pages, endY: r.endY, visibleEndY: r.visibleEndY };
};

/**
 * Standalone GRN PDF - preview, download and the stored / MD-signed copy.
 * `signature` is the approval engine's signature object (null = unsigned).
 *
 * The page is A4 WIDE; its height follows the content. A GRN that fits one
 * A4 page gets a page exactly as tall as its content plus GRN_BOTTOM_PAD.
 * A longer GRN keeps full A4 pages and only the LAST page is cut to its own
 * content, so a table continuing onto a second page does not leave a
 * half-empty sheet either. `opts.fitToContent = false` gives plain A4 pages.
 */
export const buildGrnPdfBuffer = (grn, company = {}, signature = null, opts = {}) => new Promise((resolve, reject) => {
  try {
    const { fitToContent = true } = opts;
    const data = { grn, company, signature };
    const width = GRN_PAGE.width - GRN_MARGIN * 2;
    const plan = fitToContent ? planGrnPages(data, width) : null;
    const sizeOf = (pageNo) => (plan && pageNo === plan.pages
      ? [GRN_PAGE.width, Math.min(GRN_PAGE.height, Math.ceil((plan.visibleEndY + GRN_BOTTOM_PAD) * 100) / 100)]
      : 'A4');

    // margin 0: every position is explicit and checked against the page bottom
    // by renderGrnContent, so PDFKit never opens a page of its own.
    const doc = new PDFDocument({ size: sizeOf(1), margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    let pageNo = 1;
    renderGrnContent(doc, data, 0, width, {
      x: GRN_MARGIN,
      bleed: true,
      onNewPage: () => { pageNo += 1; doc.addPage({ size: sizeOf(pageNo), margin: 0 }); return GRN_MARGIN; },
    });
    doc.end();
  } catch (err) { reject(err); }
});
