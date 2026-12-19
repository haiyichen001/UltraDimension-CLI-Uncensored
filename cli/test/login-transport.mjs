// Exercise real readline prompts, profile files and provider discovery without
// contacting the network or starting an interactive editor in the test runner.
import {appendFileSync} from "node:fs";
import {registerHooks} from "node:module";
import {PassThrough} from "node:stream";

const answers = JSON.parse(process.env.UD_TEST_LOGIN);
if (answers) {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = enabled => {
    input.isRaw = enabled;
    if (enabled) setImmediate(()=>{
      if (!answers.length) throw Error("Unexpected login prompt");
      const answer = answers.shift();
      if (answer===null) input.end();
      else input.write(answer==="\x03" ? answer : answer+"\r");
    });
  };
  Object.defineProperty(process,"stdin",{value:input});
  Object.defineProperty(process.stdout,"isTTY",{value:true});
  process.on("exit",()=>{
    if (answers.length) process.exitCode = 94;
  });
}

registerHooks({load(url,context,next) {
  if (url.endsWith("/pi-coding-agent/dist/bundle/cli.js"))
    return {format:"module", shortCircuit:true, source:'console.log("ENTERED_EDITOR")'};
  return next(url,context);
}});

let requests=0;
globalThis.fetch = async (href,options)=>{
  const url = new URL(href);
  const headers = new Headers(options.headers);
  const key = headers.get("authorization")?.replace(/^Bearer /,"") ??
    headers.get("x-api-key") ?? headers.get("x-goog-api-key");
  appendFileSync(process.env.UD_TRACE,JSON.stringify({url:url.href,redirect:options.redirect,
    expectedKey:key===process.env.UD_TEST_KEY})+"\n");
  if (process.env.UD_TEST_REJECT==="timeout") throw new DOMException("timeout","TimeoutError");
  if (++requests===1 && process.env.UD_TEST_REJECT)
    return new Response(null,{status:Number(process.env.UD_TEST_REJECT)});
  if (!url.pathname.endsWith("/models")) {
    if (url.pathname.endsWith("/messages"))
      return Response.json({content:[{type:"tool_use",name:"ping",input:{}}],stop_reason:"tool_use"});
    if (url.pathname.endsWith("/responses"))
      return Response.json({output:[{type:"function_call",name:"ping",arguments:"{}"}]});
    if (url.pathname.includes(":generateContent"))
      return Response.json({candidates:[{content:{parts:[{functionCall:{name:"ping",args:{}}}]}}]});
    return Response.json({choices:[{message:{tool_calls:[{function:{name:"ping",arguments:"{}"}}]},finish_reason:"tool_calls"}]});
  }
  return Response.json({data:[{id:"text-embedding-3",is_default:true},{id:"embed",type:"embedding"},{id:"text",supports_tools:false},
    {id:"code",supports_tools:true}], models:[{name:"models/code"}]});
};
