'use strict';
/**
 * Settings → Notifications. The rules themselves are in birdnet.conf, saved
 * like the other settings.
 *
 *   GET  /api/apprise               — where messages go, one address per line, masked
 *   POST /api/apprise               — { urls }
 *   POST /api/apprise/test          — { urls } as typed, saved or not
 *   GET  /api/notifications/history — ?limit: latest messages, problems in progress
 *   POST /api/digest/preview        — weekly summary, not sent
 *   POST /api/digest/send-now       — weekly summary, sent once more
 *   POST /api/mqtt/test             — { settings }: MQTT_* as typed, saved or not
 */
const path = require('path');
const fsp = require('fs').promises;
const alerts = require('../lib/alerts');
const auth = require('../lib/auth');
const digest = require('../lib/weekly-digest');
const mqtt = require('../lib/mqtt-publisher');
const notify = require('../lib/notify');
const safeConfig = require('../lib/safe-config');
const secrets = require('../lib/secrets');
const TEXTS = require('../lib/alert-i18n');

const CHANNELS = path.join(__dirname, '..', '..', 'config', 'apprise.txt');
const maskKey = () => auth.getConfig().secret || 'birdash';
const stored = async () => (await fsp.readFile(CHANNELS, 'utf8').catch(() => '')).trim();

/** The real addresses behind what the page shows. */
async function unmask(urls) {
  if (typeof urls !== 'string') throw new Error('urls must be a string');
  const lines = urls.split('\n').map(l => l.trim()).filter(Boolean).join('\n');
  return secrets.restoreApprise(lines, await stored(), maskKey());
}

const ROUTES = {
  'GET /api/apprise': async () => ({ urls: secrets.redactApprise(await stored(), maskKey()) }),
  'POST /api/apprise': async ({ body }) => {
    await safeConfig.writeRaw(CHANNELS, (await unmask(body.urls)) + '\n', { label: 'POST /api/apprise' });
    return { ok: true };
  },
  'POST /api/apprise/test': async ({ body, conf }) => {
    const x = (TEXTS[notify.language(conf)] || TEXTS.en).test;
    await notify.tryChannels(await unmask(body.urls), `${x.title} · ${notify.stationName(conf)}`, x.body);
    return { ok: true };
  },
  'GET /api/notifications/history': async ({ query }) => ({
    events: await notify.history(Math.min(500, Math.max(1, parseInt(query.get('limit'), 10) || 20))),
    active: alerts.inProgress(),
  }),
  'POST /api/digest/preview': async ({ ctx, conf }) => ({ ok: true, ...digest.buildDigest(ctx.db, notify.language(conf)) }),
  'POST /api/digest/send-now': ({ ctx, conf }) => digest.sendWeeklyDigest(ctx.db, conf, { manual: true }),
  'POST /api/mqtt/test': async ({ body, conf }) => {
    const typed = Object.fromEntries(Object.entries(body.settings || {}).filter(([k]) => /^MQTT_/.test(k)).map(([k, v]) => [k, String(v ?? '')]));
    const { write, broken } = secrets.resolveMasked(typed, conf);
    if (broken.length) throw new Error('A hidden password was edited. Enter it again in full.');
    return { ok: true, ...(await mqtt.publishTest(write)) };
  },
};

function handle(req, res, pathname, ctx) {
  const route = ROUTES[`${req.method} ${pathname}`];
  if (!route) return false;
  if (req.method === 'POST' && !ctx.requireAuth(req, res)) return true;
  (async () => {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    try {
      let raw = '';
      if (req.method === 'POST') for await (const chunk of req) { raw += chunk; if (raw.length > 65536) throw new Error('Body too large'); }
      const conf = await ctx.parseBirdnetConf().catch(() => ({}));
      send(200, await route({ body: JSON.parse(raw || '{}'), query: new URL(req.url, 'http://x').searchParams, conf, ctx }));
    } catch (e) { send(400, { error: e.message }); }
  })();
  return true;
}

module.exports = { handle };
