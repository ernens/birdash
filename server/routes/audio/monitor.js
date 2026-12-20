'use strict';
/**
 * audio/monitor — GET /api/audio/monitor: live level of the microphone, as
 * server-sent events. RMS and peak in dBFS for each channel, every 500 ms.
 */
const { spawn } = require('child_process');
const { readJsonFile } = require('../../lib/config');
const { AUDIO_CONFIG_PATH } = require('./_helpers');

function handle(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/audio/monitor') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    const config = readJsonFile(AUDIO_CONFIG_PATH) || {};
    const device = config.device_id || 'default';
    const channels = config.input_channels || 2;
    const sampleRate = 48000;
    const proc = spawn('arecord', [
      '-D', device, '-f', 'S16_LE', '-r', String(sampleRate),
      '-c', String(channels), '-t', 'raw',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    const bytesPerSample = 2;
    const chunkDuration = 0.5;
    const chunkBytes = sampleRate * channels * bytesPerSample * chunkDuration;
    let buffer = Buffer.alloc(0);

    proc.stdout.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      while (buffer.length >= chunkBytes) {
        const chunk = buffer.subarray(0, chunkBytes);
        buffer = buffer.subarray(chunkBytes);
        const samplesPerChannel = (chunkBytes / bytesPerSample) / channels;
        const rms = [0, 0];
        let peak = [0, 0];
        for (let i = 0; i < chunkBytes; i += bytesPerSample * channels) {
          for (let ch = 0; ch < channels; ch++) {
            const offset = i + ch * bytesPerSample;
            if (offset + 1 < chunk.length) {
              const sample = chunk.readInt16LE(offset) / 32768.0;
              rms[ch] += sample * sample;
              const abs = Math.abs(sample);
              if (abs > peak[ch]) peak[ch] = abs;
            }
          }
        }
        const rms0db = rms[0] > 0 ? Math.round(10 * Math.log10(rms[0] / samplesPerChannel) * 10) / 10 : -60;
        const peak0db = peak[0] > 0 ? Math.round(20 * Math.log10(peak[0]) * 10) / 10 : -60;
        const event = {
          ch0_rms_db: rms0db,
          ch1_rms_db: channels > 1 && rms[1] > 0 ? Math.round(10 * Math.log10(rms[1] / samplesPerChannel) * 10) / 10 : -60,
          ch0_peak_db: peak0db,
          clipping_ch0: peak[0] > 0.99,
          clipping_ch1: peak[1] > 0.99,
          timestamp: Date.now(),
        };
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    });
    proc.stderr.on('data', () => {});
    proc.on('close', () => { try { res.end(); } catch {} });
    // A failed arecord exec (device busy / missing) would otherwise emit an
    // unhandled 'error' that crashes the whole server process.
    proc.on('error', () => { try { res.end(); } catch {} });
    req.on('close', () => { proc.kill(); });
    return true;
  }

  return false;
}

module.exports = { handle };
