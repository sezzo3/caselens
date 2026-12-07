import { isVisible, normalizeText, visibleText } from './quality.js';

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote', 'pre', 'figcaption', 'dt', 'dd', 'time']);
const TYPE = { blockquote: 'quote', pre: 'code', figcaption: 'caption' };
const MEDIA = new Set(['img', 'picture', 'source', 'svg', 'video', 'audio', 'iframe', 'embed', 'object', 'canvas']);

function typeOf(element) {
  return TYPE[element.localName] || element.localName;
}

function positionalPath(element, root) {
  const parts = [];
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter((item) => item.localName === current.localName)
      : [current];
    parts.unshift(`${current.localName}:nth-of-type(${siblings.indexOf(current) + 1})`);
    if (current === root) break;
  }
  return parts.join(' > ');
}

const INLINE = new Set(['a','abbr','b','bdi','bdo','br','cite','code','data','del','dfn','em','i','ins','kbd','mark','q','ruby','rt','s','samp','small','span','strong','sub','sup','u','var','wbr']);
const SKIP = new Set([...MEDIA,'script','style','template','noscript','nav','table','button','input','select','textarea','form']);

/** Walk visible DOM in order. Preserve inline text runs on both sides of blocks. */
export function extractBlocks(root, options = {}) {
  if (!root?.querySelectorAll) return [];
  const excluded=new Set(options.exclude||[]);
  const blocks=[];
  let previousText;
  const sourceUrl=options.url || root.ownerDocument?.location?.href || 'https://example.invalid/';
  const skip = element => excluded.has(element) || SKIP.has(element.localName) || !isVisible(element,options.styleOf);
  function emit(element,text,type='p'){
    if(!text || text===previousText)return;
    previousText=text;
    blocks.push({id:`b${blocks.length}`,type,text,path:positionalPath(element,root),sourceUrl,pageNumber:null});
  }
  function inlineText(node){
    if(node.nodeType===3)return node.nodeValue||'';
    if(node.nodeType!==1 || skip(node))return '';
    if(node.localName==='br')return ' ';
    if(node.localName==='time')return visibleText(node,options.styleOf);
    return Array.from(node.childNodes||[]).map(inlineText).join('');
  }
  function walk(element,depth=0){
    if(depth>=100 || skip(element))return;
    if(BLOCK_TAGS.has(element.localName)){
      const code=element.localName==='pre';
      emit(element,code?(element.textContent||'').replace(/\r\n?/g,'\n').trim():visibleText(element,options.styleOf),typeOf(element));
      return;
    }
    let run='';
    const flush=()=>{emit(element,normalizeText(run));run='';};
    for(const node of element.childNodes||[]){
      if(node.nodeType===3 || (node.nodeType===1 && (INLINE.has(node.localName)||node.localName==='time'))){
        run+=inlineText(node);
      }else if(node.nodeType===1 && !skip(node)){
        flush();walk(node,depth+1);
      }
    }
    flush();
  }
  walk(root);
  return blocks;
}

export default extractBlocks;
