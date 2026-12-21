/**
 * PO vendor phone — the PO accepts exactly what the Vendor Master accepts (30 characters).
 * Live bug: "Om Traders: vendorPhone length must be less than or equal to 20 characters long" when creating a PO,
 * because the Vendor Master allows 30 but the PO schemas stopped at 20. Pure validation + PDF rendering, no database.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';

import {
  createPoSchema, createMultiPoSchema, createFromItemsSchema, previewPoSchema, updatePoSchema, revisePoSchema,
} from '../purchaseOrder.validation.js';
import { createVendorSchema } from '../../../vendors/vendor.validation.js';
import { buildOtherPoPdfBuffer, buildJslPoPdfBuffer } from '../purchaseOrder.service.js';

const oid = '0123456789abcdef01234567';
// A phone of exactly n characters that starts and ends with a digit (so trim() never changes it).
const phoneOf = (n) => {
  const s = '+91 98765 43210, 98765 43211 / 98765 43212 / 98765 43213'.slice(0, n);
  return s.replace(/\D$/, '5');
};
const OM_TRADERS = '9876543210, 9876543211';
const line = { indentId: oid, itemName: 'Plastic Bag', quantity: 50, unit: 'Pcs', rate: 25, gstRate: 18 };
const base = { vendorId: oid, expectedDeliveryDate: '2026-12-28', items: [line] };
const SCHEMAS = {
  createPoSchema: { schema: createPoSchema, body: { ...base, indentId: oid } },
  createMultiPoSchema: { schema: createMultiPoSchema, body: { ...base, indentIds: [oid] } },
  createFromItemsSchema: { schema: createFromItemsSchema, body: base },
  revisePoSchema: { schema: revisePoSchema, body: base },
  previewPoSchema: { schema: previewPoSchema, body: base },
  updatePoSchema: { schema: updatePoSchema, body: { remarks: 'edit' } },
};
const errorOf = (schema, body) => schema.validate(body, { abortEarly: false }).error;

for (const [name, { schema, body }] of Object.entries(SCHEMAS)) {
  test(`${name}: vendor phones of 20, 21 and 30 characters are accepted; 31 is refused`, () => {
    for (const n of [0, 20, 21, 30]) {
      const phone = n ? phoneOf(n) : '';
      assert.equal(phone.length, n);
      assert.equal(errorOf(schema, { ...body, vendorPhone: phone }), undefined, `${n} characters`);
    }
    const tooLong = errorOf(schema, { ...body, vendorPhone: phoneOf(31) });
    assert.ok(tooLong, '31 characters is refused');
    assert.match(tooLong.message, /"?vendorPhone"? length must be less than or equal to 30 characters long/);
  });

  test(`${name}: the Om Traders contact format passes and is stored untouched`, () => {
    const { value, error } = schema.validate({ ...body, vendorPhone: OM_TRADERS });
    assert.equal(error, undefined);
    assert.equal(value.vendorPhone, OM_TRADERS);
  });
}

test('a blank or missing vendor phone is still allowed on every PO schema', () => {
  for (const { schema, body } of Object.values(SCHEMAS)) {
    assert.equal(errorOf(schema, body), undefined);
    assert.equal(errorOf(schema, { ...body, vendorPhone: null }), undefined);
  }
});

test('the PO limit equals the Vendor Master limit (30): what the master can store, a PO can carry', () => {
  const vendor = { name: 'Om Traders' };
  assert.equal(errorOf(createVendorSchema, { ...vendor, phone: phoneOf(30) }), undefined);
  assert.ok(errorOf(createVendorSchema, { ...vendor, phone: phoneOf(31) }), 'the master refuses 31');
});

test('other PO validation is unchanged: GST / PAN stay capped at 20', () => {
  assert.ok(errorOf(createFromItemsSchema, { ...base, vendorGST: 'x'.repeat(21) }));
  assert.ok(errorOf(createFromItemsSchema, { ...base, vendorPAN: 'x'.repeat(21) }));
  assert.equal(errorOf(createFromItemsSchema, { ...base, vendorGST: 'x'.repeat(20) }), undefined);
});

// Every string drawn while a builder runs (content streams are compressed).
const drawnText = async (fn) => {
  const seen = [];
  const orig = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function (str, ...rest) {
    if (!this._inSpy) seen.push(String(str));
    this._inSpy = true;
    try { return orig.call(this, str, ...rest); } finally { this._inSpy = false; }
  };
  try { await fn(); } finally { PDFDocument.prototype.text = orig; }
  return seen;
};

test('OTHER PO PDF prints a 30-character phone in full (not cut)', async () => {
  const phone = phoneOf(30);
  const po = {
    poNumber: 'AGL/PO-T/26-27', poFormatType: 'OTHER', poDate: new Date('2026-12-21'), vendorName: 'Om Traders', vendorPhone: phone,
    items: [{ itemName: 'Plastic Bag', quantity: 50, unit: 'Pcs', rate: 25, taxableAmount: 1250, gstRate: 18, taxAmount: 225, totalAmount: 1475 }],
    approvalStatus: 'DRAFT',
  };
  const text = await drawnText(() => buildOtherPoPdfBuffer(po, {}));
  assert.ok(text.some((t) => t.includes(phone)), `the PDF draws "${phone}"`);
});

test('JSL PO PDF renders with a 30-character phone on the PO', async () => {
  const po = {
    poNumber: 'AGL/PO-J/26-27', poFormatType: 'JSL', poDate: new Date('2026-12-21'), vendorName: 'Jindal Stainless Ltd', vendorPhone: phoneOf(30),
    items: [{ grade: 'J4', width: '1250', finish: '2B', quantity: 100, unit: 'Kgs', baseRate: 180, upfrontDiscount: 2, bonanzaDiscount: 1, finalPrice: 177, value: 17700 }],
    approvalStatus: 'DRAFT',
  };
  const buf = await buildJslPoPdfBuffer(po, {});
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});
