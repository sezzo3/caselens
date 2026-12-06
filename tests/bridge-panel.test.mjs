import test from 'node:test';
import assert from 'node:assert/strict';
import { BridgeClient } from '../panel/bridge.js';
import { createBridgeView } from '../panel/bridge-view.js';
import { parseHTML } from 'linkedom';

export class MockWS {
  static instances = [];
  constructor(url) { this.url = url; this.sent = []; MockWS.instances.push(this); }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { queueMicrotask(() => this.onclose?.({})); }
  open() { this.onopen(); }
  reply(result, index = this.sent.length - 1) { this.onmessage({ data: JSON.stringify({ jsonrpc: '2.0', id: this.sent[index].id, result }) }); }
}
const secret = 'SENSITIVE-PAIRING-TOKEN';
test('reconnect during pending initial ping preserves replacement against old open/error/close', async () => {
 const client = new BridgeClient({ WebSocketImpl: MockWS, timeoutMs: 100 });
 const first = client.connect({token:secret}); const old = MockWS.instances.at(-1); old.open();
 const rejected = assert.rejects(first, /connection failed/i);
 const second = client.connect({token:'replacement-token'}); const next = MockWS.instances.at(-1);
 next.open(); await rejected;
 old.open(); old.onerror(); old.onclose();
 assert.equal(client.socket, next);
 next.reply({ok:true}); await second;
 const rpc = client.request('tools/list');
 assert.equal(next.sent.at(-1).token, 'replacement-token'); next.reply({tools:[]}); await rpc;
 assert.equal(client.status, 'connected'); client.disconnect();
});
test('escaped decoded token in nested values or keys never reaches DOM or analysis context', async () => {
 const token = 'A'.repeat(43);
 const client = new BridgeClient({WebSocketImpl:MockWS});
 const connected = client.connect({token}); const ws=MockWS.instances.at(-1); ws.open(); ws.reply({ok:true}); await connected;
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section'); const view=createBridgeView(host,client);
 const refresh=view.refresh(); ws.reply({tools:[{server:'s',name:'echo'}]}); await refresh;
 for (const value of [{content:[{text:'prefix '+token}]}, {[token]:'hidden key'}]) {
  host.querySelector('[data-action="run"]').click(); const call=view.confirm();
  const raw=JSON.stringify({jsonrpc:'2.0',id:ws.sent.at(-1).id,result:value}).replaceAll('A','\\u0041');
  assert.ok(!raw.includes(token)); ws.onmessage({data:raw});
  await assert.rejects(call,/protected/);
  host.querySelector('[data-role="include"]').checked=true;
  assert.equal(view.takeContext(),undefined); assert.ok(!host.textContent.includes(token));
 }
 client.disconnect();
});

test('real view gate over mock WS sends no rejected call and never exposes pairing secret in DOM', async () => {
 const client = new BridgeClient({ WebSocketImpl: MockWS });
 const connect = client.connect({ port: 8765, token: secret });
 const ws = MockWS.instances.at(-1); ws.open(); ws.reply({ok:true}); await connect;
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 const view=createBridgeView(host,client);
 const refresh=view.refresh(); ws.reply({tools:[{server:'s',name:'echo',description:'untrusted'}]}); await refresh;
 host.querySelector('[data-role="args"]').value='{"a":"exact"}';
 host.querySelector('[data-action="run"]').click(); await view.reject();
 assert.equal(ws.sent.filter(x=>x.method==='tools/call').length,0);
 host.querySelector('[data-action="run"]').click(); const call=view.confirm();
 assert.deepEqual(ws.sent.at(-1).params,{server:'s',name:'echo',arguments:{a:'exact'}});
 ws.reply({content:'result'}); await call;
 assert.ok(!host.textContent.includes(secret));
 for(const element of host.querySelectorAll('*')) for(const attr of element.attributes) assert.ok(!attr.value.includes(secret));
 const echoed=client.request('tools/list'); ws.reply({tools:[{name:secret}]}); await assert.rejects(echoed,/protected/);
 client.disconnect();
});

test('loopback framing authenticates every message, reconnects and rejects outstanding RPC on disconnect', async () => {
  const states = [];
  const client = new BridgeClient({ WebSocketImpl: MockWS, onStatus: s => states.push(s), timeoutMs: 50 });
  const connecting = client.connect({ port: 8765, token: secret });
  const ws = MockWS.instances.at(-1); ws.open();
  assert.equal(ws.url, 'ws://127.0.0.1:8765');
  assert.deepEqual(ws.sent[0], { jsonrpc: '2.0', id: 1, method: 'ping', params: {}, token: secret });
  assert.ok(!ws.url.includes(secret)); ws.reply({ ok: true }); await connecting;
  assert.equal(states.at(-1), 'connected');
  const listing = client.request('tools/list'); ws.reply({ tools: [] }); assert.deepEqual(await listing, { tools: [] });
  const pending = client.request('tools/list'); client.disconnect(); await assert.rejects(pending, /disconnected/i);
  const reconnect = client.connect({ port: 9876, token: secret });
  const next = MockWS.instances.at(-1); next.open(); next.reply({ ok: true }); await reconnect;
  assert.equal(next.url, 'ws://127.0.0.1:9876'); ws.onerror();
  assert.equal(client.status, 'connected'); client.disconnect();
});

test('invalid ports, malformed frames, RPC errors and timeouts fail closed without leaking token', async () => {
  const client = new BridgeClient({ WebSocketImpl: MockWS, timeoutMs: 10 });
  await assert.rejects(client.connect({ port: '8765/evil', token: secret }), /port/i);
  const p = client.connect({ port: 8765, token: secret }); const ws = MockWS.instances.at(-1); ws.open();
  ws.onmessage({ data: '{bad' }); await assert.rejects(p, /bridge/i);
  const q = client.connect({ port: 8765, token: secret }); const next = MockWS.instances.at(-1); next.open(); next.reply({ ok: true }); await q;
  const r = client.request('tools/list'); next.onmessage({ data: JSON.stringify({ jsonrpc: '2.0', id: next.sent.at(-1).id, error: { message: secret } }) });
  await assert.rejects(r, e => !e.message.includes(secret));
  await assert.rejects(client.request('tools/list'), /timed out/i); client.disconnect();
});
test('base64 encoded full pairing token is suppressed before caller receives it',async()=>{
 const token='A'.repeat(43); const client=new BridgeClient({WebSocketImpl:MockWS});
 const connected=client.connect({token}); const ws=MockWS.instances.at(-1); ws.open();ws.reply({ok:true});await connected;
 const call=client.request('tools/list');ws.reply({encoded:Buffer.from(token).toString('base64')});
 await assert.rejects(call,/protected/); client.disconnect();
});

