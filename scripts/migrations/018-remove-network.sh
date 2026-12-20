#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 018-remove-network
#
# The BirdStation network and its usage statistics are gone: their server no
# longer exists. Remove the file that held the station's registration.
#
# Idempotent: nothing to do once the file is gone.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="018-remove-network"
FILE="${REPO_DIR:-$HOME/birdash}/config/telemetry.json"

if [ ! -e "$FILE" ]; then
    echo "[migrate $NAME] already applied — skipping"
    exit 0
fi
rm -f "$FILE"
echo "[migrate $NAME] removed config/telemetry.json"
