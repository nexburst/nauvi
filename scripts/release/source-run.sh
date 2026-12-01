#!/usr/bin/env bash
# The build a tag run of release.yml may promote instead of building again
# (#664): a successful dry run of release.yml on main, at the tag's commit.
#
#   source-run.sh find          print the newest such run's id (nothing: none)
#   source-run.sh check <id>    exit 1 unless run <id> is one
#
# A run qualifies only if all of these hold:
#   - it is a run of .github/workflows/release.yml in this repository (and
#     its head repository is this one, not a fork);
#   - its head_sha is this run's commit (GITHUB_SHA, the tag's commit), its
#     head_branch is main and its event is workflow_dispatch or schedule
#     (a dry run; never push, which is a tag run);
#   - it completed with conclusion success, and it is not this run;
#   - it holds exactly one unexpired artifact of each name in ARTIFACTS.
#
# Needs GH_TOKEN (actions: read), GITHUB_REPOSITORY, GITHUB_SHA and
# GITHUB_RUN_ID, as in a workflow.
set -euo pipefail

WORKFLOW=.github/workflows/release.yml
# What the build jobs upload; the tag run takes these, by exact name.
ARTIFACTS=(
  desktop-linux
  desktop-macos-universal
  desktop-windows
  cli-x86_64-unknown-linux-gnu
  cli-aarch64-apple-darwin
  cli-x86_64-apple-darwin
  cli-x86_64-pc-windows-msvc
)

: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}"

# Prints why run $1 does not qualify, and returns 1; returns 0 if it does.
check() {
  local id=$1 got want name n
  [[ "$id" =~ ^[0-9]+$ ]] || { echo "run id '$id' is not a number"; return 1; }
  [ "$id" != "$GITHUB_RUN_ID" ] || { echo "run $id is this run"; return 1; }
  got=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id" --jq \
    '[.repository.full_name, .head_repository.full_name, .path, .head_sha, .head_branch, .event, .status, .conclusion] | map(. // "") | join(" ")')
  want="$GITHUB_REPOSITORY $GITHUB_REPOSITORY $WORKFLOW $GITHUB_SHA main"
  case "$got" in
    "$want workflow_dispatch completed success" | "$want schedule completed success") ;;
    *)
      echo "run $id is [$got], expected [$want workflow_dispatch|schedule completed success]"
      return 1
      ;;
  esac
  local listing
  listing=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$id/artifacts?per_page=100" \
    --jq '.artifacts[] | select(.expired | not) | .name')
  for name in "${ARTIFACTS[@]}"; do
    n=$(grep -cxF -- "$name" <<<"$listing" || true)
    [ "$n" -eq 1 ] || { echo "run $id has $n unexpired artifacts named $name, expected 1"; return 1; }
  done
}

case "${1:-}" in
  find)
    # Newest first. The query filters already; check() is what decides.
    ids=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/release.yml/runs?head_sha=$GITHUB_SHA&branch=main&status=success&per_page=20" \
      --jq '.workflow_runs | sort_by(.created_at) | reverse | .[].id')
    for id in $ids; do
      if why=$(check "$id"); then
        echo "$id"
        exit 0
      fi
      echo "not promoting: $why" >&2
    done
    echo "no successful dry run of $WORKFLOW on main at $GITHUB_SHA" >&2
    ;;
  check)
    [ $# -eq 2 ] || { echo "usage: $0 check <run-id>" >&2; exit 2; }
    if ! why=$(check "$2"); then
      echo "::error::$why"
      exit 1
    fi
    echo "run $2 qualifies: release.yml, main, $GITHUB_SHA, success, every artifact once"
    ;;
  *)
    echo "usage: $0 find | check <run-id>" >&2
    exit 2
    ;;
esac
