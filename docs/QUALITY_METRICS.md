# Detection Quality Metrics — semantic spec

**Status:** Phase A shipped (read-only DB inferences). Phase B (engine
instrumentation) is gated on this document staying authoritative — any
counter we wire in must match a definition here, or this doc gets
amended first.

This spec exists because "we already log it in journalctl" is not the
same thing as "we measure it correctly". The page surfaces numbers as
facts to the user; ambiguous numbers there are worse than no numbers.

## Provenance taxonomy

Every value in `/api/quality` carries a `source` field:

| `source`           | Meaning                                                                 | Phase A | Phase B |
|--------------------|-------------------------------------------------------------------------|---------|---------|
| `observed`         | Computed from rows the engine actually wrote (DB query).                | ✅      | ✅      |
| `inferred`         | Derived from observed signal + a heuristic (e.g. delta avg before/after).| ✅     | ✅      |
| `not_instrumented` | Currently no measurement at all; UI shows a "Phase B" placeholder.       | ✅      | n/a     |
| `measured`         | Direct counter from a `quality_events` row written by the engine.        | n/a     | ✅      |

The frontend renders the `source` as a coloured badge next to each
card title — green/observed, amber/inferred, grey/not_instrumented,
green/measured. Users always know whether a number reflects a thing
the engine watched happen, or our reconstruction.

## Phase A definitions (currently shipped)

### Review outcomes (`source: observed`)

```
total      = COUNT(detections WHERE Date >= today - days)
confirmed  = COUNT(validations WHERE date >= today - days AND status='confirmed')
doubtful   = COUNT(validations WHERE date >= today - days AND status='doubtful')
rejected   = COUNT(validations WHERE date >= today - days AND status='rejected')
unreviewed = MAX(0, total - confirmed - doubtful - rejected)
```

Notes:
- Excludes `detections_trashed` rows by definition (they're not in
  `detections`).
- A row in `validations` with `status='unreviewed'` is treated as no
  validation at all — `unreviewed` is what's left over after the
  three terminal statuses.

### Since 1.104.0

The page no longer guesses the agreement of the detectors, the effect of the
throttle or a volume trend from the stored rows (each detector stays silent
five minutes per species on its own side, so a missing row is not a
disagreement). It shows:

- **Reliability**: detections drawn at random and listened to
  (`validations.notes = 'calibration'`), read by detector × confidence slice.
  Each slice weighs what the station kept over the last 90 days; intervals
  are 95 % Wilson intervals on the effective number of listens. Listens more
  than 14 days apart belong to different rounds. Code: `server/lib/quality.js`.
- **Counters**: each one with the day it starts, never as if it covered the
  whole period.

### Since 1.105.0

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

## Phase B definitions (engine instrumentation, NOT YET WIRED)

The pre-filter card is the obvious gap in Phase A — it shows
`Engine counter wired in Phase B`. To stay honest, here are the
definitions Phase B will implement, locked **before** any code lands:

### `cross_confirm_rejected`

**Status:** measured. The rule runs since 1.55.37; its counter was dropped on
the way to the database until 1.56.0 (the engine calls it
`perch_rejected_no_echo`), so earlier days read 0.

Definition:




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

### Persistence shape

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

## Out of scope (deliberately)

- A composite "trust score" rolling everything into a single 0-100
  number. The 5-card layout is the answer to "is my station healthy"
  — a score adds noise without adding decisions.
- Real-time SSE for these counters. They're hourly summaries, not
  live data; an HTTP poll on page open is fine.
- Per-species pre-filter breakdown ("which species got dropped to
  dog filter?"). The filters operate on whole files before
  inference, so we don't have a species attribution.
