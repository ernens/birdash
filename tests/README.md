# Tests

```bash
npm test                                   # everything below except e2e/, about 3 minutes
node --test tests/today-page.test.js       # one file
npm run smoke -- http://yourpi.local       # opens every page of a station, fails on any error
cd engine && venv/bin/python -m unittest   # the engine
```

- `*-page.test.js`: one page, with its route, on small databases made by the test. Most open nothing outside the process.
- `charte.test.js`, `titles.test.js`, `i18n-keys.test.js`, `docs.test.js`, `load-failed.test.js`, `common-tools.test.js`, `filters-address.test.js`, `windows.test.js`, `words-icons.test.js`: rules that hold for all the pages, every language and the documents.
- `template-names.test.js`: every page and shared part is handed every name its template uses. A missing one stays silent until its line is drawn, then empties the page.
- `backup.test.js`, `restore.test.js`: settings and destinations of the backup; then a whole backup and the way back, on a station that runs, in `~/.birdash-restore-test-*` (a backup never goes under `/tmp`), about a minute.
- `update.test.js`: an update and its failures, in a made-up repository; nothing of the machine is restarted.
- `rescue.test.js`: a station whose database is damaged, gone or without room. `helpers/live-station.js` starts it, for this file and for `restore.test.js`.
- `answers.test.js`: the history of the answers, a step back, what the routes refuse. A test that answers needs a detection: `addDetections` (`helpers/station.js`).
- `traceability.test.js`: the name of a detection, the method, the deletions; and that no test opens the databases of the account it runs under.
- `science-export.test.js`: the archives of the page Detections, read back; the one setting of the place.
- `station-names.test.js`: an open station answers to its address, its names of a home network and those of its owner, and to no other, for reading as for writing; signed in, the name does not matter.
- `day-rows.test.js`: the daily figures kept in memory are those of a whole read, whoever wrote or deleted in the meantime; nobody waits for the forecast nor for the pairs of the day.
- `review-days.test.js`: the songs to check kept day by day give the list of one whole read; an answer reads its day again and no other; no reading of every answer for every clip.
- `phone.test.js`: one header line, one menu that holds every page, the filters in one window, nothing of it on a computer.
- `interface-1166.test.js`: what the look at every page found in January 2027: class names that collide, questions in the window of the browser, dates in words, pages that move while they are read.
- `places.test.js`: recorders left elsewhere: what a card says of itself, a place from its creation to its report, nothing mixed with the station. The analysis: `engine/test_places.py`.
- `report.test.js`: the ranks of the species, the hours, the seasons, the gaps; the page.
- `migrations.test.js`, `migrations-sandbox.sh`: migrations on made-up machines.
- `server.test.js`, `security-codeql.test.js`, `safe-config.test.js`, `audit-fixes.test.js`: the server and its guards.
- `helpers/`, `fixtures/`: what they share.
- `e2e/`: in a browser, on a station (`BIRDASH_URL=http://yourpi.local npx playwright test`). Needs `@playwright/test`, and is not run by GitHub.

## On a real station

A station holds years of data that exist nowhere else. A test that runs on one only looks: no confirm, reject, favourite, setting, purge, update or restart. In Playwright, stop the rest at the door:

```js
await context.route('**/birds/api/**', r =>
  r.request().method() === 'GET' || r.request().url().endsWith('/api/query') ? r.continue() : r.abort());
```

`scripts/screenshots.mjs` works this way.

## Finding things in a page

Buttons, fields and lists carry a `data-testid`, made of the page and the thing: `review-view-sheet`, `detections-row`, `settings-station-ebird-api-key`. Give one to each new control. To see those of a page:

```bash
grep -oh 'data-testid="[^"]*"' public/review.html | sort -u
```
