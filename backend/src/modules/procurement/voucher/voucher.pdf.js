import PDFDocument from 'pdfkit';
import env from '../../../config/env.js';
import { drawApprovalBlock } from '../../approvals/signatureBlock.pdf.js';
import { drawAglHeader } from '../../../services/aglPdfTheme.js';
import { buildBillPassingVoucherPdfBuffer } from './billPassingVoucher.pdf.js';

export const PAGE = { w: 595.28, h: 841.89, m: 40 };
const navy = '#0b2545';
const blue = '#1d4ed8';
const line = '#dbe4f3';
const INR = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// Shared AGL header (logo, company, gold strip, title bar — services/aglPdfTheme.js)
// for every voucher-style PDF; returns the starting Y for body content.
export const drawHeader = (doc, company, title) => drawAglHeader(doc, company, title) + 14;

// Two-column key/value info box.
export const infoRows = (doc, x, yStart, w, rows) => {
  let y = yStart + 10;
  rows.forEach(([label, value]) => {
    doc.font('Helvetica').fontSize(8.5).fill('#475a8a').text(`${label}:`, x + 10, y, { width: 90, lineBreak: false });
    doc.fill(navy).text(value || '—', x + 100, y, { width: w - 110 });
    // Long values (e.g. several GRN numbers) wrap — advance past the wrapped height.
    y += Math.max(14, doc.heightOfString(value || '—', { width: w - 110 }) + 3);
  });
  return y;
};

export const totalsBlock = (doc, yStart, rows) => {
  const W = PAGE.w - PAGE.m * 2;
  let y = yStart;
  const totX = PAGE.m + W - 240;
  rows.forEach(([label, value, bold]) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9).fill(navy);
    doc.text(label, totX, y, { width: 150, align: 'right' });
    doc.text(value, totX + 154, y, { width: 86, align: 'right' });
    if (bold) { doc.moveTo(totX, y - 4).lineTo(PAGE.m + W, y - 4).strokeColor(navy).lineWidth(1).stroke(); }
    y += bold ? 20 : 15;
  });
  return y;
};

export const signature = (doc, company, mdSig, footer = 'This is a computer generated voucher.') => {
  // This block is bottom-anchored via absolute PAGE.h-relative coordinates —
  // it's deliberately positioned to fit within the physical page. PDFKit's
  // auto-page-break checks against the MARGIN-constrained maxY (page height
  // minus bottom margin) rather than the true page height, so text this close
  // to the bottom silently overflowed onto a spurious, near-empty second page.
  // Zeroing the bottom margin for this trailing block gives PDFKit the full
  // physical page to check against; genuinely long content above (remarks,
  // long item tables) still paginates normally since it's drawn before this
  // margin change and flows against the normal margin.
  doc.page.margins.bottom = 0;
  const W = PAGE.w - PAGE.m * 2;
  doc.font('Helvetica').fontSize(7.5).fill('#475a8a')
    .text(footer, PAGE.m, PAGE.h - 46, { width: W, align: 'center' });

  // ── MD authorisation (Digital Approval & Signature engine) — always drawn,
  // so the unsigned PDF shows exactly where the stamp and signature will land.
  // Nothing is signed or stamped until the MD approves (mdSig null till then).
  drawApprovalBlock(doc, {
    x: PAGE.m, y: SIGNATURE_BLOCK_TOP, w: W, company, sig: mdSig || null,
    band: mdSig?.stampBand, pendingText: 'Signature applied on MD approval',
  });
};

// Where the bottom-anchored authorisation block starts — content above must end before it.
export const SIGNATURE_BLOCK_TOP = PAGE.h - 166;

// ── Purchase (AGL/PUR) and Expense (AGL/EXP) vouchers → Bill Passing Voucher layout ──
export const buildPurchaseVoucherPdfBuffer = (v, company = {}, mdSig = null) => buildBillPassingVoucherPdfBuffer({ ...v, voucherType: 'PURCHASE' }, company, mdSig);
export const buildExpenseVoucherPdfBuffer = (v, company = {}, mdSig = null) => buildBillPassingVoucherPdfBuffer({ ...v, voucherType: 'EXPENSE' }, company, mdSig);

// ── Direct Purchase Voucher (AGL/DPV) — goods bought with no Indent / PO / GRN ──
// Shows no PO / GRN / Indent rows at all (none exist); says so in one line.
const qtyText = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const rateText = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const amtText = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const buildDirectPurchaseVoucherPdfBuffer = (v, company = {}, mdSig = null) => new Promise((resolve, reject) => {
  try {
    const doc = new PDFDocument({ size: 'A4', margin: PAGE.m });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    const W = PAGE.w - PAGE.m * 2;

    let y = drawHeader(doc, company, 'DIRECT PURCHASE VOUCHER');
    const half = W / 2 - 8;
    const lY = infoRows(doc, PAGE.m, y, half, [
      ['Voucher No', v.voucherNumber], ['Voucher Date', fmtDate(v.voucherDate)],
      ['Voucher Type', 'Direct Purchase'], ['Reference', 'Direct purchase — no Indent / PO / GRN'],
    ]);
    const rY = infoRows(doc, PAGE.m + half + 16, y, half, [
      ['Vendor', v.vendorName], ['Invoice No', v.invoiceNumber], ['Invoice Date', fmtDate(v.invoiceDate)],
      ['Payment Terms', v.paymentTerms], ['Due Date', fmtDate(v.dueDate)],
    ]);
    const boxH = Math.max(lY, rY) - y + 6;
    doc.roundedRect(PAGE.m, y, half, boxH, 6).stroke(line);
    doc.roundedRect(PAGE.m + half + 16, y, half, boxH, 6).stroke(line);
    y += boxH + 18;

    // Items table. Widths sum to W (515.28).
    const cols = [
      { k: 'n', h: '#', w: 18, a: 'left' },
      { k: 'item', h: 'Item / SKU', w: 145, a: 'left' },
      { k: 'qty', h: 'Qty', w: 50, a: 'right' },
      { k: 'unit', h: 'Unit', w: 34, a: 'left' },
      { k: 'rate', h: 'Rate', w: 56, a: 'right' },
      { k: 'disc', h: 'Discount', w: 52, a: 'right' },
      { k: 'gst', h: 'GST %', w: 34, a: 'right' },
      { k: 'tax', h: 'Tax', w: 56, a: 'right' },
      { k: 'total', h: 'Line Total', w: 70.28, a: 'right' },
    ];
    const drawHead = () => {
      doc.rect(PAGE.m, y, W, 18).fill('#eef3fc');
      let x = PAGE.m;
      doc.font('Helvetica-Bold').fontSize(7.5).fill(navy);
      cols.forEach((c) => { doc.text(c.h, x + 3, y + 5, { width: c.w - 6, align: c.a, lineBreak: false }); x += c.w; });
      y += 18;
    };
    doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('PURCHASED ITEMS', PAGE.m, y); y += 12;
    drawHead();
    (v.items || []).forEach((it, i) => {
      const itemText = [
        `${it.itemName || '—'}${it.skuCode ? ` (${it.skuCode})` : ''}`,
        it.description ? it.description : '',
        it.hsn ? `HSN ${it.hsn}` : '',
      ].filter(Boolean).join('\n');
      const cells = {
        n: String(i + 1), item: itemText, qty: qtyText(it.quantity), unit: it.unit || '',
        rate: rateText(it.rate), disc: it.discountAmount ? amtText(it.discountAmount) : '—',
        gst: `${Number(it.gstRate || 0)}`, tax: amtText(it.taxAmount), total: amtText(it.lineTotal),
      };
      doc.font('Helvetica').fontSize(7.5);
      const rowH = Math.max(16, doc.heightOfString(itemText, { width: cols[1].w - 6 }) + 8);
      // Keep room for the totals + signature block on the last page.
      if (y + rowH > PAGE.h - 170) { doc.addPage(); y = PAGE.m; drawHead(); }
      let x = PAGE.m;
      doc.fill(navy);
      cols.forEach((c) => { doc.text(cells[c.k], x + 3, y + 4, { width: c.w - 6, align: c.a }); x += c.w; });
      y += rowH;
      doc.moveTo(PAGE.m, y).lineTo(PAGE.m + W, y).strokeColor(line).lineWidth(0.6).stroke();
    });
    y += 12;
    if (y > PAGE.h - 320) { doc.addPage(); y = PAGE.m; }

    y = totalsBlock(doc, y, [
      ['Sub Total (Qty × Rate)', INR(v.grossAmount)],
      ['Less Discount', INR(v.discountTotal)],
      ['Taxable Amount', INR(v.taxableAmount)],
      ['Total Tax (GST)', INR(v.taxAmount)],
      ['Grand Total / Amount Payable', INR(v.netPayableAmount), true],
    ]);

    y += 10;
    doc.font('Helvetica').fontSize(7.5).fill('#475a8a')
      .text('Financial voucher only — no stock is posted from this voucher.', PAGE.m, y, { width: W - 200 });
    y += 14;
    if (v.remarks) {
      doc.font('Helvetica').fontSize(8);
      // The signature block is anchored at SIGNATURE_BLOCK_TOP.
      if (y + 12 + doc.heightOfString(v.remarks, { width: W - 200 }) > SIGNATURE_BLOCK_TOP - 8) { doc.addPage(); y = PAGE.m; }
      doc.font('Helvetica-Bold').fontSize(8).fill(blue).text('REMARKS', PAGE.m, y); y += 12;
      doc.font('Helvetica').fontSize(8).fill(navy).text(v.remarks, PAGE.m, y, { width: W - 200 });
    }
    signature(doc, company, mdSig);
    doc.end();
  } catch (err) { reject(err); }
});

// Dispatch by voucher type.
export const buildVoucherPdfBuffer = (v, company = {}, mdSig = null) => {
  if (v?.voucherType === 'EXPENSE') return buildExpenseVoucherPdfBuffer(v, company, mdSig);
  if (v?.voucherType === 'DIRECT_PURCHASE') return buildDirectPurchaseVoucherPdfBuffer(v, company, mdSig);
  return buildPurchaseVoucherPdfBuffer(v, company, mdSig);
};
