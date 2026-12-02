#!/bin/bash
# Build loop for the interview demo.
#
#   bash scripts/loop/run-loop.sh            run every task in scripts/loop/tasks/
#   bash scripts/loop/run-loop.sh 03         run only tasks whose name starts with 03
#
# For each task: Claude Code works on it headless, then the loop runs the
# checks (typecheck, tests, every page loads without errors). If a check
# fails, Claude Code gets the error and tries again, up to 3 attempts.
# A task that passes is committed, so you can undo any single step with git.
# A task that still fails after 3 attempts stops the loop and is left
# uncommitted for you to look at.
#
# At the end it records the demo video (scripts/demo/record-demo.mjs).
#
# Safety: Claude Code may edit files, but may only run the commands listed in
# ALLOWED below. Paid pipeline commands are not on the list, so it cannot run
# them. Work happens on the branch demo-loop.

set -u
cd "$(dirname "$0")/../.."
ROOT="$(pwd)"
TASKS_DIR="scripts/loop/tasks"
RULES="scripts/loop/rules.md"
LOGS="loop-logs"
MAX_ATTEMPTS=3
ONLY="${1:-}"

ALLOWED=(
  "Bash(npm run typecheck*)" "Bash(npm test*)" "Bash(npx vitest*)"
  "Bash(npm run data:load*)" "Bash(npm run data:transform*)"
  "Bash(npm run data:reconcile*)" "Bash(npm run data:snow*)"
  "Bash(npm run export:3d*)" "Bash(npm run render:3d*)"
  "Bash(npm run ontology:*)" "Bash(npx tsx scripts/export-3d.ts*)"
  "Bash(sh scripts/render-3d.sh*)" "Bash(curl *)" "Bash(python3 *)"
  "Bash(ls *)" "Bash(mkdir *)" "Bash(git status*)" "Bash(git diff*)"
  "Bash(node scripts/demo/*)" "WebFetch"
)

mkdir -p "$LOGS"
grep -qx "loop-logs/" .gitignore || echo "loop-logs/" >> .gitignore
grep -qx "/demo/" .gitignore || echo "/demo/" >> .gitignore

command -v claude >/dev/null || { echo "claude not found on PATH"; exit 1; }
# Fail fast if Claude Code is not signed in, before touching git.
if claude -p "Reply with the single word OK." --max-turns 1 < /dev/null 2>&1 | grep -qiE "not logged in|please run /login"; then
  echo "Claude Code is not signed in. Run: claude   then type /login, sign in, and /exit."
  exit 1
fi
[ -d node_modules/playwright ] || { echo "Run first: npm install --no-save playwright && npx playwright install chromium"; exit 1; }

# ---- branch and checkpoint -------------------------------------------------
echo "This works on the branch demo-loop and commits the current state first."
printf "Continue? [y/N] "; read -r ok
[ "$ok" = "y" ] || [ "$ok" = "Y" ] || exit 1
if git rev-parse --verify demo-loop >/dev/null 2>&1; then
  git switch demo-loop
else
  git switch -c demo-loop
fi
git add -A
git commit -q -m "checkpoint before demo loop" || true

# ---- dev server for page checks ---------------------------------------------
SERVER_PID=""
start_server() {
  if curl -s -o /dev/null http://127.0.0.1:3000/; then return 0; fi
  npm run web > "$LOGS/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 60); do
    curl -s -o /dev/null http://127.0.0.1:3000/ && return 0
    sleep 1
  done
  echo "dev server did not start; see $LOGS/server.log"; return 1
}
stop_server() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; SERVER_PID=""; }
trap stop_server EXIT

run_checks() {   # writes everything to $1, returns non-zero on failure
  local out="$1"
  : > "$out"
  echo "== typecheck" >> "$out"; npm run typecheck >> "$out" 2>&1 || return 1
  echo "== tests" >> "$out"; npm test >> "$out" 2>&1 || return 1
  echo "== pages" >> "$out"
  stop_server; start_server >> "$out" 2>&1 || return 1
  node scripts/demo/record-demo.mjs --check >> "$out" 2>&1 || return 1
  return 0
}

# ---- tasks ------------------------------------------------------------------
for task in "$TASKS_DIR"/*.md; do
  name="$(basename "$task" .md)"
  case "$name" in "$ONLY"*) ;; *) continue ;; esac
  model="$(sed -n 's/^model: *//p' "$task" | head -1)"
  model="${model:-opus}"
  body="$(sed '/^model:/d' "$task")"
  feedback=""
  passed=0
  echo; echo "=== $name (model: $model)"

  for attempt in $(seq 1 $MAX_ATTEMPTS); do
    echo "--- attempt $attempt"
    prompt="$body"
    if [ -n "$feedback" ]; then
      prompt="$body

The previous attempt failed these checks. Fix the cause, not the test:
$feedback"
    fi
    claude -p "$prompt" \
      --model "$model" \
      --permission-mode acceptEdits \
      --allowedTools "${ALLOWED[@]}" \
      --append-system-prompt-file "$RULES" \
      --max-turns 80 \
      > "$LOGS/$name.attempt$attempt.log" 2>&1 < /dev/null
    claude_status=$?
    tail -n 15 "$LOGS/$name.attempt$attempt.log"

    # Sign-in, usage-limit and similar problems: retrying will not help.
    if grep -qiE "not logged in|please run /login|usage limit|rate limit|invalid api key" "$LOGS/$name.attempt$attempt.log"; then
      echo; echo "STOPPED: Claude Code could not run (see above). Fix that, then run the loop again."
      exit 1
    fi
    if [ $claude_status -ne 0 ]; then
      feedback="Claude Code exited with status $claude_status. Last output:
$(tail -n 40 "$LOGS/$name.attempt$attempt.log")"
      echo "Claude Code exited with status $claude_status"
      continue
    fi
    if [ -z "$(git status --porcelain)" ]; then
      feedback="The previous attempt changed no files. The task is not done; make the changes."
      echo "no files changed; counting as a failed attempt"
      continue
    fi

    if run_checks "$LOGS/$name.checks$attempt.log"; then
      git add -A
      git commit -q -m "demo loop: $name"
      echo "PASSED: $name (committed)"
      passed=1
      break
    fi
    feedback="$(tail -n 80 "$LOGS/$name.checks$attempt.log")"
    echo "checks failed; see $LOGS/$name.checks$attempt.log"
  done

  if [ "$passed" -ne 1 ]; then
    echo; echo "STOPPED: $name failed $MAX_ATTEMPTS times. Its changes are left"
    echo "uncommitted. Undo them with: git restore . && git clean -fd"
    echo "(gitignored files such as data/ and state/ are not touched by that.)"
    exit 1
  fi
done

# ---- record the demo ----------------------------------------------------------
echo; echo "=== recording demo"
stop_server; start_server || exit 1
node scripts/demo/record-demo.mjs && echo "Demo saved in demo/"
