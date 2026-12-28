'use strict';
/**
 * Common names of bird families in the site's languages.
 *
 * French, German and Dutch come from taxonomy.db (family_translations); the
 * ones of server/i18n/ complete or correct it, and stand alone for the other
 * languages. English comes from the eBird taxonomy itself.
 */
const { texts, LANGS } = require('./texts');

/** { family_sci: name } for a language; {} for English or without the database. */
function familyNames(taxonomyDb, lang) {
  if (!taxonomyDb || !lang || lang === 'en') return {};
  const out = {};
  for (const r of taxonomyDb.prepare('SELECT family_sci, family_com FROM family_translations WHERE locale = ?').all(lang)) out[r.family_sci] = r.family_com;
  return Object.assign(out, LANGS.includes(lang) ? texts(lang, 'families') : {});
}

module.exports = { familyNames };
