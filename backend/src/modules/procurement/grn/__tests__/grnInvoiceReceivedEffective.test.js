import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveInvoiceReceived } from '../grnInvoiceReceivedState.js';

const withInvoice = new Map([['g1', new Date()]]);

test('explicit Yes / No on a GRN is never overridden by what invoices exist', () => {
  assert.equal(effectiveInvoiceReceived({ _id: 'g1', invoiceReceived: false }, withInvoice), false);
  assert.equal(effectiveInvoiceReceived({ _id: 'g2', invoiceReceived: true }, new Map()), true);
});

test('a GRN saved before the field reads Yes only when a live invoice exists for it', () => {
  assert.equal(effectiveInvoiceReceived({ _id: 'g1' }, withInvoice), true);
  assert.equal(effectiveInvoiceReceived({ _id: 'g2' }, withInvoice), false);
  assert.equal(effectiveInvoiceReceived({ _id: 'g2' }, new Map()), false);
});
