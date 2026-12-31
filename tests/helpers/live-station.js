'use strict';
/**
 * A station that lives: its server, a second program that writes in the same
 * database, and services that really stop, start and start again after a
 * failure. Stand-ins only for sudo and systemctl.
 *
 * In the folder of the user, never under /tmp: a backup refuses to go there.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');

function liveStation(PORT) {
  const base = fs.mkdtempSync(path.join(os.homedir(), '.birdash-restore-test-'));
  process.env.TMPDIR = base;
  const st = require('./station').createStation();
  const URL = `http://127.0.0.1:${PORT}`;
  const P = { db: path.join(st.home, 'birds.db'), own: path.join(st.repo, 'birdash.db'), nas: path.join(st.home, 'nas'), pids: path.join(st.home, 'pids'), conf: path.join(st.home, 'birdnet.conf') };
  const env = { ...st.env, BIRDASH_PORT: String(PORT), BIRDASH_RESTORE_WAIT_S: '12', BIRDENGINE_STATUS: path.join(st.home, 'none.json') };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  fs.mkdirSync(P.pids);
  fs.writeFileSync(path.join(st.home, 'engine.js'), `
    const db = new (require(${JSON.stringify(require.resolve('better-sqlite3'))}))(process.argv[2]); db.pragma('journal_mode = WAL');
    setInterval(() => { try { db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (date('now'), time('now'), 'Pica pica', 'Pie', .9, '', 'live')").run(); } catch (e) { console.error(e.message); } }, 100);`);
  // Like Restart=on-failure: again half a second after a failure, not after a stop.
  fs.writeFileSync(path.join(st.home, 'keep.sh'), `#!/bin/sh
trap 'kill $c 2>/dev/null; wait $c; exit 0' TERM
while :; do "$@" & c=$!; wait $c; [ $? = 0 ] && exit 0; sleep 0.5; done
`, { mode: 0o755 });
  fs.writeFileSync(path.join(st.home, 'bin', 'sudo'), '#!/bin/sh\n[ "$1" = -n ] && shift\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(st.home, 'bin', 'systemctl'), `#!/bin/sh
P=${P.pids}/$2
up() { [ -f $P ] && kill -0 $(cat $P) 2>/dev/null; }
case "$1" in
  is-active) if up; then echo active; else echo inactive; exit 3; fi ;;
  stop) echo "stop $2" >> ${P.pids}/log; if up; then kill $(cat $P); while kill -0 $(cat $P) 2>/dev/null; do sleep 0.05; done; fi; rm -f $P ;;
  start) up && exit 0; echo "start $2" >> ${P.pids}/log
    case $2 in
      birdash) nohup ${st.home}/keep.sh ${process.execPath} ${st.repo}/server/server.js >> ${st.home}/server.log 2>&1 & ;;
      *) nohup ${st.home}/keep.sh ${process.execPath} ${st.home}/engine.js ${P.db} > ${st.home}/$2.log 2>&1 & ;;
    esac; echo $! > $P ;;
esac
`, { mode: 0o755 });
  const ctl = (...a) => spawnSync(path.join(st.home, 'bin', 'systemctl'), a, { env, encoding: 'utf8' });
  const api = async (p, body) => {
    const r = await fetch(URL + '/api' + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  return {
    st, P, env, URL, sleep, ctl, api,
    script: (name, ...a) => spawnSync(process.execPath, [path.join(st.repo, 'scripts', name), ...a], { cwd: st.repo, env, encoding: 'utf8', timeout: 90000 }),
    up: async (ok = r => r.ok) => { for (let i = 0; i < 150; i++) { try { if (ok(await fetch(URL + '/api/health'))) return; } catch { /* not yet */ } await sleep(100); } throw new Error('server: ' + fs.readFileSync(path.join(st.home, 'server.log'), 'utf8').slice(-800)); },
    settled: async () => { for (let i = 0; i < 200; i++) { try { const r = (await api('/backup-health')).body.restore; if (!['checking', 'restoring'].includes(r.state)) return r; } catch { /* stopped meanwhile */ } await sleep(200); } throw new Error('never ended'); },
    count: (where = '1=1', f = P.db) => { const db = new Database(f, { readonly: true }); try { return db.prepare(`SELECT COUNT(*) FROM detections WHERE ${where}`).pluck().get(); } finally { db.close(); } },
    kept: () => fs.readdirSync(st.home).filter(f => f.startsWith('before-restore-')),
    history: () => JSON.parse(fs.readFileSync(path.join(st.repo, 'config', 'backup-history.json'), 'utf8')),
    /** 2 000 detections of 2026. */
    fill: () => {
      const db = new Database(P.db);
      db.exec('CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL, Model VARCHAR(50), Source TEXT)');
      const put = db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?, ?, 'Turdus merula', 'Merle noir', .9, ?, 'BirdNET')");
      db.transaction(() => { for (let i = 0; i < 2000; i++) put.run(`2026-0${1 + i % 9}-1${i % 10}`, `0${i % 10}:${String(i % 60).padStart(2, '0')}:00`, `Merle_noir-90-x-${i}.mp3`); })();
      db.close();
    },
    saveTo: (content = ['db', 'config'], more = {}) => fs.writeFileSync(path.join(st.repo, 'config', 'backup.json'), JSON.stringify({ version: 2, destination: 'local', content, schedule: 'manual', keep: 1, monthly: false, ...more, local: { path: P.nas } })),
    end: () => { for (const s of ['birdengine-stability', 'birdengine', 'birdash']) ctl('stop', s); fs.rmSync(base, { recursive: true, force: true }); },
  };
}

module.exports = { liveStation };
