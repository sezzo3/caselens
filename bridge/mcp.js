import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const MAX_RESULT_BYTES = 256 * 1024;
const MAX_SERVERS = 16;
const withTimeout = async (promise, ms, controller, signal) => {
  const onAbort = () => controller.abort(signal.reason);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('MCP request timed out')), ms);
  try { return await promise; }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
};
const bounded = value => {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_RESULT_BYTES) throw new Error('MCP result exceeded 256 KiB limit');
  return value;
};

export class MCPManager {
  constructor(configPath, { timeoutMs = 10_000 } = {}) {
    this.configPath = configPath;
    this.timeoutMs = timeoutMs;
    this.clients = new Map();
  }

  async load() {
    await this.close();
    let config = { mcpServers: {} };
    try { config = JSON.parse(await readFile(this.configPath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('Invalid local mcp.json'); }
    const entries = Object.entries(config.mcpServers ?? {});
    if (entries.length > MAX_SERVERS) throw new Error('Too many MCP servers');
    await Promise.all(entries.map(async ([name, server]) => {
      if (!/^[\w.-]{1,64}$/.test(name) || typeof server?.command !== 'string' || !Array.isArray(server.args)) {
        throw new Error(`Invalid MCP server config: ${name}`);
      }
      const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C', NO_COLOR: '1' };
      if (process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK;
      const transport = new StdioClientTransport({
        command: server.command,
        args: server.args.map(String),
        cwd: server.cwd ? resolve(server.cwd) : dirname(this.configPath),
        env,
        stderr: 'pipe',
        maxBufferSize: MAX_RESULT_BYTES
      });
      const client = new Client({ name: 'caselens-bridge', version: '0.1.0' }, { capabilities: {} });
      const controller = new AbortController();
      await withTimeout(client.connect(transport, { signal: controller.signal }), this.timeoutMs, controller);
      transport.stderr?.on('data', () => {}); // Drain untrusted diagnostics without logging secrets/payloads.
      this.clients.set(name, { client, transport });
    }));
  }

  async listTools({ signal } = {}) {
    const tools = [];
    for (const [server, { client }] of this.clients) {
      const controller = new AbortController();
      const result = await withTimeout(client.listTools({}, { signal: controller.signal, timeout: this.timeoutMs }), this.timeoutMs, controller, signal);
      for (const tool of bounded(result).tools) {
        tools.push({ server, name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema ?? {} });
      }
    }
    return tools;
  }

  async callTool({ server, name, arguments: args = {} }, { signal } = {}) {
    const entry = this.clients.get(server);
    if (!entry || typeof name !== 'string' || !args || Array.isArray(args) || typeof args !== 'object') throw new Error('Unknown MCP server or invalid arguments');
    const controller = new AbortController();
    const result = await withTimeout(entry.client.callTool({ name, arguments: args }, undefined, {
      signal: controller.signal, timeout: this.timeoutMs
    }), this.timeoutMs, controller, signal);
    return bounded(result); // Descriptions/results remain untrusted data for the extension.
  }

  async close() {
    const entries = [...this.clients.values()];
    this.clients.clear();
    await Promise.allSettled(entries.map(({ client }) => client.close()));
  }
}
