/**
 * Manual round off of the Vendor Invoice total (Step 1.10) — the form's preview.
 * Mirrors backend/.../vendor-invoice/invoiceRoundOff.js, which is authoritative:
 * the server recomputes the adjustment from the mode and the calculated total, so
 * this only previews what will be saved. Always from the ORIGINAL calculated
 * amount (never from the last rounded one), in integer paise.
 */
export const ROUND_OFF = Object.freeze({ NONE: 'NONE', DOWN: 'DOWN', UP: 'UP' });

const toPaise = (n) => Math.round((Number(n) || 0) * 100);

export const applyRoundOff = (original, mode) => {
  const p = toPaise(original);
  let rounded = p;
  if (p > 0 && mode === ROUND_OFF.DOWN) rounded = Math.floor(p / 100) * 100;
  if (p > 0 && mode === ROUND_OFF.UP) rounded = Math.ceil(p / 100) * 100;
  return { original: p / 100, rounded: rounded / 100, adjustment: (rounded - p) / 100 };
};

/** "−₹0.40" / "+₹0.60" — the signed adjustment, for the Round Off captions. */
export const fmtAdjustment = (n) => {
  const v = Math.abs(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : '+'}₹${v}`;
};
