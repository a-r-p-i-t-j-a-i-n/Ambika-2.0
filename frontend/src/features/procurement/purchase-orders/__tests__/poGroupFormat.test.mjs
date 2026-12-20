// Run: node --test src/features/procurement/purchase-orders/__tests__/poGroupFormat.test.mjs  (from frontend/)
// The pure rules of "New PO by vendor: each vendor card is a PO in its own vendor's format" (poGroupFormat.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupFormatOf, hasJslSpec, jslRowProblem, jslValuesOf, carryJslFields, jslLinePayload, JSL_ROW_KEYS,
} from '../poGroupFormat.js';

test('format follows the vendor: Jindal → JSL, anyone else (or nobody) → OTHER', () => {
  assert.equal(groupFormatOf('Jindal Stainless Ltd'), 'JSL');
  assert.equal(groupFormatOf('JINDAL STAINLESS (HISAR) LTD'), 'JSL');
  assert.equal(groupFormatOf('Other Traders'), 'OTHER');
  assert.equal(groupFormatOf(''), 'OTHER');
  assert.equal(groupFormatOf(undefined), 'OTHER');
});

test('a JSL line needs a quantity and a spec (grade, width or finish); a row with no quantity is just left off', () => {
  assert.equal(hasJslSpec({ grade: ' ', width: '', finish: '' }), false);
  assert.equal(hasJslSpec({ finish: '2B' }), true);
  assert.equal(jslRowProblem({ itemName: 'Coil', quantity: '', grade: '' }), '');
  assert.equal(jslRowProblem({ itemName: 'Coil', quantity: 0 }), '');
  assert.match(jslRowProblem({ itemName: 'Coil', quantity: 5, grade: '', width: '', finish: '' }), /Grade, Width or Finish of "Coil"/);
  assert.equal(jslRowProblem({ itemName: 'Coil', quantity: 5, grade: '304' }), '');
});

test('typed JSL amounts must be numbers, 0 or more; an empty discount is "none entered", never an error', () => {
  const ok = { itemName: 'C', quantity: 5, grade: '304', baseRate: 180, upfrontDiscount: '', bonanzaDiscount: 3 };
  assert.equal(jslRowProblem(ok), '');
  assert.match(jslRowProblem({ ...ok, upfrontDiscount: -1 }), /Upfront Discount of "C"/);
  assert.match(jslRowProblem({ ...ok, bonanzaDiscount: 'abc' }), /Bonanza Discount of "C"/);
  assert.match(jslRowProblem({ ...ok, baseRate: -5 }), /Base Rate of "C"/);
});

test('JSL values are read from the single JSL form row (unit = JSL unit) or from a card row that was initialised', () => {
  const form = { grade: '304', width: '1250', finish: '2B', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, unit: 'MT' };
  assert.deepEqual(jslValuesOf(form, 'JSL'), { grade: '304', width: '1250', finish: '2B', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, jslUnit: 'MT' });
  assert.equal(jslValuesOf({ itemName: 'x', rate: 5 }, 'OTHER'), null);          // a plain OTHER row has none
  const card = { jslInit: true, grade: 'J4', baseRate: 99, jslUnit: 'Kgs' };
  assert.equal(jslValuesOf(card, 'OTHER').grade, 'J4');
  assert.deepEqual(Object.keys(jslValuesOf(card, 'OTHER')), JSL_ROW_KEYS);
});

test('a format flip keeps what was typed: JSL form → cards and cards → JSL form', () => {
  const form = { grade: '304', width: '1219', finish: 'BA', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, unit: 'MT' };
  const otherFresh = { itemName: 'Coil', quantity: 9, rate: '', unit: 'Pcs' };
  const toCards = carryJslFields(form, 'JSL', otherFresh, 'OTHER');
  assert.equal(toCards.jslInit, true);
  assert.equal(toCards.upfrontDiscount, 2);
  assert.equal(toCards.jslUnit, 'MT');
  assert.equal(toCards.unit, 'Pcs');                                              // the OTHER unit is not touched
  const jslFresh = { grade: 'Coil', width: '', finish: '', baseRate: 0, unit: 'Kgs' };
  const back = carryJslFields(toCards, 'OTHER', jslFresh, 'JSL');
  assert.deepEqual([back.grade, back.width, back.finish, back.baseRate, back.upfrontDiscount, back.bonanzaDiscount, back.unit], ['304', '1219', 'BA', 180, 2, 1, 'MT']);
  // nothing typed before → the fresh row is returned as is
  assert.equal(carryJslFields({ itemName: 'x' }, 'OTHER', jslFresh, 'JSL'), jslFresh);
});

test('the JSL line payload carries every JSL field; blank amounts go as 0 only in the number, never in the form', () => {
  const p = jslLinePayload({ grade: ' 304 ', width: '1250', finish: '2B', itemName: ' Coil ', quantity: '5', baseRate: '180', upfrontDiscount: '', bonanzaDiscount: '3', indentItemId: 'i1' }, 'Kgs');
  assert.deepEqual([p.grade, p.itemName, p.quantity, p.unit, p.baseRate, p.upfrontDiscount, p.bonanzaDiscount, p.indentItemId], ['304', 'Coil', 5, 'Kgs', 180, 0, 3, 'i1']);
});
