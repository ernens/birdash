#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 020-notifications
#
# Settings > Notifications, version 1.68.0:
#
#   1. Switched off, the main switch now silences everything. It used to let
#      the station alerts through, so a station that has an address to write to
#      keeps receiving them: the switch goes on, the bird rules go off.
#   2. One switch for the temperature instead of two.
#   3. "No detection for 4 hours" could never be sent. It works now, and 4 hours
#      is shorter than most nights: that old default becomes 12.
#   4. Settings nothing reads any more are removed.
#
# Idempotent: runs once, on a birdnet.conf that still has the old settings.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="020-notifications"
REPO_DIR="${REPO_DIR:-$HOME/birdash}"
CONF="${BIRDNET_CONF:-/etc/birdnet/birdnet.conf}"
MARKER="$REPO_DIR/config/local/.$NAME"

if [ -f "$MARKER" ] || [ ! -f "$CONF" ]; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

value() { sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}[[:space:]]*\$/\1/p" "$CONF" | tail -1; }
put() { # key value
    if grep -q "^$1=" "$CONF"; then sudo sed -i "s|^$1=.*|$1=$2|" "$CONF"; else echo "$1=$2" | sudo tee -a "$CONF" >/dev/null; fi
}

mkdir -p "$REPO_DIR/config/local"
cp "$CONF" "$REPO_DIR/config/local/birdnet.conf.before-$NAME"
chmod 600 "$REPO_DIR/config/local/birdnet.conf.before-$NAME"
# A file without a final newline would glue a new key to the last line.
[ -z "$(tail -c1 "$CONF")" ] || echo | sudo tee -a "$CONF" >/dev/null

if [ "$(value NOTIFY_ENABLED)" = "0" ] && grep -q '^[^#[:space:]]' "$REPO_DIR/config/apprise.txt" 2>/dev/null; then
    for rule in APPRISE_NOTIFY_NEW_SPECIES APPRISE_NOTIFY_NEW_SPECIES_EACH_DAY NOTIFY_RARE_SPECIES NOTIFY_FIRST_SEASON NOTIFY_FAVORITES; do put "$rule" 0; done
    put NOTIFY_ENABLED 1
    echo "[migrate $NAME] station alerts stay on, bird notifications stay off"
fi

if [ "$(value BIRDASH_ALERT_ON_TEMP)" = "0" ] && [ "$(value BIRDASH_ALERT_ON_TEMP_CRIT)" = "1" ]; then
    put BIRDASH_ALERT_TEMP_WARN "$(value BIRDASH_ALERT_TEMP_CRIT | grep . || echo 80)"
    put BIRDASH_ALERT_ON_TEMP 1
fi

[ "$(value BIRDASH_ALERT_NO_DET_H)" != "4" ] || put BIRDASH_ALERT_NO_DET_H 12

for key in APPRISE_NOTIFY_EACH_DETECTION APPRISE_WEEKLY_REPORT APPRISE_NOTIFICATION_TITLE APPRISE_NOTIFICATION_BODY \
    APPRISE_MINIMUM_SECONDS_BETWEEN_NOTIFICATIONS_PER_SPECIES APPRISE_ONLY_NOTIFY_SPECIES_NAMES APPRISE_ONLY_NOTIFY_SPECIES_NAMES_2 \
    NOTIFY_DIGEST_TAG BIRDASH_ALERT_TEMP_CRIT BIRDASH_ALERT_DISK_CRIT BIRDASH_ALERT_BACKLOG BIRDASH_ALERT_ON_TEMP_CRIT \
    BIRDASH_ALERT_ON_BACKLOG BIRDASH_ALERT_ON_INFLUX BIRDASH_ALERT_ON_MISSING BIRDASH_ALERT_ON_RARE_VISITOR \
    BIRDASH_ALERT_SOUND_HIGH_DBFS BIRDASH_ALERT_SOUND_SUSTAINED_MIN; do
    sudo sed -i "/^$key=/d" "$CONF"
done

touch "$MARKER"
echo "[migrate $NAME] done (previous settings in config/local/birdnet.conf.before-$NAME)"
