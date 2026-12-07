import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { safeEvidenceUrl } from '../src/source-url.js';

const MAX_HTML=750_000;
const DEFAULT_CHROME=process.platform==='darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : process.platform==='win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : 'chromium';

export function researchUrl(raw){
  const clean=safeEvidenceUrl(raw);
  if(!clean) return null;
  const url=new URL(clean);
  if (url.protocol!=='https:' || url.port || !url.hostname.includes('.') ||
      /^\d[\d.]+$/.test(url.hostname) || url.hostname.includes(':') ||
      /\.(?:local|localhost|internal|test|invalid|onion|lan|home\.arpa)\.?$/i.test(url.hostname)) return null;
  url.hash='';
  return url;
}

export function publicIPv4(ip){
  if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const [a,b,c,d]=ip.split('.').map(Number);
  return [a,b,c,d].every(n=>n<=255) && a>0 && a<224 &&
    ![10,127].includes(a) && !(a===100 && b>=64 && b<=127) &&
    !(a===169 && b===254) && !(a===172 && b>=16 && b<=31) &&
    !(a===192 && (b===168 || b===0 || (b===88 && c===99))) &&
    !(a===198 && (b===18 || b===19 || (b===51 && c===100))) &&
    !(a===203 && b===0 && c===113);
}

function stopOnAbort(work, signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason || new Error('Cancelled'));
    signal.addEventListener('abort',abort,{once:true});
    work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

export function robotsAllows(raw,path){
  const groups=[];
  let group=null;
  for(const line of raw.split(/\r?\n/)){
    const match=/^\s*([^:]+):\s*([^#]*)/.exec(line);
    if(!match)continue;
    const key=match[1].trim().toLowerCase(), value=match[2].trim();
    if(key==='user-agent'){
      if(!group || group.rules.length){group={agents:[],rules:[]};groups.push(group);}
      group.agents.push(value.toLowerCase());
    }else if(group && (key==='allow'||key==='disallow') && value){
      if(value.length>512 || (value.match(/\*/g)||[]).length>3 || group.rules.length>=2000) return false;
      group.rules.push({allow:key==='allow',value});
    }
  }
  const exact=groups.filter(entry=>entry.agents.includes('caselens'));
  const applicable=exact.length?exact:groups.filter(entry=>entry.agents.includes('*'));
  let best;
  for (const rule of applicable.flatMap(entry=>entry.rules)){
    const terminal=rule.value.endsWith('$');
    const rawRule=terminal?rule.value.slice(0,-1):rule.value;
    const escaped=rawRule.split('*').map(piece=>piece.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&')).join('.*');
    if(!new RegExp('^'+escaped+(terminal?'$':'')).test(path))continue;
    const length=rawRule.replaceAll('*','').length;
    if(!best || length>best.length || (length===best.length&&rule.allow))best={length,allow:rule.allow};
  }
  return best?.allow!==false;
}

function pinnedRequest(url,ip,signal,{robots=false}={}){
  return new Promise((resolve,reject)=>{
    const req=request(url,{
      signal,method:'GET', family:4,
      lookup:(_,opts,done)=>opts.all ? done(null,[{address:ip,family:4}]) : done(null,ip,4),
      headers:{'Accept':robots?'text/plain':'text/html,application/xhtml+xml','Accept-Encoding':'identity','User-Agent':'CaseLens'},
    },response=>{
      if(robots && [404,410].includes(response.statusCode)){response.resume();resolve('');return;}
      const type=response.headers['content-type']||'';
      if(response.statusCode!==200 || !(robots ? /^text\/plain\b/i.test(type) : /^text\/html\b|^application\/xhtml\+xml\b/i.test(type))){
        response.resume(); reject(new Error('Source unavailable or requires browser access')); return;
      }
      const buffers=[];let total=0;
      response.on('error',reject);
      response.on('data',chunk=>{
        total+=chunk.length;
        if(total>(robots?65536:MAX_HTML)){response.destroy(new Error('Source exceeded limit')); return;}
        buffers.push(chunk);
      });
      response.on('end',()=>resolve(Buffer.concat(buffers).toString('utf8')));
    });
    req.on('error',reject);
    req.end();
  });
}

async function readPublicPage(url,signal){
  const addresses=await stopOnAbort(lookup(url.hostname,{all:true,family:4}),signal);
  signal.throwIfAborted();
  if(!addresses.length || addresses.some(record=>!publicIPv4(record.address))) throw new Error('Not a public source');
  const ip=addresses[0].address;
  const policy=await pinnedRequest(new URL('/robots.txt',url),ip,signal,{robots:true});
  if(!robotsAllows(policy,url.pathname+url.search)) throw new Error('Source does not allow automated reading');
  const html=await pinnedRequest(url,ip,signal);
  if(/<title[^>]*>\s*(?:access denied|just a moment|verify you are human|attention required)/i.test(html)) throw new Error('Source requires human access');
  return html;
}

export async function chromiumText(html, signal, binary){
  const profile=await mkdtemp(join(tmpdir(),'caselens-research-'));
  let child;
  try {
    signal.throwIfAborted();
    child=spawn(binary,['--headless','--no-first-run','--disable-background-networking',
      '--disable-component-update','--disable-sync','--disable-default-apps',
      '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>',
      '--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-pipe',
      '--user-data-dir='+profile,'about:blank'],
      {stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true});
    const text=await new Promise((resolve,reject)=>{
      let sequence=0, buffer='', done=false, sessionId;
      const waiting=new Map();
      function finish(error,value){
        if(done)return;done=true;signal.removeEventListener('abort',abort);
        if(error)reject(error);else resolve(value);
      }
      function abort(){finish(signal.reason || new Error('Cancelled'));}
      signal.addEventListener('abort',abort,{once:true});
      child.once('error',()=>finish(new Error('Headless Chromium did not start')));
      child.once('exit',()=>finish(new Error('Headless Chromium closed')));
      child.stdio[3].on('error',()=>finish(new Error('Headless Chromium input closed')));
      child.stdio[4].on('data',data=>{
        buffer+=data.toString('utf8');
        if(buffer.length>1_100_000){finish(new Error('Browser response exceeded limit'));return;}
        for(let index=buffer.indexOf('\0');index!==-1;index=buffer.indexOf('\0')){
          let message;
          try {message=JSON.parse(buffer.slice(0,index));} catch {finish(new Error('Unreadable browser response'));return;}
          buffer=buffer.slice(index+1);
          const callback=waiting.get(message.id);
          if(!callback)continue;
          waiting.delete(message.id);
          if(message.error)callback.reject(new Error('Browser command failed'));else callback.resolve(message.result);
        }
      });
      const rpc=(method,params={},session)=>new Promise((resolve,reject)=>{
        const id=++sequence;waiting.set(id,{resolve,reject});
        child.stdio[3].write(JSON.stringify({id,method,params,...(session?{sessionId:session}:{})})+'\0');
      });
      void (async()=>{
        const target=await rpc('Target.createTarget',{url:'about:blank'});
        sessionId=(await rpc('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
        await rpc('Network.enable',{},sessionId);
        await rpc('Network.setBlockedURLs',{urls:['*']},sessionId);
        await rpc('Emulation.setScriptExecutionDisabled',{value:true},sessionId);
        const frame=(await rpc('Page.getFrameTree',{},sessionId)).frameTree.frame.id;
        const policy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'">';
        await rpc('Page.setDocumentContent',{frameId:frame,html:'<!doctype html>'+policy+html},sessionId);
        const rendered=await rpc('Runtime.evaluate',{expression:`(() => {
          const main=document.querySelector('article, main') || document.body;
          if (!main) return '';
          for (const node of main.querySelectorAll('script,style,nav,header,footer,aside,form,noscript')) node.remove();
          return main.innerText.replace(/\\s+/g,' ').trim().slice(0, 12000);
        })()`,returnByValue:true},sessionId);
        finish(null,rendered.result?.value || '');
      })().catch(error=>finish(error));
      if(signal.aborted)abort();
    });
    return text;
  } finally {
    if(child?.pid && child.exitCode===null){
      const exited=new Promise(resolve=>child.once('exit',resolve));
      child.kill('SIGKILL');
      await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,400))]);
    }
    await rm(profile,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
  }
}

export async function researchAvailable(binary=process.env.CASELENS_CHROME_BINARY||DEFAULT_CHROME){
  if (isAbsolute(binary)) {
    try { await access(binary); return true; } catch { return false; }
  }
  for (const directory of (process.env.PATH||'').split(process.platform==='win32'?';':':')) {
    if(!directory || !isAbsolute(directory)) continue;
    try { await access(join(directory,binary)); return true; } catch {}
  }
  return false;
}
let globalReaders=0;
export async function readResearchPages(rawUrls,{signal,binary=process.env.CASELENS_CHROME_BINARY||DEFAULT_CHROME,read=readPublicPage,render=chromiumText}={}){
  if(!Array.isArray(rawUrls) || rawUrls.length<1 || rawUrls.length>3) throw new Error('Choose up to three public sources');
  if(globalReaders>=2) throw new Error('Source reader busy');
  const urls=[...new Set(rawUrls)].map(researchUrl).filter(Boolean);
  globalReaders++;
  try{
    const bounded=signal?AbortSignal.any([signal,AbortSignal.timeout(10500)]):AbortSignal.timeout(10500);
    return await Promise.all(urls.map(async url=>{
      try{
        const html=await read(url,bounded);
        const text=await render(html,bounded,binary);
        return {url:url.href,text:text.slice(0,12000)};
      }catch{return {url:url.href,text:''};}
    }));
  } finally {globalReaders--;}
}

async function searchJson(url, parent){
  const timeout=AbortSignal.timeout(3600);
  const signal=parent?AbortSignal.any([parent,timeout]):timeout;
  const response=await fetch(url,{signal,redirect:'error',credentials:'omit',
    headers:{Accept:'application/json','User-Agent':'CaseLens public research (https://baktiaya.com/privacy)'}});
  if(!response.ok || !response.body) throw new Error('Search index unavailable');
  const reader=response.body.getReader();
  let size=0, text=''; const decoder=new TextDecoder();
  try {
    while(true){
      const chunk=await reader.read(); if(chunk.done)break;
      size+=chunk.value.byteLength;
      if(size>350_000){await reader.cancel();throw new Error('Search index response exceeded limit');}
      text+=decoder.decode(chunk.value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally { reader.releaseLock(); }
}
export function searchIndexes(){
  const endpoint=process.env.CASELENS_SEARXNG_URL;
  if(!endpoint)return {names:['GDELT news','English Wikipedia']};
  try{
    const url=new URL(endpoint);
    if(url.username||url.password||url.search||url.hash ||
      !(url.protocol==='https:' || (url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname)))) {
      return {names:['GDELT news','English Wikipedia']};
    }
    return {names:['Configured SearXNG','GDELT news','English Wikipedia'],endpoint:url.href};
  }catch{return {names:['GDELT news','English Wikipedia']};}
}
let searches=0;
export async function searchPublicIndex(input,{signal,lookupJson=searchJson,indexes=searchIndexes()}={}){
  if(!Array.isArray(input) || !input.length || input.length>3 ||
     input.some(q=>typeof q!=='string'||!q.trim()||q.length>150||/[\u0000-\u001f\u007f]/.test(q))) throw new Error('Invalid public search terms');
  if(searches>=2)throw new Error('Research search is busy');
  searches++;
  try{
    const terms=[...new Set(input.map(q=>q.trim()))];
    const jobs=terms.flatMap(term=>{
      const news=new URL('https://api.gdeltproject.org/api/v2/doc/doc');
      for(const [key,value] of Object.entries({query:term,mode:'ArtList',maxrecords:'15',format:'json'}))news.searchParams.set(key,value);
      const wiki=new URL('https://en.wikipedia.org/w/api.php');
      for(const [key,value] of Object.entries({action:'query',list:'search',srsearch:term,srlimit:'5',srnamespace:'0',format:'json'}))wiki.searchParams.set(key,value);
      const engines=[
        {index:'GDELT news',url:news, map:x=>Array.isArray(x?.articles)?x.articles:[]},
        {index:'English Wikipedia',url:wiki,map:x=>(Array.isArray(x?.query?.search)?x.query.search:[]).flatMap(row=>Number.isInteger(row.pageid)?[{url:'https://en.wikipedia.org/wiki/'+encodeURIComponent(String(row.title||'').replace(/ /g,'_')),title:row.title}]:[])},
      ];
      if(indexes.endpoint){
        const searx=new URL(indexes.endpoint);searx.searchParams.set('q',term);searx.searchParams.set('format','json');
        engines.unshift({index:'Configured SearXNG',url:searx,map:x=>Array.isArray(x?.results)?x.results:[]});
      }
      return engines.map(async engine=>{
        try{return {index:engine.index,results:engine.map(await lookupJson(engine.url,signal)).slice(0,15)};}
        catch{return {index:engine.index,results:[],unavailable:true};}
      });
    });
    const batches=await Promise.all(jobs), seen=new Set(), results=[], checked=new Set(), unavailable=new Set();
    for(const batch of batches){
      (batch.unavailable?unavailable:checked).add(batch.index);
      for(const row of batch.results){
        const url=researchUrl(row?.url);
        if(!url || seen.has(url.href) || results.length>=40)continue;
        seen.add(url.href);
        results.push({url:url.href,title:String(row.title||url.hostname).slice(0,180),index:batch.index});
      }
    }
    return {results,checked:[...checked],unavailable:[...unavailable].filter(index=>!checked.has(index))};
  } finally {searches--;}
}
