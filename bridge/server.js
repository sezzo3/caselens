import { readResearchPages, researchAvailable, searchPublicIndex, searchIndexes } from './research.js';
import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, open, readFile } from 'node:fs/promises';
import { constants, watch } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { MCPManager } from './mcp.js';
import { TunnelManager } from './tunnel.js';

const MAX_DEPTH = 16;
const MAX_WS_BYTES = 256 * 1024;
const MAX_PREAUTH_CONNECTIONS = 16;
const MAX_QUEUED_BYTES = 512 * 1024;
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
    if (print) console.log('CaseLens pairing token created in owner-only .token; read it locally to pair.');
    return token;
  }
}
export async function rotateTokenFile(path, { print = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  await writeToken(path, token);
  if (print) console.log('CaseLens pairing token rotated in owner-only .token; read it locally to pair.');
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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
  const httpServer = http.createServer((request, response) => { response.writeHead(404); response.end(); });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_BYTES, clientTracking: true });
  const globalBucket = new Bucket(120, 30);
  const authBucket = new Bucket(40, 5);
  const upgradeBucket = new Bucket(60, 10);
  let activeRpc = 0;
  let preAuthConnections = 0;
  const sockets = new Set();
  const states = new Map();
  const closeState = state => {
    if (state.cleanup) return state.cleanup;
    state.closed = true;
    state.controller.abort(new Error('Connection closed'));
    state.cleanup = Promise.allSettled([...state.tunnels].map(id => tunnels.closeTunnel(id)));
    return state.cleanup;
  };
  const closeSocket = (ws, code, reason) => {
    const state = states.get(ws);
    const cleanup = state ? closeState(state) : Promise.resolve();
    ws.close(code, reason);
    return cleanup;
  };
  const revokeSockets = async (code, reason) => {
    await Promise.allSettled([...sockets].map(ws => closeSocket(ws, code, reason)));
  };
  const rejectUpgrade = (socket, status, text) => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  httpServer.on('upgrade', (request, socket, head) => {
    if (request.headers.origin !== expectedOrigin) { rejectUpgrade(socket, 403, 'Forbidden'); return; }
    if (!upgradeBucket.take() || preAuthConnections >= MAX_PREAUTH_CONNECTIONS) { rejectUpgrade(socket, 429, 'Too Many Requests'); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
  });
  wss.on('connection', ws => {
    const state = {
      authenticated: false, failures: 0, bucket: new Bucket(40, 10), active: 0,
      tunnels: new Set(), controller: new AbortController(), closed: false, cleanup: null,
      queue: Promise.resolve(), queuedBytes: 0
    };
    preAuthConnections++;
    sockets.add(ws);
    states.set(ws, state);
    const authTimer = setTimeout(() => { if (!state.authenticated) closeSocket(ws, 4401, 'Authentication timeout'); }, options.authTimeoutMs ?? 10_000);
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(authTimer);
      if (!state.authenticated) preAuthConnections--;
      sockets.delete(ws); states.delete(ws);
      closeState(state).catch(() => {});
    });
    const handleMessage = async (raw, isBinary) => {
      if (state.closed) return;
      if (isBinary) { closeSocket(ws, 1009, 'Binary frames are not supported'); return; }
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { closeSocket(ws, 1009, 'Malformed frame'); return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || !validDepth(msg)) { closeSocket(ws, 1009, 'Invalid or excessive depth'); return; }
      if (!sameSecret(msg.token, token)) {
        if (!authBucket.take()) { closeSocket(ws, 1008, 'Authentication rate limit'); return; }
        state.failures++;
        safeSend(ws, error(msg.id, -32001, 'Authentication failed'));
        await sleep(Math.min(1000, 25 * 2 ** Math.min(state.failures, 6)));
        closeSocket(ws, 4401, 'Re-pair required');
        return;
      }
      // Only authenticated traffic can spend the shared and per-client data buckets.
      if (!globalBucket.take() || !state.bucket.take()) { closeSocket(ws, 1008, 'Rate limit'); return; }
      if (!state.authenticated) { state.authenticated = true; preAuthConnections--; }
      state.failures = 0; clearTimeout(authTimer);
      if (msg.jsonrpc !== '2.0' || (typeof msg.id !== 'string' && typeof msg.id !== 'number') || typeof msg.method !== 'string') {
        closeSocket(ws, 1009, 'Invalid JSON-RPC envelope'); return;
      }
      if (state.active >= 4 || activeRpc >= 32) { safeSend(ws, error(msg.id, -32003, 'RPC concurrency limit')); return; }
      state.active++; activeRpc++;
      try {
        const params = msg.params ?? {};
        let result;
        switch (msg.method) {
          case 'ping': result = { ok: true }; break;
          case 'research/status': result = {available:await researchAvailable(),indexes:searchIndexes().names}; break;
          case 'research/search': result = await searchPublicIndex(params.queries, {signal:state.controller.signal}); break;
          case 'research/read-public': result = await readResearchPages(params.urls, {signal:state.controller.signal}); break;
          case 'tools/list': result = { tools: await mcp.listTools({ signal: state.controller.signal }) }; break;
          case 'tools/call': result = await mcp.callTool(params, { signal: state.controller.signal }); break;
          case 'mcp/servers/list': result = { servers: [...mcp.clients.keys()] }; break;
          case 'tunnel/open': {
            const id = randomUUID();
            state.tunnels.add(id);
            try {
              result = await tunnels.openTunnel(params, { id, signal: state.controller.signal });
              if (result.id && result.id !== id) {
                state.tunnels.add(result.id);
                if (state.closed) await tunnels.closeTunnel(result.id);
              }
              if (!result.id) state.tunnels.delete(id);
            } catch (cause) {
              if (!state.closed) state.tunnels.delete(id);
              throw cause;
            }
            break;
          }
          case 'tunnel/status': result = tunnels.tunnelStatus(params.id); break;
          case 'tunnel/close': await tunnels.closeTunnel(params.id); state.tunnels.delete(params.id); result = { status: 'down' }; break;
          default: safeSend(ws, error(msg.id, -32601, 'Method not found')); return;
        }
        safeSend(ws, { jsonrpc: '2.0', id: msg.id, result });
      } catch (cause) {
        const text = String(cause?.message ?? cause);
        safeSend(ws, error(msg.id, -32000, (typeof token === 'string' ? text.replaceAll(token, '[redacted]') : text).slice(0, 500)));
      } finally { state.active--; activeRpc--; }
    };
    ws.on('message', (raw, isBinary) => {
      if (state.closed) return;
      state.queuedBytes += raw.length;
      if (state.queuedBytes > MAX_QUEUED_BYTES) { closeSocket(ws, 1009, 'Queued data limit'); return; }
      state.queue = state.queue.then(() => handleMessage(raw, isBinary)).catch(() => {
        closeSocket(ws, 1009, 'Message processing failed');
      }).finally(() => { state.queuedBytes -= raw.length; });
    });
  });
  await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(options.port ?? 8765, host, resolve); });
  let rotationTimer;
  let tokenRevision = 0;
  let watchQueue = Promise.resolve();
  const applyExternalToken = async () => {
    const revision = tokenRevision;
    let next = null;
    try {
      next = (await readFile(tokenPath, 'utf8')).trim();
      if (!/^[A-Za-z0-9_-]{43}$/.test(next)) next = null;
    } catch { next = null; }
    if (revision !== tokenRevision || next === token) return;
    tokenRevision++;
    token = next;
    await revokeSockets(4401, next ? 'Token rotated; re-pair required' : 'Token unavailable; re-pair required');
  };
  const watcher = watch(dirname(tokenPath), (event, filename) => {
    if (filename && filename.toString() !== basename(tokenPath)) return;
    clearTimeout(rotationTimer);
    rotationTimer = setTimeout(() => {
      watchQueue = watchQueue.then(applyExternalToken).catch(() => {});
    }, 20);
  });
  watcher.on('error', () => {
    tokenRevision++;
    token = null;
    revokeSockets(4401, 'Token unavailable; re-pair required').catch(() => {});
  });
  return {
    port: httpServer.address().port,
    origin: expectedOrigin,
    reloadMcp: () => mcp.load(),
    async rotate() {
      const next = await rotateTokenFile(tokenPath, { print: options.printToken ?? false });
      tokenRevision++;
      token = next;
      await revokeSockets(4401, 'Token rotated; re-pair required');
      return token;
    },
    async close() {
      clearTimeout(rotationTimer); watcher.close();
      for (const ws of sockets) { const state = states.get(ws); if (state) await closeState(state); ws.terminate(); }
      await watchQueue;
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
