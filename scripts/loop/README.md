# Demo build loop

Runs the remaining demo tasks with Claude Code, checks each one, commits the
ones that pass, and records the demo.

## One-time setup

    npm install --no-save playwright
    npx playwright install chromium

## Run

Close any interactive Claude Code session in this repo first, so two agents
are not editing at once. Then:

    bash scripts/loop/run-loop.sh          # all tasks, then record
    bash scripts/loop/run-loop.sh 01       # one task only

## What happens

1. Switches to the branch demo-loop and commits the current state.
2. For each file in scripts/loop/tasks/, in order:
   - Claude Code works on it headless, with the rules in rules.md.
   - Checks: npm run typecheck, npm test, and every demo page loads with no
     errors (scripts/demo/record-demo.mjs --check).
   - Pass: commit "demo loop: <task>". Fail: retry with the errors, up to 3
     times, then stop and leave the changes for you to inspect.
3. Records demo/demo.webm (and demo/demo.mp4 if ffmpeg is installed).

Logs for every attempt are in loop-logs/.

## Undo

Every task is its own commit, so:

    git log --oneline                  # find the task
    git revert <commit>                # undo just that task
    git switch main                    # back to where you started

## Limits

- Claude Code can only run the commands listed in run-loop.sh. Paid pipeline
  runs are not on the list.
- The checks prove the pages load and the tests pass, not that they look
  good. Watch the recording before the interview.
- Tasks 03 and 04 use the fable model; 01 and 02 use opus. Change the
  "model:" line at the top of a task to switch.
