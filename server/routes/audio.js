'use strict';
/**
 * Audio routes. The handlers live in server/routes/audio/:
 *   streaming — audio-info, audio-stream, live-stream, live-pcm
 *   sound     — microphone, volume, sound cleaning and its preview
 *   monitor   — live level of the microphone (SSE)
 * First match wins.
 */
const MODULES = [require('./audio/streaming'), require('./audio/sound'), require('./audio/monitor')];

const handle = (req, res, pathname, ctx) => MODULES.some(m => m.handle(req, res, pathname, ctx));

module.exports = { handle };
