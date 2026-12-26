'use strict';
/**
 * BirdNET V3 on this station: is it installed, and its installation.
 *
 * The files are asked for from Settings -> Detection, once the terms are
 * accepted; engine/get_birdnet_v3.py downloads and checks them.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { BIRDNET_DIR } = require('./config');
const tasks = require('./tasks');

const MODEL = 'BirdNET_V3.0_Global_12K_FP16_pruned', BYTES = 98631087;
const SCRIPT = path.join(__dirname, '..', '..', 'engine', 'get_birdnet_v3.py');
const dir = () => path.join(BIRDNET_DIR, 'models');
const there = f => { try { return fs.statSync(path.join(dir(), f)).size > 0; } catch { return false; } };

let run = null, error = null;      // run: { done, total }

/** { model, installed, bytes, percent (while it downloads), error } */
function state() {
  return { model: MODEL, installed: there(MODEL + '.tflite') && there(MODEL + '_Labels.csv'), bytes: BYTES,
    percent: run ? (run.total ? Math.min(99, Math.floor(run.done / run.total * 100)) : 0) : null, error: run ? null : error };
}

function install({ python, start = spawn } = {}) {
  if (run) return state();
  const exe = python || require('../routes/audio/denoise').enginePython() || 'python3';
  run = { done: 0, total: 0 }; error = null;
  const task = tasks.begin('models', { count: false }), me = run;
  let rest = '', ok = false, ended = false;
  const end = why => {
    if (ended) return;
    ended = true; run = null; error = ok ? null : why || error || 'failed';
    task.end(ok ? 'ok' : 'failed');
    console[ok ? 'log' : 'error'](`[birdnet-v3] ${ok ? 'installed' : 'not installed: ' + error}`);
  };
  const p = start('nice', ['-n', '10', exe, SCRIPT, dir()], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', c => {
    const lines = (rest + c).split('\n'); rest = lines.pop();
    for (const l of lines) {
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.total) { me.done = m.done; me.total = m.total; task.progress(m.done, m.total); }
      if (m.error) { error = m.error; console.error('[birdnet-v3]', m.error, m.file || '', m.detail || ''); }
      if (m.ok) ok = true;
    }
  });
  p.stderr.on('data', () => {});
  p.on('error', () => end('failed'));
  p.on('close', () => end());
  return state();
}

/** Common names of the birds V2.4 does not know, or {}. */
function names(lang) {
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(lang)) return {};
  try { return JSON.parse(fs.readFileSync(path.join(dir(), 'l18n_v3', `labels_${lang}.json`), 'utf8')); } catch { return {}; }
}

module.exports = { MODEL, state, install, names };
