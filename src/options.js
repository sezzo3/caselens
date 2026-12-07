import { resolveProvider, resolveProviderEndpoint } from './providers.js';
import { discoverModels } from './provider-models.js';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
export async function hashPassphrase(passphrase, salt = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + passphrase));
  return {salt, hash:hex(new Uint8Array(digest)), failures:0, lockedUntil:0};
}
export async function checkPassphrase(passphrase, lock) {
  const candidate = (await hashPassphrase(passphrase,lock.salt)).hash;
  let difference = candidate.length ^ lock.hash.length;
  for (let i=0;i<64;i++) difference |= candidate.charCodeAt(i) ^ lock.hash.charCodeAt(i);
  return difference === 0;
}
export async function unlockOptions(passphrase, storage, now = Date.now()) {
  const {optionsLock:lock} = await storage.get('optionsLock');
  if (!lock) return true;
  if (now < lock.lockedUntil) return false;
  const valid = await checkPassphrase(passphrase,lock);
  const failures = valid ? 0 : Math.min(6,(lock.failures || 0)+1);
  await storage.set({optionsLock:{...lock,failures,lockedUntil:valid ? 0 : now+60000*2**(failures-1)}});
  return valid;
}

function hostPattern(url) {
  const parsed=new URL(url);
  return `${parsed.origin}/*`;
}

export async function updateProviderPermissions(values, existing, permissions) {
  const origin = await requestProviderPermission(values, permissions);
  if (['custom','local'].includes(existing.provider) && existing.baseUrl) {
    const oldOrigin = hostPattern(existing.baseUrl);
    if (oldOrigin.startsWith('https:') && oldOrigin !== origin) await permissions.remove({origins:[oldOrigin]});
  }
}

async function requestProviderPermission(values, permissions) {
  let origin;
  if (['custom','local'].includes(values.provider)) {
    const resolved = resolveProvider(values.provider,{baseUrl:values.baseUrl});
    const endpoint=resolveProviderEndpoint(resolved.baseUrl,resolved.api);
    origin=hostPattern(endpoint);
    if (origin.startsWith('https:') && !await permissions.request({origins:[origin]})) throw new Error('Provider host permission denied');
  }
  return origin;
}

const DEFAULTS = Object.freeze({
  llmgate: { model: 'zai_coding_openai/glm-5.3-flash', baseUrl: '', showBaseUrl: false },
  openrouter: { model: '', baseUrl: '', showBaseUrl: false },
  openai: { model: 'gpt-4o-mini', baseUrl: '', showBaseUrl: false },
  anthropic: { model: 'claude-sonnet-4-5', baseUrl: '', showBaseUrl: false },
  local: { model: 'qwen2.5:7b', baseUrl: 'http://127.0.0.1:11434/v1', showBaseUrl: true },
  ssh: { model: '', baseUrl: '', showBaseUrl: false },
  custom: { model: '', baseUrl: '', showBaseUrl: true },
});

export function providerDefaults(provider) {
  const value = DEFAULTS[provider];
  if (!value) throw new Error(`Unknown provider: ${provider}`);
  return { ...value };
}

export function sameProviderEndpoint(values, existing) {
  if (values.provider !== (existing.provider || 'llmgate')) return false;
  if (!['local', 'custom'].includes(values.provider)) return true;
  try {
    return resolveProviderEndpoint(values.baseUrl.trim())
      === resolveProviderEndpoint((existing.baseUrl || providerDefaults(values.provider).baseUrl).trim());
  } catch { return false; }
}

function port(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new Error(`${label} must be a valid port`);
  return parsed;
}

export function settingsFromForm(values, existing = {}) {
  const provider = values.provider;
  providerDefaults(provider);
  const settings = {
    provider,
    apiKey: ['local', 'ssh'].includes(provider) ? '' : (values.apiKey.trim() || (sameProviderEndpoint(values, existing) ? existing.apiKey : '') || ''),
    model: values.model.trim(),
    baseUrl: values.baseUrl.trim(),
    ssh: {},
  };
  if (provider === 'ssh') {
    const ssh = values.ssh;
    settings.ssh = {
      host: ssh.host.trim(), port: port(ssh.port, 'SSH port'), user: ssh.user.trim(),
      auth: ssh.authMode, keyPath: ssh.keyPath.trim(), remotePort: port(ssh.remotePort, 'Remote port'),
    };
  }
  const bridge = values.bridge || existing.bridge;
  if (bridge) settings.bridge = {
    enabled: Boolean(bridge.enabled), port: port(bridge.port || 8765, 'Bridge port'),
    token: bridge.token || existing.bridge?.token || '',
  };
  return settings;
}

export async function saveOptions(values, existing, storage) {
  const settings = settingsFromForm(values, existing);
  await storage.set(settings);
  return settings;
}

async function initOptions() {
  const form = document.querySelector('#options-form');
  const storage = chrome.storage.local;
  const gate = document.querySelector('#lock-gate');
  const {optionsLock} = await storage.get('optionsLock');
  if (optionsLock) {
    gate.hidden = false;
    await new Promise(resolve => {
      document.querySelector('#unlock').addEventListener('click', async () => {
        const input = document.querySelector('#unlock-passphrase'); const value = input.value; input.value = '';
        if (await unlockOptions(value,storage)) { gate.hidden = true; resolve(); }
        else document.querySelector('#lock-status').textContent = 'Locked: wrong passphrase or backoff active. Wait at least 60 seconds.';
      });
    });
  }
  const provider = document.querySelector('#provider');
  const apiKey = document.querySelector('#api-key');
  const bridgeToken = document.querySelector('#bridge-token');
  const model = document.querySelector('#model');
  const baseUrl = document.querySelector('#base-url');
  const baseUrlField = document.querySelector('#base-url-field');
  const keyField = document.querySelector('#key-field');
  const sshFields = document.querySelector('#ssh-fields');
  const status = document.querySelector('#options-status');
  const testButton = document.querySelector('#test-connection');
  const help = document.querySelector('#model-help');
  const sshInputs = (() => ['host', 'port', 'user', 'auth', 'key-path', 'remote-port'].map(id => document.querySelector(`#ssh-${id}`)))();
  const bridgeEnabled = document.querySelector('#bridge-enabled');
  const bridgePort = document.querySelector('#bridge-port');
  let loaded = {};
  let request;
  let discovered = null;

  const current = () => ({ provider: provider.value, baseUrl: baseUrl.value.trim() });
  const sshMatchesSaved = () => {
    const [host, port, user, auth, keyPath, remotePort] = sshInputs.map(input => input.value.trim());
    const ssh = loaded.ssh;
    return loaded.provider === 'ssh' && ssh?.host === host && ssh?.port === Number(port)
      && ssh?.user === user && ssh?.auth === auth && (ssh?.keyPath || '') === keyPath
      && ssh?.remotePort === Number(remotePort) && Number(bridgePort.value) === (loaded.bridge?.port || 8765)
      && bridgeEnabled.checked === Boolean(loaded.bridge?.enabled) && !bridgeToken.value;
  };

  function addOption(value, label) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    model.append(option);
  }

  function clearModels() {
    request?.abort();
    request = null;
    testButton.disabled = false;
    discovered = null;
    model.replaceChildren();
    let saved = sameProviderEndpoint(current(), loaded) && !apiKey.value.trim() ? loaded.model : '';
    if (provider.value === 'ssh' && !sshMatchesSaved()) saved = '';
    addOption(saved || '', saved ? `${saved} (saved; test to refresh)` : 'Test connection to load models');
    model.disabled = true;
    apiKey.placeholder = sameProviderEndpoint(current(), loaded) && loaded.apiKey ? 'Key saved (masked); enter a replacement to change it' : 'API key';
    help.textContent = provider.value === 'ssh'
      ? 'Save the SSH setup, open the tunnel in the CaseLens side panel, then test here to choose a model.'
      : 'Test connection asks the selected API which models it lists. No page content or analysis prompt is sent.';
  }

  function updateProvider(useDefault = true) {
    const defaults = providerDefaults(provider.value);
    baseUrlField.hidden = !defaults.showBaseUrl;
    keyField.hidden = provider.value === 'local' || provider.value === 'ssh';
    sshFields.hidden = provider.value !== 'ssh';
    if (useDefault) {
      apiKey.value = '';
      baseUrl.value = provider.value === loaded.provider ? loaded.baseUrl || defaults.baseUrl : defaults.baseUrl;
      status.textContent = '';
    }
    clearModels();
  }

  function onConnectionChanged() {
    status.textContent = '';
    clearModels();
  }

  provider.addEventListener('change', () => updateProvider(true));
  baseUrl.addEventListener('input', () => { apiKey.value = ''; onConnectionChanged(); });
  apiKey.addEventListener('input', onConnectionChanged);
  for (const input of [...sshInputs, bridgeToken, bridgeEnabled, bridgePort]) {
    input.addEventListener('input', () => { if (provider.value === 'ssh') onConnectionChanged(); });
  }

  testButton.addEventListener('click', async () => {
    const settings = current();
    const key = apiKey.value.trim() || (sameProviderEndpoint(settings, loaded) ? loaded.apiKey : '') || '';
    const previous = model.value;
    clearModels();
    const controller = new AbortController();
    request = controller;
    testButton.disabled = true;
    status.textContent = 'Checking the API for models…';
    try {
      let models;
      if (settings.provider === 'ssh') {
        if (!sshMatchesSaved()) throw new Error('Save the SSH setup and open the tunnel in the CaseLens side panel first.');
        const reply = await chrome.runtime.sendMessage({ type: 'OPTIONS_DISCOVER_SSH_MODELS' });
        if (!reply?.ok) throw new Error(reply?.error || 'Could not reach the SSH tunnel.');
        models = reply.models;
      } else {
        await requestProviderPermission(settings, chrome.permissions);
        if (controller.signal.aborted) return;
        models = await discoverModels(settings.provider, { baseUrl: settings.baseUrl, apiKey: settings.provider === 'local' ? '' : key, signal: controller.signal });
      }
      if (request !== controller) return;
      model.replaceChildren();
      addOption('', models.length ? 'Choose a model' : 'No text models returned');
      for (const id of models) addOption(id, id);
      model.value = models.includes(previous) ? previous : models.length === 1 ? models[0] : '';
      model.disabled = !models.length;
      discovered = new Set(models);
      status.textContent = models.length
        ? `${models.length} model${models.length === 1 ? '' : 's'} listed by the API. Select one and save.`
        : 'The API did not list any text models for this connection.';
    } catch (error) {
      if (request !== controller) return;
      status.textContent = error.name === 'TimeoutError' ? 'Test timed out. Check the endpoint and retry.'
        : `Could not list models: ${error.message}`;
    } finally {
      if (request === controller) { testButton.disabled = false; request = null; }
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      if (request) throw new Error('Wait for Test connection to finish.');
      const selection = model.value;
      if (discovered ? !discovered.has(selection) : !selection && provider.value !== 'ssh') {
        throw new Error('Use Test connection and choose a model before saving.');
      }
      await updateProviderPermissions({provider:provider.value,baseUrl:baseUrl.value},loaded,chrome.permissions);
      const passphrase = document.querySelector('#new-passphrase');
      if (passphrase.value) { await storage.set({optionsLock:await hashPassphrase(passphrase.value)}); passphrase.value = ''; }
      loaded = await saveOptions({
        provider: provider.value, apiKey: apiKey.value, model: model.value, baseUrl: baseUrl.value,
        bridge: {
          enabled: document.querySelector('#bridge-enabled').checked,
          port: document.querySelector('#bridge-port').value,
          token: bridgeToken.value,
        },
        ssh: {
          host: document.querySelector('#ssh-host').value,
          port: document.querySelector('#ssh-port').value,
          user: document.querySelector('#ssh-user').value,
          authMode: document.querySelector('#ssh-auth').value,
          keyPath: document.querySelector('#ssh-key-path').value,
          remotePort: document.querySelector('#ssh-remote-port').value,
        },
      }, loaded, chrome.storage.local);
      apiKey.value = '';
      bridgeToken.value = '';
      apiKey.placeholder = loaded.apiKey ? 'Key saved (masked); enter a replacement to change it' : 'API key';
      status.textContent = selection ? 'Settings saved locally.' : 'SSH settings saved. Open the tunnel, then test and select a model.';
    } catch (error) {
      status.textContent = `Could not save: ${error.message}`;
    }
  });

  chrome.storage.local.get(['provider', 'apiKey', 'model', 'baseUrl', 'ssh', 'bridge']).then((saved) => {
    loaded = saved;
    document.querySelector('#bridge-enabled').checked = Boolean(saved.bridge?.enabled);
    document.querySelector('#bridge-port').value = saved.bridge?.port || 8765;
    provider.value = saved.provider || 'llmgate';
    apiKey.placeholder = saved.apiKey ? 'Key saved (masked); enter a replacement to change it' : 'API key';
    baseUrl.value = saved.baseUrl || providerDefaults(provider.value).baseUrl;
    const ssh = saved.ssh || {};
    document.querySelector('#ssh-host').value = ssh.host || '';
    document.querySelector('#ssh-port').value = ssh.port || 22;
    document.querySelector('#ssh-user').value = ssh.user || '';
    document.querySelector('#ssh-auth').value = ssh.auth || 'agent';
    document.querySelector('#ssh-key-path').value = ssh.keyPath || '';
    document.querySelector('#ssh-remote-port').value = ssh.remotePort || 11434;
    updateProvider(false);
    form.hidden = false;
  }).catch((error) => { status.textContent = `Could not load settings: ${error.message}`; });
}

if (typeof document !== 'undefined' && globalThis.chrome?.storage?.local) initOptions();
