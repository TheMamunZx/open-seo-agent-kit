#!/usr/bin/env node
/**
 * Open SEO MCP stdio entrypoint (`open-seo-mcp`).
 *
 * Serves MCP JSON-RPC exclusively over stdin/stdout via `serveStdio`.
 * All diagnostics and error messages go strictly to stderr so stdout
 * remains dedicated to MCP protocol messages.
 */

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { StdioServerHandle } from '@modelcontextprotocol/server/stdio';
import { createOpenSeoMcpServer } from './server.js';
import type { CreateOpenSeoMcpServerOptions } from './server.js';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logStderr(message: string): void {
  process.stderr.write(`[open-seo-mcp] ${message}\n`);
}

/**
 * Start the Open SEO MCP stdio server and attach clean shutdown handlers.
 */
export function startStdioServer(options: CreateOpenSeoMcpServerOptions = {}): StdioServerHandle {
  let closed = false;

  const handle = serveStdio(() => createOpenSeoMcpServer(options), {
    onerror: (error) => {
      logStderr(`Transport/protocol error: ${errorMessage(error)}`);
    },
  });

  const cleanupSignals = (): void => {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.stdin.off('end', cleanupSignals);
    process.stdin.off('close', cleanupSignals);
  };

  const shutdown = async (signal: string): Promise<void> => {
    if (closed) return;
    closed = true;
    cleanupSignals();
    logStderr(`Received ${signal}, shutting down`);
    try {
      await handle.close();
    } catch (error) {
      logStderr(`Shutdown error: ${errorMessage(error)}`);
      process.exitCode = 1;
    }
  };

  const onSignal = (signal: NodeJS.Signals): void => {
    void shutdown(signal);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.stdin.once('end', cleanupSignals);
  process.stdin.once('close', cleanupSignals);

  logStderr('Server listening on stdio');
  return handle;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  try {
    startStdioServer();
  } catch (error) {
    logStderr(`Fatal startup error: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}
