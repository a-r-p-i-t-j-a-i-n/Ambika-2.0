/**
 * Manual Round Off for a Vendor Invoice (Step 1.10) — pure, no DB.
 *
 * The user may round the calculated invoice total DOWN or UP to the whole rupee.
 * It is applied ONCE, to the invoice-level total (after the lines are summed, never
 * per line), always from the ORIGINAL calculated amount — so repeated clicks,
 * switching modes and recalculation after an edit can never accumulate.
 *
 * The stored `invoiceAmount` is the FINAL (rounded) amount: net payable, the
 * voucher snapshot, MD approval, Tally and Final Payment all read it unchanged,
 * which is what guarantees the adjustment is applied exactly once. The original is
 * always `invoiceAmount − roundOffAmount`. Money is handled in integer paise.
 */

export const ROUND_OFF_MODE = Object.freeze({ NONE: 'NONE', DOWN: 'DOWN', UP: 'UP' });
export const ROUND_OFF_MODES = Object.values(ROUND_OFF_MODE);

const toPaise = (n) => Math.round((Number(n) || 0) * 100);
const fromPaise = (p) => p / 100;

/** Unknown / empty → NONE. Anything else must be a known mode (Joi checks the API input first). */
export const normalizeRoundOffMode = (mode) => {
  if (mode == null || mode === '') return ROUND_OFF_MODE.NONE;
  const m = String(mode).toUpperCase();
  if (!ROUND_OFF_MODES.includes(m)) throw new RangeError(`Unknown round-off mode "${mode}"`);
  return m;
};

/**
 * @param {number} originalAmount the calculated invoice total, before any round off
 * @param {string} [mode] NONE | DOWN | UP
 * @returns {{ mode: string, originalAmount: number, roundedAmount: number, roundOffAmount: number }}
 *   roundOffAmount = roundedAmount − originalAmount (negative = rounded down), |it| < ₹1.
 *   A zero or negative total is never rounded (existing validations still apply).
 */
export const applyRoundOff = (originalAmount, mode) => {
  const m = normalizeRoundOffMode(mode);
  const p = toPaise(originalAmount);
  let rounded = p;
  if (p > 0 && m === ROUND_OFF_MODE.DOWN) rounded = Math.floor(p / 100) * 100;
  if (p > 0 && m === ROUND_OFF_MODE.UP) rounded = Math.ceil(p / 100) * 100;
  return {
    mode: m,
    originalAmount: fromPaise(p),
    roundedAmount: fromPaise(rounded),
    roundOffAmount: fromPaise(rounded - p),
  };
};

/** Round Down of a positive total below ₹1 would make the invoice ₹0 — not allowed. */
export const roundsToZero = (r) => r.originalAmount > 0 && r.roundedAmount <= 0;
