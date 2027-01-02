import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLUEPRINT_SECTION_PREFIX, blueprintIntakeRows, callUrlFromNote } from '@/lib/portal/creativelab';

test('call link: first https URL only', () => {
  assert.equal(callUrlFromNote('Weekly call: https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(callUrlFromNote('see (https://meet.google.com/abc-defg-hij) thanks'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(callUrlFromNote('http://meet.google.com/abc'), null);
  assert.equal(callUrlFromNote('javascript:alert(1)'), null);
  assert.equal(callUrlFromNote(null), null);
  assert.equal(callUrlFromNote('no link here'), null);
});

test('blueprint rows: order, prefix, pre-fill and help me choose', () => {
  const rows = blueprintIntakeRows(
    {
      client: 'Test Co',
      sections: [
        { title: '1. Tell us about your work', note: null, items: [{ q: 'What do you sell?', answer: 'Funding help', source: 'intake' }, { q: 'Who buys it?', answer: '' }] },
        { title: '2. Where you post', note: 'Pick one to start.', items: [{ q: 'Where to post next?', answer: 'help me choose' }, { q: '', answer: 'x' }] },
      ],
    },
    10,
  );
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.sort_order), [10, 11, 12]);
  assert.equal(rows[0].section, `${BLUEPRINT_SECTION_PREFIX}Tell us about your work`);
  assert.equal(rows[0].answer, 'Funding help');
  assert.match(rows[0].help ?? '', /filled this in/);
  assert.equal(rows[1].answer, '');
  assert.equal(rows[1].help, null);
  assert.equal(rows[2].answer, '');
  assert.match(rows[2].help ?? '', /Jodi-Kay/);
  assert.ok(rows.every((r) => r.kind === 'longtext' && r.required === false));
});
