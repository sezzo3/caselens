import ssh2 from 'ssh2';
const { Client } = ssh2;
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';

const MAX_FORWARDED_CONNECTIONS = 16;
const portNumber = value => Number.isInteger(value) && value > 0 && value < 65536;
const safeError = error => String(error?.message ?? error).replace(/(password|passphrase)\s*[:=]\s*\S+/gi, '$1=[redacted]').slice(0, 300);
const openSSHFingerprint = hex => `SHA256:${Buffer.from(hex, 'hex').toString('base64').replace(/=+$/, '')}`;
const cancelled = () => new Error('Tunnel opening cancelled');

export class TunnelManager {
  constructor({ knownHostsPath, hostKeyProvider } = {}) {
    this.knownHostsPath = knownHostsPath;
    this.hostKeyProvider = hostKeyProvider;
    this.tunnels = new Map();
    this.knownHosts = null;
    this.addressLocks = new Map();
  }
  async hosts() {
    if (this.knownHosts) return this.knownHosts;
    try { this.knownHosts = JSON.parse(await readFile(this.knownHostsPath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; this.knownHosts = {}; }
    return this.knownHosts;
  }
  async saveHosts() {
    await mkdir(dirname(this.knownHostsPath), { recursive: true, mode: 0o700 });
    const temp = `${this.knownHostsPath}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(this.knownHosts, null, 2), { mode: 0o600 });
    await rename(temp, this.knownHostsPath);
    await chmod(this.knownHostsPath, 0o600);
  }
  sshOptions(config, verifier) {
    if (!config || typeof config.host !== 'string' || !portNumber(config.port) || typeof config.user !== 'string' || !portNumber(config.remotePort)) throw new Error('Invalid SSH tunnel parameters');
    const options = { host: config.host, port: config.port, username: config.user, readyTimeout: 10_000, hostHash: 'sha256', hostVerifier: verifier, keepaliveInterval: 15_000 };
    if (config.authMode === 'agent') options.agent = process.env.SSH_AUTH_SOCK;
    else if (config.authMode === 'password') options.password = config.password;
    else if (config.authMode === 'keyfile') {
      if (typeof config.keyPath !== 'string') throw new Error('keyPath required');
      options.privateKey = config.privateKey;
      if (config.passphrase) options.passphrase = config.passphrase;
    } else throw new Error('Unsupported SSH auth mode');
    return options;
  }
  async probe(config, address, signal) {
    return new Promise(async (resolve, reject) => {
      const client = new Client();
      let fingerprint, hardError, settled = false;
      const done = error => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        client.end();
        error ? reject(error) : resolve(fingerprint);
      };
      const onAbort = () => done(cancelled());
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const verifier = hash => {
        fingerprint = openSSHFingerprint(hash);
        const known = this.knownHosts[address];
        if (known && known !== fingerprint) { hardError = new Error('SSH host key changed; refusing connection'); return false; }
        return Boolean(known); // Unknown TOFU keys abort before SSH authentication.
      };
      try {
        if (config.authMode === 'keyfile') config = { ...config, privateKey: await readFile(config.keyPath) };
        client.on('ready', () => done());
        client.on('error', error => {
          if (fingerprint && !hardError && !this.knownHosts[address]) done();
          else done(hardError ?? new Error(safeError(error)));
        });
        client.connect(this.sshOptions(config, verifier));
      } catch (error) { done(error); }
    });
  }
  async connect(config, expected, signal) {
    return new Promise((resolve, reject) => {
      const client = new Client();
      let hardError, settled = false;
      const done = (error, value) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        if (error) client.end();
        error ? reject(error) : resolve(value);
      };
      const onAbort = () => done(cancelled());
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const verifier = hash => {
        const actual = openSSHFingerprint(hash);
        if (actual !== expected) { hardError = new Error('SSH host key changed; refusing connection'); return false; }
        return true;
      };
      client.on('ready', () => done(null, client));
      client.on('error', error => done(hardError ?? new Error(safeError(error))));
      try { client.connect(this.sshOptions(config, verifier)); }
      catch (error) { done(error); }
    });
  }
  async openTunnel(config, { id = randomUUID(), signal } = {}) {
    const address = `${config?.host}:${config?.port}`;
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener('abort', onAbort, { once: true });
    const state = {
      id, status: 'opening', lastError: null, port: null,
      host: config?.host, remotePort: config?.remotePort,
      listener: null, ssh: null, controller, forwarded: 0, sockets: new Set()
    };
    this.tunnels.set(id, state); // Reserve synchronously, before any await.
    const previous = this.addressLocks.get(address) ?? Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    this.addressLocks.set(address, current);
    try {
      await previous;
      if (controller.signal.aborted) throw cancelled();
      const result = await this.openTunnelLocked(config, state);
      if (!result.id) this.tunnels.delete(id);
      return result;
    } catch (error) {
      await this.closeTunnel(id);
      this.tunnels.delete(id);
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      release();
      if (this.addressLocks.get(address) === current) this.addressLocks.delete(address);
    }
  }
  async openTunnelLocked(config, state) {
    const { id, controller } = state;
    const signal = controller.signal;
    if (config?.authMode === 'keyfile') config = { ...config, privateKey: await readFile(config.keyPath) };
    const address = `${config?.host}:${config?.port}`;
    const hosts = await this.hosts();
    const fingerprint = await this.probe(config, address, signal);
    state.fingerprint = fingerprint;
    if (!hosts[address]) {
      if (config.confirmFingerprint !== fingerprint) return { status: 'confirmation-required', host: config.host, port: config.port, fingerprint };
      hosts[address] = fingerprint;
      await this.saveHosts();
    }
    const ssh = await this.connect(config, fingerprint, signal);
    state.ssh = ssh;
    if (signal.aborted) throw cancelled();
    const remoteHost = config.remoteHost ?? '127.0.0.1';
    const listener = createServer(socket => {
      if (state.forwarded >= MAX_FORWARDED_CONNECTIONS || state.status === 'down') { socket.destroy(); return; }
      state.forwarded++;
      state.sockets.add(socket);
      socket.on('close', () => { state.forwarded--; state.sockets.delete(socket); });
      ssh.forwardOut('127.0.0.1', 0, remoteHost, config.remotePort, (error, stream) => {
        if (error) { socket.destroy(); return; }
        socket.on('error', () => stream.destroy()); stream.on('error', () => socket.destroy());
        socket.pipe(stream).pipe(socket);
      });
    });
    state.listener = listener;
    ssh.on('error', error => {
      state.status = 'down'; state.lastError = safeError(error);
      if (listener.listening) listener.close();
    });
    ssh.on('close', () => {
      if (state.status !== 'down') { state.status = 'down'; state.lastError ??= 'SSH connection closed'; }
      if (listener.listening) listener.close();
    });
    await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
    if (signal.aborted) throw cancelled();
    state.port = listener.address().port; state.status = 'up';
    return { id, status: state.status, port: state.port, host: state.host, remotePort: state.remotePort, fingerprint: state.fingerprint };
  }
  tunnelStatus(id) {
    const tunnel = this.tunnels.get(id);
    if (!tunnel) return { id, status: 'down', lastError: 'Unknown tunnel' };
    const { status, lastError, port, host, remotePort, fingerprint } = tunnel;
    return { id, status, lastError, port, host, remotePort, fingerprint };
  }
  async closeTunnel(id) {
    const tunnel = this.tunnels.get(id);
    if (!tunnel) return;
    tunnel.status = 'down'; tunnel.lastError = null;
    tunnel.controller.abort(cancelled());
    for (const socket of tunnel.sockets) socket.destroy();
    tunnel.ssh?.end();
    if (tunnel.listener?.listening) await new Promise(resolve => tunnel.listener.close(() => resolve()));
  }
  async closeAll() { await Promise.allSettled([...this.tunnels.keys()].map(id => this.closeTunnel(id))); }
}
