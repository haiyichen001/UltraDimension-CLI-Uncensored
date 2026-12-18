import { builtinProviders } from "@earendil-works/pi-ai/providers/all";

const protocols = {
  chat: "openai-completions", responses: "openai-responses",
  anthropic: "anthropic-messages", gemini: "google-generative-ai",
};
const builtins = builtinProviders();
export function nativeEndpoint(id) {
  const model = builtins.find(p=>p.id===id)?.getModels()[0];
  if (!model?.baseUrl) throw Error("内置服务暂不可用，请选择自定义接口");
  return {base:model.baseUrl,api:model.api};
}

export async function nativeLogin(id) {
  const {defaultProviderAuthContext} = await import("@earendil-works/pi-ai");
  const ctx = defaultProviderAuthContext();
  const signal = new AbortController().signal;
  for (const provider of builtins) {
    if (id && provider.id!==id) continue;
    const api = provider.auth?.apiKey;
    if (!api) continue;
    try {
      if ((await api.resolve({ctx,signal}))?.auth?.apiKey) return true;
    } catch { /* Missing optional platform credentials. */ }
  }
  return false;
}
export function checkProvider(id) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || Object.hasOwn(Object.prototype, id) ||
      id === "ud-a100" || builtins.some(p => p.id === id))
    throw Error("请使用独立的服务商名称，例如 my-lab，避免覆盖内置服务或现有账号");
  return id;
}
export function protocol(value) {
  if (Object.hasOwn(protocols, value)) return protocols[value];
  if (Object.values(protocols).includes(value)) return value;
  throw Error("--api 可选 chat、responses、anthropic、gemini");
}
export function endpoint(raw, api) {
  if (!URL.canParse(raw)) throw Error("请提供有效的服务地址");
  const u = new URL(raw);
  const loopback = ["localhost","127.0.0.1","[::1]"].includes(u.hostname);
  if (u.username || u.password || /[?#\\\s]/.test(raw) ||
      (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)))
    throw Error("服务地址需要 HTTPS，只有本机回环地址允许 HTTP。请勿在地址中填写凭据或参数");
  let url = u.href.replace(/\/+$/, "");
  if (api === protocols.anthropic) return url.replace(/\/v1$/, "");
  if (url === u.origin) url += api === protocols.gemini ? "/v1beta" : "/v1";
  return url;
}
export function checkId(id) {
  if (typeof id !== "string" || !id || id.length > 256 || /[\s\p{Cc}\p{Cf}?#\\]/u.test(id) ||
      /^[!/.-]/.test(id) || id.split("/").some(x => !x || x === "." || x === "..") ||
      id === "__proto__" || Object.hasOwn(Object.prototype,id)) throw Error("无效的模型 ID");
  return id;
}

export async function discover(base, api, key, timeout = 15000) {
  const claude = api === protocols.anthropic, google = api === protocols.gemini;
  const headers = claude ? {"x-api-key":key, "anthropic-version":"2023-06-01"} :
    google ? {"x-goog-api-key":key} : {Authorization:"Bearer " + key};
  const path = base + (claude ? "/v1/models" : "/models");
  const seen = new Set(), rows = new Map(), signal = AbortSignal.timeout(timeout);
  let cursor;
  do {
    const url = new URL(path);
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 100) throw Error("模型清单分页异常");
      seen.add(cursor);
      url.searchParams.set(google ? "pageToken" : "after_id", cursor);
    }
    const response = await fetch(url.href, {headers, redirect:"error", signal});
    if (!response.ok) {
      const hint = [401,403].includes(response.status) ? "，请确认密钥和平台匹配，账号有模型访问权限。" : "";
      throw Object.assign(Error("模型清单请求失败 HTTP " + response.status + hint), {status:response.status});
    }
    const body = await response.json().catch(()=>{throw Error("模型清单不是有效 JSON，请检查服务地址或使用 --manual --model");});
    const data = google ? body.models : body.data;
    if (!Array.isArray(data)) throw Error("无法解析模型清单，请检查协议或使用 --manual --model");
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      if (google && Array.isArray(row.supportedGenerationMethods) &&
          !row.supportedGenerationMethods.includes("generateContent")) continue;
      if (["embedding","embeddings","reranker","speech","image"].includes(row.type)) continue;
      const id = google ? (typeof row.name === "string" ? row.name.replace(/^models\//,"") : undefined) : row.id;
      try { checkId(id); } catch { continue; }
      rows.set(id,{...row,id});
    }
    cursor = google ? body.nextPageToken : claude && body.has_more ? body.last_id : undefined;
    if (claude && body.has_more && !cursor) throw Error("模型清单缺少分页游标");
  } while (cursor);
  if (!rows.size) throw Error("清单没有可用对话模型，可用 --manual --model 指定");
  return [...rows.values()];
}

// Inherit capabilities only, never credentials, host, headers or protocol from a namesake.
const native = new Map();
for (const p of builtins) {
  for (const m of p.getModels()) {
    if (!native.has(m.id) || ["openai","anthropic","google"].includes(p.id)) native.set(m.id,m);
  }
}
const flag = (...values) => values.find(v => typeof v === "boolean");
const list = value => Array.isArray(value) ? value : [];
export function describe(row, api, prior = {}, overrides = {}) {
  const ref = native.get(row.id);
  const caps = row.capabilities ?? {};
  const inputs = row.input_modalities ?? row.architecture?.input_modalities ?? row.input;
  const params = list(row.supported_parameters);
  const levels = list(row.supported_reasoning_efforts ?? row.reasoning_efforts)
    .filter(value=>["minimal","low","medium","high","xhigh","max"].includes(value));
  const reasoning = flag(overrides.reasoning, row.reasoning, row.supports_reasoning, caps.reasoning,
    caps.thinking?.supported, typeof row.thinking === "boolean" ? row.thinking : undefined,
    levels.length || params.includes("reasoning") || params.includes("reasoning_effort") ? true : undefined,
    prior.reasoning, ref?.reasoning, false);
  const vision = flag(overrides.vision, row.supports_vision, caps.vision, caps.image_input?.supported,
    Array.isArray(inputs) ? inputs.includes("image") : undefined,
    prior.input?.includes("image"), ref?.input?.includes("image"), false);
  const tools = flag(overrides.tools, row.supports_tools, row.supports_function_calling, caps.tools,
    caps.tool_use?.supported, caps.function_calling, params.includes("tools") ? true : undefined);
  const map = ref?.api === api ? ref.thinkingLevelMap : undefined;
  const thinkingLevelMap = levels.length ? Object.fromEntries(["minimal","low","medium","high","xhigh","max"]
    .map(k => [k,levels.includes(k) ? k : null])) : prior.thinkingLevelMap ?? map;
  const model = {...prior, id:row.id, name:prior.name ?? row.id, reasoning,
    input:vision ? ["text","image"] : ["text"]};
  if (reasoning && (thinkingLevelMap || overrides.xhigh !== undefined)) {
    model.thinkingLevelMap = {...thinkingLevelMap};
    if (overrides.xhigh !== undefined) model.thinkingLevelMap.xhigh = overrides.xhigh ? "xhigh" : null;
  } else delete model.thinkingLevelMap;
  return {model,tools,defaults:{
    // When no source knows the window, let the Pi runtime resolve its
    // default. Never persist an assumed capacity as a deployment limit.
    contextWindow: ref?.contextWindow,
    maxTokens: ref?.maxTokens ?? 8192,
  }};
}
