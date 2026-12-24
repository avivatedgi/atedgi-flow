#!/usr/bin/env bash
# Publish QA screenshots so a PR comment can show them inline.
#
# GitHub has no API for attaching images to a comment (the user-attachments
# upload needs a browser session), so the PNG files are committed to a
# screenshot branch through the Git Data API instead. The branch holds only
# screenshots, never the change's code, and is never merged or opened as a PR.
#
# A public repository makes the images public, and anything published stays in
# the history. The script refuses there unless --allow-public is given.
#
# Usage:
#   publish-screenshots.sh --pr <number> --dir <screenshots dir> [--round <n>] [--branch <name>] [--allow-public] [--dry-run]
#
# Publishes every *.png directly under --dir to
#   branch: atedgi-flow-screenshots-pr<number>, unless --branch names another
#   path:   qa-screenshots/pr<number>/round-<n>/<file>
# Each call adds one commit on top of the branch, so later rounds keep earlier
# images working. Prints one line per file: "<file name><TAB><image URL>". The
# URL is pinned to the commit, so it keeps showing this round's image.
#
# --dry-run prints the branch, paths and file sizes without calling GitHub.

set -euo pipefail

usage() {
  awk 'NR > 1 && !/^#/ { exit } NR > 1' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

pr="" dir="" round="1" branch="" allow_public=false dry_run=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pr) pr="${2:-}"; shift 2 ;;
    --dir) dir="${2:-}"; shift 2 ;;
    --round) round="${2:-}"; shift 2 ;;
    --branch) branch="${2:-}"; shift 2 ;;
    --allow-public) allow_public=true; shift ;;
    --dry-run) dry_run=true; shift ;;
    -h|--help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

[[ "$pr" =~ ^[0-9]+$ ]] || { echo "--pr must be a PR number" >&2; exit 2; }
[[ "$round" =~ ^[0-9]+$ ]] || { echo "--round must be a number" >&2; exit 2; }
[[ -d "$dir" ]] || { echo "--dir is not a directory: $dir" >&2; exit 2; }

shopt -s nullglob
files=("$dir"/*.png)
shopt -u nullglob
[[ ${#files[@]} -gt 0 ]] || { echo "no .png files in $dir" >&2; exit 1; }

# Names go into URLs and Markdown, so keep them to a safe character set.
for f in "${files[@]}"; do
  name="$(basename "$f")"
  [[ "$name" =~ ^[A-Za-z0-9._-]+\.png$ ]] || {
    echo "rename $name: use only letters, digits, '.', '_' and '-'" >&2
    exit 1
  }
  # GitHub rejects blobs over 100 MB; a screenshot that large is a mistake.
  size=$(wc -c <"$f" | tr -d ' ')
  (( size <= 10 * 1024 * 1024 )) || { echo "$name is over 10 MB; crop or resize it" >&2; exit 1; }
done

branch="${branch:-atedgi-flow-screenshots-pr${pr}}"
[[ "$branch" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || { echo "--branch has unsupported characters: $branch" >&2; exit 2; }
prefix="qa-screenshots/pr${pr}/round-${round}"

if $dry_run; then
  echo "branch: $branch"
  for f in "${files[@]}"; do
    printf '%s\t%s (%s bytes)\n' "$(basename "$f")" "$prefix/$(basename "$f")" "$(wc -c <"$f" | tr -d ' ')"
  done
  exit 0
fi

repo="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
visibility="$(gh repo view --json visibility -q .visibility)"
if [[ "$visibility" == PUBLIC ]] && ! $allow_public; then
  echo "$repo is public: these images would be public for good. Ask the engineer, then pass --allow-public." >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Parent commit and tree, when the branch already exists.
parent="" base_tree=""
if parent="$(gh api "repos/$repo/git/ref/heads/$branch" -q .object.sha 2>/dev/null)"; then
  base_tree="$(gh api "repos/$repo/git/commits/$parent" -q .tree.sha)"
else
  parent=""
fi

# One blob per file, then a tree entry for it.
entries="$work/entries.json"
echo '[]' >"$entries"
for f in "${files[@]}"; do
  name="$(basename "$f")"
  base64 <"$f" | tr -d '\n' >"$work/content.b64"
  jq -n --rawfile content "$work/content.b64" '{content: $content, encoding: "base64"}' >"$work/blob.json"
  sha="$(gh api "repos/$repo/git/blobs" --input "$work/blob.json" -q .sha)"
  jq --arg path "$prefix/$name" --arg sha "$sha" \
    '. + [{path: $path, mode: "100644", type: "blob", sha: $sha}]' "$entries" >"$work/entries.next"
  mv "$work/entries.next" "$entries"
done

jq -n --slurpfile tree "$entries" --arg base "$base_tree" \
  '{tree: $tree[0]} + (if $base == "" then {} else {base_tree: $base} end)' >"$work/tree.json"
tree="$(gh api "repos/$repo/git/trees" --input "$work/tree.json" -q .sha)"

jq -n --arg tree "$tree" --arg parent "$parent" --arg msg "QA screenshots for PR #$pr, round $round" \
  '{message: $msg, tree: $tree, parents: (if $parent == "" then [] else [$parent] end)}' >"$work/commit.json"
commit="$(gh api "repos/$repo/git/commits" --input "$work/commit.json" -q .sha)"

if [[ -n "$parent" ]]; then
  gh api -X PATCH "repos/$repo/git/refs/heads/$branch" -f sha="$commit" >/dev/null
else
  gh api "repos/$repo/git/refs" -f ref="refs/heads/$branch" -f sha="$commit" >/dev/null
fi

for f in "${files[@]}"; do
  name="$(basename "$f")"
  printf '%s\thttps://github.com/%s/blob/%s/%s/%s?raw=true\n' "$name" "$repo" "$commit" "$prefix" "$name"
done
