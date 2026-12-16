// Run: node --test src/features/procurement/purchase-orders/__tests__/itemVendor.test.mjs  (from frontend/)
// The pure rules behind the PO form's "Select Previous Vendor" / "Add New Vendor" (itemVendor.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isLockedRow, isPreselectedRow, fixedVendorOf, assignedVendorsOf, activeVendors,
  previousVendorOptions, newVendorOptions, previousVendorCaption,
  isJslVendorName, effectiveItemVendorId, autoPoFormatOf,
} from '../itemVendor.js';

const V = (id, name, extra = {}) => ({ _id: id, name, ...extra });
const MASTER = [V('a', 'Alpha'), V('b', 'Beta'), V('c', 'Gamma', { isActive: false }), V('d', 'Delta', { isActive: true })];
const row = (o = {}) => ({ indentItemId: 'i1', vendorState: 'MISSING', vendorId: null, ...o });
const prev = (vendorId, extra = {}) => ({ vendorId, vendorName: vendorId, poCount: 1, lastPoNumber: `PO-${vendorId}`, lastPoDate: '2026-10-01', lastRate: 95, ...extra });

test('locked = approved with the quotation; preselected = picked on a Quote Required = No item; neither for a row with no vendor', () => {
  const locked = row({ vendorState: 'SET', vendorId: 'a', vendorSource: 'APPROVED_QUOTATION' });
  const pre = row({ vendorState: 'SET', vendorId: 'a', vendorSource: 'PO_PREPARATION' });
  assert.equal(isLockedRow(locked), true);
  assert.equal(isPreselectedRow(locked), false);
  assert.equal(isLockedRow(pre), false);
  assert.equal(isPreselectedRow(pre), true);
  for (const none of [row(), row({ vendorState: 'UNASSIGNED' }), row({ vendorState: 'SET', vendorId: null, vendorSource: 'PO_PREPARATION' }), undefined, null]) {
    assert.equal(isLockedRow(none), false);
    assert.equal(isPreselectedRow(none), false);
  }
});

test('only a LOCKED vendor fixes the PO vendor (a preselection does not); two locked vendors conflict', () => {
  const locked = (id, name) => row({ indentItemId: id, vendorState: 'SET', vendorId: id, vendorName: name, vendorSource: 'APPROVED_QUOTATION' });
  const pre = row({ indentItemId: 'p', vendorState: 'SET', vendorId: 'z', vendorName: 'Zeta', vendorSource: 'PO_PREPARATION' });
  assert.equal(fixedVendorOf([pre]), null);
  assert.equal(fixedVendorOf([row()]), null);
  assert.deepEqual(fixedVendorOf([locked('a', 'Alpha'), pre]), { conflict: false, vendorId: 'a', vendorName: 'Alpha', vendorSource: 'APPROVED_QUOTATION' });
  assert.deepEqual(fixedVendorOf([locked('a', 'Alpha'), locked('b', 'Beta')]), { conflict: true, vendors: ['Alpha', 'Beta'] });
});

test('active vendors: inactive ones are never offered', () => {
  assert.deepEqual(activeVendors(MASTER).map((v) => v.name), ['Alpha', 'Beta', 'Delta']);
  assert.deepEqual(activeVendors([null, undefined, { name: 'no id' }]), []);
  assert.deepEqual(activeVendors(undefined), []);
});

test('Select Previous Vendor: the row\'s purchase-history vendors, active ones only, server order kept, purchase reference attached', () => {
  const r = row({ previousVendors: [prev('b'), prev('c'), prev('a', { poCount: 2 }), prev('gone')] });
  const opts = previousVendorOptions(r, MASTER);
  assert.deepEqual(opts.map((o) => o.name), ['Beta', 'Alpha']); // Gamma inactive, 'gone' not in the master
  assert.equal(opts[0]._previous.lastPoNumber, 'PO-b');
  assert.equal(opts[1]._previous.poCount, 2);
  // nothing in the history, or the master not loaded yet → nothing offered (and nothing selected)
  assert.deepEqual(previousVendorOptions(row(), MASTER), []);
  assert.deepEqual(previousVendorOptions(r, []), []);
});

test('Add New Vendor: every active Vendor Master vendor, whether or not it ever supplied the item', () => {
  const r = row({ previousVendors: [prev('b')] });
  const all = newVendorOptions(MASTER).map((o) => o.name);
  assert.deepEqual(all, ['Alpha', 'Beta', 'Delta']);
  // the item's own history does not narrow it: Alpha never supplied this item (history = Beta only) and is still offered,
  // and an item with NO history has no previous vendor yet offers every active vendor
  assert.deepEqual(previousVendorOptions(r, MASTER).map((o) => o.name), ['Beta']);
  assert.ok(all.includes('Alpha') && all.includes('Delta'));
  assert.equal(previousVendorOptions(row(), MASTER).length, 0);
});

test('purchase reference caption: last PO, date, rate and PO count — only what is known', () => {
  const fmt = (d) => `D(${d})`;
  assert.equal(previousVendorCaption(prev('b', { poCount: 3 }), fmt), 'Last PO PO-b · D(2026-10-01) · ₹95 · 3 POs');
  assert.equal(previousVendorCaption(prev('b'), fmt), 'Last PO PO-b · D(2026-10-01) · ₹95');
  assert.equal(previousVendorCaption({ lastPoNumber: 'PO-7' }, fmt), 'Last PO PO-7');
  assert.equal(previousVendorCaption({ lastRate: 0, poCount: 1 }, fmt), '');
  assert.equal(previousVendorCaption(undefined, fmt), '');
});

test('assignedVendorsOf still lists every vendor already fixed or preselected for ready rows', () => {
  const rows = [
    row({ indentItemId: '1', vendorState: 'SET', vendorId: 'a', vendorName: 'Alpha', vendorSource: 'APPROVED_QUOTATION' }),
    row({ indentItemId: '2', vendorState: 'SET', vendorId: 'a', vendorName: 'Alpha', vendorSource: 'PO_PREPARATION' }),
    row({ indentItemId: '3' }),
  ];
  const g = assignedVendorsOf(rows);
  assert.equal(g.length, 1);
  assert.equal(g[0].items.length, 2);
});

// ── Automatic PO format: Jindal → JSL, anything else → Other ──
const JIND = 'j1';
const names = { j1: 'Jindal Stainless Ltd', o1: 'Other Traders', o2: 'Beta Metals' };
const nameOf = (id, r) => names[id] || (String(r.vendorId) === id ? r.vendorName : '');
const locked = (id, extra = {}) => row({ indentItemId: 'i' + id, vendorState: 'SET', vendorId: id, vendorName: names[id], vendorSource: 'APPROVED_QUOTATION', ...extra });
const pre = (id, extra = {}) => row({ indentItemId: 'p' + id, vendorState: 'SET', vendorId: id, vendorName: names[id], vendorSource: 'PO_PREPARATION', ...extra });
const open = (n) => row({ indentItemId: 'n' + n, vendorState: 'UNASSIGNED' });

test('Jindal is recognised by the same name rule the server uses', () => {
  assert.equal(isJslVendorName('Jindal Stainless Ltd'), true);
  assert.equal(isJslVendorName('JINDAL STAINLESS (HISAR) LTD'), true);
  assert.equal(isJslVendorName('Other Traders'), false);
  assert.equal(isJslVendorName(''), false);
  assert.equal(isJslVendorName(null), false);
});

test('effective vendor: locked > own pick > preselection; nothing is inferred', () => {
  assert.equal(effectiveItemVendorId(locked('j1'), { ij1: 'o1' }), 'j1'); // a locked vendor cannot be overridden
  assert.equal(effectiveItemVendorId(pre('o1'), { po1: 'j1' }), 'j1');    // the user's pick wins over a preselection
  assert.equal(effectiveItemVendorId(pre('o1')), 'o1');
  assert.equal(effectiveItemVendorId(open(1)), '');
  assert.equal(effectiveItemVendorId(open(1), { n1: '' }), '');            // "Change vendor" → none yet
});

test('auto format: all items to Jindal → JSL; one other vendor or none yet → OTHER; nothing selected → no opinion', () => {
  assert.equal(autoPoFormatOf([], {}, nameOf), null);
  assert.equal(autoPoFormatOf([locked('j1')], {}, nameOf), 'JSL');
  assert.equal(autoPoFormatOf([locked('j1'), pre('j1')], {}, nameOf), 'JSL');
  assert.equal(autoPoFormatOf([locked('o1')], {}, nameOf), 'OTHER');
  assert.equal(autoPoFormatOf([open(1)], {}, nameOf), 'OTHER');                       // no vendor yet — never guessed
  assert.equal(autoPoFormatOf([locked('j1'), locked('o1')], {}, nameOf), 'OTHER');     // mixed: one PO, one format — Other
  assert.equal(autoPoFormatOf([locked('j1'), open(2)], {}, nameOf), 'OTHER');
});

test('auto format follows the vendor when it is picked or changed on the form', () => {
  const item = open(1);
  assert.equal(autoPoFormatOf([item], {}, nameOf), 'OTHER');
  assert.equal(autoPoFormatOf([item], { n1: 'j1' }, nameOf), 'JSL');    // Other → Jindal
  assert.equal(autoPoFormatOf([item], { n1: 'o2' }, nameOf), 'OTHER');  // Jindal → Other
  const preJ = pre('j1');
  assert.equal(autoPoFormatOf([preJ], {}, nameOf), 'JSL');
  assert.equal(autoPoFormatOf([preJ], { pj1: 'o1' }, nameOf), 'OTHER');
  // vendor list not loaded yet: a picked id has no name → Other, never a temporary JSL
  assert.equal(autoPoFormatOf([item], { n1: 'j1' }, () => ''), 'OTHER');
});
