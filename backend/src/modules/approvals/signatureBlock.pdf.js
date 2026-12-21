import env from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { F } from '../../services/aglPdfTheme.js';

/**
 * The authorisation block printed on Purchase FMS documents — one renderer for
 * every PDF, after the AGL Bill Passing Voucher / Purchase Order reference:
 *
 *   AUTHORIZATION STAMP                       For <Company>
 *   (company stamp image, or the generated    ┌ DIGITALLY AUTHORIZED ┐
 *    purple "AUTHORIZED FOR PAYMENT" stamp)   │ <signature / name>   │
 *                                             └ dd / mm / yyyy · MD  ┘
 *                                             ─────────────────────
 *                                                Authorized Signatory
 *
 * Nothing is signed or stamped until the document is approved: an unapproved
 * document prints dashed placeholders in the same place, so approving never
 * moves anything else on the page.
 *
 * `sig` (null while pending):
 *   { signedByName, designation, signedAt,
 *     imageBuffer?  — a signature image (drawn / uploaded / the default one);
 *                     without one the "Digitally authorized <name>" box is the signature
 *     stamp?        — { image: Buffer, checked?: true } | { generated: true } (old payment docs only) | null (no stamp) }
 */

export const STAMP_COLOR = '#6D28D9';
const NAVY = '#1A2744';
const BLUE = '#1A5FA8';
const LABEL = '#A09D97';
const BOX_BORDER = '#9CC3EE';
const BOX_FILL = '#F2F7FD';
const PLACEHOLDER = '#94a3b8';

export const pdfDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(x.getDate())} / ${p(x.getMonth() + 1)} / ${x.getFullYear()}`;
};

/** "AGL · PALGHAR" — the company code and the town from the address's last part. */
export const stampBottomText = (company = {}) => {
  const code = String(env.COMPANY_CODE || '').trim().toUpperCase();
  const last = String(company.address || env.COMPANY_ADDRESS || '').split(',').pop() || '';
  const town = last.replace(/\(.*?\)/g, ' ').replace(/[\d–—-]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  const okTown = town && town.length <= 16 && /^[A-Z .]+$/.test(town) ? town : '';
  return [code, okTown].filter(Boolean).join(' · ');
};

export const stampTopText = (company = {}) => String(company.name || env.COMPANY_NAME || '')
  .replace(/^M\/s\.?\s*/i, 'MS ').toUpperCase().trim();

const safeImage = (doc, buf, x, y, opts, what) => {
  if (!buf) return false;
  try { doc.image(buf, x, y, opts); return true; } catch (err) {
    logger.error(`[pdf] ${what} could not be drawn: ${err.message}`);
    return false;
  }
};

// Characters laid along a circle. `bottom` text reads left→right along the
// lower arc with its letters upright (their tops toward the centre).
const arcText = (doc, text, cx, cy, radius, { size, bottom = false, spacing = 0.6 }) => {
  doc.font('Helvetica-Bold').fontSize(size);
  const chars = [...text];
  const widths = chars.map((c) => doc.widthOfString(c));
  const total = widths.reduce((s, w) => s + w + spacing, -spacing) / radius;
  let offset = 0;
  chars.forEach((ch, i) => {
    const half = widths[i] / 2 / radius;
    const theta = bottom
      ? Math.PI / 2 + total / 2 - offset - half
      : -Math.PI / 2 - total / 2 + offset + half;
    const px = cx + radius * Math.cos(theta);
    const py = cy + radius * Math.sin(theta);
    const deg = ((bottom ? theta - Math.PI / 2 : theta + Math.PI / 2) * 180) / Math.PI;
    doc.save();
    doc.translate(px, py).rotate(deg);
    doc.text(ch, -widths[i] / 2, -size / 2, { lineBreak: false });
    doc.restore();
    offset += (widths[i] + spacing) / radius;
  });
  return total;
};

const star = (doc, cx, cy, r, color = STAMP_COLOR) => {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  doc.polygon(...pts).fill(color);
};

/**
 * The generated company stamp (design spec: #6D28D9, 2px dashed ring, company
 * name on the top arc, code · town on the bottom arc, a solid band across the
 * middle). Used whenever no stamp image has been uploaded.
 */
export const drawGeneratedStamp = (doc, cx, cy, r, { company = {}, band = ['AUTHORIZED FOR', 'PAYMENT'], color = STAMP_COLOR } = {}) => {
  doc.save();
  doc.lineWidth(1.6).dash(3, { space: 1.6 }).circle(cx, cy, r).stroke(color).undash();
  doc.lineWidth(0.8).circle(cx, cy, r - 13).stroke(color);
  doc.fill(color);
  const topSize = Math.max(5, r * 0.15);
  const top = stampTopText(company);
  const topSpan = top ? arcText(doc, top, cx, cy, r - 6.5, { size: topSize }) : 0;
  const bottom = stampBottomText(company);
  if (bottom) arcText(doc, bottom, cx, cy, r - 6.5, { size: topSize, bottom: true });
  if (topSpan && topSpan < Math.PI * 1.1) {
    const a = topSpan / 2 + 0.2;
    star(doc, cx + (r - 6.5) * Math.cos(-Math.PI / 2 - a), cy + (r - 6.5) * Math.sin(-Math.PI / 2 - a), topSize * 0.55, color);
    star(doc, cx + (r - 6.5) * Math.cos(-Math.PI / 2 + a), cy + (r - 6.5) * Math.sin(-Math.PI / 2 + a), topSize * 0.55, color);
  }
  // Centre band, slightly tilted like a hand-pressed stamp, wider than the ring.
  const lines = (Array.isArray(band) ? band : [band]).filter(Boolean);
  const bandW = r * 2 + 6;
  const bandH = lines.length > 1 ? r * 0.62 : r * 0.42;
  doc.save();
  doc.translate(cx, cy).rotate(-7);
  doc.roundedRect(-bandW / 2, -bandH / 2, bandW, bandH, 2.5).fill(color);
  doc.lineWidth(0.6).roundedRect(-bandW / 2 + 1.6, -bandH / 2 + 1.6, bandW - 3.2, bandH - 3.2, 2).stroke('#ffffff');
  doc.fill('#ffffff').font('Helvetica-Bold');
  if (lines.length > 1) {
    doc.fontSize(r * 0.19).text(lines[0], -bandW / 2, -bandH / 2 + bandH * 0.14, { width: bandW, align: 'center', lineBreak: false });
    doc.fontSize(r * 0.26).text(lines[1], -bandW / 2, -bandH / 2 + bandH * 0.44, { width: bandW, align: 'center', lineBreak: false });
  } else {
    doc.fontSize(r * 0.22).text(lines[0] || '', -bandW / 2, -r * 0.11, { width: bandW, align: 'center', lineBreak: false });
  }
  doc.restore();
  doc.restore();
};

/**
 * The stamp, centred on (cx, cy) within radius r. Official stamps are always IMAGES (approvals/stampPolicy.js):
 *   { image }                 the official purple / green image, or the company's uploaded payment stamp
 *   { checked: true, image }  the official green CHECKED image — a CHECKED stamp is NEVER drawn from code,
 *                             and never falls back to any other stamp: no image → nothing is printed (and logged)
 *   { generated: true }       only to re-print a payment document that was signed before the official images
 *                             existed, and the last resort for an unreadable PAYMENT image
 */
export const drawStamp = (doc, stamp, cx, cy, r, { company, band } = {}) => {
  if (!stamp) return;
  if (stamp.image && safeImage(doc, stamp.image, cx - r, cy - r, { fit: [r * 2, r * 2], align: 'center', valign: 'center' }, 'stamp')) return;
  if (stamp.checked) {
    logger.error('[pdf] the official CHECKED stamp image is missing or unreadable — no stamp printed (the payment stamp is never substituted)');
    return;
  }
  if (stamp.generated || stamp.image) drawGeneratedStamp(doc, cx, cy, r, { company, band });
};

const drawStampPlaceholder = (doc, cx, cy, r, text = 'Stamp applied on approval') => {
  doc.save();
  doc.lineWidth(0.8).dash(2.5, { space: 2 }).circle(cx, cy, r).stroke('#cbd5e1').undash();
  doc.font(F(doc, 'regular')).fontSize(6.5).fill(PLACEHOLDER)
    .text(text, cx - r + 8, cy - 7, { width: r * 2 - 16, align: 'center' });
  doc.restore();
};

/**
 * The signature box. Signed: the signature image (if any) over the signer's
 * name and date, or — with no image — the "DIGITALLY AUTHORIZED <name>" box of
 * the reference documents. Pending: a dashed placeholder, nothing signed.
 */
export const drawSignatureBox = (doc, x, y, w, h, sig, { pendingText = 'Signature applied on MD approval', erp = 'AGL ERP' } = {}) => {
  doc.save();
  if (!sig) {
    doc.lineWidth(0.8).dash(2.5, { space: 2 }).roundedRect(x, y, w, h, 4).stroke('#cbd5e1').undash();
    doc.font(F(doc, 'regular')).fontSize(7).fill(PLACEHOLDER).text(pendingText, x + 6, y + h / 2 - 4, { width: w - 12, align: 'center' });
    doc.restore();
    return;
  }
  doc.roundedRect(x, y, w, h, 4).fill(BOX_FILL);
  doc.lineWidth(0.8).dash(2.5, { space: 1.8 }).roundedRect(x, y, w, h, 4).stroke(BOX_BORDER).undash();
  const name = sig.signedByName || '—';
  const meta = [pdfDate(sig.signedAt), sig.designation || erp].filter(Boolean).join('  ·  ');
  if (sig.imageBuffer) {
    const imgH = Math.max(14, h - 24);
    safeImage(doc, sig.imageBuffer, x + 6, y + 3, { fit: [w - 12, imgH], align: 'center', valign: 'center' }, 'signature');
    doc.font(F(doc, 'semiboldItalic')).fontSize(8).fill(BLUE).text(name, x + 4, y + imgH + 4, { width: w - 8, align: 'center', lineBreak: false, ellipsis: true });
    doc.font(F(doc, 'regular')).fontSize(6).fill(LABEL).text(meta, x + 4, y + imgH + 13, { width: w - 8, align: 'center', lineBreak: false, ellipsis: true });
  } else {
    doc.font(F(doc, 'bold')).fontSize(5.8).fill(LABEL)
      .text('DIGITALLY AUTHORIZED', x + 4, y + h * 0.14, { width: w - 8, align: 'center', characterSpacing: 0.8, lineBreak: false });
    doc.font(F(doc, 'semiboldItalic')).fontSize(Math.min(11, h * 0.24)).fill(BLUE)
      .text(name, x + 4, y + h * 0.36, { width: w - 8, align: 'center', lineBreak: false, ellipsis: true });
    doc.font(F(doc, 'regular')).fontSize(6.2).fill(LABEL)
      .text(meta, x + 4, y + h * 0.72, { width: w - 8, align: 'center', lineBreak: false, ellipsis: true });
  }
  doc.restore();
};

const LOCATION_FONT = 9;
const LOCATION_MIN_FONT = 7;
export const LOCATION_LINE_H = 13;

/** Normalised city a signature prints ('' = none). `sig.location` is the city string. */
const locationOf = (sig) => String(sig?.location || '').replace(/\s+/g, ' ').trim();

/**
 * "Location: <city>" under the "Authorized Signatory" label, right-aligned with it.
 * One line: the font shrinks (9 → 7pt) for a long name, then it is ellipsised, so
 * it can never run past `w` or wrap into whatever sits below. Draws nothing for an
 * empty city (a document signed before this existed, or signed without a location).
 * Returns the height it used.
 */
export const renderSignatureWithLocation = (doc, sig, x, y, w, { align = 'right' } = {}) => {
  const city = locationOf(sig);
  if (!city) return 0;
  const text = `Location: ${city}`;
  doc.save();
  let size = LOCATION_FONT;
  doc.font(F(doc, 'regular')).fontSize(size);
  while (size > LOCATION_MIN_FONT && doc.widthOfString(text) > w) { size -= 0.5; doc.fontSize(size); }
  // PDFKit's own ellipsis does not truncate a single unbreakable-width line, so cut it by measuring.
  let keep = city;
  let shown = text;
  while (keep.length > 1 && doc.widthOfString(shown) > w) { keep = keep.slice(0, -1).trimEnd(); shown = `Location: ${keep}...`; }
  doc.fill('#636158').text(shown, x, y, { width: w, align, lineBreak: false });
  doc.restore();
  return LOCATION_LINE_H;
};

export const APPROVAL_BLOCK_H = 112;
/** The block's height for this signature — taller only when it prints a location line. */
export const approvalBlockH = (sig) => APPROVAL_BLOCK_H + (locationOf(sig) ? LOCATION_LINE_H : 0);

/**
 * Full-width block for the approval engine's documents (Bill Passing Voucher,
 * GRN, PI advance sheet, advance payment advice): stamp on the left, the
 * company signatory on the right. Draws inside [y, y + APPROVAL_BLOCK_H].
 */
export const drawApprovalBlock = (doc, { x, y, w, company = {}, sig = null, band, pendingText } = {}) => {
  const companyName = company.name || env.COMPANY_NAME;
  // Left — authorisation stamp.
  const r = 40;
  const cx = x + 8 + r;
  const cy = y + 16 + r;
  const stampOn = sig ? sig.stamp : 'pending';
  if (stampOn) {
    doc.font(F(doc, 'bold')).fontSize(6.8).fill(LABEL)
      .text('AUTHORIZATION STAMP', x, y, { characterSpacing: 0.7, lineBreak: false });
    if (sig) drawStamp(doc, sig.stamp, cx, cy, r, { company, band });
    else drawStampPlaceholder(doc, cx, cy, r);
  }
  // Right — "For <Company>", signature box, rule, "Authorized Signatory".
  const rw = 220;
  const rx = x + w - rw;
  doc.font(F(doc, 'bold')).fontSize(9).fill(NAVY).text(`For ${companyName}`, rx, y, { width: rw, lineBreak: false, ellipsis: true });
  drawSignatureBox(doc, rx, y + 16, rw, 52, sig, { pendingText });
  doc.moveTo(rx, y + 84).lineTo(rx + rw, y + 84).lineWidth(0.6).strokeColor('#D6DCE5').stroke();
  doc.font(F(doc, 'regular')).fontSize(8).fill('#636158').text('Authorized Signatory', rx, y + 89, { width: rw, align: 'right', lineBreak: false });
  renderSignatureWithLocation(doc, sig, rx, y + 101, rw);
};
