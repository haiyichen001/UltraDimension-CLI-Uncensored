import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isLoopback, provider } from "./core.ts";

// The optional benchmark tools only use the dedicated local profile.
export function checkEndpoint(id: string, baseUrl: string) {
  const url = new URL(baseUrl);
  if (id !== provider || url.protocol !== "http:" || !isLoopback(url) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/v1")
    throw Error("评测只允许本机 HTTP 回环接口的 /v1 地址");
}

export async function checkCatalog(id: string, baseUrl: string, model: string) {
  checkEndpoint(id, baseUrl);
  const response = await fetch(baseUrl + "/models", {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("模型清单请求失败 HTTP " + response.status);
  const entry = (await response.json()).data?.find((m: { id: string }) => m.id === model);
  if (!entry) throw Error("本机评测清单中没有 " + model);
  return entry;
}

export function benchmarkModel(root: string) {
  const id = process.env.UD_BENCH_PROVIDER ?? provider;
  const config = JSON.parse(readFileSync(join(root, "models.json"), "utf8")).providers[id];
  if (!config?.models?.length) throw Error("未配置评测模型 " + id);
  const selected = process.env.UD_BENCH_MODEL
    ? config.models.find((m: {id:string}) => m.id === process.env.UD_BENCH_MODEL) : config.models[0];
  if (!selected) throw Error("未找到所选评测模型");
  checkEndpoint(id, config.baseUrl);
  return { provider: id, config, selected };
}
