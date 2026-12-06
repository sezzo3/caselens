import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import ssh2 from 'ssh2';
const { Server, utils } = ssh2;
import { TunnelManager } from './tunnel.js';

const { generateKeyPairSync } = utils;
const base = { port: 0, user: 'test', authMode: 'password', password: 'secret', remoteHost: '127.0.0.1' };
async function sshService(t, key = generateKeyPairSync('ed25519').private, port = 0) {
  const allowed = new Set();
  let authAttempts = 0;
  const server = new Server({ hostKeys: [key] }, client => {
    client.on('authentication', ctx => {
      authAttempts++;
      if (ctx.method === 'password' && ctx.username === 'test' && ctx.password === 'secret') return ctx.accept();
      ctx.reject(['password']);
    });
    client.on('ready', () => client.on('tcpip', (accept, reject, info) => {
      if (!allowed.has(info.destPort)) return reject();
      const socket = accept();
      import('node:net').then(({ connect }) => {
        const upstream = connect(info.destPort, info.destIP);
        socket.pipe(upstream).pipe(socket);
      });
    }));
    client.on('error', () => {});
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { server, port: server.address().port, allow: port => allowed.add(port), authAttempts: () => authAttempts };
}
async function httpService(t) {
  const server = http.createServer((req, res) => res.end('through-ssh'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server.address().port;
}
async function fixture(t, key) {
  const dir = await mkdtemp(join(tmpdir(), 'caselens-tunnel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const remotePort = await httpService(t);
  const ssh = await sshService(t, key);
  ssh.allow(remotePort);
  const manager = new TunnelManager({ knownHostsPath: join(dir, 'known_hosts.json') });
  t.after(() => manager.closeAll());
  return { manager, remotePort, sshPort: ssh.port, ssh };
}
function get(port) {
  return new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/' }, res => {
    let body = ''; res.on('data', c => body += c); res.on('end', () => resolve(body));
  }).on('error', reject));
}

test('TOFU tunnel opens loopback forwarding, reports status and closes', async t => {
  const f = await fixture(t);
  const first = await f.manager.openTunnel({ ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort });
  assert.equal(first.status, 'confirmation-required');
  assert.match(first.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/, 'use the same unpadded base64 format as ssh-keygen');
  assert.equal(f.ssh.authAttempts(), 0, 'TOFU probe must not send credentials');
  const opened = await f.manager.openTunnel({ ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort, confirmFingerprint: first.fingerprint });
  assert.ok(opened.port > 0);
  assert.equal(opened.fingerprint, first.fingerprint);
  assert.equal(f.manager.tunnelStatus(opened.id).fingerprint, first.fingerprint);
  assert.equal(f.manager.tunnelStatus(opened.id).status, 'up');
  assert.equal(await get(opened.port), 'through-ssh');
  await f.manager.closeTunnel(opened.id);
  assert.equal(f.manager.tunnelStatus(opened.id).status, 'down');
});

test('forwarded listeners cap simultaneous local connections', async t => {
  const f = await fixture(t);
  const config = { ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort };
  const first = await f.manager.openTunnel(config);
  const opened = await f.manager.openTunnel({ ...config, confirmFingerprint: first.fingerprint });
  const sockets = [];
  for (let i = 0; i < 16; i++) {
    const socket = net.connect(opened.port, '127.0.0.1');
    socket.on('error', () => {});
    await once(socket, 'connect');
    sockets.push(socket);
  }
  t.after(() => sockets.forEach(socket => socket.destroy()));
  const extra = net.connect(opened.port, '127.0.0.1');
  extra.on('error', () => {});
  await once(extra, 'close');
  assert.equal(f.manager.tunnels.get(opened.id).forwarded, 16);
});

test('a changed host key hard-fails without silently accepting', async t => {
  const f = await fixture(t);
  const initial = await f.manager.openTunnel({ ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort });
  await f.manager.openTunnel({ ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort, confirmFingerprint: initial.fingerprint });
  await f.manager.closeAll();
  await new Promise(resolve => f.ssh.server.close(resolve));
  const changedService = await sshService(t, generateKeyPairSync('ed25519').private, f.sshPort);
  changedService.allow(f.remotePort);
  const changed = new TunnelManager({ knownHostsPath: f.manager.knownHostsPath });
  t.after(() => changed.closeAll());
  await assert.rejects(changed.openTunnel({ ...base, host: '127.0.0.1', port: f.sshPort, remotePort: f.remotePort }), /host key changed/i);
  const stored = JSON.parse(await readFile(f.manager.knownHostsPath, 'utf8'));
  assert.equal(stored['127.0.0.1:' + f.sshPort], initial.fingerprint);
});
