/**
 * smoke.mjs — Per-page error smoke test for birdash
 *
 * Loads every page in the shared list (_pages.mjs), captures pageerror
 * events and console.error messages, and reports failures. No screenshots.
 *
 * Usage:
 *   node scripts/smoke.mjs                    # local: http://localhost
 *   node scripts/smoke.mjs http://yourpi.local
 *
 * Exit code:
 *   0 — all pages clean
 *   1 — at least one page had a pageerror, console.error, failed to mount, or
 *       something that sticks out of its box and brings a scrollbar
 *
 * A station in protected mode shows its pages to nobody without a session. The
 * test does not sign in: it then checks that every page leads to the sign-in,
 * without an error, and that the data and the recordings stay closed.
 *
 * Designed to catch the silent regressions screenshot-only runs miss:
 * syntax errors in shared JS, missing icons, broken queries, network 5xx.
 */

import { chromium } from 'playwright';
import { pages } from './_pages.mjs';

const BASE = process.argv[2] || 'http://localhost';

// Console messages we ignore — known-noisy or out of scope for smoke.
// Keep this list short; every entry hides real signal.
const IGNORE_PATTERNS = [
  /favicon\.ico/i,                           // 404 on favicon — cosmetic
  /Failed to load resource.*photo/i,         // missing species photo URLs
  /\[Vue warn\].*Extraneous non-emits event/i, // Vue noise on dev components
  // "TypeError: Failed to fetch" almost always means a previous page's
  // fetch was cancelled by navigation — listeners catch it on the new
  // page. Real backend down / 5xx is caught separately via httpError.
  /TypeError:\s*Failed to fetch/i,
  /AbortError/i,
  // 429 (rate-limited) is the test's own footprint — running 30+ pages
  // in succession trips the 300-req/min limiter. Real user navigation
  // would never reach this rate.
  /\bHTTP 429\b/i,
  /status of 429/i,
  // 502/504 from Caddy = upstream cancelled by client navigation
  // (broken pipe / timeout). Same root cause as Failed to fetch —
  // already filtered server-side in the response handler.
  /status of 502/i,
  /status of 504/i,
  // Console.error from birdQuery surfaces these as "HTTP 502" / "HTTP 504"
  // (different wording than fetch's "status of") — same nav-cancel root cause.
  /\bHTTP 502\b/i,
  /\bHTTP 504\b/i,
];

function shouldIgnore(text) {
  return IGNORE_PATTERNS.some(re => re.test(text));
}

// Scrollbars nobody asked for, on a computer and on a phone: content wider than
// its box, or a few px taller. What slides under the finger carries `no-bar`.
function strayBars() {
  const out = [];
  for (const el of [document.scrollingElement, ...document.querySelectorAll('body *')]) {
    if (el.clientWidth < 40 || el.closest('.no-bar, pre, textarea, select, .xterm') || !el.checkVisibility()) continue;
    const cs = getComputedStyle(el), page = el === document.scrollingElement, can = v => page || v === 'auto' || v === 'scroll';
    const dx = el.scrollWidth - el.clientWidth, dy = el.scrollHeight - el.clientHeight;
    const what = el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '');
    if (can(cs.overflowX) && dx > 0) out.push(`${what} +${dx}px wide`);
    if (!page && can(cs.overflowY) && dy > 0 && dy <= 4) out.push(`${what} +${dy}px high`);
  }
  return [...new Set(out)];
}

async function checkPage(context, p) {
  const errors = { pageError: [], consoleError: [], httpError: [], bars: [], mounted: true };
  // Fresh page per test — no cross-test contamination from in-flight fetches
  const page = await context.newPage();

  page.on('pageerror', e => errors.pageError.push(e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (!shouldIgnore(text)) errors.consoleError.push(text);
  });
  page.on('response', r => {
    const status = r.status();
    // 502 from Caddy = nav-cancelled upstream (broken pipe). 504 = upstream
    // timeout, also nav-induced. Real backend bugs surface as 500 or via
    // pageerror.
    if (status >= 500 && status !== 502 && status !== 504 && r.url().includes(BASE)) {
      errors.httpError.push(`${status} ${r.url().replace(BASE, '')}`);
    }
  });

  try {
    await page.goto(`${BASE}/birds/${p.path.replace(/\?.*\{.*$/, '')}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const mounted = await page.waitForSelector('[v-cloak]', { state: 'detached', timeout: 8000 })
      .then(() => true).catch(() => false);
    errors.mounted = mounted;
    await page.waitForTimeout(p.wait);
    // Let pending requests settle. SSE pages (log/spectrogram) never idle —
    // networkidle just times out, harmless because the page is already closed
    // right after.
    await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(250);
      errors.bars.push(...(await page.evaluate(strayBars)).map(b => `${b} at ${width}`));
    }
  } catch (e) {
    errors.pageError.push(`navigation: ${e.message.slice(0, 100)}`);
  } finally {
    await page.close().catch(() => {});
  }
  return errors;
}

/** A closed station: the page must lead to the sign-in and show nothing. */
async function checkClosed(context, p) {
  const errors = { pageError: [], consoleError: [], httpError: [], bars: [], mounted: true };
  const page = await context.newPage();
  // The page is left while it opens: its opening effect is cut short.
  page.on('pageerror', e => { if (!/Transition was skipped/.test(e.message)) errors.pageError.push(e.message); });
  page.on('response', r => {
    const u = new URL(r.url());
    if (u.origin !== new URL(page.url() === 'about:blank' ? BASE : page.url()).origin) return;
    if (r.status() >= 500 && r.status() !== 502 && r.status() !== 504) errors.httpError.push(`${r.status()} ${u.pathname}`);
    if (/^\/birds\/(api|audio)\//.test(u.pathname) && !/^\/birds\/api\/(auth\/|health$)/.test(u.pathname) && r.status() < 300) errors.httpError.push(`open to anyone: ${u.pathname}`);
  });
  try {
    await page.goto(`${BASE}/birds/${p.path.replace(/\?.*\{.*$/, '')}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForURL(/\/login\.html/, { timeout: 15000 }).catch(() => errors.pageError.push('does not lead to the sign-in'));
  } catch (e) { errors.pageError.push(`navigation: ${e.message.slice(0, 100)}`); } finally { await page.close().catch(() => {}); }
  return errors;
}

function fmt(name, errors, ok) {
  const tag = ok ? '✓' : '✗';
  const counts = [];
  if (errors.pageError.length)    counts.push(`${errors.pageError.length} pageerror`);
  if (errors.consoleError.length) counts.push(`${errors.consoleError.length} console`);
  if (errors.httpError.length)    counts.push(`${errors.httpError.length} http5xx`);
  if (errors.bars.length)         counts.push(`${errors.bars.length} scrollbar`);
  if (!errors.mounted)             counts.push('NOT MOUNTED');
  const summary = counts.length ? counts.join(', ') : 'clean';
  return `  ${tag} ${name.padEnd(22)} ${summary}`;
}

(async () => {
  console.log(`Smoke testing ${pages.length} pages on ${BASE}\n`);

  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Set EN + paper theme on every page in this context
  await context.addInitScript(() => {
    localStorage.setItem('birdash_lang', 'en');
    localStorage.setItem('birdash_theme', 'paper');
  });

  const status = await context.request.get(`${BASE}/birds/api/auth/status`, { ignoreHTTPSErrors: true }).then(r => r.json()).catch(() => ({}));
  const closed = status.mode === 'protected' && status.configured && !status.authenticated;
  if (closed) console.log('This station is in protected mode: checking that it is closed, not what its pages show.\n');

  const results = [];
  for (const p of pages) {
    if (closed && p.open) continue;
    const errors = await (closed ? checkClosed : checkPage)(context, p);
    const ok = errors.mounted && !errors.pageError.length && !errors.consoleError.length && !errors.httpError.length && !errors.bars.length;
    console.log(fmt(p.name, errors, ok));
    results.push({ name: p.name, errors, ok });
  }

  await browser.close();

  // Detailed report for failures
  const failed = results.filter(r => !r.ok);
  if (failed.length) {
    console.log(`\n── ${failed.length} page(s) with errors ──`);
    for (const r of failed) {
      console.log(`\n${r.name}:`);
      if (!r.errors.mounted) console.log('  · Vue never mounted (v-cloak stayed)');
      r.errors.pageError.forEach(e => console.log(`  · pageerror: ${e}`));
      r.errors.consoleError.forEach(e => console.log(`  · console:   ${e.slice(0, 200)}`));
      r.errors.httpError.forEach(e => console.log(`  · http:      ${e}`));
      r.errors.bars.forEach(e => console.log(`  · scrollbar: ${e}`));
    }
  }

  const total = results.length;
  const clean = results.filter(r => r.ok).length;
  console.log(closed ? `\n${clean}/${total} pages closed.` : `\n${clean}/${total} pages clean.`);
  process.exit(failed.length ? 1 : 0);
})();
