#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# 025-caddy-private-audio
#
# Caddy serves the recordings itself, straight from ~/BirdSongs/Extracted. Two
# faults:
#   - it served the whole folder. On a station that comes from BirdNET-Pi, this
#     folder has a link to the program, and the whole database could be
#     downloaded from /birds/audio/scripts/birds.db, without signing in;
#   - it never asked who was listening: in protected mode, the recordings
#     stayed open to the whole network.
# Only By_Date/ (the clips) and Trial/ (those of a model on trial) are served
# from now on, once /api/auth/audio has agreed.
#
# The redirect from http to https, when it is on, is no longer permanent:
# browsers never forget a permanent one, even once it has been switched off.
#
# Idempotent: detects /api/auth/audio.
# ══════════════════════════════════════════════════════════════════════════

set -e

NAME="025-caddy-private-audio"
CADDYFILE="/etc/caddy/Caddyfile"

if [ ! -f "$CADDYFILE" ]; then
    echo "[migrate $NAME] $CADDYFILE not found — skipping"
    exit 0
fi

if grep -q "/api/auth/audio" "$CADDYFILE"; then
    echo "[migrate $NAME] already applied"
    exit 0
fi

if ! grep -qE "handle /birds/audio/\* \{" "$CADDYFILE"; then
    echo "[migrate $NAME] no block for the recordings in $CADDYFILE — skipping"
    exit 0
fi

sudo cp "$CADDYFILE" "$CADDYFILE.before-$NAME"

sudo python3 - "$CADDYFILE" <<'PYEOF'
import re, sys
path = sys.argv[1]
with open(path) as f: txt = f.read()

def block(m):
    i, unit = m['i'], (re.match(r'[ \t]+', m['body'].split('\n')[0][len(m['i']):]) or ['\t'])[0]
    root = re.search(r'root \* (\S+)', m['body'])
    if not root:
        raise SystemExit('could not read the folder of the recordings — aborting')
    out = [
        '# The recordings, and nothing else of that folder. Birdash says who may listen.',
        '@clips path /birds/audio/By_Date/* /birds/audio/Trial/*',
        'handle @clips {',
        unit + 'forward_auth localhost:7474 {',
        unit * 2 + 'uri /api/auth/audio',
        unit + '}',
        unit + 'uri strip_prefix /birds/audio',
        unit + 'root * ' + root[1],
        unit + 'file_server',
        '}',
        'handle /birds/audio/* {',
        unit + 'respond 404',
        '}',
    ]
    return '\n'.join(i + l for l in out)

txt, n = re.subn(r'(?m)^(?P<i>[ \t]*)handle /birds/audio/\* \{\n(?P<body>(?:(?!(?P=i)\}).*\n)*?)(?P=i)\}', block, txt)
if not n:
    raise SystemExit('could not locate the block of the recordings — aborting')
txt = re.sub(r'redir https://\{host\}\{uri\} permanent', 'redir https://{host}{uri}', txt)
with open(path, 'w') as f: f.write(txt)
PYEOF

if sudo caddy validate --config "$CADDYFILE" --adapter caddyfile 2>&1 | grep -q "Valid"; then
    # restart, not reload: Caddy 2.6 may stop on a reload that touches its certificates.
    sudo systemctl restart caddy
    echo "[migrate $NAME] only the recordings are served, and Birdash says to whom + restarted Caddy"
else
    sudo cp "$CADDYFILE.before-$NAME" "$CADDYFILE"
    echo "[migrate $NAME] validation failed — reverted"
    exit 1
fi
