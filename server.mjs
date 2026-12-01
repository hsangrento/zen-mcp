#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { BiDiClient } from './src/bidi.mjs';
import { getConfig, getLaunchHint } from './src/platform.mjs';
import { createToolHandler, TOOLS } from './src/tools.mjs';

const VERSION = '2.0.0';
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
async function gracefulShutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`[zen-mcp] Shutting down (${reason})...`);
  try {
    await bidi.disconnect();
  } catch (e) {
    console.error('[zen-mcp] Cleanup error:', e.message);
  }
  process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
if (process.platform !== 'win32') {
  process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));
}

process.stdin.on('end', () => gracefulShutdown('stdin-end'));
process.stdin.on('close', () => gracefulShutdown('stdin-close'));

const transport = new StdioServerTransport();
transport.onclose = () => gracefulShutdown('transport-close');

await server.connect(transport);
console.error(`[zen-mcp] v${VERSION} ready (${config.wsUrl})`);
