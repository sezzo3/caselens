import { toCoMentions, toTimeline } from '../src/adapters.js';
import { EXPORT_WARNING } from './export.js';
import { safeEvidenceUrl } from '../src/source-url.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[ch]);
const internal = (id,text,cls='') => `<a${cls ? ` class="${cls}"` : ''} href="#${id}">${escape(text)}</a>`;
const styles = `
:root{font:16px/1.55 system-ui,sans-serif;color:#182b3a;background:#f2f6fa;color-scheme:light}
*{box-sizing:border-box}body{margin:0}.wrap{max-width:1100px;margin:auto;padding:0 24px}header{background:#102c43;color:white;padding:34px 0 25px}.kicker{color:#bce1f4;font-size:.8rem;letter-spacing:.15em;text-transform:uppercase}h1{font-size:clamp(1.8rem,5vw,2.8rem);line-height:1.1;margin:.45rem 0;overflow-wrap:anywhere}nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}.pill{background:#e2edf5;border-radius:6px;padding:6px 12px;color:#153e5a;font-weight:650}a{color:#0e5c8d;text-underline-offset:.19em}a:focus-visible,summary:focus-visible{outline:3px solid #d38814;outline-offset:3px}
main section{background:white;padding:clamp(15px,4vw,34px);border:1px solid #d5e0e9;border-radius:12px;margin:18px 0;overflow-wrap:anywhere}h2,h3{line-height:1.2}h2{margin:.25rem 0 .5rem}p{margin:.4rem 0}.muted,figcaption,.warning{color:#496174}.record{border:1px solid #d7e1e9;border-radius:8px;padding:12px 15px;margin:10px 0;scroll-margin-top:12px}.record:target{outline:3px solid #d38814;background:#fff9ed}.record h3{margin:.15rem 0 .45rem;font-size:1.02rem}summary{font-weight:650;cursor:pointer;margin-top:.55rem}blockquote{margin:.6rem 0;border-inline-start:3px solid #79a1bb;padding:.2rem 0 .2rem .7rem}.source{font-size:.88rem;color:#496174}.timeline{list-style:none;border-inline-start:3px solid #79a1bb;margin-left:9px;padding-left:18px}.timeline li{position:relative}.timeline li:before{content:"";position:absolute;left:-26px;top:13px;border-radius:50%;width:12px;height:12px;background:#17628b}.date{font-size:.88rem;font-weight:750;color:#194d71}
.scroll{overflow:auto;margin:16px 0}table{border-collapse:collapse;min-width:max-content}td,th{border:1px solid #cfdee9;padding:5px 9px;text-align:center}th[scope=row]{text-align:left;max-width:280px}.hit a{display:block;min-width:34px;min-height:30px;padding:3px;color:#fff;background:#17628b;border-radius:4px}.hit{padding:3px}.graph{display:block;width:100%;max-width:900px;margin:auto}.graph a{outline:none}.graph a:focus circle,.graph a:hover circle{stroke:#d38814;stroke-width:5}.graph text{fill:white;font:bold 12px system-ui;pointer-events:none}figure{margin:10px 0}.bars{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.bars a{background:#e2edf5;padding:7px 11px;border-radius:5px}.chips{display:flex;flex-wrap:wrap;gap:8px;list-style:none;padding:0}.chips li a{display:block;background:#eef5fa;border-radius:5px;padding:4px 8px}.footer{padding:12px 0 26px;font-size:.88rem}
.overview{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin:16px 0}.overview div{border:1px solid #cfdee9;background:#f0f6fa;padding:10px;border-radius:6px}.overview dt{font-size:.8rem;color:#496174}.overview dd{margin:2px 0;font-size:1.25rem;font-weight:750}.subheading{margin:1.4rem 0 .4rem}.print-only{display:none}.note{font-size:.92rem}
/* Keep long headings readable without resorting to entity IDs. */
.heatmap thead th{vertical-align:bottom;background:#eef5fa}.heatmap-entity-name{display:inline-block;writing-mode:vertical-rl;transform:rotate(180deg);max-inline-size:155px;inline-size:max-content;white-space:normal;overflow-wrap:anywhere;text-align:start;font-size:.85rem;line-height:1.17}
.heatmap .hit{position:relative}.heatmap .hit:is(:hover,:focus-within){z-index:1}.count-preview{display:none;position:absolute;inset-block-end:calc(100% + 2px);inset-inline-start:0;width:max-content;max-width:min(220px,65vw);padding:6px 9px;border-radius:5px;background:#102c43;color:white;text-align:start;white-space:normal;overflow-wrap:anywhere;pointer-events:none;font-size:.8rem;line-height:1.3}
.heatmap .hit:nth-last-child(-n+5) .count-preview{inset-inline-start:auto;inset-inline-end:0}.hit:is(:hover,:focus-within) .count-preview{display:block}
.record:has(:target){outline:3px solid #d38814;background:#fff9ed}
.timeline-event summary{margin:0}.timeline-event summary .date{display:inline;margin-inline:6px 10px}.timeline-event-title{font-size:1.02rem}.timeline-event[open] summary{padding-bottom:6px;border-bottom:1px solid #d7e1e9}
.shared-passage .shared-entities{margin:.45rem 0;color:#244f68}.shared-entities strong{font-weight:750}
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
 blockquote,.source{overflow-wrap:anywhere}
 blockquote,.shared-passage{break-inside:avoid}
 details:not(.timeline-event)>summary{list-style:none}
 .timeline-event>summary{list-style:none}
 .timeline-event>summary::marker,.timeline-event>summary::-webkit-details-marker{display:none}
 .timeline-event>summary .date{display:block;margin:0 0 .25rem}
 .timeline-event::details-content{padding-top:.15rem}
 .record:target,.record:has(:target){outline:0;background:white}
 .footer{padding-bottom:0}
}
`;

export function createCaseHtml(record,extraction,{date=new Date()}={}) {
  const names=new Map(record.entities.map((entity,i)=>[entity.id,{name:entity.name,id:`entity-${i+1}`,number:i+1}]));
  const name=(id,fallback='Unknown')=>names.get(id)?.name || fallback;
  const blocks=Array.isArray(extraction)?extraction:extraction?.blocks || [];
  const sources=new Map(blocks.map(block=>[block.id,block]));
  const quoteBlock = (anchor) => {
    const from=sources.get(anchor.block_id);
    const href=safeEvidenceUrl(from?.sourceUrl);
    const location=[from?.pageNumber?`PDF page ${from.pageNumber}`:'',from?.evidenceRow,from?.evidenceColumn].filter(Boolean).join(' · ');
    return `<blockquote><span class="evidence-quote">${escape(anchor.quote)}</span><p class="source">${href ? `<a href="${escape(href)}" rel="noopener noreferrer" target="_blank">Open source</a>` : 'Source link unavailable'}${location?` · ${escape(location)}`:''}</p></blockquote>`;
  };
  const quotes = (anchors, target='') => !anchors?.length ? '' :
    `<details><summary>Source evidence (${anchors.length})</summary><div${target?` id="${target}"`:''}>${anchors.map(quoteBlock).join('')}</div></details>`;
  const card=(id,title,caption='',evidence=[],options={})=>
    `<article class="record" id="${id}"><h3>${escape(title)}</h3>${caption?`<p class="muted">${escape(caption)}</p>`:''}${quotes(evidence,options.evidenceTarget)}</article>`;
  const events=toTimeline(record);
  const timelineEvent=(event,i)=>{
    const label=event.date?(event.precision==='day'?event.date:`${event.date} (${event.precision} only)`):'Date not stated';
    return `<li><details class="record timeline-event" id="event-${i+1}"><summary><span class="date">${escape(label)}</span> <span class="timeline-event-title">${escape(event.description)}</span></summary>${event.evidence?.length?event.evidence.map(quoteBlock).join(''):'<p class="muted">No saved evidence.</p>'}</details></li>`;
  };
  const correlations=toCoMentions(record,extraction).cells.sort((a,b)=>b.count-a.count);
  const displayedPairs=correlations.slice(0,2000);

  // Every pair that shares a block can be recovered from that block's entity
  // set. Print that set with original evidence instead of enumerating N² pairs.
  const sharedBlocks=new Map();
  for (const entity of record.entities) {
    for (const anchor of entity.evidence_spans) {
      if (!sources.has(anchor.block_id)) continue;
      if (!sharedBlocks.has(anchor.block_id)) sharedBlocks.set(anchor.block_id,{entities:new Map(),anchors:new Map()});
      const group=sharedBlocks.get(anchor.block_id);
      group.entities.set(entity.id,entity.name);
      group.anchors.set(anchor.quote,anchor);
    }
  }
  const passageGroups=[...sharedBlocks.values()].filter(group=>group.entities.size>1)
    .sort((a,b)=>b.entities.size-a.entities.size);
  const printedGroups=passageGroups.slice(0,2000);
  const printedCorrelations=printedGroups.length?`<div class="print-only print-correlations"><h3 class="subheading">Shared passages</h3><p class="muted">Each passage appears once, with the entities linked to that passage and their saved evidence.</p>${printedGroups.length<passageGroups.length?`<p class="warning">Showing ${printedGroups.length} of ${passageGroups.length} shared passages. Use the raw case JSON for the complete saved record.</p>`:''}${printedGroups.map(group=>`<article class="record shared-passage"><h4 class="shared-entities">Entities in this passage</h4><p>${escape([...group.entities.values()].join(' · '))}</p>${[...group.anchors.values()].map(quoteBlock).join('')}</article>`).join('')}</div>`:'<p class="print-only">No saved co-mentions.</p>';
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
  const matrix=matrixIds.length?`<div class="scroll" tabindex="0" role="region" aria-label="Scrollable co-mention matrix"><table class="heatmap" aria-label="Clickable co-mention heatmap"><thead><tr><th scope="col">Entity</th>${matrixIds.map(id=>`<th scope="col">${internal(names.get(id).id,name(id),'heatmap-entity-name')}</th>`).join('')}</tr></thead><tbody>${matrixIds.map(id=>`<tr><th scope="row">${internal(names.get(id).id,name(id))}</th>${matrixIds.map(other=>{
    const pair=pairMap.get(JSON.stringify([id,other].sort()));
    if (!pair) return '<td>–</td>';
    const label=`${name(id)} and ${name(other)}: ${pair.count} shared ${pair.count===1?'passage':'passages'}`;
    return `<td class="hit"><a href="#${pair.id}-evidence" aria-label="${escape(label)}">${pair.count}</a><span class="count-preview" aria-hidden="true">${escape(label)}</span></td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`:'<p class="screen-only">No saved co-mentions.</p>';
  const tabs=[['overview','Overview'],['entities','Entities'],['timeline','Timeline'],['claims','Claims'],['correlations','Correlations']];
  const counts=[['Entities',record.entities.length],['Relationships',record.relations.length],['Events',events.length],['Claims',record.claims.length],['Shared pairs',correlations.length]];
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
<section id="timeline"><h2>Timeline</h2>${events.length?`<ol class="timeline">${events.map(timelineEvent).join('')}</ol>`:'<p>No saved events.</p>'}${internal('top','Back to top','back')}</section>
<section id="claims"><h2>Claims</h2><p class="muted">Attributed statements, not independently verified.</p>${record.claims.length?`<div class="bars">${['support','contradict','allege','neutral'].map(stance=>{
  const list=record.claims.map((c,i)=>({c,i})).filter(({c})=>c.stance===stance);
  return list.length?internal(`claim-${list[0].i+1}`,`${stance}: ${list.length}`):`<span>${stance}: 0</span>`;
}).join('')}</div>`:'<p>No saved claims.</p>'}${record.claims.map((c,i)=>card(`claim-${i+1}`,c.statement,`Speaker: ${name(c.made_by,'not named')} · Subject: ${name(c.about,'not named')} · ${c.stance}`,c.evidence)).join('')}${internal('top','Back to top','back')}</section>
<section id="correlations"><h2>Correlations</h2><p class="muted">Shared passages are not proof of a relationship. <span class="screen-only">Click a coloured count to see its evidence.</span></p>${matrix}${matrixIds.length?'<p class="muted screen-only">The heatmap shows up to 12 entities; more pairs are listed below.</p>':''}
${correlations.length>displayedPairs.length?`<p class="warning screen-only">Showing ${displayedPairs.length} of ${correlations.length} pairs. Use the raw case JSON for the complete saved record.</p>`:''}
<div class="screen-only">${displayedPairs.map((c,i)=>card(`pair-${i+1}`,`${name(c.source)} + ${name(c.target)}`,`${c.count} shared ${c.count===1?'passage':'passages'}`,c.evidence,{evidenceTarget:`pair-${i+1}-evidence`})).join('')}</div>${printedCorrelations}${internal('top','Back to top','back')}</section>
<footer class="footer muted">Generated locally by CaseLens. No scripts, remote assets or tracking.</footer></main></body></html>`;
}
