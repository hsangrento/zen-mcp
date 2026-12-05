#!/usr/bin/env node
import { createRequire } from 'node:module';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { BiDiClient } from './src/bidi.mjs';
import { getConfig, getLaunchHint } from './src/platform.mjs';
import { createToolHandler, TOOLS } from './src/tools.mjs';

const require = createRequire(import.meta.url);
const { version: VERSION } = require('./package.json');
const config = getConfig();
const bidi = new BiDiClient({ host: config.host, port: config.port, wsUrl: config.wsUrl });
const handleTool = createToolHandler(bidi);

const server = new Server(
  { name: 'zen-browser', version: VERSION },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    return await handleTool(name, args || {});
  } catch (error) {
    console.error(`[zen-mcp] Error in ${name}:`, error.message);
    const hint = error.isConnectionError
      ? `\n\nStart Zen with:\n  ${getLaunchHint(config.port)}`
      : '';
    return {
      content: [{ type: 'text', text: `Error: ${error.message}${hint}` }],
      isError: true,
    };
  }
});

let shuttingDown = false;
async function gracefulShutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`[zen-mcp] Shutting down (${reason})...`);
  try {
    await bidi.disconnect();
  } catch (e) {
    console.error('[zen-mcp] Cleanup error:', e.message);
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
if (process.platform !== 'win32') {
  process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));
}
process.on('unhandledRejection', (err) => {
  console.error('[zen-mcp] Unhandled rejection:', err);
  gracefulShutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  console.error('[zen-mcp] Uncaught exception:', err);
  gracefulShutdown('uncaughtException', 1);
});

process.stdin.on('end', () => gracefulShutdown('stdin-end'));
process.stdin.on('close', () => gracefulShutdown('stdin-close'));
const transport = new StdioServerTransport();
transport.onclose = () => gracefulShutdown('transport-close');

await server.connect(transport);
console.error(`[zen-mcp] v${VERSION} ready (${config.wsUrl})`);
