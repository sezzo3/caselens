import { MAX_RAW_RESPONSE_BYTES } from './schema.js';

const PRESETS = Object.freeze({
  llmgate: Object.freeze({
    baseUrl: 'https://api.llmgate.co/v1',
    defaultModel: 'zai_coding_openai/glm-5.3-flash',
    api: 'openai',
  }),
  openrouter: Object.freeze({
    baseUrl: 'https://openrouter.ai/api/v1',
    api: 'openai',
    headers: Object.freeze({ 'HTTP-Referer': 'https://caselens.local', 'X-Title': 'CaseLens' }),
  }),
  openai: Object.freeze({
    baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', api: 'openai',
  }),
  anthropic: Object.freeze({
    baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-4-5', api: 'anthropic',
  }),
  local: Object.freeze({ baseUrl: 'http://127.0.0.1:11434/v1', api: 'openai' }),
});

function copyProvider(provider) {
  return { ...provider, ...(provider.headers ? { headers: { ...provider.headers } } : {}) };
}

/** Resolve a deliberate user setting; model output can never select a provider. */
export function resolveProvider(id, settings = {}) {
  if (id === 'ssh') {
    const tunnelPort = settings.tunnelPort ?? settings.ssh?.tunnelPort;
    if (!Number.isInteger(tunnelPort) || tunnelPort < 1 || tunnelPort > 65_535) {
      throw new Error('SSH provider requires a valid bridge tunnel port');
    }
    return { baseUrl: `http://127.0.0.1:${tunnelPort}/v1`, api: 'openai' };
  }
  if (id === 'custom') {
    if (typeof settings.baseUrl !== 'string' || !settings.baseUrl) {
      throw new Error('Custom provider requires a user-supplied baseUrl');
    }
    return { baseUrl: settings.baseUrl, api: settings.api ?? 'openai' };
  }
  const preset = PRESETS[id];
  if (!preset) throw new Error(`Unknown provider: ${id}`);
  const provider = copyProvider(preset);
  if (id === 'local' && settings.baseUrl !== undefined) provider.baseUrl = settings.baseUrl;
  return provider;
}

function isLoopback(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
}

/**
 * Parse a configured base URL once and derive only its fixed API endpoint.
 * The endpoint origin must exactly match scheme + host + port; credentials,
 * query/hash-based redirects and non-/v1 API paths are not accepted.
 */
export function resolveProviderEndpoint(baseUrl, api = 'openai') {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('Invalid provider URL');
  }
  const secure = parsed.protocol === 'https:'
    || (parsed.protocol === 'http:' && isLoopback(parsed.hostname));
  const basePath = parsed.pathname.replace(/\/+$/, '');
  if (!secure || parsed.username || parsed.password || parsed.search || parsed.hash
      || (basePath !== '/v1' && basePath !== '/api/v1')) {
    throw new Error('Invalid provider URL: use HTTPS (or explicit loopback HTTP), no credentials, and a /v1 API base path');
  }
  const suffix = api === 'openai' ? 'chat/completions' : api === 'anthropic' ? 'messages' : null;
  if (!suffix) throw new Error(`Unsupported provider API: ${api}`);
  const endpoint = new URL(`${basePath}/${suffix}`, parsed.origin);
  if (endpoint.origin !== parsed.origin) throw new Error('Invalid provider URL origin');
  return endpoint.href;
}

function requireContent(value) {
  const content = Array.isArray(value)
    ? value.filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text).join('')
    : value;
  if (typeof content !== 'string') throw new Error('Malformed provider response: missing assistant content');
  return content;
}

async function readBoundedResponse(response) {
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RAW_RESPONSE_BYTES) {
      throw new Error('Provider response exceeds the 256 KiB limit');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RAW_RESPONSE_BYTES) {
      await reader.cancel('256 KiB response cap');
      throw new Error('Provider response exceeds the 256 KiB limit');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

async function parseResponse(response) {
  if (!response.ok) throw new Error(`Provider request failed with HTTP ${response.status}`);
  const raw = await readBoundedResponse(response);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Malformed provider response: invalid JSON');
  }
}

/** Only the exact, already-resolved API endpoint is permitted; redirects never follow. */
export async function providerFetch(url, init, resolvedEndpoint, fetchImpl = globalThis.fetch) {
  const target = new URL(url), allowed = new URL(resolvedEndpoint);
  if (target.username || target.password || target.href !== allowed.href) throw new Error('Network destination is not allowed');
  // Revalidate scheme/path even for direct wrapper callers.
  const base = allowed.href.replace(/\/(chat\/completions|messages)$/, '');
  const api = allowed.pathname.endsWith('/messages') ? 'anthropic' : 'openai';
  if (resolveProviderEndpoint(base, api) !== allowed.href) throw new Error('Invalid network endpoint');
  return fetchImpl(target.href, {...init,redirect:'error'});
}

/** Common internal chat interface. Deliberately has no tools/function-call option. */
export async function chat(providerOrId, options = {}) {
  const provider = typeof providerOrId === 'string'
    ? resolveProvider(providerOrId, options)
    : providerOrId;
  if (!provider || (provider.api !== 'openai' && provider.api !== 'anthropic')) {
    throw new Error('Invalid resolved provider');
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable');
  const url = resolveProviderEndpoint(provider.baseUrl, provider.api);
  const model = options.model ?? provider.defaultModel;
  if (typeof model !== 'string' || !model) throw new Error('A model is required');
  const messages = options.messages ?? [];
  if (!Array.isArray(messages)) throw new Error('Messages must be an array');
  const headers = {
    'content-type': 'application/json',
    ...(provider.api === 'openai' && options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
    ...(provider.headers ?? {}),
  };
  let body;
  if (provider.api === 'anthropic') {
    const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
    const conversational = messages.filter((message) => message.role !== 'system')
      .map(({ role, content }) => ({ role, content }));
    if (options.assistantPrefill !== undefined) {
      conversational.push({ role: 'assistant', content: options.assistantPrefill });
    }
    Object.assign(headers, {
      ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
    body = {
      model, max_tokens: options.maxTokens ?? 4096,
      ...(system ? { system } : {}), messages: conversational,
    };
  } else {
    body = {
      model, messages,
      ...(options.responseFormat ? { response_format: options.responseFormat } : {}),
    };
  }
  const response = await providerFetch(url, {
    method: 'POST', headers, body: JSON.stringify(body),
    redirect: 'error', ...(options.signal ? { signal: options.signal } : {}),
  }, url, fetchImpl);
  const payload = await parseResponse(response);
  if (provider.api === 'anthropic') {
    if (!Array.isArray(payload.content)) throw new Error('Malformed Anthropic response');
    const text = payload.content.filter((block) => block?.type === 'text')
      .map((block) => block.text).join('');
    return `${options.assistantPrefill ?? ''}${requireContent(text)}`;
  }
  return requireContent(payload?.choices?.[0]?.message?.content);
}
