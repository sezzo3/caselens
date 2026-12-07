import { resolveProvider, resolveProviderEndpoint } from './providers.js';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_MODELS = 5000;
const safeId = (id) => typeof id === 'string' && /^[\w.:/@+-]{1,240}$/u.test(id);

async function readCatalog(response) {
  if ([401, 403].includes(response.status)) throw new Error('The provider did not allow access to its model list. Check the API key and its permissions.');
  if (response.status === 429) throw new Error('Provider rate limit reached. Wait before testing again.');
  if ([404, 405, 501].includes(response.status)) throw new Error('This endpoint does not list models. Use an endpoint that supports model discovery.');
  if (!response.ok) throw new Error(`Model discovery failed (HTTP ${response.status}).`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The provider returned no model list.');
  let bytes = 0;
  const decoder = new TextDecoder(), chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      reader.cancel().catch(() => {});
      throw new Error('The provider model list exceeded 4 MiB.');
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  try { return JSON.parse(chunks.join('')); }
  catch { throw new Error('The provider returned an invalid model list.'); }
}

function isTextModel(row, provider) {
  const outputs = row?.architecture?.output_modalities;
  const inputs = row?.architecture?.input_modalities;
  if (Array.isArray(outputs) && !outputs.includes('text')) return false;
  if (Array.isArray(inputs) && !inputs.includes('text')) return false;
  if (row?.lifecycle === 'retired') return false;
  return provider !== 'openai' || !/^(?:text-embedding|text-moderation|omni-moderation|dall-e|gpt-image|chatgpt-image|whisper|tts|sora|babbage|davinci|gpt-realtime|gpt-audio)|-(?:realtime|audio|transcribe|tts|search)(?:-|$)/i.test(row.id);
}

/** A user-triggered catalog request, never a completion or page-content upload. */
export async function discoverModels(id, { baseUrl, tunnelPort, apiKey = '', signal, fetchImpl = globalThis.fetch } = {}) {
  const provider = resolveProvider(id, { baseUrl, tunnelPort });
  const analysisEndpoint = resolveProviderEndpoint(provider.baseUrl, provider.api);
  const url = new URL(analysisEndpoint.replace(/\/(?:chat\/completions|messages)$/, id === 'openrouter' ? '/models/user' : '/models'));
  if (['openai', 'openrouter', 'anthropic', 'llmgate'].includes(id) && !apiKey) throw new Error('Enter an API key for this provider before testing.');
  const headers = { accept: 'application/json', ...provider.headers };
  if (provider.api === 'anthropic') Object.assign(headers, {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  });
  else if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (provider.api === 'anthropic') url.searchParams.set('limit', '100');
  const boundedSignal = AbortSignal.timeout(20000);
  const requestSignal = signal ? AbortSignal.any([signal, boundedSignal]) : boundedSignal;
  const models = new Set();
  const cursors = new Set();
  for (let page = 0; page < 8; page += 1) {
    const response = await fetchImpl(url.href, { method: 'GET', headers, signal: requestSignal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    const catalog = await readCatalog(response);
    if (!Array.isArray(catalog?.data)) throw new Error('The provider returned an invalid model list.');
    for (const row of catalog.data) {
      if (safeId(row?.id) && isTextModel(row, id)) models.add(row.id);
      if (models.size >= MAX_MODELS) throw new Error('This provider returned too many models to display.');
    }
    if (provider.api !== 'anthropic' || !catalog.has_more) return Array.from(models).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!safeId(catalog.last_id) || cursors.has(catalog.last_id)) throw new Error('The provider returned an invalid model-list cursor.');
    cursors.add(catalog.last_id);
    url.searchParams.set('after_id', catalog.last_id);
  }
  throw new Error('The provider model list exceeded the page limit.');
}
