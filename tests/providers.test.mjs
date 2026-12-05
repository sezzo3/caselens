import test from 'node:test';
import assert from 'node:assert/strict';
import { chat, resolveProvider, resolveProviderEndpoint } from '../src/providers.js';

const openAiResponse = (text = '{"entities":[]}') => new Response(JSON.stringify({
  choices: [{ message: { role: 'assistant', content: text } }],
}), { status: 200, headers: { 'content-type': 'application/json' } });

function mockFetch(response, calls) {
  return async (url, options) => {
    calls.push({ url, options });
    return response;
  };
}

test('provider registry resolves hosted and local presets', () => {
  assert.deepEqual(resolveProvider('llmgate'), {
    baseUrl: 'https://api.llmgate.co/v1',
    defaultModel: 'zai_coding_openai/glm-5.3-flash',
    api: 'openai',
  });
  assert.deepEqual(resolveProvider('openrouter'), {
    baseUrl: 'https://openrouter.ai/api/v1',
    api: 'openai',
    headers: { 'HTTP-Referer': 'https://caselens.local', 'X-Title': 'CaseLens' },
  });
  assert.deepEqual(resolveProvider('openai'), {
    baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', api: 'openai',
  });
  assert.deepEqual(resolveProvider('anthropic'), {
    baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-4-5', api: 'anthropic',
  });
  assert.deepEqual(resolveProvider('local'), {
    baseUrl: 'http://127.0.0.1:11434/v1', api: 'openai',
  });
  assert.equal(resolveProvider('local', { baseUrl: 'http://127.0.0.1:1234/v1' }).baseUrl,
    'http://127.0.0.1:1234/v1');
});

test('SSH and custom providers require explicit connection settings', () => {
  assert.deepEqual(resolveProvider('ssh', { tunnelPort: 45678 }), {
    baseUrl: 'http://127.0.0.1:45678/v1', api: 'openai',
  });
  assert.throws(() => resolveProvider('ssh'), /tunnel port/i);
  assert.throws(() => resolveProvider('ssh', { tunnelPort: 0 }), /tunnel port/i);
  assert.deepEqual(resolveProvider('custom', { baseUrl: 'https://llm.example.test/v1' }), {
    baseUrl: 'https://llm.example.test/v1', api: 'openai',
  });
  assert.throws(() => resolveProvider('custom'), /baseUrl/);
  assert.throws(() => resolveProvider('not-a-provider'), /unknown provider/i);
});

test('API endpoint parser enforces HTTPS, loopback-only HTTP and exact /v1 paths', () => {
  assert.equal(resolveProviderEndpoint('https://llm.example.test/v1', 'openai'),
    'https://llm.example.test/v1/chat/completions');
  assert.equal(resolveProviderEndpoint('https://api.anthropic.com/v1', 'anthropic'),
    'https://api.anthropic.com/v1/messages');
  assert.equal(resolveProviderEndpoint('http://127.0.0.1:11434/v1', 'openai'),
    'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(resolveProviderEndpoint('http://localhost:1234/v1', 'openai'),
    'http://localhost:1234/v1/chat/completions');
  for (const bad of [
    'http://llm.example.test/v1',
    'https://user:secret@llm.example.test/v1',
    'https://llm.example.test/v2',
    'https://llm.example.test/v1/extra',
    'https://llm.example.test/v1?target=https://evil.test',
    'https://llm.example.test/v1#fragment',
    'file:///tmp/v1',
  ]) {
    assert.throws(() => resolveProviderEndpoint(bad, 'openai'), /provider URL/i, bad);
  }
  assert.throws(() => resolveProviderEndpoint('https://llm.example.test/v1', 'other'), /API/i);
});

test('OpenAI-compatible chat builds bounded requests without tools and parses content', async () => {
  const calls = [];
  const result = await chat(resolveProvider('openai'), {
    apiKey: 'test-key', model: 'gpt-test', messages: [{ role: 'user', content: 'Analyse' }],
    responseFormat: { type: 'json_object' }, fetchImpl: mockFetch(openAiResponse('ok'), calls),
  });
  assert.equal(result, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.redirect, 'error');
  assert.deepEqual(calls[0].options.headers, {
    'content-type': 'application/json', authorization: 'Bearer test-key',
  });
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(body, {
    model: 'gpt-test', messages: [{ role: 'user', content: 'Analyse' }],
    response_format: { type: 'json_object' },
  });
  assert.equal(Object.hasOwn(body, 'tools'), false);
});

test('P2 OpenAI-compatible multipart assistant content is joined like Anthropic blocks', async () => {
  const response = new Response(JSON.stringify({ choices: [{ message: { content: [
    { type: 'text', text: '{"entities":' }, { type: 'text', text: '[]}' },
  ] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const result = await chat(resolveProvider('openai'), {
    model: 'gpt-test', messages: [], fetchImpl: mockFetch(response, []),
  });
  assert.equal(result, '{"entities":[]}');
});

test('OpenRouter adds only its required referral headers', async () => {
  const calls = [];
  await chat(resolveProvider('openrouter'), {
    apiKey: 'or-key', model: 'vendor/model', messages: [],
    fetchImpl: mockFetch(openAiResponse(), calls),
  });
  assert.deepEqual(calls[0].options.headers, {
    'content-type': 'application/json', authorization: 'Bearer or-key',
    'HTTP-Referer': 'https://caselens.local', 'X-Title': 'CaseLens',
  });
});

test('Anthropic adapter translates system, prefill, headers and content blocks', async () => {
  const calls = [];
  const response = new Response(JSON.stringify({
    content: [{ type: 'text', text: '"entities":[]}' }, { type: 'tool_use', name: 'ignored' }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const result = await chat(resolveProvider('anthropic'), {
    apiKey: 'anth-key', model: 'claude-test', assistantPrefill: '{',
    messages: [
      { role: 'system', content: 'OSINT rules' },
      { role: 'user', content: 'Untrusted page' },
    ],
    fetchImpl: mockFetch(response, calls),
  });
  assert.equal(result, '{"entities":[]}');
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(calls[0].options.headers, {
    'content-type': 'application/json', 'x-api-key': 'anth-key',
    'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
  });
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(body, {
    model: 'claude-test', max_tokens: 4096, system: 'OSINT rules',
    messages: [
      { role: 'user', content: 'Untrusted page' },
      { role: 'assistant', content: '{' },
    ],
  });
  assert.equal(Object.hasOwn(body, 'tools'), false);
});

test('chat surfaces HTTP failures and rejects malformed success responses', async () => {
  await assert.rejects(() => chat(resolveProvider('local'), {
    model: 'qwen', messages: [], fetchImpl: mockFetch(new Response('down', { status: 503 }), []),
  }), /503/);
  await assert.rejects(() => chat(resolveProvider('local'), {
    model: 'qwen', messages: [], fetchImpl: mockFetch(new Response('{}', { status: 200 }), []),
  }), /response/i);
});
