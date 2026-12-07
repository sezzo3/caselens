import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { providerDefaults, saveOptions, settingsFromForm } from '../src/options.js';

function memoryStorage() {
  const data = Object.create(null);
  return { data, async set(values) { Object.assign(data, structuredClone(values)); } };
}

test('options defaults expose base URL only where needed', () => {
  assert.equal(providerDefaults('openai').model, 'gpt-4o-mini');
  assert.equal(providerDefaults('anthropic').model, 'claude-sonnet-4-5');
  assert.equal(providerDefaults('llmgate').model, 'zai_coding_openai/glm-5.3-flash');
  assert.equal(providerDefaults('local').baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(providerDefaults('ssh').showBaseUrl, false);
  assert.equal(providerDefaults('custom').showBaseUrl, true);
  assert.equal(providerDefaults('openrouter').showBaseUrl, false);
});

test('SSH persistence stores auth mode only, never password or passphrase', () => {
  const value = settingsFromForm({
    provider: 'ssh', apiKey: '', model: 'qwen2.5:7b', baseUrl: 'http://127.0.0.1:45678/v1',
    ssh: { host: 'example.test', port: '22', user: 'analyst', authMode: 'password', keyPath: '',
      remotePort: '11434', password: 'DO-NOT-STORE', passphrase: 'DO-NOT-STORE-EITHER' },
  }, { apiKey: 'existing-test-key' });
  assert.equal(value.apiKey, '');
  assert.deepEqual(value.ssh, { host: 'example.test', port: 22, user: 'analyst', auth: 'password', keyPath: '', remotePort: 11434 });
  assert.doesNotMatch(JSON.stringify(value), /DO-NOT-STORE|passphrase|password":/);
});

test('saveOptions uses chrome.storage.local shape and retains a blank masked key', async () => {
  const storage = memoryStorage();
  const saved = await saveOptions({ provider: 'openai', model: 'gpt-test', apiKey: '', baseUrl: '' },
    { provider: 'openai', apiKey: 'existing-test-key' }, storage);
  assert.equal(saved.apiKey, 'existing-test-key');
  assert.equal(storage.data.provider, 'openai');
  assert.equal(storage.data.model, 'gpt-test');
  assert.equal(storage.data.apiKey, 'existing-test-key');
});

test('options markup masks keys, warns about local storage and renders without HTML parsing', async () => {
  const html = await readFile(new URL('../src/options.html', import.meta.url), 'utf8');
  const { document } = parseHTML(html);
  assert.ok(document.querySelector('select#model[disabled]'));
  assert.ok(document.querySelector('button#test-connection[type=button]'));
  assert.equal(document.querySelector('#api-key').getAttribute('type'), 'password');
  assert.match(document.querySelector('#privacy-warning').textContent, /stored locally/i);
  assert.match(document.querySelector('#privacy-warning').textContent, /selected provider endpoint/i);
  for (const id of ['llmgate', 'openrouter', 'openai', 'anthropic', 'local', 'ssh', 'custom']) {
    assert.ok(document.querySelector(`#provider option[value="${id}"]`), id);
  }
  const script = await readFile(new URL('../src/options.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML/);
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.options_ui, { page: 'src/options.html', open_in_tab: true });
});

test('saving never copies an API key to another provider or endpoint', () => {
  const existing = { provider: 'custom', baseUrl: 'https://one.example/v1', apiKey: 'old-key' };
  const values = { provider: 'custom', baseUrl: 'https://two.example/v1', apiKey: '', model: 'new-model' };
  assert.equal(settingsFromForm(values, existing).apiKey, '');
  assert.equal(settingsFromForm({ ...values, baseUrl: 'https://one.example/v1/' }, existing).apiKey, 'old-key');
  assert.equal(settingsFromForm({ ...values, provider: 'openai' }, existing).apiKey, '');
});
