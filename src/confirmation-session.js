import { needsConfirmation, estimateCost } from './confirm.js';
import { resolveProvider, resolveProviderEndpoint } from './providers.js';
/** SW-owned single-use approvals: no page or model can choose network destinations. */
export class AnalysisGate {
  constructor(now = Date.now, ttlMs = 120000) { this.now = now; this.ttlMs=ttlMs; this.pending = new Map(); this.session = {seenProviders:[], rememberedProviders:[]}; }
  prepare(extraction, settings, tab, toolContext, focused = false) {
    this.clear();
    const provider = settings.provider || 'llmgate';
    const resolved = resolveProvider(provider, settings);
    const chars = focused ? 8500 + (toolContext?.length || 0) : extraction.text.length + (toolContext?.length || 0) + JSON.stringify(extraction).length;
    const action = {type:'analysis', provider, model:settings.model || resolved.defaultModel, chars,
      host:new URL(resolveProviderEndpoint(resolved.baseUrl, resolved.api)).host};
    action.cost = ['local','ssh'].includes(provider) ? 0 : estimateCost(chars, action.model);
    const required = needsConfirmation(action, {...settings,provider},this.session);
    const id = crypto.randomUUID();
    const timer=setTimeout(()=>this.pending.delete(id),this.ttlMs);
    timer.unref?.();
    this.pending.set(id,{extraction,settings:structuredClone(settings),tab:{id:tab.id,windowId:tab.windowId,url:tab.url},toolContext,focused,expires:this.now()+this.ttlMs,required,timer});
    return {...action,id,required};
  }
  consume(id, approval, settings, tab) {
    const item = this.pending.get(id); this.pending.delete(id); clearTimeout(item?.timer);
    if (!item || this.now() > item.expires) throw new Error('Analysis approval expired; try again.');
    if (JSON.stringify(item.settings)!==JSON.stringify(settings) || tab?.id!==item.tab.id || tab?.windowId!==item.tab.windowId || tab?.url!==item.tab.url) throw new Error('Page or provider settings changed; review again.');
    if (item.required && approval.allowed !== true) throw new Error('Analysis denied.');
    const provider=settings.provider || 'llmgate';
    if (!this.session.seenProviders.includes(provider)) this.session.seenProviders.push(provider);
    if (approval.remember === true && approval.allowed === true && !this.session.rememberedProviders.includes(provider)) this.session.rememberedProviders.push(provider);
    return item;
  }
  clear() { for(const item of this.pending.values())clearTimeout(item.timer);this.pending.clear(); }
}
