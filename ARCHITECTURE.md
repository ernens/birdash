# BirdStation Architecture

> [Français](ARCHITECTURE.fr.md) | [Deutsch](ARCHITECTURE.de.md) | [Nederlands](ARCHITECTURE.nl.md)

Deep technical reference for the BirdStation (birdash) system — a standalone bird detection dashboard and engine for Raspberry Pi.

---

## 1. System Overview

### High-Level Architecture

```
                          ┌─────────────────────────────────────────────┐
                          │              Raspberry Pi 5 + SSD           │
                          │                                             │
  USB Mic ──┐             │  ┌──────────────────────────────────────┐   │
            │             │  │        BirdEngine (Python)           │   │
            ▼             │  │                                      │   │
  ┌──────────────┐        │  │  record.sh (arecord → 45s WAV)       │   │
  │ ALSA dsnoop  │───WAV──│──│  engine.py:                          │   │
  │ (shared mic) │        │  │    ├─ Adaptive Gain                  │   │
  └──────────────┘        │  │    ├─ Highpass / Lowpass filters     │   │
                          │  │    ├─ Noise Profile / Auto Denoise   │   │
        ┌─────────────────│──│    ├─ RMS Normalize                  │   │
        │                 │  │    ├─ BirdNET V2.4  (~1.5s/file)     │   │
        │                 │  │    ├─ Perch V2 (~0.7s on Pi 5)       │   │
        │                 │  │    ├─ MP3 extraction + spectrograms  │   │
        │                 │  │    └─ BirdWeather upload             │   │
        │                 │  └──────────────┬───────────────────────┘   │
        │                 │                 │ INSERT INTO detections    │
        │                 │                 ▼                           │
        │                 │  ┌──────────────────────────────────────┐   │
        │                 │  │          SQLite (birds.db)           │   │
        │                 │  │  detections | daily_stats | ...      │   │
        │                 │  │  birdash.db → validations            │   │
        │                 │  │  taxonomy.db → species_taxonomy      │   │
        │                 │  └──────────────┬───────────────────────┘   │
        │                 │                 │ better-sqlite3            │
        │                 │                 ▼                           │
        │                 │  ┌──────────────────────────────────────┐   │
        │  PCM/MP3 stream │  │       Birdash (Node.js :7474)        │   │
        │  ◄──────────────│──│  HTTP API, SSE, worker threads       │   │
        │                 │  │  Notification watcher → Apprise      │   │
        │                 │  │  MQTT publisher → broker (HA-ready)  │   │
        │                 │  │  Prometheus /metrics scrape target   │   │
        │                 │  │  Cookie auth (off/protected/public)  │   │
        │                 │  │  17 route modules, 15 lib modules    │   │
        │                 │  └──────────────┬───────────────────────┘   │
        │                 │                 │                           │
        │                 │  ┌──────────────┴───────────────────────┐   │
 Browser ◄────────────────│──│    Caddy (reverse proxy :80)         │   │
                          │  │    /birds/api/ → :7474               │   │
                          │  │    /birds/     → static files        │   │
                          │  │    /terminal/  → ttyd :7681          │   │
                          │  └──────────────────────────────────────┘   │
                          │                                             │
                          │  ┌──────────────────────────────────────┐   │
                          │  │    ttyd (web terminal :7681)         │   │
                          │  │    Full bash in browser              │   │
                          │  └──────────────────────────────────────┘   │
                          └─────────────────────────────────────────────┘
```

### Component Summary

| Component | Technology | Role |
|-----------|-----------|------|
| **BirdEngine** | Python 3 + TFLite | Audio recording, filtering, dual-model inference, post-processing |
| **Birdash** | Node.js 18+ + better-sqlite3 | REST API, SSE streaming, worker threads, pre-aggregation |
| **Frontend** | Vue 3 (vendored, no build step) | 19-page SPA-like dashboard with Chart.js |
| **Caddy** | Go reverse proxy | HTTPS termination, static files, proxying to API and ttyd |
| **ttyd** | C terminal emulator | Web-based shell access |
| **SQLite** | 3 databases | `birds.db` (detections), `birdash.db` (validations), `taxonomy.db` (eBird taxonomy) |

### Systemd Services

| Service | Unit | Description |
|---------|------|-------------|
| Recording | `birdengine-recording.service` | Continuous `arecord` capturing 45s WAV files |
| Engine | `birdengine.service` | Watchdog-based inference pipeline |
| Stability check (opt-in) | `birdengine-stability.service` | Phase 2 worker — re-runs Perch on a recentered window for low-confidence detections (see Detection Refinement Module) |
| Dashboard | `birdash.service` | Node.js API server on port 7474 |
| Terminal | `ttyd.service` | Web terminal on port 7681 |
| Proxy | `caddy.service` | Reverse proxy on port 80 |

All services use `KillMode=process` for clean shutdown.

---

## 2. Audio Processing Pipeline

### Full Pipeline

```
USB Mic
  │
  ▼
arecord (ALSA dsnoop)          engine/record.sh
  │  S16_LE, 48kHz, 45s
  ▼
WAV file → engine/audio/incoming/
  │
  ▼
┌─────────────────────────────────────────────────────┐
│                  engine.py                           │
│                                                     │
│  1. Read audio (resample to model rate if needed)   │
│  2. Adaptive Gain (from birdash API)                │
│  3. Highpass filter (Butterworth 4th order)          │
│  4. Lowpass filter (Butterworth 4th order)           │
│  5. Noise Profile subtraction  OR  Auto Denoise     │
│  6. RMS Normalize                                   │
│  7. Split into 3s overlapping chunks                │
│  8. ┌─ BirdNET V2.4 inference (primary)             │
│     └─ Perch V2 inference (secondary, variant per Pi)│
│  9. Merge results → INSERT INTO detections          │
│ 10. Async: MP3 extraction, spectrogram, BirdWeather │
└─────────────────────────────────────────────────────┘
```

### Engine source layout

The engine was originally a single 1631-line `engine.py`. It has been split into seven focused sibling modules; `engine.py` itself is now just the `BirdEngine` orchestrator (~850 lines) plus `main()` and re-exports for backwards compatibility.

| File | Concern |
|---|---|
| `engine/engine.py` | `BirdEngine` class · process loop · `_should_throttle` · `_check_model_change` · `main()` · re-exports |
| `engine/audio.py` | `read_audio` · sound-level monitor (`compute_sound_level`, `record_sound_level`) · `load_audio_config` · `apply_filters` · `split_signal` |
| `engine/models.py` | `load_labels` · `load_language` · `create_interpreter` · `MDataModel` · `BirdNETv1Model` · `BirdNETModel` · `PerchModel` · `get_model` factory |
| `engine/clips.py` | `_generate_clip_spectrogram` · `extract_clip` |
| `engine/birdweather.py` | `upload_to_birdweather` (FLAC + per-detection POST) |
| `engine/db.py` | `init_db` · `write_detection` |
| `engine/watcher.py` | `WavHandler` (rotates one-behind to avoid races) |
| `engine/yamnet_filter.py` | YAMNet-based privacy + dog pre-filter (opt-in) |

Tests in `engine/test_engine.py` keep using `from engine import X` thanks to the re-exports; new code should import from the relevant module directly.

### Pipeline Stages

#### 1. Recording (`engine/record.sh`)

Continuous recording via `arecord` using ALSA `dsnoop` (shared mic access). Configuration read from `config/audio_config.json`:

- **Device**: auto-detected USB audio interface (`device_id`)
- **Format**: S16_LE (16-bit signed little-endian)
- **Channels**: those of the microphone (the engine averages them)
- **Sample rate**: 48000 Hz when the microphone supports it
- **Duration**: `RECORDING_LENGTH` in birdnet.conf (default 45 s)

The device is always `birdash`, described in `~/.asoundrc`: `dsnoop` (shared access) → `softvol` (the *Boost* volume) → `plug`. `server/lib/microphone.js` writes that file when the microphone changes and restarts the recorder.

#### 2. Highpass Filter

4th-order Butterworth highpass via `scipy.signal`. Removes low-frequency noise (traffic rumble, wind, HVAC).

- **Configurable**: `highpass_enabled`, `highpass_cutoff_hz` (50-300 Hz range)
- **Default cutoff**: 100 Hz

#### 3. Lowpass Filter

4th-order Butterworth lowpass via `scipy.signal`. Removes high-frequency noise above bird vocalization range.

- **Configurable**: `lowpass_enabled`, `lowpass_cutoff_hz` (4000-15000 Hz range)
- **Default cutoff**: 10000 Hz

#### 4. Noise Reduction

Stationary spectral gating via `noisereduce`, which estimates the steady noise from the recording itself.

- **Configurable**: `denoise_enabled` (off by default), `denoise_strength`
- `stationary=True`, `n_fft=1024`, `hop_length=256`
- Off by default because it did not help in tests with real recordings: no clear difference on clear songs, and mostly lower scores on faint ones

#### 5. RMS Normalization

Normalizes audio to a target RMS level for consistent model input.

- **Configurable**: `rms_normalize`, `rms_target` (default 0.05)
- Skipped if signal RMS is near zero (silence)
- Only matters to Perch: BirdNET gives the same scores whatever the volume

All of these apply to what the models hear. Clips are cut from the untouched recording. Settings are read again for each recording.

#### 6. Dual-Model Inference

Both models run on every file. Results are merged into `detections` with a `Model` column:

| Model | Size | Speed (Pi 5) | License |
|-------|------|-------------|---------|
| BirdNET V2.4 | ~50 MB | ~1.5s/file | CC-BY-NC-SA 4.0 |
| Perch V2 (FP32/FP16/INT8) | 105-409 MB | 0.3-0.8s/file | Apache 2.0 |

Model variants adapted to hardware: FP32 on Pi 5, FP16 on Pi 4, INT8 on Pi 3.

Audio is split into 3-second overlapping chunks for BirdNET and 5-second chunks for Perch (`split_signal`).

**Cross-confirmation.** Perch's softmax mis-fires on low-frequency ambient noise (wind, vehicle rumble) which it maps to large birds (geese, herons, ravens). To kill this class of false positive without losing Perch-only strengths, `dual_confirm_enabled=true` requires:

- **Perch score ≥ `perch_standalone_confidence`** (default 0.85) — accepted alone, or
- **BirdNET raw score ≥ `birdnet_echo_confidence`** (default 0.15) for the same `sci_name` on any 3 s chunk overlapping the Perch 5 s chunk by ≥ 1 s.

BirdNET detections are never filtered by this rule. The echo uses BirdNET's **raw per-chunk predictions** (top-20, pre-threshold) — so a weak 0.15 echo is enough to confirm a Perch hit between 0.50 and 0.85. All three thresholds are adjustable in the Settings → Detection UI.

**Geographic filter.** BirdNET's metadata model gives the species expected at the station's position and week (`SF_THRESH`). It applies to BirdNET V2.4 and to Perch.

**Noisy-species throttle.** `NOISY_THROTTLE_ENABLED=1` (on for new installs). Sits after dual-confirm and range filtering, before `write_detection`. For each detection passing those gates, `_should_throttle(com_name, confidence)` decides:

- `confidence >= THROTTLE_BYPASS_CONFIDENCE` (default `0.995`) → **always pass**, never resets the cooldown
- otherwise: drop if the same species was kept less than `THROTTLE_COOLDOWN_SECONDS` seconds ago (default `300`)
- otherwise: keep, update `_throttle_last[com_name] = now`

State is two in-memory dicts on the engine instance (`_throttle_last`, `_throttle_dropped`) — no DB writes for dropped rows, no extra disk I/O. Config is read from `birdnet.conf`, no restart needed.

**Settings and state.** The engine watches `birdnet.conf` and applies a change within seconds: thresholds, models, voice and dog filters (`_check_model_change`). A model that cannot be loaded leaves the current one running. It writes what is really in use to `/dev/shm/birdengine-status.json`, served by `GET /api/engine-status`; *Settings → Detection* shows that, not the saved settings.

Companion script `scripts/cleanup_throttle.py` applies the same rule retroactively to historical rows. Backs up `birds.db` via the SQLite online `.backup` API, **moves** (not deletes) matching mp3 + .mp3.png to a quarantine directory on the same filesystem (instant rename, no extra space needed), then deletes the rows in batches. `--dry-run` by default; `--apply` prompts unless `--yes`. Defaults to **yesterday** as upper bound — never touches today's incoming detections. Skips files referenced by ≥ 1 kept row (BirdNET sometimes emits multiple rows per chunk sharing the same File_Name).

#### 7. Post-Processing (async, non-blocking)

- MP3 extraction of detection clips
- Spectrogram PNG generation, only with `SPECTRO_IMAGES=1` (the pages draw from the sound)
- SQLite INSERT of detections
- **Stability-check enqueue** if confidence < threshold (`stability.py`, opt-in via `[stability_check]` section in `config.toml`) → `stability_queue`
- BirdWeather upload (if configured)

> **Note:** Notifications are no longer in the engine. They are handled by the Node.js notification watcher (see below).

---

### Where the call is

| What | When | Cost | Where |
|---|---|---|---|
| First box, from the sound | clip shown (detailed view, Today) | in the browser | `locateCall`, `bird-shared.js` |
| Place found by the model | clip left open in the detailed view | a few seconds, once per clip | `engine/locate.py`, `server/lib/call-location.js`, `detection_bbox_v1` |
| The same, ahead of time | at night, for the clips that wait to be checked | an hour at most, one process at the lowest priority | `server/lib/locate-ahead.js`, `locate.py --batch` |
| Recentring check | confidence < 0.6, opt-in worker | a few seconds per detection | `engine/stability.py`, `detection_stability_v1` |

`GET /api/detections/clip?file=` gives the analysed window, the place and the check; `POST /api/detections/locate` asks the model. An `unstable` detection is listed on the review page (`recentering_unstable` in `config/detection_rules.json`). Details in [`engine/ENGINE.md`](engine/ENGINE.md). [`docs/refinement/SPEC-v2.md`](docs/refinement/SPEC-v2.md) describes the first version, replaced in 1.113.0.

### Tasks in progress

`server/lib/tasks.js` gathers the long tasks for the icon of the header (`GET /api/tasks`). Work done by the server calls `begin(kind, { total })`, then `progress(n)` and `end(outcome)`; work done elsewhere that already writes its state in a file (backup, update, external display) is read by a `watch()` in `server/routes/tasks.js`. A new kind needs `task_<kind>` in the four languages, an icon and, if it has one, a page in `useTasks` (`public/js/bird-vue-core.js`); `tests/tasks.test.js` checks it.

---

### Notifications

Every message goes through `server/lib/notify.js`, which calls **Apprise** (ntfy, Telegram, Discord, e-mail and 100+ services) with the addresses of `config/apprise.txt`, and keeps the list of messages in `config/alerts.log`. `NOTIFY_ENABLED=0` pauses everything, including station problems, failed backups and `scripts/audio-watchdog.sh`.

**Birds** — `server/lib/notification-watcher.js` reads new detections every 30 s. At most one message per species and per day, with the species photo. First rule that matches:

| Rule | Trigger |
|------|---------|
| New species | First detection ever; detections rejected by hand do not count |
| Rare species | Missing from the recent eBird sightings of the region, and at most `NOTIFY_RARE_THRESHOLD` detections here in a year. Without eBird data: at most 3 in a year |
| Back after an absence | Absent for `NOTIFY_SEASON_DAYS` days **of listening**: days the station was off do not count |
| Favourite | First time of the day |
| Every species of the day | First time of the day |

**Station problems** — `server/lib/alerts.js` looks every minute at the temperature, disks, memory, services, waiting recordings, sound level and time since the last detection. One message when a problem is confirmed (or gets worse), a reminder every 24 h, and one when it is over. Problems in progress are kept in `config/alert-state.json`, so a restart sends nothing again. A check that fails says so in the journal.

**Weekly summary** — `server/lib/weekly-digest.js`, on Mondays from 08:00, once. Sending it by hand does not count.

---

### MQTT Publisher (mqtt-publisher.js)

File: `server/lib/mqtt-publisher.js`

Opt-in publisher (`MQTT_ENABLED=1` in `birdnet.conf`) that pushes each new detection to an MQTT broker. Aimed primarily at the Home Assistant / Node-RED / domotic crowd. Same poll-the-DB pattern as the notification watcher (15s interval, no engine changes required).

**Topics** (configurable prefix, default `birdash`, station slug derived from `SITE_NAME`):

| Topic | Retention | Payload | Purpose |
|-------|-----------|---------|---------|
| `<prefix>/<station>/status` | retained, LWT | `online` / `offline` | Home Assistant availability tracking |
| `<prefix>/<station>/detection` | configurable | JSON per detection | Per-event automations |
| `<prefix>/<station>/last_species` | retained | JSON of latest detection | Ready-to-use HA sensor |
| `<prefix>/<station>/test` | non-retained | JSON test payload | Triggered by `POST /api/mqtt/test` |
| `homeassistant/sensor/birdash_<station>/...` | retained | HA discovery JSON | If `MQTT_HASS_DISCOVERY=1` |

**Detection payload**:
```json
{
  "station": "Heinsch",
  "timestamp": "2026-04-20T13:31:04",
  "common_name": "Moineau domestique",
  "scientific_name": "Passer domesticus",
  "confidence": 0.8075,
  "model": "perch_v2_original",
  "file": "Moineau_domestique-81-...mp3"
}
```

**Connection management**:
- Reconnect with exponential backoff (2s → 60s, capped)
- Changes to the server, the topic prefix, the station name or Home Assistant discovery trigger a clean disconnect + reconnect on the next poll tick
- LWT publishes `offline` to `status` if the TCP connection drops without a clean disconnect
- Graceful shutdown publishes `offline` explicitly

**Home Assistant auto-discovery** publishes two sensors per station under a single device:
- `Last species` — value template extracts `common_name` from the retained `last_species` topic; full payload available as JSON attributes
- `Last confidence` — value template multiplies confidence by 100, unit `%`

The Test button in Settings → Notifications calls `POST /api/mqtt/test`, which connects with a one-shot client, publishes a synthetic message to `<prefix>/<station>/test`, and reports the broker result back to the UI without leaving a long-lived connection behind.

### Authentication (auth.js)

File: `server/lib/auth.js` + `server/routes/auth.js` + `public/login.html`

Opt-in, single-user. Three modes set via `AUTH_MODE` in `birdnet.conf`:

| Mode | Behaviour |
|------|-----------|
| `off` (default) | No authentication. LAN-trust. `BIRDASH_API_TOKEN` Bearer still works for write endpoints (back-compat). |
| `protected` | Every API call (except `/api/auth/{login,logout,status}`) requires a valid session cookie OR Bearer token. Static files stay public; the front-end redirects to `/login.html` on 401. |
| `public-read` | GET endpoints are public except a small sensitive allowlist (`/api/settings`, `/api/logs`, `/api/apprise`, `/api/alert-*`, `/api/backup*`, `/api/audio/{devices,profiles}`). All `POST`/`DELETE` require auth. **The "show your station to friends" mode.** |

**Cookie format**: `base64url(JSON({user, exp})) "." base64url(HMAC-SHA256)`.

- Cookie name: `birdash_session`, `Path=/`, `HttpOnly`, `SameSite=Lax`, `Max-Age = AUTH_SESSION_HOURS * 3600` (default 168 = 7 days)
- `AUTH_SECRET` (32 random hex bytes) is auto-generated on first use and persisted to `birdnet.conf`. Rotate it to invalidate every existing cookie at once.
- Verification is constant-time (`crypto.timingSafeEqual`).

**Why HMAC cookies and not a sessions table**:
- One user, no multi-device session management to write
- No DB migration, no cleanup cron
- Revocation = rotate the secret

**Why the gate is synchronous**:
The HTTP request handler attaches a body-size limiter via `req.on('data')` at the top of every request. Inserting an `await` between that listener and the route handler's own `data` listener loses POST body chunks (the size limiter has already consumed them by the time the route attaches its listener). So `auth.js` keeps an in-memory `_cachedConfig` mirror of the AUTH_* settings — refreshed on startup and after every settings POST that touches an AUTH_* key — and the gate is fully synchronous. Cookie HMAC verify is sync (no IO); only password verification (bcrypt) is async, and that's only inside the `/login` route.

**Brute-force protection**:
- 5 login attempts per IP per 60 s window (in-memory map, periodic cleanup at 5000 entries)
- Successful login resets the counter
- Constant-time username comparison so a wrong username can't be distinguished from a wrong password

**Bearer compatibility**:
The pre-existing `BIRDASH_API_TOKEN` env var still works. When the gate sees `Authorization: Bearer <token>` and the token matches, it sets `req.user = '__bearer__'` so the request proceeds. This means cron/scripted automation keeps working unchanged when you turn on AUTH_MODE.

**Front-end integration**:
- `public/login.html` — sober Vue page using the active theme tokens, station-aware branding (SITE_NAME / SITE_BRAND), redirect-back via `?redirect=...`, falls back to `overview.html`
- Header pill in `bird-vue-core.js` shell — green "user-check + username + logout" when signed in, gray "eye + visitor" + login button otherwise. Hidden entirely when `AUTH_MODE=off`.
- Global `fetch` interceptor wraps `window.fetch` and redirects to `/login.html?redirect=<current>` on any 401 from a non-auth endpoint.

### Prometheus Metrics (metrics.js)

File: `server/lib/metrics.js` + `server/routes/metrics.js`

Standard Prometheus exposition format on `GET /metrics` (and `/api/metrics` for consistency with the rest of birdash). Built on `prom-client`; no auth (the server already binds to `127.0.0.1`, gate via Caddy if exposing publicly).

**Custom gauges**:
- `birdash_detections_total` / `_today` / `_last_hour`
- `birdash_species_today` / `_30d`
- `birdash_last_detection_age_seconds` (alert when station goes silent)
- `birdash_db_size_bytes`
- `birdash_cpu_temp_celsius` / `_usage_percent`
- `birdash_memory_used_bytes` / `_total_bytes`
- `birdash_disk_used_bytes` / `_total_bytes`
- `birdash_fan_rpm`
- `birdash_system_uptime_seconds`
- `birdash_feature_enabled{feature="mqtt|notifications|dual_model|birdweather|weekly_digest"}`
- `birdash_version_info{version="x.y.z"}` (always 1 — useful for `count by (version)`)
- `birdash_sound_leq_dbfs` / `_peak_dbfs` / `_leq_1h_avg_dbfs` / `_last_reading_age_seconds` — per-chunk acoustic telemetry, dBFS, uncalibrated (trend-tracking; see "Sound-level monitor" below)

**Default Node.js process metrics** (eventloop lag, GC, heap, RSS, file descriptors, …) under the `birdash_node_` prefix from `prom-client`'s `collectDefaultMetrics`.

**Refresh strategy**: gauges are refreshed lazily on each scrape rather than via a background timer. The DB refresh runs ~5 indexed `COUNT()` aggregates against a 1M-row table — sub-millisecond — and the system reads (`/proc/meminfo`, `/proc/loadavg`, `df`, thermal zone) cost a few hundred microseconds. Total scrape latency stays well under 50 ms even on Pi 3, so the standard 30-60s Prometheus scrape interval is fine.

**Suggested Prometheus scrape config**:
```yaml
scrape_configs:
  - job_name: birdash
    static_configs:
      - targets: ['bird.local:80']
    metrics_path: /birds/metrics
    scrape_interval: 30s
```

### Sound-level monitor

The Python engine writes one reading per processed WAV into `config/sound_level.json` via `compute_sound_level()` + `record_sound_level()` helpers in `engine.py`. Values are computed on the *raw* signal, before any cleaning, so the metric reflects the microphone's actual capture, not the post-processed chain.

Schema:
```json
{
  "current": { "ts": 1776697630.75, "leq": -38.7, "peak": -27.3, "dur": 45.0, "file": "…wav" },
  "buffer":  [ { "ts": …, "leq": …, "peak": …, "dur": … }, … up to 120 entries ]
}
```

Writes use atomic replace (`…tmp` + `os.replace`) so Node never sees a partial read.

- **Prometheus**: `server/lib/metrics.js` reads the JSON on each scrape, publishes 4 gauges incl. an energy-average 1 h Leq (`10·log10(mean(10^(leq/10)))` over entries ≥ cutoff).
- **API**: `GET /api/sound-level` returns `{available, current, avg_1h_dbfs, age_seconds, buffer}` for UI widgets.
- **UI**: Settings → Audio shows a live card (Leq, peak, 1 h avg, 60-point sparkline, age indicator) refreshed every 5 s while the tab is active.

Values are **dBFS, not SPL** — they track relative loudness trends, not calibrated pressure levels. A calibrated reference would require a known source + a per-mic correction offset, which birdash intentionally doesn't attempt.

### Weather subsystem

Per-detection weather context is provided by the `weather-watcher` background worker (`server/lib/weather-watcher.js`) and surfaced through 6 endpoints + a global Vue chip component. The whole pipeline is JOIN-at-query-time: weather snapshots live in `birdash.db` (not BirdNET-Pi's `birds.db`), keyed by `(date, hour)` — never denormalized into individual detection rows. Storage overhead is ~22 K rows for 2.5 years vs ~1 M detections (~0.02 %). If Open-Meteo backfills or corrects values, all detections pick up the change automatically.

**Source**: [Open-Meteo](https://open-meteo.com/) — free for non-commercial use, no API key, no rate-limit headaches at our usage (~24 forecast requests/day, 1 archive call at startup).

**Schema** (in `birdash.db`):

```sql
CREATE TABLE weather_hourly (
  date          TEXT NOT NULL,         -- YYYY-MM-DD (local time)
  hour          INTEGER NOT NULL,       -- 0..23 (local time)
  temp_c        REAL,                   -- temperature 2 m
  humidity_pct  REAL,
  wind_kmh      REAL,
  wind_dir_deg  INTEGER,
  precip_mm     REAL,
  cloud_pct     REAL,
  pressure_hpa  REAL,
  weather_code  INTEGER,                -- WMO code (0=clear, 95-99=storm, etc.)
  fetched_at    INTEGER NOT NULL,       -- epoch seconds
  PRIMARY KEY(date, hour)
);
```

The `(date, hour)` PK doubles as the join index — each lookup is `O(log 22 K)` ≈ 15 comparisons.

**Worker lifecycle** (`weather-watcher.js`):

1. **On start**: forecast API call with `past_days=7` to refresh the recent week.
2. **On start (async, +5 s)**: archive backfill — checks the oldest detection in `birds.db` vs the oldest snapshot in `weather_hourly`; if there's a gap, fetches `archive-api.open-meteo.com/v1/archive` chunked 1 year per request with a 500 ms politeness pause between chunks. Result on bird.local: 22 728 snapshots covering 2023-09-18 → 2026-04-21 in 3 calls.
3. **Every hour**: forecast API call with `past_days=2` to UPSERT recent hours (also catches Open-Meteo's own backfill corrections).

Silent skip when `LATITUDE` / `LONGITUDE` are missing from `birdnet.conf`, or the API is unreachable — detections still flow, weather chips just won't render until the next successful poll.

**The standard JOIN clause** (used by every analytics endpoint):

```sql
JOIN vdb.weather_hourly w
  ON w.date = d.Date
 AND w.hour = CAST(SUBSTR(d.Time, 1, 2) AS INT)
```

`vdb` is the `birdash.db` connection ATTACHed onto the read-only `birds.db` connection at startup (same mechanism as the `active_detections` view).

**API endpoints** (all in `server/routes/external.js`):

| Endpoint | Purpose | Used by |
|----------|---------|---------|
| `GET /api/weather` | Daily aggregates (max/min temp, precip, wind) for the chart on weather.html | weather page 30-day chart (legacy) |
| `GET /api/weather/at?date=&time=` | Single hourly snapshot for one detection | spectro modal |
| `GET /api/weather/range?from=&to=` | All hourly snapshots in a date range | weather chips on detection-list pages |
| `GET /api/weather/condition-summary?conf=` | Counts per WMO category (clear/cloudy/rain/etc.) | (analytics, optional) |
| `GET /api/weather/species-by-condition?temp_min/max=&codes=&precip_min/max=&wind_min/max=&hour_min/max=&date_from/to=&conf=&limit=` | Top species matching arbitrary AND-combined weather predicates | leaderboards + custom-search card |
| `GET /api/weather/species-heatmap?top=30&bin_size=5&bin_min=-15&bin_max=35` | Cross-tab matrix (species × temp bins) | heatmap card |
| `GET /api/weather/species-profile?species=` | Per-species condition + temp distribution + summary stats | species page weather profile |
| `GET /api/weather/match-summary?…` | Same filter shape as species-by-condition, returns just `{detections, species}` totals | live counter on custom-search card |

A shared `parseWeatherFilters(params)` helper inside `external.js` keeps `species-by-condition` and `match-summary` in sync — adding a new filter dimension means one change in the helper, both endpoints get it.

**Frontend integration** (`public/js/bird-weather-chip.js`):

- **Cache**: `BIRDASH.weatherCache` (Map keyed by `${date}|${hour}`) populated via `BIRDASH.loadWeatherRange(from, to)`. 5-min TTL per range key + request deduplication (a second call for the same range while the first is in flight returns the same promise).
- **Component**: `<weather-chip :date :time :detailed>` reads from the cache, renders nothing if the lookup misses (silent degradation, not a fallback fetch). Pass `:detailed="true"` for a chip with precip + wind in addition to icon + temp. Registered globally via a monkey-patched `BIRDASH.registerComponents`.
- **Pages with chips**: today, overview (detailed), recordings, rarities, review, favorites — each calls `BIRDASH.loadWeatherRange(...)` once with its visible date range so a list of N detections costs 1 round-trip, not N.

**Custom-search card** (weather.html, phase B): 6 filter rows (temp/precip/wind/hour ranges + WMO conditions checkboxes + date range), each with its own on/off toggle so empty filters mean "no constraint" (no magic-default surprise). 4 quick presets (Hard freeze / Sustained rain / Clear dawn / Rain-storm). Live update with 300 ms debounce + sequence-number race protection. URL-params persistence via `history.replaceState` so links stay shareable. CSV export of matching species.

### Setup wizard

A 7-step modal that walks new users through the essential configuration on first launch and is re-runnable from Settings → Station. Hardware-aware: detects the Pi model, RAM, sound cards, disks, and internet connectivity, then proposes adapted defaults the user can override.

**Backend** (`server/routes/setup.js`):

| Endpoint | Purpose |
|----------|---------|
| `GET /api/setup/status` | `{needed, completed_at, gaps}` — `needed=true` when no `config/setup-completed.json`, lat/lon=0/0, or no audio device |
| `GET /api/setup/hardware-profile` | Pi model + tag (pi3/pi4/pi5/other), RAM, audio devices (USB-flagged), disks (external-flagged), internet probe, plus computed model recommendations |
| `POST /api/setup/complete` | Applies all 5 categories of choices in batch (location, audio device, model + dual flag, YAMNet filters, BirdWeather + Apprise URLs); writes `setup-completed.json` atomically. **Does not restart any service** — config goes to disk, the user manually restarts when ready |

Hardware-driven model recommendations:
- Pi 5 + ≥4 GB → BirdNET FP16 + Perch FP16 (dual)
- Pi 4 + ≥4 GB → BirdNET FP16 + Perch INT8 (dual)
- Pi 3 → BirdNET FP16 (single, no Perch)

**Frontend** (`public/js/bird-setup-wizard.js`):

- Single shared reactive state on `BIRDASH._setupWizardState` so the same instance is reachable from any page (the modal sits in the `birdash-shell` template, rendered on all 23 pages).
- 7 steps: Welcome → Location → Audio source → Detection model → Pre-filters → Integrations → Recap. Each step has a "Pourquoi ce réglage ?" expandable explainer for new-user education.
- Auto-trigger on `overview.html` mount when `status.needed` is true and not dismissed in this browser session (sessionStorage flag).
- `BIRDASH.openSetupWizard()` is the public entry point — used by the auto-trigger and by the Settings re-run button.

The "no service restart" choice is deliberate: applying via the wizard while detections are running must not interrupt them. The user gets a clear note on the Recap step and decides when to restart.

---

## 3. Backend Architecture (Node.js)

### server.js — HTTP Server

File: `server/server.js` (272 lines)

Plain `http.createServer` (no Express). Listens on `127.0.0.1:7474`, proxied by Caddy.

**Middleware chain** (applied to every request):
1. **Body size limit**: 1 MB max for POST requests
2. **Security headers**: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`
3. **CORS**: restricted to localhost by default (configurable via `BIRDASH_CORS_ORIGINS`)
4. **CSP**: Content-Security-Policy on non-API routes
5. **Rate limiting**: 300 requests/minute per IP (sliding window, 5-min bucket cleanup)
6. **Auth**: optional Bearer token via `BIRDASH_API_TOKEN` environment variable

**SQL validation** (for the `/api/query` endpoint):
- Only `SELECT`, `PRAGMA`, `WITH` statements allowed
- Forbidden: `DROP`, `DELETE`, `INSERT`, `UPDATE`, `CREATE`, `ALTER`, `ATTACH`, `DETACH`
- No semicolons (prevents statement chaining)
- Max 4000 characters

**Route delegation**: each route module exports a `handle(req, res, pathname, ctx)` function. The first module to return `true` claims the request.

### Route Files

Directory: `server/routes/`

| File | Purpose | Key Endpoints |
|------|---------|--------------|
| `audio.js` (+ `audio/` subdir) | Dispatcher for `audio/streaming`, `audio/sound` (microphone, volume, cleaning, preview) and `audio/monitor` (live level) | `/api/audio/devices`, `/api/audio/microphone`, `/api/audio/boost`, `/api/audio/config`, `/api/audio/filter-preview`, `/api/audio/monitor`, `/api/audio-stream`, `/api/live-stream`, `/api/live-pcm` |
| `notifications.js` | Addresses, trial messages, latest messages, weekly summary, MQTT test | `/api/apprise`, `/api/apprise/test`, `/api/notifications/history`, `/api/digest/*`, `/api/mqtt/test` |
| `setup.js` | Setup wizard backend (status detection, hardware profile, batch-apply). Does not restart services — caller decides when | `/api/setup/status`, `/api/setup/hardware-profile`, `/api/setup/complete` |
| `backup.js` | Backup settings, connection test, schedule, eBird export | `/api/backup-config`, `/api/backup-test`, `/api/backup-run`, `/api/backup-history` |
| `bug-report.js` | In-app bug reporting via GitHub Issues API | `/api/bug-report` |
| `comparison.js` | Seasonal report: arrivals, departures, evolution | `/api/seasons/report` |
| `data.js` | Favorites, notes, photo preferences, raw SQL query | `/api/favorites`, `/api/notes`, `/api/photo-pref`, `/api/query` |
| `detections.js` | Detections CRUD, validations, auto-flagging, CSV/eBird export | `/api/detections`, `/api/validate`, `/api/flag`, `/api/export` |
| `external.js` | BirdWeather, eBird, weather API proxies | `/api/birdweather/*`, `/api/ebird/*`, `/api/weather` |
| `photos.js` | Photo resolution/caching (iNaturalist, Wikipedia), species name translation | `/api/photo`, `/api/species-names` |
| `settings.js` | Settings CRUD, auto-purge, log streaming (SSE) | `/api/settings`, `/api/settings/auto-purge`, `/api/logs` |
| `metrics.js` | Prometheus scrape endpoint (text exposition format) | `/metrics`, `/api/metrics` |
| `auth.js` | Login / logout / status / set-password (single-user cookie sessions) | `/api/auth/login`, `/api/auth/logout`, `/api/auth/status`, `/api/auth/set-password` |
| `system.js` | Service management, health metrics, hardware info, model management | `/api/services`, `/api/health`, `/api/models` |
| `timeline.js` | Timeline data with SunCalc astronomy (sunrise/sunset/moon) | `/api/timeline` |
| `updates.js` | Update system: status, apply, rollback, force, log | `/api/update-status`, `/api/apply-update`, `/api/rollback-update`, `/api/update-snooze`, `/api/update-log` |
| `home.js` | Home page: the day so far, news of the week, sound of the day | `/api/home`, `/api/home/news` |

### Library Modules

Directory: `server/lib/`

| File | Purpose |
|------|---------|
| `aggregates.js` | Pre-aggregated statistics tables (daily, monthly, species, hourly). Full rebuild on startup, incremental refresh every 5 min. |
| `alerts.js` | Station problems: one message when confirmed, a daily reminder, one when it is over. State in `config/alert-state.json`. |
| `alert-i18n.js` | Messages about station problems (4 languages). |
| `notify.js` | Single way out for every message: Apprise, pause, list of messages sent. |
| `config.js` | `birdnet.conf` parser/writer, settings validators, `execCmd` helper, `readJsonFile`, `APPRISE_BIN`, `ALLOWED_SERVICES`. |
| `microphone.js` | Lists the microphones, tells which one is in use, switches to another (writes `~/.asoundrc`, restarts the recorder) and sets its volume. Shared by Settings → Audio and the setup wizard. |
| `db.js` | Database bootstrap: opens `birds.db` (read + write connections), `birdash.db`, `taxonomy.db`. Creates tables, indexes, views. Exports all DB handles. |
| `ebird-frequency.js` | eBird regional frequency data for rarity determination. Replaces naive "3 local observations" heuristic. |
| `local-date.js` | Locale-aware date string helper (`localDateStr()`). Used by aggregates for timezone-correct "today". |
| `notification-watcher.js` | Bird notifications: polls the detections every 30 s and applies the 5 rules. |
| `weather-watcher.js` | Hourly Open-Meteo poll into `weather_hourly` table + one-shot archive backfill on startup (covers full detection history). Powers per-detection weather chips and the analytics endpoints. See *Weather subsystem* in §2. |
| `result-cache.js` | In-memory TTL cache for expensive GET endpoints. `get(key)`, `set(key, data, ttl)`, `clearAll()` on any mutation. |
| `safe-config.js` | Mutex-protected read-modify-write for config files. Per-file Promise-chain locking, deep clone before mutation, validation, atomic write (tmp + rename). ETag support for optimistic concurrency (409 Conflict). |
| `weekly-digest.js` | Editorial weekly digest sent via Apprise every Monday 08:00 local. 5 curated lines (numbers, highlight by priority rare>first-of-year>notable, best moment, phenology shift, top 3). Idempotent via `config/digest.json` (lastSentAt). Replaces the legacy weekly-report data dump. |
| `home.js`, `day-sound.js`, `clip-clarity.js` | Home page, see below |
| `mqtt-publisher.js` | Opt-in MQTT publisher (`MQTT_ENABLED=1`). Polls detections DB every 15s, publishes JSON per detection on `<prefix>/<station>/detection`, retained `last_species`, LWT `status`. Optional Home Assistant auto-discovery (`MQTT_HASS_DISCOVERY=1`) creates Last species + Last confidence sensor entities. Reconnect with exponential backoff (2s → 60s); disconnects + reconnects when broker/credentials change. |
| `metrics.js` | Prometheus exposition. Custom gauges (detections total/today/last-hour, species today/30d, last-detection age, DB size), system gauges (CPU temp/usage, RAM, disk, fan, uptime), feature toggles, version info. Default Node.js process metrics under `birdash_node_` prefix. Refreshed lazily on each scrape — no background timer. |
| `auth.js` | Single-user cookie sessions. HMAC-SHA256-signed cookies (no DB session table), bcrypt password hashing, three modes (`off` / `protected` / `public-read`), synchronous gate that runs before route delegation, login-attempt rate limiter (5/min/IP). `AUTH_SECRET` auto-generated on first use. Bearer token (`BIRDASH_API_TOKEN`) accepted in parallel for cron/automation. |

### Look

- `public/css/bird-styles.css`: the themes first, the shared pieces, then « Charte » with sizes (`--t1` to `--t7`), corners, gaps, buttons (`.btn`, `-primary`, `-quiet`, `-danger`, `-sm`, `-icon`, `-play`, `-photo`), choices (`.chip`, `.seg`, `.tabs`), fields (`.in`, `.field`, `.ck`, `.sw`, `.range`), `.tag`, `.note`. Key figures: `.kpi-card`, `--link`, `--filter`, `kpi-tone--*`.
- A colour that is read uses its `-ink` (`--accent-ink`, `--danger-ink`…); the plain one fills and draws. After adding a theme or changing its colours: `node scripts/theme-inks.js`.
- `tests/charte.test.js` lists the converted pages (`CHARTED`) and refuses their own sizes, corners, buttons and fields.
- Hints: a `title` is enough. `bird-shared.js` shows it in the shared bubble, and the charts' readings with it (`chartTip`). `BIRDASH_UTILS.tipClear()` reads or sets the transparency, kept in the browser (`birdash_tip_clear`).

### Home page

`GET /api/home` (`server/routes/home.js`, `server/lib/home.js`) answers the whole page; `GET /api/home/news` its news alone, for the bell of every page.

- **The day** is compared with the same hour of the last 30 recorded days: below their lowest fifth is « fewer », above their highest fifth « more ». Never with whole days.
- **News** of the last 7 days: first time ever, back after 14 recorded days or more (days without recording do not count), rare, out of season, more than on any of the last 30 days. Sorted by how unusual, less for each day gone, less for one weak detection.
- **Sound of the day** (`server/lib/day-sound.js`): every 5 minutes the clips the detectors are sure of (90 % or confirmed) are measured by a low-priority process, 40 at a time (`clip-clarity.js`: how far they rise above their own noise). The clearest wins; a species chosen on one of the 6 days before gives way. State in `day-sound.json`, beside the backup key.
- The thirty past days are kept in the result cache until a listen changes them.

### Startup Sequence

1. Open database connections (`db.js`)
2. Start alert monitoring (`alerts.js`)
3. Refresh eBird taxonomy (if <1000 species cached)
4. Load eBird regional frequency data
5. Smart aggregate rebuild: full if empty/stale, `refreshToday()` otherwise
6. Start weekly report hourly check
7. Listen on `127.0.0.1:7474`

---

## 4. Database Schema

### birds.db — Main Detection Database

Path: `~/birdash/data/birds.db`

Opened twice: `db` (readonly) for queries, `dbWrite` for mutations. Both use WAL mode with 5000ms busy timeout.

#### `detections` table

```sql
CREATE TABLE detections (
  Date       DATE,
  Time       TIME,
  Sci_Name   VARCHAR(100) NOT NULL,
  Com_Name   VARCHAR(100) NOT NULL,
  Confidence FLOAT,
  Lat        FLOAT,
  Lon        FLOAT,
  Cutoff     FLOAT,
  Week       INT,
  Sens       FLOAT,
  Overlap    FLOAT,
  File_Name  VARCHAR(100) NOT NULL,
  Model      VARCHAR(50)
);
```

Schema is compatible with BirdNET-Pi for migration. The `Model` column distinguishes BirdNET vs Perch detections. The `Source` column (added in v1.41.0 — multi-source P1) carries an optional per-recording-source key like `'garden'` / `'feeder'` derived from the recording subdirectory; legacy single-source captures keep it `NULL`. Both `engine/db.py` and `server/lib/db.js` run an idempotent `ALTER TABLE` migration on boot so existing installs upgrade transparently.

#### Indexes on `detections`

```sql
CREATE INDEX idx_date_time      ON detections(Date, Time DESC);
CREATE INDEX idx_com_name       ON detections(Com_Name);
CREATE INDEX idx_sci_name       ON detections(Sci_Name);
CREATE INDEX idx_date_com       ON detections(Date, Com_Name);
CREATE INDEX idx_date_conf      ON detections(Date, Confidence);
CREATE INDEX idx_date_hour_conf ON detections(Date, CAST(SUBSTR(Time,1,2) AS INT), Confidence);
-- Source column added in v1.41.0 (multi-source P1) — no index yet, queries
-- still scan by date/species; an idx_source_date will land in P3-P4 once
-- the filter UI ships.
```

The expression index `idx_date_hour_conf` accelerates the weather-analytics JOINs against `weather_hourly` (which keys by `(date, hour)`). Without it, the `weather-species-heatmap` query took ~43 s on a 1 M-row DB and tripped Caddy's 30 s upstream timeout; with it, it drops to ~12 s, and the result cache below brings warm requests under 10 ms.

#### `favorites` table

```sql
CREATE TABLE favorites (
  com_name  TEXT PRIMARY KEY,
  sci_name  TEXT,
  added_at  TEXT DEFAULT (datetime('now'))
);
```

#### `notes` table

```sql
CREATE TABLE notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  com_name   TEXT NOT NULL,
  sci_name   TEXT,
  date       TEXT,
  time       TEXT,
  note       TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
-- Indexes: idx_notes_species(com_name), idx_notes_date(com_name, date)
```

#### `photo_preferences` table

```sql
CREATE TABLE photo_preferences (
  sci_name      TEXT NOT NULL PRIMARY KEY,
  preferred_idx INTEGER DEFAULT 0,
  banned_urls   TEXT DEFAULT '[]',
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

#### Pre-Aggregated Statistics Tables

Created by `server/lib/aggregates.js`. Replace expensive `COUNT/GROUP BY` on 1M+ rows.

**`daily_stats`** — per species per day:
```sql
CREATE TABLE daily_stats (
  date       TEXT NOT NULL,
  sci_name   TEXT NOT NULL,
  com_name   TEXT NOT NULL,
  count      INTEGER DEFAULT 0,    -- all detections >= 0.5 confidence
  count_07   INTEGER DEFAULT 0,    -- detections >= 0.7 confidence
  avg_conf   REAL DEFAULT 0,
  max_conf   REAL DEFAULT 0,
  first_time TEXT,
  last_time  TEXT,
  PRIMARY KEY (date, sci_name)
);
-- Indexes: idx_ds_date(date), idx_ds_sci(sci_name)
```

**`monthly_stats`** — per species per month:
```sql
CREATE TABLE monthly_stats (
  year_month TEXT NOT NULL,          -- 'YYYY-MM'
  sci_name   TEXT NOT NULL,
  com_name   TEXT NOT NULL,
  count      INTEGER DEFAULT 0,
  count_07   INTEGER DEFAULT 0,
  avg_conf   REAL DEFAULT 0,
  day_count  INTEGER DEFAULT 0,     -- distinct days seen
  PRIMARY KEY (year_month, sci_name)
);
```

**`species_stats`** — lifetime per species:
```sql
CREATE TABLE species_stats (
  sci_name    TEXT PRIMARY KEY,
  com_name    TEXT NOT NULL,
  total_count INTEGER DEFAULT 0,
  count_07    INTEGER DEFAULT 0,
  first_date  TEXT,
  last_date   TEXT,
  avg_conf    REAL DEFAULT 0,
  day_count   INTEGER DEFAULT 0
);
```

**`hourly_stats`** — per species per hour per day:
```sql
CREATE TABLE hourly_stats (
  date     TEXT NOT NULL,
  hour     INTEGER NOT NULL,
  sci_name TEXT NOT NULL,
  com_name TEXT NOT NULL,
  count    INTEGER DEFAULT 0,
  count_07 INTEGER DEFAULT 0,
  max_conf REAL DEFAULT 0,
  PRIMARY KEY (date, hour, sci_name)
);
-- Index: idx_hs_date(date)
```

#### Why two count columns (`count` vs `count_07`)

Every aggregate row stores **two** counts of the same `(date, species)` group, materialized at write time:

| Column | Threshold | Purpose |
|---|---|---|
| `count`     | `Confidence >= 0.5` | Noise floor — every detection that wasn't obvious junk. Lets `avg_conf` and `max_conf` in the same row stay meaningful (an aggregate built only from ≥0.7 rows would skew avg_conf upward by ~21 % and lose the low-confidence tail entirely). |
| `count_07`  | `Confidence >= 0.7` | The system-default "real detection" count — what the calendar, "what's new", species browser, and every user-facing total actually display. |

The 0.5 floor is a quality-control input for the *aggregate row itself*, not for downstream consumption — every read path uses `count_07` (`grep -rn count_07 server/`). The 0.5 bucket is kept because:

- it is the denominator for "% of detections above default threshold" diagnostics
- analysis routes (quality dashboard, model-agreement) need the unfiltered tail without re-querying `detections`
- removing it would force every avg_conf consumer to either accept the 0.7-skewed value or run a per-call SQL aggregate against the 1 M-row source

**Hardcoded threshold — fast path is 0.7-only.** `count_07` materializes one specific cutoff. If the user runs the UI at a non-default confidence (`?conf=0.6` etc.), every endpoint that reads `count_07` is wrong. The calendar route handles this explicitly: when `conf !== 0.7 ± 0.001` it returns HTTP 400 and the frontend falls back to per-query SQL against `detections` (slower but accurate). Any new aggregate consumer must implement the same gate — see `server/routes/calendar.js` for the canonical pattern. The alternative (adding `count_06`, `count_08`, …) was explicitly rejected: write amplification on every detection insert and a combinatorial column explosion.

**Implication for migrations.** Changing the system-default threshold (currently 0.7) requires either (a) a one-shot rebuild of all four aggregate tables with the new cutoff, or (b) renaming the column for forward compatibility. Don't quietly change `0.7` in `aggregates.js` — old rows will silently mix two thresholds.

**Refresh strategy**:
- **Startup**: full rebuild if tables empty or sentinel file `.rebuild-aggregates` exists; otherwise `refreshToday()` only (~200ms vs ~14s)
- **Periodic**: `refreshToday()` every 5 minutes (today + current month + affected species)
- **Midnight**: full rebuild when date changes (checked hourly)

### birdash.db — Validation Database

Path: `~/birdash/birdash.db`

Separate database to keep validation state independent from the detection data (which may come from BirdNET-Pi).

#### `validations` table

```sql
CREATE TABLE validations (
  date       TEXT,
  time       TEXT,
  sci_name   TEXT,
  status     TEXT DEFAULT 'unreviewed',   -- 'confirmed', 'rejected', 'unreviewed'
  notes      TEXT DEFAULT '',
  updated_at TEXT,
  PRIMARY KEY (date, time, sci_name)
);
```

#### `weather_hourly` table

```sql
CREATE TABLE weather_hourly (
  date          TEXT NOT NULL,         -- YYYY-MM-DD (local time)
  hour          INTEGER NOT NULL,       -- 0..23 (local time)
  temp_c        REAL,
  humidity_pct  REAL,
  wind_kmh      REAL,
  wind_dir_deg  INTEGER,
  precip_mm     REAL,
  cloud_pct     REAL,
  pressure_hpa  REAL,
  weather_code  INTEGER,                -- WMO code via Open-Meteo
  fetched_at    INTEGER NOT NULL,
  PRIMARY KEY (date, hour)
);
```

Populated by the `weather-watcher` worker (see *Weather subsystem* in §2). Joined to detections at query time via `vdb.weather_hourly` ATTACHed onto the read DB. Storage cost is ~22 K rows for 2.5 years (~0.02 % of typical detection volume); queries are fast because every JOIN hits the PK index.

### `active_detections` VIEW

Created as a `TEMP VIEW` by attaching `birdash.db` as `vdb`:

```sql
CREATE TEMP VIEW active_detections AS
  SELECT d.* FROM detections d
  WHERE NOT EXISTS (
    SELECT 1 FROM vdb.validations v
    WHERE v.date = d.Date AND v.time = d.Time
      AND v.sci_name = d.Sci_Name AND v.status = 'rejected'
  );
```

This VIEW is used by all aggregate queries and most display queries. When `birdash.db` is missing (fresh install, test environment), a pass-through fallback is created: `SELECT * FROM detections`.

**Design rationale**: raw `detections` table is used for full-table scans (statistics, exports). The VIEW is used for date-filtered queries where the `NOT EXISTS` cost is negligible.

### taxonomy.db — eBird Taxonomy

Path: `~/birdash/config/taxonomy.db`

#### `species_taxonomy` table

```sql
CREATE TABLE species_taxonomy (
  sci_name    TEXT PRIMARY KEY,
  order_name  TEXT,
  family_sci  TEXT,
  family_com  TEXT,
  ebird_code  TEXT,
  taxon_order REAL
);
-- Indexes: idx_tax_order(order_name), idx_tax_family(family_sci)
```

#### `family_translations` table

```sql
CREATE TABLE family_translations (
  family_sci TEXT NOT NULL,
  locale     TEXT NOT NULL,
  family_com TEXT,
  PRIMARY KEY (family_sci, locale)
);
```

Populated from eBird CSV taxonomy (~16,000 species). Cached locally at `config/ebird-taxonomy.csv` (30-day TTL). Includes synonym mapping for BirdNET names that differ from eBird taxonomy.

---

## 5. Frontend Architecture (Vue 3)

### No Build Step

The frontend uses **vendored** Vue 3 and Chart.js loaded directly in the browser. No webpack, Vite, or any bundler. Each page is a standalone `.html` file that loads shared modules via `<script>` tags.

```
public/
├── js/
│   ├── vue.global.prod.min.js       # Vue 3 runtime (vendored)
│   ├── chart.umd.min.js             # Chart.js (vendored)
│   ├── bird-config.js               # Navigation, API config, defaults
│   ├── bird-shared.js               # Utilities, DSP, favorites, notes API
│   ├── bird-queries.js              # 55+ parameterized SQL queries
│   ├── bird-guilds.js               # Ecological guilds, shared by the pages and the server
│   ├── bird-icons.js                # 98 Lucide SVG icons + <bird-icon> component
│   ├── bird-vue-core.js             # Vue composables, i18n, shell component (1846 lines)
│   └── bird-spectro-modal.js        # SpectroModal component (extracted, 390 lines)
├── i18n/                            # Translation files
│   ├── en.json
│   ├── fr.json
│   ├── de.json
│   └── nl.json
├── css/                             # Stylesheets + 11 theme files
├── settings/                        # Lazy-loaded settings tab fragments
└── sw.js                            # Service Worker (offline cache)
```

### Shared Modules

**`bird-config.js`** — Central configuration:
- API URL construction (relative paths, proxied by Caddy)
- Default analysis parameters (confidence 0.7, rarity threshold, page size)
- Location defaults (overridable via `birdash-local.js`)
- Navigation structure: 6 sections (Home, Live, History, Species, Indicators, Station)
- Chart.js color palette

**`bird-shared.js`** — Utility library:
- API fetch helpers
- DSP functions for audio visualization
- Favorites and notes CRUD
- Date/time formatting
- Species name utilities

**`bird-queries.js`** — Centralized SQL query library:
- 38 parameterized queries
- Automatic confidence filtering
- Used by all pages for data fetching via `/api/query`

**`bird-icons.js`** — Icon system:
- 98 Lucide SVG icons
- `<bird-icon>` Vue component for declarative usage
- Replaces emoji throughout the UI

**`bird-vue-core.js`** — Vue infrastructure:
- Composables for common patterns
- i18n system (4 UI languages)
- Shell component (`birdash-shell`)

### Shell Component (`birdash-shell`)

The shell wraps every page and provides:

- **Navigation**: 6 intent-based sections in sidebar, mobile bottom nav (4 quick links + hamburger drawer)
- **Global search**: species + date search across all data
- **Notification bell**: the number of songs to check (same count as the menu and the review page), a dot for news and alerts not seen yet
- **Answers**: every page goes through `BIRDASH.judge(dets, status)`, which fires `birdash:review-changed`; `BIRDASH.offerUndo(text, run)` shows « Undo » for ten seconds
- **Update banner**: red banner when new version available (click to view release notes)
- **Bug report button**: red bug icon in header, submits to GitHub Issues
- **Spectrogram modal**: full-screen spectrogram viewer with gain/highpass/lowpass filters, loop selection
- **Theme switcher**: mini page previews, smooth cross-fade

### Pages (20 + redirects)

| Page | File | Section |
|------|------|---------|
| Overview | `overview.html` | Home |
| Today | `today.html` | Home |
| Bird Flow | `dashboard.html` | Live |
| Spectrogram | `spectrogram.html` | Live |
| Live Board | `liveboard.html` | Live |
| Live Log | `log.html` | Live |
| Calendar | `calendar.html` | History |
| Timeline | `timeline.html` | History |
| Detections | `detections.html` | History |
| Review | `review.html` | History |
| Species | `species.html` | Species |
| Rarities | `rarities.html` | Species |
| Recordings | `recordings.html` | Species |
| Favorites | `favorites.html` | Species |
| Weather | `weather.html` | Indicators |
| Statistics | `stats.html` | Indicators |
| Groups | `analyses.html` | Indicators |
| Biodiversity | `biodiversity.html` | Indicators |
| Phenology | `phenology.html` | Indicators |
| Migrations | `migrations.html` | Indicators |
| Seasons | `comparison.html` | Indicators |
| Compare | `compare.html` | Indicators |
| Settings | `settings.html` | Station |
| System | `system.html` | Station |

Redirects: `index.html` -> `overview.html`, `recent.html` -> `calendar.html`, `stats.html?tab=models` -> `models.html`

### Convention: race-protected loaders

Any page that can re-enter its main load function (filter changes,
prev/next, keyboard shortcuts, polling intervals, language switches,
post-mutation reloads) captures an epoch counter at the top of the
function and rechecks it after every `await` before writing to a ref:

```js
let _loadEpoch = 0;
async function load() {
  const epoch = ++_loadEpoch;
  const data = await fetchSomething();
  if (epoch !== _loadEpoch) return;  // stale, a newer call is in flight
  myRef.value = data;
}
```

This is what keeps a slow Robin response from painting into the Tit
detail view after the user navigated on, or from `Chart.destroy()`-ing
the chart a fresher response just built. The pattern is uniform
across 20+ pages and every multi-loader sub-function (see e.g.
`species.html` `loadDetail`, `analyses.html` `load`,
`weather.html` `runSearch` which uses the equivalent `_searchSeq`).
Polling pages (`liveboard.html`, `dashboard.html`,
`dashboard-kiosk.html`) are intentionally **not** guarded because
their state self-corrects on the next tick.

### Convention: delayed-loading spinners

Every "bouncing balls" spinner (`.spinner` with 3 nested divs) is paired
with `useDelayedLoading` from bird-vue-core.js when adopted on a new
page. The composable wraps any reactive loading ref with a 300 ms
threshold before the spinner becomes visible, and a 3 s threshold to
flag the load as "slow" so callers can escalate the UI:

```js
const { visible: visibleLoading, isSlow } = useDelayedLoading(loadingRef);
// In template:  <div v-if="visibleLoading" class="spinner">…</div>
//               <div v-else-if="!loadingRef.value">{{data}}</div>
```

Fast paths — cache hits, pre-aggregated daily_stats / species_stats
queries, sub-300 ms SQL — finish before the spinner ever appears,
killing the pervasive spinner-flicker. Slow paths (cold-cache scans,
external API cascades) still get the spinner exactly when needed.

Skeleton placeholders (`.skeleton-row`, `.skeleton-kpi`,
`.skeleton-chart`) keep the layout stable while loading; they're
preferred over spinners on pages where the data has a known shape.

### Convention: pre-aggregate first

When a query GROUPs BY species or aggregates over a date window, check
whether one of the pre-aggregated tables already holds the answer:

  - `species_stats` (one row per species, indexed by sci_name PK):
    lifetime `count_07`, `first_date`, `last_date`, `avg_conf`,
    `day_count`. Sub-millisecond reads.
  - `daily_stats` (one row per species per day, indexed by date):
    per-day `count_07`, `avg_conf`, `max_conf`, `first_time`,
    `last_time`. ~50 k rows total — small, page-cached, fast.
  - `monthly_stats` (one row per species per month): `count_07`,
    `day_count`. ~2.3 k rows.
  - `hourly_stats` (one row per species per date per hour): `count_07`.

Queries that filter at `Confidence >= 0.7` can read `count_07` directly
and skip the WHERE clause entirely; non-default confidence falls back
to the raw detections scan. The engine rebuilds these tables
incrementally every 5 min, so they lag raw detections by that window —
acceptable for header KPIs, picker dropdowns, and historical aggregates;
not for "what's playing right now". For pages that need today's exact
state, query `detections` directly with `Date=?` (narrow window,
idx_date_conf, sub-100 ms).

### Convention: cache strategy by endpoint class

Caddy serves four classes of file with different cache policies:

| Class | Path | Cache-Control |
|---|---|---|
| Live API | `/birds/api/*` | none (network, with `encode zstd gzip`) |
| i18n locale JSON | `/birds/i18n/*` | `public, max-age=3600` |
| Vendor JS (Vue, Chart.js, …) | `/birds/js/{vue,chart,lucide,leaflet}*` | `public, max-age=604800` (7 d) |
| App JS/CSS/HTML | everything else under `/birds` | `public, no-cache` (revalidate via ETag) |

The Service Worker (`public/sw.js`) layers on top:

- **cache-first** for `/api/photo*` (~7 d server cache, immutable for
  the client).
- **stale-while-revalidate** for `/api/species-info` and any
  `/api/timeline?date=PAST` / `/api/calendar/month?to=PAST` — past
  data is effectively immutable, so the SW serves the cached copy
  instantly and refreshes in the background.
- **network-only** for live API endpoints.
- **network-first** for app JS/CSS/HTML/partials.

The `CACHE_NAME` constant gets bumped on every release that touches
PRECACHE'd files, which forces clients with installed SWs to refresh
their cache through the SW's activate handler.

### Convention: Web Vitals

`bird-shared.js` ships a small PerformanceObserver that captures FCP,
LCP, CLS, and TBT for every page navigation. Final values are
console-logged on `visibilitychange`/`pagehide` so they appear in
`system.html`'s logs view; live values are also on
`window.BIRDASH_VITALS` for devtools poking. No external dependency,
no separate dashboard.

### Internationalization (i18n)

- **4 UI languages**: French, English, German, Dutch (`public/i18n/*.json`)
- **36 species name languages**: bird names displayed in user's chosen language across all pages
- **Auto-download**: if BirdNET label files (`l18n/labels_XX.json`) are missing, `/api/species-names` auto-downloads from the BirdNET-Analyzer GitHub repo and caches locally
- Default language: French (`defaultLang: 'fr'` in `bird-config.js`)

### Themes (11)

7 dark themes: Forest, Night, Ocean, Dusk, Solar Dark, Nord, High Contrast AAA
3 light themes: Paper, Sepia, Solar Light
1 auto mode: follows OS `prefers-color-scheme`

Token-driven design system documented in `docs/THEMES.md`.

---

## 6. Performance Architecture

### Problem Statement

The primary database can contain 1M+ detection rows. Naive `COUNT/GROUP BY` queries take seconds and block the Node.js event loop (better-sqlite3 is synchronous).

### Strategy Overview

```
┌──────────────────────────────────────────────────────────┐
│                  Performance Layers                       │
│                                                          │
│  1. Child processes      → clips measured apart, niced   │
│  2. Pre-aggregated tables → daily/monthly/species/hourly │
│  3. Result cache          → cleared on mutations         │
│  4. Proactive refresh     → 5-min timer for aggregates   │
│  5. VIEW strategy         → raw vs active_detections     │
│  6. Vendored JS           → no CDN latency               │
│  7. SQLite PRAGMAs        → hardware-aware (Pi 3 vs 4/5) │
│  8. Expression indexes    → for weather analytics JOINs  │
└──────────────────────────────────────────────────────────┘
```

### SQLite PRAGMA Tuning (`server/lib/db-pragmas.js`)

A single helper applies a consistent PRAGMA set to every connection (`db` read, `dbWrite`, `birdash.db`, `taxonomy.db`). Adapts to host RAM via `isHighMemHost()`:

| PRAGMA | Pi 3 (<3 GB) | Pi 4/5 (≥3 GB) | Why |
|---|---|---|---|
| `journal_mode` | WAL | WAL | concurrent reads while writing |
| `synchronous` | NORMAL | NORMAL | 2-5× faster writes; risk = ~1 s of transactions on power-cut (engine recreates within 45 s) |
| `cache_size` | -16 MB | -64 MB | hot pages stay across queries |
| `mmap_size` | 0 | 256 MB | OS page cache backs the most-read portion of `birds.db` (~750 MB on bird.local); skipped on Pi 3 where RAM is tight next to `arecord` |
| `temp_store` | MEMORY | MEMORY | ORDER BY / GROUP BY / DISTINCT temp B-trees don't spill to disk |
| `busy_timeout` | 30 s | 30 s | aligned with the Python engine so Node reads tolerate long writes instead of raising "database is locked" |

Bench harness: `scripts/bench-sqlite.mjs --baseline` vs default. Typical wins on Pi 5: timeline-today -3 %, top-species-30d -21 %, hourly-activity-today -15 %. Some weather JOINs regress slightly without `idx_date_hour_conf` — the index above is what restores them.

### Proactive Cache (5-min Refresh Timer)

`aggregates.js` runs `refreshToday()` every 5 minutes. This incrementally updates today's `daily_stats`, current month's `monthly_stats`, affected `species_stats`, and today's `hourly_stats`. Cost: ~200ms (vs ~14s for full rebuild).

### Result Cache (Cleared on Mutations)

`result-cache.js` is the **single centralized cache** for all expensive endpoints. Previously there were 3 separate caches (`_cache`, `_queryCache`, `resultCache`) — now consolidated into one.

```javascript
resultCache.set('home', data, 5 * 60 * 1000);  // 5 min TTL
resultCache.get('home');                              // null if expired
resultCache.clearAll();  // after any mutation (delete, validate, etc.)
```

Every mutation handler calls `clearAll()` to prevent stale data. Query results, taxonomy lookups, model comparisons, and rare-today data all share this single cache.

**Weather analytics result cache.** The 5 weather endpoints under `/birds/api/external/weather/*` (`condition-summary`, `species-by-condition`, `species-heatmap`, `match-summary`, `species-profile`) wrap their handlers in a `serveFromCache(label, TTL=5 min)` helper that intercepts the `200` response body and stores it keyed by URL query string. Warm requests serve in <10 ms with `X-Cache: HIT`. Cache is invalidated naturally by TTL expiry — these are aggregate queries that don't need same-second freshness.

### Pre-Aggregated Statistics Tables

Four materialized tables replace expensive live queries:

| Table | Grain | Key Use Cases |
|-------|-------|--------------|
| `daily_stats` | species/day | Calendar, today's species, overview KPIs |
| `monthly_stats` | species/month | Statistics, year-over-year comparison |
| `species_stats` | species/lifetime | Species cards, rankings, records |
| `hourly_stats` | species/hour/day | Hourly activity charts, timeline density |

Each table stores both `count` (>= 0.5 noise floor — denominator for diagnostics) and `count_07` (>= 0.7 system default — what every user-facing endpoint reads). See **§4 → Why two count columns** for the rationale and the threshold-fast-path/slow-path contract.

### Raw Table vs VIEW Strategy

- **`detections` (raw table)**: used for full-table scans (statistics, exports, aggregation rebuilds) where the `NOT EXISTS` overhead on every row is wasteful
- **`active_detections` (VIEW)**: used for date-filtered queries (today, calendar, timeline) where the small number of rows makes the `NOT EXISTS` check negligible

### Startup Optimization

Full aggregate rebuild (~14s on 1M rows) blocks the event loop. Smart startup logic:
- If aggregate tables are empty or sentinel file exists: full rebuild (migration, first boot)
- Otherwise: `refreshToday()` only (~200ms), no event-loop block
- Sentinel file `config/.rebuild-aggregates` created by migrations that alter schema

### Vendored JavaScript

Vue 3 and Chart.js are vendored locally in `public/js/`. No CDN requests means:
- Zero external latency on page load
- Works offline (with Service Worker)
- No dependency on third-party availability

### ZRAM Compressed Swap (low-RAM hosts)

On Pi 3 (1 GB) and Pi 4 (2-4 GB), simultaneous BirdNET inference, Perch inference, the Node API, the Python recording loop, and any active browser tab can pressure RAM hard enough to OOM-kill the engine silently. `scripts/configure_zram.sh` tunes a zstd-compressed zram swap device (typical compression ratio ~3×, so 1 GB physical absorbs ~3 GB of paged-out memory) with high swap priority so the kernel prefers it over disk. Sizing: 50 % of RAM on ≤2 GB hosts, 25 % on 3-4 GB. Skipped on ≥6 GB hosts. Two backends auto-detected: `systemd-zram-generator` (Bookworm/Trixie default) writes `/etc/systemd/zram-generator.conf`; `zram-tools` (legacy) writes `/etc/default/zramswap`. The script is called from `install.sh` and is idempotent — re-runnable to update or `--status` to inspect.

---

## 7. Bug Reporting

File: `server/routes/bug-report.js`

Users can submit bugs directly from the dashboard header (red bug icon). The report is created as a GitHub Issue via the GitHub Issues API, using a built-in fine-grained PAT (Issues:Write only).

Features:
- Title + description form in a modal
- System info auto-collected (version, browser, page, screen, lang, theme)
- **"Attach recent logs" checkbox** — fetches `/api/system/logs-export` (last hour of journalctl from birdash, birdengine, birdengine-recording) and includes in the issue body as a collapsible `<details>` block (truncated to 5KB)
- System info + logs in collapsible sections to keep the issue body clean

---

## 8. Update System

### Version Scheme

Follows [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.

Source of truth: `package.json`. Bumped before each push via `scripts/bump.sh`:
- `bump.sh patch` — bug fix, polish (1.7.0 → 1.7.1)
- `bump.sh minor` — new feature/screen (1.7.3 → 1.8.0)
- `bump.sh major` — breaking change (1.8.0 → 2.0.0)
- `bump.sh` (no arg) — auto from last commit (`feat:` → minor, else → patch)

### Update Detection

Endpoint: `GET /api/update-status`

1. Compares `git rev-parse HEAD` against `git ls-remote origin main` (1-minute cache)
2. Fetches `latestVersion` from remote `package.json` via GitHub Contents API
3. Fetches commit list via GitHub Compare API for categorized release notes

### In-App Update Flow

1. Red banner appears on every page when a new version is available (e.g., `v1.7.0 → v1.8.0`)
2. Click **View** to see release notes grouped by type (feat, fix, perf, etc.)
3. Options:
   - **Install now** — runs `scripts/update.sh`, polls progress via `?progress=1`
   - **Later (24h)** — snoozes banner (server-side in `config/update-state.json`)
   - **Skip these updates** — hides until a newer version exists
4. On success: confirmation message, auto-reload after 2s
5. On failure: error detail, expandable log, plus:
   - **Roll back** — reverts to `previousCommit` via `scripts/rollback.sh`
   - **Force update** — retries with `--force` (resets diverged history)
   - **Dismiss** — closes the modal

### API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/update-status` | GET | Check for updates (cached 1min). `?progress=1` for live progress. `?refresh=1` to bypass cache |
| `/api/apply-update` | POST | Start update. Body: `{force: true}` for force mode |
| `/api/rollback-update` | POST | Rollback. Body: `{commit: "abc123..."}` |
| `/api/update-snooze` | POST | Snooze. Body: `{action: "defer"|"skip"|"clear", days?: 1}` |
| `/api/update-log` | GET | Returns last 200 lines of `config/update.log` |

### update.sh Script

Path: `scripts/update.sh [--write-status PATH] [--force]`

Execution steps:
1. Handle uncommitted changes (auto-reset `package-lock.json` if only dirty file)
2. `git fetch --tags origin main` + fast-forward merge (or `--force` → `git reset --hard`)
3. `npm install` if `package.json` changed (**fatal** on failure — won't restart with missing deps)
4. `pip install -r requirements.txt` if changed (**fatal** on failure)
5. Run migrations from `scripts/migrations/` (idempotent, non-fatal)
6. Restart birdash with **health-check** (`/api/health` polled for 15s, not just `systemctl is-active`)
7. Restart birdengine (**fatal** if it fails to start — detection would be broken)
8. Write final status with `previousCommit` for rollback

All output logged to `config/update.log`. Progress written atomically to `config/update-progress.json` (tmp + mv). Stale "running" states auto-expire after 10 minutes.

### rollback.sh Script

Path: `scripts/rollback.sh <commit-sha> [--write-status PATH]`

1. `git reset --hard <commit>`
2. `npm install` (re-sync dependencies to match rolled-back code)
3. Restart birdash + birdengine with health-check

### Migrations System

Path: `scripts/migrations/`

Numbered shell scripts run in order after each `git pull`:

| Migration | Purpose |
|-----------|---------|
| `001-asoundrc-dsnoop-plug.sh` | ALSA dsnoop configuration |
| `002-birdash-killmode-process.sh` | Systemd KillMode fix |
| `003-normalize-model-names.sh` | Normalize Model column values |
| `004-daily-stats-filtered-count.sh` | Add `count_07` column to aggregates |
| `005-hourly-stats-rebuild.sh` | Add `hourly_stats` table |
| `006-caddy-api-timeout.sh` | Increase Caddy API timeout |
| `007-pip-sync.sh` | Sync Python dependencies from `requirements.txt` |

Each migration is idempotent (safe to re-run). Migration `004` creates the `.rebuild-aggregates` sentinel to force a full aggregate rebuild on next startup.

---

## 9. Configuration Files

All configuration files live in `~/birdash/config/` unless otherwise noted.

### birdnet.conf

Path: varies (parsed by `server/lib/config.js`)

BirdNET-Pi compatible configuration. Key parameters:
- `LATITUDE`, `LONGITUDE` — station GPS coordinates (also mirrored to `engine/config.toml` on save so the detection engine stays in sync)
- `ELEVATION` — station altitude in metres, shown in the header; not used by the detection engine
- `MODEL` — detection model path
- `CONFIDENCE` — minimum confidence threshold
- Parsed and written by `parseBirdnetConf()` / `writeBirdnetConf()`

### audio_config.json

Path: `config/audio_config.json`

Audio device and filter configuration:

```json
{
  "device_id": "birdash",
  "device_name": "USB Microphone",
  "input_channels": 2,
  "capture_sample_rate": 48000,
  "highpass_enabled": true,
  "highpass_cutoff_hz": 100,
  "lowpass_enabled": true,
  "lowpass_cutoff_hz": 10000,
  "denoise_enabled": false,
  "denoise_strength": 0.5,
  "rms_normalize": false,
  "rms_target": 0.05
}
```

### detection_rules.json

Path: `config/detection_rules.json`

Auto-flagging rules for the Review page:
- Nocturnal birds detected during daytime
- Out-of-season migrants (species-month mapping)
- Low-confidence isolated detections
- Non-European species (geographic filtering)

What is then asked is decided by `server/lib/review-queue.js`, for `GET /api/flagged-detections` and `GET /api/today` alike: one question per song (`moments` of `server/lib/today.js`) at the display threshold (`conf=`; `all=1` adds the songs under it, counted in `below`), without the two rules on the hour when both detectors name the bird with at least 70 %.

The sheet of the review page (`view=sheet`, `public/js/bird-review-sheet.js`) asks for one species at a time. `queue=1` adds `summary.queue`, the number of songs of every species that waits, whatever the one asked for; `source=unjudged` replaces the flagged songs by all those nobody has judged and whose sound is still there (`unjudged` of `review-queue.js`). Its settings stay on the device (`localStorage`, `rv_sheet`).

The rule `out_of_season` reads the migration calendar (`oddWeek` of `server/lib/migration.js`): a week in which both public reports and the geographic model give next to nothing for the species. `species_months` serves the species the calendar does not know, and all of them as long as there is no calendar.

### Migration calendar

`data/migrations.json` (not versioned, made again after a year or when the station moves). Built by `server/lib/migration-data.js`, three minutes after the start when it is missing, then looked at every half hour while no other task runs: 480 requests to GBIF one after the other (reports of each species, week by week, over ten whole years), then `engine/range_year.py` (chance of each species each week). Kept: the species that both curves show missing for part of the year (`migrates`). For each: `n` reports, `seen` and `model` (48 values from 0 to 100), `years` (share of each year). `server/lib/migration.js` reads the events in these curves; `GET /api/migrations` and `GET /api/migrations/news` serve them.

### review-quiet.json

Path: `config/review-quiet.json` (not versioned, in the settings backup). Species no longer asked about at an unusual hour: `{ "diurnal_night": ["Pica pica"], "nocturnal_day": [] }`. Written by `POST /api/review-quiet` `{ sci, rule, quiet }`.

### birdash-local.js

Path: `config/birdash-local.example.js` (template)
Runtime: `public/js/birdash-local.js` (not versioned)

Local overrides for `bird-config.js`:
- `apiToken` — Bearer token for write API access
- `defaultConfidence` — override default confidence threshold
- `rarityThreshold` — override rarity detection threshold
- `location` — GPS coordinates, region, country
- `siteName` — custom station name in header
- `ebirdApiKey` — eBird API key
- `birdweatherStationId` — BirdWeather station ID

Loaded both server-side (by `db.js` via `require()`) and client-side (as global `BIRDASH_LOCAL` before `bird-config.js`).

### Other Configuration Files

| File | Purpose |
|------|---------|
| `config/apprise.txt` | Notification URLs for Apprise (ntfy.sh, Pushover, etc.) |
| `config/backup.json` | Backup destination and schedule. Credentials are encrypted (AES-256-GCM) with a key kept in `~/.local/share/birdash/backup.key` |
| `config/stations.json` | Multi-station comparison configuration |
| `config/ebird-frequency.json` | Cached eBird regional frequency data |
| `config/digest.json` | Day of the last automatic weekly summary |
| `config/alert-state.json` | Station problems in progress |
| `engine/config.toml` | Engine-specific TOML configuration |
