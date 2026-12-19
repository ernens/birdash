#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# update.sh — Pull latest birdash from origin/main and restart services
#
# Usage:
#   bash scripts/update.sh [--write-status PATH] [--force]
#
# Options:
#   --write-status PATH   Write JSON progress to PATH (for UI polling)
#   --force               Force update even with diverged history
#                         (git reset --hard origin/main)
#
# What it does:
#   1. Handle uncommitted changes (auto-reset package-lock.json)
#   2. git fetch + fast-forward (or --force reset) to origin/main
#   3. npm/pip install if dependencies changed (fatal on failure)
#   4. Run idempotent migrations
#   5. Restart birdash + birdengine with health-check
#   6. Write summary + rollback info for the UI
# ══════════════════════════════════════════════════════════════════════════

set -e

REPO_DIR="${BIRDASH_DIR:-$HOME/birdash}"
BRANCH="${BIRDASH_BRANCH:-main}"
BIRDASH_PORT="${BIRDASH_PORT:-7474}"
LOG_FILE="${REPO_DIR}/config/update.log"

STATUS_FILE=""
FORCE=0
while [ $# -gt 0 ]; do
    case "$1" in
        --write-status) STATUS_FILE="$2"; shift 2 ;;
        --force)        FORCE=1; shift ;;
        *)              shift ;;
    esac
done

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

# write_status STATE STEP DETAIL [extra JSON fields]
# Atomic write so a poller never reads a half-written file. Sets
# TERMINAL_WRITTEN=1 on done/failed so the EXIT trap doesn't clobber it.
TERMINAL_WRITTEN=0
write_status() {
    [ -z "$STATUS_FILE" ] && return 0
    local state="$1" step="$2" detail="$3" extra="${4:-}"
    local tmp="${STATUS_FILE}.$$"
    local esc
    esc=$(printf '%s' "$detail" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' ')
    cat > "$tmp" <<STATUSEOF
{"state":"$state","step":"$step","detail":"$esc"${extra:+,$extra},"updatedAt":"$(date -Iseconds)"}
STATUSEOF
    mv "$tmp" "$STATUS_FILE"
    case "$state" in done|failed) TERMINAL_WRITTEN=1 ;; esac
}

# Safety net: if the script exits without having written a terminal state
# (set -e abort, signal, unexpected failure in a sub-step), write a generic
# failed state so the UI doesn't poll "running" forever.
trap '[ "$TERMINAL_WRITTEN" = "0" ] && write_status failed error "Update script exited unexpectedly — see config/update.log"' EXIT

info() { echo -e "${BLUE}▶${NC} $1"; write_status running "${1%%...*}" "$1"; }
ok()   { echo -e "${GREEN}✓${NC} $1"; }
warn() { echo -e "${YELLOW}⚠${NC} $1"; }
fail() {
    echo -e "${RED}✗${NC} $1" >&2
    # Include previousCommit so the UI can offer rollback
    local extra=""
    [ -n "$OLD_HEAD" ] && extra="\"previousCommit\":\"$OLD_HEAD\",\"previousShort\":\"$(echo "$OLD_HEAD" | cut -c1-7)\""
    write_status failed error "$1" "$extra"
    exit 1
}

if [ ! -d "$REPO_DIR/.git" ]; then
    fail "$REPO_DIR is not a git checkout. Use bootstrap.sh for a fresh install."
fi

cd "$REPO_DIR"

# Redirect all output to log file (tee for both console and file)
mkdir -p "$(dirname "$LOG_FILE")"
exec > >(tee -a "$LOG_FILE") 2>&1
echo ""
echo "════════════════════════════════════════════════════"
echo "  Update started at $(date -Iseconds)"
echo "════════════════════════════════════════════════════"

# ── 0. Pre-flight: passwordless sudo ──────────────────────────────────────
# Migrations 009-011 (Caddy) and the final birdash/birdengine restarts call
# sudo. Without a TTY (the UI launches us in the background) every sudo
# blocks. Bail loudly here rather than letting half the migrations apply.
if ! sudo -n true 2>/dev/null; then
    USER_NAME=$(whoami)
    fail "Passwordless sudo is not configured for $USER_NAME, so this in-app update cannot apply Caddy migrations or restart services. Run on the Pi (one time): echo '$USER_NAME ALL=(ALL) NOPASSWD: ALL' | sudo tee /etc/sudoers.d/010_pi-nopasswd && sudo chmod 0440 /etc/sudoers.d/010_pi-nopasswd"
fi

# ── 1. Handle uncommitted changes in tracked files ───────────────────────
# Versions before 1.56 wrote the user's profiles into these shipped files. Move
# such changes to config/local/, where the server now looks first.
for name in audio_profiles.json detection-profiles.json; do
    if ! git diff --quiet -- "config/$name"; then
        mkdir -p config/local
        [ -f "config/local/$name" ] || cp "config/$name" "config/local/$name"
        git checkout -- "config/$name"
        ok "Kept your changes to $name in config/local/"
    fi
done

if ! git diff --quiet || ! git diff --cached --quiet; then
    dirty=$(git diff --name-only; git diff --cached --name-only)
    if [ "$dirty" = "package-lock.json" ]; then
        warn "Resetting auto-modified package-lock.json"
        git checkout -- package-lock.json
    elif [ "$FORCE" = "1" ]; then
        warn "Force mode: resetting all uncommitted changes"
        git checkout -- .
        git clean -fd --exclude=config/ --exclude=data/ 2>/dev/null || true
    else
        warn "Uncommitted changes in tracked files:"
        git status --short | grep -E '^( M|M |A |D |R )' || true
        echo ""
        fail "Uncommitted changes block the update. Use force-update from the UI or run: git stash"
    fi
fi

# ── 2. Fetch and fast-forward ─────────────────────────────────────────────
info "Fetching origin/$BRANCH..."
git fetch --quiet --tags origin "$BRANCH"

OLD_HEAD=$(git rev-parse HEAD)
NEW_HEAD=$(git rev-parse "origin/$BRANCH")

if [ "$OLD_HEAD" = "$NEW_HEAD" ]; then
    ok "Already up to date ($(git rev-parse --short HEAD))"
    if [ -n "$STATUS_FILE" ]; then
        SHORT=$(git rev-parse --short HEAD)
        write_status done up-to-date "Already on $SHORT" "\"newCommit\":\"$SHORT\""
    fi
    exit 0
fi

info "Updating $(git rev-parse --short HEAD) → $(git rev-parse --short "origin/$BRANCH")..."
git checkout --quiet "$BRANCH" 2>/dev/null || true

# ── 2a. Merge strategy ───────────────────────────────────────────────────
_attempt_merge() {
    local err
    err=$(git merge --ff-only --quiet "origin/$BRANCH" 2>&1) && return 0

    # Handle untracked files that conflict with incoming tracked files.
    local files
    files=$(echo "$err" | sed -n '/would be overwritten by merge/,/Aborting/{/^[[:space:]]/p}' | tr -d '\t')
    if [ -n "$files" ]; then
        while IFS= read -r f; do
            [ -z "$f" ] && continue
            [ ! -e "$f" ] && continue
            if git show "origin/$BRANCH:$f" 2>/dev/null | cmp -s - "$f"; then
                warn "untracked $f matches incoming version — removing"
                rm -f "$f"
            else
                fail "Untracked $f differs from remote version. Remove it manually or use force-update."
            fi
        done <<< "$files"
        git merge --ff-only --quiet "origin/$BRANCH" && return 0
    fi

    # If we get here, ff-only failed (diverged history)
    echo "$err" >&2
    return 1
}

if ! _attempt_merge; then
    if [ "$FORCE" = "1" ]; then
        warn "Fast-forward failed — force-resetting to origin/$BRANCH"
        git reset --hard "origin/$BRANCH"
    else
        fail "Fast-forward failed (diverged history). Use force-update from the UI."
    fi
fi
ok "Pulled $(git rev-list --count "$OLD_HEAD..$NEW_HEAD") commit(s)"

# Capture summary info NOW, while git is healthy. Re-querying after the
# birdash restart has historically failed on the canary (mickey, 1.55.16):
# git rev-parse returned "Needed a single revision" / HEAD reported as
# ambiguous, set -e aborted the script, and the UI was left stuck on
# "running" until the 10-minute stale-timeout. NEW_HEAD is what we just
# fast-forwarded to, so it's the truth — no need to re-derive from HEAD.
NEW_SHORT=$(echo "$NEW_HEAD" | cut -c1-7)
NEW_SUBJECT=$(git log -1 --format=%s "$NEW_HEAD" 2>/dev/null || echo "")

# ── 3. Decide what changed ────────────────────────────────────────────────
CHANGED=$(git diff --name-only "$OLD_HEAD" "$NEW_HEAD")

needs_npm=0
needs_pip=0

while IFS= read -r f; do
    case "$f" in
        package.json|package-lock.json)  needs_npm=1 ;;
        engine/requirements.txt)         needs_pip=1 ;;
    esac
done <<< "$CHANGED"

# ── 4. Install dependencies (FATAL on failure) ───────────────────────────
if [ "$needs_npm" = "1" ]; then
    info "Installing Node dependencies..."
    if ! npm install --omit=dev --silent 2>&1; then
        fail "npm install failed. Dependencies are missing — not restarting services."
    fi
    ok "Node dependencies installed"
fi

if [ "$needs_pip" = "1" ]; then
    info "Syncing Python dependencies..."
    VENV=""
    if [ -f "$REPO_DIR/engine/venv/bin/pip" ]; then
        VENV="$REPO_DIR/engine/venv"
    elif [ -f "$HOME/birdengine/venv/bin/pip" ]; then
        VENV="$HOME/birdengine/venv"
    fi
    if [ -n "$VENV" ] && [ -f "$REPO_DIR/engine/requirements.txt" ]; then
        if ! "$VENV/bin/pip" install -r "$REPO_DIR/engine/requirements.txt" -q 2>&1; then
            fail "pip install failed. Python dependencies are missing — not restarting services."
        fi
        ok "Python dependencies synced"
    else
        warn "Python venv or requirements.txt not found — skipping pip sync"
    fi
fi

# ── 4b. Sync engine *.py to ~/birdengine if that's the runtime path ──────
# Some installs (older layouts, BirdNET-Pi descendants) run the engine out
# of $HOME/birdengine instead of $REPO_DIR/engine. The systemd service
# was set up that way at install time and we don't want to rewrite it on
# update. Just rsync the python files so the new code actually runs.
if [ -d "$HOME/birdengine" ] && [ "$HOME/birdengine" != "$REPO_DIR/engine" ]; then
    if grep -q "$HOME/birdengine/engine.py" /etc/systemd/system/birdengine.service 2>/dev/null \
       || systemctl show birdengine.service -p ExecStart 2>/dev/null | grep -q "$HOME/birdengine/engine.py"; then
        info "Syncing engine files to $HOME/birdengine (legacy runtime path)..."
        # Sync every .py + record.sh under engine/ (excluding tests). Hard-coding
        # the file list bit us in 1.44.0 when engine.py was split into focused
        # modules (audio.py, db.py, models.py, clips.py, birdweather.py,
        # watcher.py): only engine.py was synced, the new imports failed at
        # boot, and birdengine refused to start until the missing modules were
        # copied over by hand. A glob keeps future splits from breaking us
        # again.
        for src in "$REPO_DIR"/engine/*.py "$REPO_DIR"/engine/record.sh; do
            [ -f "$src" ] || continue
            base=$(basename "$src")
            case "$base" in
                test_*.py) continue ;;     # don't ship test files to prod
            esac
            cp -f "$src" "$HOME/birdengine/$base"
            case "$base" in *.sh) chmod +x "$HOME/birdengine/$base" ;; esac
        done
        # Bundled models: YAMNet (4 MB) + real BirdNET FP16 (26 MB).
        # The FP16 dst may exist as a symlink to FP32 from a previous
        # download_birdnet.sh run — replace the symlink with the real
        # file so users selecting "FP16" actually get FP16 inference.
        if [ -d "$REPO_DIR/engine/models" ] && [ -d "$HOME/birdengine/models" ]; then
            for f in yamnet.tflite yamnet_class_map.csv \
                     BirdNET_GLOBAL_6K_V2.4_Model_FP16.tflite; do
                src="$REPO_DIR/engine/models/$f"
                dst="$HOME/birdengine/models/$f"
                if [ ! -f "$src" ]; then continue; fi
                if [ -L "$dst" ] || [ ! -f "$dst" ] || [ "$src" -nt "$dst" ]; then
                    # --remove-destination so we replace symlinks instead of
                    # following them (which would overwrite FP32!).
                    cp --remove-destination -f "$src" "$dst"
                fi
            done
        fi
        ok "Engine files synced to $HOME/birdengine"
    fi
fi

# ── 5. Run migrations ────────────────────────────────────────────────────
if [ -d "scripts/migrations" ]; then
    info "Running migrations..."
    migration_failed=0
    for m in scripts/migrations/[0-9][0-9][0-9]-*.sh; do
        [ -f "$m" ] || continue
        if ! bash "$m"; then
            warn "migration $(basename "$m") failed"
            migration_failed=1
        fi
    done
    if [ "$migration_failed" = "1" ]; then
        warn "One or more migrations failed — services will still restart"
    fi
fi

# ── 6. Restart services with health-check ─────────────────────────────────
info "Restarting birdash..."
sudo systemctl restart birdash

# Health-check: wait up to 15s for /api/health to respond
birdash_healthy=0
for i in $(seq 1 15); do
    sleep 1
    if curl -sf "http://127.0.0.1:${BIRDASH_PORT}/api/health" >/dev/null 2>&1; then
        birdash_healthy=1
        break
    fi
done

if [ "$birdash_healthy" = "1" ]; then
    ok "birdash active and healthy"
else
    # Check if at least systemd says it's running
    if systemctl is-active --quiet birdash; then
        warn "birdash is active but /api/health did not respond in 15s"
    else
        fail "birdash failed to start — check: sudo journalctl -u birdash -n 30"
    fi
fi

info "Restarting birdengine..."
sudo systemctl restart birdengine
sleep 3
if systemctl is-active --quiet birdengine; then
    ok "birdengine active"
else
    fail "birdengine failed to start — check: sudo journalctl -u birdengine -n 30"
fi

# ── 7. Anonymous update ping (best-effort, background) ────────────────────
_ping_update() {
    local version hardware os_name country
    version=$(grep -o '"version": *"[^"]*"' "$REPO_DIR/package.json" 2>/dev/null | grep -o '[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*' || echo "unknown")
    hardware=$(cat /proc/device-tree/model 2>/dev/null | tr -d '\0' || echo "unknown")
    os_name=$(grep -oP 'PRETTY_NAME="\K[^"]+' /etc/os-release 2>/dev/null || echo "unknown")
    country=$(curl -s -m 3 https://ipapi.co/country_name/ 2>/dev/null || echo "unknown")
    curl -s -m 5 -X POST "https://ujuaoogpthdlyvyphgpc.supabase.co/rest/v1/pings" \
        -H "apikey: sb_publishable_aM2y1SE0B42oXD05wuGmJQ_FsqmzSHa" \
        -H "Authorization: Bearer sb_publishable_aM2y1SE0B42oXD05wuGmJQ_FsqmzSHa" \
        -H "Content-Type: application/json" \
        -H "Prefer: return=minimal" \
        -d "{\"event\":\"update\",\"version\":\"$version\",\"hardware\":\"$hardware\",\"os\":\"$os_name\",\"country\":\"$country\"}" \
        >/dev/null 2>&1 || true
}
_ping_update &

# ── 8. Summary ────────────────────────────────────────────────────────────
echo ""
echo "Updated to ${NEW_SHORT}: ${NEW_SUBJECT}"
echo "Changed files:"
echo "$CHANGED" | sed 's/^/  /'

if [ -n "$STATUS_FILE" ]; then
    OLD_SHORT=$(echo "$OLD_HEAD" | cut -c1-7)
    NEW_SUBJECT_ESC=$(printf '%s' "$NEW_SUBJECT" | sed 's/\\/\\\\/g; s/"/\\"/g')
    write_status done complete "Updated to $NEW_SHORT" \
        "\"newCommit\":\"$NEW_SHORT\",\"subject\":\"$NEW_SUBJECT_ESC\",\"previousCommit\":\"$OLD_HEAD\",\"previousShort\":\"$OLD_SHORT\""
fi
