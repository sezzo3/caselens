/** Prices are approximate input USD/million tokens, not quotes or billing limits. */
const PRICES = Object.freeze({'gpt-4o-mini':0.15,'gpt-4o':2.5,'claude-sonnet-4-5':3,'claude-3-5-sonnet':3});
export function estimateCost(chars, model) {
  return Math.max(0, Number(chars) || 0) / 4 * (PRICES[model] || 0) / 1e6;
}
export function needsConfirmation(action, settings = {}, sessionState = {}) {
  if (action.type === 'ssh') return true;
  if (action.type === 'mcp') return !(settings.allowedTools || []).some(([server, name]) => server === action.server && name === action.name);
  if (action.type !== 'analysis') return true;
  const provider = settings.provider || 'llmgate';
  if (sessionState.rememberedProviders?.includes(provider)) return false;
  return !sessionState.seenProviders?.includes(provider)
    || (!['local','ssh'].includes(provider) && action.chars > 4000);
}
