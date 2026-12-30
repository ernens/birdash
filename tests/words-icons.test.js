'use strict';
/**
 * 1.154.0: one drawing, one meaning; one word written once; the reader is
 * addressed formally wherever the language makes the difference.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const list = (dir, re) => fs.readdirSync(path.join(ROOT, dir)).filter(f => re.test(f)).map(f => dir + '/' + f);
const FRONT = [...list('public', /\.html$/), ...list('public/settings', /\.html$/), ...list('public/js', /^bird-.*\.js$/)];
const LANGS = ['fr', 'en', 'de', 'nl', 'es', 'it'];
const T = Object.fromEntries(LANGS.map(l => [l, JSON.parse(read(`public/i18n/${l}.json`))]));

test('the star is for favourites only', () => {
  for (const f of FRONT) {
    if (f.endsWith('bird-icons.js')) continue;
    read(f).split('\n').forEach((line, i) => {
      assert.ok(!/[★☆⭐]/.test(line), `${f}:${i + 1} draws a star with a character`);
      if (!/(name="star"|'star')/.test(line)) return;
      const around = read(f).split('\n').slice(Math.max(0, i - 4), i + 1).join('\n');
      assert.match(f + around, /fav/i, `${f}:${i + 1} has a star without a favourite`);
    });
  }
  assert.match(read('public/calendar.html'), /cal-badge-new"><bird-icon name="sparkles"/);
  assert.match(read('public/timeline.html'), /rare:'gem'/);
});

test('a triangle listens here, waves open the spectrogram', () => {
  let n = 0;
  for (const f of FRONT) {
    for (const m of read(f).matchAll(/<button\b(?:[^>"]|"[^"]*")*>[\s\S]*?<\/button>/g)) {
      const opens = /spectro_open|@click(\.stop)?="(openSpectro|look)\(/.test(m[0]), icon = (m[0].match(/<bird-icon :?name="([^"]+)"/) || [])[1];
      if (!opens || !icon) continue;
      n++; assert.equal(icon, 'audio-lines', f + ': ' + m[0].slice(0, 160));
      if (/btn-icon/.test(m[0])) assert.match(m[0], /:aria-label="/, f + ': a button without a name');
    }
  }
  assert.ok(n >= 18, `only ${n} buttons found`);
});

test('the commonest words have one key', () => {
  const key = l => LANGS.map(x => T[x][l]).join('|');
  for (const k of ['play', 'stop', 'cancel', 'close', 'start', 'loading', 'spectro_open', 'cu_see', 'll_undo', 'home_retry', 'td_none', 'cmp_none']) {
    assert.ok(T.fr[k], k);
    assert.deepEqual(Object.keys(T.fr).filter(x => key(x) === key(k)), [k]);
  }
  for (const l of LANGS) assert.match(T[l].loading, /…$/, l);
  for (const f of FRONT) assert.ok(!/t\('loading'\)\}\}\s*…/.test(read(f)), f);
});

test('formal address', () => {
  const FAMILIAR = { fr: /(^|[^\p{L}])(tu|ton|tes|toi)(?!\p{L})/iu, de: /(^|[^\p{L}])(du|dein\p{L}*|dir|dich)(?!\p{L})/iu,
    nl: /(^|[^\p{L}])(je|jij|jou|jouw)(?!\p{L})/iu, es: /(^|[^\p{L}])(tú|tus?|ti|puedes|quieres)(?!\p{L})/iu };
  for (const [l, re] of Object.entries(FAMILIAR)) for (const [k, v] of Object.entries(T[l])) assert.ok(!re.test(JSON.stringify(v)), `${l} ${k}: ${JSON.stringify(v)}`);
});

test('Supervision says a failure in words, and an error answer is not « no data »', () => {
  const s = read('public/system.html');
  assert.ok(!/role="alert">\{\{(services|analysis|fresh|health|network|backup|hw|mod|cmp|db|gaps)\.error/.test(s));
  assert.equal((s.match(/await readOk\(res\)/g) || []).length, 7);
});
