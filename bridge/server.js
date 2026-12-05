import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, open, readFile } from 'node:fs/promises';
import { constants, watch } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { MCPManager } from './mcp.js';
import { TunnelManager } from './tunnel.js';

const MAX_DEPTH = 16;
const sameSecret = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const validDepth = (value, depth = 0) => {
  if (depth > MAX_DEPTH) return false;
  if (!value || typeof value !== 'object') return true;
  return Object.values(value).every(child => validDepth(child, depth + 1));
};
const writeToken = async (path, token) => {
  let handle;
  try {
    handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o600);
    await handle.writeFile(token + '\n', { mode: 0o600 });
  } finally { await handle?.close(); }
  await chmod(path, 0o600);
};
export async function loadOrCreateToken(path, { print = true } = {}) {
  try {
    const token = (await readFile(path, 'utf8')).trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid bridge token file');
    await chmod(path, 0o600);
    return token;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const token = randomBytes(32).toString('base64url');
    await writeToken(path, token);
    if (print) console.log(`CaseLens pairing token (shown once): ${token}`);
    return token;
  }
}
export async function rotateTokenFile(path, { print = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  await writeToken(path, token);
  if (print) console.log(`New CaseLens pairing token: ${token}`);
  return token;
}

class Bucket {
  constructor(capacity, refillPerSecond) { this.capacity = capacity; this.tokens = capacity; this.refill = refillPerSecond; this.updated = Date.now(); }
  take() {
    const now = Date.now();
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.updated) / 1000 * this.refill);
    this.updated = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}
const error = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const safeSend = (ws, message) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); };

export async function createBridgeServer(options = {}) {
  const host = options.host ?? '127.0.0.1';
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Bridge must bind to loopback');
  const tokenPath = options.tokenPath ?? join(dirname(fileURLToPath(import.meta.url)), '.token');
  let token = options.token ?? await loadOrCreateToken(tokenPath, { print: options.printToken ?? true });
  const extensionId = options.extensionId ?? process.env.CASELENS_EXTENSION_ID ?? (await readFile(options.extensionPath ?? join(dirname(tokenPath), 'extension-id.txt'), 'utf8')).trim();
  if (!/^[a-p]{32}$/.test(extensionId)) throw new Error('Configure a valid 32-character Chrome extension ID');
  const expectedOrigin = `chrome-extension://${extensionId}`;
  const mcp = options.mcp ?? new MCPManager(options.configPath ?? join(dirname(tokenPath), 'mcp.json'), { timeoutMs: options.rpcTimeoutMs });
  const tunnels = options.tunnels ?? new TunnelManager({ knownHostsPath: options.knownHostsPath ?? join(dirname(tokenPath), 'known_hosts.json') });
  if (options.autoLoadMcp !== false) await mcp.load().catch(() => {});
  const httpServer = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, clientTracking: true });
  const globalBucket = new Bucket(120, 30);
  let activeRpc = 0;
  const sockets = new Set();
  httpServer.on('upgrade', (req, socket, head) => {
    if (req.headers.origin !== expectedOrigin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', ws => {
    const state = { authenticated: false, failures: 0, bucket: new Bucket(40, 10), active: 0, tunnels: new Set() };
    sockets.add(ws);
    const authTimer = setTimeout(() => { if (!state.authenticated) ws.close(4401, 'Authentication timeout'); }, options.authTimeoutMs ?? 10_000);
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(authTimer); sockets.delete(ws);
      for (const id of state.tunnels) tunnels.closeTunnel(id).catch(() => {});
    });
    ws.on('message', async (raw, isBinary) => {
      if (isBinary || !globalBucket.take() || !state.bucket.take()) { ws.close(1008, 'Rate limit'); return; }
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { ws.close(1009, 'Malformed frame'); return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || !validDepth(msg)) { ws.close(1009, 'Invalid or excessive depth'); return; }
      if (!sameSecret(msg.token, token)) {
        state.failures++;
        safeSend(ws, error(msg.id, -32001, 'Authentication failed'));
        await new Promise(resolve => setTimeout(resolve, Math.min(1000, 25 * 2 ** Math.min(state.failures, 6))));
        ws.close(4401, 'Re-pair required'); return;
      }
      state.authenticated = true; state.failures = 0; clearTimeout(authTimer); authTimer.unref?.();
      if (msg.jsonrpc !== '2.0' || (typeof msg.id !== 'string' && typeof msg.id !== 'number') || typeof msg.method !== 'string') {
        ws.close(1009, 'Invalid JSON-RPC envelope'); return;
      }
      if (state.active >= 4 || activeRpc >= 32) { safeSend(ws, error(msg.id, -32003, 'RPC concurrency limit')); return; }
      state.active++; activeRpc++;
      try {
        const params = msg.params ?? {};
        let result;
        switch (msg.method) {
          case 'ping': result = { ok: true }; break;
          case 'tools/list': result = { tools: await mcp.listTools() }; break;
          case 'tools/call': result = await mcp.callTool(params); break;
          case 'mcp/servers/list': result = { servers: [...mcp.clients.keys()] }; break;
          case 'tunnel/open': {
            result = await tunnels.openTunnel(params);
            if (result.id) state.tunnels.add(result.id);
            break;
          }
          case 'tunnel/status': result = tunnels.tunnelStatus(params.id); break;
          case 'tunnel/close': await tunnels.closeTunnel(params.id); state.tunnels.delete(params.id); result = { status: 'down' }; break;
          default: safeSend(ws, error(msg.id, -32601, 'Method not found')); return;
        }
        safeSend(ws, { jsonrpc: '2.0', id: msg.id, result });
      } catch (cause) {
        safeSend(ws, error(msg.id, -32000, String(cause?.message ?? cause).replaceAll(token, '[redacted]').slice(0, 500)));
      } finally { state.active--; activeRpc--; }
    });
  });
  await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(options.port ?? 8765, host, resolve); });
  let rotationTimer;
  const watcher = watch(tokenPath, () => {
    clearTimeout(rotationTimer);
    rotationTimer = setTimeout(async () => {
      try {
        const next = (await readFile(tokenPath, 'utf8')).trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(next) || next === token) return;
        token = next;
        for (const ws of sockets) ws.close(4401, 'Token rotated; re-pair required');
      } catch { /* Ignore partial writes; a later event retries without logging secrets. */ }
    }, 20);
  });
  watcher.on('error', () => {});
  return {
    port: httpServer.address().port,
    origin: expectedOrigin,
    reloadMcp: () => mcp.load(),
    async rotate() {
      token = await rotateTokenFile(tokenPath, { print: options.printToken ?? false });
      for (const ws of sockets) ws.close(4401, 'Token rotated; re-pair required');
      return token;
    },
    async close() {
      clearTimeout(rotationTimer); watcher.close();
      for (const ws of sockets) ws.terminate();
      await Promise.allSettled([mcp.close(), tunnels.closeAll()]);
      await new Promise(resolve => wss.close(() => httpServer.close(() => resolve())));
    }
  };
}

async function main() {
  const dir = dirname(fileURLToPath(import.meta.url));
  const tokenPath = join(dir, '.token');
  if (process.argv.includes('--rotate')) { await rotateTokenFile(tokenPath, { print: true }); return; }
  const bridge = await createBridgeServer({ printToken: true });
  console.log(`CaseLens bridge listening on ws://127.0.0.1:${bridge.port}`);
  const stop = async () => { await bridge.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
