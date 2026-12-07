import { textElement } from './charts/shared.js';

/** Untrusted bridge data is text only. Every operation is initiated by a button. */
export function createBridgeView(host, transport, settings = {}) {
  const doc = host.ownerDocument;
  const argumentError = 'Enter the tool arguments as a valid JSON object.';
  function parseArguments(value) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
    return null;
  }
  const el = (tag, role, text = '') => { const node = textElement(doc, tag, '', text); node.dataset.role = role; return node; };
  const feedback = el('p', 'bridge-feedback');
  feedback.setAttribute('role', 'status');
  host.append(feedback);
  const button = (action, label, handler, parent = host) => {
    const node = el('button', '', label); node.type = 'button'; node.dataset.action = action;
    node.addEventListener('click', async () => {
      feedback.textContent = '';
      try {
        await handler();
      } catch {
        feedback.textContent = 'Bridge operation failed. Check the local bridge connection and retry.';
      }
    });
    parent.append(node);
    return node;
  };
  const status = el('span', 'connection', 'disconnected'); status.setAttribute('role', 'status');
  host.append(status);
  button('reconnect', 'Reconnect bridge', async () => { await transport.connect?.(); await refresh(); });
  const drawer = el('details', 'tools'); drawer.append(el('summary', '', 'MCP tools (untrusted)'));
  const tools = el('select', 'tools-list'); tools.setAttribute('aria-label', 'MCP tool');
  const description = el('pre', 'description');
  const args = el('textarea', 'args'); args.value = '{}'; args.setAttribute('aria-label', 'Tool JSON arguments');
  const output = el('pre', 'output');
  const includeLabel = el('label', '', 'Include this result in next analysis (untrusted context)');
  const include = el('input', 'include'); include.type = 'checkbox'; includeLabel.prepend(include);
  drawer.append(tools, description, args); host.append(drawer);
  button('refresh', 'Refresh tools and tunnel', refresh, drawer);
  button('run', 'Review tool call', () => {
    const tool = catalog[Number(tools.value)];
    if (!tool) { feedback.textContent = 'Refresh the tool list and select a tool first.'; return; }
    const parsed = parseArguments(args.value);
    if (!parsed) {
      feedback.textContent = argumentError;
      return;
    }
    const params = { server: tool.server, name: tool.name, arguments: parsed };
    show('tool', params, `Server: ${params.server}\nTool: ${params.name}\nExact arguments:\n${JSON.stringify(parsed, null, 2)}`);
  }, drawer);
  drawer.append(output, includeLabel);
  const tunnel = el('p', 'tunnel'); host.append(tunnel);
  const password = el('input', 'ssh-secret'); password.type = 'password'; password.autocomplete = 'off';
  password.setAttribute('aria-label', 'SSH password or key passphrase (memory only)'); host.append(password);
  button('open-tunnel', 'Open SSH tunnel', openTunnel);
  button('close-tunnel', 'Close SSH tunnel', closeTunnel);
  const modal = el('section', 'confirmation'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'Confirm bridge action'); modal.hidden = true;
  const details = el('pre', 'confirmation-data'); modal.append(details); host.append(modal);
  const canonicalArgs = el('textarea', 'confirmation-args'); canonicalArgs.setAttribute('aria-label', 'Canonical tool JSON arguments (editable)'); canonicalArgs.hidden = true; modal.append(canonicalArgs);
  const confirmationFeedback = el('p', 'confirmation-feedback');
  confirmationFeedback.id = 'bridge-confirmation-feedback';
  confirmationFeedback.setAttribute('role', 'status');
  canonicalArgs.setAttribute('aria-describedby', confirmationFeedback.id);
  modal.append(confirmationFeedback);
  function clearConfirmationError() {
    confirmationFeedback.textContent = '';
    canonicalArgs.removeAttribute('aria-invalid');
  }
  canonicalArgs.addEventListener('input', clearConfirmationError);
  button('confirm', 'Confirm once', confirm, modal); button('reject', 'Reject', reject, modal);
  let catalog = [], pending = null, result;
  let tunnelState = { status: 'down' };
  let generation = 0, opening = null;
  function configuredHost() {
    return typeof settings.ssh?.host === 'string' ? settings.ssh.host.trim() : '';
  }
  function renderTunnel() {
    tunnel.textContent = `Tunnel ${configuredHost() || '(not configured)'}: ${tunnelState.status}; loopback port ${tunnelState.port || '—'}; host fingerprint ${tunnelState.fingerprint || 'not yet reported'}`;
  }
  function show(kind, params, text) {
    pending = { kind, params }; details.textContent = text;
    clearConfirmationError();
    canonicalArgs.hidden = kind !== 'tool';
    canonicalArgs.value = kind === 'tool' ? JSON.stringify(params.arguments, null, 2) : '';
    modal.hidden = false;
  }
  function setStatus(value) {
    status.textContent = ['connected', 'disconnected', 'error'].includes(value) ? value : 'error';
    status.dataset.state = status.textContent;
    if (value !== 'connected') { generation++; if (opening) opening.cancelled = true; opening = null; pending = null; modal.hidden = true; result = undefined; include.checked = false; tunnelState = { status: 'down' }; renderTunnel(); }
  }
  async function refresh() {
    const response = await transport.request('tools/list'); catalog = response.tools || [];
    tools.replaceChildren(); catalog.forEach((tool, index) => { const option = el('option', '', `${tool.server}: ${tool.name}`); option.value = String(index); tools.append(option); });
    if (catalog.length) tools.firstElementChild.selected = true;
    description.textContent = catalog[0]?.description || '';
    if (tunnelState.id) tunnelState = { ...tunnelState, ...await transport.request('tunnel/status', { id: tunnelState.id }) };
    renderTunnel();
  }
  tools.addEventListener('change', () => { description.textContent = catalog[Number(tools.value)]?.description || ''; });
  function openTunnel() {
    if (opening || tunnelState.id) {
      feedback.textContent = 'Close the existing SSH tunnel before opening another.';
      return;
    }
    const host = configuredHost();
    if (!host) {
      feedback.textContent = 'To use an SSH tunnel, open Provider options and configure Remote over SSH. Other providers do not need SSH.';
      return;
    }
    const { port, user, auth, keyPath, remotePort } = settings.ssh;
    const params = { host, port, user, authMode: auth, keyPath, remotePort };
    if (auth === 'password') params.password = password.value;
    if (auth === 'keyfile') params.passphrase = password.value;
    password.value = '';
    show('ssh', params, `Open SSH connection?\nHost: ${host}:${port}\nUser: ${user}\nAuth: ${auth}\nRemote AI receives page content.`);
  }
  async function confirm() {
    const action = pending; if (!action) return;
    if (action.kind === 'tool') {
      const parsed = parseArguments(canonicalArgs.value);
      if (!parsed) {
        confirmationFeedback.textContent = argumentError;
        canonicalArgs.setAttribute('aria-invalid', 'true');
        canonicalArgs.focus();
        return;
      }
      clearConfirmationError();
      action.params.arguments = parsed;
      canonicalArgs.value = JSON.stringify(parsed, null, 2);
    }
    pending = null; modal.hidden = true;
    if (action.kind === 'tool') {
      result = JSON.stringify(await transport.request('tools/call', action.params)); output.textContent = result; include.checked = false; return; }
    if (opening || tunnelState.id) throw new Error('Close the existing tunnel first');
    // Reserve a local operation before dispatch. Close cancels this exact operation,
    // then waits for its real server ID and acknowledged teardown (never close(undefined)).
    const operation = { generation: ++generation, cancelled: false, done: null };
    opening = operation; tunnelState = { status: 'opening' }; renderTunnel();
    operation.done = (async () => {
      try {
        const opened = await transport.request('tunnel/open', action.params);
        if (operation.cancelled || operation.generation !== generation) {
          if (opened.id) {
            if (operation.generation === generation) tunnelState = { ...opened, status: 'cancelling' };
            await transport.request('tunnel/close', { id: opened.id });
          }
          if (operation.generation === generation) { tunnelState = { status: 'down' }; renderTunnel(); }
          return;
        }
        tunnelState = opened; renderTunnel();
        if (opened.status === 'confirmation-required') show('tofu', { ...action.params, confirmFingerprint: opened.fingerprint }, `First connection — verify this SSH host key independently.\n${opened.host}:${opened.port}\n${opened.fingerprint}`);
        else if (opened.status === 'up') transport.onTunnel?.(opened);
      } catch (error) {
        if (operation.generation === generation) { tunnelState.status = 'error'; renderTunnel(); }
        throw error;
      } finally { if (opening === operation) opening = null; }
    })();
    await operation.done;
  }
  async function closeTunnel() {
    pending = null; modal.hidden = true;
    if (opening) {
      opening.cancelled = true; tunnelState.status = 'cancelling'; renderTunnel();
      return opening.done;
    }
    if (!tunnelState.id) { tunnelState = { status: 'down' }; renderTunnel(); return; }
    const id = tunnelState.id, current = ++generation;
    tunnelState.status = 'closing'; renderTunnel();
    try {
      await transport.request('tunnel/close', { id });
      if (current === generation) { tunnelState = { status: 'down' }; renderTunnel(); }
    } catch (error) {
      if (current === generation) { tunnelState.status = 'error'; renderTunnel(); }
      throw error;
    }
  }
  async function reject() {
    const action = pending; pending = null; modal.hidden = true;
    if (action?.kind === 'tofu') {
      // A TOFU probe has no allocated tunnel. Dismiss locally, not a fake server close.
      tunnelState = { status: 'down' }; renderTunnel();
    }
  }
  renderTunnel();
  return { refresh, confirm, reject, openTunnel, setStatus,
    clearContext() { result = undefined; output.textContent = ''; include.checked = false; pending = null; modal.hidden = true; password.value = ''; },
    takeContext() { const context = include.checked ? result : undefined; include.checked = false; return context; },
  };
}
