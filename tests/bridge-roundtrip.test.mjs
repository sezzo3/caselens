import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { BridgeClient } from '../panel/bridge.js';
import { createBridgeView } from '../panel/bridge-view.js';
class WS {
 static instances=[];
 constructor(url) { this.url=url; this.sent=[]; WS.instances.push(this); }
 send(text) { this.sent.push(JSON.parse(text)); }
 close() { queueMicrotask(() => this.onclose?.()); }
 reply(result) { this.onmessage({data:JSON.stringify({jsonrpc:'2.0',id:this.sent.at(-1).id,result})}); }
}
test('TOFU accept uses authenticated WS; reject dismisses an unallocated probe locally, never auto-accept', async()=>{
 for(const accept of [true,false]) {
 const client=new BridgeClient({WebSocketImpl:WS}); const connecting=client.connect({port:8765,token:'PRIVATE-TOKEN'});
 const ws=WS.instances.at(-1); ws.onopen(); ws.reply({ok:true}); await connecting;
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 const view=createBridgeView(host,client,{ssh:{host:'host.test',port:22,user:'u',auth:'agent',remotePort:11434}});
 view.openTunnel(); assert.equal(ws.sent.length,1);
 const first=view.confirm(); ws.reply({status:'confirmation-required',host:'host.test',port:22,fingerprint:'SHA256:abc'}); await first;
 assert.equal(ws.sent.length,2); assert.ok(host.querySelector('[role="dialog"]').textContent.includes('SHA256:abc'));
 const decision=accept?view.confirm():view.reject();
 assert.equal(ws.sent.at(-1).token,'PRIVATE-TOKEN');
 if(accept) { assert.equal(ws.sent.at(-1).params.confirmFingerprint,'SHA256:abc'); ws.reply({id:'t',status:'up',port:4321,fingerprint:'SHA256:abc'}); }
 else { assert.equal(ws.sent.length,2); assert.ok(!ws.sent.some(m=>m.params.confirmFingerprint)); }
 await decision; client.disconnect();
 }
});
test('SW connects lazily and accepts bridge RPC only from exact extension panel, not content scripts', async()=>{
 const oldChrome=globalThis.chrome, oldWS=globalThis.WebSocket; let listener;
 const prefix='chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/';
 globalThis.WebSocket=WS;
 globalThis.chrome={action:{onClicked:{addListener(){}}},runtime:{id:'id',getURL:p=>prefix+p,onInstalled:{addListener(){}},onMessage:{addListener(fn){listener=fn;}},sendMessage:async()=>{}},storage:{local:{get:async()=>({bridge:{enabled:true,port:8765,token:'SW-TOKEN'}})}},sidePanel:{}};
 try {
 const before=WS.instances.length; await import('../src/sw.js'); assert.equal(WS.instances.length,before);
 assert.equal(listener({type:'BRIDGE_CONNECT'},{id:'id',url:'https://evil.test',tab:{id:1}},()=>{}),false);
 assert.equal(listener({type:'BRIDGE_CONNECT'},{id:'id',url:prefix+'panel/other.html'},()=>{}),false);
 const sender={id:'id',url:prefix+'panel/index.html'};
 const connected=new Promise(resolve=>listener({type:'BRIDGE_CONNECT'},sender,resolve));
 await new Promise(resolve=>setImmediate(resolve)); const ws=WS.instances.at(-1); ws.onopen(); ws.reply({ok:true}); assert.equal((await connected).ok,true);
 const denied=await new Promise(resolve=>listener({type:'BRIDGE_RPC',method:'mcp/config/write'},sender,resolve)); assert.equal(denied.ok,false);
 ws.close(); await new Promise(resolve=>setImmediate(resolve));
 } finally {globalThis.chrome=oldChrome;globalThis.WebSocket=oldWS;}
});
