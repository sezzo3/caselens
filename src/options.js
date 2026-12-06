const DEFAULTS = Object.freeze({
  llmgate: { model: 'zai_coding_openai/glm-5.3-flash', baseUrl: '', showBaseUrl: false },
  openrouter: { model: '', baseUrl: '', showBaseUrl: false },
  openai: { model: 'gpt-4o-mini', baseUrl: '', showBaseUrl: false },
  anthropic: { model: 'claude-sonnet-4-5', baseUrl: '', showBaseUrl: false },
  local: { model: 'qwen2.5:7b', baseUrl: 'http://127.0.0.1:11434/v1', showBaseUrl: true },
  ssh: { model: 'qwen2.5:7b', baseUrl: 'http://127.0.0.1:11434/v1', showBaseUrl: true },
  custom: { model: '', baseUrl: '', showBaseUrl: true },
});

export function providerDefaults(provider) {
  const value = DEFAULTS[provider];
  if (!value) throw new Error(`Unknown provider: ${provider}`);
  return { ...value };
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
    apiKey: values.apiKey || existing.apiKey || '',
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

function initOptions() {
  const form = document.querySelector('#options-form');
  const provider = document.querySelector('#provider');
  const apiKey = document.querySelector('#api-key');
  const bridgeToken = document.querySelector('#bridge-token');
  const model = document.querySelector('#model');
  const baseUrl = document.querySelector('#base-url');
  const baseUrlField = document.querySelector('#base-url-field');
  const keyField = document.querySelector('#key-field');
  const sshFields = document.querySelector('#ssh-fields');
  const status = document.querySelector('#options-status');
  let loaded = {};

  function updateProvider(useDefault = true) {
    const defaults = providerDefaults(provider.value);
    baseUrlField.hidden = !defaults.showBaseUrl;
    keyField.hidden = provider.value === 'local' || provider.value === 'ssh';
    sshFields.hidden = provider.value !== 'ssh';
    if (useDefault) {
      model.value = defaults.model;
      baseUrl.value = defaults.baseUrl;
    }
  }

  provider.addEventListener('change', () => updateProvider(true));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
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
      apiKey.placeholder = loaded.apiKey ? 'Key saved (masked); enter a replacement to change it' : 'No key required';
      status.textContent = 'Settings saved locally.';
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
    model.value = saved.model || providerDefaults(provider.value).model;
    baseUrl.value = saved.baseUrl || providerDefaults(provider.value).baseUrl;
    const ssh = saved.ssh || {};
    document.querySelector('#ssh-host').value = ssh.host || '';
    document.querySelector('#ssh-port').value = ssh.port || 22;
    document.querySelector('#ssh-user').value = ssh.user || '';
    document.querySelector('#ssh-auth').value = ssh.auth || 'agent';
    document.querySelector('#ssh-key-path').value = ssh.keyPath || '';
    document.querySelector('#ssh-remote-port').value = ssh.remotePort || 11434;
    updateProvider(false);
  }).catch((error) => { status.textContent = `Could not load settings: ${error.message}`; });
}

if (typeof document !== 'undefined' && globalThis.chrome?.storage?.local) initOptions();
