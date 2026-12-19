#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 016-audit-fixes
#
# One-time repairs for the December 2026 audit:
#
#  1. The setup wizard saved the voice and dog filters under names nothing
#     reads (YAMNET_PRIVACY_FILTER / YAMNET_DOG_FILTER). Carry the choice over
#     to the real keys, unless those were set since.
#  2. Daily totals missed the last minutes of each day. Ask the server for a
#     full rebuild at its next start (sentinel file, see migration 004).
#  3. The stability worker retried every 30 s when its model was missing.
#
# Idempotent: 1 removes the old keys, 2 runs once (marker file), 3 checks the
# unit before touching it.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="016-audit-fixes"
REPO_DIR="${REPO_DIR:-$HOME/birdash}"
CONF="${BIRDNET_CONF:-/etc/birdnet/birdnet.conf}"
MARKER="$REPO_DIR/config/local/.$NAME"
UNIT=/etc/systemd/system/birdengine-stability.service

move_key() { # old new
    local val
    val=$(grep -oP "^$1=\"?\K[01]" "$CONF" | tail -1 || true)
    [ -z "$val" ] && return 0
    if ! grep -q "^$2=" "$CONF"; then
        echo "$2=$val" | sudo tee -a "$CONF" >/dev/null
        echo "[migrate $NAME] $2=$val (was saved as $1)"
    fi
    sudo sed -i "/^$1=/d" "$CONF"
}

if [ -f "$CONF" ]; then
    # A file without a final newline would glue the new key to the last line.
    [ -n "$(tail -c1 "$CONF")" ] && echo | sudo tee -a "$CONF" >/dev/null
    move_key YAMNET_PRIVACY_FILTER PRIVACY_FILTER_ENABLED
    move_key YAMNET_DOG_FILTER DOG_FILTER_ENABLED
fi

if [ ! -f "$MARKER" ]; then
    mkdir -p "$(dirname "$MARKER")"
    touch "$REPO_DIR/config/.rebuild-aggregates" "$MARKER"
    echo "[migrate $NAME] daily totals will be rebuilt at the next start"
fi

if [ -f "$UNIT" ] && ! grep -q "^RestartPreventExitStatus=" "$UNIT"; then
    sudo sed -i 's/^Restart=on-failure$/&\nRestartPreventExitStatus=78/' "$UNIT"
    sudo systemctl daemon-reload
    echo "[migrate $NAME] stability worker stops when its model is missing"
fi

echo "[migrate $NAME] done"
