/**
 * Entry point: the read-only data server over stdio.
 *
 *   npm run mcp
 *
 * stdout is the protocol channel, so nothing here may print to it.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './create.js';
import { defaultContext } from './context.js';

const server = createServer(defaultContext());
await server.connect(new StdioServerTransport());
console.error('backpacking-agent-data MCP server on stdio (read-only)');
