/** Deliberate, keyless lookups of bounded excerpts on two fixed HTTPS indexes.
 * No source result is fetched, rendered, or allowed to choose a request origin.
 */
const MAX_BYTES = 256 * 1024;
const MAX_TEXT = 3200;
const PAGE_SIZE = 4;
export const PUBLIC_INDEX_ORIGINS = Object.freeze(['https://en.wikipedia.org/*','https://www.federalregister.gov/*']);

function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, token => ({
    '&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'",'&nbsp;':' ',
  })[token]).replace(/\s+/g,' ').trim().slice(0,max);
}

function wikipedia(query) {
  const url = new URL('https://en.wikipedia.org/w/api.php');
  for (const [name, value] of Object.entries({action:'query',format:'json',formatversion:'2',generator:'search',
    gsrsearch:query,gsrnamespace:'0',gsrlimit:String(PAGE_SIZE),prop:'extracts|info',exintro:'1',explaintext:'1',
    exchars:String(MAX_TEXT),exlimit:String(PAGE_SIZE)})) url.searchParams.set(name,value);
  return url.href;
}
function federalRegister(query) {
  const url = new URL('https://www.federalregister.gov/api/v1/documents.json');
  url.searchParams.set('conditions[term]',query);
  url.searchParams.set('per_page',String(PAGE_SIZE));
  for (const field of ['title','abstract','html_url']) url.searchParams.append('fields[]',field);
  return url.href;
}

function wikipediaRows(data) {
  return (Array.isArray(data?.query?.pages) ? data.query.pages : [])
    .slice(0,PAGE_SIZE).sort((a,b)=>(a?.index||0)-(b?.index||0))
    .filter(page => page?.ns === 0 && Number.isSafeInteger(page?.lastrevid) && page.lastrevid > 0)
    .map(page => ({
      url:'https://en.wikipedia.org/w/index.php?oldid='+page.lastrevid,
      title:clean(page.title,180),text:clean(page.extract,MAX_TEXT),
    }));
}
function federalRows(data) {
  return (Array.isArray(data?.results) ? data.results : []).slice(0,PAGE_SIZE).map(row => ({
    url:row?.html_url,title:clean(row?.title,180),text:clean(row?.abstract,MAX_TEXT),
  }));
}
const indexes = [
  { name:'English Wikipedia', excerpt:'Encyclopedia introduction', url:wikipedia, rows:wikipediaRows },
  { name:'U.S. Federal Register', excerpt:'U.S. federal notice abstract', url:federalRegister, rows:federalRows },
];

export function publicIndexCitation(href) {
  if (typeof href !== 'string' || href.length > 600 || /[\u0000-\u0020\u007f]/.test(href)) return null;
  let url;
  try {url=new URL(href);}catch{return null;}
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
  if (url.origin === 'https://en.wikipedia.org' && url.pathname === '/w/index.php' && /^\?oldid=[1-9]\d{0,15}$/.test(url.search)) return url.href;
  if (url.origin === 'https://www.federalregister.gov' && !url.search &&
      /^\/documents\/\d{4}\/\d{2}\/\d{2}\/[A-Za-z0-9-]+\/[A-Za-z0-9%._~-]+\/?$/.test(url.pathname)) return url.href;
  return null;
}

async function boundedJson(url,{fetchImpl,signal}) {
  const timeout=AbortSignal.timeout(7500);
  const response=await fetchImpl(url,{
    method:'GET',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
    signal:signal?AbortSignal.any([signal,timeout]):timeout,
    headers:{Accept:'application/json','Api-User-Agent':'CaseLens/1.0 (https://baktiaya.com/work/caselens)'},
  });
  if(!response.ok || response.redirected || !/\bjson\b/i.test(response.headers.get('content-type') || '') ||
      (response.url && response.url!==url) || Number(response.headers.get('content-length'))>MAX_BYTES) {
    throw new Error('Index did not return a bounded JSON response.');
  }
  if(!response.body?.getReader) throw new Error('Index returned no response stream.');
  const stream=response.body.getReader(), decoder=new TextDecoder();
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await stream.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES)throw new Error('Index response exceeded its limit.');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }finally{
    void stream.cancel().catch(()=>{});
    stream.releaseLock();
  }
}

export async function searchPublicIndexes(queries,{fetchImpl=globalThis.fetch,signal}={}) {
  const terms=[...new Set(Array.isArray(queries)?queries.filter(term=>typeof term==='string')
    .map(term=>term.trim().slice(0,150)).filter(term=>term.length>0&&!/[\u0000-\u001f\u007f]/.test(term)):[])].slice(0,3);
  if(!terms.length)return {results:[],checked:[],unavailable:[]};
  const outcomes=await Promise.all(indexes.map(async index=>{
    const rows=new Map();
    let success=false;
    for(const term of terms){
      signal?.throwIfAborted();
      try{
        const data=await boundedJson(index.url(term),{fetchImpl,signal});
        if(!data || typeof data!== 'object' || data.error)throw new Error('Index error.');
        success=true;
        for(const row of index.rows(data)){
          const href=publicIndexCitation(row.url);
          if(href && row.title && row.text.length>=20 && !rows.has(href)){
            rows.set(href,{href,title:row.title,text:row.text,index:index.name,excerpt:index.excerpt});
          }
        }
      }catch{signal?.throwIfAborted();}
      if(rows.size>=PAGE_SIZE*2)break;
    }
    return {name:index.name,success,rows:[...rows.values()]};
  }));
  signal?.throwIfAborted();
  return {
    results:outcomes.flatMap(result=>result.rows),
    checked:outcomes.filter(result=>result.success).map(result=>result.name),
    unavailable:outcomes.filter(result=>!result.success).map(result=>result.name),
  };
}
