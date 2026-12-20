/**
 * New PO by vendor: every vendor card is its own PO, in the format of ITS vendor — Jindal → JSL (grade / width /
 * finish, base rate, upfront + bonanza discounts, GST 18%), any other vendor → OTHER (item / rate / GST). The rules
 * here are pure (no React) so they can be tested; PurchaseOrderFormDrawer.jsx wires them to the form.
 *
 * A row on a Jindal card carries its JSL fields next to the OTHER ones, so an item that moves between vendors
 * keeps what the user typed for each format. Nothing is invented: a value the item name / catalog does not give
 * stays blank for the user to enter, and a discount left empty is exactly "no discount entered" (the server reads
 * it as 0, as it does on the single-vendor JSL form).
 */
import { isJslVendorName } from './itemVendor.js';

/** The PO format a vendor's PO uses: Jindal → 'JSL', every other vendor → 'OTHER'. */
export const groupFormatOf = (vendorName) => (isJslVendorName(vendorName) ? 'JSL' : 'OTHER');

/** The fields only a JSL line has. `jslUnit` is the JSL unit (Kgs / MT / …) — the OTHER `unit` stays untouched. */
export const JSL_ROW_KEYS = ['grade', 'width', 'finish', 'baseRate', 'upfrontDiscount', 'bonanzaDiscount', 'jslUnit'];

/** Grade, width or finish given (the single-vendor JSL form's own rule for a usable line). */
export const hasJslSpec = (it) => Boolean(String(it?.grade || '').trim() || String(it?.width || '').trim() || String(it?.finish || '').trim());

const MONEY_FIELDS = [['baseRate', 'Base Rate'], ['upfrontDiscount', 'Upfront Discount'], ['bonanzaDiscount', 'Bonanza Discount']];

/**
 * Why a row on a Jindal card cannot be saved ('' = it can; a row with no quantity is simply left off the PO,
 * as on the Other cards). The same rules as the single-vendor JSL form (a line needs a spec and a quantity), and
 * a typed amount must be a number, not negative.
 */
export const jslRowProblem = (it) => {
  if (!(Number(it?.quantity) > 0)) return '';
  const name = it.itemName || 'item';
  if (!hasJslSpec(it)) return `Enter the Grade, Width or Finish of "${name}"`;
  for (const [key, label] of MONEY_FIELDS) {
    const raw = it[key];
    if (raw === '' || raw == null) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return `${label} of "${name}" must be a number, 0 or more`;
  }
  return '';
};

/** The JSL values of a row (either the single JSL form's row — `unit` is the JSL unit — or a card row), else null. */
export const jslValuesOf = (row, rowFormat) => {
  if (!row) return null;
  if (rowFormat === 'JSL') {
    return {
      grade: row.grade ?? '', width: row.width ?? '', finish: row.finish ?? '',
      baseRate: row.baseRate ?? '', upfrontDiscount: row.upfrontDiscount ?? '', bonanzaDiscount: row.bonanzaDiscount ?? '',
      jslUnit: row.unit || '',
    };
  }
  if (!row.jslInit) return null;
  return Object.fromEntries(JSL_ROW_KEYS.map((k) => [k, row[k] ?? '']));
};

/**
 * The form switches between the single-vendor JSL form (every item to Jindal) and the by-vendor cards as vendors
 * are picked. `fresh` is the row built for the new shape; this puts back what the user typed for the old one,
 * so a format flip never loses grade / width / finish / rate / discounts.
 */
export const carryJslFields = (prevRow, prevFormat, fresh, toFormat) => {
  const jsl = jslValuesOf(prevRow, prevFormat);
  if (!jsl) return fresh;
  if (toFormat === 'JSL') return { ...fresh, ...jsl, unit: jsl.jslUnit || fresh.unit, manual: true, rateMatched: true };
  return { ...fresh, ...jsl, jslInit: true };
};

/** One JSL line as the server takes it (the single-vendor form and a Jindal card send the same shape). */
export const jslLinePayload = (it, unit) => ({
  grade: String(it.grade || '').trim(),
  width: String(it.width || '').trim(),
  finish: String(it.finish || '').trim(),
  itemName: String(it.itemName || '').trim(),
  skuCode: String(it.skuCode || '').trim(),
  skuId: it.skuId || undefined,
  indentId: it.indentId || undefined,
  indentNumber: it.indentNumber || '',
  indentItemId: it.indentItemId || undefined,
  indentItemDisplayNumber: it.indentItemDisplayNumber || '',
  quantity: Number(it.quantity),
  unit: unit || 'Kgs',
  baseRate: Number(it.baseRate) || 0,
  upfrontDiscount: Number(it.upfrontDiscount) || 0,
  bonanzaDiscount: Number(it.bonanzaDiscount) || 0,
});
