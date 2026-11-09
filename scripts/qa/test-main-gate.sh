#!/usr/bin/env bash
# Self-contained hook contract tests. The fake runner never invokes npm, Go or a network.
set -euo pipefail
qa_source="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
qa_fixture=$(mktemp -d "${TMPDIR:-/tmp}/teamup-gate-contract.XXXXXX")
trap 'rm -rf "$qa_fixture"' EXIT
qa_repo="$qa_fixture/repo"
mkdir -p "$qa_repo/scripts/qa" "$qa_repo/.githooks"
cp "$qa_source/.githooks/pre-push" "$qa_repo/.githooks/pre-push"
git -C "$qa_repo" init --quiet
git -C "$qa_repo" config user.name 'QA fixture'
git -C "$qa_repo" config user.email 'qa@example.test'
git -C "$qa_repo" config core.hooksPath .githooks
cat > "$qa_repo/scripts/qa/check-main.sh" <<'RUNNER'
#!/usr/bin/env bash
set -eu
# The checker must not consume Git's remaining ref updates from the hook's stdin.
if read -r unexpected_ref; then exit 99; fi
printf '%s %s\n' "$(git rev-parse HEAD)" "$1" >> "$QA_GATE_LOG"
[ ! -f fail-qa ]
RUNNER
git -C "$qa_repo" add .
git -C "$qa_repo" commit --quiet -m 'synthetic QA runner'
qa_good=$(git -C "$qa_repo" rev-parse HEAD)
printf 'fail\n' > "$qa_repo/fail-qa"
git -C "$qa_repo" add fail-qa
git -C "$qa_repo" commit --quiet -m 'synthetic failing revision'
qa_bad=$(git -C "$qa_repo" rev-parse HEAD)
export QA_GATE_LOG="$qa_fixture/calls"
qa_zero=0000000000000000000000000000000000000000

push_ref() {
  (cd "$qa_repo" && printf '%s %s %s %s\n' "$1" "$2" "$3" "$qa_zero" | sh .githooks/pre-push origin unused)
}

# Pushing a feature branch never runs expensive release validation.
push_ref refs/heads/topic "$qa_bad" refs/heads/topic
[ ! -e "$QA_GATE_LOG" ]
# A deletion has no new revision to validate.
push_ref '(delete)' "$qa_zero" refs/heads/main
[ ! -e "$QA_GATE_LOG" ]
# HEAD is the bad revision and has dirty files. Explicit good:main checks the good commit.
printf 'dirty\n' >> "$qa_repo/fail-qa"
(
  export GIT_DIR="$qa_repo/.git" GIT_WORK_TREE="$qa_repo" GIT_INDEX_FILE="$qa_repo/.git/index"
  push_ref refs/heads/good "$qa_good" refs/heads/main
)
[ "$(cat "$QA_GATE_LOG")" = "$qa_good all" ]
[ "$(git -C "$qa_repo" rev-parse HEAD)" = "$qa_bad" ]
[ "$(cat "$qa_repo/fail-qa")" = $'fail\ndirty' ]
# A batch of ref updates remains intact: the child checker cannot swallow later refs.
(cd "$qa_repo" && printf '%s %s %s %s\n' refs/heads/good "$qa_good" refs/heads/main "$qa_zero" refs/heads/topic "$qa_bad" refs/heads/topic "$qa_zero" | sh .githooks/pre-push origin unused)
[ "$(wc -l < "$QA_GATE_LOG" | tr -d ' ')" = 2 ]
# The failing pushed revision blocks the push and cleanup still removes the checkout.
if push_ref refs/heads/topic "$qa_bad" refs/heads/main; then
  printf 'QA gate allowed a failing revision\n' >&2; exit 1
fi
[ "$(git -C "$qa_repo" worktree list --porcelain | awk '/^worktree / {n++} END {print n}')" = 1 ]
printf 'Main QA gate contract verified\n'
