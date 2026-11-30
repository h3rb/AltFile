import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  symbolTag,
  displaySymbols,
  codeMeta,
  gitStateClass,
  gitStatsText,
  gitTitle,
  resolveInclude,
  includePairs,
  arcGeometry,
} from '../ui/js/codeview.js';

test('symbolTag maps kind names to compact tags', () => {
  assert.equal(symbolTag('function'), 'fn');
  assert.equal(symbolTag('subroutine'), 'sub');
  assert.equal(symbolTag('struct'), 'struct');
  assert.equal(symbolTag('heading'), 'h');
  assert.equal(symbolTag('line'), '');
  assert.equal(symbolTag('mystery'), 'myst');
});

test('displaySymbols caps rows and keeps names', () => {
  const summary = {
    symbols: [
      { kind: 'function', name: 'a' },
      { kind: 'function', name: 'b' },
      { kind: 'class', name: 'c' },
    ],
  };
  assert.deepEqual(displaySymbols(summary, 2), [
    { tag: 'fn', name: 'a' },
    { tag: 'fn', name: 'b' },
  ]);
  assert.deepEqual(displaySymbols(null), []);
});

test('codeMeta joins language, lines and includes', () => {
  assert.equal(
    codeMeta({ language: 'C', lines: 120, truncated: true, includes: ['a.h', 'b.h'] }),
    'C · 120+ lines · 2 includes'
  );
  assert.equal(codeMeta({ language: 'SQL', lines: 4, includes: [] }), 'SQL · 4 lines');
  assert.equal(codeMeta(null), '');
});

test('git helpers describe sync state and churn', () => {
  assert.equal(gitStateClass({ git: { state: 'ahead' } }), 'git-ahead');
  assert.equal(gitStateClass({ git: { state: 'behind' } }), 'git-behind');
  assert.equal(gitStateClass({ git: { state: 'diverged' } }), 'git-diverged');
  assert.equal(gitStateClass({ git: { state: '' } }), '');
  assert.equal(gitStatsText({ added: 12, removed: 3 }), '+12 −3');
  assert.equal(gitStatsText({ added: 0, removed: 0 }), '');
  assert.equal(
    gitTitle({ git: { state: 'behind', added: 4, removed: 1, commits: 2 } }, 'main'),
    'behind main · recent 2 commits: +4 −1'
  );
  assert.equal(gitTitle({}), '');
});

test('resolveInclude matches files, folders, and basenames', () => {
  const entries = [
    { name: 'src', path: 'C:/p/src', isDir: true },
    { name: 'main.c', path: 'C:/p/main.c', isDir: false },
    { name: 'util.h', path: 'C:/p/util.h', isDir: false },
    { name: 'style.css', path: 'C:/p/style.css', isDir: false },
  ];
  assert.equal(resolveInclude('util.h', entries).path, 'C:/p/util.h');
  assert.equal(resolveInclude('UTIL.H', entries).path, 'C:/p/util.h');
  assert.equal(resolveInclude('./src', entries).path, 'C:/p/src');
  assert.equal(resolveInclude('src/thing.h', entries).path, 'C:/p/src');
  assert.equal(resolveInclude('include/util.h', entries).path, 'C:/p/util.h');
  assert.equal(resolveInclude('C:/other/util.h', entries), null);
  assert.equal(resolveInclude('../util.h', entries), null);
  assert.equal(resolveInclude('missing.h', entries), null);
});

test('includePairs dedupes and skips self references', () => {
  const entries = [
    { name: 'main.c', path: 'C:/p/main.c', isDir: false },
    { name: 'util.h', path: 'C:/p/util.h', isDir: false },
  ];
  const summaries = new Map([
    ['C:/p/main.c', { includes: ['util.h', 'util.h', 'main.c', 'missing.h'] }],
    ['C:/p/util.h', { includes: ['main.c'] }],
  ]);
  const pairs = includePairs(entries, summaries);
  assert.deepEqual(
    pairs.map((pair) => [pair.sourceName, pair.targetName, pair.include]),
    [
      ['main.c', 'util.h', 'util.h'],
      ['util.h', 'main.c', 'main.c'],
    ]
  );
});

test('arcGeometry anchors on card edges and bows between them', () => {
  const from = { left: 0, top: 0, width: 100, height: 100 };
  const to = { left: 300, top: 0, width: 100, height: 100 };
  const forward = arcGeometry(from, to, 0);
  const reverse = arcGeometry(from, to, 1);
  assert.deepEqual(forward.start, { x: 102, y: 50 });
  assert.deepEqual(forward.end, { x: 298, y: 50 });
  assert.ok(forward.control.y < 50);
  assert.ok(reverse.control.y > 50);
  assert.match(forward.d, /^M102 50 Q[\d.-]+ [\d.-]+ 298 50$/);
});

test('arcGeometry anchors vertically for stacked cards', () => {
  const from = { left: 0, top: 0, width: 100, height: 100 };
  const to = { left: 0, top: 200, width: 100, height: 100 };
  const arc = arcGeometry(from, to, 0);
  assert.deepEqual(arc.start, { x: 50, y: 102 });
  assert.deepEqual(arc.end, { x: 50, y: 198 });
});
