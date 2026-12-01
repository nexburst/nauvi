#!/usr/bin/env bash
# Runs the script of .github/workflows/rerun-runnerless.yml against a past
# run, with DRY_RUN=1: it prints the jobs and what the workflow would decide,
# and re-runs nothing (#663). A workflow_run workflow only runs from the
# default branch, so this is how its logic is checked before it merges.
#
#   scripts/dev/rerun-runnerless-dry-run.sh <run-id> [attempt]
#
# attempt: the attempt to look at (default: the run's latest). The
# "newest run on its branch" check uses the real runs, so an old run is
# normally skipped there; AS_NEWEST=1 answers that check with the run itself,
# to see the decision past it. Needs gh (logged in) and python3 with PyYAML.
set -euo pipefail

run_id=${1:?usage: $0 <run-id> [attempt]}
root=$(cd "$(dirname "$0")/../.." && pwd)
workflow="$root/.github/workflows/rerun-runnerless.yml"
repo=${REPO:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}

script=$(python3 -c '
import sys, yaml
steps = yaml.safe_load(open(sys.argv[1]))["jobs"]["rerun"]["steps"]
print(next(s["run"] for s in steps if "run" in s))
' "$workflow")

read -r attempt workflow_id branch < <(gh api "repos/$repo/actions/runs/$run_id" \
  --jq '[.run_attempt, .workflow_id, .head_branch] | @tsv')
attempt=${2:-$attempt}

shim=$(mktemp -d)
trap 'rm -rf "$shim"' EXIT
real_gh=$(command -v gh)
# Never let the dry run re-run anything, whatever the script does.
cat > "$shim/gh" <<EOF
#!/usr/bin/env bash
case "\$1" in
  run) echo "dry-run shim: refusing gh \$*" >&2; exit 1 ;;
esac
if [ "\${AS_NEWEST:-0}" = 1 ] && [[ "\$*" == *"/workflows/"*"/runs"* ]]; then
  echo "$run_id"; exit 0
fi
exec "$real_gh" "\$@"
EOF
chmod +x "$shim/gh"

echo "== run $run_id, attempt $attempt, workflow $workflow_id, branch $branch"
PATH="$shim:$PATH" REPO="$repo" RUN_ID="$run_id" RUN_ATTEMPT="$attempt" \
  WORKFLOW_ID="$workflow_id" BRANCH="$branch" DRY_RUN=1 \
  bash -c "$script"
