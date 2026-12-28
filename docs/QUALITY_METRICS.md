# What the quality figures mean

Each figure of the Quality and Models pages has one definition, here. A counter that does not match this page is a bug.

## What the pages show

The page does not guess the agreement of the detectors, the effect of the
throttle or a volume trend from the stored rows (each detector stays silent
five minutes per species on its own side, so a missing row is not a
disagreement). It shows:

- **Reliability**: detections drawn at random and listened to
  (`validations.notes = 'calibration'`), read by detector × confidence slice.
  Each slice weighs what the station kept over the last 90 days; intervals
  are 95 % Wilson intervals on the effective number of listens. Listens more
  than 14 days apart belong to different rounds. Code: `server/lib/quality.js`.
- **How far a species can be believed** (since 1.138.0): the share right among
  the songs of that species drawn at random, at the display threshold, with its
  95 % Wilson interval. *Reliable*: at least 10 listens and an interval above
  70 %. *Often wrong*: at least 5 listens and an interval under 50 %.
  *Uncertain*: at least 5 listens, with mistakes, that do not decide. *Not
  measured*: fewer than 5, or fewer than 10 without a single mistake.
  « I don't know » is shown apart and counts neither way. Rejections made in a
  batch (at least five songs in the same second) are no listens. The score,
  the days heard and the rejections one by one never give a level. Nothing is
  hidden or deleted because of it. Code: `server/lib/listens.js`.
- **Start date** (`LISTEN_SINCE` in `birdnet.conf`, empty by default): only
  recordings from that day on are drawn and counted, for the species, for the
  round under way and for the blind listening of the Models page. Older
  answers are kept, and count again without the date.
- **Counters**: each one with the day it starts, never as if it covered the
  whole period.

## What makes two periods comparable

- **Settings journal** (`engine_settings`): the engine writes the settings that
  decide the counts when it starts and each time one changes (`Kind` = `start`
  the first time, then `change`; `Changed` names them, `Settings` holds them
  all). The Models page compares the detectors since the last change that
  favours one of them (`server/lib/models-compare.js`, `SAME_FOR_BOTH` lists
  those that do not). A change in how the engine counts raises
  `COUNTING_RULES` in `engine/engine.py`.
- **Changes of the species list** (`Kind` = `list`, since 1.107.0): the days
  BirdNET's list of possible species was renewed after staying still, on an
  engine older than this journal. Nothing writes them: they are added by hand
  where the history shows them, `At` being the day and `Changed` `["list"]`; the
  last one is the day from which the list follows the calendar. Arrivals within
  14 days after such a day, and departures within 14 days before, are shown as
  « at the latest » and « at the earliest » and left out of the usual dates
  (`server/lib/species-list.js`). Without such rows nothing changes.
- **The other way of the agreement** (`quality_agreement`): for each BirdNET row,
  Perch's best score for that species in the windows of the same moment.
  `bn_heard` at Perch's own threshold, `bn_faint` from 0.15, `bn_alone` below.
  Species Perch has no name for are not counted. No decision depends on it.

## Counters written by the engine

Table `quality_events`, one row per hour.

### `cross_confirm_rejected`

Counted since 1.56.0: earlier days read 0.

```
Increment when:
  - A Perch chunk produced a detection with confidence in
    [PERCH_CONFIDENCE, PERCH_STANDALONE_CONFIDENCE)
  - AND no BirdNET raw prediction (top-20 pre-threshold) for the same
    sci_name reached BIRDNET_ECHO_CONFIDENCE on any 3 s chunk
    overlapping the Perch 5 s chunk by ≥ 1 s
  - AND the engine therefore did NOT call write_detection() for it

Counts: chunks (one chunk = one increment).
NOT counts: chunks that fell below PERCH_CONFIDENCE entirely (those are
  filtered earlier and aren't a cross-confirm decision).

Restart: counter resets to 0; the per-hour flush below makes daily
  totals robust to single restarts.
```

### `quality_agreement` (1.104.0)

One row per day and species, counted before the merge and the throttle, on
every Perch window that reached the dual-confirm check:

```
confirmed    Perch < PERCH_STANDALONE_CONFIDENCE, same species from BirdNET
             >= BIRDNET_ECHO_CONFIDENCE on an overlapping window: kept
unconfirmed  same, without that echo: dropped
sure_heard   Perch >= PERCH_STANDALONE_CONFIDENCE, BirdNET heard it too
sure_alone   same, BirdNET did not: kept all the same
```

The decision is unchanged by the counting. Nothing is counted when
DUAL_CONFIRM_ENABLED is 0.

### `privacy_dropped`

```
Increment when:
  - YAMNet voice probability >= PRIVACY_FILTER_THRESHOLD on a WAV
  - AND PRIVACY_FILTER_ENABLED == 1
  - AND the engine therefore skipped that WAV entirely

Counts: files (one WAV = one increment), regardless of how many
  detections would otherwise have come out of it.

Independent of `dog_dropped` — both can fire on the same file in
principle, but the engine returns after the first match, so in
practice they're mutually exclusive.
```

### `dog_dropped`

```
Increment when:
  - YAMNet bark/howl/growl probability >= DOG_FILTER_THRESHOLD
  - AND DOG_FILTER_ENABLED == 1
  - AND the engine therefore skipped that WAV (also opens the
    DOG_FILTER_COOLDOWN_SEC window)

Counts: files. Files skipped DURING the cooldown window from a
  previous bark count under `dog_cooldown_skipped` (separate
  counter, also defined below) — not under `dog_dropped`.
```

### `dog_cooldown_skipped`

```
Increment when:
  - The start of a WAV is ignored because the previous one, from the same
    microphone, was dropped for a bark less than DOG_FILTER_COOLDOWN_SEC
    earlier. The rest of the file is analysed normally.

Counts: files. Decoupled from dog_dropped so the UI can tell the user
  "1 bark + 4 cooldown skips" instead of conflating them.
```

### `throttle_dropped`

```
Increment when:
  - NOISY_THROTTLE_ENABLED == 1
  - AND a candidate detection's confidence < THROTTLE_BYPASS_CONFIDENCE
  - AND its species was already inserted within THROTTLE_COOLDOWN_SECONDS
  - AND the engine therefore did NOT call write_detection() for it

Counts: detections (each candidate that the throttle drops = one
  increment), so this is a count of DB writes avoided.
NOT counts: bypass-confidence calls (those are inserted regardless).
```

### `files_processed`

```
Increment when:
  - The engine successfully completes process_file() on a WAV (no
    early-out via privacy/dog/cooldown).

Used as the denominator for filter rates ("X% of files dropped to
privacy") so the page can show ratios, not just absolute counts.
```

### How they are kept

```sql
CREATE TABLE quality_events (
  Date TEXT,
  Hour INTEGER,
  cross_confirm_rejected INTEGER DEFAULT 0,
  privacy_dropped        INTEGER DEFAULT 0,
  dog_dropped            INTEGER DEFAULT 0,
  dog_cooldown_skipped   INTEGER DEFAULT 0,
  throttle_dropped       INTEGER DEFAULT 0,
  files_processed        INTEGER DEFAULT 0,
  PRIMARY KEY (Date, Hour)
);
```

Engine accumulates in-memory dicts during the hour. A timer at the
top of each hour does an `INSERT … ON CONFLICT DO UPDATE` to merge
the partial counts in. On clean shutdown, the accumulator flushes
once more so the in-flight hour isn't lost. **On crash, the
in-memory counters since the last hourly flush are lost** — that's
acceptable, the granularity is hourly, not per-detection.

## The hours really listened to

Card « Listening journal » of the Quality page, a line on Today and one on Statistics
(`server/lib/listening.js`). **No count is corrected with it**: detections stay as
they are, the hours that hid some are shown beside them.

- **Seconds listened, per hour**: table `listening_hours`, written by the engine
  every five minutes. Before 1.141.0, `files_processed` × `RECORDING_LENGTH`. Before
  `quality_events` existed, nothing is known, and the page says so.
- **Not listening**: less than a quarter of an hour in the hour. The hour just
  ended is left out until it is written.
- **Listening, not counted**: a run of hours of the day without a count, but with a
  detection. The station was on (another program recorded, or the count was lost); for
  how long is not known. Neither in the hours listened nor in the missed ones.
- **Covered**: rain from 0.5 mm or wind from 20 km/h in that hour, by Open-Meteo.
  It is the weather of the place, not what the microphone heard.
- **What a covered hour costs**: species at 0.7 or more in the covered hours,
  against the mean of the other hours of the same month at the same hour of the
  day (at least 5 of them, and 20 covered hours in all). Shown from 5 % less.

```sql
CREATE TABLE listening_hours (
  Date TEXT, Hour INTEGER, Source TEXT DEFAULT '',  -- the hour of the recording
  seconds REAL, dropped REAL,                       -- analysed; thrown away for a voice or a dog
  files INTEGER, noise_sum REAL, hum_sum REAL,      -- sums of dBFS: divide by files
  PRIMARY KEY (Date, Hour, Source)
);
```

Both levels are measured on the raw recording, before any cleaning:

- **Background noise**: 2 to 8 kHz, the level that a fifth of the recording stays
  under. A song does not raise it; rain and wind do.
- **Hum**: 50 or 60 Hz (± 2 Hz), the stronger, the median of the seconds.

## Left out on purpose

- One score from 0 to 100 for the whole station: it would hide what to do about it.
- Species in the recordings dropped for a voice or a dog: they are dropped before any model listens.
