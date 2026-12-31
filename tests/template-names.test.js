'use strict';
// A template may only use what its setup() hands over. A name that is missing
// says nothing until the day its line is drawn: it then empties the whole page
// (1.151.0 to 1.162.0: the page of a species with songs drawn at random).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const acorn = require('acorn');
const PUBLIC = path.join(__dirname, '..', 'public');
const read = (...p) => fs.readFileSync(path.join(PUBLIC, ...p), 'utf8');

// Vue's own compiler. It asks the browser for one thing only: what an entity means.
const MEANT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = s => s.replace(/&(\w+|#\d+);/g, (_, e) => MEANT[e] || ' ');
const el = () => ({ set innerHTML(v) { this.textContent = plain(v); this.children = [{ getAttribute: () => plain(v.replace(/^<div foo="|">$/g, '')) }]; }, setAttribute() {}, style: {} });
const box = { console, document: { createElement: el, createElementNS: el, createTextNode: el, createComment: el, querySelector: () => null }, navigator: { userAgent: '' }, setTimeout, clearTimeout, performance };
box.window = box; box.globalThis = box;
vm.createContext(box);
vm.runInContext(read('js', 'vue.global.prod.min.js') + ';this.Vue = Vue;', box);

const GLOBALS = new Set('Infinity undefined NaN isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI encodeURIComponent Math Number Date Array Object Boolean String RegExp Map Set JSON Intl BigInt console Error Symbol'.split(' '));

/** Names a piece of code uses without declaring them. */
function free(ast) {
  const out = new Set();
  const bind = (p, s) => {
    if (!p) return;
    if (p.type === 'Identifier') s.add(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach(x => bind(x.value || x.argument, s));
    else if (p.type === 'ArrayPattern') p.elements.forEach(x => bind(x, s));
    else if (p.type === 'AssignmentPattern') bind(p.left, s); else if (p.type === 'RestElement') bind(p.argument, s);
  };
  const walk = (n, scopes) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'Identifier') { if (!scopes.some(s => s.has(n.name))) out.add(n.name); return; }
    if (/Function/.test(n.type)) { const s = new Set(['arguments']); if (n.id) s.add(n.id.name); n.params.forEach(p => bind(p, s)); const inner = [...scopes, s]; n.params.forEach(p => p.type === 'AssignmentPattern' && walk(p.right, inner)); walk(n.body, inner); return; }
    if (n.type === 'BlockStatement' || n.type === 'Program') { const s = new Set(), inner = [...scopes, s]; for (const b of n.body) { if (b.type === 'VariableDeclaration') b.declarations.forEach(d => bind(d.id, s)); if (b.type === 'FunctionDeclaration') s.add(b.id.name); } n.body.forEach(b => walk(b, inner)); return; }
    if (n.type === 'VariableDeclarator') { walk(n.init, scopes); return; }
    if (n.type === 'MemberExpression') { walk(n.object, scopes); if (n.computed) walk(n.property, scopes); return; }
    if (n.type === 'Property') { if (n.computed) walk(n.key, scopes); walk(n.value, scopes); return; }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(x => x && walk(x, scopes)); else if (v && typeof v.type === 'string') walk(v, scopes); }
  };
  walk(ast, []);
  return out;
}

function namesOf(template) {
  const code = 'const _Vue = 0;' + vm.runInContext('(t => Vue.compile(t).toString())', box)(template);
  return [...free(acorn.parse(code, { ecmaVersion: 'latest' }))].filter(n => !GLOBALS.has(n) && !/^[_$]|^Vue$/.test(n));
}

const key = p => (p.key ? p.key.name || p.key.value : null);
const get = (o, k) => (o.properties.find(p => key(p) === k) || {}).value;
/** Every object with a setup(): { template, names it hands over, spreads }. */
function components(source, file) {
  const found = [], ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'ObjectExpression' && get(n, 'setup')) {
      const names = new Set(), spreads = [], add = o => o.properties.forEach(p => (p.type === 'SpreadElement' ? spreads.push(source.slice(p.argument.start, p.argument.end)) : names.add(key(p))));
      const back = b => { if (!b || typeof b.type !== 'string') return; if (b.type === 'ReturnStatement') { if (b.argument && b.argument.type === 'ObjectExpression') add(b.argument); return; } if (/Function/.test(b.type)) return; for (const k of Object.keys(b)) { const v = b[k]; if (Array.isArray(v)) v.forEach(back); else if (v && typeof v.type === 'string') back(v); } };
      const f = get(n, 'setup'); if (f.body.type === 'ObjectExpression') add(f.body); else f.body.body.forEach(back);
      const props = get(n, 'props'); if (props) (props.elements ? props.elements.forEach(e => names.add(e.value)) : props.properties.forEach(p => names.add(key(p))));
      for (const g of ['computed', 'methods']) if (get(n, g)) get(n, g).properties.forEach(p => names.add(key(p)));
      const t = get(n, 'template');
      found.push({ file, names, spreads, template: t && (t.type === 'TemplateLiteral' ? (t.expressions.length ? null : t.quasis[0].value.cooked) : t.value), inline: !!t, tab: /return inject\('settingsCtx'\)/.test(source.slice(f.start, f.end)) });
    }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(ast);
  return found;
}

/** The template of a page, with the parts the page puts in it. */
function pageOf(file) {
  const html = read(file), at = html.search(/<div id="app"/), end = html.indexOf('<style>', at) > 0 && html.indexOf('<style>', at) < html.indexOf('<script>', at) ? html.indexOf('<style>', at) : html.indexOf('<script', at);
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*json)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  return { template: at < 0 ? null : html.slice(at, end), scripts };
}

test('the check itself: a name that nobody hands over is found, one that is local is not', () => {
  assert.deepEqual(namesOf('<p v-if="a.b">{{f(c, {k: d})}} <i v-for="x in l" :key="x" @click="go(x)">{{x}}</i></p>').sort(), ['a', 'c', 'd', 'f', 'go', 'l']);
});

const EVERYWHERE = new Set([...read('js', 'bird-vue-core.js').match(/Object\.assign\(app\.config\.globalProperties, \{([^]*?)\n {4}\}/)[1].matchAll(/\w+/g)].map(m => m[0]));
/** What the page of the settings hands to its tabs. */
function settingsNames(source) {
  const names = new Set(), keys = o => o.properties.forEach(p => names.add(key(p))), its = n => n && n.type === 'Identifier' && n.name === 'settingsCtx';
  const walk = n => {
    if (n.type === 'VariableDeclarator' && its(n.id)) keys(n.init);
    if (n.type === 'CallExpression' && its(n.arguments[0])) keys(n.arguments[1]);
    if (n.type === 'AssignmentExpression' && its(n.left.object)) names.add(n.left.property.name);
    for (const v of Object.values(n)) for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x.type === 'string') walk(x);
  };
  walk(acorn.parse(source, { ecmaVersion: 'latest' }));
  return names;
}
const missing = (template, names) => namesOf(template).filter(n => !names.has(n) && !EVERYWHERE.has(n));

test('every page is handed every name it uses', () => {
  let seen = 0;
  for (const f of fs.readdirSync(PUBLIC).filter(x => x.endsWith('.html'))) {
    const { template, scripts } = pageOf(f), all = scripts.flatMap(s => components(s, f)), own = all.filter(c => !c.inline), tabs = f === 'settings.html' ? settingsNames(scripts.find(s => s.includes('settingsCtx'))) : null;
    if (!template || !own.length) continue;
    const names = new Set(own.flatMap(c => [...c.names]));
    assert.deepEqual(own.flatMap(c => c.spreads), [], f + ': name what is handed over, so that it can be checked');
    assert.deepEqual(missing(template, names), [], f); seen++;
    // The parts of the page written in it; those of the settings share the names of the page.
    for (const c of all.filter(x => x.inline && x.template)) assert.deepEqual(missing(c.template, new Set([...c.names, ...(c.tab ? tabs : [])])), [], f + ', a part of it');
    if (tabs) for (const tab of fs.readdirSync(path.join(PUBLIC, 'settings')).filter(x => x.endsWith('.html'))) assert.deepEqual(missing(read('settings', tab), tabs), [], 'settings/' + tab);
  }
  assert.ok(seen > 25, seen + ' pages read');
});

test('and so is every shared part', () => {
  let seen = 0;
  for (const f of fs.readdirSync(path.join(PUBLIC, 'js')).filter(x => x.startsWith('bird-'))) {
    for (const c of components(read('js', f), f)) { if (c.template) { assert.deepEqual(missing(c.template, c.names), [], f); seen++; } }
  }
  assert.ok(seen > 25, seen + ' parts read');
});
