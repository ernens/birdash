'use strict';
/**
 * Keeps credentials out of API answers.
 *
 * The browser never needs the value of a stored secret, only to know that one
 * is set and to be able to replace it. So reads return a mask, and writes that
 * send the mask back unchanged leave the stored value alone.
 */
const crypto = require('crypto');

const MASK = '••••••••';

// Never sent, in any form: nothing in the UI uses them.
const HIDDEN_KEYS = ['AUTH_SECRET', 'AUTH_PASSWORD_HASH', 'CADDY_PWD', 'ICE_PWD', 'FLICKR_API_KEY'];
// Sent as a mask when set: the UI has a field for them.
const MASKED_KEYS = ['MQTT_PASSWORD', 'EBIRD_API_KEY'];
// Masked only when the value is a secret: the BirdWeather field holds either
// the public number of the station or its token.
const MASKED_IF_SECRET = { BIRDWEATHER_ID: v => !/^\d+$/.test(String(v).trim()) };

// What a visitor who is not signed in may read in public-read mode: enough to
// label the pages. Coordinates are rounded to about a kilometre.
const PUBLIC_KEYS = ['SITE_NAME', 'SITE_BRAND', 'ELEVATION', 'DATABASE_LANG', 'MODEL',
  'DUAL_MODEL_ENABLED', 'SECONDARY_MODEL', 'CONFIDENCE', 'BIRDNET_CONFIDENCE',
  'PERCH_CONFIDENCE', 'IMAGE_PROVIDER', 'DISPLAY_CONFIDENCE'];

/** rtsp://user:pass@host → rtsp://user:••••••••@host */
function maskUrlPassword(v) {
  return String(v).replace(/(\w+:\/\/[^\s:/@]*:)[^\s@]*@/g, `$1${MASK}@`);
}

function maskValue(key, val) {
  if (MASKED_KEYS.includes(key)) return val ? MASK : val;
  if (MASKED_IF_SECRET[key]) return val && MASKED_IF_SECRET[key](val) ? MASK : val;
  return typeof val === 'string' ? maskUrlPassword(val) : val;
}

function redactSettings(conf) {
  const out = {};
  for (const [k, v] of Object.entries(conf)) {
    if (!HIDDEN_KEYS.includes(k)) out[k] = maskValue(k, v);
  }
  return out;
}

function publicSettings(conf) {
  const out = {};
  for (const k of PUBLIC_KEYS) if (k in conf) out[k] = conf[k];
  for (const k of ['LATITUDE', 'LONGITUDE']) {
    const n = parseFloat(conf[k]);
    if (Number.isFinite(n)) out[k] = n.toFixed(2);
  }
  return out;
}

/**
 * Splits incoming updates into the ones to write and the masked ones nobody
 * touched. `broken` lists values edited around the mask: the secret part would
 * be lost, so the caller must ask for it again.
 */
function resolveMasked(updates, stored) {
  const write = {}, broken = [];
  for (const [k, v] of Object.entries(updates)) {
    if (typeof v !== 'string' || !v.includes(MASK)) { write[k] = v; continue; }
    if (v !== maskValue(k, stored[k])) broken.push(k);
  }
  return { write, broken };
}

// ── Apprise: one URL per line, the secret is everything after the scheme ────
// Each mask carries a short keyed fingerprint of its line, so lines can be
// moved or removed, and a page left open since before the last save still works.
function _apprise(line, key) {
  if (!line.trim() || line.trim().startsWith('#')) return line;
  const scheme = (line.match(/^.*?[\w+-]+:\/\//) || [''])[0];
  return `${scheme}${MASK}#${crypto.createHmac('sha256', key).update(line).digest('hex').slice(0, 6)}`;
}

function redactApprise(text, key) {
  return text.split('\n').map(line => _apprise(line, key)).join('\n');
}

function restoreApprise(text, stored, key) {
  const byMask = new Map(stored.split('\n').map(line => [_apprise(line, key), line]));
  return text.split('\n').map(line => {
    if (!line.includes(MASK)) return line;
    const full = byMask.get(line.trim());
    if (full === undefined) throw new Error('A hidden notification address was edited. Enter it again in full.');
    return full;
  }).join('\n');
}

module.exports = { MASK, redactSettings, publicSettings, resolveMasked, redactApprise, restoreApprise };
