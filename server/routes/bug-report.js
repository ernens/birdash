'use strict';
/**
 * Bug report routes — submit bug reports as GitHub issues or local fallback
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const https = require('https');
const diagnostics = require('../lib/diagnostics');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const GITHUB_REPO = 'ernens/birdash';

// GitHub PAT (fine-grained, Issues:Write only on ernens/birdash) read from a
// file that is gitignored — never hardcode the token in source. If the file is
// absent, GitHub reporting is disabled and reports fall back to the local file.
const TOKEN_FILE = path.join(PROJECT_ROOT, 'config', 'github-token.txt');
let githubToken = null;
try {
  githubToken = fs.readFileSync(TOKEN_FILE, 'utf8').trim() || null;
} catch (_) {}
console.log(githubToken
  ? '[bug-report] GitHub issue reporting ready'
  : '[bug-report] No github-token.txt — using local fallback file for reports');

/**
 * Create a GitHub issue via the API.
 * Returns a promise that resolves with the issue URL or rejects on error.
 */
function createGitHubIssue(title, markdownBody) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      title,
      body: markdownBody,
      labels: ['bug', 'user-report'],
    });

    const options = {
      hostname: 'api.github.com',
      path: `/repos/${GITHUB_REPO}/issues`,
      method: 'POST',
      headers: {
        'Authorization': `token ${githubToken}`,
        'User-Agent': 'birdash-server',
        'Content-Type': 'application/json',
        'Accept': 'application/vnd.github.v3+json',
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (res.statusCode === 201) {
            resolve(data.html_url);
          } else {
            reject(new Error(`GitHub API ${res.statusCode}: ${data.message || body}`));
          }
        } catch (e) {
          reject(new Error(`Failed to parse GitHub response: ${e.message}`));
        }
      });
    });

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

/**
 * The issue body: the user's words, then the diagnostic the user saw in the
 * preview. Masked again here: it came back from the browser.
 */
function formatIssueBody(description, diagnostic) {
  let body = description + '\n\n';
  if (diagnostic && typeof diagnostic === 'string' && diagnostic.trim()) {
    body += '<details>\n<summary>Diagnostic</summary>\n\n' + diagnostics.redact(diagnostic.trim()) + '\n\n</details>\n';
  }
  body += '\n---\n*Submitted via birdash bug report*\n';
  return body.length > diagnostics.MAX_CHARS + 2000 ? body.slice(0, diagnostics.MAX_CHARS + 2000) + '\n…(cut)\n' : body;
}

/**
 * Without a GitHub token: the report becomes a text file the user downloads
 * and sends to whoever looks after the station. A copy stays in
 * config/bug-reports/ so it is never lost.
 */
const REPORT_DIR = path.join(PROJECT_ROOT, 'config', 'bug-reports');
async function saveLocal(title, body) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const slug = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'report';
  const filename = `birdash-bug-${stamp}-${slug}.txt`;
  const text = `# ${title}\n\n${body}`;
  await fsp.mkdir(REPORT_DIR, { recursive: true });
  await fsp.writeFile(path.join(REPORT_DIR, filename), text, { mode: 0o600 });
  return { filename, text };
}

function handle(req, res, pathname, ctx) {
  const { JSON_CT, BIRDNET_DIR } = ctx;

  // ── Route : GET /api/bug-report/status ─────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/bug-report/status') {
    res.writeHead(200, { 'Content-Type': JSON_CT });
    res.end(JSON.stringify({ enabled: true, github: githubToken !== null }));
    return true;
  }

  // ── Route : POST /api/bug-report/preview ───────────────────────────────────
  // The diagnostic exactly as it would be sent, secrets masked. POST: the
  // browser sends its own details (page, browser, screen, language).
  if (req.method === 'POST' && pathname === '/api/bug-report/preview') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', async () => {
      try {
        const { client, withLogs } = JSON.parse(body || '{}');
        const text = await diagnostics.build({ birdnetDir: BIRDNET_DIR, client, withLogs: withLogs !== false });
        res.writeHead(200, { 'Content-Type': JSON_CT });
        res.end(JSON.stringify({ text, github: githubToken !== null }));
      } catch (e) {
        console.error('[bug-report] preview:', e.message);
        res.writeHead(500, { 'Content-Type': JSON_CT });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }

  // ── Route : POST /api/bug-report ───────────────────────────────────────────
  // { title, description, diagnostic } → a GitHub issue when the station has
  // a token, otherwise a text file to download (and a copy on the station).
  if (req.method === 'POST' && pathname === '/api/bug-report') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      (async () => {
        try {
          const { title, description, diagnostic } = JSON.parse(body);
          if (!title || typeof title !== 'string' || !title.trim()) {
            res.writeHead(400, { 'Content-Type': JSON_CT });
            res.end(JSON.stringify({ error: 'title_required' }));
            return;
          }
          if (!description || typeof description !== 'string' || !description.trim()) {
            res.writeHead(400, { 'Content-Type': JSON_CT });
            res.end(JSON.stringify({ error: 'description_required' }));
            return;
          }
          const markdownBody = formatIssueBody(diagnostics.redact(description.trim()), diagnostic || '');
          if (githubToken) {
            try {
              const url = await createGitHubIssue(title.trim().slice(0, 200), markdownBody);
              console.log(`[bug-report] GitHub issue created: ${url}`);
              res.writeHead(201, { 'Content-Type': JSON_CT });
              res.end(JSON.stringify({ ok: true, method: 'github', url }));
              return;
            } catch (ghErr) {
              console.error('[bug-report] GitHub API failed, file instead:', ghErr.message);
            }
          }
          const file = await saveLocal(title.trim(), markdownBody);
          console.log(`[bug-report] Report saved: ${file.filename}`);
          res.writeHead(200, { 'Content-Type': JSON_CT });
          res.end(JSON.stringify({ ok: true, method: 'file', githubFailed: !!githubToken, ...file }));
        } catch (e) {
          console.error('[bug-report]', e.message);
          res.writeHead(500, { 'Content-Type': JSON_CT });
          res.end(JSON.stringify({ error: e.message }));
        }
      })();
    });
    return true;
  }

  return false;
}

module.exports = { handle };
