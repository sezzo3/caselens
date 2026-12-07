import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverModels } from '../src/provider-models.js';

const reply = (data, status = 200) => new Response(JSON.stringify(data), {status});

test('OpenAI test sends a bound GET, never a prompt, returns unique text model choices', async () => {
  const models = await discoverModels('openai', { apiKey: 'fake-key', fetchImpl: async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.authorization, 'Bearer fake-key');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.body, undefined);
    return reply({data:[{id:'gpt-5'},{id:'gpt-4o-mini'},{id:'gpt-5'},{id:'text-embedding-3-small'},{id:'gpt-audio-mini'},{id:'<img>'}]});
  }});
  assert.deepEqual(models, ['gpt-4o-mini', 'gpt-5']);
});

test('OpenRouter uses account-filtered catalog and filters explicit non-text capabilities', async () => {
  const models = await discoverModels('openrouter', { apiKey: 'fake-key', fetchImpl: async (url) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/models/user');
    return reply({data:[{id:'owner/not-text',architecture:{output_modalities:['image']}},{id:'owner/text:free'}]});
  }});
  assert.deepEqual(models,['owner/text:free']);
});

test('Anthropic reads bounded pages using only provider cursors', async () => {
  const requests = [];
  const models = await discoverModels('anthropic', { apiKey: 'fake-key', fetchImpl: async (url, init) => {
    requests.push(url);
    assert.equal(init.headers['x-api-key'], 'fake-key');
    assert.equal(init.headers['anthropic-version'], '2023-06-01');
    return requests.length === 1 ? reply({data:[{id:'claude-one'}],has_more:true,last_id:'claude-one'})
      : reply({data:[{id:'claude-two'}],has_more:false});
  }});
  assert.deepEqual(requests, ['https://api.anthropic.com/v1/models?limit=100','https://api.anthropic.com/v1/models?limit=100&after_id=claude-one']);
  assert.deepEqual(models, ['claude-one','claude-two']);
});

test('custom destination cannot redirect, include credentials or query strings', async () => {
  const fetchImpl = () => assert.fail('must not make a request');
  for (const baseUrl of ['http://example.test/v1','https://u:p@example.test/v1','https://example.test/v1?secret=x']) {
    await assert.rejects(discoverModels('custom',{baseUrl,fetchImpl}), /Invalid provider URL/);
  }
  await assert.rejects(discoverModels('openai',{fetchImpl}), /Enter an API key/);
  await assert.rejects(discoverModels('ssh',{fetchImpl}), /valid bridge tunnel port/);
});

test('catalog failures do not expose raw bodies or return invented choices', async () => {
  for (const [status, msg] of [[401,/API key/],[404,/does not list models/],[429,/rate limit/],[302,/HTTP 302/]]) {
    await assert.rejects(discoverModels('local',{fetchImpl:async()=>reply({data:['opaque-secret']},status)}), msg);
  }
  await assert.rejects(discoverModels('local',{fetchImpl:async()=>reply({data:'opaque-secret'})}), /invalid model list/);
  await assert.rejects(discoverModels('local',{fetchImpl:async()=>reply('x'.repeat(4*1024*1024))}), /4 MiB/);
  assert.deepEqual(await discoverModels('local',{fetchImpl:async()=>reply({data:[]})}),[]);
});
