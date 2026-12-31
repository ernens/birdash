#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# rollback.sh — Revert birdash to a specific commit and restart services
#
# Usage:
#   bash scripts/rollback.sh <commit-sha> [--write-status PATH]
#
# Called by POST /api/rollback-update when the user clicks "Roll back" after a
# regretted update. The databases are left alone.
# ══════════════════════════════════════════════════════════════════════════

set -e

REPO_DIR="${BIRDASH_DIR:-$HOME/birdash}"
BIRDASH_PORT="${BIRDASH_PORT:-7474}"
TARGET_COMMIT="${1:-}"
LOG_FILE="${REPO_DIR}/config/update.log"

if [ -z "$TARGET_COMMIT" ]; then
    echo "Usage: rollback.sh <commit-sha> [--write-status PATH]" >&2
    exit 1
fi

STATUS_FILE=""
shift || true
while [ $# -gt 0 ]; do
    case "$1" in
        --write-status) STATUS_FILE="$2"; shift 2 ;;
        *) shift ;;
    esac
done

# Read whole before git changes the files.
# shellcheck source=update-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/update-lib.sh"

fail() { echo -e "${RED}✗${NC} $2" >&2; write_status failed error "$2" "\"code\":\"$1\""; exit 1; }
trap '[ "$TERMINAL_WRITTEN" = 0 ] && write_status failed error "Going back stopped unexpectedly — see config/update.log" "\"code\":\"unexpected\""' EXIT

cd "$REPO_DIR"
open_log "Rollback to $TARGET_COMMIT started"

git cat-file -e "$TARGET_COMMIT" 2>/dev/null || fail unexpected "Commit $TARGET_COMMIT not found locally."

info "Rolling back to $(echo "$TARGET_COMMIT" | cut -c1-7)..."
pip_before=$(cksum < engine/requirements.txt 2>/dev/null || true)
git reset -q --hard "$TARGET_COMMIT"
# Now, before any restart: git has been seen to answer nonsense right after one.
NEW_SHORT=$(git rev-parse --short HEAD)
ok "Git reset to $NEW_SHORT"

info "Installing Node dependencies..."
npm install --omit=dev --silent || warn "npm install failed — going on with the modules in place"
if [ "$pip_before" != "$(cksum < engine/requirements.txt 2>/dev/null || true)" ]; then
    info "Syncing Python dependencies..."
    sync_pip || warn "pip install failed — going on with the packages in place"
fi
sync_legacy_engine

site=0; restart_site || site=$?
[ "$site" = 1 ] && fail site "birdash does not start after going back — see: sudo journalctl -u birdash"
restart_engine || warn "birdengine does not start: $(systemctl is-active birdengine || true)"

ok "Rollback complete — now on $NEW_SHORT"
write_status done complete "Rolled back to $NEW_SHORT" "\"newCommit\":\"$NEW_SHORT\""
