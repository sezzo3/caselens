/** Pure projections from validated analysis JSON to chart-ready data. */

const copyEvidence = (evidence = []) => evidence.map((anchor) => ({ ...anchor }));

export function toEntityGraph(analysis) {
  return {
    nodes: analysis.entities.map((entity) => ({
      id: entity.id, name: entity.name, type: entity.type, mentions: entity.mentions,
      confidence: entity.confidence, evidence: copyEvidence(entity.evidence_spans),
    })),
    links: analysis.relations.map((relation) => ({
      source: relation.source, target: relation.target, label: relation.label,
      kind: relation.kind, confidence: relation.confidence, evidence: copyEvidence(relation.evidence),
    })),
  };
}

const DATE_PARTS = { day: 3, month: 2, year: 1 };
const PRECISION_ORDER = { day: 0, month: 1, year: 2, unknown: 3 };

function chronologicalKey(event) {
  if (event.date_precision === 'unknown') return [Infinity, Infinity, Infinity];
  const parts = event.date.split('-').map(Number);
  return [parts[0], parts[1] || 1, parts[2] || 1];
}

export function toTimeline(analysis) {
  return analysis.events.map((event, index) => ({ event, index }))
    .sort((left, right) => {
      const a = chronologicalKey(left.event);
      const b = chronologicalKey(right.event);
      for (let part = 0; part < DATE_PARTS.day; part += 1) {
        if (a[part] !== b[part]) return a[part] - b[part];
      }
      return PRECISION_ORDER[left.event.date_precision] - PRECISION_ORDER[right.event.date_precision]
        || left.index - right.index;
    })
    .map(({ event }) => ({
      id: event.id, date: event.date, precision: event.date_precision,
      description: event.description, entities: [...event.entities],
      confidence: event.confidence, evidence: copyEvidence(event.evidence),
    }));
}

export function toClaimMatrix(analysis) {
  const entities = new Map(analysis.entities.map((entity) => [entity.id, entity]));
  const columns = [];
  const seenRows = new Set();
  const seenColumns = new Set();
  for (const claim of analysis.claims) {
    for (const id of [claim.made_by, claim.about]) {
      if (!seenRows.has(id)) {
        seenRows.add(id);
      }
    }
    if (!seenColumns.has(claim.about)) {
      seenColumns.add(claim.about);
      columns.push({ id: claim.about, name: entities.get(claim.about)?.name || 'Subject not named' });
    }
  }
  const rows = analysis.entities.filter(entity => seenRows.has(entity.id)).map(({id, name}) => ({id, name}));
  if (analysis.claims.some(claim => claim.made_by === null)) rows.push({id:null, name:'Speaker not named'});
  return {
    rows,
    columns,
    cells: analysis.claims.map((claim) => ({
      rowId: claim.made_by, columnId: claim.about, stance: claim.stance,
      claimId: claim.id, statement: claim.statement, evidence: copyEvidence(claim.evidence),
    })),
  };
}

function extractionBlocks(extraction) {
  const blocks = Array.isArray(extraction) ? extraction : extraction?.blocks;
  if (Array.isArray(blocks)) return new Map(blocks.map((block) => [block.id, block]));
  if (extraction && typeof extraction === 'object') {
    return new Map(Object.entries(extraction).map(([id, block]) => [id,
      typeof block === 'string' ? { id, text: block } : { id, ...block }]));
  }
  return new Map();
}

export function toCoMentions(analysis, extraction) {
  const blocks = extractionBlocks(extraction);
  const entities = analysis.entities.map((entity) => ({ id: entity.id, name: entity.name }));
  const blockEntities = new Map();
  for (const entity of analysis.entities) {
    const seen = new Set();
    for (const anchor of entity.evidence_spans) {
      if (!blocks.has(anchor.block_id) || seen.has(anchor.block_id)) continue;
      seen.add(anchor.block_id);
      if (!blockEntities.has(anchor.block_id)) blockEntities.set(anchor.block_id, []);
      blockEntities.get(anchor.block_id).push({ entity, anchor });
    }
  }
  const pairs = new Map();
  for (const [blockId, mentions] of blockEntities) {
    for (let left = 0; left < mentions.length; left += 1) {
      for (let right = left + 1; right < mentions.length; right += 1) {
        const a = mentions[left];
        const b = mentions[right];
        const key = JSON.stringify([a.entity.id, b.entity.id]);
        if (!pairs.has(key)) {
          pairs.set(key, { source: a.entity.id, target: b.entity.id, count: 0, blockIds: [], evidence: [] });
        }
        const pair = pairs.get(key);
        pair.count += 1;
        pair.blockIds.push(blockId);
        pair.evidence.push({ block_id: blockId, quote: a.anchor.quote, text: blocks.get(blockId).text });
      }
    }
  }
  return { entities, cells: [...pairs.values()] };
}
