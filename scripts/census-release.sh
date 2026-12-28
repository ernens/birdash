#!/usr/bin/env bash
# The files that count the stations (server/lib/station-count.js): one for each
# month, attached to the release « census ». Run by the maintainer, with gh.
#   scripts/census-release.sh 2026-12 37      37 months from December 2026
# Files that are already there are left alone: replacing one would set its count
# back to zero.
set -euo pipefail
REPO=ernens/birdash
first=${1:?first month, as 2026-12}; months=${2:?how many months}
[[ $first =~ ^[0-9]{4}-(0[1-9]|1[0-2])$ && $months =~ ^[0-9]{1,3}$ ]] || { echo "usage: $0 YYYY-MM months" >&2; exit 1; }
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT

gh release view census --repo "$REPO" >/dev/null 2>&1 || gh release create census --repo "$REPO" --target main --prerelease --latest=false \
  --title "Counting the stations" --notes "Not a version. One small file for each month: a station whose owner agreed downloads that of the month, once. The number of downloads is the number of stations counted. Nothing about a station is sent."
have=$(gh release view census --repo "$REPO" --json assets -q '.assets[].name')

files=()
for ((i = 0; i < months; i++)); do
  m=$(date -u -d "$first-01 +$i month" +%Y-%m)
  grep -qx "$m.txt" <<<"$have" && continue
  echo "Thank you. One download is one BirdStation in $m." > "$dir/$m.txt"
  files+=("$dir/$m.txt")
done
((${#files[@]})) && gh release upload census "${files[@]}" --repo "$REPO"
echo "${#files[@]} files added"
