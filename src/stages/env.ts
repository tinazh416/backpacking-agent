/**
 * The environment a stage's query() subprocess runs in.
 *
 * `settingSources: []` keeps the subprocess off this repo's settings and
 * CLAUDE.md, and `allowedTools` fixes its lane. Neither touches the
 * environment, and the SDK is explicit: "When omitted, the subprocess inherits
 * `process.env`." So when the pipeline is launched from inside a Claude Code
 * session — which is how it is usually run — every stage subprocess inherits
 * that session's variables and joins its tool surface instead of starting
 * clean.
 *
 * This was first written as the cause of L2's missing `write_research`. It was
 * not. Probed directly (RUN-NOTES, "The tool that was never there"), a stage
 * subprocess's tool surface is identical with the environment inherited or
 * stripped. The extra tools came from the `claude_code` preset, the Google
 * Drive connector from the account (now shut out by `strictMcpConfig`), and
 * the missing tool from a shape Zod could not convert. The L2.0 calls did not
 * "invoked it blind and it worked" — they got "No such tool available" too.
 *
 * It stays as hygiene: a stage subprocess has no business carrying the
 * launching session's socket, token and session id.
 *
 * The list is an allowlist of what survives, not a denylist of what to drop.
 * A denylist drifts the moment a new variable is added upstream, and it drifts
 * silently in the direction of leaking more.
 */

/**
 * Claude-prefixed variables a stage subprocess still needs: credentials and
 * endpoint selection. Auth is normally `claude login` on disk and none of these
 * are set, but a run configured by API key or a gateway needs them through.
 */
const KEEP = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
]);

/** True for a variable that ties a process to a running Claude Code session. */
function isSessionVariable(name: string): boolean {
  if (KEEP.has(name)) return false;
  return name === 'CLAUDECODE' || name === 'AI_AGENT' || name.startsWith('CLAUDE_');
}

/**
 * `process.env` with the parent session's variables removed. Pass as `env` on
 * every stage's query(): PATH, HOME and the rest still come through, because
 * the SDK replaces the subprocess environment entirely rather than merging.
 */
export function stageEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!isSessionVariable(name)) env[name] = value;
  }
  return env;
}

/** The names stageEnv() would strip from the current environment. Logged once per run. */
export function strippedSessionVariables(): string[] {
  return Object.keys(process.env).filter(isSessionVariable).sort();
}
