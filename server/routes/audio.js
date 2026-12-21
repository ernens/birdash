'use strict';
/**
 * Audio routes. The handlers live in server/routes/audio/:
 *   streaming — audio-info, audio-stream, live-stream, live-pcm
 *   sound     — microphone, volume, sound cleaning and its preview
 *   monitor   — live level of the microphone (SSE)
 *   denoise   — advanced cleaning of one detection clip, for listening
 * First match wins.
 */
const MODULES = [require('./audio/streaming'), require('./audio/sound'), require('./audio/monitor'), require('./audio/denoise')];

const handle = (req, res, pathname, ctx) => MODULES.some(m => m.handle(req, res, pathname, ctx));

module.exports = { handle };
