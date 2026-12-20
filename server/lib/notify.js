'use strict';
/**
 * Sends a message to the channels of Settings → Notifications (Apprise), and
 * keeps the list of what was sent.
 *
 * Every message goes through here: birds, station problems, weekly summary. So
 * the pause (NOTIFY_ENABLED=0) holds for all of them.
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { parseBirdnetConf, APPRISE_BIN } = require('./config');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const CHANNELS = path.join(CONFIG_DIR, 'apprise.txt');
const LOG = path.join(CONFIG_DIR, 'alerts.log');
const LOG_MAX = 1000;

const stationName = conf => conf.SITE_NAME || conf.SITE_BRAND || os.hostname();
const language = conf => (conf.DATABASE_LANG || 'en').slice(0, 2);
const isPaused = conf => String(conf.NOTIFY_ENABLED) === '0';

let _queue = Promise.resolve();
function record(entry) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  _queue = _queue.then(async () => {
    await fsp.appendFile(LOG, line);
    const lines = (await fsp.readFile(LOG, 'utf8')).split('\n').filter(Boolean);
    if (lines.length > LOG_MAX * 1.2) await fsp.writeFile(LOG, lines.slice(-LOG_MAX).join('\n') + '\n');
  }).catch(e => console.error('[notify] log:', e.message));
  return _queue;
}

/** What Apprise says, without its timestamps and its traceback. */
function readable(output) {
  const lines = String(output || '').split('\n').map(l => l.replace(/^[\d\- :,.]+ - /, '').trim()).filter(Boolean);
  return (lines.filter(l => /^(WARNING|ERROR)/.test(l)).pop() || lines.pop() || '').replace(/^(WARNING|ERROR) - /, '').slice(0, 300);
}

function apprise(title, body, channels, attach) {
  return new Promise((resolve, reject) => {
    const args = ['-v', '-t', title, '-b', body, `--config=${channels}`];
    if (attach) args.push(`--attach=${attach}`);
    execFile(APPRISE_BIN, args, { timeout: 30000 }, (err, stdout, stderr) =>
      err ? reject(new Error(readable(stderr + '\n' + stdout) || err.message)) : resolve());
  });
}

/**
 * @param {string} type   'bird', 'summary' or the name of a station problem
 * @param {object} [opts] attach: file to join. manual: asked for by someone
 *                        looking at the page, so sent even while paused.
 * @returns {Promise<'sent'|'paused'|'no_channel'>} rejects when sending fails
 */
async function send(type, title, body, { attach, manual } = {}) {
  if (!manual && isPaused(await parseBirdnetConf().catch(() => ({})))) return 'paused';
  const text = await fsp.readFile(CHANNELS, 'utf8').catch(() => '');
  if (!text.split('\n').some(l => l.trim() && !l.trim().startsWith('#'))) return 'no_channel';
  try { await apprise(title, body, CHANNELS, attach); } catch (e) {
    console.error(`[notify] ${type}: ${e.message}`);
    record({ type, action: 'send_failed', title, error: e.message });
    throw e;
  }
  console.log(`[notify] ${type}: ${title}`);
  record({ type, action: 'sent', title, body });
  return 'sent';
}

/** Try addresses that are not saved yet. They never appear on a command line. */
async function tryChannels(text, title, body) {
  if (!text.trim()) throw new Error('no_channel');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'birdash-notify-'));
  const file = path.join(dir, 'channels.txt');
  try {
    await fsp.writeFile(file, text + '\n', { mode: 0o600 });
    await apprise(title, body, file);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
}

/** Latest messages, newest first. */
async function history(limit) {
  await _queue;
  const text = await fsp.readFile(LOG, 'utf8').catch(() => '');
  const all = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
  return all.filter(e => e && (e.action === 'sent' || e.action === 'send_failed')).slice(-limit).reverse();
}

module.exports = { send, tryChannels, history, isPaused, stationName, language, readable };
