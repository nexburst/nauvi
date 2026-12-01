#!/usr/bin/env bash
# The build a tag run of release.yml may promote instead of building again
# (#664): a successful dry run of release.yml on main, at the tag's commit.
#
#   source-run.sh find
#       Print "<id> <artifacts>" for the newest such run (nothing: none).
#       <artifacts> is one line of JSON, {"<name>": {"id": N, "digest":
#       "sha256:..."}}, for each name in ARTIFACTS: what the tag run takes.
#   source-run.sh check <id>
#       Exit 1 unless run <id> is one, and its artifacts are still exactly
#       SOURCE_ARTIFACTS (the JSON `find` printed for it).
#   source-run.sh fetch <dir> <name>...
#       Download each artifact into <dir>/<name>/ and check its SHA-256.
#       With SOURCE_ARTIFACTS set: by the id and digest recorded there, from
#       run SOURCE_RUN. Without: the only artifact of that name in this run.
#
# A run qualifies only if all of these hold:
#   - it is a run of .github/workflows/release.yml in this repository (and
#     its head repository is this one, not a fork);
#   - its head_sha is this run's commit (GITHUB_SHA, the tag's commit), its
#     head_branch is main and its event is workflow_dispatch or schedule
#     (a dry run; never push, which is a tag run);
#   - it completed with conclusion success, and it is not this run;
#   - it holds exactly one unexpired artifact of each name in ARTIFACTS;
#   - it holds exactly one `source-ref` artifact, whose content is exactly
#     refs/heads/main, uploaded by its `prepare` job before any other job
#     of the run started. head_branch alone is not enough: for a run on a
#     tag it is the tag's name, so a run on a tag named `main` would pass.
#     `prepare` (release.yml at head_sha, so reviewed code) writes
#     $GITHUB_REF into it, and the timing keeps the build code of the later
#     jobs from replacing it.
#
# The tag run records the ids and digests once, in `prepare`; every later
# job downloads those exact artifacts and checks their digests, so a re-run
# of the dry run in between cannot change what is scanned, checked and
# signed.
#
# Needs GH_TOKEN (actions: read), GITHUB_REPOSITORY, GITHUB_SHA and
# GITHUB_RUN_ID, as in a workflow, and gh, jq, sha256sum and unzip.
set -euo pipefail

WORKFLOW=.github/workflows/release.yml
# What the build jobs upload; the tag run takes these, by id.
ARTIFACTS=(
  desktop-linux
  desktop-macos-universal
  desktop-windows
  cli-x86_64-unknown-linux-gnu
  cli-aarch64-apple-darwin
  cli-x86_64-apple-darwin
  cli-x86_64-pc-windows-msvc
)
# Written by `prepare`: the run's $GITHUB_REF.
REF_ARTIFACT=source-ref
REF_WANT=refs/heads/main

: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# Run $1's unexpired artifacts, one per line: name, id, digest, created_at.
artifacts() {
  gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$1/artifacts?per_page=100" \
    --jq '.artifacts[] | select(.expired | not) | [.name, .id, (.digest // ""), .created_at] | @tsv'
}

# Lines of listing $1 for artifact name $2.
named() { awk -F'\t' -v n="$2" '$1 == n' <<<"$1"; }

# Downloads artifact $1 (of run $2, named $3) to $5 and checks that its
# SHA-256 is $4. Prints why not and returns 1 otherwise.
download() {
  local id=$1 run=$2 name=$3 digest=$4 zip=$5 meta got
  [[ "$id" =~ ^[0-9]+$ ]] || { echo "artifact id '$id' of $name is not a number"; return 1; }
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "artifact $id ($name) has no SHA-256 digest: '$digest'"; return 1; }
  meta=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id" \
    --jq '[.workflow_run.id, .name, .digest, .expired] | map(tostring) | join(" ")')
  [ "$meta" = "$run $name $digest false" ] ||
    { echo "artifact $id is [$meta], expected [$run $name $digest false]"; return 1; }
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" >"$zip"
  got="sha256:$(sha256sum "$zip" | cut -d' ' -f1)"
  [ "$got" = "$digest" ] || { echo "artifact $id ($name) downloaded as $got, expected $digest"; return 1; }
}

# Prints why run $1 does not qualify and returns 1; if it does, prints its
# artifacts (the JSON of `find`) and returns 0.
check() {
  local id=$1 got want name n listing ref_id ref_digest ref_created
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

  listing=$(artifacts "$id")
  for name in "${ARTIFACTS[@]}" "$REF_ARTIFACT"; do
    n=$(named "$listing" "$name" | grep -c . || true)
    [ "$n" -eq 1 ] || { echo "run $id has $n unexpired artifacts named $name, expected 1"; return 1; }
  done

  # The ref the run was on, as its `prepare` recorded it.
  IFS=$'\t' read -r _ ref_id ref_digest ref_created < <(named "$listing" "$REF_ARTIFACT")
  download "$ref_id" "$id" "$REF_ARTIFACT" "$ref_digest" "$TMP/ref.zip" || return 1
  if ! unzip -p "$TMP/ref.zip" | cmp -s - <(printf '%s' "$REF_WANT"); then
    echo "run $id is on [$(unzip -p "$TMP/ref.zip" | head -c 200 | tr -cd '[:print:]')], expected [$REF_WANT]"
    return 1
  fi
  # Uploaded during an attempt of `prepare`, and before any other job of
  # that attempt or a later one started (the build jobs run build code).
  if ! gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?filter=all&per_page=100" --jq '.jobs[]' |
    jq -se --arg t "$ref_created" '
      ([.[] | select(.name == "prepare" and .started_at != null and .completed_at != null
                     and .started_at <= $t and $t <= .completed_at) | .run_attempt] | max) as $a
      | $a != null
        and all(.[] | select(.name != "prepare" and .run_attempt >= $a); .started_at != null and .started_at > $t)' >/dev/null; then
    echo "run $id: its $REF_ARTIFACT artifact ($ref_created) was not uploaded by its prepare job before the other jobs started"
    return 1
  fi

  for name in "${ARTIFACTS[@]}"; do named "$listing" "$name"; done |
    jq -Rnc '[inputs | split("\t") | {key: .[0], value: {id: (.[1] | tonumber), digest: .[2]}}] | from_entries'
}

case "${1:-}" in
  find)
    [ $# -eq 1 ] || { echo "usage: $0 find" >&2; exit 2; }
    # Newest first. The query filters already; check() is what decides.
    ids=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/release.yml/runs?head_sha=$GITHUB_SHA&branch=main&status=success&per_page=20" \
      --jq '.workflow_runs | sort_by(.created_at) | reverse | .[].id')
    for id in $ids; do
      if out=$(check "$id"); then
        echo "$id $out"
        exit 0
      fi
      echo "not promoting: $out" >&2
    done
    echo "no successful dry run of $WORKFLOW on main at $GITHUB_SHA" >&2
    ;;
  check)
    [ $# -eq 2 ] || { echo "usage: $0 check <run-id>" >&2; exit 2; }
    : "${SOURCE_ARTIFACTS:?the artifacts find recorded for run $2}"
    if ! out=$(check "$2"); then
      echo "::error::$out"
      exit 1
    fi
    if ! jq -ne --argjson a "$out" --argjson b "$SOURCE_ARTIFACTS" '$a == $b' >/dev/null; then
      echo "::error::run $2's artifacts changed since this run recorded them: now $out, recorded $SOURCE_ARTIFACTS"
      exit 1
    fi
    echo "run $2 qualifies: release.yml, $REF_WANT, $GITHUB_SHA, success, every artifact once and unchanged"
    ;;
  fetch)
    [ $# -ge 3 ] || { echo "usage: $0 fetch <dir> <name>..." >&2; exit 2; }
    dir=$2
    shift 2
    for name in "$@"; do
      if [ -n "${SOURCE_ARTIFACTS:-}" ]; then
        run=${SOURCE_RUN:?the run SOURCE_ARTIFACTS belong to}
        line=$(jq -r --arg n "$name" '.[$n] // empty | "\(.id)\t\(.digest)"' <<<"$SOURCE_ARTIFACTS")
        [ -n "$line" ] || { echo "::error::no recorded artifact named $name"; exit 1; }
      else
        run=$GITHUB_RUN_ID
        line=$(named "$(artifacts "$run")" "$name" | cut -f2,3)
        n=$(grep -c . <<<"$line" || true)
        [ "$n" -eq 1 ] || { echo "::error::this run has $n unexpired artifacts named $name, expected 1"; exit 1; }
      fi
      IFS=$'\t' read -r id digest <<<"$line"
      if ! why=$(download "$id" "$run" "$name" "$digest" "$TMP/$name.zip"); then
        echo "::error::$why"
        exit 1
      fi
      mkdir -p "$dir/$name"
      unzip -q "$TMP/$name.zip" -d "$dir/$name"
      rm -f "$TMP/$name.zip"
      echo "$name: artifact $id of run $run, $digest"
    done
    ;;
  *)
    echo "usage: $0 find | check <run-id> | fetch <dir> <name>..." >&2
    exit 2
    ;;
esac
