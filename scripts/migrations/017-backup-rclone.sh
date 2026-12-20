#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 017-backup-rclone
#
# Backups to SMB, SFTP, WebDAV, S3 and Google Drive go through rclone, and
# backups to a folder through rsync. Installs whichever is missing.
#
# Passwords saved by older versions and the old crontab entries are handled by
# the server at its next start (server/routes/backup.js, migrate()).
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="017-backup-rclone"
MISSING=""
for tool in rclone rsync; do
    command -v "$tool" >/dev/null 2>&1 || MISSING="$MISSING $tool"
done

if [ -z "$MISSING" ]; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

echo "[migrate $NAME] installing:$MISSING"
# shellcheck disable=SC2086
if ! sudo -n apt-get install -y -qq $MISSING >/dev/null 2>&1; then
    sudo -n apt-get update -qq >/dev/null 2>&1 || true
    # shellcheck disable=SC2086
    sudo -n apt-get install -y -qq $MISSING >/dev/null || {
        echo "[migrate $NAME] could not install$MISSING. Run: sudo apt install$MISSING"
        exit 1
    }
fi
echo "[migrate $NAME] done"
