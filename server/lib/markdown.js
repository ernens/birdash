'use strict';
/**
 * Markdown → HTML for CHANGELOG.md, limited to what that file uses: headings,
 * nested lists, tables, code, bold, italics and links.
 *
 * Everything is escaped before any tag is added, and links only accept
 * http(s), so the result can go straight into v-html.
 */
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text) {
  const code = [];
  // Set code spans aside first: nothing inside them is formatting.
  return esc(text.replace(/\u0000/g, '').replace(/(`+)(.+?)\1/g, (_, _t, c) => `\u0000${code.push(c.trim()) - 1}\u0000`))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])[*_](?=\S)(.+?\S|\S)[*_](?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(code[i])}</code>`);
}

const ITEM = /^( *)([-*]|\d+\.) +(.*)$/;
const indentOf = l => l.match(/^ */)[0].length;
const startsBlock = l => /^ *(```|#{1,6} |\|)/.test(l) || ITEM.test(l);

function render(text) { return blocks(text.replace(/\r/g, '').replace(/\t/g, '    ').split('\n')); }

function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || /^ *-{3,} *$/.test(line)) { i++; continue; } // rules only separate versions

    if (/^ *```/.test(line)) {
      const pad = indentOf(line), body = [];
      for (i++; i < lines.length && !/^ *```/.test(lines[i]); i++) body.push(lines[i].slice(Math.min(pad, indentOf(lines[i]))));
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    const h = line.match(/^ *(#{1,6}) +(.*)$/);
    if (h) { // one level down: the version number is the page's h2
      const n = Math.min(6, Math.max(3, h[1].length));
      out.push(`<h${n}>${inline(h[2])}</h${n}>`);
      i++; continue;
    }

    if (/^ *\|/.test(line)) {
      const rows = [];
      for (; i < lines.length && /^ *\|/.test(lines[i]); i++) {
        rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      }
      const hasHead = rows[1] && rows[1].every(c => /^:?-+:?$/.test(c));
      const tr = (cells, tag) => `<tr>${cells.map(c => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`;
      out.push('<table>' + (hasHead ? `<thead>${tr(rows[0], 'th')}</thead>` : '')
        + `<tbody>${rows.slice(hasHead ? 2 : 0).map(r => tr(r, 'td')).join('')}</tbody></table>`);
      continue;
    }

    const first = line.match(ITEM);
    if (first) {
      const pad = first[1].length, ordered = /\d/.test(first[2]), items = [];
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (!m || m[1].length !== pad || /\d/.test(m[2]) !== ordered) break;
        const item = [m[3]];
        for (i++; i < lines.length; i++) {
          const l = lines[i];
          if (!l.trim()) {
            // A blank line stays in the item only if indented text follows.
            let k = i + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k >= lines.length || indentOf(lines[k]) <= pad) { i = k; break; }
            item.push(''); continue;
          }
          if (indentOf(l) <= pad && startsBlock(l)) break;
          item.push(l.slice(Math.min(indentOf(l), pad + 2)));
        }
        items.push(blocks(item).replace(/^<p>(.*?)<\/p>/s, '$1'));
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map(x => `<li>${x}</li>`).join('')}</${tag}>`);
      continue;
    }

    const para = [line.trim()];
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) para.push(lines[i].trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('');
}

module.exports = { render };
