import { resolveProvider, resolveProviderEndpoint } from './providers.js';

export function analysisDestination(settings = {}) {
  const provider = settings.provider || 'llmgate';
  if (provider === 'ssh') {
    if (!settings.ssh?.host || !settings.model) throw new Error('Configure the SSH provider and select a model.');
    return { provider, model:settings.model, host:settings.ssh.host };
  }
  const resolved = resolveProvider(provider,settings);
  const model = settings.model || resolved.defaultModel;
  if (!model) throw new Error('Select a model in Provider options.');
  const host = new URL(resolveProviderEndpoint(resolved.baseUrl,resolved.api)).host;
  return {provider, model, host};
}

/** Analyse click creates one claimable job bound to the original tab and settings. */
export class AnalysisGate {
  constructor(now = Date.now, ttlMs = 120000) { this.now = now; this.ttlMs=ttlMs; this.pending = new Map(); }
  prepare(extraction, settings, tab, toolContext, focused = false) {
    this.clear();
    const action = analysisDestination(settings);
    const id = crypto.randomUUID();
    const timer=setTimeout(()=>this.pending.delete(id),this.ttlMs);
    timer.unref?.();
    this.pending.set(id,{extraction,settings:structuredClone(settings),tab:{id:tab.id,windowId:tab.windowId,url:tab.url},toolContext,focused,expires:this.now()+this.ttlMs,timer});
    return {...action,id};
  }
  consume(id, approval, settings, tab) {
    const item = this.pending.get(id); this.pending.delete(id); clearTimeout(item?.timer);
    if (!item || this.now() > item.expires) throw new Error('Analysis request expired; click Analyse again.');
    if (JSON.stringify(item.settings)!==JSON.stringify(settings) || tab?.id!==item.tab.id || tab?.windowId!==item.tab.windowId || tab?.url!==item.tab.url) throw new Error('Page or provider settings changed; click Analyse again.');
    if (approval.allowed !== true) throw new Error('Analysis denied.');
    return item;
  }
  clear() { for(const item of this.pending.values())clearTimeout(item.timer);this.pending.clear(); }
}
