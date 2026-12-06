import { buildAnalysisPrompt } from './prompts.js';
import { chat, resolveProvider } from './providers.js';
import { validateAnalysis } from './schema.js';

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
    if (meta?.[key] !== undefined) result[key] = meta[key];
  }
  return result;
}

function parseModelOutput(raw, extraction) {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let value;
  try {
    value = JSON.parse(stripped);
  } catch (error) {
    return { value: null, error: `invalid JSON (${error.message})` };
  }
  return validateAnalysis(value, extraction)
    ? { value, error: null }
    : { value: null, error: 'strict schema, id reference, resource bound, or verbatim evidence validation failed' };
}

export function buildPageFacts(extraction) {
  return {
    url: extraction.canonicalUrl || extraction.url || '',
    title: extraction.title || '',
    published_at: extraction.publishedAt || '',
    source_type: extraction.sourceType || 'other',
  };
}

/** Analyse captured text with deliberate user settings; no tools are exposed. */
export async function analyse(text, meta, settings, { fetchImpl } = {}) {
  const provider = resolveProvider(settings.provider, settings);
  if (HOSTED.has(settings.provider) && !settings.apiKey) {
    throw new Error('Set your LLM key in options');
  }
  let model = settings.model || provider.defaultModel;
  if (!model) throw new Error('A model is required');
  const prompt = buildAnalysisPrompt(text, promptMetadata(meta));
  const initialMessages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user },
  ];

  async function complete(messages, selectedModel) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await chat(provider, {
          apiKey: settings.apiKey, model: selectedModel, messages, fetchImpl,
          ...(provider.api === 'openai'
            ? { responseFormat: { type: 'json_object' } }
            : { assistantPrefill: '{' }),
        });
      } catch (error) {
        lastError = error;
        if (!isNetworkError(error) || attempt === 2) break;
      }
    }
    throw mapError(lastError, settings);
  }

  let raw;
  try {
    raw = await complete(initialMessages, model);
  } catch (error) {
    if (settings.provider !== 'llmgate' || httpStatus(error) !== 404) throw error;
    model = 'glm-5.3';
    raw = await complete(initialMessages, model);
  }

  let parsed = parseModelOutput(raw, meta);
  if (!parsed.error) return parsed.value;
  const repairMessages = [
    ...initialMessages,
    { role: 'assistant', content: raw },
    { role: 'user', content: `your JSON failed: ${parsed.error}; return corrected JSON only` },
  ];
  raw = await complete(repairMessages, model);
  parsed = parseModelOutput(raw, meta);
  if (parsed.error) {
    const error = new Error(`Analysis JSON validation failed after one repair: ${parsed.error}`);
    error.rawOutput = raw;
    throw error;
  }
  return parsed.value;
}
