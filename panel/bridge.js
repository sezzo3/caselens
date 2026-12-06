/** Loopback-only JSON-RPC transport. No diagnostics ever contain wire data. */
export class BridgeClient {
  #token = '';
  constructor({ WebSocketImpl = globalThis.WebSocket, onStatus = () => {}, timeoutMs = 15000 } = {}) {
    this.WS = WebSocketImpl; this.onStatus = onStatus; this.timeoutMs = timeoutMs;
    this.pending = new Map(); this.sequence = 0; this.socket = null; this.status = 'disconnected';
  }
  setStatus(status) { this.status = status; this.onStatus(status); }
  async connect({ port = 8765, token }) {
    if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid bridge port');
    if (typeof token !== 'string' || !token) throw new Error('Pair bridge in options');
    this.disconnect(); this.#token = token;
    const socket = new this.WS(`ws://127.0.0.1:${Number(port)}`); this.socket = socket;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = () => { if (!settled) { settled = true; reject(new Error('Bridge connection failed')); } };
      const openingTimer = setTimeout(() => { fail(); if (socket !== this.socket) return; this.disconnect(); this.setStatus('error'); }, this.timeoutMs);
      socket.onopen = async () => {
        if (socket !== this.socket || settled) return;
        try {
          await this.request('ping');
          if (socket !== this.socket) throw new Error('Disconnected');
          clearTimeout(openingTimer); settled = true; this.setStatus('connected'); resolve();
        } catch { clearTimeout(openingTimer); fail(); if (socket !== this.socket) return; this.disconnect(); this.setStatus('error'); }
      };
      socket.onmessage = event => {
        if (socket !== this.socket) return;
        try {
          // Post-delivery UTF-16 code-unit guard, not a transport/buffering byte cap.
          if (typeof event.data !== 'string' || event.data.length > 524288) throw new Error();
          const frame = JSON.parse(event.data);
          if (!frame || frame.jsonrpc !== '2.0' || !Object.hasOwn(frame, 'id') ||
              (Object.hasOwn(frame, 'result') === Object.hasOwn(frame, 'error'))) throw new Error();
          const entry = this.pending.get(frame.id); if (!entry || entry.socket !== socket) return;
          clearTimeout(entry.timer); this.pending.delete(frame.id);
          // Canonical JSON checks decoded string values AND keys, including Unicode escapes.
          if ([this.#token, btoa(this.#token), btoa(this.#token).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')].some(secret => JSON.stringify(frame).includes(secret))) { entry.reject(new Error('Bridge response contained protected data')); return; }
          frame.error ? entry.reject(new Error('Bridge request rejected')) : entry.resolve(frame.result);
        } catch { this.disconnect(); this.setStatus('error'); }
      };
      socket.onclose = () => {
        clearTimeout(openingTimer); fail();
        if (socket === this.socket) this.disconnect();
      };
      socket.onerror = () => { clearTimeout(openingTimer); fail(); if (socket !== this.socket) return; this.disconnect(); this.setStatus('error'); };
    });
  }
  request(method, params = {}) {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error('Bridge disconnected'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (socket !== this.socket) return; this.pending.delete(id); reject(new Error('Bridge request timed out')); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, socket });
      try { socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params, token: this.#token })); }
      catch { clearTimeout(timer); this.pending.delete(id); reject(new Error('Bridge send failed')); }
    });
  }
  disconnect() {
    const socket = this.socket; this.socket = null; this.#token = '';
    for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('Bridge disconnected')); }
    this.pending.clear(); socket?.close(); this.setStatus('disconnected');
  }
}
