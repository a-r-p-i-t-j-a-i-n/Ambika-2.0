/**
 * Bill Passing Voucher PDF — AGL design spec v1.0 §6 (services/aglPdfTheme.js).
 * Used for Purchase vouchers (title "BILL PASSING VOUCHER") and Expense
 * vouchers (title "EXPENSE VOUCHER"), which carry the same money fields.
 *
 *   header · gold strip · title bar
 *   1. Voucher No. & Date                     | 9. Due Date
 *   2. Party · 3. Invoice · 4. P.O. · 5. G.R.   (key | value | date)
 *   6. AMOUNT DETAILS  rows + TOTAL BASIC / TOTAL TAX sidebar
 *   7. DEDUCTIONS      rows + TOTAL DEDUCTION sidebar
 *   8. Payment Terms
 *   10. Total Amount Payable                  (solid blue bar)
 *   11. PAYMENT DETAILS (auto-populated from Tally) — Payment 1 | Payment 2
 *   authorization stamp | For <Company> — digital authorisation
 *   remarks · checked by | prepared by
 *   footer bar
 *
 * Every figure is the voucher's own (or its invoice's): the rows always add up
 * to the stored Total Amount Payable — "Other / Round Off" carries any
 * difference, so the printed sum can never disagree with the voucher.
 * `v._bpv` (voucher.service.js withVoucherPdfRefs) supplies the linked dates,
 * the invoice's GST split and the payments made against the voucher.
 */
import { EXPENSE_TYPE, expenseTypeOf } from './voucher.model.js';
import { drawApprovalBlock, approvalBlockH } from '../../approvals/signatureBlock.pdf.js';
import {
  PAGE, PAD_X, C, F, newAglDocument, drawAglHeader, drawFooterBars, sectionHeader, label, money,
  drawChip, hLine, vLine, amt, amtShort, dmy, dmyCompact, erpTag,
} from '../../../services/aglPdfTheme.js';

const W = PAGE.w;
const HALF = W / 2;
const KEY_W = 140;           // key column ("2. Party's Name & Code")
const V2_X = 372;            // second value column (dates)
const SIDEBAR_W = 100;       // TOTAL BASIC / TAX / DEDUCTION panel
const ROW_H = 20;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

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

/** The figures the PDF prints, derived from the voucher (and its invoice). */
export const bpvFigures = (v) => {
  const extra = v._bpv || {};
  if (v.voucherType === 'EXPENSE') {
    const basic = round2(v.basicValue);
    const tax = round2(v.taxAmount);
    const amounts = [
      ['Basic Amount', basic],
      ['Freight Charges', round2(v.freightCharges)],
      ['Packing & Forwarding', round2(v.packingForwardingCharges)],
      ...(round2(v.otherCharges) ? [['Other Charges', round2(v.otherCharges)]] : []),
      [`Tax Amount${v.gstRatePercent ? ` (GST ${Number(v.gstRatePercent)}%)` : ''}`, tax],
      ['TCS', round2(v.tcsAmount)],
    ];
    const gross = round2(amounts.reduce((s, [, n]) => s + n, 0));
    const payable = round2(v.totalAmountPayable || v.netPayableAmount);
    const tds = round2(v.tdsAmount);
    const advance = round2(v.advanceAmount);
    const other = round2(gross - tds - advance - payable);
    return {
      amounts,
      totalBasic: round2(gross - tax - round2(v.tcsAmount)),
      totalTax: round2(tax + round2(v.tcsAmount)),
      deductions: [['TDS', tds], ['Advance Payment', advance], ['Other / Round Off', other]],
      totalDeduction: round2(tds + advance + other),
      payable,
    };
  }
  // Purchase voucher: the invoice's taxable / GST split when known.
  // Trusted only when it adds up to the voucher's invoice amount; otherwise
  // (an older invoice without the split) the whole amount prints as basic.
  // v.invoiceAmount is the FINAL amount; the taxable / GST split adds up to the
  // calculated one — before the invoice's manual round off (v.roundOffAmount).
  const invoiceAmount = round2(v.invoiceAmount);
  const calculatedAmount = round2(invoiceAmount - round2(v.roundOffAmount));
  const splitOk = extra.taxableAmount != null && extra.gstAmount != null
    && Math.abs(round2(extra.taxableAmount) + round2(extra.gstAmount) - calculatedAmount) <= 1;
  const tax = splitOk ? round2(extra.gstAmount) : 0;
  const basic = splitOk ? round2(extra.taxableAmount) : invoiceAmount;
  const rates = [...new Set((extra.gstRates || []).map(Number).filter((r) => r >= 0))];
  const rateText = rates.length === 1 ? ` (GST ${rates[0]}%)` : rates.length > 1 ? ' (GST)' : '';
  const amounts = [
    ['Basic Amount', basic],
    ['Freight Charges', 0],
    ['Packing & Forwarding', 0],
    [`Tax Amount${rateText}`, tax],
    ['TCS', 0],
  ];
  const gross = round2(basic + tax);
  const payable = round2(v.netPayableAmount);
  const advance = round2(v.advancePaid);
  const debit = round2(v.debitNoteAmount);
  const other = round2(gross - advance - debit - payable);
  return {
    amounts,
    totalBasic: basic,
    totalTax: tax,
    deductions: [
      ['TDS', 0],
      ['Advance Payment', advance],
      ...(debit ? [['Debit Note', debit]] : []),
      ['Other / Round Off', other],
    ],
    totalDeduction: round2(advance + debit + other),
    payable,
  };
};

// ── Field rows: key | value [| second value] ──
const keyRow = (doc, y, key, v1, v2, { bold = false, placeholder2 = '' } = {}) => {
  doc.rect(0, y, KEY_W, ROW_H).fill(C.offWhite);
  doc.font(F(doc, 'regular')).fontSize(8).fillColor(C.key)
    .text(fit(doc, key, KEY_W - PAD_X - 6), PAD_X, y + 6, { lineBreak: false });
  vLine(doc, KEY_W, y, y + ROW_H);
  const twoCols = v2 !== undefined;
  const w1 = (twoCols ? V2_X : W) - KEY_W - 22;
  doc.font(F(doc, bold ? 'bold' : 'semibold')).fontSize(8.8).fillColor(C.navyText);
  doc.text(fit(doc, v1 || '', w1), KEY_W + 12, y + 5.5, { lineBreak: false });
  if (twoCols) {
    vLine(doc, V2_X, y, y + ROW_H);
    if (v2) {
      doc.font(F(doc, 'semibold')).fontSize(8.8).fillColor(C.navyText)
        .text(fit(doc, v2, W - V2_X - 26), V2_X + 12, y + 5.5, { lineBreak: false });
    } else if (placeholder2) {
      doc.font(F(doc, 'mediumItalic')).fontSize(8).fillColor('#B8B5AE').text(placeholder2, V2_X + 12, y + 6, { lineBreak: false });
    }
  }
  hLine(doc, 0, W, y + ROW_H);
  return y + ROW_H;
};

/** Amount rows with the right-hand summary sidebar (spec §7). Returns y. */
const amountBlock = (doc, y, rows, sidebar) => {
  const top = y;
  const valueRight = W - SIDEBAR_W - 14;
  for (const [key, value] of rows) {
    doc.rect(0, y, KEY_W, ROW_H).fill(C.offWhite);
    doc.font(F(doc, 'regular')).fontSize(8).fillColor(C.key)
      .text(fit(doc, `•  ${key}`, KEY_W - PAD_X - 4), PAD_X - 2, y + 6, { lineBreak: false });
    vLine(doc, KEY_W, y, y + ROW_H);
    doc.font(F(doc, 'num700')).fontSize(10.5).fillColor(C.navyText)
      .text(amt(value), KEY_W, y + 4.5, { width: valueRight - KEY_W, align: 'right', lineBreak: false });
    hLine(doc, 0, W - SIDEBAR_W, y + ROW_H);
    y += ROW_H;
  }
  // Sidebar: label + big figure per item, divided by light-blue rules.
  const sx = W - SIDEBAR_W;
  doc.rect(sx, top, SIDEBAR_W, y - top).fill(C.lightBlue);
  vLine(doc, sx, top, y, C.lightBlueBorder, 0.8);
  const slot = (y - top) / sidebar.length;
  sidebar.forEach(([text, value], i) => {
    const sy = top + i * slot;
    if (i) hLine(doc, sx + 8, W - 8, sy, C.lightBlueBorder, 0.8);
    const cy = sy + slot / 2 - 13;
    doc.fillOpacity(0.6);
    label(doc, text, sx + 10, cy, SIDEBAR_W - 16, { color: C.blue, size: 5.8 });
    doc.fillOpacity(1);
    money(doc, value, sx + 10, cy + 9, SIDEBAR_W - 16, { size: 15, weight: 'num800', align: 'left', text: amtShort(value) });
  });
  hLine(doc, 0, W, y);
  return y;
};

/** The "TALLY  Auto-filled" input-like cell (spec §6 band 10). */
const tallyField = (doc, x, y, w, h) => {
  doc.save();
  doc.roundedRect(x, y, w, h, 3).fill('#F2F7FD');
  doc.lineWidth(0.7).roundedRect(x, y, w, h, 3).stroke('#9CC3EE');
  const cw = drawChip(doc, 'TALLY', x + 6, y + (h - 9) / 2, 9, { size: 5 });
  doc.font(F(doc, 'mediumItalic')).fontSize(7.6).fillColor('#9A97A0')
    .text('Auto-filled', x + 6 + cw + 6, y + (h - 7.6) / 2 - 0.5, { lineBreak: false });
  doc.restore();
};

/** 11. Payment details — the first two payments made against the voucher. */
const paymentTable = (doc, y, payments = []) => {
  y = sectionHeader(doc, '11. Payment Details', y, { chip: 'AUTO-POPULATED FROM TALLY' });
  const colW = (W - KEY_W) / 2;
  const colX = [KEY_W, KEY_W + colW];
  const headH = 17;
  doc.rect(KEY_W, y, W - KEY_W, headH).fill('#E4ECF7');
  ['Payment 1', 'Payment 2'].forEach((t, i) => {
    doc.font(F(doc, 'bold')).fontSize(7.4).fillColor(C.blue).text(t, colX[i], y + 5, { width: colW, align: 'center', lineBreak: false });
  });
  vLine(doc, KEY_W, y, y + headH); vLine(doc, colX[1], y, y + headH);
  hLine(doc, 0, W, y + headH);
  y += headH;
  const PH = 19;
  const rows = [
    ['Amount', (p) => (p ? `₹ ${amt(p.paidAmount)}` : ''), false],
    ['Payment Date', (p) => (p ? dmy(p.paymentDate) : null), true],
    ['UTR / Ref. No.', (p) => (p ? p.paymentReferenceNumber || '—' : null), true],
    ['Bank', (p) => (p ? p.bank || '—' : ''), false],
    ['Balance as on Date', (p) => (p ? `₹ ${amt(p.balanceAfterPayment)}` : ''), false],
  ];
  for (const [key, get, tally] of rows) {
    doc.rect(0, y, KEY_W, PH).fill(C.offWhite);
    doc.font(F(doc, 'regular')).fontSize(8).fillColor(C.key).text(`•  ${key}`, PAD_X - 2, y + 5.5, { lineBreak: false });
    [0, 1].forEach((i) => {
      const value = get(payments[i]);
      vLine(doc, colX[i], y, y + PH);
      if (value == null && tally) tallyField(doc, colX[i] + 9, y + 3, colW - 18, PH - 6);
      else if (value) {
        doc.font(F(doc, 'semibold')).fontSize(8.4).fillColor(C.navyText)
          .text(fit(doc, value, colW - 24), colX[i] + 12, y + 5.5, { lineBreak: false });
      }
    });
    hLine(doc, 0, W, y + PH);
    y += PH;
  }
  return y;
};

const remarksRow = (doc, y, v) => {
  const h = 52;
  vLine(doc, HALF, y, y + h);
  label(doc, 'Remarks', PAD_X, y + 8, 100);
  if (v.remarks) {
    doc.font(F(doc, 'regular')).fontSize(7.6).fillColor(C.navyText);
    const text = String(v.remarks).replace(/\s+/g, ' ');
    // Two lines at most — the page is fixed to one sheet.
    const twoLines = doc.heightOfString(text, { width: HALF - PAD_X * 2 }) > 20
      ? fit(doc, text, (HALF - PAD_X * 2) * 1.9) : text;
    doc.text(twoLines, PAD_X, y + 17, { width: HALF - PAD_X * 2, height: 20, ellipsis: true });
  }
  hLine(doc, PAD_X, HALF - PAD_X, y + 38, '#D8D5CE', 0.9);
  doc.font(F(doc, 'regular')).fontSize(7.4).fillColor('#8F8C84').text('Checked by', PAD_X, y + 41, { lineBreak: false });
  const rx = HALF + PAD_X;
  if (v.preparedBy) {
    doc.font(F(doc, 'semibold')).fontSize(8.4).fillColor(C.navyText)
      .text(fit(doc, v.preparedBy, HALF - PAD_X * 2), rx, y + 25, { lineBreak: false });
  }
  hLine(doc, rx, W - PAD_X, y + 38, '#D8D5CE', 0.9);
  doc.font(F(doc, 'regular')).fontSize(7.4).fillColor('#8F8C84').text('Prepared by', rx, y + 41, { lineBreak: false });
  hLine(doc, 0, W, y + h);
  return y + h;
};

export const buildBillPassingVoucherPdfBuffer = (v, company = {}, mdSig = null) => new Promise((resolve, reject) => {
  try {
    const isExpense = v.voucherType === 'EXPENSE';
    const title = isExpense ? 'Expense Voucher' : 'Bill Passing Voucher';
    const doc = newAglDocument({ title: `${title} ${v.voucherNumber || ''}`.trim() });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const extra = v._bpv || {};
    const fig = bpvFigures(v);

    let y = drawAglHeader(doc, company, title);

    // 1. Voucher No. & Date | 9. Due Date
    const rowA = 30;
    label(doc, '1. Voucher No. & Date', PAD_X, y + 5, HALF - PAD_X * 2);
    doc.font(F(doc, 'bold')).fontSize(9.6).fillColor(C.navyText)
      .text(fit(doc, [v.voucherNumber, dmyCompact(v.voucherDate)].filter(Boolean).join('  ·  '), HALF - PAD_X * 2), PAD_X, y + 14, { lineBreak: false });
    vLine(doc, HALF, y, y + rowA);
    label(doc, '9. Due Date', HALF + PAD_X, y + 5, HALF - PAD_X * 2);
    doc.font(F(doc, 'semibold')).fontSize(9.6).fillColor(C.navyText)
      .text(dmy(v.dueDate) || '—', HALF + PAD_X, y + 14, { lineBreak: false });
    hLine(doc, 0, W, y + rowA);
    y += rowA;

    // 2.–5. Party, invoice, P.O., G.R.
    const party = isExpense ? (v.partyName || v.vendorName) : v.vendorName;
    y = keyRow(doc, y, "2. Party's Name & Code", [party, extra.vendorCode && `(${extra.vendorCode})`].filter(Boolean).join('  '), undefined, { bold: true });
    if (isExpense) y = keyRow(doc, y, 'Expense Category', v.expenseCategory || '—');
    const invNo = isExpense ? v.expenseInvoiceNo : v.invoiceNumber;
    const invDate = isExpense ? v.expenseInvoiceDate : extra.invoiceDate;
    y = keyRow(doc, y, '3. Invoice No. & Date', invNo || '', dmy(invDate), { placeholder2: 'Date' });
    const showPo = !isExpense || expenseTypeOf(v) === EXPENSE_TYPE.AGAINST_PO;
    const showGrn = !isExpense || expenseTypeOf(v) === EXPENSE_TYPE.AGAINST_GRN;
    y = keyRow(doc, y, '4. P.O. & Date', showPo ? v.poNumber || '' : '', showPo ? dmy(extra.poDate) : '');
    const grns = extra.grns?.length ? extra.grns : (v.grnNumbers || []).map((number) => ({ number }));
    y = keyRow(doc, y, '5. G.R. No. & Date',
      showGrn ? grns.map((g) => g.number).filter(Boolean).join(', ') : '',
      showGrn ? [...new Set(grns.map((g) => dmy(g.date)).filter(Boolean))].join(', ') : '');

    // 6. Amount details
    y = sectionHeader(doc, '6. Amount Details', y);
    y = amountBlock(doc, y, fig.amounts, [['Total Basic', fig.totalBasic], ['Total Tax', fig.totalTax]]);

    // 7. Deductions
    y = sectionHeader(doc, '7. Deductions', y);
    y = amountBlock(doc, y, fig.deductions, [['Total Deduction', fig.totalDeduction]]);

    // 8. Payment terms
    y = keyRow(doc, y, '8. Payment Terms', v.paymentTerms || '');

    // 10. Total amount payable
    const barH = 30;
    doc.rect(0, y, W, barH).fill(C.blue);
    doc.font(F(doc, 'bold')).fontSize(9.6).fillColor(C.white).text('10. Total Amount Payable', PAD_X, y + 10, { lineBreak: false });
    money(doc, fig.payable, HALF, y + 6, HALF - PAD_X, { size: 17, weight: 'num900', color: C.white });
    y += barH;

    // 11. Payment details
    y = paymentTable(doc, y, extra.payments || []);

    // Authorization stamp | For <Company> — signature (Digital Approval engine).
    vLine(doc, HALF, y, y + approvalBlockH(mdSig));
    drawApprovalBlock(doc, {
      x: PAD_X, y: y + 10, w: W - PAD_X * 2, company, sig: mdSig || null,
      band: mdSig?.stampBand, pendingText: 'Signature applied on MD approval',
    });
    y += approvalBlockH(mdSig);
    hLine(doc, 0, W, y);

    remarksRow(doc, y, v);

    drawFooterBars(doc, [
      v.voucherNumber || 'VOUCHER',
      `Generated by ${erpTag()}`,
      'UTR & payment date auto-populated from Tally',
      'Computer generated',
    ].join('  ·  '));
    doc.end();
  } catch (err) { reject(err); }
});

