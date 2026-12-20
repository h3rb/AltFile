import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listingChanged, listingEntryDiff, normalizePathKey } from '../ui/js/util.js';

const entry = (path, modified = 1, size = 10) => ({
  path,
  name: path.split(/[\\/]/).pop(),
  isDir: false,
  sortKey: '',
  kind: 'file',
  ext: 'txt',
  size,
  modified,
  created: modified,
});

test('normalizes root and trailing separators', () => {
  assert.equal(normalizePathKey('C:\\Folder\\'), 'c:\\folder');
  assert.equal(normalizePathKey('C:/Folder/'), 'c:/folder');
  assert.equal(normalizePathKey('/'), '/');
  assert.equal(normalizePathKey(''), '');
});

test('detects added, removed, and changed entries by path', () => {
  const previous = [entry('C:\\Dir\\a.txt'), entry('C:\\Dir\\b.txt'), entry('C:\\Dir\\c.txt')];
  const next = [entry('C:\\Dir\\a.txt'), entry('C:\\Dir\\B.TXT', 2), entry('C:\\Dir\\d.txt')];
  const diff = listingEntryDiff(previous, next);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].path, 'C:\\Dir\\d.txt');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].path, 'C:\\Dir\\c.txt');
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].after.path, 'C:\\Dir\\B.TXT');
  assert.equal(diff.same, false);
});

test('treats identical listings as unchanged even with new object instances', () => {
  const previous = { path: 'C:\\Dir', parent: 'C:\\', entries: [entry('C:\\Dir\\a.txt')], truncated: false, git: null };
  const next = { path: 'C:\\Dir', parent: 'C:\\', entries: [entry('C:\\Dir\\a.txt')], truncated: false, git: null };
  assert.equal(listingChanged(previous, next), false);
});

test('detects metadata and git changes without entry changes', () => {
  const base = { path: 'C:\\Dir', parent: 'C:\\', entries: [entry('C:\\Dir\\a.txt')], truncated: false, git: { branch: 'main', ahead: 0 } };
  assert.equal(listingChanged(base, { ...base, truncated: true }), true);
  assert.equal(listingChanged(base, { ...base, git: { branch: 'main', ahead: 1 } }), true);
  assert.equal(listingChanged(base, { ...base, parent: 'D:\\' }), true);
});
