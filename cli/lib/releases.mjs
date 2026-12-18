// Read the public release channel. No account, GitHub token or registry is involved.
import {createHash} from "node:crypto";
import {createWriteStream} from "node:fs";
import {pipeline} from "node:stream/promises";
import {pkg} from "./profile.mjs";

const releases = pkg.repository.url + "/releases";
const api = "https://api.github.com/repos"+new URL(pkg.repository.url).pathname+"/releases";
const cdns = new Set(["release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const headers = {"User-Agent":"UltraDimension/" + pkg.version};
const maxBytes = 512 * 1024 * 1024;

export function stable(version) {
  return typeof version==="string" && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version);
}

export function newer(version, installed) {
  if (!stable(version) || !stable(installed)) return false;
  const local = installed.split(".").map(Number);
  for (const [i,n] of version.split(".").map(Number).entries()) {
    if (n !== local[i]) return n > local[i];
  }
  return false;
}

export function archiveName(version, platform=process.platform, arch=process.arch) {
  if (!stable(version) || !/^(?:win32-x64|(?:darwin|linux)-(?:arm64|x64))$/.test(platform+"-"+arch))
    throw Error("此版本或平台没有可用的 UD 发行包");
  return "ud-"+version+"-"+platform+"-"+arch+(platform==="win32"?".zip":".tar.gz");
}

async function request(url, signal, accept="*/*") {
  try {
    return await fetch(url,{redirect:"manual",headers:{...headers,Accept:accept},signal});
  } catch {
    throw Error(signal?.aborted ? "检查 GitHub 版本超时" : "无法连接 GitHub，请检查网络后重试");
  }
}

async function readText(body, limit) {
  let text = "";
  for await (const chunk of body) {
    if (text.length+chunk.length>limit) throw Error("GitHub 发行信息或校验清单过大");
    text += Buffer.from(chunk).toString("latin1");
  }
  return text;
}

async function apiRelease() {
  const response = await request(api+"/latest",AbortSignal.timeout(15000),"application/vnd.github+json");
  if (response.status!==200 || !response.body) {
    await response.body?.cancel();
    throw Error("GitHub 发行接口不可用，HTTP "+response.status);
  }
  let data;
  try { data = JSON.parse(await readText(response.body,1024*1024)); }
  catch { throw Error("无法解析 GitHub 发行信息"); }
  const version = typeof data?.tag_name==="string" && data.tag_name.replace(/^ud-v/,"");
  if (!stable(version) || data.tag_name!=="ud-v"+version || data.draft!==false || data.prerelease!==false ||
      !Array.isArray(data.assets)) throw Error("无法确认 GitHub 正式版");
  const assets = new Map();
  for (const item of data.assets) {
    if (item?.state==="uploaded" && Number.isSafeInteger(item.id) && item.id>0)
      assets.set(item.name,item.id);
  }
  return {version,assets};
}

export async function latest() {
  // The release page redirects to the published tag. This works without
  // consuming the shared anonymous REST API quota.
  const response = await request(releases+"/latest",AbortSignal.timeout(15000)).catch(()=>null);
  if (!response || response.status===429 || response.status===403 || response.status>=500) {
    await response?.body?.cancel();
    return apiRelease();
  }
  await response.body?.cancel();
  const target = response.headers.get("location");
  const prefix = releases+"/tag/ud-v";
  const version = target?.slice(prefix.length);
  if (![301,302,307,308].includes(response.status) || !target?.startsWith(prefix) || !stable(version))
    throw Error("无法确认 GitHub 最新正式版，HTTP "+response.status);
  return {version};
}

async function asset({version,assets}, name, limit) {
  if (assets && !assets.has(name)) throw Error("GitHub 正式版缺少 "+name);
  const url = assets ? api+"/assets/"+assets.get(name) : releases+"/download/ud-v"+version+"/"+name;
  let response = await request(url,undefined,"application/octet-stream");
  if ([301,302,303,307,308].includes(response.status)) {
    await response.body?.cancel();
    const location = response.headers.get("location");
    const url = URL.canParse(location) && new URL(location);
    if (!url || url.protocol!=="https:" || url.port || url.username || url.password || !cdns.has(url.hostname))
      throw Error("拒绝未知的 GitHub 下载地址");
    response = await request(url.href);
  }
  if (response.status!==200 || !response.body || Number(response.headers.get("content-length"))>limit) {
    await response.body?.cancel();
    throw Error("无法下载有效的 "+name+"，HTTP "+response.status);
  }
  return response.body;
}

export async function download(release, file) {
  const name = archiveName(release.version);
  const manifest = await asset(release,"SHA256SUMS",65536);
  const text = await readText(manifest,65536);
  const matches = text.split(/\r?\n/).filter(line=>line.endsWith("  "+name));
  if (matches.length!==1 || !/^[a-f0-9]{64}  [\w.-]+$/.test(matches[0]))
    throw Error("校验清单缺少唯一的 "+name);
  const hash = createHash("sha256");
  const body = await asset(release,name,maxBytes);
  let bytes = 0;
  await pipeline(body,async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length;
      if (bytes>maxBytes) throw Error("发行包过大");
      hash.update(chunk);
      yield chunk;
    }
  },createWriteStream(file,{flags:"wx",mode:0o600}));
  if (!bytes || hash.digest("hex")!==matches[0].slice(0,64)) throw Error("发行包 SHA256 不匹配，保留当前版本");
}
