import ssh2 from 'ssh2';
const { Client } = ssh2;
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';

const portNumber = value => Number.isInteger(value) && value > 0 && value < 65536;
const safeError = error => String(error?.message ?? error).replace(/(password|passphrase)\s*[:=]\s*\S+/gi, '$1=[redacted]').slice(0, 300);

export class TunnelManager {
  constructor({ knownHostsPath, hostKeyProvider } = {}) {
    this.knownHostsPath = knownHostsPath;
    this.hostKeyProvider = hostKeyProvider;
    this.tunnels = new Map();
    this.knownHosts = null;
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
  async probe(config, address) {
    return new Promise(async (resolve, reject) => {
      const client = new Client();
      let fingerprint, hardError;
      const done = error => { client.end(); error ? reject(error) : resolve(fingerprint); };
      const verifier = hash => {
        fingerprint = `SHA256:${hash}`;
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
      } catch (error) { reject(error); }
    });
  }
  async connect(config, expected) {
    return new Promise((resolve, reject) => {
      const client = new Client();
      let hardError;
      const verifier = hash => {
        const actual = `SHA256:${hash}`;
        if (actual !== expected) { hardError = new Error('SSH host key changed; refusing connection'); return false; }
        return true;
      };
      client.on('ready', () => resolve(client));
      client.on('error', error => reject(hardError ?? new Error(safeError(error))));
      client.connect(this.sshOptions(config, verifier));
    });
  }
  async openTunnel(config) {
    if (config?.authMode === 'keyfile') config = { ...config, privateKey: await readFile(config.keyPath) };
    const address = `${config?.host}:${config?.port}`;
    const hosts = await this.hosts();
    const fingerprint = await this.probe(config, address);
    if (!hosts[address]) {
      if (config.confirmFingerprint !== fingerprint) return { status: 'confirmation-required', host: config.host, port: config.port, fingerprint };
      hosts[address] = fingerprint;
      await this.saveHosts();
    }
    const ssh = await this.connect(config, fingerprint);
    const id = randomUUID();
    const remoteHost = config.remoteHost ?? '127.0.0.1';
    const listener = createServer(socket => {
      ssh.forwardOut('127.0.0.1', 0, remoteHost, config.remotePort, (error, stream) => {
        if (error) { socket.destroy(); return; }
        socket.on('error', () => stream.destroy()); stream.on('error', () => socket.destroy());
        socket.pipe(stream).pipe(socket);
      });
    });
    const state = { id, status: 'down', lastError: null, port: null, host: config.host, remotePort: config.remotePort, listener, ssh };
    this.tunnels.set(id, state);
    ssh.on('error', error => { state.status = 'down'; state.lastError = safeError(error); listener.close(); });
    ssh.on('close', () => { if (state.status !== 'down') { state.status = 'down'; state.lastError ??= 'SSH connection closed'; } listener.close(); });
    await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
    state.port = listener.address().port; state.status = 'up';
    return { id, status: state.status, port: state.port, host: state.host, remotePort: state.remotePort };
  }
  tunnelStatus(id) {
    const tunnel = this.tunnels.get(id);
    if (!tunnel) return { id, status: 'down', lastError: 'Unknown tunnel' };
    const { status, lastError, port, host, remotePort } = tunnel;
    return { id, status, lastError, port, host, remotePort };
  }
  async closeTunnel(id) {
    const tunnel = this.tunnels.get(id);
    if (!tunnel) return;
    tunnel.status = 'down'; tunnel.lastError = null;
    tunnel.ssh.end();
    await new Promise(resolve => tunnel.listener.close(() => resolve()));
  }
  async closeAll() { await Promise.allSettled([...this.tunnels.keys()].map(id => this.closeTunnel(id))); }
}
