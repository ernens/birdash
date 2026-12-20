#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 019-audio-settings
#
# Settings > Audio keeps only what the station really uses. Gone: the recorded
# noise profile, the adaptive gain, the audio profiles, and the channel,
# calibration and overlap settings the engine never read.
#
#   1. audio_config.json loses the keys nothing reads any more. A station that
#      used a recorded noise profile ends up with noise reduction off.
#   2. The files of the removed features move to config/local/before-019/.
#
# Idempotent: nothing to do once the keys and the files are gone.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="019-audio-settings"
CONFIG="${REPO_DIR:-$HOME/birdash}/config"
OLD="$CONFIG/local/before-019"
done_something=0

for f in adaptive_gain.json noise_profile.wav local/audio_profiles.json; do
    if [ -e "$CONFIG/$f" ]; then
        mkdir -p "$OLD"
        mv "$CONFIG/$f" "$OLD/"
        done_something=1
    fi
done

if [ -f "$CONFIG/audio_config.json" ]; then
    result=$(python3 - "$CONFIG/audio_config.json" "$OLD" <<'PY'
import json, os, shutil, sys
path, old = sys.argv[1:3]
with open(path) as f:
    cfg = json.load(f)
gone = ["bit_depth", "output_sample_rate", "channel_strategy", "hop_size_s", "noise_profile_enabled",
        "noise_profile_path", "cal_gain_ch0", "cal_gain_ch1", "cal_date", "profile_name"]
if any(k in cfg for k in gone):
    os.makedirs(old, exist_ok=True)
    shutil.copy2(path, os.path.join(old, "audio_config.json"))
    if cfg.get("noise_profile_enabled"):
        cfg["denoise_enabled"] = False
    for k in gone:
        cfg.pop(k, None)
    tmp = path + ".tmp-019"
    with open(tmp, "w") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)
    shutil.copymode(path, tmp)
    os.replace(tmp, path)
    print("changed")
PY
)
    [ "$result" = "changed" ] && done_something=1
fi

if [ "$done_something" = "0" ]; then
    echo "[migrate $NAME] already applied"
else
    echo "[migrate $NAME] unused audio settings removed (previous files in config/local/before-019)"
fi
