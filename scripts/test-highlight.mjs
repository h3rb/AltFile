import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightCode } from '../ui/js/highlight.js';

test('highlightCode skips unknown and plain-text extensions', () => {
  assert.equal(highlightCode('hello', 'md'), null);
  assert.equal(highlightCode('hello', 'txt'), null);
  assert.equal(highlightCode('hello', 'xyz'), null);
  assert.equal(highlightCode('', 'c'), null);
});

test('C code marks directives, strings, types, calls, comments and numbers', () => {
  const html = highlightCode('#include "a.h"\nint main(void) {\n  // note\n  return 42;\n}\n', 'c');
  assert.match(html, /<span class="tok-meta">#include<\/span>/);
  assert.match(html, /<span class="tok-str">&quot;a\.h&quot;<\/span>/);
  assert.match(html, /<span class="tok-type">int<\/span>/);
  assert.match(html, /<span class="tok-fn">main<\/span>/);
  assert.match(html, /<span class="tok-com">\/\/ note<\/span>/);
  assert.match(html, /<span class="tok-num">42<\/span>/);
  assert.match(html, /<span class="tok-key">return<\/span>/);
});

test('C angle-bracket includes and operators are escaped', () => {
  const html = highlightCode('#include <stdio.h>\na < b && c > d', 'c');
  assert.match(html, /&lt;stdio\.h&gt;/);
  assert.match(html, /&lt;/);
  assert.match(html, /&amp;&amp;/);
  assert.equal(html.includes('<stdio.h>'), false);
  assert.match(highlightCode('  #include <x>', 'c'), /<span class="tok-meta">#include<\/span>/);
});

test('JavaScript keywords, literals and template literals', () => {
  const html = highlightCode('const x = `a${b}`;\nif (x === null) return true;', 'js');
  assert.match(html, /<span class="tok-key">const<\/span>/);
  assert.match(html, /<span class="tok-str">`a\$\{b\}`<\/span>/);
  assert.match(html, /<span class="tok-lit">null<\/span>/);
  assert.match(html, /<span class="tok-lit">true<\/span>/);
});

test('Python comments win over quotes and triple quotes span lines', () => {
  const html = highlightCode('# "not a string"\ns = """a\nb"""\n', 'py');
  assert.match(html, /<span class="tok-com"># &quot;not a string&quot;<\/span>/);
  assert.match(html, /<span class="tok-str">&quot;&quot;&quot;a\nb&quot;&quot;&quot;<\/span>/);
});

test('Rust lifetimes are not swallowed as strings', () => {
  const html = highlightCode("fn f<'a>(x: &'a str) -> &'a str {}", 'rs');
  assert.match(html, /<span class="tok-key">fn<\/span>/);
  assert.equal((html.match(/tok-str/g) || []).length, 0);
  assert.match(html, /&amp;&#39;a/);
});

test('HTML marks tags, attributes and values', () => {
  const html = highlightCode('<div class="x">hi</div>', 'html');
  assert.match(html, /<span class="tok-tag">div<\/span>/);
  assert.match(html, /<span class="tok-attr">class<\/span>/);
  assert.match(html, /<span class="tok-str">&quot;x&quot;<\/span>/);
  assert.match(html, /hi&lt;\/<span class="tok-tag">div<\/span>&gt;/);
});

test('CSS properties, PHP and shell variables are marked', () => {
  assert.match(highlightCode('color: red;', 'css'), /<span class="tok-attr">color<\/span>/);
  assert.match(highlightCode('<?php $name = 1;', 'php'), /<span class="tok-var">\$name<\/span>/);
  const sh = highlightCode('echo "$HOME"', 'sh');
  assert.match(sh, /<span class="tok-key">echo<\/span>/);
  assert.match(sh, /<span class="tok-str">&quot;\$HOME&quot;<\/span>/);
});

test('unterminated strings stop at the end of the line', () => {
  const html = highlightCode('var s = "oops\nvar t = 1;', 'js');
  assert.match(html, /<span class="tok-str">&quot;oops<\/span>/);
  assert.match(html, /<span class="tok-num">1<\/span>/);
});
