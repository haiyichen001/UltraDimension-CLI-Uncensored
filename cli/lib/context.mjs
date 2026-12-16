// Input capacity is independent of the maximum generated response.
const valid = n => Number.isSafeInteger(n) && n > 0;

// Adapted from pi-custom-provider-model 0.1.3, src/limits.ts (MIT).
// The narrowest explicit limit wins. A generic max_tokens is ambiguous.
function smallest(fields) {
  return fields.filter(valid).sort((a,b) => a-b)[0];
}

export function endpointLimits(entry) {
  const tokens = fields => smallest(fields.map(v => typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v));
  const window = tokens([entry.context_length, entry.context_window, entry.contextWindow,
    entry.max_model_len, entry.max_context_length, entry.n_ctx, entry.top_provider?.context_length,
    entry.per_request_limits?.prompt_tokens, entry.max_input_tokens, entry.inputTokenLimit, entry.max_input_length]);
  return {
    contextWindow: window,
    maxTokens: tokens([entry.max_output_tokens, entry.max_completion_tokens, entry.maxTokens,
      entry.top_provider?.max_completion_tokens, entry.per_request_limits?.completion_tokens, entry.outputTokenLimit]),
  };
}

// Adapted from pi-adaptive-compaction 0.1.1 (MIT). Let Pi's native
// modelOverrides own the trigger, cut point, manual mode and overflow recovery.
// Bound headroom on long contexts and leave space for history on small ones.
export function compactionBudget(contextWindow) {
  const ratio = contextWindow > 500_000 ? 0.4 : 0.1;
  return {
    reserveTokens: Math.min(65_536, Math.floor(contextWindow / 4),
      Math.max(16_384, Math.floor(contextWindow * ratio))),
    keepRecentTokens: Math.min(Math.floor(contextWindow / 3),
      Math.max(20_000, Math.floor(contextWindow * 0.1))),
  };
}

// Only update the signed-in model and values previously managed by UD.
// Keep the last explicit server limits across incomplete responses and outages.
export function applyModelContext(provider, model, settings, state, entry, defaults, limits = {}, observedWindow) {
  const key = provider + "/" + model.id;
  const prev = state.context?.key === key ? state.context : {};
  const metadata = entry?.id === model.id ? endpointLimits(entry) : {};
  const serverWindow = metadata.contextWindow ?? prev.serverWindow;
  const serverOutput = metadata.maxTokens ?? prev.serverOutput;
  const windowUpdatedAt = metadata.contextWindow ? Date.now() : prev.windowUpdatedAt;
  const customWindow = valid(model.contextWindow) && model.contextWindow !== prev.window;
  const customOutput = valid(model.maxTokens) && model.maxTokens !== prev.output;
  // An explicit CLI cap is still a cap when it equals the last observed server limit.
  const configured = limits.contextWindow ?? (customWindow ? model.contextWindow : prev.customWindow);
  const requested = limits.maxTokens ?? (customOutput ? model.maxTokens : prev.customOutput);
  const requestedWindow = smallest([serverWindow, configured]) ?? defaults.contextWindow;
  model.contextWindow = smallest([requestedWindow, observedWindow]);
  const output = smallest([serverOutput, requested]) ?? defaults.maxTokens;
  const observedBase = model.contextWindow !== requestedWindow ? {contextWindow:requestedWindow, maxTokens:output} : undefined;
  model.maxTokens = model.contextWindow ? Math.min(output, Math.max(1, Math.floor(model.contextWindow / 4))) : output;
  const managed = model.contextWindow ? setManagedBudget(settings, key, prev, model.contextWindow) : {};
  if (!model.contextWindow) clearManagedBudget(settings, {context:prev});
  state.context = {key, window:model.contextWindow, output:model.maxTokens, serverWindow, serverOutput, observedBase, windowUpdatedAt,
    customWindow:configured, customOutput:requested, managed,
    checkedAt:entry?.id === model.id ? Date.now() : prev.checkedAt,
    failedAt:entry?.id === model.id ? undefined : prev.failedAt};
}

function setManagedBudget(settings, key, prev, window) {
  const compaction = settings.compaction ??= {};
  const overrides = compaction.modelOverrides ??= {};
  const policy = overrides[key] ??= {};
  const managed = {};
  for (const [field, value] of Object.entries(compactionBudget(window))) {
    if (policy[field] !== undefined && policy[field] !== prev.managed?.[field]) continue;
    if (compaction[field] !== undefined) {
      delete policy[field];
      continue;
    }
    policy[field] = managed[field] = value;
  }
  return managed;
}

export function clearManagedBudget(settings, state) {
  const context = state.context;
  const overrides = settings.compaction?.modelOverrides;
  const policy = overrides?.[context?.key];
  if (!policy) return;
  for (const field of ["reserveTokens","keepRecentTokens"]) {
    if (policy[field] === context.managed?.[field]) delete policy[field];
  }
  if (!Object.keys(policy).length) delete overrides[context.key];
}
