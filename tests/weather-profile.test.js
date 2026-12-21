'use strict';
/**
 * /api/weather/species-profile: the same answer as the old join (weather
 * hour first, then every detection of that hour), read from the species.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { startStation } = require('./helpers/station');

const WMO = `CASE WHEN w.weather_code = 0 THEN 'clear' WHEN w.weather_code <= 2 THEN 'partly_cloudy' WHEN w.weather_code = 3 THEN 'cloudy'
  WHEN w.weather_code <= 48 THEN 'fog' WHEN w.weather_code <= 57 THEN 'drizzle' WHEN w.weather_code <= 67 OR (w.weather_code BETWEEN 80 AND 82) THEN 'rain'
  WHEN w.weather_code BETWEEN 71 AND 86 THEN 'snow' WHEN w.weather_code >= 95 THEN 'storm' ELSE 'unknown' END`;

function fill(station) {
  const db = new Database(station.env.BIRDASH_DB);
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL,
    Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL, Model VARCHAR(50), Source TEXT)`);
  const add = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name) VALUES (?,?,?,?,?,?)');
  fs.mkdirSync(path.join(station.repo), { recursive: true });
  const vdb = new Database(path.join(station.repo, 'birdash.db'));
  vdb.exec(`CREATE TABLE weather_hourly (date TEXT NOT NULL, hour INTEGER NOT NULL, temp_c REAL, humidity_pct REAL, wind_kmh REAL,
    wind_dir_deg INTEGER, precip_mm REAL, cloud_pct REAL, pressure_hpa REAL, weather_code INTEGER, fetched_at INTEGER NOT NULL, PRIMARY KEY(date, hour))`);
  const wx = vdb.prepare('INSERT INTO weather_hourly (date, hour, temp_c, wind_kmh, precip_mm, weather_code, fetched_at) VALUES (?,?,?,?,?,?,0)');
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const codes = [0, 1, 3, 45, 53, 61, 81, 73, 95];
  db.transaction(() => vdb.transaction(() => {
    for (let d = 1; d <= 28; d++) {
      const date = `2026-11-${String(d).padStart(2, '0')}`;
      for (let h = 0; h < 24; h++) {
        if (rnd() < 0.9) wx.run(date, h, -20 + rnd() * 60, rnd() * 40, rnd() < 0.3 ? rnd() * 3 : 0, codes[Math.floor(rnd() * codes.length)]);
        for (let k = 0; k < 4; k++) {
          const [sci, com] = [['Erithacus rubecula', 'Rougegorge familier'], ['Turdus merula', 'Merle noir'], ['Oriolus oriolus', "Loriot d'Europe"], ['Oriolus oriolus', 'Loriot dEurope']][Math.floor(rnd() * 4)];
          add.run(date, `${String(h).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`, sci, com, 0.5 + rnd() * 0.5, 'x.mp3');
        }
      }
    }
  })())();
  vdb.close(); db.close();
}

test('species-profile: the same figures, by scientific or common name', async t => {
  const station = await startStation(17502, { before: fill });
  t.after(() => station.stop());
  const db = new Database(station.env.BIRDASH_DB, { readonly: true });
  db.exec(`ATTACH '${path.join(station.repo, 'birdash.db')}' AS vdb`);
  const OLD = `FROM vdb.weather_hourly w JOIN detections d ON d.Date = w.date AND CAST(SUBSTR(d.Time, 1, 2) AS INT) = w.hour
    WHERE d.Sci_Name = ? AND d.Confidence >= ?`;
  for (const [ask, sci] of [['Erithacus rubecula', 'Erithacus rubecula'], ['Merle noir', 'Turdus merula'], ["Loriot d'Europe", 'Oriolus oriolus']]) {
    const got = await fetch(`http://127.0.0.1:17502/api/weather/species-profile?species=${encodeURIComponent(ask)}&conf=0.7`).then(r => r.json());
    const cond = db.prepare(`SELECT ${WMO} AS condition, COUNT(*) AS n ${OLD} GROUP BY condition ORDER BY n DESC`).all(sci, 0.7);
    const stats = db.prepare(`SELECT COUNT(*) AS total, ROUND(AVG(w.temp_c), 1) AS avg_temp FROM vdb.weather_hourly w JOIN detections d
      ON d.Date = w.date AND CAST(SUBSTR(d.Time, 1, 2) AS INT) = w.hour WHERE d.Sci_Name = ? AND d.Confidence >= ? AND w.temp_c IS NOT NULL`).get(sci, 0.7);
    const sortC = a => a.map(x => x.condition + ':' + x.n).sort();
    assert.deepEqual(sortC(got.conditions), sortC(cond), ask);
    assert.equal(got.stats.total, stats.total, ask);
    assert.equal(got.stats.avg_temp, stats.avg_temp, ask);
    assert.equal(got.temp_bins.reduce((s, b) => s + b.n, 0), stats.total, ask);
    assert.ok(stats.total > 0);
  }
  db.close();
});
