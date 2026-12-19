#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 015-terminal-sign-in
#
# The web terminal is a shell on the Pi, with passwordless sudo. It answered
# anyone on the network, whatever AUTH_MODE said, because Caddy sent
# /birds/terminal/* straight to ttyd.
#
# Caddy now asks the dashboard first (forward_auth → /api/auth/terminal),
# which only accepts a signed-in session.
#
# Idempotent: detects the forward_auth line.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="015-terminal-sign-in"
CADDYFILE="/etc/caddy/Caddyfile"

if [ ! -f "$CADDYFILE" ]; then
    echo "[migrate $NAME] $CADDYFILE not found — skipping"
    exit 0
fi

if grep -q "uri /api/auth/terminal" "$CADDYFILE"; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

if ! grep -q "handle /birds/terminal/\*" "$CADDYFILE"; then
    echo "[migrate $NAME] no terminal route — already applied"
    exit 0
fi

sudo cp "$CADDYFILE" "$CADDYFILE.before-$NAME"

sudo python3 - "$CADDYFILE" <<'PYEOF'
import re, sys
path = sys.argv[1]
with open(path) as f: txt = f.read()
txt2 = re.sub(
    r'(?m)^([ \t]*)handle /birds/terminal/\* \{\n([ \t]*)',
    lambda m: f"{m[0]}forward_auth localhost:7474 {{\n{m[2]}{m[2][len(m[1]):]}uri /api/auth/terminal\n{m[2]}}}\n{m[2]}",
    txt)
if txt == txt2:
    raise SystemExit("could not locate the terminal route — aborting")
with open(path, 'w') as f: f.write(txt2)
PYEOF

if sudo caddy validate --config "$CADDYFILE" --adapter caddyfile 2>&1 | grep -q "Valid"; then
    # restart, not reload: Caddy 2.6.2 panics on reload with a local CA (see 011)
    sudo systemctl restart caddy
    echo "[migrate $NAME] terminal now requires a signed-in session"
else
    sudo cp "$CADDYFILE.before-$NAME" "$CADDYFILE"
    echo "[migrate $NAME] validation failed — reverted"
    exit 1
fi
