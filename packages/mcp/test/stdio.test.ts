/**
 * MCP stdio subprocess protocol integration tests (Phase MCP.1).
 *
 * Spawns the built `packages/mcp/dist/main.js` executable via StdioClientTransport
 * and raw child_process to verify protocol framing on stdout, diagnostics on
 * stderr, SSRF preservation, and clean shutdown on client disconnect.
 */
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { OPEN_SEO_AUDIT_TOOL_NAME, OPEN_SEO_MCP_SERVER_INFO } from '../src/server.js';

const distMainPath = fileURLToPath(new URL('../dist/main.js', import.meta.url));

describe('open-seo-mcp stdio protocol integration', () => {
  it('communicates over stdio, sends diagnostics to stderr, enforces SSRF by default, and exits cleanly on disconnect', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [distMainPath],
      stderr: 'pipe',
    });

    let stderrOutput = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderrOutput += chunk.toString('utf8');
    });

    const client = new Client({ name: 'open-seo-stdio-test-client', version: '0.1.0' });
    let closed = false;
    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toEqual(OPEN_SEO_MCP_SERVER_INFO);

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual([OPEN_SEO_AUDIT_TOOL_NAME]);

      // Production SSRF protections must reject loopback by default as a clean MCP tool error.
      const res = await client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'http://127.0.0.1:1/' },
      });
      expect(res.isError).toBe(true);

      // Server remains responsive after a tool error.
      const toolsAfterError = await client.listTools();
      expect(toolsAfterError.tools).toHaveLength(1);

      await client.close();
      closed = true;
      expect(stderrOutput).toContain('[open-seo-mcp]');
    } finally {
      if (!closed) {
        await client.close().catch(() => {});
      }
    }
  });

  it('writes only valid JSON-RPC messages to stdout and exits 0 on stdin EOF', async () => {
    const child = spawn(process.execPath, [distMainPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const initMsg = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'raw-stdio-test', version: '0.1.0' },
      },
    });
    child.stdin.write(`${initMsg}\n`);

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for initialize response')), 5000);
      const onData = () => {
        if (stdout.includes('\n')) {
          clearTimeout(timeout);
          child.stdout.off('data', onData);
          resolve();
        }
      };
      child.stdout.on('data', onData);
    });

    // Disconnect client (stdin EOF); server must exit gracefully without hanging.
    child.stdin.end();
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server did not exit on stdin EOF')), 5000);
      child.on('close', (code) => {
        clearTimeout(timeout);
        resolve(code);
      });
    });

    expect(exitCode).toBe(0);
    expect(stderr).toContain('[open-seo-mcp] Server listening on stdio');

    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '');
    expect(lines.length).toBeGreaterThanOrEqual(1);
    for (const line of lines) {
      const msg = JSON.parse(line) as { jsonrpc: string; id?: number };
      expect(msg.jsonrpc).toBe('2.0');
    }
  });
});
