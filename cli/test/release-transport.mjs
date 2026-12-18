// Offline transport for the update subprocesses. Only release metadata and the
// platform-specific fixture may be read. No user service or browser is involved.
import {createReadStream,readFileSync,appendFileSync} from "node:fs";
import {Readable} from "node:stream";
import {archiveName} from "../lib/releases.mjs";
import {pkg} from "../lib/profile.mjs";

const releases = pkg.repository.url+"/releases";
const api = "https://api.github.com/repos"+new URL(pkg.repository.url).pathname+"/releases";
const version = process.env.UD_TEST_VERSION;
const base = releases+"/download/ud-v"+version+"/";
const scenario = process.env.UD_TEST_SCENARIO ?? "";
const archive = process.env.UD_TEST_ARCHIVE;
globalThis.fetch = async (url, request)=>{
  if (request.redirect!=="manual" || new Headers(request.headers).has("authorization")) throw Error("Unexpected request");
  appendFileSync(process.env.UD_TEST_REQUESTS,JSON.stringify(url)+"\n");
  const name=archiveName(version);
  if (scenario==="offline") throw Error("disconnected");
  if (url===releases+"/latest") {
    if (scenario.startsWith("api")) return new Response(null,{status:503});
    return Response.redirect(scenario==="foreign" ? "https://foreign.invalid/tag" : releases+"/tag/ud-v"+version,302);
  }
  if (url===api+"/latest") return Response.json({
    tag_name:"ud-v"+version,draft:false,prerelease:scenario==="api-preview",
    assets:[{id:1,name:"SHA256SUMS",state:"uploaded"},{id:2,name,state:"uploaded"}],
  });
  if (url===base+"SHA256SUMS" || url===api+"/assets/1") {
    const line = readFileSync(archive+".sha","utf8")+"  "+name+"\n";
    if (scenario==="oversize") return new Response("x".repeat(65537));
    return new Response(scenario==="duplicate"?line+line:line);
  }
  if (url===base+name || url===api+"/assets/2") {
    if (scenario==="redirect") return Response.redirect("https://foreign.invalid/asset",302);
    if (scenario==="truncated") return new Response("partial data");
    return new Response(Readable.toWeb(createReadStream(archive)));
  }
  throw Error("Unexpected release request");
};
