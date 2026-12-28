'use strict';
/**
 * What the server itself writes to people: notifications, weekly summary,
 * locked terminal, families of birds. One file for each language, in
 * server/i18n/; a language without a file is answered in English.
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'i18n');
const T = Object.fromEntries(fs.readdirSync(DIR).filter(f => /^[a-z]{2}\.json$/.test(f)).map(f => [f.slice(0, 2), JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]));
const LANGS = Object.keys(T);

/** The texts of a part (alerts, birds, digest, terminal, families) in a language. */
const texts = (lang, part) => (Object.hasOwn(T, lang || '') ? T[lang] : T.en)[part];
/** '{n} days' with { n: 3 } → '3 days'. */
const fill = (tpl, vars = {}) => tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? vars[k] : ''));

module.exports = { texts, fill, LANGS };
