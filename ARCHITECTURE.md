# How BirdStation is built

**English** | [Français](ARCHITECTURE.fr.md) | [Deutsch](ARCHITECTURE.de.md) | [Nederlands](ARCHITECTURE.nl.md)

For those who want to read or change the code. To use a station, see the [README](README.md).

[1. Overview](#1-overview) · [2. Detection engine](#2-detection-engine) · [3. Server](#3-server) · [4. What the server does on its own](#4-what-the-server-does-on-its-own) · [5. Data](#5-data) · [6. Site](#6-site) · [7. Speed](#7-speed) · [8. Updates](#8-updates) · [9. Settings files](#9-settings-files)

---

## 1. Overview

```mermaid
flowchart LR
  mic([Microphone]) --> rec[record.sh<br>45 s recordings]
  rec --> eng[Engine, Python<br>BirdNET, Perch]
  eng --> db[(birds.db)]
  eng --> clips[(Sounds, MP3)]
  db --> srv[Server, Node.js<br>port 7474]
  val[(birdash.db<br>listens, weather)] <--> srv
  srv --> caddy[Caddy<br>ports 80 and 443]
  clips --> caddy
  site[public/<br>Vue 3 pages] --> caddy
  caddy --> you([Browser])
  srv --> out([Notifications, MQTT, backup])
```

Two programs that share nothing but files. The **engine** (Python, `engine/`) listens and writes detections. The **server** (Node.js, `server/`) answers the pages and does the rest. Either one can stop without the other. The **site** (`public/`) is plain files with no build step: what is in the repository is what the browser gets.

| Service (systemd) | Does |
|---|---|
| `birdengine-recording` | `engine/record.sh`: records without a break, one WAV file after the other |
| `birdengine` | `engine/engine.py`: analyses each recording |
| `birdengine-stability` | `engine/stability.py`: listens again to weak detections, off unless asked for |
| `birdash` | `server/server.js`, on `127.0.0.1:7474` |
| `caddy` | the only one open to the network: files, recordings once the server agrees, `/birds/api/` to the server, `/birds/terminal/` to ttyd for a signed-in user |
| `ttyd` | terminal in the browser, off until started from the settings |
| `birdash-deadman`, `birdash-audio-watchdog` (timers) | tell a [dead station](docs/README-deadman.md) and a [stuck sound card](docs/README-audio-watchdog.md) |

```
engine/        detection engine, its models and tests
server/        server.js, routes/ (one file per subject), lib/ (what the routes use)
public/        the pages; js/ shared code, css/, i18n/ texts, settings/ tabs of the settings
config/        shipped settings, and those of the station (not versioned)
scripts/       update, rollback, migrations, screenshots, maintenance
tests/         Node tests; tests/e2e/ in a browser
docs/          themes, quality figures, watchdogs
tft-display/   small screen wired to the Pi
screenshots/   pictures of the README, made by scripts/screenshots.mjs
```

---

## 2. Detection engine

Models, scores and settings in detail: [engine/ENGINE.md](engine/ENGINE.md).

### From sound to detection

1. **Recording.** `arecord` on the ALSA device `birdash`, described in `~/.asoundrc`: `dsnoop` (several programs can listen), `softvol` (volume), `plug`. 48 kHz when the microphone can, `RECORDING_LENGTH` seconds (45). `server/lib/microphone.js` writes that file when the microphone changes.
2. **Voices and dogs.** With the filters on, YAMNet (`yamnet_filter.py`) drops the whole recording.
3. **Cleaning.** High-pass, low-pass, steady noise reduction (off by default), even volume. Only for what the models hear: clips are cut from the untouched recording.
4. **Models.** Windows of 3 s for BirdNET, 5 s for Perch.
5. **Check.** A detection of the second model under its standalone threshold (0.85) needs an echo from the first one (0.15) on a window that overlaps by at least 1 s.
6. **Region.** The species expected at this place this week.
7. **Pause.** A species heard less than 300 s ago is skipped, unless the confidence reaches 0.995.
8. **Writing.** Row in `birds.db`, MP3 clip in `~/BirdSongs/Extracted/By_Date/<day>/<species>/`, sending to BirdWeather.

**Clips not found** (`sounds.py`): once a day, the name of a clip whose file is not there moves from `File_Name` to `Audio_Missing`, and comes back when the file does. A disk not mounted, or a database restored before its sounds, costs nothing. When 200 or more go at once, `config/sounds-missing.json` is written, an alert leaves and the search becomes hourly, for a month at most.

**Clips** (`clips.py`): MP3, mono, 48 kHz, 128 kb/s. `CLIP_LENGTH=short` keeps the analysed window and 1.5 s on each side; `15` keeps 15 s that begin 3 s before the window, up to 6 s before it when the recording ends (9 to 15 s then). Each clip says where its window is, in an ID3 tag (`birdash_window`, in seconds of the clip), read by the pages (`clipWindow`), by `locate.py` and by `clip-clarity.js`. Clips made before 1.143.0 have no tag and are at 24 kHz: their length tells.

### Choice of models

`MODEL` and `SECONDARY_MODEL` in `birdnet.conf`. `CHECKS` in `engine.py` lists the pairs in which the first checks the second: V2.4 checks Perch, V3 checks Perch, V2.4 checks V3. `TRIAL_MODEL` adds a third one that writes only to `trial_heard` and `trial_files`.

Three detectors are told apart everywhere: BirdNET (V1, V2.4), BirdNET V3, Perch. The rule from a model name is in `family()` (`engine/models.py`), `server/lib/detectors.js` and `public/js/bird-shared.js`.

### Settings and state

The engine watches `birdnet.conf` and applies a change within seconds. A model that cannot be loaded leaves the current one running. What really runs is in `/dev/shm/birdengine-status.json` (`GET /api/engine-status`): the settings page shows that, not the saved settings. The settings that decide the counts are noted in `engine_settings` each time they change, so that the pages compare only what can be compared.

### Files

| File | Does |
|---|---|
| `engine.py` | `BirdEngine`: the loop, the checks, the pause, the status |
| `models.py` | BirdNET V1, V2.4 and V3, Perch, regional model |
| `audio.py` | reading, sound level, cleaning, cutting into windows |
| `clips.py`, `birdweather.py`, `db.py`, `watcher.py` | clips, sending, tables, new recordings |
| `sounds.py` | clips the database names but the disk does not have |
| `yamnet_filter.py` | voices and dogs |
| `trial.py` | model on trial |
| `places.py` | the sounds of a recorder left elsewhere |
| `locate.py`, `stability.py` | where the call is, weak detections heard again |
| `others.py` | what else each model hears in a song |
| `second_ear.py` | whether another model hears the same bird in a clip |
| `get_birdnet_v3.py`, `download_birdnet.sh` | downloads |
| `range_filter_cli.py`, `range_year.py` | species of the week, species of the year |
| `filter_preview.py`, `denoise_clip.py` | before and after in the settings, cleaned clip |
| `quantize_perch_mac.py` | how the light Perch was made |

### Where the call is

| What | When | Cost | Where |
|---|---|---|---|
| First box, from the sound | clip shown (detailed view, Today) | in the browser | `locateCall`, `bird-shared.js` |
| Place found by the model | clip left open in the detailed view | a few seconds, once per clip | `engine/locate.py`, `server/lib/call-location.js`, `detection_bbox_v1` |
| The same, ahead of time | at night, for the clips that wait to be checked | an hour at most, one process at the lowest priority | `server/lib/locate-ahead.js`, `locate.py --batch` |
| Recentring check | confidence < 0.6, opt-in worker | a few seconds per detection | `engine/stability.py`, `detection_stability_v1` |

`GET /api/detections/clip?file=` gives the analysed window, the place and the check; `POST /api/detections/locate` asks the model. An `unstable` detection is listed on the review page (`recentering_unstable` in `config/detection_rules.json`). Details in [`engine/ENGINE.md`](engine/ENGINE.md). [`docs/refinement/SPEC-v2.md`](docs/refinement/SPEC-v2.md) describes the first version, replaced in 1.113.0.

---

## 3. Server

`server/server.js`: Node's own `http`, no framework. Each request goes through, in this order: size limit (1 MB), security headers, origin check, rate limit (1,200 requests a minute per address, 300 writes), sign-in, then the route files one after the other. Each exports `handle(req, res, pathname, ctx)` and returns `true` when the request is its own.

`POST /api/query` lets the pages read the database: one `SELECT`, `WITH` or `PRAGMA` statement, 4,000 characters, on a connection that cannot write.

### Routes

| File in `server/routes/` | Subject | Main addresses |
|---|---|---|
| `audio.js` | Microphone, volume, cleaning, live level, live sound; parts in `routes/audio/` | `/api/audio/*`, `/api/live-stream`, `/api/live-pcm` |
| `auth.js` | Sign-in | `/api/auth/*` |
| `backup.js` | Backup | `/api/backup-*` |
| `biodiversity.js` | Biodiversity page | `/api/biodiversity` |
| `bug-report.js` | Bug reports | `/api/bug-report` |
| `calendar.js` | Calendar page | `/api/calendar/*` |
| `changelog.js` | What changed, version by version | `/api/changelog` |
| `compare.js` | Compare two species | `/api/compare`, `/api/compare/pairs` |
| `comparison.js` | Seasons page | `/api/seasons/report` |
| `data.js` | Favourites, notes, rare today, read-only SQL | `/api/favorites`, `/api/notes`, `/api/rare-today`, `/api/query` |
| `database.js` | State and check of the databases | `/api/database`, `/api/database/check`, `/api/rescue` |
| `detection-profiles.js` | Permissive, balanced, strict and your own | `/api/detection-profiles` |
| `detections-list.js` | Detections page, CSV file, archives for other programs | `/api/detections/groups`, `/api/export`, `/api/export/detections`, `/api/export/table`, `/api/export/sounds` |
| `detections.js` | Listens and their history, what waits to be checked, health | `/api/validations`, `/api/bulk-validate`, `/api/answers`, `/api/flagged-detections`, `/api/health` |
| `external.js` | BirdWeather, eBird, weather | `/api/birdweather`, `/api/ebird-notable`, `/api/weather*` |
| `groups.js` | Group analysis | `/api/groups` |
| `home.js` | Home page | `/api/home`, `/api/home/news` |
| `live.js` | Live processing; the day in songs for the wall screens | `/api/live/*` |
| `metrics.js` | Prometheus | `/api/metrics`, `/metrics` |
| `migrations.js` | Migrations page | `/api/migrations`, `/api/migrations/news` |
| `models-compare.js` | Models page | `/api/models/compare` |
| `notifications.js` | Addresses, trial message, latest messages, weekly summary, MQTT test | `/api/apprise`, `/api/notifications/history`, `/api/digest/*`, `/api/mqtt/test` |
| `photos.js` | Photos, videos, names and facts about a species | `/api/photo*`, `/api/species-info`, `/api/species-names`, `/api/species-videos` |
| `places.js` | Recorders page; the report and the answers of a place | `/api/places`, `/api/places/readers` |
| `power.js` | Restart or switch off the Pi | `/api/power` |
| `purge.js` | Purge and trash | `/api/purge/*` |
| `listening.js` | hours really listened to, covered by rain or wind, or missed | `/api/listening`, `/api/listening/period` |
| `quality.js` | Quality page, how far each species can be believed | `/api/quality`, `/api/quality/species`, `/api/quality/marks`, `/api/quality/random-sample`, `/api/method` |
| `report.js` | Report page: what can be said of a period, a year at most | `/api/report` |
| `share.js` | Share page: what is ready to hand over, the folder to download, what was sent | `/api/share`, `/api/share/file`, `/api/share/sent` |
| `curiosities.js` | Curiosities page: mimics, night travellers and singers; the songs set aside | `/api/curiosities`, `/api/set-aside` |
| `range-filter.js` | Species expected here this week | `/api/range-filter/preview` |
| `refinement.js` | Where the call is, what else the song could be, the songs recognised by ear | `/api/detections/clip`, `/api/detections/locate`, `/api/detections/others`, `/api/detections/heard`, `/api/bird-search` |
| `security.js` | HTTPS | `/api/security/https` |
| `settings.js` | Settings, live log | `/api/settings`, `/api/logs` |
| `setup.js` | First start | `/api/setup/*` |
| `sound-level.js` | Level of the recordings | `/api/sound-level` |
| `reference.js` | Recordings to compare a clip with | `/api/reference`, `/api/reference/prepare`, `/api/reference/sound` |
| `station-count.js` | How many stations were counted | `/api/station-count` |
| `storage.js` | Room taken, cleaning | `/api/storage*` |
| `system.js` | Services, machine, models, V3 download, terminal | `/api/services`, `/api/system-health`, `/api/models`, `/api/birdnet-v3`, `/api/engine-status`, `/api/terminal` |
| `tasks.js` | Tasks in progress | `/api/tasks` |
| `tft-display.js` | Small screen wired to the Pi | `/api/tft-display/*` |
| `timeline.js` | Timeline page | `/api/timeline` |
| `today.js` | Today page | `/api/today`, `/api/today/moments`, `/api/today/usual` |
| `trends.js` | Statistics and phenology | `/api/trends`, `/api/phenology` |
| `trial.js` | Model on trial | `/api/trial`, `/api/trial/songs`, `/api/trial/judge` |
| `trial-blind.js` | Songs of both sides listened to without knowing who heard | `/api/trial/blind`, `/api/trial/blind/*` |
| `updates.js` | Updates | `/api/update-status`, `/api/apply-update`, `/api/rollback-update` |
| `weather-effects.js` | Effect of the weather, search by weather | `/api/weather/effects`, `/api/weather/search` |

### Shared code

In `server/lib/`. The first lines of each file say why it is made so.

| | |
|---|---|
| **Database** | `db` (opens the databases, makes tables and indexes), `db-pragmas` (settings of SQLite for this Pi), `db-stats` (statistics of SQLite, once a night), `day-rows` (the figures of each day, kept in memory), `db-check` (check, in its own process), `db-path` (where the databases are; a test never gets those of the account it runs under), `identity` (the name of a station and of a detection), `rescue` (what the site does when one no longer opens), `active-view` (the view without rejected detections), `aggregates` (the `*_stats` tables), `new-rows` (detections since the last call), `result-cache` (answers kept) |
| **Settings** | `config` (reads and writes `birdnet.conf`, checks values), `safe-config` (one writer at a time, whole files only), `local-config` (the station's copies of shipped files), `secrets` (masks keys and passwords) |
| **Pages** | `home` (home page), `day-sound` (clearest recording of the day), `clip-clarity` (how far a clip rises above its noise), `listening` (the hours really listened to), `share` (observations to hand over), `report` (the species of a period in three ranks, when and how the station listened), `zip` (an archive in memory, or written as it goes), `science-export` (detections and method, sounds for Raven and Audacity), `today` (one day, song by song), `trends` (statistics), `phenology` (weeks of a species), `seasons` (one season against the others), `species-list` (days when the list of possible species changed), `biodiversity` (diversity), `groups` (groups of species), `compare` (two species at the same moment, against chance), `quality` (share of right detections), `listens` (what the answers given by hand are worth, species by species), `models-compare` (what each detector brings), `trial` (model on trial), `trial-blind` (songs of both sides drawn at random, and what the answers say), `detectors` (which detectors this station has), `weather-effects` (weather, compared like with like), `migration` (migration calendar, read), `migration-data` (migration calendar, made), `live-engine` (recordings followed one by one) |
| **Recorders** | `places` (a place, its cards, its own databases), `recordings` (what a file says of itself: hour, recorder, length), `card-readers` (the cards plugged into the Pi) |
| **Method** | `method` (how the station listens, each change dated), `deletions` (what left for good) |
| **To check** | `answers` (answers given, taken back, and their history), `flagging` (the rules), `review-queue` (what is asked, counted once for all), `review-days` (the same, kept day by day), `call-location` (where the call is, on request), `locate-ahead` (the same, at night), `other-birds` (what else a song could be, and what people heard instead), `bird-names` (finding a bird by its name), `set-aside` (night songs of a day bird that one detector alone names), `curiosities` (mimics, night travellers and singers), `purge` (trash), `clip-files` (clips shared by several detections) |
| **Rarity and names** | `ebird-frequency` (eBird of the region), `local-rarity` (rare here: the only rule behind the word « rare »), `taxonomy-synonyms` (names that differ), `family-names` (families in each language) |
| **Messages** | `notify` (the only way out), `notification-watcher` (birds), `alerts` (problems of the station), `texts` (what the server writes to people, from `server/i18n/`), `weekly-digest` (Monday), `mqtt-publisher` (MQTT), `metrics` (Prometheus) |
| **Station** | `microphone` (which one, how loud), `mic-level` (live level), `engine-status` (what the engine really runs), `birdnet-v3` (download of V3), `cleanup` (room for the recordings), `clip-size` (room a month of clips takes, short or long), `spectro-images` (old pictures of spectrograms), `tasks` (tasks in progress), `diagnostics` (what a bug report says), `changelog` (versions), `markdown` (text to page) |
| **Outside** | `station-count` (a download a month that counts the station, if it agreed), `weather-watcher` (weather, hour by hour), `weather-prefetch` (weather, day by day), `photo-prefetch` (photos and sheets of the species page ahead of time), `photo-hosts` (sites photos may come from), `reference-sounds` (songs and calls of Xeno-canto, looked up through GBIF) |
| **Safety** | `auth` (sign-in), `station-names` (the names an open station answers to), `log-safe` (values fit for a log line), `private-tmp` (temporary files nobody can prepare), `event-stream` (live streams through Caddy), `local-date` (the date here, not in Greenwich) |

### Sign-in

`AUTH_MODE` in `birdnet.conf`, one user, `server/lib/auth.js`.

| Mode | Behaviour |
|---|---|
| `off` (default) | no sign-in: whoever reaches the station can change it, under a name it knows (below) |
| `public-read` | reading is open, except logs, notification addresses, backup, network and microphones (`SENSITIVE_GET`); writing needs a session |
| `protected` | everything needs a session |

The session is a signed cookie (HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` over https, 7 days). Changing `AUTH_SECRET` closes them all, and a new password changes it. Password hashed with bcrypt, five tries a minute. `BIRDASH_API_TOKEN` gives scripts a Bearer token. Secrets never leave in an answer: `server/lib/secrets.js` masks them.

**Names, in the `off` mode** (`server/lib/station-names.js`): an address, a name without a dot or of a home network (`.local`, `.lan`…), the name of the Pi in the domain of its network, or those of `STATION_NAMES` and `BIRDASH_CORS_ORIGINS`. Any other `Host` gets 403 `UNKNOWN_NAME`, and the page goes to `rescue.html`, which says what to do. Without this, a site whose name is made to lead to the Pi (DNS rebinding) would pass for the station in the browser of its owner. With a sign-in the session does this work.

Caddy serves the recordings from the disk, `By_Date/` and `Trial/` only, after asking `/api/auth/audio`. What cannot sign in still get an answer in every mode: `/api/health` (« ok », no more, for Caddy's certificates and for `update.sh`), and the server's own requests, marked with a word drawn at each start (`internalHeaders()`).

**https**: Caddy signs the certificate of the station itself, for whatever name or address is typed. `/api/security/certificate` gives the root one, `/api/security/https` turns the redirect from http on and off, on only from a page already open over https.

---

## 4. What the server does on its own

### Tasks in progress

`server/lib/tasks.js` gathers the long tasks for the icon of the header (`GET /api/tasks`). Work done by the server calls `begin(kind, { total })`, then `progress(n)` and `end(outcome)`; work done elsewhere that already writes its state in a file (backup, update, external display) is read by a `watch()` in `server/routes/tasks.js`. A new kind needs `task_<kind>` in the four languages, an icon and, if it has one, a page in `useTasks` (`public/js/bird-vue-core.js`); `tests/tasks.test.js` checks it.

### Notifications

Every message goes through `server/lib/notify.js`, which calls **Apprise** (ntfy, Telegram, Discord, e-mail and 100+ services) with the addresses of `config/apprise.txt`, and keeps the list of messages in `config/alerts.log`. `NOTIFY_ENABLED=0` pauses everything, including station problems, failed backups and `scripts/audio-watchdog.sh`.

**Birds**: `server/lib/notification-watcher.js` reads new detections every 30 s. At most one message per species and per day, with the species photo. First rule that matches:

| Rule | Trigger |
|------|---------|
| New species | First detection ever; detections rejected by hand do not count |
| Rare species | Missing from the recent eBird sightings of the region, and at most `NOTIFY_RARE_THRESHOLD` detections here in a year. Without eBird data: at most 3 in a year |
| Back after an absence | Absent for `NOTIFY_SEASON_DAYS` days **of listening**: days the station was off do not count |
| Favourite | First time of the day |
| Every species of the day | First time of the day |

**Station problems**: `server/lib/alerts.js` looks every minute at the temperature, disks, memory, services, waiting recordings, sound level and time since the last detection. One message when a problem is confirmed (or gets worse), a reminder every 24 h, and one when it is over. Problems in progress are kept in `config/alert-state.json`, so a restart sends nothing again. A check that fails says so in the journal.

**Weekly summary**: `server/lib/weekly-digest.js`, on Mondays from 08:00, once. Sending it by hand does not count.

### Reference recordings

`server/lib/reference-sounds.js`, on unless `REFERENCE_SOUNDS=0`. To compare a clip with a song or a call that is surely the species, the station asks GBIF for the recordings of Xeno-canto (dataset `b1047888…`): no key, and the author, the licence, the kind of sound, the length and the address of the file. The position sent is rounded to the degree. Kept: MP3 of 5 to 45 s, one kind of sound, a licence that allows sharing, eight per kind at most, from around the station first. The list of a species is kept six months, the sounds (400 at most, the oldest listened to go first) in `~/.local/share/birdash/reference-sounds/`.

A sound is fetched only when somebody asks to hear it, one at a time, and never changed. The author, the number and the licence are always shown. Nothing of it goes into the repository. GBIF does not pass on the quality that Xeno-canto gives, so BirdNET says where the species is best heard (`engine/locate.py --best`): of 32 recordings, 8 name it at their beginning, 25 at the place found. It chooses the beginning, it discards nothing.

`<reference-sound>` stands under a clip (enlarged spectrogram, blind listening) and shows the species close by ear next to the proposed one: hearing only the proposed species makes one hear it. An answer to a random listen given after a reference is noted `calibration-ref` or `calibration-species-ref` (`ref` in `trial_blind`), counts like the others, and the Quality page shows the two apart. `<reference-list>` is on the page of a species. In a station open for reading, a visitor hears what is already there and makes it fetch nothing.

### What leaves in a file

The place is written as `SHARE_EXACT` says, for the page Share and the archives of the page Detections alike: to the kilometre (two decimals) unless the owner chose the exact place (four). Settings, Station; no page asks again. The plain CSV has no place.

`server/lib/science-export.js` makes two archives of what the filters of the page select, written to the reader as they go, one at a time. *Table and method*: every detection with the answer given and how it was given, the hours really listened to, how the station listens and each change of the period. *Sounds*: up to 200 clips, one selection table for Raven and one label file for Audacity per clip, both on the clip's own time. `raven/all-selections.txt` covers all the clips opened as one sequence: programs do not all count the first and last milliseconds of an MP3 alike, so a shift may add up there (about 5 s after 200 clips). A mark is the call when it was located, otherwise the window the model listened to. Names get a number in front, the order of the sequence, and lose their colons, which Windows refuses. A README in the language of the page explains each column and what the figures cannot say.

### The report of a period

`server/lib/report.js` and `report.html`: a year, a season, a month or two dates, for somebody who was not there. A score is not a proof, so the species are never added up. *Confirmed*: a person recognised it in a song of the period, answered on its own. *Reported*: the detectors name it and nobody confirmed it. *Not kept*, with the reason: three songs listened to and all rejected, never heard but out of its season (the rule of the page Share), or a day or two only. The accuracy shown is that of the songs of the period drawn at random, with its interval, or is said not to be measured.

« To listen to first » offers up to three clear clips, on different days, of each species reported. One yes moves it up. These answers say that a species is there; they do not measure the detectors.

The paper keeps the light theme whatever that of the page, and is printed by the browser: no PDF is made by the station. Page numbers come from `@page`, which not every browser draws. The place follows `SHARE_EXACT`. The place name, the author and the remark stay in the browser.

Detections sent by another device (`Source`) are told with their dates: another microphone, perhaps another spot.

### Recorders left elsewhere

`recorders.html`, `server/lib/places.js`, `engine/places.py`. The card of an AudioMoth, of a Song Meter, or of any recorder whose WAV files have the date in their name, analysed here. Mixed with those of the station, these birds would make each of its pages wrong: a place has its own folder, `~/BirdSongs/Places/<id>/`.

| | Written by | Holds |
|---|---|---|
| `place.db` | server | the place, the cards and their files, `validations` and `answers` |
| `birds.db` | engine | `detections`, `listening_hours`, `engine_settings`, as for the station, and `card_files`: how far each file is |
| `By_Date/` | engine | the clips |
| `cards/` | server | copies of the files sent from a computer, each deleted once analysed |

**Before anything is analysed**, the headers are read: 2 KB at the beginning of each file and 4 KB at its end, sent by the browser without the sound, or read on the card. `server/lib/recordings.js` takes the hour from the comment of an AudioMoth, from the GUANO or `wamd` chunk of a Song Meter, or from the name. A recorder that does not tell its offset from universal time is asked about. Files triggered by sound are refused: their silences were cut out, so their hours are wrong. A file already analysed in this place, same second and same recorder, is left out. The page then shows the recorder, the dates, the length, the time it will take and what deserves a look, and somebody decides.

**The analysis** runs in a thread of the engine, with the models already in memory, one part of about 45 s at a time, and only when the station has nothing left to do (`_analysis_lock`, `_second_lock`, the queue of the second model, the model on trial). On a Pi 5, both models go about five times faster than the sound. Same detectors, thresholds and cleaning of the sound as the station, so that the same recording gives the same answer on both sides; the species expected are those of the place, and the station's lists of species do not apply. A part in which YAMNet hears a voice is always dropped. Nothing goes to BirdWeather nor to the notifications. How far a file is and the hours it adds are written in one transaction: a power cut costs a part, and counts none twice.

**A card in a reader of the Pi** is mounted read-only by systemd (`/media/birdash/<uuid>`), read where it is, and given back at the end. `card-readers.js` offers only FAT, exFAT and NTFS cards, never a disk the station runs on.

**The same pages for a place.** `contextOf` in `places.js` makes the context a route receives, with the databases, the clips and the position of the place. `/api/places/<id>/report`, `/bulk-validate`, `/answers`, `/detections/others` and `/audio/denoise` are the routes of the station given that context. In the pages, `atPlace(id)` turns the sounds and the answers to it. Only the listening report uses it so far. Nothing of `/api/places` is for a visitor who is not signed in: where a recorder hangs is nobody else's business.

The backup copies the two databases of each place with those of the station, and the clips with the recordings.

### Counting the stations

`server/lib/station-count.js`, off until the owner says yes: asked once on the home page after a week of detections, then a setting (`STATION_COUNT`: empty, `0` or `1`). A station that agreed downloads `YYYY-MM.txt` of the release `census` once a month; GitHub counts the downloads and shows them to everyone. Nothing is sent, and there is no identifier: a station reinstalled in the month counts twice, one that said no never. It is an order of size, not a census. The figures are read from GitHub, whatever the answer, when the Station tab of the settings is opened, twice a day at most.

The files are made ahead by the maintainer: `scripts/census-release.sh 2026-12 37`. Never replace a file: its count would start again from zero.

### MQTT

`server/lib/mqtt-publisher.js`, off by default. New detections are read every 15 s.

| Topic | Content |
|---|---|
| `<prefix>/<station>/status` | `online` or `offline`, kept by the broker |
| `<prefix>/<station>/detection` | each detection, in JSON |
| `<prefix>/<station>/last_species` | the last one, kept |
| `homeassistant/sensor/birdash_<station>_…/config` | declares two sensors to Home Assistant |

```json
{
  "station": "My garden",
  "timestamp": "2026-04-20T13:31:04",
  "common_name": "House Sparrow",
  "scientific_name": "Passer domesticus",
  "confidence": 0.8075,
  "model": "perch_v2_original",
  "file": "House_Sparrow-81-…mp3"
}
```

### Prometheus

`GET /birds/api/metrics` through Caddy, `/metrics` on port 7474. No sign-in: close it in Caddy if the station is open to the internet. Detections, species, age of the last detection, size of the database, processor, memory, disk, fan, sound level, and which functions are on. Read at each call, no timer.

```yaml
scrape_configs:
  - job_name: birdash
    metrics_path: /birds/api/metrics
    static_configs:
      - targets: ['yourpi.local:80']
```

### Sound level

The engine writes the level of each recording, before any cleaning, in `config/sound_level.json`: average (Leq) and peak in dBFS, 120 readings. Read by Settings → Audio (`GET /api/sound-level`), the alerts and Prometheus. dBFS are not decibels of sound pressure: they tell a trend, not a noise measured in the garden.

### Weather

`server/lib/weather-watcher.js` asks Open-Meteo for the last days when it starts and every hour, and once for all the past since the first detection. One row per hour in `weather_hourly` (`birdash.db`), joined when read:

```sql
JOIN vdb.weather_hourly w ON w.date = d.Date AND w.hour = CAST(SUBSTR(d.Time, 1, 2) AS INT)
```

`server/lib/weather-effects.js` compares each hour of rain, frost or wind with the other hours of the same month at the same time of day. The small weather chip of the lists is `public/js/bird-weather-chip.js`: one request for all the dates on screen.

### Home page

`GET /api/home` (`server/routes/home.js`, `server/lib/home.js`) answers the whole page; `GET /api/home/news` its news alone, for the bell of every page.

- **The day** is compared with the same hour of the last 30 recorded days: below their lowest fifth is « fewer », above their highest fifth « more ». Never with whole days.
- **News** of the last 7 days: first time ever, back after 14 recorded days or more (days without recording do not count), rare, out of season, more than on any of the last 30 days. Sorted by how unusual, less for each day gone, less for one weak detection.
- **Sound of the day** (`server/lib/day-sound.js`): every 5 minutes the clips the detectors are sure of (90 % or confirmed) are measured by a low-priority process, 40 at a time (`clip-clarity.js`: how far they rise above their own noise). The clearest wins; a species chosen on one of the 6 days before gives way. State in `day-sound.json`, beside the backup key.
- The thirty past days are kept in the result cache until a listen changes them.

### Backup

`server/lib/backup/`: `config.js` (settings, credentials encrypted with AES-256-GCM, key outside the project folder), `schedule.js` (checked every 30 s; a slot missed is caught up for 12 hours), `engine.js` (the run, in its own process: `scripts/backup-run.js`), `targets.js` (folder, USB disk or NFS; SMB, SFTP, WebDAV, S3 and Google Drive through rclone), `sizes.js`, `archive.js` (reading a copy back), `health.js`, `restore.js`, `snapshot.js` (a copy on the station before each update), `service-env.js` (the folders of the service, for a script run by hand).

- **Reading back**: once every 30 days the copy just sent is brought back, opened, checked and counted (`config/backup-test.json`). A copy that cannot be read back makes the backup a failure.
- **Far fewer detections** than in the last normal copy (`config/backup-count.json`; under 90 %, and more than 100 fewer): the copy is sent, an alert leaves and no older copy is deleted until someone answers « This is normal ».
- **Cut by a power failure**: written in the history as `lost`, told, and a scheduled backup starts again once.
- **Going back** (`scripts/restore.js`, from the page or by hand when the site no longer opens): `check` brings the copy back and compares; `run` stops everything that opens the databases (the recording goes on), makes sure no process still holds them, moves them to `before-restore-<date>/` beside, puts the copy in place, starts again and waits for the site to answer with the right number of detections. If it does not, the former state returns. `undo` does the same with what was moved aside. Only the last one is kept. The copy made before an update is offered with the others. `--only-answers` puts back `birdash.db` alone. The settings are restored on demand, never those of the system (fstab, Caddy, systemd, cron).

### When the database no longer opens

`server/server.js` looks before it loads the rest (`server/lib/rescue.js`). A database that is damaged, gone from a station that already lived, unreadable, or without room to be opened does not stop the site: it answers 503 to everything (header `X-Birdash-Rescue: 1`), pages go to `rescue.html`, and an alert leaves, one a day at most. From there: try again, go back to a copy, or begin with an empty database once confirmed (the damaged file stays beside, `.damaged-<date>`). The sign-in holds as anywhere else.

The engine does not create a database in the place of the one that is gone (`open_db`, `engine/db.py`): it waits, the recordings wait on the disk, and they are analysed once it is back.

### Photos

`server/routes/photos.js`: iNaturalist first, then Wikipedia, two sizes, in `photo-cache/` with the author in a `.json` beside. Downloaded as soon as a species is detected (`photo-prefetch.js`). A photo chosen or hidden on the page of the species holds everywhere.

### First start

`config/setup-completed.json` missing, no position or no microphone: the assistant opens on the home page (`public/js/bird-setup-wizard.js`, `server/routes/setup.js`). Seven steps, one request at the end, no service restarted.

### Bug reports

`server/routes/bug-report.js` and `server/lib/diagnostics.js`: the beetle in the header opens an issue on GitHub. The user sees what will leave; secrets, position and user name are masked before.

---

## 5. Data

| Database | Holds |
|---|---|
| `data/birds.db`, or the one of BirdNET-Pi | detections and everything counted from them |
| `birdash.db` | what a person did or what came from outside: listens, weather |
| `~/BirdSongs/Places/<id>/` | the detections and the answers of a place where a recorder was left (see « Recorders left elsewhere ») |
| `config/taxonomy.db` | orders and families, from the eBird list |

SQLite in WAL mode, 30 s of patience when another program writes. The server keeps one connection that reads and one that writes.

### `birds.db`

```sql
CREATE TABLE detections (
  Date DATE, Time TIME,
  Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL,
  Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT,
  File_Name VARCHAR(100) NOT NULL,
  Model VARCHAR(50),       -- which detector
  Source TEXT,             -- which microphone, when there are several
  Audio_Purged_At INTEGER, -- when the station deleted the clip to make room
  Audio_Missing TEXT       -- name of a clip whose file is not found (sounds.py)
);
```

The first twelve columns are those of BirdNET-Pi, whose database can be used as it is.

| Table | One row per | Written by |
|---|---|---|
| `detections_trashed` | detection in the trash, 90 days | server (Purge) |
| `daily_stats`, `monthly_stats`, `species_stats`, `hourly_stats` | species and day, month, whole life, hour | server |
| `favorites`, `notes`, `photo_preferences` | species or note | server |
| `detection_bbox_v1` | clip in which the model said where the call is | server, `locate.py` |
| `stability_queue`, `detection_stability_v1` | weak detection to hear again, and the result | engine, `stability.py` |
| `quality_events` | hour: recordings done, dropped for a voice, a dog, no echo, the pause | engine |
| `listening_hours` | hour and microphone: seconds listened, background noise and hum of the mains | engine |
| `quality_agreement`, `quality_agreement_v3` | species and day: how often one model hears what the other hears | engine |
| `engine_settings` | change of a setting that decides the counts | engine |
| `trial_heard`, `trial_files` | song and recording heard by the model on trial | engine |

Indexes of `detections`: `idx_date_time`, `idx_com_name`, `idx_sci_name`, `idx_com_sci`, `idx_date_com`, `idx_date_sci`, `idx_date_conf`, and `idx_date_hour_conf` on the hour, for the weather.

#### `count` and `count_07`

The `*_stats` tables hold two counts of the same species and day: `count`, from 0.5 of confidence, for the averages, and `count_07`, from 0.7, the threshold of the station by default: this is the one shown. A page asked for another threshold must read `active_detections` instead: see `server/routes/calendar.js`.

Today is counted again every five minutes, everything when the date changes or when `config/.rebuild-aggregates` exists.

### `birdash.db`

```sql
CREATE TABLE validations (
  date TEXT, time TEXT, sci_name TEXT,
  status TEXT DEFAULT 'unreviewed',      -- confirmed, doubtful, rejected
  notes TEXT DEFAULT '', updated_at TEXT,
  heard TEXT,                            -- the species heard instead, '?' unknown
  PRIMARY KEY (date, time, sci_name)
);
```

`notes` says how a song came to be listened to: `calibration` (drawn over the whole station), `calibration-species` (drawn species by species), empty for the others. Only the drawn ones measure anything. Rejections of at least five songs in the same second are a batch: they set the detections aside and cast no doubt on a species (`server/lib/listens.js`).

`heard` comes with a rejection only, and any later answer clears it. It makes an observation, never a detection: the page of the species, the life list and Share count it, no view nor table of figures does (`server/lib/other-birds.js`).

`answers`: what was said, one row added per detection and answer, never changed (`server/lib/answers.js`, the only file that writes `validations`). When (`at`, UTC), who (`who`: the account, empty when the station asks for no sign-in), what stood before (`was_*`), on which page, how many songs in the same click, whether the clip had been played, and `undone` for a step back. The page `before` marks the answers given before 1.161.0, or by an older version put back: nothing more is known of them. « Undo » gives back what stood before, with its date. An answer about a detection that does not exist is refused. A visitor who is not signed in never gets `who`.

`method_log`: one row when something that decides what the station hears or keeps has changed: version, SHA-256 of the models in service, microphone, volume, cut-offs, cleaning, length of the recordings, filters, species lists, position (`server/lib/method.js`; looked at every ten minutes). What the engine decides with is dated in `engine_settings` of `birds.db`. The Quality page shows both; the position is only said to have changed.

`deletions`: one row per emptying of the trash, by hand or at the end of the retention: how many, of which species and days, when, by whom (`server/lib/deletions.js`).

`station`: the identifier of the station, twelve characters drawn at random, also in `config/station.json`. **A detection is named** `<station>/<date>T<time>/<model>/<species>` (`server/lib/identity.js`), the column `Id` of the CSV file. Computed, not stored: these four values already designate one row, and no code may rewrite them (`tests/traceability.test.js`). The time is the clock of the station; one hour a year, when winter time begins, is therefore ambiguous.

`set_aside`: the night songs given to the other detectors (`date`, `time`, `sci_name`, `model`), the best score they gave (`heard`) and which of them (`by`). Kept whatever the answer, so that a clip is listened to once.

`weather_hourly`: one row per hour (`date`, `hour`), with temperature, humidity, wind, rain, clouds, pressure and the WMO code.

`shared`: one row per species and day handed over to a site of naturalists, as their owner says (Share page): `date`, `sci_name`, `time`, `at`. A song confirmed with others in one click (the same `updated_at` over more than ten minutes, or over several species or days) is never ready to share.

`trial_blind`: one row per song drawn to be listened to without knowing who heard (Models page), with its side and the answer. Made at the first draw.

### `active_detections`

Every detection except those rejected by hand and those set aside. A temporary view on each connection (`server/lib/active-view.js`), which leaves rows out by their rowid; those set aside are also in `temp.aside_rows`, for the queries that read the table to show the rejected songs too (`NOT_ASIDE` of `server/lib/set-aside.js`). **Every figure shown reads this view**, not the table.

---

## 6. Site

### Pages

| Menu | Pages |
|---|---|
| **Home** | Home (`overview.html`), Today (`today.html`) |
| **Live** | Wall screen (`liveboard.html`), Wall screen, mosaic (`dashboard-kiosk.html`), Live spectrogram (`spectrogram.html`) |
| **History** | Calendar (`calendar.html`), Timeline (`timeline.html`), Detections (`detections.html`), To check (`review.html`), Share (`share.html`) |
| **Species** | Species page (`species.html`), Life list (`lifelist.html`), Seldom heard (`rarities.html`), Curiosities (`curiosities.html`), Recordings (`recordings.html`), Favourites (`favorites.html`) |
| **Indicators** | Statistics (`stats.html`), Biodiversity (`biodiversity.html`), Seasons (`comparison.html`), Phenology (`phenology.html`), Migrations (`migrations.html`), Weather and birds (`weather.html`), Compare two species (`compare.html`), Group analysis (`analyses.html`), Quality (`quality.html`), Models (`models.html`), Listening report (`report.html`) |
| **Station** | Monitoring (`system.html`), Live log (`log.html`), Live processing (`dashboard.html`), Recorders (`recorders.html`), Settings (`settings.html`), Purge (`purge.html`) |
| **Apart** | Sign-in (`login.html`), Rescue (`rescue.html`, when the database no longer opens, or under a name the station does not know) |

`index.html` leads to the home page, `gallery.html` to the recordings, `recent.html` to the calendar.

### Shared code (`public/js/`)

| File | Does |
|---|---|
| `bird-config.js` | menu, thresholds by default, addresses |
| `bird-shared.js` | requests, dates, names of models, spectrograms, hints; `finder` (every search of a species), `saveCsv`; no Vue |
| `bird-vue-core.js` | texts, themes, the frame of every page (`birdash-shell`), filters, components; `fmtN`, `fmtPct`, `confClass`, `speciesHref`, `useClip`, `useFilterPeriod`, `useChoices`, `keepInAddress` (figures, colours, links, listening, period and choices kept in the address, the same on every page: `tests/common-tools.test.js` refuses a page that writes its own); `<filter-period>`, `<reset-filters>`; `v-dialog` on every window (Escape, Tab, way back: `openWindow` in `bird-shared.js`), and `windowOpen()` asked by the shortcuts of the pages; `<load-failed>`, the one note of a page that could not read its data; for the phone (768 px and less, `BIRDASH.phone`), the bar of the bottom and its menu, `<phone-sheet>` (the filters in a window from the bottom), `<fold-note>` (long notes on one line, everywhere), and the class `off-phone` |
| `bird-queries.js` | SQL shared by the pages |
| `bird-icons.js` | drawings, `<bird-icon name="…">` |
| `bird-spectro-modal.js`, `bird-mini-spectro.js` | enlarged spectrogram, small ones. `<sound-trace>` (`bird-vue-core.js`, computed by `soundTrace` in `bird-shared.js`) draws the strength of the sound under a picture |
| `bird-listening.js` | the listening journal, on the Quality page |
| `bird-method.js` | how the station listens and each change, on the Quality page; the settings in words (`BIRDASH.settingTexts`), also for Models |
| `bird-day-table.js` | Today: the weather of each hour (`<day-weather>`), and the species hour by hour in a window (`<day-table>`) |
| `bird-hear.js` | a sound, then an answer: the rows of the pages Share and Listening report |
| `bird-recorders.js` | the files of a card: their ends read in the browser, then sent; lengths and rhythms in words |
| `bird-other.js` | « Another bird »: the window that names what a song really is |
| `bird-restore.js` | going back to a copy, in Settings and on the rescue page |
| `bird-reference.js` | a reference recording under a clip, songs and calls on the page of a species |
| `bird-review-sheet.js`, `bird-species-check.js` | sheet of To check, listening in place |
| `bird-trial.js` | model on trial |
| `bird-blind.js` | listening without knowing who heard, in the trial |
| `bird-guilds.js`, `bird-lookalikes.js`, `bird-season.js` | groups of species, pairs that sound alike, seasons |
| `bird-weather-chip.js`, `bird-setup-wizard.js`, `sup-checks.js` | weather chip, assistant, checks of Monitoring |
| `vue.global.prod.min.js`, `chart.umd.min.js` | Vue 3 and Chart.js, kept here |

`birdash-shell` wraps each page: menu, search, tasks in progress, bell, update banner, theme, language. A page that judges a song calls `BIRDASH.judge(dets, status)`: every counter follows, and « Undo » shows for ten seconds. `BIRDASH.askOtherBird(song)` opens the window « Which bird do you hear? » and gives the species chosen; the page then calls `judge(dets, 'rejected', { heard })`.

### Texts

One file for each language, always with the same keys (`tests/languages.test.js`):

| | |
|---|---|
| `public/i18n/` | the site; a page loads its language, and English for what would be missing |
| `public/i18n/help/` | the help of the settings, read when it is opened |
| `server/i18n/` | what the server sends: notifications, weekly summary, families of birds |

The list of languages is `LANGS` in `public/js/bird-vue-core.js`; those of `LANGS_DRAFT` are shown as still to be checked by somebody who speaks them. Spanish says *usted*, Italian *tu*. Names of species come from `/api/species-names`, in 36 languages.

### Look

- `public/css/bird-styles.css`: the themes first, the shared pieces, then « Charte » with sizes (`--t1` to `--t7`), corners, gaps, buttons (`.btn`, `-primary`, `-quiet`, `-danger`, `-sm`, `-icon`, `-play`, `-photo`), choices (`.chip`, `.seg`, `.tabs`), fields (`.in`, `.field`, `.ck`, `.sw`, `.range`), `.tag`, `.note`. Key figures: `.kpi-card`, `--link`, `--filter`, `kpi-tone--*`.
- A colour that is read uses its `-ink` (`--accent-ink`, `--danger-ink`…); the plain one fills and draws. After adding a theme or changing its colours: `node scripts/theme-inks.js`.
- `tests/charte.test.js` lists the converted pages (`CHARTED`) and refuses their own sizes, corners, buttons and fields.
- Hints: a `title` is enough. `bird-shared.js` shows it in the shared bubble, and the charts' readings with it (`chartTip`). `BIRDASH_UTILS.tipClear()` reads or sets the transparency, kept in the browser (`birdash_tip_clear`).

### Two habits of the pages

**An old answer never replaces a new one.** A page that can load again (filter, day, language) numbers its loads and drops the answers of the previous ones:

```js
let _loadEpoch = 0;
async function load() {
  const epoch = ++_loadEpoch;
  const data = await fetchSomething();
  if (epoch !== _loadEpoch) return;   // a newer load has started
  rows.value = data;
}
```

**No flash of a waiting sign.** Placeholders in the shape of what comes (`.skeleton-row`, `.skeleton-kpi`, `.skeleton-chart`), or `useDelayedLoading`, which waits 300 ms before showing anything.

### What the browser keeps

| Files | Caddy | Service worker (`public/sw.js`) |
|---|---|---|
| pages, scripts, styles | asks each time (`no-cache` and ETag) | network first |
| texts | 1 hour | network first |
| Vue, Chart.js, Leaflet | 7 days | network first |
| photos of birds | | copy first |
| page of a species, past days | | copy at once, then refreshed |
| everything else under `/birds/api/` | | network only |

`CACHE_NAME` in `sw.js` changes at each version.

---

## 7. Speed

A station of a few years holds more than a million detections, and `better-sqlite3` blocks the server while it reads. So:

- **count once**: the four `*_stats` tables;
- **keep the answers**: `server/lib/result-cache.js`, emptied whole at each change made by hand. The songs to check are kept day by day (`server/lib/review-days.js`): `clearQueryCache(dets)` forgets the days of those songs only, and without argument everything;
- **read a day that is over once**: `server/lib/day-rows.js` keeps the daily figures Statistics, Biodiversity, Seasons, Quality and the weather start from, a month at a time shortly after the start (`warm()`). An answer makes its day to be read again; what the engine or a script writes or deletes is seen before each use;
- **wait for nobody**: the forecast of the wind (Migrations) and the pairs of species of the day (Compare) are made on the side; the page gets the last known;
- **move the heavy work out**: checks of the database, sizes, clip measures and backups run in their own process, at low priority;
- **suit the Pi** (`server/lib/db-pragmas.js`):

| Setting | Under 3 GB | From 3 GB |
|---|---|---|
| `cache_size` | 16 MB | 64 MB |
| `mmap_size` | 0 | 256 MB |

`node scripts/bench-sqlite.mjs` times nine typical queries. On small Pis, `scripts/configure_zram.sh` adds compressed memory.

---

## 8. Updates

The banner compares the version of the station with `main` on GitHub. **Install** runs `scripts/update.sh`:

1. refuse while a backup or a restore runs;
2. fetch, then copy both databases on the station (`scripts/snapshot.js`, in `before-update/` beside the backup key; one copy kept). Without room for it, refuse;
3. move forward (`--force` when the history differs);
4. `npm install` and `pip install` if their lists changed;
5. `scripts/migrations/`, in order;
6. restart, then wait for `/api/health` and for the engine.

If 4 or 6 fails, or the script stops where nobody expected it, the former version returns by itself with its modules, and the page says so. The databases are left as they are: a version only adds to them. **Roll back** (`scripts/rollback.sh <commit>`) remains for a version that starts and does not please. What both scripts share is in `scripts/update-lib.sh`. An update is run by the script of the version already installed. A power cut in the middle of one is not covered.

Log in `config/update.log`.

**Migrations** change what lies outside the repository: Caddy, systemd, ALSA, tables. Each can run again without harm, and none names a user or a folder of someone's station (`npm run lint:migrations`). How to write one: [scripts/migrations/README.md](scripts/migrations/README.md).

**Versions**: `package.json` holds the number, `scripts/bump.sh` changes it. A tag `vX.Y.Z` makes the release on GitHub from its entry in [CHANGELOG.md](CHANGELOG.md).

---

## 9. Settings files

`/etc/birdnet/birdnet.conf` holds the settings of the station, in the format of BirdNET-Pi. The pages write it through `server/lib/config.js`, one writer at a time (`safe-config.js`).

| File | Holds |
|---|---|
| `engine/config.toml` | folders and database of the engine, position, settings used when `birdnet.conf` has none |
| `config/audio_config.json` | microphone and cleaning |
| `config/detection_rules.json` | rules of To check |
| `config/detection-profiles.json` | Permissive, Balanced, Strict |
| `config/birdnet-v3-names.json`, `config/taxonomy-synonyms.json` | names that differ between models and lists |
| `config/local/` | the station's own copies of shipped files, so that an update never meets them |
| `config/apprise.txt` | addresses of the notifications |
| `config/backup.json` | backup, with encrypted credentials |
| `config/backup-test.json`, `config/backup-count.json`, `config/restore-status.json` | last copy read back, detections in the last normal copy, going back to a copy |
| `config/sounds-missing.json` | many clips missing at once; absent otherwise |
| `config/alert-state.json`, `config/digest.json`, `config/update-state.json`, `config/station-count.json` | where things stand |
| `config/station.json` | identifier of the station, drawn once |
| `public/js/birdash-local.js` | optional, `config/birdash-local.example.js` as a model |

### detection_rules.json

Path: `config/detection_rules.json`

Auto-flagging rules for the Review page:
- Nocturnal birds detected during daytime
- Out-of-season migrants (species-month mapping)
- Low-confidence isolated detections
- Non-European species (geographic filtering)
- `mimic`: what is heard at night within `minutes` of one of the `mimics` (night birds apart)

`night_alone` flags nothing: it lists the day birds whose night songs, named by Perch alone, are given to the other detectors (`engine/second_ear.py`), forty clips every ten minutes when nothing else runs. No other hears the bird at 50 % or more in the whole clip: the song is set aside, out of `active_detections`, until somebody confirms it. A song whose sound is gone is not judged and stays. See `server/lib/set-aside.js`.

What is then asked is decided by `server/lib/review-queue.js`, for `GET /api/flagged-detections` and `GET /api/today` alike: one question per song (`moments` of `server/lib/today.js`) at the display threshold (`conf=`; `all=1` adds the songs under it, counted in `below`), without the two rules on the hour when both detectors name the bird with at least 70 %.

The sheet of the review page (`view=sheet`, `public/js/bird-review-sheet.js`) asks for one species at a time. `queue=1` adds `summary.queue`, the number of songs of every species that waits, whatever the one asked for; `source=unjudged` replaces the flagged songs by all those nobody has judged and whose sound is still there (`unjudged` of `review-queue.js`). Its settings stay on the device (`localStorage`, `rv_sheet`).

The rule `out_of_season` reads the migration calendar (`oddWeek` of `server/lib/migration.js`): a week in which both public reports and the geographic model give next to nothing for the species. `species_months` serves the species the calendar does not know, and all of them as long as there is no calendar.

### Migration calendar

`data/migrations.json` (not versioned, made again after a year or when the station moves). Built by `server/lib/migration-data.js`, three minutes after the start when it is missing, then looked at every half hour while no other task runs: 480 requests to GBIF one after the other (reports of each species, week by week, over ten whole years), then `engine/range_year.py` (chance of each species each week). Kept: the species that both curves show missing for part of the year (`migrates`). For each: `n` reports, `seen` and `model` (48 values from 0 to 100), `years` (share of each year). `server/lib/migration.js` reads the events in these curves; `GET /api/migrations` and `GET /api/migrations/news` serve them.

### review-quiet.json

Path: `config/review-quiet.json` (not versioned, in the settings backup). Species no longer asked about at an unusual hour: `{ "diurnal_night": ["Pica pica"], "nocturnal_day": [] }`. Written by `POST /api/review-quiet` `{ sci, rule, quiet }`.

### set-aside.json

Path: `config/set-aside.json` (not versioned, in the settings backup). Species of the rule `night_alone` a person turned off on the page Curiosities: `{ "off": ["Corvus corax"] }`. Written by `POST /api/set-aside` `{ sci, on }`.

### Environment variables

| Variable | Default | |
|---|---|---|
| `BIRDASH_PORT` | `7474` | port of the server |
| `BIRDASH_DB` | `~/birdash/data/birds.db` | database read by the server; the engine takes its own from `config.toml` |
| `BIRDASH_SONGS_DIR` | `~/BirdSongs/Extracted` | clips |
| `BIRDNET_CONF` | `/etc/birdnet/birdnet.conf` | settings of the station |
| `BIRDASH_API_TOKEN` | none | Bearer token for scripts |
| `BIRDASH_CORS_ORIGINS` | this machine | other sites allowed to ask |
| `BIRDASH_TRASH_RETENTION_DAYS` | `90` | days in the trash |
| `EBIRD_API_KEY`, `BW_STATION_ID` | none | used when the settings page has none |

---

## Tests

`npm test` (server, pages, texts, documents), `npm run lint`, `npm run lint:migrations`, `npm run smoke http://yourpi.local` (opens every page in a browser), and for the engine `cd engine && venv/bin/python -m unittest`. How to go about it: [CONTRIBUTING.md](CONTRIBUTING.md).
