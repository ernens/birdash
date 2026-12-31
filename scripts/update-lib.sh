# shellcheck shell=bash
# Shared by update.sh and rollback.sh: progress for the page, dependencies,
# services, and a check that says whether the station really came up.

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; BLUE='\033[0;34m'; NC='\033[0m'

# write_status STATE STEP DETAIL [extra JSON fields]
# Atomic, so that the page never reads half a file. TERMINAL_WRITTEN=1 once the
# last word is said, so that the EXIT trap does not contradict it.
TERMINAL_WRITTEN=0
write_status() {
    case "$1" in done|failed) TERMINAL_WRITTEN=1 ;; esac
    [ -z "$STATUS_FILE" ] && return 0
    local state="$1" step="$2" detail="$3" extra="${4:-}" tmp="${STATUS_FILE}.$$" esc
    esc=$(printf '%s' "$detail" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' ')
    cat > "$tmp" <<STATUSEOF
{"state":"$state","step":"$step","detail":"$esc"${extra:+,$extra},"updatedAt":"$(date -Iseconds)"}
STATUSEOF
    mv "$tmp" "$STATUS_FILE"
}
info() { echo -e "${BLUE}▶${NC} $1"; write_status running "${1%%...*}" "$1"; }
ok()   { echo -e "${GREEN}✓${NC} $1"; }
warn() { echo -e "${YELLOW}⚠${NC} $1"; }

open_log() {
    mkdir -p "$(dirname "$LOG_FILE")"
    exec > >(tee -a "$LOG_FILE") 2>&1
    echo ""
    echo "════════════════════════════════════════════════════"
    echo "  $1 at $(date -Iseconds)"
    echo "════════════════════════════════════════════════════"
}

# ── Dependencies ──────────────────────────────────────────────────────────
sync_pip() {
    local venv=""
    if [ -f "$REPO_DIR/engine/venv/bin/pip" ]; then venv="$REPO_DIR/engine/venv"
    elif [ -f "$HOME/birdengine/venv/bin/pip" ]; then venv="$HOME/birdengine/venv"; fi
    if [ -z "$venv" ] || [ ! -f "$REPO_DIR/engine/requirements.txt" ]; then
        warn "Python venv or requirements.txt not found — skipping pip sync"
        return 0
    fi
    "$venv/bin/pip" install -r "$REPO_DIR/engine/requirements.txt" -q
}

# Some installs (older layouts, BirdNET-Pi descendants) run the engine out of
# $HOME/birdengine instead of $REPO_DIR/engine: the files are copied there.
sync_legacy_engine() {
    [ -d "$HOME/birdengine" ] && [ "$HOME/birdengine" != "$REPO_DIR/engine" ] || return 0
    grep -q "$HOME/birdengine/engine.py" /etc/systemd/system/birdengine.service 2>/dev/null \
        || systemctl show birdengine.service -p ExecStart 2>/dev/null | grep -q "$HOME/birdengine/engine.py" || return 0
    info "Syncing engine files to $HOME/birdengine (legacy runtime path)..."
    # Every .py + record.sh except the tests. A fixed list broke stations in
    # 1.44.0, when engine.py was split into modules.
    local src base f dst
    for src in "$REPO_DIR"/engine/*.py "$REPO_DIR"/engine/record.sh; do
        [ -f "$src" ] || continue
        base=$(basename "$src")
        case "$base" in test_*.py) continue ;; esac
        cp -f "$src" "$HOME/birdengine/$base"
        case "$base" in *.sh) chmod +x "$HOME/birdengine/$base" ;; esac
    done
    # Models of the repository. The FP16 one may be a link to FP32 left by an old
    # download_birdnet.sh: replaced, never written through (that would hit FP32).
    if [ -d "$REPO_DIR/engine/models" ] && [ -d "$HOME/birdengine/models" ]; then
        for f in yamnet.tflite yamnet_class_map.csv BirdNET_GLOBAL_6K_V2.4_Model_FP16.tflite; do
            src="$REPO_DIR/engine/models/$f"; dst="$HOME/birdengine/models/$f"
            [ -f "$src" ] || continue
            if [ -L "$dst" ] || [ ! -f "$dst" ] || [ "$src" -nt "$dst" ]; then cp --remove-destination -f "$src" "$dst"; fi
        done
    fi
    ok "Engine files synced to $HOME/birdengine"
}

# ── Services ──────────────────────────────────────────────────────────────
restarts() { local n; n=$(systemctl show "$1" -p NRestarts --value 2>/dev/null); echo "${n:-0}"; }

# Restarts the site. 0: it answers · 2: it runs, slow to answer · 1: it does not start.
# A small Pi may take a minute to build an index: slow is not broken.
restart_site() {
    info "Restarting birdash..."
    sudo systemctl restart birdash || true
    local first now i
    first=$(restarts birdash)
    for ((i = 0; i < ${BIRDASH_HEALTH_WAIT:-60}; i++)); do
        sleep 1
        curl -sf "http://127.0.0.1:${BIRDASH_PORT}/api/health" >/dev/null 2>&1 && { ok "birdash active and healthy"; return 0; }
        # The rescue page: this version runs, the database is what is wrong.
        curl -s "http://127.0.0.1:${BIRDASH_PORT}/api/health" 2>/dev/null | grep -q '"rescue"' && { warn "birdash runs, but its database cannot be opened"; return 0; }
        now=$(restarts birdash)
        [ $((now - first)) -ge 2 ] && return 1
        case "$(systemctl is-active birdash 2>/dev/null)" in failed|inactive) return 1 ;; esac
    done
    [ "$(restarts birdash)" = "$first" ] && systemctl is-active --quiet birdash && return 2
    return 1
}

# Restarts the engine and watches it for a while: a missing module shows after a few seconds.
restart_engine() {
    info "Restarting birdengine..."
    sudo systemctl restart birdengine || true
    local first i
    first=$(restarts birdengine)
    for ((i = 0; i < ${BIRDASH_ENGINE_WATCH:-20}; i += 2)); do
        sleep 2
        [ "$(restarts birdengine)" = "$first" ] && systemctl is-active --quiet birdengine || return 1
    done
    ok "birdengine active"
    # Optional worker: it would keep running the former code.
    if systemctl is-active --quiet birdengine-stability; then
        sudo systemctl restart birdengine-stability && ok "birdengine-stability restarted" || warn "birdengine-stability did not restart"
    fi
    return 0
}
