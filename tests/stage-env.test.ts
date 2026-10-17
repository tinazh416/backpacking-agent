/**
 * The environment a stage subprocess runs in.
 *
 * A stage subprocess should not carry the launching session's socket, token or
 * session id. This is hygiene, not the fix for L2's missing tool, which it was
 * first written as: that was a tool shape Zod could not convert, and
 * tests/tool-shapes.test.ts guards it. See env.ts.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { stageEnv, strippedSessionVariables } from '../src/stages/env.js';

const touched: string[] = [];

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

afterEach(() => {
  for (const name of touched.splice(0)) delete process.env[name];
});

describe('stageEnv', () => {
  it('strips the variables that tie a process to the parent session', () => {
    // Exactly what was set in the shell the failing fan-out was launched from.
    setEnv('CLAUDECODE', '1');
    setEnv('CLAUDE_CODE_SESSION_ID', 'abc');
    setEnv('CLAUDE_CODE_CHILD_SESSION', '1');
    setEnv('CLAUDE_CODE_BRIDGE_SESSION_ID', 'def');
    setEnv('CLAUDE_CODE_MESSAGING_SOCKET', '/tmp/sock');
    setEnv('CLAUDE_CODE_MESSAGING_TOKEN', 'secret');
    setEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
    setEnv('CLAUDE_EFFORT', 'high');
    setEnv('AI_AGENT', '1');

    const env = stageEnv();
    for (const name of touched) expect(env, `${name} should be stripped`).not.toHaveProperty(name);
  });

  it('keeps everything the subprocess actually needs', () => {
    setEnv('PATH_MARKER_FOR_TEST', '/usr/bin');
    setEnv('ANTHROPIC_API_KEY', 'sk-test');
    setEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-test');
    setEnv('ANTHROPIC_BASE_URL', 'https://example.invalid');

    const env = stageEnv();
    expect(env.PATH_MARKER_FOR_TEST).toBe('/usr/bin');
    expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('oauth-test');
    expect(env.ANTHROPIC_BASE_URL).toBe('https://example.invalid');
  });

  it('strips by prefix, so a new upstream variable is excluded by default', () => {
    // The list is an allowlist of survivors on purpose. A denylist drifts
    // silently in the direction of leaking more.
    setEnv('CLAUDE_CODE_SOME_FUTURE_FLAG', '1');
    expect(stageEnv()).not.toHaveProperty('CLAUDE_CODE_SOME_FUTURE_FLAG');
  });

  it('reports what it would strip, so a run can say so at startup', () => {
    setEnv('CLAUDE_CODE_SESSION_ID', 'abc');
    expect(strippedSessionVariables()).toContain('CLAUDE_CODE_SESSION_ID');
    expect(strippedSessionVariables()).not.toContain('PATH');
  });

  it('does not mutate process.env', () => {
    setEnv('CLAUDE_CODE_SESSION_ID', 'abc');
    stageEnv();
    expect(process.env.CLAUDE_CODE_SESSION_ID).toBe('abc');
  });
});
