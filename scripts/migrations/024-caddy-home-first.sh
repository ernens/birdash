#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 024-caddy-home-first
#
# The home page (overview.html) is where one arrives. Some Caddyfiles name
# today.html themselves, for the root of the site and for an unknown address:
# they are pointed to /birds/ (index.html decides) and to the home page. The
# redirect of the root is no longer permanent, which browsers never forget.
#
# Idempotent: a Caddyfile that does not name today.html is left alone.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="024-caddy-home-first"
CADDYFILE="/etc/caddy/Caddyfile"

if [ ! -f "$CADDYFILE" ]; then
    echo "[migrate $NAME] $CADDYFILE not found — skipping"
    exit 0
fi

if ! grep -qE "^[[:space:]]*(redir / /birds/today\.html|try_files \{path\} /today\.html)" "$CADDYFILE"; then
    echo "[migrate $NAME] nothing to change"
    exit 0
fi

sudo cp "$CADDYFILE" "$CADDYFILE.before-$NAME"
sudo sed -i -E \
    -e 's#^([[:space:]]*)redir / /birds/today\.html( permanent)?[[:space:]]*$#\1redir / /birds/#' \
    -e 's#^([[:space:]]*)try_files \{path\} /today\.html[[:space:]]*$#\1try_files {path} /overview.html#' \
    "$CADDYFILE"

if sudo caddy validate --config "$CADDYFILE" --adapter caddyfile 2>&1 | grep -q "Valid"; then
    sudo systemctl reload caddy
    echo "[migrate $NAME] the site opens on the home page + reloaded Caddy"
else
    sudo cp "$CADDYFILE.before-$NAME" "$CADDYFILE"
    echo "[migrate $NAME] validation failed — reverted"
    exit 1
fi
