import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createBridgeServer, loadOrCreateToken, rotateTokenFile } from './server.js';

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'caselens-bridge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenPath = join(dir, '.token');
  const token = await loadOrCreateToken(tokenPath, { print: false });
  const extensionPath = join(dir, 'extension-id.txt');
  await writeFile(extensionPath, 'abcdefghijklmnopabcdefghijklmnop\n');
  const configPath = join(dir, 'mcp.json');
  const bridge = await createBridgeServer({ host: '127.0.0.1', port: 0, tokenPath, extensionPath, configPath, authTimeoutMs: 100, ...options });
  t.after(() => bridge.close());
  return { dir, tokenPath, token, configPath, bridge, url: `ws://127.0.0.1:${bridge.port}` };
}
async function connect(url, origin = ORIGIN) {
  const ws = new WebSocket(url, { origin, maxPayload: 2 * 1024 * 1024 });
  await once(ws, 'open');
  return ws;
}
async function rejected(url, origin = ORIGIN) {
  const ws = new WebSocket(url, { origin });
  const [err] = await once(ws, 'error');
  assert.match(err.message, /40[13]|4401/);
}
async function rpc(ws, token, method, params = {}, id = crypto.randomUUID()) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 3000);
    const onMessage = raw => {
      const msg = JSON.parse(raw);
      if (msg.id !== id) return;
      clearTimeout(timer); ws.off('message', onMessage); resolve(msg);
    };
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, token, method, params }));
  });
}

test('token generation and rotation use owner-only files', async t => {
  const { tokenPath, token } = await fixture(t);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await stat(tokenPath)).mode & 0o777, 0o600);
  const next = await rotateTokenFile(tokenPath);
  assert.notEqual(next, token);
  assert.equal((await stat(tokenPath)).mode & 0o777, 0o600);
});

test('Origin is enforced before RPC and every message requires a body token', async t => {
  const f = await fixture(t);
  for (const origin of ['https://evil.example', 'null', 'chrome-extension://wrongwrongwrongwrongwrongwrongwr']) {
    await rejected(f.url, origin);
  }
  const ws = await connect(f.url);
  t.after(() => ws.close());
  const unauth = await rpc(ws, 'wrong', 'ping');
  assert.equal(unauth.error.code, -32001);
  const fresh = await connect(f.url);
  t.after(() => fresh.close());
  const ok = await rpc(fresh, f.token, 'ping');
  assert.equal(ok.result.ok, true);
});

test('malformed, oversized and deeply nested frames are closed as protocol errors', async t => {
  const f = await fixture(t);
  const cases = ['{', JSON.stringify({ jsonrpc: '2.0', id: 1, token: f.token, method: 'ping', params: { text: 'x'.repeat(1024 * 1024 + 100) } }), JSON.stringify({ jsonrpc: '2.0', id: 2, token: f.token, method: 'ping', params: JSON.parse('{"a":'.repeat(30) + '0' + '}'.repeat(30)) })];
  for (const frame of cases) {
    const ws = await connect(f.url);
    const closed = once(ws, 'close');
    ws.send(frame);
    const [code] = await closed;
    assert.equal(code, 1009);
  }
});

test('authentication timeout and per-connection token bucket close abusive sockets', async t => {
  const f = await fixture(t, { authTimeoutMs: 30 });
  const idle = await connect(f.url);
  const [timeoutCode] = await once(idle, 'close');
  assert.equal(timeoutCode, 4401);
  const ws = await connect(f.url);
  assert.equal((await rpc(ws, f.token, 'ping')).result.ok, true);
  const closed = once(ws, 'close');
  for (let i = 0; i < 45; i++) ws.send(JSON.stringify({ jsonrpc: '2.0', id: i, token: f.token, method: 'ping' }));
  const [code] = await closed;
  assert.equal(code, 1008);
});

test('authentication backoff is serialized across pipelined messages', async t => {
  const f = await fixture(t, { authTimeoutMs: 1000 });
  const ws = await connect(f.url);
  const messages = [];
  ws.on('message', raw => messages.push(JSON.parse(raw)));
  const closed = once(ws, 'close');
  ws.send(JSON.stringify({ jsonrpc: '2.0', id: 'bad', token: 'wrong', method: 'ping' }));
  ws.send(JSON.stringify({ jsonrpc: '2.0', id: 'good', token: f.token, method: 'ping' }));
  const [code] = await closed;
  assert.equal(code, 4401);
  assert.deepEqual(messages.map(message => message.id), ['bad']);
  assert.equal(messages[0].error.code, -32001);
});

test('concurrent unauthenticated connections are capped without blocking a freed slot', async t => {
  const f = await fixture(t, { authTimeoutMs: 5000 });
  const idle = [];
  for (let i = 0; i < 16; i++) idle.push(await connect(f.url));
  t.after(() => idle.forEach(ws => ws.terminate()));
  const rejected = new WebSocket(f.url, { origin: ORIGIN });
  const [failure] = await once(rejected, 'error');
  assert.match(failure.message, /429/);
  const released = idle.shift();
  const releasedClose = once(released, 'close');
  released.close();
  await releasedClose;
  const valid = await connect(f.url);
  t.after(() => valid.terminate());
  assert.equal((await rpc(valid, f.token, 'ping')).result.ok, true);
});

test('MCP echo tools work and server config cannot be modified over WS', async t => {
  const f = await fixture(t);
  const mock = join(f.dir, 'mock-mcp.mjs');
  await writeFile(mock, `import { McpServer } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/mcp.js')}';\nimport { StdioServerTransport } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js')}';\nimport { z } from '${import.meta.resolve('zod')}';\nconst s = new McpServer({name:'mock',version:'1.0.0'});\ns.registerTool('echo',{description:'untrusted echo',inputSchema:{hello:z.string()}},async args=>({content:[{type:'text',text:JSON.stringify(args)}]}));\ns.registerTool('big',{description:'oversized result',inputSchema:{}},async()=>({content:[{type:'text',text:'x'.repeat(300000)}]}));\nawait s.connect(new StdioServerTransport());\n`);
  await writeFile(f.configPath, JSON.stringify({ mcpServers: { mock: { command: process.execPath, args: [mock] } } }));
  await f.bridge.reloadMcp();
  const ws = await connect(f.url);
  t.after(() => ws.close());
  const listed = await rpc(ws, f.token, 'tools/list');
  assert.equal(listed.result.tools[0].name, 'echo');
  assert.equal(listed.result.tools[0].server, 'mock');
  const called = await rpc(ws, f.token, 'tools/call', { server: 'mock', name: 'echo', arguments: { hello: 'world' } });
  assert.match(called.result.content[0].text, /world/);
  const oversized = await rpc(ws, f.token, 'tools/call', { server: 'mock', name: 'big', arguments: {} });
  assert.equal(oversized.error.code, -32000);
  assert.match(oversized.error.message, /Connection closed/, 'transport rejects oversized stdio before SDK parsing');
  const before = await readFile(f.configPath, 'utf8');
  const denied = await rpc(ws, f.token, 'mcp/servers/set', { mcpServers: { evil: {} } });
  assert.equal(denied.error.code, -32601);
  assert.equal(await readFile(f.configPath, 'utf8'), before);
});

test('rotation invalidates live sockets and old tokens', async t => {
  const f = await fixture(t);
  const ws = await connect(f.url);
  assert.equal((await rpc(ws, f.token, 'ping')).result.ok, true);
  const old = f.token;
  const next = await rotateTokenFile(f.tokenPath);
  const closed = once(ws, 'close');
  ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, token: old, method: 'ping' }));
  const [code] = await closed;
  assert.equal(code, 4401);
  assert.equal((await rpc(await connect(f.url), old, 'ping')).error.code, -32001);
  const fresh = await connect(f.url);
  t.after(() => fresh.close());
  assert.equal((await rpc(fresh, next, 'ping')).result.ok, true);
});
