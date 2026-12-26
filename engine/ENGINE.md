# The detection engine

What the engine does with each recording, and why the scores are read the way they are. How it fits with the rest: [ARCHITECTURE.md](../ARCHITECTURE.md#2-detection-engine).

```mermaid
flowchart TD
  wav[Recording, 45 s] --> yam{Voice or dog?<br>if the filters are on}
  yam -->|yes| drop[Dropped]
  yam -->|no| clean[Cleaning, for the models only]
  clean --> first[First model]
  clean --> second[Second model]
  second --> echo{Sure on its own,<br>or heard by the first?}
  echo -->|no| aside[Set aside, counted]
  first --> region{Expected here<br>this week?}
  echo -->|yes| region
  region --> pause{Heard less than<br>5 minutes ago?}
  pause -->|no, or very sure| write[birds.db, MP3 clip, BirdWeather]
  wav -.-> trial[Model on trial,<br>later, writes apart]
```

## Scores

### BirdNET V2.4 (Sigmoid Scoring)

BirdNET outputs raw logits that are transformed via sigmoid:

```python
probs = 1.0 / (1.0 + np.exp(-sensitivity * logits))
```

This is a **multi-label** approach:
- Each species gets an **independent** score between 0 and 1
- Multiple species can have high scores simultaneously
- Score interpretation: 0.95 = high confidence, 0.70 = plausible, 0.20 = unlikely
- **Threshold: 0.65** (`BIRDNET_CONFIDENCE`)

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
| **Bird-only softmax (current)** | **70-95%** | **0.25 and more** |

The bird-only approach gives scores that are:
- More interpretable (a score of 0.72 means "72% probability among all birds")
- Higher and more discriminative
- Compatible with a reasonable threshold

None of these percentages is a chance of being right, and those of two models do not compare. The Quality page measures the share of right detections by listening.

### Decision Logic

For each audio chunk, the engine applies model-specific decision rules:

**BirdNET:**
```
if sigmoid_score >= 0.65 → accept detection
```

**Perch:**
```
if softmax_score >= PERCH_CONFIDENCE AND (top1_score - top2_score) >= PERCH_MIN_MARGIN → go on
```

Defaults: 0.25 and 0.10. The **margin check** rejects ambiguous predictions where the model hesitates between similar species. This is important because softmax scores are **competitive** — a strong detection should clearly dominate.

Example of a good Perch detection:
```
Merle noir:       0.42  ← accepted (margin = 0.33)
Grive musicienne: 0.09
Pouillot véloce:  0.04
```

Example of an ambiguous detection (rejected):
```
Merle noir:     0.14  ← rejected (margin = 0.01)
Grive musicienne: 0.13
Pouillot véloce:  0.11
```

**Second model checked by the first** (`DUAL_CONFIRM_ENABLED`):

```
if perch_score >= PERCH_STANDALONE_CONFIDENCE (0.85)           → accept
else if birdnet_score >= BIRDNET_ECHO_CONFIDENCE (0.15)
     for the same species, on a window overlapping by >= 1 s   → accept
else                                                           → set aside
```

Perch takes wind and engines for large birds (geese, herons, ravens). BirdNET, even with a weak score, does not. The echo is looked for in the raw scores of BirdNET, before its own threshold.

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

## Two models at once

The first model runs in the main thread, the second in its own, and what follows (writing, clips, sending) in others, so that listening never waits. Times measured on a Pi 5 for a recording of 45 s: about 3 s for BirdNET V2.4, 6 s for Perch, 5.6 s for BirdNET V3. Memory: up to 2.25 GB with the three.

## Audio Processing

### Recording

Audio is captured via `arecord` using the ALSA `dsnoop` device for shared access:

```bash
arecord -D birdash -f S16_LE -c <channels> -r 48000 -t wav --max-file-time 45
```

- Format: 16-bit signed LE, 48 kHz when the microphone can, as many channels as it has
- Duration: `RECORDING_LENGTH`, 45 seconds by default
- Channels are averaged before inference

### Audio Filter Pipeline

Before model inference, audio passes through a configurable filter chain. All filters are optional, toggled in Audio settings, and stored in `audio_config.json`.

```
WAV → mono → highpass → lowpass → noise reduction → even volume → models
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

Notifications are sent by the server, not by the engine (`server/lib/notification-watcher.js`).

## Settings

`engine/config.toml` holds the folders, the position and the database; [config.toml.example](config.toml.example) lists everything. `/etc/birdnet/birdnet.conf`, written by the settings page, wins over it and is read again within seconds.

**`[output] local_db` in `config.toml` says where detections are written.** The variable `BIRDASH_DB` is for the server and changes nothing here: check this line before trying an engine on the side.

| Key of `birdnet.conf` | Default | |
|---|---|---|
| `MODEL`, `SECONDARY_MODEL`, `DUAL_MODEL_ENABLED` | V2.4 and Perch | the pair at work |
| `TRIAL_MODEL` | none | model on trial |
| `BIRDNET_CONFIDENCE`, `BIRDNET_ECHO_CONFIDENCE` | 0.65, 0.15 | |
| `PERCH_CONFIDENCE`, `PERCH_STANDALONE_CONFIDENCE`, `PERCH_MIN_MARGIN` | 0.25, 0.85, 0.10 | |
| `BIRDNET3_CONFIDENCE`, `BIRDNET3_STANDALONE_CONFIDENCE`, `BIRDNET3_ECHO_CONFIDENCE` | 0.65, 0.85, 0.50 | |
| `SF_THRESH`, `BIRDNET3_SF_THRESH` | 0.03, 0.10 | rarity accepted by the regional list |
| `SENSITIVITY`, `OVERLAP` | 1.25, 0.5 s | |
| `NOISY_THROTTLE_ENABLED`, `THROTTLE_COOLDOWN_SECONDS`, `THROTTLE_BYPASS_CONFIDENCE` | 1, 300, 0.995 | pause per species |
| `PRIVACY_FILTER_*`, `DOG_FILTER_*` | | voices and dogs |

## Where the call is, and weak detections heard again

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

## Tests

```bash
cd engine && venv/bin/python -m unittest
```

They need no model file: the models are played by small stand-ins.
