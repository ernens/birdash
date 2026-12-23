'use strict';
/**
 * Opens a stream of server-sent events.
 *
 * Caddy compresses the answers of the API. Most of the time a stream escapes,
 * its first piece being tiny; when two pieces come together it is compressed,
 * and Caddy then holds every event back in its compressor: the page waits for
 * nothing (1.111.0, one opening in eight). `Content-Encoding: identity` says
 * that the matter is settled; `no-transform` says it to other proxies.
 */
function openStream(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Content-Encoding': 'identity', 'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
}
module.exports = { openStream };
