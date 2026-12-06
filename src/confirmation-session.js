import { needsConfirmation, estimateCost } from './confirm.js';
import { resolveProvider, resolveProviderEndpoint } from './providers.js';
/** SW-owned single-use approvals: no page or model can choose network destinations. */
export class AnalysisGate {
  constructor(now = Date.now) { this.now = now; this.pending = new Map(); this.session = {seenProviders:[], rememberedProviders:[]}; }
  prepare(extraction, settings, tab, toolContext) {
    this.pending.clear();
    const provider = settings.provider || 'llmgate';
    const resolved = resolveProvider(provider, settings);
    const chars = extraction.text.length + (toolContext?.length || 0) + JSON.stringify(extraction).length;
    const action = {type:'analysis', provider, model:settings.model || resolved.defaultModel, chars,
      host:new URL(resolveProviderEndpoint(resolved.baseUrl, resolved.api)).host};
    action.cost = ['local','ssh'].includes(provider) ? 0 : estimateCost(chars, action.model);
    const required = needsConfirmation(action, {...settings,provider},this.session);
    const id = crypto.randomUUID();
    this.pending.set(id,{extraction,settings:structuredClone(settings),tab:{id:tab.id,windowId:tab.windowId,url:tab.url},toolContext,expires:this.now()+120000,required});
    return {...action,id,required};
  }
  consume(id, approval, settings, tab) {
    const item = this.pending.get(id); this.pending.delete(id);
    if (!item || this.now() > item.expires) throw new Error('Analysis approval expired; try again.');
    if (JSON.stringify(item.settings)!==JSON.stringify(settings) || tab?.id!==item.tab.id || tab?.windowId!==item.tab.windowId || tab?.url!==item.tab.url) throw new Error('Page or provider settings changed; review again.');
    if (item.required && approval.allowed !== true) throw new Error('Analysis denied.');
    const provider=settings.provider || 'llmgate';
    if (!this.session.seenProviders.includes(provider)) this.session.seenProviders.push(provider);
    if (approval.remember === true && approval.allowed === true && !this.session.rememberedProviders.includes(provider)) this.session.rememberedProviders.push(provider);
    return item;
  }
  clear() { this.pending.clear(); }
}
