/**
 * GRN Proof (grn/grnProofDocs.js) — several files per GRN, `challanDocument` = the first,
 * older GRNs (single document only) read and behave as before. Pure, no DB.
 *
 *   node --test "src/**\/__tests__/*.test.js"      (npm test)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stampGrnDocs, grnProofOf, grnProofForCreate, wantedGrnProof, grnProofFields, grnProofChanged,
} from '../grnProofDocs.js';
import { headerPatchOf } from '../grn.service.js';

const f = (n, extra = {}) => ({ fileName: `${n}.pdf`, fileUrl: `/u/${n}.pdf`, fileType: 'application/pdf', ...extra });
const urls = (l) => l.map((d) => d.fileUrl);

test('stampGrnDocs keeps real files once each, at most 10, and a known upload time', () => {
  const when = new Date('2026-01-02T00:00:00Z');
  const out = stampGrnDocs([f('a'), f('a'), { fileName: 'x', fileUrl: '' }, null, f('b')], { existing: [f('a', { uploadedAt: when })], now: new Date('2026-12-28T00:00:00Z') });
  assert.deepEqual(urls(out), ['/u/a.pdf', '/u/b.pdf']);
  assert.equal(out[0].uploadedAt, when);
  assert.equal(out[1].uploadedAt.toISOString(), '2026-12-28T00:00:00.000Z');
  assert.equal(stampGrnDocs(Array.from({ length: 14 }, (_, i) => f(`n${i}`))).length, 10);
  assert.deepEqual(stampGrnDocs(undefined), []);
});

test('a GRN reads its list; an older GRN reads its one document as a list of one', () => {
  assert.deepEqual(urls(grnProofOf({ challanDocuments: [f('a'), f('b')], challanDocument: f('a') })), ['/u/a.pdf', '/u/b.pdf']);
  assert.deepEqual(urls(grnProofOf({ challanDocument: f('old') })), ['/u/old.pdf']);
  assert.deepEqual(grnProofOf({ challanDocument: {} }), []);
  assert.deepEqual(grnProofOf({}), []);
});

test('create: the list wins and challanDocument is its first; a lone document is a list of one', () => {
  const a = grnProofForCreate({ challanDocuments: [f('a'), f('b')] });
  assert.deepEqual(urls(a.challanDocuments), ['/u/a.pdf', '/u/b.pdf']);
  assert.equal(a.challanDocument.fileUrl, '/u/a.pdf');
  const b = grnProofForCreate({ challanDocument: f('solo') });
  assert.deepEqual(urls(b.challanDocuments), ['/u/solo.pdf']);
  assert.deepEqual(grnProofForCreate({}), { challanDocuments: [], challanDocument: undefined });
});

test('update: the whole list replaces; removed files drop out; challanDocument follows the first', () => {
  const grn = { challanDocuments: [f('a'), f('b'), f('c')], challanDocument: f('a') };
  const w = wantedGrnProof({ challanDocuments: [f('b'), f('c'), f('d')] }, grn);
  assert.deepEqual(urls(w), ['/u/b.pdf', '/u/c.pdf', '/u/d.pdf']);
  assert.equal(grnProofFields(w).challanDocument.fileUrl, '/u/b.pdf');
  assert.deepEqual(grnProofFields([]), { challanDocuments: [], challanDocument: {} });
  assert.equal(grnProofChanged(w, grn), true);
  assert.equal(grnProofChanged(wantedGrnProof({ challanDocuments: [f('a'), f('b'), f('c')] }, grn), grn), false);
});

test('older caller sending only challanDocument: same first file → list untouched; other file → replaces; empty → clears; none → no change', () => {
  const grn = { challanDocuments: [f('a'), f('b')], challanDocument: f('a') };
  assert.deepEqual(urls(wantedGrnProof({ challanDocument: f('a') }, grn)), ['/u/a.pdf', '/u/b.pdf']);
  assert.equal(grnProofChanged(wantedGrnProof({ challanDocument: f('a') }, grn), grn), false);
  assert.deepEqual(urls(wantedGrnProof({ challanDocument: f('z') }, grn)), ['/u/z.pdf']);
  assert.deepEqual(wantedGrnProof({ challanDocument: {} }, grn), []);
  assert.equal(wantedGrnProof({}, grn), null);
  assert.equal(grnProofChanged(null, grn), false);
  // a GRN with only the older single field
  const old = { challanDocument: f('old') };
  assert.equal(grnProofChanged(wantedGrnProof({ challanDocument: f('old') }, old), old), false);
  assert.deepEqual(urls(wantedGrnProof({ challanDocuments: [f('old'), f('new')] }, old)), ['/u/old.pdf', '/u/new.pdf']);
});

test('completed-GRN correction (headerPatchOf): adding a file patches both fields; same files patch nothing', () => {
  const grn = { challanDocuments: [f('a')], challanDocument: f('a'), invoiceDocument: {} };
  const p = headerPatchOf({ challanDocuments: [f('a'), f('b')] }, grn);
  assert.deepEqual(urls(p.challanDocuments), ['/u/a.pdf', '/u/b.pdf']);
  assert.equal(p.challanDocument.fileUrl, '/u/a.pdf');
  assert.deepEqual(headerPatchOf({ challanDocuments: [f('a')] }, grn), {});
  assert.deepEqual(headerPatchOf({ challanDocument: f('a') }, grn), {});
  assert.deepEqual(urls(headerPatchOf({ challanDocument: f('z') }, grn).challanDocuments), ['/u/z.pdf']);
});
