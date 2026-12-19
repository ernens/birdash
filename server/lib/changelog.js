'use strict';
/** Splits CHANGELOG.md into one entry per "## [x.y.z] — date" heading. */
const plain = s => s.replace(/[`*_]/g, '').trim();

function parse(text) {
  const entries = [];
  for (const part of text.split(/^(?=## \[)/m)) {
    const m = part.match(/^## \[([^\]]+)\][^\n\d]*(\d{4}-\d{2}-\d{2})?[^\n]*\n?/);
    if (!m) continue;
    const body = part.slice(m[0].length).trim();
    // "### Fixed — what" says more than "### Fixed", whose first item is better.
    const heads = [...body.matchAll(/^#{2,4} +(.+)$/gm)].map(h => h[1]);
    const named = heads.map(h => h.split(/ [—–] | - /).slice(1).join(' — ')).find(Boolean);
    const item = (body.match(/^ *[-*] +([^\n]+(?:\n {2,}[^\n]+)*)/m) || [])[1];
    const summary = plain((named || item || heads[0] || body.split('\n')[0]).replace(/\s+/g, ' '));
    const short = summary.length > 90 ? summary.slice(0, 90).replace(/\s+\S*$/, '') + '…' : summary;
    entries.push({ version: m[1], date: m[2] || null, summary: short.charAt(0).toUpperCase() + short.slice(1), body });
  }
  return entries;
}

module.exports = { parse };
