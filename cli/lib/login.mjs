// Interactive login and provider routing. This module never sends or stores a key.
import {createInterface} from "node:readline/promises";
import {Writable} from "node:stream";

export const ultra = {id:"ud-ultradimension", name:"超维方程", console:"https://api.ultradimension.cn/console"};
export const cloud = {id:"ud-clouddream", name:"云梦智联", console:"https://api.tutorial.clouddreamai.com/keys"};
const other = [
  ["openai","OpenAI"], ["anthropic","Anthropic"], ["google","Google Gemini"], ["deepseek","DeepSeek"],
];
const tell = message => process.stderr.write(message + "\n");
const cancelled = () => Error("已取消登录，未更改账号。");

export async function question(prompt, hidden=false) {
  if (!process.stdin.isTTY) throw Error("非交互登录请指定服务商或 --base-url，并用 --key-stdin 传入密钥");
  const output = hidden ? new Writable({write(_data,_enc,done){done();}}) : process.stderr;
  const rl = createInterface({input:process.stdin, output, terminal:true, historySize:0});
  process.stderr.write(prompt);
  try {
    return await new Promise((resolve,reject)=>{
      rl.once("SIGINT",()=>reject(cancelled()));
      rl.once("close",()=>reject(cancelled()));
      rl.question("").then(line=>resolve(line.trim()),reject);
    });
  } finally {
    rl.close();
    if (hidden) process.stderr.write("\n");
  }
}

export async function readKey(stdin) {
  let key = "";
  if (stdin) {
    if (process.stdin.isTTY) throw Error("请通过管道输入密钥，或直接运行 ud login");
    for await (const chunk of process.stdin) {
      key += chunk;
      if (key.length > 16384) throw Error("密钥过长，请只输入一把 API Key");
    }
  } else key = await question("粘贴 API Key（输入隐藏）  ",true);
  return checkedKey(key);
}

function checkedKey(value) {
  const key = value.trim().replace(/^Bearer\s+/i,"").trim();
  if (!/^[!-~]{1,16384}$/.test(key) || key.includes("://"))
    throw Error("请粘贴一把完整的 API Key，不要粘贴网址或命令");
  return key;
}

function preset(service, key) {
  return {provider:service.id, name:service.name, key, api:"chat", base:new URL("/v1",service.console).href};
}

function detect(key) {
  if (/^sk-ultra-open-[\w-]{43}$/.test(key)) return ultra;
  // This shape can be shared by compatible gateways. Use it only in the
  // explicitly labelled two-provider prompt, never to guess a pipe's target.
  if (/^sk-[A-Za-z0-9]{48}$/.test(key)) return cloud;
}

async function otherService(key) {
  const {nativeEndpoint} = await import("./catalog.mjs");
  tell("\n选择其他服务商");
  other.forEach(([,name],i)=>tell("  "+(i+1)+"  "+name));
  tell("  5  自定义接口（含 OpenAI 兼容服务）");
  for (;;) {
    const choice = await question("输入编号，按回车返回  ");
    if (!choice) return;
    if (/^[1-4]$/.test(choice)) {
      const [id,name] = other[Number(choice)-1];
      return {provider:"ud-"+id,name,...nativeEndpoint(id),key};
    }
    if (choice === "5") {
      const provider = await question("给服务取个英文名（回车使用 ud-custom）  ") || "ud-custom";
      const api = await question("协议  chat / responses / anthropic / gemini（回车使用 chat）  ") || "chat";
      return {provider,api,key};
    }
    tell("请输入 1 到 5。");
  }
}

export async function chooseLogin(v) {
  // Explicit custom addresses always keep the existing CLI semantics.
  if (v["base-url"] || v.api || v["no-key"]) return {};
  if (v.provider) {
    const service = [ultra,cloud].find(s=>s.id===v.provider);
    return service ? preset(service) : {};
  }
  if (v["key-stdin"]) {
    const key = await readKey(true);
    if (detect(key)===ultra) return preset(ultra,key);
    throw Error("无法安全判断密钥归属。云梦智联请加 --provider ud-clouddream，其他服务请指定 --base-url");
  }
  if (!process.stdin.isTTY) throw Error("请在终端运行 ud login，或通过 --key-stdin 输入密钥");
  for (;;) {
    tell("\n登录 UD  ·  超维方程 UltraDimension");
    tell("  1  超维方程  "+ultra.console);
    tell("  2  云梦智联  "+cloud.console);
    tell("  3  其他厂商或自定义接口");
    tell("\n直接粘贴上面两家的 API Key。其他厂商请先输入 3。");
    tell("超维专用 Key 连接超维方程，sk- 后接 48 位字母或数字的 Key 连接云梦智联。");
    const answer = await question("API Key 或编号（输入隐藏，Ctrl+C 退出）  ",true);
    if (!answer) continue;
    if (answer==="1" || answer==="2") return preset(answer==="1" ? ultra : cloud);
    if (answer==="3") {
      const chosen = await otherService();
      if (chosen) return chosen;
      continue;
    }
    let key;
    try { key = checkedKey(answer); } catch (e) { tell(e.message); continue; }
    const service = detect(key);
    if (service) return preset(service,key);
    if (key.startsWith("sk-ultra-open-")) {
      tell("超维方程密钥格式不完整，请重新复制。");
      continue;
    }
    tell("密钥格式无法区分平台，尚未发送。选择来源即可继续，无需重新粘贴。");
    const choice = await question("1 超维方程  2 云梦智联  3 其他  回车重新输入  ");
    if (choice==="1" || choice==="2") return preset(choice==="1" ? ultra : cloud,key);
    if (choice==="3") {
      const chosen = await otherService(key);
      if (chosen) return chosen;
    }
  }
}

export function checkDestination(key,api,base) {
  if (key.startsWith("sk-ultra-open-") && (detect(key)!==ultra || base!==preset(ultra).base || api!=="openai-completions"))
    throw Error("超维方程专用密钥只能用于超维方程官方接口，请检查密钥和服务选择。");
}

export function pickDefault(rows, current, service) {
  if (rows.some(row=>row.id===current)) return current;
  if (!service.name) return rows[0].id;
  const chat = rows.filter(row=>!/(?:^|[-_/.])(?:embeddings?|rerank(?:er)?|tts|whisper|dall-e|image|transcribe|moderation)(?:$|[-_/.])/i.test(row.id));
  if (!chat.length) throw Error("未找到对话模型。请核对密钥权限，或用 ud login --model 指定模型。");
  const tools = row=>row.supports_tools ?? row.supports_function_calling ?? row.capabilities?.tools;
  const capable = chat.filter(row=>tools(row)!==false);
  const pool = capable.length ? capable : chat;
  const preferred = pool.find(row=>row.is_default===true || row.default===true) ??
    (service.provider===cloud.id ? pool.find(row=>/qwen.*uncensored/i.test(row.id)) : undefined) ??
    pool.find(row=>tools(row)===true);
  return preferred?.id ?? pool[0].id;
}
