import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRoundOff, roundsToZero, normalizeRoundOffMode, ROUND_OFF_MODES } from '../invoiceRoundOff.js';

const r = (amount, mode) => {
  const x = applyRoundOff(amount, mode);
  return [x.roundedAmount, x.roundOffAmount];
};

test('spec examples — DOWN / UP from the calculated amount', () => {
  assert.deepEqual(r(1500.40, 'DOWN'), [1500, -0.4]);
  assert.deepEqual(r(1500.40, 'UP'), [1501, 0.6]);
  assert.deepEqual(r(1500.90, 'DOWN'), [1500, -0.9]);
  assert.deepEqual(r(1500.01, 'UP'), [1501, 0.99]);
  assert.deepEqual(r(212.40, 'DOWN'), [212, -0.4]);
  assert.deepEqual(r(212.40, 'UP'), [213, 0.6]);
});

test('a whole-rupee total has no adjustment in any mode', () => {
  for (const m of ROUND_OFF_MODES) assert.deepEqual(r(1500, m), [1500, 0]);
});

test('NONE / missing mode keeps the calculated amount exactly', () => {
  assert.deepEqual(r(1500.40, 'NONE'), [1500.4, 0]);
  assert.deepEqual(r(1500.40, undefined), [1500.4, 0]);
  assert.deepEqual(r(1500.40, null), [1500.4, 0]);
  assert.deepEqual(r(1500.40, ''), [1500.4, 0]);
});

test('no floating-point drift on awkward amounts (integer paise)', () => {
  // 1.1 * 3 = 3.3000000000000003, 0.07 * 100 = 7.000000000000001 …
  assert.deepEqual(r(3.3000000000000003, 'UP'), [4, 0.7]);
  assert.deepEqual(r(3.3000000000000003, 'DOWN'), [3, -0.3]);
  assert.deepEqual(r(1234.57, 'DOWN'), [1234, -0.57]);
  assert.deepEqual(r(0.29, 'UP'), [1, 0.71]);
  assert.deepEqual(r(8.2, 'DOWN'), [8, -0.2]);
  assert.deepEqual(r(8.2, 'UP'), [9, 0.8]);
});

test('the adjustment is always < ₹1 and sums back to the original', () => {
  for (let paise = 1; paise <= 100000; paise += 7) {
    const original = paise / 100;
    for (const m of ['DOWN', 'UP']) {
      const x = applyRoundOff(original, m);
      assert.ok(Math.abs(x.roundOffAmount) < 1, `${original} ${m}`);
      assert.equal(Math.round(x.roundedAmount * 100) % 100, 0, `whole rupee ${original} ${m}`);
      assert.equal(Math.round((x.originalAmount + x.roundOffAmount) * 100), Math.round(x.roundedAmount * 100));
    }
  }
});

test('always from the original: repeated / switched modes never accumulate', () => {
  const original = 663.2;
  const down = applyRoundOff(original, 'DOWN');
  const up = applyRoundOff(original, 'UP');
  // "click" many times, alternating — each click recomputes from the original
  let last;
  for (let i = 0; i < 25; i += 1) last = applyRoundOff(original, i % 2 ? 'UP' : 'DOWN');
  assert.equal(last.roundedAmount, down.roundedAmount);
  assert.equal(down.roundedAmount, 663);
  assert.equal(up.roundedAmount, 664);
  // the stored pair recovers the original: final − roundOff
  assert.equal(Math.round((up.roundedAmount - up.roundOffAmount) * 100) / 100, original);
});

test('zero / negative totals are never rounded; round down below ₹1 is flagged', () => {
  assert.deepEqual(r(0, 'UP'), [0, 0]);
  assert.deepEqual(r(0, 'DOWN'), [0, 0]);
  assert.deepEqual(r(-12.5, 'UP'), [-12.5, 0]);
  assert.equal(roundsToZero(applyRoundOff(0.4, 'DOWN')), true);
  assert.equal(roundsToZero(applyRoundOff(0.4, 'UP')), false);
  assert.equal(roundsToZero(applyRoundOff(0, 'DOWN')), false);
  assert.equal(roundsToZero(applyRoundOff(1, 'DOWN')), false);
});

test('unknown mode is rejected, not treated as NONE', () => {
  assert.equal(normalizeRoundOffMode('down'), 'DOWN');
  assert.throws(() => normalizeRoundOffMode('SIDEWAYS'), RangeError);
  assert.throws(() => applyRoundOff(10.5, 'ROUND'), RangeError);
});

test('round off is applied once on the invoice total, not per line', () => {
  const lines = [212.40, 350.40, 100.40];
  const total = Math.round(lines.reduce((a, b) => a + b, 0) * 100) / 100; // 663.20
  assert.equal(total, 663.2);
  assert.equal(applyRoundOff(total, 'DOWN').roundedAmount, 663);
  assert.equal(applyRoundOff(total, 'UP').roundedAmount, 664);
  // per-line rounding down would have given 662 — the cumulative error being avoided
  assert.equal(lines.reduce((a, b) => a + Math.floor(b), 0), 662);
});
