import { buildAnalysisPrompt, sourcePassages } from './prompts.js';
import { chat, resolveProvider } from './providers.js';
import { validateAnalysis, recoverValidFindings } from './schema.js';

const HOSTED = new Set(['llmgate', 'openrouter', 'openai', 'anthropic']);

function httpStatus(error) {
  return Number(/Provider request failed with HTTP (\d{3})/.exec(error?.message)?.[1]) || null;
}

function isNetworkError(error) {
  return !httpStatus(error) && (error instanceof TypeError || /fetch failed|network|ECONNREFUSED/i.test(error?.message || ''));
}

function mapError(error, settings) {
  const status = httpStatus(error);
  if (settings.provider === 'llmgate' && status === 429) {
    return new Error('LLMGate rate limit reached; wait before trying again.');
  }
  if (settings.provider === 'llmgate' && status === 404) {
    return new Error('LLMGate did not find the selected model. In Provider options, test the connection and choose a listed model.');
  }
  if ((settings.provider === 'openrouter' || settings.provider === 'openai') && status === 404) {
    const catalogue = settings.provider === 'openrouter'
      ? 'https://openrouter.ai/models' : 'https://platform.openai.com/docs/models';
    return new Error(`Unknown model; check the provider model catalogue: ${catalogue}`);
  }
  if ((settings.provider === 'openrouter' || settings.provider === 'openai') && (status === 401 || status === 402)) {
    return new Error('Provider rejected the request; check your API key or billing balance.');
  }
  if (settings.provider === 'ssh' && isNetworkError(error)) {
    return new Error('SSH tunnel not connected — is the bridge running?');
  }
  if (['local', 'custom'].includes(settings.provider) && isNetworkError(error)) {
    return new Error('Connection failed — is your local server running? Check Ollama or LM Studio.');
  }
  return error;
}

function promptMetadata(meta) {
  const result = {};
  for (const key of ['url', 'canonicalUrl', 'title', 'lang', 'siteName', 'author',
    'publishedAt', 'modifiedAt', 'description', 'sourceType', 'analysisHints', 'structured', 'toolContext']) {
    if (meta?.[key] !== undefined) {
      result[key] = key==='url' && /^file:/i.test(meta[key]) ? '' : meta[key];
    }
  }
  return result;
}

function resolveEvidenceReferences(value, refs) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  for (const key of ['entities', 'relations', 'events', 'claims']) {
    const field = key === 'entities' ? 'evidence_spans' : 'evidence';
    if (!Array.isArray(value[key])) continue;
    for (const row of value[key]) {
      if (!Array.isArray(row?.[field])) continue;
      row[field] = row[field].map(anchor => {
        if (!anchor || !Object.hasOwn(anchor, 'ref')) return anchor;
        const source = typeof anchor.ref === 'string' && refs.get(anchor.ref);
        // An invalid reference stays invalid; never let it smuggle a quote.
        if (!source || Object.keys(anchor).length !== 1) return null;
        return key === 'entities' ? { ...source, note: '' } : { ...source };
      });
    }
  }
  return value;
}

function parseModelOutput(raw, extraction, refs) {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let value;
  try {
    value = resolveEvidenceReferences(JSON.parse(stripped), refs);
  } catch (error) {
    return { value: null, error: `invalid JSON (${error.message})` };
  }
  let detail;
  return validateAnalysis(value, extraction, reason => { detail = reason; })
    ? { value, error: null }
    : { value: null, candidate: value, error: detail || 'Analysis could not be validated.' };
}

export function buildPageFacts(extraction) {
  return {
    url: extraction.canonicalUrl || extraction.url || '',
    title: extraction.title || '',
    published_at: extraction.publishedAt || '',
    source_type: extraction.sourceType || 'other',
  };
}

function timeoutError(cause) {
  return Object.assign(new Error('The provider connection timed out. No analysis was saved.', {cause}), {code:'PROVIDER_TIMEOUT'});
}

/** Analyse captured text with deliberate user settings; no tools are exposed. */
export async function analyse(text, meta, settings, { fetchImpl, onPartial, onCoverage, focused = false, signal, batch } = {}) {
  const provider = resolveProvider(settings.provider, settings);
  if (HOSTED.has(settings.provider) && !settings.apiKey) {
    throw new Error('Set your LLM key in options');
  }
  const model = settings.model || provider.defaultModel;
  if (!model) throw new Error('A model is required');
  const passages = batch?.passages || sourcePassages(meta?.blocks, focused ? 6000 : 18000);
  onCoverage?.({selected: passages.selected, total: passages.total});
  let evidenceBlocks = meta?.blocks || [];
  if (batch?.count > 1) {
    const quoted = new Map();
    for (const anchor of passages.refs.values()) {
      const list = quoted.get(anchor.block_id) || [];
      list.push(anchor.quote);
      quoted.set(anchor.block_id,list);
    }
    evidenceBlocks = Array.from(quoted,([id,quotes])=>({id,text:quotes.join('\n')}));
  }
  const evidence = {extraction: { ...meta, blocks: evidenceBlocks }};
  const metadata = promptMetadata(meta);
  const prompt = buildAnalysisPrompt(passages.text,
    focused ? { url:metadata.url, title:metadata.title, sourceType:metadata.sourceType } : metadata,
    {selected:passages.selected, total:passages.total, truncated:meta?.truncated});
  if (batch?.count > 1) prompt.system += `\nThis is batch ${batch.index} of ${batch.count} from one page. Extract useful findings supported by this batch only; evidence from other batches is not visible.`;
  if (focused) prompt.system += '\nFocused retry: prioritise the most material findings from the supplied sample. Return at most 24 findings across all four arrays; do not add filler.';
  const initialMessages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user },
  ];

  async function complete(messages, selectedModel) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        signal?.throwIfAborted();
        return await chat(provider, {
          apiKey: settings.apiKey, model: selectedModel, messages, fetchImpl, signal,
          ...(provider.api === 'openai'
            ? { responseFormat: { type: 'json_object' } }
            : { assistantPrefill: '{' }),
        });
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (error?.name === 'TimeoutError' || [408, 504].includes(httpStatus(error))) throw timeoutError(error);
        if (error?.name === 'AbortError') throw error;
        lastError = error;
        if (!isNetworkError(error) || attempt === 2) break;
      }
    }
    throw mapError(lastError, settings);
  }

  let raw = await complete(initialMessages, model);

  let parsed = parseModelOutput(raw, evidence.extraction, passages.refs);
  if (!parsed.error) return parsed.value;
  const partial = recoverValidFindings(parsed.candidate, evidence.extraction);
  const lostCategories = ['events', 'claims'].filter(key =>
    Array.isArray(parsed.candidate?.[key]) && parsed.candidate[key].length && !partial?.value[key].length);
  function usePartial(result) {
    onPartial?.(result.discarded);
    return result.value;
  }
  if (partial && !lostCategories.length) return usePartial(partial);
  const focus = lostCategories.length ? ` Recover the missing ${lostCategories.join(' and ')} first, and retain other supportable findings.` : '';
  const repairMessages = [
    ...initialMessages,
    { role: 'user', content: `your JSON failed: ${parsed.error}; start over with strongly supported findings.${focus} Each citation must contain only a ref from the numbered passages above. Omit any item without a supporting passage and remove references to omitted entities. Return corrected JSON only` },
  ];
  try { raw = await complete(repairMessages, model); }
  catch (error) {
    if (partial) return usePartial(partial);
    throw error;
  }
  parsed = parseModelOutput(raw, evidence.extraction, passages.refs);
  const repair = parsed.error ? recoverValidFindings(parsed.candidate, evidence.extraction)
    : {value:parsed.value, discarded:0};
  if (repair) {
    // Don't replace known good findings with a less useful response from the repair.
    const score = result => result.value.events.length + result.value.claims.length;
    const findsMissing = lostCategories.some(key => repair.value[key].length > 0);
    if (!partial || (findsMissing && score(repair) >= score(partial))) {
      return repair.discarded ? usePartial(repair) : repair.value;
    }
  }
  if (partial) return usePartial(partial);
  const error = new Error(`Analysis JSON validation failed after one repair: ${parsed.error}`);
  error.rawOutput = raw;
  throw error;
}
