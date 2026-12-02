#!/bin/bash
# Double-click (or: bash start-demo-loop.command) to install what the loop needs
# and run every task in scripts/loop/tasks/, then record the demo.
cd "$(dirname "$0")" || exit 1
if pgrep -fE "scripts/loop/(run-)?loop.sh" >/dev/null; then
  echo "A demo loop is already running. Let it finish first."
  read -r -p "Press Enter to close." _; exit 1
fi
echo "Close any other Claude Code session working in this folder before continuing."
# three.js packages are saved to package.json; playwright is installed last
# with --no-save so a later install does not remove it.
[ -d node_modules/three ] || npm install three @react-three/fiber @react-three/drei || exit 1
if [ ! -d node_modules/playwright ]; then
  npm install --no-save playwright && npx playwright install chromium || exit 1
fi
bash scripts/loop/loop.sh "$@"
status=$?
echo
[ $status -eq 0 ] && echo "Loop finished. Video: demo/demo.webm" || echo "Loop stopped early. Logs: loop-logs/"
read -r -p "Press Enter to close." _
