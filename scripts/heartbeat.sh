#!/usr/bin/env bash
# Write a session's heartbeat into <run>/sessions/<role>.json for runs without the
# atedgi-flow mod. Keeps every other field the role owns (head_sha, review, qa, ...)
# and replaces the file atomically, so a reader never sees half a file.
#
# Usage: heartbeat.sh <run dir> <planner|implementer|tester> <busy|idle> [doing]
set -euo pipefail

usage() {
  echo "usage: heartbeat.sh <run dir> <planner|implementer|tester> <busy|idle> [doing]" >&2
  exit 2
}

[[ $# -ge 3 && $# -le 4 ]] || usage
run_dir=$1
role=$2
state=$3
doing=${4:-}

case "$role" in planner | implementer | tester) ;; *) usage ;; esac
case "$state" in busy) busy=true ;; idle) busy=false ;; *) usage ;; esac
[[ -f "$run_dir/STATE.json" ]] || {
  echo "heartbeat.sh: $run_dir/STATE.json not found" >&2
  exit 1
}

mkdir -p "$run_dir/sessions"
file="$run_dir/sessions/$role.json"
tmp=$(mktemp "$run_dir/sessions/.$role.json.XXXXXX")
trap 'rm -f "$tmp"' EXIT

current='{}'
if [[ -s "$file" ]] && jq -e 'type == "object"' "$file" >/dev/null 2>&1; then
  current=$(cat "$file")
fi

jq --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson busy "$busy" --arg doing "$doing" \
  '. + {at: $at, busy: $busy} + (if $doing == "" then {} else {doing: $doing} end)' \
  <<<"$current" >"$tmp"
mv -f "$tmp" "$file"
trap - EXIT
