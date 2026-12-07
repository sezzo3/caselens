import { toCoMentions, toTimeline } from '../src/adapters.js';
import { EXPORT_WARNING } from './export.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[ch]);
function sourceLink(value) {
  try {
    const url = new URL(value);
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
const internal = (id,text,cls='') => `<a${cls ? ` class="${cls}"` : ''} href="#${id}">${escape(text)}</a>`;
const styles = `
:root{font:16px/1.55 system-ui,sans-serif;color:#182b3a;background:#f2f6fa;color-scheme:light}
*{box-sizing:border-box}body{margin:0}.wrap{max-width:1100px;margin:auto;padding:0 24px}header{background:#102c43;color:white;padding:34px 0 25px}.kicker{color:#bce1f4;font-size:.8rem;letter-spacing:.15em;text-transform:uppercase}h1{font-size:clamp(1.8rem,5vw,2.8rem);line-height:1.1;margin:.45rem 0;overflow-wrap:anywhere}nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}.pill{background:#e2edf5;border-radius:6px;padding:6px 12px;color:#153e5a;font-weight:650}a{color:#0e5c8d;text-underline-offset:.19em}a:focus-visible,summary:focus-visible{outline:3px solid #d38814;outline-offset:3px}
main section{background:white;padding:clamp(15px,4vw,34px);border:1px solid #d5e0e9;border-radius:12px;margin:18px 0;overflow-wrap:anywhere}h2,h3{line-height:1.2}h2{margin:.25rem 0 .5rem}p{margin:.4rem 0}.muted,figcaption,.warning{color:#496174}.record{border:1px solid #d7e1e9;border-radius:8px;padding:12px 15px;margin:10px 0;scroll-margin-top:12px}.record:target{outline:3px solid #d38814;background:#fff9ed}.record h3{margin:.15rem 0 .45rem;font-size:1.02rem}summary{font-weight:650;cursor:pointer;margin-top:.55rem}blockquote{margin:.6rem 0;border-inline-start:3px solid #79a1bb;padding:.2rem 0 .2rem .7rem}.source{font-size:.88rem;color:#496174}.timeline{list-style:none;border-inline-start:3px solid #79a1bb;margin-left:9px;padding-left:18px}.timeline li{position:relative}.timeline li:before{content:"";position:absolute;left:-26px;top:13px;border-radius:50%;width:12px;height:12px;background:#17628b}.date{font-size:.88rem;font-weight:750;color:#194d71}
.scroll{overflow:auto;margin:16px 0}table{border-collapse:collapse;min-width:max-content}td,th{border:1px solid #cfdee9;padding:5px 9px;text-align:center}th[scope=row]{text-align:left;max-width:280px}.hit a{display:block;min-width:34px;min-height:30px;padding:3px;color:#fff;background:#17628b;border-radius:4px}.hit{padding:3px}.graph{display:block;width:100%;max-width:900px;margin:auto}.graph a{outline:none}.graph a:focus circle,.graph a:hover circle{stroke:#d38814;stroke-width:5}.graph text{fill:white;font:bold 12px system-ui;pointer-events:none}figure{margin:10px 0}.bars{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.bars a{background:#e2edf5;padding:7px 11px;border-radius:5px}.chips{display:flex;flex-wrap:wrap;gap:8px;list-style:none;padding:0}.chips li a{display:block;background:#eef5fa;border-radius:5px;padding:4px 8px}.footer{padding:12px 0 26px;font-size:.88rem}
.overview{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin:16px 0}.overview div{border:1px solid #cfdee9;background:#f0f6fa;padding:10px;border-radius:6px}.overview dt{font-size:.8rem;color:#496174}.overview dd{margin:2px 0;font-size:1.25rem;font-weight:750}.source-index{padding-left:1.25rem}.source-index li{margin:.45rem 0}.source-address{font-size:.82rem;color:#496174;overflow-wrap:anywhere}.subheading{margin:1.4rem 0 .4rem}.print-only{display:none}.note{font-size:.92rem}
@page{size:A4;margin:14mm}
@media print{
 :root{font-size:10pt;line-height:1.4;background:white;color:#152a39}
 body{background:white}.wrap{max-width:none;padding:0}
 header{background:white;color:#182b3a;padding:0 0 5mm;border-bottom:2px solid #17628b}
 .kicker{color:#244f68}h1{font-size:24pt}
 nav{display:flex;gap:4px;margin:3mm 0}.pill{padding:0 7px 0 0;background:none}
 .back,.scroll,.screen-only{display:none}.print-only{display:block}
 .overview{break-inside:avoid;gap:4px}.overview div{padding:5px}.overview dd{font-size:13pt}
 main section{border:0;border-radius:0;padding:4mm 0;margin:2mm 0}
 main section+section{border-top:1px solid #a5b7c3}
 h2,h3,summary{break-after:avoid}p,li,blockquote{orphans:2;widows:2}
 .record{break-inside:auto;padding:3mm;margin:2mm 0;border-radius:3px}
 .graph{max-height:77mm}.graph text{fill:#fff}
 figure{break-inside:avoid}.chips{gap:3px}.chips li a{padding:0 5px}
 details::details-content{content-visibility:visible!important;display:block!important}
 blockquote,.source,.source-index li{overflow-wrap:anywhere}
 .print-pairs{width:100%;min-width:0;table-layout:fixed}.print-pairs th:first-child{width:61%}.print-pairs th:nth-child(2){width:12%}.print-pairs th[scope=row]{text-align:left}.print-pairs td,.print-pairs th{padding:3px 5px;overflow-wrap:anywhere}.print-pairs tr{break-inside:avoid}.print-pairs thead{display:table-header-group}.record:target{outline:0;background:white}
 .footer{padding-bottom:0}
}
`;

export function createCaseHtml(record,extraction,{date=new Date()}={}) {
  const names=new Map(record.entities.map((entity,i)=>[entity.id,{name:entity.name,id:`entity-${i+1}`,number:i+1}]));
  const name=(id,fallback='Unknown')=>names.get(id)?.name || fallback;
  const blocks=Array.isArray(extraction)?extraction:extraction?.blocks || [];
  const sources=new Map(blocks.map(block=>[block.id,block]));
  const sourceIndex=new Map();
  const registerSource=(raw,title)=>{
    const href=sourceLink(raw);
    if (!href) return;
    if (!sourceIndex.has(href)) sourceIndex.set(href,{href,title:title || href,number:sourceIndex.size+1});
    else if (title && sourceIndex.get(href).title===href) sourceIndex.get(href).title=title;
  };
  for (const analysis of record.analyses || []) registerSource(analysis.pageProvenance?.url,analysis.pageProvenance?.title);
  for (const block of blocks) registerSource(block.sourceUrl);
  const quoteBlock = (anchor) => {
      const from=sources.get(anchor.block_id);
      const source=sourceIndex.get(sourceLink(from?.sourceUrl));
      const location=[from?.pageNumber?`PDF page ${from.pageNumber}`:'',from?.evidenceRow,from?.evidenceColumn].filter(Boolean).join(' · ');
      return `<blockquote>${escape(anchor.quote)}<p class="source">${source ? `${internal('source-'+source.number,'Source '+source.number)} · <a href="${escape(source.href)}" rel="noopener noreferrer" target="_blank">Open source</a>` : 'Source link unavailable'}${location?` · ${escape(location)}`:''}</p></blockquote>`;
  };
  const quotes = (anchors, open=false) => !anchors?.length ? '' :
    `<details${open?' open':''}><summary>Source evidence (${anchors.length})</summary>${anchors.map(quoteBlock).join('')}</details>`;
  const card=(id,title,caption='',evidence=[],options={})=>
    `<article class="record" id="${id}">${options.date?`<p class="date">${escape(options.date)}</p>`:''}<h3>${escape(title)}</h3>${caption?`<p class="muted">${escape(caption)}</p>`:''}${quotes(evidence,options.open)}</article>`;
  const events=toTimeline(record);
  const correlations=toCoMentions(record,extraction).cells.sort((a,b)=>b.count-a.count);
  const displayedPairs=correlations.slice(0,2000);
  const printEvidence=new Map();
  const printedPairs=displayedPairs.map(pair=>{
    const ids=pair.evidence.map(anchor=>{
      const key=JSON.stringify([anchor.block_id,anchor.quote]);
      if (!printEvidence.has(key)) printEvidence.set(key,{id:printEvidence.size+1,anchor});
      return printEvidence.get(key).id;
    });
    return `<tr><th scope="row">${escape(name(pair.source))} + ${escape(name(pair.target))}</th><td>${pair.count}</td><td>${ids.map(id=>internal('shared-evidence-'+id,'E'+id)).join(', ') || '–'}</td></tr>`;
  }).join('');
  const printedPairIndex=printedPairs?`<div class="print-only"><p class="muted">The pair-by-pair list below replaces the wide heatmap on paper. Repeated evidence is printed once.</p><table class="print-pairs"><thead><tr><th scope="col">Entity pair</th><th scope="col">Shared</th><th scope="col">Evidence</th></tr></thead><tbody>${printedPairs}</tbody></table><h3 class="subheading">Shared evidence register</h3>${[...printEvidence.values()].map(({id,anchor})=>`<article class="record" id="shared-evidence-${id}"><h3>E${id}</h3>${quoteBlock(anchor)}</article>`).join('')}</div>`:'';
  const pairMap=new Map(displayedPairs.map((c,i)=>[JSON.stringify([c.source,c.target].sort()),{...c,id:`pair-${i+1}`}]));
  const matrixIds=[...new Set(displayedPairs.flatMap(c=>[c.source,c.target]))].slice(0,12);
  const shownNodes=record.entities.slice(0,24);
  const coordinates=new Map(shownNodes.map((e,i)=>{
    const angle=2*Math.PI*i/Math.max(shownNodes.length,1)-Math.PI/2;
    return [e.id,shownNodes.length===1?[400,164]:[400+290*Math.cos(angle),164+112*Math.sin(angle)]];
  }));
  const graph = shownNodes.length ? `<figure><svg class="graph" viewBox="0 0 800 330" aria-label="Entity relationship graph">${record.relations.map((rel,i)=>{
    const a=coordinates.get(rel.source),b=coordinates.get(rel.target);
    return a&&b?`<a href="#relation-${i+1}" aria-label="${escape(rel.label)}"><title>${escape(rel.label)}</title><line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#7898ae" stroke-width="4"/></a>`:'';
  }).join('')}${shownNodes.map(e=>{
    const [x,y]=coordinates.get(e.id);const n=names.get(e.id);
    return `<a href="#${n.id}" aria-label="${escape(n.name)}"><title>${escape(n.name)}</title><circle cx="${x}" cy="${y}" r="14" fill="#17628b"/><text x="${x}" y="${y+4}" text-anchor="middle">${n.number}</text></a>`;
  }).join('')}</svg><figcaption>${record.entities.length>shownNodes.length?'The graph shows up to 24 entities; all saved entities are listed below.':'Select a node or relationship to see its evidence.'}</figcaption></figure><ul class="chips">${shownNodes.map(e=>{const n=names.get(e.id);return `<li>${internal(n.id,`${n.number}. ${n.name}`)}</li>`;}).join('')}</ul>` : '<p>No saved entities.</p>';
  const matrix=matrixIds.length?`<div class="scroll"><table aria-label="Clickable co-mention heatmap"><thead><tr><th scope="col">Entity</th>${matrixIds.map(id=>`<th scope="col" title="${escape(name(id))}">${internal(names.get(id).id,names.get(id).number)}</th>`).join('')}</tr></thead><tbody>${matrixIds.map(id=>`<tr><th scope="row">${internal(names.get(id).id,`${names.get(id).number}. ${name(id)}`)}</th>${matrixIds.map(other=>{
    const pair=pairMap.get(JSON.stringify([id,other].sort()));
    return pair?`<td class="hit"><a href="#${pair.id}" aria-label="${escape(`${name(id)} and ${name(other)}: ${pair.count} shared passages`)}">${pair.count}</a></td>`:'<td>–</td>';
  }).join('')}</tr>`).join('')}</tbody></table></div>`:'<p>No saved co-mentions.</p>';
  const tabs=[['overview','Overview'],['entities','Entities'],['timeline','Timeline'],['claims','Claims'],['correlations','Correlations'],['sources','Sources']];
  const counts=[['Entities',record.entities.length],['Relationships',record.relations.length],['Events',events.length],['Claims',record.claims.length],['Shared pairs',correlations.length],['Sources',sourceIndex.size]];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(record.name)} | CaseLens</title><style>${styles}</style></head>
<body><header id="top"><div class="wrap"><div class="kicker">CaseLens / Case report</div><h1>${escape(record.name)}</h1><p>${escape(date.toISOString().slice(0,10))} UTC · ${record.analyses?.length || 0} saved analyses</p></div></header>
<div class="wrap"><nav aria-label="Report sections">${tabs.map(([id,title])=>internal(id,title,'pill')).join('')}</nav><p class="warning">${escape(EXPORT_WARNING)} The report itself works offline. Source links require a connection.</p><p class="muted note screen-only">For a PDF, open this report in Chrome and choose Print → Save as PDF. Evidence is expanded in the print version.</p></div>
<main class="wrap">
<section id="overview"><h2>Case overview</h2><dl class="overview">${counts.map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${value}</dd></div>`).join('')}</dl><p class="muted note">This report contains saved model findings and quoted evidence. Check the original sources before treating findings as facts.</p></section>
<section id="entities"><h2>Entities and relationships</h2>${graph}
${record.entities.length?'<h3 class="subheading">Entity directory</h3>':''}
${record.entities.map((e,i)=>card(`entity-${i+1}`,`${i+1}. ${e.name}`,`${e.type} · ${e.mentions} mentions`,e.evidence_spans)).join('')}
${record.relations.length?'<h3 class="subheading">Relationship evidence</h3>':''}${record.relations.map((r,i)=>card(`relation-${i+1}`,`${name(r.source)} → ${name(r.target)}`,r.label,r.evidence)).join('')}${internal('top','Back to top','back')}</section>
<section id="timeline"><h2>Timeline</h2>${events.length?`<ol class="timeline">${events.map((e,i)=>`<li>${card(`event-${i+1}`,e.description,'',e.evidence,{date:e.date?(e.precision==='day'?e.date:`${e.date} (${e.precision} only)`):'Date not stated',open:true})}</li>`).join('')}</ol>`:'<p>No saved events.</p>'}${internal('top','Back to top','back')}</section>
<section id="claims"><h2>Claims</h2><p class="muted">Attributed statements, not independently verified.</p>${record.claims.length?`<div class="bars">${['support','contradict','allege','neutral'].map(stance=>{
  const list=record.claims.map((c,i)=>({c,i})).filter(({c})=>c.stance===stance);
  return list.length?internal(`claim-${list[0].i+1}`,`${stance}: ${list.length}`):`<span>${stance}: 0</span>`;
}).join('')}</div>`:'<p>No saved claims.</p>'}${record.claims.map((c,i)=>card(`claim-${i+1}`,c.statement,`Speaker: ${name(c.made_by,'not named')} · Subject: ${name(c.about,'not named')} · ${c.stance}`,c.evidence)).join('')}${internal('top','Back to top','back')}</section>
<section id="correlations"><h2>Correlations</h2><p class="muted">Shared passages are not proof of a relationship. <span class="screen-only">Click a coloured count to see its evidence.</span></p>${matrix}${matrixIds.length?'<p class="muted screen-only">The heatmap shows up to 12 entities; more pairs are listed below.</p>':''}
${correlations.length>displayedPairs.length?`<p class="warning">Showing ${displayedPairs.length} of ${correlations.length} pairs. Use the raw case JSON for the complete saved record.</p>`:''}
<div class="screen-only">${displayedPairs.map((c,i)=>card(`pair-${i+1}`,`${name(c.source)} + ${name(c.target)}`,`${c.count} shared ${c.count===1?'passage':'passages'}`,c.evidence)).join('')}</div>${printedPairIndex}${internal('top','Back to top','back')}</section>
<section id="sources"><h2>Source register</h2>${sourceIndex.size?`<ol class="source-index">${[...sourceIndex.values()].map(({href,title,number})=>`<li id="source-${number}"><a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(title)}</a>${title===href?'':`<div class="source-address">${escape(href)}</div>`}</li>`).join('')}</ol>`:'<p>No saved source links.</p>'}${internal('top','Back to top','back')}</section>
<footer class="footer muted">Generated locally by CaseLens. No scripts, remote assets or tracking.</footer></main></body></html>`;
}
