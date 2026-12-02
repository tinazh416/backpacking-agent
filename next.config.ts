import type { NextConfig } from 'next';

const config: NextConfig = {
  // The Agent SDK spawns a Claude Code subprocess from files inside its own
  // package. Bundled into a route, it cannot find them.
  // DuckDB is a native addon: it loads a platform binary at runtime and cannot
  // be bundled either. The coverage and conditions pages read the warehouse.
  serverExternalPackages: ['@anthropic-ai/claude-agent-sdk', '@duckdb/node-api'],

  // `next dev` otherwise writes an AGENTS.md into the repo root. CLAUDE.md is
  // the rules file here.
  agentRules: false,

  // The pipeline imports its own modules as './x.js', which is what tsc and
  // tsx expect of an ES module project. Turbopack has no way to map that onto
  // './x.ts', so the web scripts run with --webpack and this does the mapping.
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      ...webpackConfig.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    };
    return webpackConfig;
  },
};

export default config;
