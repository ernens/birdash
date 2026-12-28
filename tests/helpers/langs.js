'use strict';
/** The languages of the site: one file each in public/i18n/. */
module.exports = require('fs').readdirSync(require('path').join(__dirname, '..', '..', 'public', 'i18n')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
