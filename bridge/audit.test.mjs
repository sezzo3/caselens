import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import ssh2 from 'ssh2';
import { createBridgeServer, loadOrCreateToken } from './server.js';
import { TunnelManager } from './tunnel.js';

const { Server, utils } = ssh2;
const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const base = { user: 'test', authMode: 'password', password: 'audit-secret', remoteHost: '127.0.0.1' };

async function sshService(t, key) {
  const allowed = new Set();
  let authAttempts = 0;
  const server = new Server({ hostKeys: [key] }, client => {
    client.on('authentication', context => {
      authAttempts++;
      if (context.method === 'password' && context.username === 'test' && context.password === 'audit-secret') return context.accept();
      context.reject(['password']);
    });
    client.on('ready', () => client.on('tcpip', (accept, reject, info) => {
      if (!allowed.has(info.destPort)) return reject();
      const stream = accept();
      const upstream = net.connect(info.destPort, info.destIP);
      stream.pipe(upstream).pipe(stream);
    }));
    client.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { server, port: server.address().port, allow: port => allowed.add(port), authAttempts: () => authAttempts };
}

async function httpService(t) {
  const server = http.createServer((request, response) => response.end('ok'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server.address().port;
}

async function serverFixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'caselens-bridge-audit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenPath = join(dir, '.token');
  const token = await loadOrCreateToken(tokenPath, { print: false });
  const bridge = await createBridgeServer({
    host: '127.0.0.1', port: 0, tokenPath, token, extensionId: 'abcdefghijklmnopabcdefghijklmnop',
    configPath: join(dir, 'mcp.json'), knownHostsPath: join(dir, 'known_hosts.json'),
    autoLoadMcp: false, authTimeoutMs: 5000, ...options
  });
  t.after(() => bridge.close());
  return { dir, tokenPath, token, bridge, url: `ws://127.0.0.1:${bridge.port}` };
}

async function connect(url) {
  const ws = new WebSocket(url, { origin: ORIGIN });
  await once(ws, 'open');
  return ws;
}

function request(ws, token, method = 'ping', params = {}) {
  const id = randomBytes(8).toString('hex');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('request timeout')), 3000);
    const onMessage = raw => {
      const msg = JSON.parse(raw);
      if (msg.id !== id) return;
      cleanup();
      resolve(msg);
    };
    const onClose = code => { cleanup(); reject(new Error(`closed ${code}`)); };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('close', onClose);
    };
    ws.on('message', onMessage);
    ws.on('close', onClose);
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, token, method, params }));
  });
}

test('concurrent first-use opens authenticate only the stored TOFU pin', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'caselens-tofu-race-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const remotePort = await httpService(t);
  const keyA = utils.generateKeyPairSync('ed25519').private;
  const keyB = utils.generateKeyPairSync('ed25519').private;
  const a = await sshService(t, keyA); a.allow(remotePort);
  const b = await sshService(t, keyB); b.allow(remotePort);

  const directA = new TunnelManager({ knownHostsPath: join(dir, 'direct-a.json') });
  const directB = new TunnelManager({ knownHostsPath: join(dir, 'direct-b.json') });
  await directA.hosts(); await directB.hosts();
  const fpA = await directA.probe({ ...base, host: '127.0.0.1', port: a.port, remotePort }, 'A');
  const fpB = await directB.probe({ ...base, host: '127.0.0.1', port: b.port, remotePort }, 'B');
  assert.notEqual(fpA, fpB);
  const initialAuthB = b.authAttempts();

  let forcedTarget;
  let probeConnections = 0;
  const proxy = net.createServer(client => {
    const target = forcedTarget ?? ((++probeConnections % 2) ? a.port : b.port);
    const upstream = net.connect(target, '127.0.0.1');
    client.pipe(upstream).pipe(client);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => proxy.close());

  const manager = new TunnelManager({ knownHostsPath: join(dir, 'known_hosts.json') });
  t.after(() => manager.closeAll());
  await manager.hosts();
  const originalProbe = manager.probe.bind(manager);
  const originalConnect = manager.connect.bind(manager);
  let probes = 0;
  let connects = 0;
  let releaseFirst;
  const firstCanFinish = new Promise(resolve => { releaseFirst = resolve; });
  const releaseTimer = setTimeout(releaseFirst, 100);
  t.after(() => clearTimeout(releaseTimer));
  manager.probe = async (...args) => {
    const number = ++probes;
    const fingerprint = await originalProbe(...args);
    if (number === 1) await firstCanFinish;
    if (number === 2) releaseFirst();
    return fingerprint;
  };
  manager.connect = async (...args) => {
    const number = ++connects;
    const previous = forcedTarget;
    forcedTarget = number === 1 ? a.port : b.port;
    try { return await originalConnect(...args); }
    finally { forcedTarget = previous; }
  };

  const config = { ...base, host: '127.0.0.1', port: proxy.address().port, remotePort };
  const [confirmed, concurrent] = await Promise.allSettled([
    manager.openTunnel({ ...config, confirmFingerprint: fpA }),
    manager.openTunnel(config)
  ]);
  assert.equal(confirmed.status, 'fulfilled');
  assert.equal(confirmed.value.status, 'up');
  assert.equal(concurrent.status, 'rejected');
  assert.match(concurrent.reason.message, /host key changed/i);
  assert.equal(b.authAttempts(), initialAuthB, 'the non-pinned key must never reach SSH authentication');
  const stored = JSON.parse(await readFile(manager.knownHostsPath, 'utf8'));
  assert.equal(stored[`127.0.0.1:${proxy.address().port}`], fpA);
});

test('unauthenticated clients cannot starve a valid client', async t => {
  const fixture = await serverFixture(t);
  const attackers = await Promise.all([connect(fixture.url), connect(fixture.url), connect(fixture.url)]);
  t.after(() => attackers.forEach(ws => ws.terminate()));
  for (const ws of attackers) {
    for (let i = 0; i < 40; i++) ws.send(JSON.stringify({ jsonrpc: '2.0', id: i, token: 'wrong', method: 'ping' }));
  }
  await sleep(5);
  const victim = await connect(fixture.url);
  t.after(() => victim.terminate());
  const response = await request(victim, fixture.token);
  assert.equal(response.result.ok, true);
});

test('rotation during a slow open cancels work and closes the reserved tunnel', async t => {
  let finishOpen;
  let markOpenStarted;
  const openStarted = new Promise(resolve => { markOpenStarted = resolve; });
  const closeCalls = [];
  const tunnels = {
    openTunnel: (config, { id = 'orphan' } = {}) => new Promise(resolve => { finishOpen = () => resolve({ id }); markOpenStarted(); }),
    closeTunnel: async id => { closeCalls.push(id); },
    closeAll: async () => {}, tunnelStatus: () => ({})
  };
  const mcp = { load: async () => {}, close: async () => {} };
  const fixture = await serverFixture(t, { tunnels, mcp });
  const ws = await connect(fixture.url);
  const response = request(ws, fixture.token, 'tunnel/open').catch(() => null);
  await openStarted;
  await fixture.bridge.rotate();
  await once(ws, 'close');
  finishOpen();
  await sleep(20);
  assert.equal(closeCalls.length, 1, 'the id reserved before open must be closed during rotation');
  assert.equal(await response, null);
});

test('directory watching handles repeated atomic rotations and deletion revokes the token', async t => {
  const fixture = await serverFixture(t);
  const atomicRotate = async token => {
    const temp = join(fixture.dir, 'replacement');
    await writeFile(temp, token + '\n', { mode: 0o600 });
    await rename(temp, fixture.tokenPath);
    await sleep(150);
  };
  const token2 = randomBytes(32).toString('base64url');
  await atomicRotate(token2);
  const ws2 = await connect(fixture.url);
  assert.equal((await request(ws2, token2)).result.ok, true);
  ws2.terminate();

  const token3 = randomBytes(32).toString('base64url');
  await atomicRotate(token3);
  const ws3 = await connect(fixture.url);
  assert.equal((await request(ws3, token3)).result.ok, true);
  ws3.terminate();

  const wsOld = await connect(fixture.url);
  assert.equal((await request(wsOld, token2)).error.code, -32001);
  await rm(fixture.tokenPath);
  await sleep(150);
  const wsDeleted = await connect(fixture.url);
  assert.equal((await request(wsDeleted, token3)).error.code, -32001);
});
