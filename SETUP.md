# Setup

Run these once, one line at a time.

## 1. Claude Code CLI

The Agent SDK spawns a Claude Code subprocess. Without this binary on PATH,
stages fail silently — an expired or missing session returns success with
`total_cost_usd: 0` and the auth error buried in the result text.

    npm i -g @anthropic-ai/claude-code
    claude login

Verify:

    claude --version

## 2. Project

    npm init -y
    npm i @anthropic-ai/claude-agent-sdk zod
    npm i -D tsx typescript @types/node vitest

Add to package.json scripts:

    "interactive": "tsx --env-file-if-exists=.env scripts/run-interactive.ts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"

Set `"type": "module"` in package.json.

## 3. Git

    git init
    git add .
    git commit -m "Specs, build brief, and fixtures"

## Windows / Git Bash notes

Turn off bracketed paste before doing anything else, or pasted commands
arrive with escape sequences attached:

    printf 'set enable-bracketed-paste off\n' >> ~/.inputrc

Close the terminal and reopen it.

If interactive prompts hang or your typing does not echo, MinTTY is not
giving Node a real console. Use:

    winpty npm.cmd run interactive fixtures/trip-learn-french-and-ski.txt

Note `npm.cmd`, not `npm` — winpty only launches real executables.

Command Prompt or PowerShell avoids both problems. In Command Prompt the
env var syntax is `set VAR=value`, not `export`.

## First run

    npm run interactive fixtures/trip-learn-french-and-ski.txt
