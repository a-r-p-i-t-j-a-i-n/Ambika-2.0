import test from 'node:test';
import assert from 'node:assert/strict';

import { releaseDraftsById, applyReleaseDraft, messageToHtml } from '../poReleaseEmailDraft.js';

const resolved = { to: ['vendor@a.com'], cc: ['acc@a.com'], bcc: [] };

test('no Preview changes: the Vendor Master email and the default subject/message', () => {
  assert.deepEqual(applyReleaseDraft(resolved, undefined), { ...resolved, subject: null, message: null });
});

test('Preview changes replace the lists the user sent', () => {
  const out = applyReleaseDraft(resolved, {
    to: ['vendor@a.com', ' Sales@A.com '], cc: [], bcc: ['boss@b.com', 'BOSS@b.com'],
    subject: '  PO for you ', message: 'Dear Sir,\nPlease see the PO.',
  });
  assert.deepEqual(out.to, ['vendor@a.com', 'sales@a.com']);
  assert.deepEqual(out.cc, []); // every CC removed
  assert.deepEqual(out.bcc, ['boss@b.com']);
  assert.equal(out.subject, 'PO for you');
  assert.equal(out.message, 'Dear Sir,\nPlease see the PO.');
});

test('a list the user did not send keeps the Vendor Master value; blank subject/message → defaults', () => {
  const out = applyReleaseDraft(resolved, { cc: ['x@y.com'], subject: '  ', message: '' });
  assert.deepEqual(out.to, ['vendor@a.com']);
  assert.deepEqual(out.cc, ['x@y.com']);
  assert.equal(out.subject, null);
  assert.equal(out.message, null);
});

test('drafts by PO id; message text becomes safe HTML', () => {
  const map = releaseDraftsById([{ poId: 'a1', cc: [] }, { cc: ['no-id@x.com'] }, null]);
  assert.equal(map.size, 1);
  assert.ok(map.has('a1'));
  assert.equal(messageToHtml(' Qty <5> & more\nThanks '), 'Qty &lt;5&gt; &amp; more<br/>Thanks');
});
