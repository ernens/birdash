'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'server', 'lib', 'photo-prefetch.js'), 'utf8');
const ORPHAN_RE = new RegExp(src.match(/const ORPHAN_RE = \/(.+)\/;/)[1]);

test('orphan pattern matches only single-word photo-cache files', () => {
  for (const f of ['Cuculus.jpg', 'livia.jpg', 'Anas.json', 'alba.notfound']) assert.ok(ORPHAN_RE.test(f), f);
  for (const f of ['Pica_pica.jpg', 'Pica_pica.json', 'Anas_crecca_7.jpg', 'Gavia_stellata.notfound',
                   '_species-info-cache.json', '_videos_Pica_pica.json', '_orphans-cleaned-v1', 'Pica_pica.jpg.tmp'])
    assert.ok(!ORPHAN_RE.test(f), f);
});
