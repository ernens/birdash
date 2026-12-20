#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 021-storage
#
# Settings > Services, version 1.69.0:
#
#   1. One setting, AUDIO_CLEANUP, says what may be deleted. A station that had
#      the automatic purge on keeps it ("age"); any other keeps everything.
#   2. FULL_DISK, MAX_FILES_SPECIES and PRIVACY_THRESHOLD go: nothing read them.
#   3. The daily task of the old purge script goes; recent installations still
#      had it, and the script no longer exists.
#   4. The "disabled" lines written six times a night leave the purge log.
#
# Deletes no recording. Idempotent.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="021-storage"
REPO_DIR="${REPO_DIR:-$HOME/birdash}"
CONF="${BIRDNET_CONF:-/etc/birdnet/birdnet.conf}"
STATE="$REPO_DIR/config/auto-purge.json"
LOG="$REPO_DIR/config/auto-purge.log"
OLD='^(FULL_DISK|MAX_FILES_SPECIES|PRIVACY_THRESHOLD)='
done_something=0

if [ -f "$CONF" ] && { ! grep -q '^AUDIO_CLEANUP=' "$CONF" || grep -qE "$OLD" "$CONF"; }; then
    mkdir -p "$REPO_DIR/config/local"
    cp "$CONF" "$REPO_DIR/config/local/birdnet.conf.before-$NAME"
    chmod 600 "$REPO_DIR/config/local/birdnet.conf.before-$NAME"
    if ! grep -q '^AUDIO_CLEANUP=' "$CONF"; then
        mode=keep
        grep -qE '"enabled"[[:space:]]*:[[:space:]]*true' "$STATE" 2>/dev/null && mode=age
        # A file without a final newline would glue the new key to the last line.
        [ -z "$(tail -c1 "$CONF")" ] || echo | sudo tee -a "$CONF" >/dev/null
        echo "AUDIO_CLEANUP=$mode" | sudo tee -a "$CONF" >/dev/null
        echo "[migrate $NAME] old recordings: $mode"
    fi
    sudo sed -i -E "/$OLD/d" "$CONF"
    done_something=1
fi

if crontab -l 2>/dev/null | grep -q 'purge_audio\.sh'; then
    crontab -l | { grep -v 'purge_audio\.sh' || true; } | crontab -
    echo "[migrate $NAME] removed the daily task of the old purge script"
    done_something=1
fi

if grep -q 'disabled — skipping$' "$LOG" 2>/dev/null; then
    sed -i '/disabled — skipping$/d' "$LOG"
    done_something=1
fi

[ "$done_something" = 1 ] && echo "[migrate $NAME] done" || echo "[migrate $NAME] already applied"
