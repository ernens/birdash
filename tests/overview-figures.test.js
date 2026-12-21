'use strict';
// Overview: a species the station hears all year is not "rare" because eBird
// has no recent list nearby (1.84.0).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Database = require('better-sqlite3');

function call(route, url, ctx) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(new EventEmitter(), { method: 'GET', url, headers: {} });
    let status;
    const res = { writeHead(s) { status = s; }, end(b) { resolve({ status, body: JSON.parse(b) }); } };
    if (!route.handle(req, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  });
}

test('rare today: eBird absence is not enough for a species heard on many days', async () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT);
    CREATE VIEW active_detections AS SELECT * FROM detections;
    CREATE TABLE daily_stats (date TEXT, sci_name TEXT, com_name TEXT, count INT, count_07 INT);`);
  const day = n => new Date(Date.UTC(2026, 11, 21) - n * 864e5).toISOString().slice(0, 10);
  const add = db.prepare('INSERT INTO daily_stats VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 40; i++) add.run(day(i), 'Turdus merula', 'Merle noir', 3, 3);          // every day
  for (let i = 1; i <= 12; i++) add.run(day(i * 20), 'Phylloscopus collybita', 'Pouillot véloce', 2, 2); // 12 days
  for (let i = 1; i <= 9; i++) add.run(day(i * 30), 'Anthus spinoletta', 'Pipit spioncelle', 1, 1);    // 9 days
  add.run(day(400), 'Fulica atra', 'Foulque macroule', 5, 5);                                        // over a year ago
  const det = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?)');
  for (const [sci, com] of [['Turdus merula', 'Merle noir'], ['Phylloscopus collybita', 'Pouillot véloce'], ['Anthus spinoletta', 'Pipit spioncelle'], ['Fulica atra', 'Foulque macroule'], ['Bombycilla garrulus', 'Jaseur boréal']])
    det.run('2026-12-21', '10:00:00', sci, com, 0.9, 'x.mp3');
  const ebirdFreq = { checkRarity: () => ({ isRare: true, source: 'ebird' }) };  // eBird: nobody nearby
  require('../server/lib/result-cache').clearAll();
  const r = await call(require('../server/routes/data'), '/api/rare-today?date=2026-12-21&conf=0.7', { db, ebirdFreq, JSON_CT: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map(x => x.Com_Name).sort(), ['Foulque macroule', 'Jaseur boréal', 'Pipit spioncelle']);
});
