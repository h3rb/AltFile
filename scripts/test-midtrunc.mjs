import { test } from 'node:test';
import assert from 'node:assert/strict';
import { middleSplit } from '../ui/js/midtrunc.js';

const mono = (text) => [...text].length;
const out = (split) => (split ? split.head + '…' + split.tail : '');

test('middleSplit leaves fitting text alone', () => {
  assert.equal(middleSplit('short.txt', 40, mono), null);
  assert.equal(middleSplit('', 40, mono), null);
});

test('middleSplit keeps the head and tail of a long name', () => {
  const split = middleSplit('abcdefghijklmnopqrstuvwxyz', 12, mono);
  assert.ok(split);
  assert.ok(split.head.startsWith('a'));
  assert.ok(split.tail.endsWith('z'));
  assert.equal(mono(out(split)), 12);
  assert.ok(split.head.length > split.tail.length);
});

test('middleSplit reserves the extension of a filename', () => {
  const split = middleSplit('a-very-long-document-filename.txt', 16, mono);
  assert.ok(split);
  assert.ok(split.head.startsWith('a'));
  assert.ok(split.tail.endsWith('.txt'));
  assert.ok(mono(out(split)) <= 16);
});

test('middleSplit treats dotfiles as one name', () => {
  const split = middleSplit('.a-very-long-config-filename', 12, mono);
  assert.ok(split);
  assert.ok(split.head.startsWith('.'));
  assert.ok(mono(out(split)) <= 12);
});

test('middleSplit keeps the final path segment intact', () => {
  const split = middleSplit('C:/Users/herbg/Documents/Projects/readme.md', 28, mono);
  assert.ok(split);
  assert.ok(split.head.startsWith('C:/'));
  assert.ok(split.head.endsWith('/'));
  assert.ok(split.tail.endsWith('/readme.md'));
  assert.ok(mono(out(split)) <= 28);
});

test('middleSplit falls back to plain middle truncation when the segment is too long', () => {
  const split = middleSplit('C:/Users/herbg/' + 'x'.repeat(40), 20, mono);
  assert.ok(split);
  assert.ok(split.head.startsWith('C:/'));
  assert.ok(split.tail.endsWith('x'));
  assert.ok(mono(out(split)) <= 20);
});

test('middleSplit collapses to a bare ellipsis in a sliver of space', () => {
  const split = middleSplit('report.txt', 1, mono);
  assert.deepEqual(split, { head: '', tail: '' });
});

test('middleSplit returns null for unusable widths', () => {
  assert.equal(middleSplit('report.txt', 0, mono), null);
  assert.equal(middleSplit('report.txt', -5, mono), null);
});

test('middleSplit never splits surrogate pairs', () => {
  const text = 'folder-😀😀😀😀-name.txt';
  for (let width = 4; width <= mono(text); width += 1) {
    const split = middleSplit(text, width, mono);
    if (!split) continue;
    for (const part of [split.head, split.tail]) {
      assert.ok(!part.includes('\uFFFD'));
      assert.ok(!/^[\uDC00-\uDFFF]/.test(part));
      assert.ok(!/[\uD800-\uDBFF]$/.test(part));
    }
  }
});

test('middleSplit stays within budget across widths', () => {
  const text = 'C:/Users/herbg/AppData/Local/Temp/altfe-data/settings.json';
  for (let width = 4; width <= mono(text); width += 1) {
    const split = middleSplit(text, width, mono, 'path');
    if (!split) continue;
    assert.ok(mono(out(split)) <= width, `width ${width} produced ${out(split)}`);
  }
});
