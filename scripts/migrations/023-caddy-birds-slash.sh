#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 023-caddy-birds-slash
#
# http://<pi>/birds (no slash at the end) served the dashboard page, but the
# browser then looked for its scripts and styles at the root of the site
# (/js/…, /css/…) instead of /birds/js/…: a broken page, without header,
# with "Vue is not defined". A redirect to /birds/ puts the browser in the
# right folder.
#
# Idempotent: detects the redirect.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="023-caddy-birds-slash"
CADDYFILE="/etc/caddy/Caddyfile"

if [ ! -f "$CADDYFILE" ]; then
    echo "[migrate $NAME] $CADDYFILE not found — skipping"
    exit 0
fi

if grep -qE "redir /birds /birds/( |$)" "$CADDYFILE"; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

sudo cp "$CADDYFILE" "$CADDYFILE.before-$NAME"

# One redirect in front of each @birds catch-all, with its indentation.
sudo python3 - "$CADDYFILE" <<'PYEOF'
import sys, re
path = sys.argv[1]
with open(path) as f: txt = f.read()
txt2 = re.sub(r'(?m)^([ \t]*)(@birds path /birds /birds/\*)',
              r'\1# /birds without its slash: scripts and styles would be looked for at the root\n\1redir /birds /birds/ permanent\n\1\2', txt)
if txt == txt2:
    raise SystemExit("could not locate @birds anchor — aborting")
with open(path, 'w') as f: f.write(txt2)
PYEOF

if sudo caddy validate --config "$CADDYFILE" 2>&1 | grep -q "Valid"; then
    sudo systemctl reload caddy
    echo "[migrate $NAME] /birds now redirects to /birds/ + reloaded Caddy"
else
    sudo cp "$CADDYFILE.before-$NAME" "$CADDYFILE"
    echo "[migrate $NAME] validation failed — reverted"
    exit 1
fi
