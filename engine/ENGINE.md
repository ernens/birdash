# BirdEngine — Detection Engine Documentation

## Architecture

BirdEngine is a Python-based bird vocalization detection engine designed for Raspberry Pi 5. It runs two ML models in parallel (dual-model), records audio locally, and integrates with BirdWeather, ntfy.sh notifications, and remote database sync.

```
USB Audio Interface
      │
      ▼
birdengine-recording.service (arecord → WAV 45s)
      │
      ▼ (watchdog detects new .wav files)
      │
engine.py ─── BirdEngine class
      │
      ├── Primary model (synchronous, fast)
      │   └── BirdNET V2.4 (~2s/file)
      │
      ├── Secondary model (background thread)
      │   └── Perch V2 INT8 (~12s/file)
      │
      └── Post-processing (async thread per file)
          ├── Write to local SQLite DB
          ├── Sync detections to remote DB (SSH)
          ├── Extract MP3 clip + spectrogram PNG
          ├── Compute heuristic bbox (bbox.py, ~1-2s on Pi 3, ~200ms on Pi 5)
          ├── Enqueue for stability check if confidence < threshold (Phase 2, opt-in)
          ├── Upload to BirdWeather API
          └── Send smart notifications (ntfy.sh)

birdengine-stability.service (Phase 2, disabled by default)
      │
      ▼ (polls stability_queue every 30s, own Perch instance)
stability.py ─── recenter 5s window on bbox peak → re-run Perch
      │
      └── Write ratio_to_original to detection_stability_v1
          (stable / unstable / inconclusive)
```

## Model Scoring — Critical Design Decisions

### BirdNET V2.4 (Sigmoid Scoring)

BirdNET outputs raw logits that are transformed via sigmoid:

```python
probs = 1.0 / (1.0 + np.exp(-sensitivity * logits))
```

This is a **multi-label** approach:
- Each species gets an **independent** score between 0 and 1
- Multiple species can have high scores simultaneously
- Score interpretation: 0.95 = high confidence, 0.70 = plausible, 0.20 = unlikely
- **Threshold: 0.65** (configurable via `birdnet_confidence`)

### Perch V2 (Bird-Only Softmax Scoring)

Perch V2 outputs logits for ~14,795 classes (birds + frogs + insects + mammals). Our implementation applies a **bird-only softmax**:

```python
# Step 1: Filter to bird species BEFORE softmax
bird_logits = logits[bird_indices]  # 10,340 bird species

# Step 2: Temperature-scaled softmax on birds only
scaled = (bird_logits - max(bird_logits)) / temperature
probs = exp(scaled) / sum(exp(scaled))
```

**Why bird-only softmax matters:**

With the original all-class softmax (14,795 classes), probability mass was diluted across insects, frogs, and mammals. A bird with strong logits would still get a low softmax score because thousands of non-bird classes shared the probability distribution.

| Approach | Typical top-1 score | Usable threshold |
|---|---|---|
| All-class softmax (original) | 20-30% | ~0.08-0.15 |
| **Bird-only softmax (current)** | **70-95%** | **0.15** |

The bird-only approach gives scores that are:
- More interpretable (a score of 0.72 means "72% probability among all birds")
- Higher and more discriminative
- Compatible with a reasonable threshold

### Decision Logic

For each audio chunk, the engine applies model-specific decision rules:

**BirdNET:**
```
if sigmoid_score >= 0.65 → accept detection
```

**Perch:**
```
if softmax_score >= 0.15 AND (top1_score - top2_score) >= 0.05 → accept
```

The **margin check** (top1 - top2 >= 0.05) rejects ambiguous predictions where the model hesitates between similar species. This is important because softmax scores are **competitive** — a strong detection should clearly dominate.

Example of a good Perch detection:
```
Merle noir:     0.42  ← accepted (margin = 0.33)
Grive musicienne: 0.09
Pouillot véloce:  0.04
```

Example of an ambiguous detection (rejected):
```
Merle noir:     0.14  ← rejected (margin = 0.01)
Grive musicienne: 0.13
Pouillot véloce:  0.11
```

## Temperature Parameter

The Perch softmax uses a temperature parameter derived from the sensitivity setting:

```python
temperature = max(0.25, 2.0 - sensitivity)
```

| Sensitivity | Temperature | Effect |
|---|---|---|
| 0.5 | 1.50 | Softer distribution, fewer detections |
| 1.0 | 1.00 | Neutral |
| 1.3 | 0.70 | Sharper, more detections (recommended) |
| 1.5 | 0.50 | Very sharp, most sensitive |

Lower temperature = sharper probability distribution = higher top-1 scores = more detections above threshold.

## Geographic Filter (MData Model)

Both BirdNET and Perch use a geographic species filter via BirdNET's MData model:

```python
species_list = model.get_species_list(latitude, longitude, week)
```

The MData model predicts which species are likely present at a given location and week of the year. Detections of species not in this list are filtered out, reducing false positives from geographically impossible species.

Two MData model versions are available:
- **V1** (`BirdNET_GLOBAL_6K_V2.4_MData_Model_FP16`) — original
- **V2** (`BirdNET_GLOBAL_6K_V2.4_MData_Model_V2_FP16`) — improved (recommended)

## BirdNET V3

`BirdNET3Model` (models.py), installed by `get_birdnet_v3.py <models dir>`: BirdNET+ V3.0.1 (pruned FP16, 71 MB) and BirdNET Geomodel V4.1 (19 MB). On 914 clips judged by a listener the pruned file ranked songs as well as the full one (area under the curve 0.89 for both), with 0.5 GB of memory instead of 1.2.

It is not a drop-in for V2.4:

- 32 kHz, 3 s windows; scores already between 0 and 1, one per class, so SENSITIVITY does not apply;
- scores do not compare with those of V2.4: it has its own settings, `BIRDNET3_CONFIDENCE` (0.65), `BIRDNET3_ECHO_CONFIDENCE` (0.50), `BIRDNET3_STANDALONE_CONFIDENCE` (0.85) and `BIRDNET3_SF_THRESH` (0.10);
- only the classes of the group Aves are kept; a silent window is not analysed (the pruned file scores up to 0.25 on silence);
- names are brought back to the stored ones (`config/birdnet-v3-names.json`), before any filter. `family()` tells the three detectors apart from a model name; `server/lib/detectors.js` and `public/js/bird-shared.js` hold the same rule.

`CHECKS` (engine.py) lists the pairs in which the first model checks the second: V2.4 → Perch, V3 → Perch, V2.4 → V3. What V2.4 says of V3 is counted in `quality_agreement_v3`.

`TRIAL_MODEL` puts a model on trial (trial.py): it hears the recordings after the others, from the processed folder, and writes to `trial_heard` and `trial_files`, never to `detections`. Sounds of the songs only it heard are in `~/BirdSongs/Extracted/Trial/`, for 30 days.

## Dual-Model Pipeline

### Why Two Models?

| | BirdNET V2.4 | Perch V2 INT8 |
|---|---|---|
| Speed | **~2s** per file | ~12s per file |
| Species | 6,500 | 10,340 (birds only) |
| Scoring | Sigmoid (independent) | Softmax (competitive) |
| Strengths | Fast, well-tested, good for common species | More species, better for rare/quiet birds |

Running both models on every audio file maximizes detection coverage. BirdNET catches common species quickly, while Perch finds additional species that BirdNET misses.

### Threading Model

```
Main thread          Secondary thread       Post-processing threads
     │                      │                        │
     ├── read WAV           │                        │
     ├── BirdNET inference  │                        │
     ├── move to processed/ │                        │
     ├── queue to secondary ├── Perch inference      │
     ├── spawn post-proc ───┤                   ├── sync DB
     │   (non-blocking)     ├── spawn post-proc ├── extract MP3
     ├── next WAV...        │   (non-blocking)  ├── BirdWeather
     │                      ├── next WAV...     ├── notifications
```

Post-processing (DB sync, MP3 extraction, BirdWeather upload, notifications) runs in **daemon threads** to avoid blocking the inference pipeline. This keeps BirdNET at ~2s/file even when there are many detections.

## Audio Processing

### Recording

Audio is captured via `arecord` using the ALSA `dsnoop` device for shared access:

```bash
arecord -D birdash -f S16_LE -c 2 -r 48000 -t wav --max-file-time 45
```

- Format: 16-bit signed LE, stereo, 48 kHz
- Duration: 45 seconds per file
- Stereo is converted to mono in engine.py before inference

### Audio Filter Pipeline

Before model inference, audio passes through a configurable filter chain. All filters are optional, toggled in Audio settings, and stored in `audio_config.json`.

```
WAV → mono → highpass → lowpass → spectral gating → RMS normalize → models
```

**Highpass filter** (Butterworth order 4):
- Removes low-frequency noise (rumble, wind, traffic)
- Configurable cutoff: 50-300 Hz
- Requires `scipy`

**Lowpass filter** (Butterworth order 4):
- Removes high-frequency noise above the bird vocalization range
- Configurable cutoff: 4-15 kHz
- Combined with highpass, forms a bandpass that isolates the 100 Hz – 10 kHz bird range
- Requires `scipy`

**Spectral noise reduction** (stationary gating via `noisereduce`):
- Estimates stationary noise profile from the signal and applies a spectral mask
- Strength parameter (0.1-1.0) controls how aggressively background noise is removed
- `prop_decrease=strength, stationary=True, n_fft=1024, hop_length=256`
- Off by default: in tests with real recordings it did not help, and mostly lowered the scores of faint songs
- Requires `noisereduce` + `scipy`

**RMS normalization**:
- Normalizes signal amplitude to a target RMS level (default 0.05)
- Applied last so that all previous processing is taken into account
- Only matters to Perch: BirdNET gives the same scores whatever the volume

If noisereduce is not installed, noise reduction is skipped with a log warning. Saved clips are cut from the untouched recording.

| Filter | Config key | Default | Dependency |
|--------|-----------|---------|------------|
| Highpass | `highpass_enabled`, `highpass_cutoff_hz` | on, 100 Hz | scipy |
| Lowpass | `lowpass_enabled`, `lowpass_cutoff_hz` | off, 10000 Hz | scipy |
| Spectral gating | `denoise_enabled`, `denoise_strength` | off, 0.5 | noisereduce |
| RMS normalize | `rms_normalize`, `rms_target` | on, 0.05 | — |

### Before and after

Settings → Audio runs the latest recording through `engine/filter_preview.py`, with the settings on screen, and shows the spectrogram of its liveliest passage before and after. The script calls the engine's own `apply_filters()`, so the picture shows what the models receive (except the even volume, which would only change the brightness).

### Resampling

BirdNET expects 48 kHz, Perch expects 32 kHz. The engine reads at native 48 kHz and resamples for Perch using `resampy` (Kaiser filter).

### Chunk Splitting

Audio is split into overlapping chunks for inference:

| Model | Chunk duration | Overlap | Chunks per 45s file |
|---|---|---|---|
| BirdNET | 3.0s | 0.5s | 18 |
| Perch | 5.0s | 0.5s | 10 |

Short chunks (< 1.5s) at the end are discarded. Chunks shorter than the full duration are zero-padded.

## Perch V2 INT8 Quantization

The quantized model was created using TFLite Calibrator with dynamic range quantization:

```python
calib = calibrator.Calibrator(model_content)
calib._feed_tensors(representative_dataset, False)
quantized = calib._calibrator.QuantizeModel(
    np.dtype("float32").num,  # input type
    np.dtype("float32").num,  # output type
    True,                     # allow_float
    "TFLITE_BUILTINS"         # operator set
)
```

This is a **weight dequantization** approach (float32 → int8 → float32 in weights), not a full integer quantization. Benefits:
- ~30% faster inference on ARM64 (better cache utilization)
- Same file format compatibility (TFLite FP32 input/output)
- < 0.5% accuracy loss on tested species

Published at: [ernensbjorn/perch-v2-int8-tflite](https://huggingface.co/ernensbjorn/perch-v2-int8-tflite)

## BirdWeather Integration

For each file with detections, the engine:

1. Converts WAV to FLAC (smaller for upload)
2. POSTs the soundscape to `app.birdweather.com/api/v1/stations/{id}/soundscapes`
3. For each detection, POSTs to `app.birdweather.com/api/v1/stations/{id}/detections`

Both primary and secondary model detections are uploaded separately.

An optional `BIRDWEATHER_MIN_CONFIDENCE` (0–1) in `birdnet.conf` lets you set a confidence floor that applies *only* to the BirdWeather upload. Detections below it stay in the local DB but are dropped from the upload payload (and the soundscape is skipped if no detection clears the bar). Useful when the local Perch threshold is intentionally permissive but you don't want to publish low-confidence calls. Empty/0 = disabled (default).

## Smart Notifications

The notification system reads rules from `/etc/birdnet/birdnet.conf`:

| Rule | Priority | Typical volume |
|---|---|---|
| Rare species (< N total detections) | High | 0-2/day |
| First of season (absent > 30 days) | High | 0-5/day |
| New species (never seen) | Urgent | ~0/day |
| First of day (each species once) | Low | ~50/day (noisy) |

Species counts and last-seen dates are cached from the SQLite database at startup. The cache is updated with each detection, avoiding repeated DB queries.

## Configuration Reference

### config.toml

```toml
[station]
name = "My Station"
latitude = 49.6967
longitude = 5.7445
language = "fr"

[audio]
source = "local"              # "local" or "rsync"
incoming_dir = "~/birdash/engine/audio/incoming"
processed_dir = "~/birdash/engine/audio/processed"

[detection]
model = "BirdNET_GLOBAL_6K_V2.4_Model_FP16"
secondary_model = "Perch_v2_int8"
birdnet_confidence = 0.65     # sigmoid threshold for BirdNET
perch_confidence = 0.15       # softmax threshold for Perch
perch_min_margin = 0.05       # min top1-top2 gap for Perch
sensitivity = 1.3             # affects temperature (Perch) and sigmoid (BirdNET)
overlap = 0.5                 # chunk overlap in seconds
sf_thresh = 0.03              # geographic filter threshold
mdata_version = 2             # MData model version (1 or 2)

[notifications]
ntfy_url = "https://ntfy.sh/my-topic"
notify_new_species_daily = true
cooldown_seconds = 300

[birdweather]
station_id = "my_station_id"
enabled = true

[output]
local_db = "~/birdash/data/birds.db"
```

### /etc/birdnet/birdnet.conf (shared with birdash UI)

```ini
MODEL=BirdNET_GLOBAL_6K_V2.4_Model_FP16
DUAL_MODEL_ENABLED=1
SECONDARY_MODEL=Perch_v2_int8
SENSITIVITY=1.3
CONFIDENCE=0.7
AUDIO_RETENTION_DAYS=90
```

BirdEngine applies changes made to birdnet.conf (models, thresholds, filters) within seconds, without a restart.

## Detection Refinement Module (Phase 1+2, mai 2026)

Two-level signal-processing layer that adds time-frequency localization
and stability scoring to every detection. Full design lives in
[`docs/refinement/SPEC-v2.md`](../docs/refinement/SPEC-v2.md); engine-side
quick reference below.

**`locate.py`** — where in a clip the model heard its species. The model is asked
again with one second left as it is and the rest of the window replaced by the
steady noise of the clip; the second in which it still names the species is the
answer. On 71 clips it finds one 94 times out of 100. Run by the dashboard
(`server/lib/call-location.js`) when a clip stays open in the detailed view: one
at a time, `nice 19`, only if the station has the memory and the speed. The
answer goes to `detection_bbox_v1` (`algorithm_version = 'model_v1'`, or
`model_v1_none`). The first box, drawn at once, is computed by the page itself
from the sound (`locateCall` in `bird-shared.js`), for every clip, old or new.

**`stability.py`** — independent worker for `birdengine-stability.service`, off by
default. Polls `stability_queue` every 30 s; for each clip, the model that made
the detection says where it hears the species (`locate.py`), then listens to a
window centred on that moment. `ratio = recentred / heard again in the original
window`, both by the same model on the same clip. Writes `stable`, `unstable` or
`inconclusive` to `detection_stability_v1` (`stability_v2`). Rows of `stability_v1`
(centred on the loudest moment, BirdNET judged by Perch) are not read. The models
are loaded on first need and given back after 10 idle minutes.

The tables are created by the dashboard at its start.

```toml
# config.toml — opt-in section, both producer and worker honor `enabled`
[stability_check]
enabled = true
confidence_threshold = 0.6   # only enqueue detections below this
poll_interval_s = 30
ratio_stable = 0.8           # ratio >= 0.8 → stable
ratio_unstable = 0.5         # ratio < 0.5 → unstable
```

To turn the check on:
```bash
# add [stability_check] section to engine/config.toml as above
sudo systemctl restart birdengine.service           # producer picks up enabled
sudo systemctl enable --now birdengine-stability.service  # worker drains queue
```

## File Structure

```
engine/
├── engine.py                  # Main engine (1100+ lines)
├── locate.py                  # Where in a clip the model heard its species
├── stability.py               # Recentring check worker + enqueue helper
├── config.toml                # Local configuration (not in git)
├── config.toml.example        # Template for new installations
├── record.sh                  # Audio capture via arecord
├── quantize_perch_mac.py      # Quantization script (run on Mac/x86)
├── birdengine.service         # systemd service
├── birdengine-recording.service
├── birdengine-stability.service  # Phase 2 worker (disabled by default)
├── ttyd.service               # Web terminal
├── venv/                      # Python virtual environment (not in git)
├── audio/
│   ├── incoming/              # New WAV files from recording
│   └── processed/             # Analyzed WAV files (auto-purged after 1h)
└── models/                    # TFLite models (not in git)
    ├── BirdNET_GLOBAL_6K_V2.4_Model_FP16.tflite
    ├── BirdNET_GLOBAL_6K_V2.4_Model_FP16_Labels.txt
    ├── BirdNET_GLOBAL_6K_V2.4_MData_Model_V2_FP16.tflite
    ├── Perch_v2_int8.tflite
    ├── Perch_v2_int8_Labels.txt
    ├── Perch_v2_int8_bird_indices.json
    └── l18n/                  # Species name translations (36 languages)
```
