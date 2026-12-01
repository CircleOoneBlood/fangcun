import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareLines} from '../src/course/line-diff.js';

test('keeps intervening matches, repeated lines, blank lines and trailing newline', () => {
  const old = '标题\n重复\nA\n重复\nB\n', next = '标题\n重复\nC\n重复\nD\n';
  const lines = compareLines(old, next);
  assert.deepEqual(lines.map(v => v.kind), ['same','same','remove','add','same','remove','add','same']);
  assert.equal(lines.filter(v => v.kind !== 'add').map(v => v.text).join('\n'), old);
  assert.equal(lines.filter(v => v.kind !== 'remove').map(v => v.text).join('\n'), next);
});

test('distinguishes a missing value from a present empty source', () => {
  assert.deepEqual(compareLines(null, ''), [{kind:'add',text:''}]);
  assert.deepEqual(compareLines('', null), [{kind:'remove',text:''}]);
});

test('large replacements keep every input line without a quadratic table', () => {
  const old = Array.from({length: 1000}, (_,i) => '前'+i).join('\n');
  const next = Array.from({length: 1100}, (_,i) => '后'+i).join('\n');
  const lines = compareLines(old, next);
  assert.equal(lines.filter(v => v.kind === 'remove').length, 1000);
  assert.equal(lines.filter(v => v.kind === 'add').length, 1100);
});
