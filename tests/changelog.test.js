'use strict';
/** Release notes window: parsing CHANGELOG.md and turning it into safe HTML. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parse } = require('../server/lib/changelog');
const { render } = require('../server/lib/markdown');

const ROOT = path.join(__dirname, '..');
const entries = parse(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'));

test('the installed version is the first entry, and every entry has a date and a summary', () => {
  assert.equal(entries[0].version, require('../package.json').version);
  assert.ok(entries.length > 100);
  assert.deepEqual(entries.filter(e => !e.date || !e.summary).map(e => e.version), []);
  assert.equal(new Set(entries.map(e => e.version)).size, entries.length);
});

test('every version renders to well-formed HTML with no markup left over', () => {
  for (const { version, body } of entries) {
    const html = render(body);
    const open = [];
    for (const [, close, tag] of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>/g)) {
      if (close) assert.equal(open.pop(), tag, `${version}: misplaced </${tag}>`);
      else open.push(tag);
    }
    assert.deepEqual(open, [], version);
    const text = html.replace(/<code>.*?<\/code>/gs, '').replace(/<[^>]+>/g, '');
    assert.doesNotMatch(text, /\*\*|`|^#|\]\(/m, version);
  }
});

test('HTML and script links in the source stay text', () => {
  const html = render('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](https://x.org/"onclick="1) `<b>`');
  assert.doesNotMatch(html, /<img|<b>|href="javascript|"onclick/);
});

test('nested lists, continuation lines, code and tables', () => {
  assert.equal(render('- a\n  b\n  - c\n- d'), '<ul><li>a b<ul><li>c</li></ul></li><li>d</li></ul>');
  assert.equal(render('- a\n\n  ```bash\n  x\n    y\n  ```'), '<ul><li>a<pre><code>x\n  y</code></pre></li></ul>');
  assert.equal(render('| A |\n|--|\n| 1 |'), '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>');
});
