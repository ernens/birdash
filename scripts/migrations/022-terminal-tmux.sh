#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 022-terminal-tmux
#
# Settings > Terminal, version 1.71.0:
#   - the shell runs in tmux: leaving the tab or reloading the page no longer
#     stops a command that is running;
#   - ttyd refuses a page of another site (--check-origin).
#
# Installs tmux if missing. The terminal service is restarted only if it was
# running, which ends the shell open at that moment. Idempotent.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="022-terminal-tmux"
REPO_DIR="${REPO_DIR:-$HOME/birdash}"
UNIT="${TTYD_UNIT:-/etc/systemd/system/ttyd.service}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"

if [ ! -f "$UNIT" ]; then
    echo "[migrate $NAME] no terminal service — nothing to do"
    exit 0
fi
if grep -q -- '--check-origin.* new-session -A -s birdash' "$UNIT"; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

TMUX_BIN="$(command -v tmux || true)"
if [ -z "$TMUX_BIN" ]; then
    echo "[migrate $NAME] installing tmux..."
    sudo apt-get install -y -qq tmux >/dev/null 2>&1 || { sudo apt-get update -qq >/dev/null 2>&1 && sudo apt-get install -y -qq tmux >/dev/null 2>&1; } || true
    TMUX_BIN="$(command -v tmux || true)"
fi
if [ -z "$TMUX_BIN" ]; then
    # Left as it was: a terminal without tmux is better than none.
    echo "[migrate $NAME] tmux could not be installed — terminal left unchanged, will try again next update"
    exit 0
fi

line="$(grep -m1 '^ExecStart=' "$UNIT")"
ttyd_bin="$(echo "$line" | sed -E 's/^ExecStart=([^ ]+).*/\1/')"
new="ExecStart=$ttyd_bin --port 7681 --base-path /birds/terminal --writable --interface lo --check-origin $TMUX_BIN -L birdash -f $REPO_DIR/config/tmux.conf new-session -A -s birdash"
mkdir -p "$REPO_DIR/config/local"
cp "$UNIT" "$REPO_DIR/config/local/ttyd.service.before-$NAME"
tmp="$(mktemp)"
awk -v new="$new" '/^ExecStart=/ && !done { print new; done = 1; next } { print }' "$UNIT" > "$tmp"
sudo cp "$tmp" "$UNIT"
rm -f "$tmp"
sudo "$SYSTEMCTL" daemon-reload
if "$SYSTEMCTL" is-active --quiet ttyd; then
    sudo "$SYSTEMCTL" restart ttyd
    echo "[migrate $NAME] terminal restarted with tmux"
else
    echo "[migrate $NAME] terminal set to use tmux (it is stopped)"
fi
echo "[migrate $NAME] done"
