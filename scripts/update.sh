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
#   1. Refuse while a backup runs or without enough room
#   2. Copy the databases (scripts/snapshot.js)
#   3. git fetch + fast-forward (or --force reset) to origin/main
#   4. npm/pip install if dependencies changed
#   5. Run idempotent migrations
#   6. Restart birdash + birdengine and watch them come up
#   7. Write summary + rollback info for the UI
#
# If 4 or 6 fails, the former version is put back and started again. The
# databases are left alone: a new version only adds to them, and the copy made
# in 2 stays for the rare case where that is not enough (Settings > Backup).
# This file runs in the version installed BEFORE the update.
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

# shellcheck source=update-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/update-lib.sh"

OLD_HEAD=""; MOVED=0; RESTARTED=0; GOING_BACK=0; needs_npm=0; needs_pip=0

previous() { [ -n "$OLD_HEAD" ] && printf ',"previousCommit":"%s","previousShort":"%s"' "$OLD_HEAD" "$(echo "$OLD_HEAD" | cut -c1-7)"; }

# fail CODE MESSAGE — nothing was changed yet. CODE: update_err_<code> in the pages.
fail() {
    echo -e "${RED}✗${NC} $2" >&2
    write_status failed error "$2" "\"code\":\"$1\""
    exit 1
}

# go_back CODE MESSAGE — the new version does not work: the former one returns.
go_back() {
    set +e
    GOING_BACK=1
    echo -e "${RED}✗${NC} $2" >&2
    info "Going back to $(echo "$OLD_HEAD" | cut -c1-7)..."
    local returned=true
    git reset -q --hard "$OLD_HEAD" || returned=false
    if [ -d node_modules.before ]; then rm -rf node_modules; mv node_modules.before node_modules || returned=false; fi
    if [ "$needs_pip" = 1 ]; then sync_pip || warn "The former Python dependencies could not be put back"; fi
    sync_legacy_engine
    if [ "$RESTARTED" = 1 ]; then
        restart_site; [ $? = 1 ] && returned=false
        [ "$ENGINE_WAS_ON" = 1 ] && { restart_engine || returned=false; }
    fi
    [ "$returned" = true ] && ok "Back on $(git rev-parse --short HEAD), as before" || warn "The former version did not start either"
    write_status failed error "$2" "\"code\":\"$1\",\"returned\":$returned$(previous)"
    exit 1
}

# The script stopped where nobody expected it: never leave the page waiting, nor
# half a version in place.
on_exit() {
    [ "$TERMINAL_WRITTEN" = 1 ] && return
    if [ "$MOVED" = 1 ] && [ "$GOING_BACK" = 0 ]; then go_back unexpected "The update stopped unexpectedly — see config/update.log"; fi
    write_status failed error "The update stopped unexpectedly — see config/update.log" '"code":"unexpected"'
}
trap on_exit EXIT

if [ ! -d "$REPO_DIR/.git" ]; then
    fail unexpected "$REPO_DIR is not a git checkout. Use bootstrap.sh for a fresh install."
fi

cd "$REPO_DIR"

open_log "Update started"

# ── 0. Pre-flight: passwordless sudo ──────────────────────────────────────
# Migrations 009-011 (Caddy) and the final birdash/birdengine restarts call
# sudo. Without a TTY (the UI launches us in the background) every sudo
# blocks. Bail loudly here rather than letting half the migrations apply.
if ! sudo -n true 2>/dev/null; then
    USER_NAME=$(whoami)
    fail sudo "Passwordless sudo is not configured for $USER_NAME, so this in-app update cannot apply Caddy migrations or restart services. Run on the Pi (one time): echo '$USER_NAME ALL=(ALL) NOPASSWD: ALL' | sudo tee /etc/sudoers.d/010_pi-nopasswd && sudo chmod 0440 /etc/sudoers.d/010_pi-nopasswd"
fi

# ── 1. Handle uncommitted changes in tracked files ───────────────────────
# Versions before 1.56 wrote the user's profiles into these shipped files. Move
# such changes to config/local/, where the server now looks first.
for name in detection-profiles.json; do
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
        fail dirty "Uncommitted changes block the update. Use force-update from the UI or run: git stash"
    fi
fi

# ── 2. Fetch and fast-forward ─────────────────────────────────────────────
info "Fetching origin/$BRANCH..."
git fetch --quiet --tags origin "$BRANCH" || fail network "GitHub cannot be reached"

OLD_HEAD=$(git rev-parse HEAD)
NEW_HEAD=$(git rev-parse "origin/$BRANCH")

if [ "$OLD_HEAD" = "$NEW_HEAD" ]; then
    ok "Already up to date ($(git rev-parse --short HEAD))"
    SHORT=$(git rev-parse --short HEAD)
    write_status done up-to-date "Already on $SHORT" "\"newCommit\":\"$SHORT\""
    exit 0
fi

# ── 2a. A way back, before anything moves ─────────────────────────────────
info "Saving the databases..."
snap=0; node "$REPO_DIR/scripts/snapshot.js" "$(node -p 'require("./package.json").version')" || snap=$?
case $snap in
    0) ;;
    3) fail no_space "Not enough room to update safely" ;;
    4) fail backup "A backup or a restore is running" ;;
    *) warn "The databases could not be copied — the update goes on without that copy" ;;
esac
ENGINE_WAS_ON=0; systemctl is-active --quiet birdengine && ENGINE_WAS_ON=1

info "Updating $(git rev-parse --short HEAD) → $(git rev-parse --short "origin/$BRANCH")..."
git checkout --quiet "$BRANCH" 2>/dev/null || true

# ── 2b. Merge strategy ───────────────────────────────────────────────────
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
                fail dirty "Untracked $f differs from remote version. Remove it manually or use force-update."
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
        fail diverged "Fast-forward failed (diverged history). Use force-update from the UI."
    fi
fi
MOVED=1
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

while IFS= read -r f; do
    case "$f" in
        package.json|package-lock.json)  needs_npm=1 ;;
        engine/requirements.txt)         needs_pip=1 ;;
    esac
done <<< "$CHANGED"

# ── 4. Install dependencies ──────────────────────────────────────────────
if [ "$needs_npm" = "1" ]; then
    info "Installing Node dependencies..."
    # Links, not copies: npm replaces files, it does not write into them.
    rm -rf node_modules.before
    [ -d node_modules ] && ! cp -al node_modules node_modules.before 2>/dev/null && rm -rf node_modules.before
    npm install --omit=dev --silent || go_back npm "npm install failed"
    ok "Node dependencies installed"
fi
if [ "$needs_pip" = "1" ]; then
    info "Syncing Python dependencies..."
    sync_pip || go_back pip "pip install failed"
    ok "Python dependencies synced"
fi

# ── 4b. Engine files, where it runs elsewhere ─────────────────────────────
sync_legacy_engine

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

# ── 6. Restart, and see them come up ──────────────────────────────────────
RESTARTED=1
site=0; restart_site || site=$?
case $site in
    1) go_back site "birdash does not start with this version — see: sudo journalctl -u birdash" ;;
    2) warn "birdash is active but slow to answer" ;;
esac
if [ "$ENGINE_WAS_ON" = 1 ]; then
    restart_engine || go_back engine "birdengine does not start with this version — see: sudo journalctl -u birdengine"
else
    warn "birdengine was stopped before the update and stays so"
fi
rm -rf node_modules.before

# ── 7. Summary ────────────────────────────────────────────────────────────
echo ""
echo "Updated to ${NEW_SHORT}: ${NEW_SUBJECT}"
echo "Changed files:"
echo "$CHANGED" | sed 's/^/  /'

NEW_SUBJECT_ESC=$(printf '%s' "$NEW_SUBJECT" | sed 's/\\/\\\\/g; s/"/\\"/g')
write_status done complete "Updated to $NEW_SHORT" \
    "\"newCommit\":\"$NEW_SHORT\",\"subject\":\"$NEW_SUBJECT_ESC\"$(previous)"
