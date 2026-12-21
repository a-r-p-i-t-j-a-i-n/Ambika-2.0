/**
 * Purchase Order PDF — AGL design spec v1.0 (services/aglPdfTheme.js):
 *
 *   header · gold strip · "PURCHASE ORDER" title bar
 *   SUPPLIER (name, address, contact, e-mail, PAN, GST) | ORDER DETAILS
 *   items table (OTHER: Sr · Description · Qty · Unit · Rate · Taxable · Tax % ·
 *                Tax Amt · Amount;  JSL: grade / width / finish + discounts)
 *   navy TOTAL row · amount in words · Terms & Conditions · revision log
 *   supplier acceptance | For <Company> — stamp + digital authorisation
 *   footer bar
 *
 * Nothing is signed or stamped until an approver actually signs the PO
 * (poSigning.js poCarriesSignature — approved by the system while it was created
 * / sent does not count): until then the signatory block prints dashed
 * placeholders of the same size, so signing never moves anything else on the page. The images are the versions captured
 * at approval (resolvePoSignatory in the service), not today's defaults.
 */
import { logger } from '../../../utils/logger.js';
import env from '../../../config/env.js';
import { drawSignatureBox, drawStamp, renderSignatureWithLocation, LOCATION_LINE_H } from '../../approvals/signatureBlock.pdf.js';
import { STAMP_KIND, stampKindFor } from '../../approvals/stampPolicy.js';
import { signingCityOf } from '../../../common/geo/signingLocation.js';
import { poCarriesSignature, poIsApproved, poSigningEvent } from './poSigning.js';
import { resolvePoTerms, pdfSafePoTerms } from './poTerms.js';
import {
  PAGE, PAD_X, CONTENT_BOTTOM, C, F, newAglDocument, drawAglHeader, drawContinuationHeader,
  drawFooterBars, sectionHeader, label, money, hLine, vLine, amt, qtyText, dmy, dMonY,
  amountInWords, erpTag, builtinCheckedStamp,
} from '../../../services/aglPdfTheme.js';

const W = PAGE.w;
const HALF = W / 2;
const TITLE = 'Purchase Order';

/** One line of text cut to `w` with an ellipsis. */
const fit = (doc, s, w) => {
  const str = String(s ?? '');
  if (doc.widthOfString(str) <= w) return str;
  let lo = 0; let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (doc.widthOfString(`${str.slice(0, mid)}…`) <= w) lo = mid; else hi = mid - 1;
  }
  return `${str.slice(0, lo)}…`;
};

// ── Label-over-value cells ──
const CELL_PAD_Y = 5;
const CELL_PAD_X = PAD_X;
const cellHeight = (doc, cell, w) => {
  doc.font(F(doc, cell.big ? 'bold' : 'semibold')).fontSize(cell.big ? 10.5 : 8.6);
  const vh = doc.heightOfString(String(cell.value || '—'), { width: w - CELL_PAD_X * 2 });
  return CELL_PAD_Y + 8 + vh + CELL_PAD_Y + 1;
};
const drawCell = (doc, cell, x, y, w) => {
  label(doc, cell.label, x + CELL_PAD_X, y + CELL_PAD_Y, w - CELL_PAD_X * 2);
  const empty = cell.value == null || cell.value === '';
  if (empty && cell.placeholder) {
    doc.font(F(doc, 'mediumItalic')).fontSize(8).fillColor('#C2BFB8')
      .text(cell.placeholder, x + CELL_PAD_X, y + CELL_PAD_Y + 9, { width: w - CELL_PAD_X * 2 });
    return;
  }
  doc.font(F(doc, cell.big ? 'bold' : 'semibold')).fontSize(cell.big ? 10.5 : 8.6).fillColor(C.navyText)
    .text(empty ? '—' : String(cell.value), x + CELL_PAD_X, y + CELL_PAD_Y + 8, { width: w - CELL_PAD_X * 2 });
};
/** Rows of equal-width cells with #EDEBE5 dividers. Returns the y below the last row. */
const drawGrid = (doc, rows, x, y, w) => {
  for (const row of rows) {
    const cw = w / row.length;
    const h = Math.max(...row.map((c) => cellHeight(doc, c, cw)));
    row.forEach((c, i) => {
      drawCell(doc, c, x + i * cw, y, cw);
      if (i) vLine(doc, x + i * cw, y, y + h);
    });
    hLine(doc, x, x + w, y + h);
    y += h;
  }
  return y;
};

/** SUPPLIER | ORDER DETAILS (spec band 4). Returns the y below it. */
const drawParties = (doc, po, company, y) => {
  const top = y;
  // ── Left: supplier ──
  let ly = sectionHeader(doc, 'Supplier', top, { x: 0, w: HALF });
  const innerW = HALF - PAD_X - CELL_PAD_X;
  doc.font(F(doc, 'bold')).fontSize(11.5).fillColor(C.navyText)
    .text(po.vendorName || '—', PAD_X, ly + 7, { width: innerW });
  ly += 7 + doc.heightOfString(po.vendorName || '—', { width: innerW }) + 2;
  if (po.vendorAddress) {
    doc.font(F(doc, 'regular')).fontSize(7.8).fillColor(C.key)
      .text(po.vendorAddress, PAD_X, ly, { width: innerW, lineGap: 1.5 });
    ly += doc.heightOfString(po.vendorAddress, { width: innerW, lineGap: 1.5 });
  }
  ly += 7;
  hLine(doc, 0, HALF, ly);
  ly = drawGrid(doc, [
    [{ label: 'Contact', value: po.vendorPhone }, { label: 'Email', value: po.vendorEmail }],
    [{ label: 'PAN', value: po.vendorPAN }, { label: 'GST No.', value: po.vendorGST }],
  ], 0, ly, HALF);

  // ── Right: order details ──
  let ry = sectionHeader(doc, 'Order Details', top, { x: HALF, w: HALF });
  const credit = po.creditPeriod ? `${po.creditPeriod} days` : '';
  ry = drawGrid(doc, [
    [{ label: 'PO Number', value: po.poNumber, big: true }, { label: 'Date', value: dmy(po.poDate), big: true }],
    [{ label: 'Expected Delivery', value: dmy(po.expectedDeliveryDate) }, { label: 'Lead Time', value: po.leadTime }],
    [{ label: 'Indent No.', value: (po.indentNumbers?.length ? po.indentNumbers.join(', ') : po.indentNumber) },
      { label: 'Credit Period', value: credit }],
    [{ label: `${String(env.COMPANY_CODE || 'AGL').toUpperCase()} GST No.`, value: company.gstin },
      { label: 'Delivery Terms', value: po.deliveryTerms, placeholder: '— to be filled —' }],
    [{ label: 'Payment Terms', value: po.paymentTerms, placeholder: '— to be filled —' }],
  ], HALF, ry, HALF);

  const bottom = Math.max(ly, ry);
  vLine(doc, HALF, top, bottom);
  hLine(doc, 0, W, bottom);
  return bottom;
};

// ── Items table ──
/** Column x positions from widths; the flex column takes what is left of the page width. */
const layoutCols = (cols) => {
  const fixed = cols.reduce((s, c) => s + (c.w || 0), 0);
  let x = 0;
  return cols.map((c) => {
    const w = c.w || (W - fixed);
    const col = { ...c, x, w };
    x += w;
    return col;
  });
};
/** Text box of a column: the first and last columns carry the page's side padding. */
const inner = (col, i, n) => {
  const left = i === 0 ? PAD_X : 4;
  const right = i === n - 1 ? PAD_X : 4;
  return { x: col.x + left, w: col.w - left - right };
};

const drawTableHead = (doc, cols, y, h) => {
  doc.rect(0, y, W, h).fill(C.lightBlue);
  cols.forEach((c, i) => {
    const b = inner(c, i, cols.length);
    doc.font(F(doc, 'bold')).fontSize(6.8).fillColor(C.blue);
    const th = doc.heightOfString(c.label, { width: b.w, align: c.align });
    doc.text(c.label, b.x, y + (h - th) / 2 + 0.5, { width: b.w, align: c.align });
  });
  hLine(doc, 0, W, y + h, '#B9CFEA', 1.4);
  return y + h + 0.7;
};

/** Draw item rows, breaking pages as needed. `cell(it, col)` → { text, kind }. Returns y. */
const drawRows = (doc, { po, company, cols, headH, rows, rowHeight, drawRow }, y) => {
  y = drawTableHead(doc, cols, y, headH);
  rows.forEach((it, i) => {
    const h = rowHeight(it);
    if (y + h > CONTENT_BOTTOM) {
      doc.addPage();
      y = drawContinuationHeader(doc, company, TITLE, po.poNumber);
      y = drawTableHead(doc, cols, y, headH);
    }
    if (i % 2 === 1) doc.rect(0, y, W, h).fill(C.offWhite);
    drawRow(it, i, y, h);
    hLine(doc, 0, W, y + h);
    y += h;
  });
  return y;
};

/** Right-aligned Barlow number in a column box, vertically centred on the row's first line. */
const numIn = (doc, text, b, y, { size = 10, weight = 'num700', color = C.navyText } = {}) => {
  doc.font(F(doc, weight)).fontSize(size).fillColor(color).text(text, b.x, y, { width: b.w, align: 'right', lineBreak: false });
};

/** Keeps `h` points free below y, else starts a continuation page. Returns the y to draw at. */
const ensure = (doc, po, company, y, h) => {
  if (y + h <= CONTENT_BOTTOM) return y;
  doc.addPage();
  return drawContinuationHeader(doc, company, TITLE, po.poNumber);
};

const drawOtherItems = (doc, po, company, y) => {
  const cols = layoutCols([
    { key: 'sr', label: 'Sr.', w: 34, align: 'left' },
    { key: 'desc', label: 'Description of Goods', align: 'left' },
    { key: 'qty', label: 'Qty', w: 44, align: 'right' },
    { key: 'unit', label: 'Unit', w: 36, align: 'center' },
    { key: 'rate', label: 'Rate (₹)', w: 56, align: 'right' },
    { key: 'taxable', label: 'Taxable Amt', w: 66, align: 'right' },
    { key: 'gst', label: 'Tax %', w: 38, align: 'center' },
    { key: 'tax', label: 'Tax Amt', w: 58, align: 'right' },
    { key: 'total', label: 'Amount (₹)', w: 86, align: 'right' },
  ]);
  const n = cols.length;
  const box = Object.fromEntries(cols.map((c, i) => [c.key, inner(c, i, n)]));
  const sub = (it) => [it.indentItemDisplayNumber ? `Ref: ${it.indentItemDisplayNumber}` : '', it.skuCode ? `SKU: ${it.skuCode}` : '']
    .filter(Boolean).join('  ·  ');
  const rowHeight = (it) => {
    doc.font(F(doc, 'semibold')).fontSize(8.6);
    const nh = doc.heightOfString(it.itemName || '—', { width: box.desc.w });
    return Math.max(24, 8 + nh + (sub(it) ? 10 : 0) + 7);
  };

  y = drawRows(doc, {
    po, company, cols, headH: 18, rows: po.items || [], rowHeight,
    drawRow: (it, i, ry) => {
      const ty = ry + 8;
      doc.font(F(doc, 'medium')).fontSize(8.6).fillColor(C.navyText).text(String(i + 1), box.sr.x, ty, { width: box.sr.w, lineBreak: false });
      doc.font(F(doc, 'semibold')).fontSize(8.6).fillColor(C.navyText).text(it.itemName || '—', box.desc.x, ty - 0.5, { width: box.desc.w });
      const s = sub(it);
      if (s) {
        const nh = doc.heightOfString(it.itemName || '—', { width: box.desc.w });
        doc.font(F(doc, 'regular')).fontSize(6.5).fillColor(C.label)
          .text(fit(doc, s, box.desc.w), box.desc.x, ty + nh + 1, { lineBreak: false });
      }
      numIn(doc, qtyText(it.quantity), box.qty, ty - 1.5, { size: 10.5, weight: 'num700' });
      doc.font(F(doc, 'regular')).fontSize(8.2).fillColor(C.navyText)
        .text(fit(doc, it.unit || 'Pcs', box.unit.w), box.unit.x, ty, { width: box.unit.w, align: 'center', lineBreak: false });
      numIn(doc, amt(it.rate), box.rate, ty - 1.5, { weight: 'num600' });
      numIn(doc, amt(it.taxableAmount), box.taxable, ty - 1.5);
      doc.font(F(doc, 'regular')).fontSize(8.2).fillColor(C.navyText)
        .text(`${Number(it.gstRate || 0)}%`, box.gst.x, ty, { width: box.gst.w, align: 'center', lineBreak: false });
      numIn(doc, amt(it.taxAmount), box.tax, ty - 1.5);
      money(doc, it.totalAmount, box.total.x, ty - 2, box.total.w, { size: 10.5, weight: 'num800' });
    },
  }, y);

  // Navy TOTAL row (spec band 5: #1A2744, white text).
  y = ensure(doc, po, company, y, 26);
  const h = 24;
  doc.rect(0, y, W, h).fill(C.navyText);
  doc.font(F(doc, 'bold')).fontSize(7.4).fillColor(C.white)
    .text('TOTAL AMOUNT', PAD_X, y + 8.5, { characterSpacing: 1.2, lineBreak: false });
  const ty = y + 6;
  money(doc, po.totalTaxableValue, box.taxable.x - 20, ty, box.taxable.w + 20, { size: 11, weight: 'num800', color: C.white });
  money(doc, po.totalGSTAmount, box.tax.x - 20, ty, box.tax.w + 20, { size: 11, weight: 'num800', color: C.white });
  money(doc, po.grandTotal, box.total.x - 10, ty - 0.5, box.total.w + 10, { size: 12, weight: 'num900', color: C.white });
  return { y: y + h, total: po.grandTotal };
};

const drawJslItems = (doc, po, company, y) => {
  const cols = layoutCols([
    { key: 'sr', label: 'Sr.', w: 32, align: 'left' },
    { key: 'grade', label: 'Grade', align: 'left' },
    { key: 'width', label: 'Width', w: 44, align: 'center' },
    { key: 'finish', label: 'Finish', w: 46, align: 'left' },
    { key: 'qty', label: 'Qty', w: 46, align: 'right' },
    { key: 'unit', label: 'Units', w: 36, align: 'center' },
    { key: 'base', label: 'Base Rate', w: 50, align: 'right' },
    { key: 'upfront', label: 'Upfront Disc.', w: 50, align: 'right' },
    { key: 'bonanza', label: 'Bonanza Disc.', w: 50, align: 'right' },
    { key: 'final', label: 'Final Price', w: 50, align: 'right' },
    { key: 'value', label: 'Value (₹)', w: 88, align: 'right' },
  ]);
  const n = cols.length;
  const box = Object.fromEntries(cols.map((c, i) => [c.key, inner(c, i, n)]));
  const gradeOf = (it) => it.grade || it.itemName || '';
  const rowHeight = (it) => {
    doc.font(F(doc, 'semibold')).fontSize(8.6);
    return Math.max(24, 8 + doc.heightOfString(gradeOf(it) || '—', { width: box.grade.w }) + 7);
  };
  y = drawRows(doc, {
    po, company, cols, headH: 24, rows: po.items || [], rowHeight,
    drawRow: (it, i, ry) => {
      const ty = ry + 8;
      const txt = (key, s, { font = 'regular', align = 'left' } = {}) => doc.font(F(doc, font)).fontSize(8.4).fillColor(C.navyText)
        .text(fit(doc, s, box[key].w), box[key].x, ty, { width: box[key].w, align, lineBreak: false });
      txt('sr', String(i + 1), { font: 'medium' });
      doc.font(F(doc, 'semibold')).fontSize(8.6).fillColor(C.navyText).text(gradeOf(it) || '—', box.grade.x, ty - 0.5, { width: box.grade.w });
      txt('width', it.width || '—', { align: 'center' });
      txt('finish', it.finish || '—');
      numIn(doc, qtyText(it.quantity ?? 0), box.qty, ty - 1.5, { size: 10.5 });
      txt('unit', it.unit || 'Kgs', { align: 'center' });
      numIn(doc, amt(it.baseRate), box.base, ty - 1.5, { weight: 'num600' });
      numIn(doc, amt(it.upfrontDiscount), box.upfront, ty - 1.5, { weight: 'num600' });
      numIn(doc, amt(it.bonanzaDiscount), box.bonanza, ty - 1.5, { weight: 'num600' });
      numIn(doc, amt(it.finalPrice), box.final, ty - 1.5);
      money(doc, it.value, box.value.x, ty - 2, box.value.w, { size: 10.5, weight: 'num800' });
    },
  }, y);

  // Navy total row + GST + total amount.
  y = ensure(doc, po, company, y, 24 + 20 + 24 + 2);
  const sumRow = (text, value, { h, fill, color, size, weight }) => {
    doc.rect(0, y, W, h).fill(fill);
    doc.font(F(doc, 'bold')).fontSize(7.4).fillColor(color)
      .text(text, PAD_X, y + (h - 7.4) / 2 - 0.5, { width: W - 150 - PAD_X, align: 'right', characterSpacing: 1.2, lineBreak: false });
    money(doc, value, W - 150, y + (h - size) / 2 - 1.5, 150 - PAD_X, { size, weight, color });
    y += h;
  };
  sumRow('TOTAL TAXABLE VALUE', po.totalTaxableValue, { h: 24, fill: C.navyText, color: C.white, size: 11, weight: 'num800' });
  sumRow('GST @ 18%', po.totalGSTAmount, { h: 20, fill: C.offWhite, color: C.navyText, size: 10.5, weight: 'num700' });
  hLine(doc, 0, W, y);
  sumRow('TOTAL AMOUNT', po.grandTotal, { h: 24, fill: C.blue, color: C.white, size: 12, weight: 'num900' });
  return { y, total: po.grandTotal };
};

const drawAmountInWords = (doc, po, company, y, total) => {
  y = ensure(doc, po, company, y, 24);
  const h = 24;
  doc.rect(0, y, W, h).fill(C.offWhite);
  doc.font(F(doc, 'semibold')).fontSize(6.4);
  const lw = doc.widthOfString('AMOUNT IN WORDS:', { characterSpacing: 0.7 });
  label(doc, 'Amount in words:', PAD_X, y + 9, lw + 4, { size: 6.4 });
  doc.font(F(doc, 'semiboldItalic')).fontSize(9).fillColor(C.navyText)
    .text(fit(doc, amountInWords(total), W - PAD_X * 2 - lw - 10), PAD_X + lw + 8, y + 7, { lineBreak: false });
  hLine(doc, 0, W, y + h);
  return y + h;
};

/** Terms & Conditions — flows paragraph by paragraph onto further pages when long. */
const drawTerms = (doc, po, company, y) => {
  const terms = pdfSafePoTerms(resolvePoTerms(po, company.poTerms));
  const width = W - PAD_X * 2;
  const font = () => doc.font(F(doc, 'regular')).fontSize(8).fillColor('#3D3B36');
  const heading = (text, at) => doc.font(F(doc, 'bold')).fontSize(6.6).fillColor(C.blue)
    .text(text, PAD_X, at, { characterSpacing: 1, lineBreak: false });
  const paragraphs = terms.split('\n').map((p) => p || ' ');
  const hOf = (p) => { font(); return doc.heightOfString(p, { width, lineGap: 2 }) + 1.5; };

  y = ensure(doc, po, company, y + 9, 12 + hOf(paragraphs[0]));
  heading('TERMS & CONDITIONS', y);
  y += 12;
  // Fits what is left of this page → one block (blank lines kept as typed).
  const whole = hOf(terms);
  if (y + whole <= CONTENT_BOTTOM) {
    font().text(terms, PAD_X, y, { width, lineGap: 2 });
    return y + whole + 6;
  }
  for (const p of paragraphs) {
    const h = hOf(p);
    if (y + h > CONTENT_BOTTOM) {
      doc.addPage();
      y = drawContinuationHeader(doc, company, TITLE, po.poNumber);
      heading('TERMS & CONDITIONS (continued)', y);
      y += 12;
    }
    font().text(p, PAD_X, y, { width, lineGap: 2 });
    y += h;
  }
  return y + 6;
};

// ── Revision log + signatures (kept together on one page) ──
const REV_HEAD_H = 16;
const REV_ROW_H = 18;
const SIGN_H = 112;
// A PO signed by an approver that carries its signing location is one line taller (the line sits under "Authorized Signatory").
const poCity = (po) => (poCarriesSignature(po) ? signingCityOf(poSigningEvent(po).signingLocation) : '');
const signH = (po) => SIGN_H + (poCity(po) ? LOCATION_LINE_H : 0);
const JSL_NOTE_H = 28;

const revisionRows = (po) => (Number(po.revisionNo) > 0
  ? [[String(po.revisionNo), `Revision ${po.revisionNo}${po.revisedFromPoNumber ? ` of ${po.revisedFromPoNumber} (cancelled)` : ''}`,
    dmy(po.poDate), po.submittedBy || '']]
  : [['', '', '', '']]);

const drawRevisionLog = (doc, po, y) => {
  const cols = layoutCols([
    { label: 'Sr', w: 44, align: 'center' }, { label: 'Description', align: 'left' },
    { label: 'Date', w: 96, align: 'center' }, { label: 'Revised By', w: 110, align: 'center' },
  ]);
  hLine(doc, 0, W, y);
  doc.rect(0, y, W, REV_HEAD_H).fill(C.revisionHead);
  cols.forEach((c, i) => {
    const b = inner(c, i, cols.length);
    label(doc, c.label, b.x, y + 5.5, b.w, { align: c.align });
    if (i) vLine(doc, c.x, y, y + REV_HEAD_H + REV_ROW_H * revisionRows(po).length);
  });
  y += REV_HEAD_H;
  for (const row of revisionRows(po)) {
    cols.forEach((c, i) => {
      const b = inner(c, i, cols.length);
      doc.font(F(doc, 'regular')).fontSize(7.8).fillColor(C.navyText)
        .text(fit(doc, row[i], b.w), b.x, y + 5, { width: b.w, align: c.align, lineBreak: false });
    });
    hLine(doc, 0, W, y + REV_ROW_H);
    y += REV_ROW_H;
  }
  return y;
};

const STAMP_D = 70;
const SIG_BOX_W = 168;
const SIG_BOX_H = 52;

/** Supplier acceptance (left) | For <Company> — stamp + digital authorisation (right). */
const drawSignatures = (doc, po, company, y) => {
  const top = y;
  const H = signH(po);
  vLine(doc, HALF, top, top + H);
  // Left — supplier acceptance.
  doc.font(F(doc, 'regular')).fontSize(7.2).fillColor(C.label)
    .text('Accepted by (Supplier signature with company seal & date)', PAD_X, top + 12, { width: HALF - PAD_X * 2, lineBreak: false });
  hLine(doc, PAD_X, HALF - PAD_X, top + 70, '#D8D5CE', 0.9);
  doc.font(F(doc, 'regular')).fontSize(7.6).fillColor('#8F8C84')
    .text('Supplier Signature & Stamp', PAD_X, top + 76, { lineBreak: false });

  // Right — company signatory.
  const rx = HALF + PAD_X;
  const rw = HALF - PAD_X * 2;
  const companyName = `For ${company.name || env.COMPANY_NAME}`;
  doc.font(F(doc, 'bold')).fontSize(9.5).fillColor(C.navyText)
    .text(companyName, rx, top + 10, { width: rw, align: 'right', lineBreak: false });
  const boxX = rx + rw - SIG_BOX_W;
  const boxY = top + 28;
  const stampCx = boxX - 14 - STAMP_D / 2;
  const stampCy = boxY + SIG_BOX_H / 2;

  // Signed only by an actual approver's signing event. A PO the system approved while it was created / sent (no
  // signing event) keeps the unsigned placeholders — approved status alone never applies the signature or stamp.
  if (!poCarriesSignature(po)) {
    doc.save();
    doc.lineWidth(0.8).dash(2.5, { space: 2 }).circle(stampCx, stampCy, STAMP_D / 2 - 4).stroke('#CBD5E1').undash();
    doc.font(F(doc, 'regular')).fontSize(6.3).fillColor('#94A3B8')
      .text('Stamp', stampCx - 25, stampCy - 3.5, { width: 50, align: 'center', lineBreak: false });
    doc.restore();
    drawSignatureBox(doc, boxX, boxY, SIG_BOX_W, SIG_BOX_H, null, { pendingText: poIsApproved(po) ? 'Signature & stamp applied on MD signing' : 'Signature & stamp applied on PO approval' });
  } else {
    const { signatureImage } = company;
    // Whoever signed it, when, and in which capacity: the approver's decision, or the MD's later Review & Sign.
    const event = poSigningEvent(po);
    // A PO is CHECKED, never "authorised for payment" (approvals/stampPolicy.js): the official green CHECKED
    // image is drawn — never the company's uploaded / official payment stamp, never a stamp drawn from code.
    if (stampKindFor('PURCHASE_ORDER') === STAMP_KIND.CHECKED) {
      drawStamp(doc, { checked: true, image: company.checkedStampImage || builtinCheckedStamp() }, stampCx, stampCy, STAMP_D / 2, { company });
    }
    drawSignatureBox(doc, boxX, boxY, SIG_BOX_W, SIG_BOX_H, {
      imageBuffer: signatureImage || null,
      signedByName: event.decidedBy || '',
      signedAt: event.decidedAt || null,
      // approvalPreview: the reviewer's look before deciding / signing (approvalPreviewPdf).
      designation: po.approvalPreview ? (event.reviewed ? 'Review preview' : 'Approval preview') : (event.reviewed ? 'Reviewed' : 'Approved'),
    }, { erp: erpTag() });
  }
  hLine(doc, rx + 40, rx + rw, top + 90, '#D8D5CE', 0.9);
  doc.font(F(doc, 'regular')).fontSize(7.6).fillColor('#8F8C84')
    .text('Authorized Signatory', rx, top + 96, { width: rw, align: 'right', lineBreak: false });
  renderSignatureWithLocation(doc, { location: poCity(po) }, rx, top + 108, rw);
  hLine(doc, 0, W, top + H);
  return top + H;
};

const drawClosing = (doc, po, company, y, { jsl }) => {
  const need = 6 + REV_HEAD_H + REV_ROW_H * revisionRows(po).length + signH(po) + (jsl ? JSL_NOTE_H : 0);
  y = ensure(doc, po, company, y, need);
  y = drawRevisionLog(doc, po, y + 4);
  y = drawSignatures(doc, po, company, y);
  if (jsl) {
    doc.font(F(doc, 'bold')).fontSize(7.6).fillColor(C.navyText)
      .text('SUBJECT TO MUMBAI JURISDICTION', PAD_X, y + 6, { width: W - PAD_X * 2, align: 'center', characterSpacing: 0.6, lineBreak: false });
    doc.font(F(doc, 'regular')).fontSize(7).fillColor(C.key)
      .text('This is a computer generated Purchase Order.', PAD_X, y + 17, { width: W - PAD_X * 2, align: 'center', lineBreak: false });
    y += JSL_NOTE_H;
  }
  return y;
};

const footerText = (po) => [
  po.poNumber || po.draftNumber || 'PO',
  `Generated by ${erpTag()}`,
  dMonY(new Date()),
  'Computer generated document — not valid without digital authorization',
].join('  ·  ');

const render = (po, company, { jsl }) => new Promise((resolve, reject) => {
  try {
    const doc = newAglDocument({ title: `Purchase Order ${po.poNumber || ''}`.trim() });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let y = drawAglHeader(doc, company, TITLE);
    y = drawParties(doc, po, company, y);
    const items = jsl ? drawJslItems(doc, po, company, y) : drawOtherItems(doc, po, company, y);
    y = drawAmountInWords(doc, po, company, items.y, items.total);
    y = drawTerms(doc, po, company, y);
    drawClosing(doc, po, company, y, { jsl });
    drawFooterBars(doc, footerText(po));
    doc.end();
  } catch (err) { reject(err); }
});

export const buildOtherPoPdfBuffer = (po, company = {}) => render(po, company, { jsl: false });

// JSL format (grade / width / finish + discount pricing).
export const buildJslPoPdfBuffer = (po, company = {}) => render(po, company, { jsl: true });

/** The PO's PDF in its format's layout. */
export const buildPoPdfBuffer = (po, company = {}) => (
  po?.poFormatType === 'JSL' ? buildJslPoPdfBuffer(po, company) : buildOtherPoPdfBuffer(po, company)
);

