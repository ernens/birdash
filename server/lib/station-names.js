'use strict';
/**
 * The names a station without sign-in answers to.
 *
 * A browser lets a page speak to the address it came from, and goes by the name.
 * A hostile site may make its own name lead to an address of the home network:
 * its page then passes for the station (« DNS rebinding »), whatever the
 * firewall, since it is the owner's browser that asks. With a sign-in it has no
 * session; without one it could read and change everything. So an open station
 * answers only to what no stranger can make lead here:
 *   - an address (192.168.…): no name to turn round;
 *   - a name without a dot, or of a home network: nobody can buy one;
 *   - the name of this Pi in the domain its network gives it;
 *   - the names its owner wrote in the settings (STATION_NAMES).
 */
const fs = require('fs');
const net = require('net');
const os = require('os');

// Never sold on the internet, or given to one's own machines only.
const HOME = ['local', 'localhost', 'localdomain', 'lan', 'home', 'home.arpa', 'internal', 'intranet', 'private', 'corp', 'fritz.box', 'ts.net'];
const NAME = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]{0,62})(\.[a-z0-9_]([a-z0-9_-]{0,62}))*$/;
const MOST = 10;

/** The bare name in a Host header or a typed address: no protocol, port, path or last dot. */
function bare(s) {
  const h = String(s || '').trim().slice(0, 300).toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/, 1)[0];
  const v6 = h.match(/^\[([^\]]+)\]/);
  return v6 ? v6[1] : net.isIP(h) ? h : h.replace(/:\d*$/, '').replace(/\.$/, '');
}

const list = s => [...new Set(String(s || '').split(/[\s,;]+/).map(bare).filter(Boolean))];
/** What may be written in the settings: names, and not too many. */
const valid = s => typeof s === 'string' && s.length <= 2000 && list(s).length <= MOST && list(s).every(n => NAME.test(n));

let _domains = null;
/** The domains this Pi was given by its network. */
function domains() {
  if (_domains) return _domains;
  try { _domains = [...fs.readFileSync('/etc/resolv.conf', 'utf8').matchAll(/^\s*(?:search|domain)\s+(.+)$/gm)].flatMap(m => list(m[1])); } catch { _domains = []; }
  return _domains;
}

/** Does the station answer to this Host? extra: names of the settings; origins: BIRDASH_CORS_ORIGINS. */
function known(host, extra = '', { own = os.hostname(), search = domains(), origins = process.env.BIRDASH_CORS_ORIGINS } = {}) {
  const h = bare(host);
  if (!h || net.isIP(h) || !h.includes('.')) return true;      // no Host at all: no browser
  if (HOME.some(x => h.endsWith('.' + x))) return true;
  if (search.some(x => h === `${own.toLowerCase()}.${x}`)) return true;
  return list(extra).includes(h) || list(origins).includes(h);
}

module.exports = { known, bare, list, valid };
