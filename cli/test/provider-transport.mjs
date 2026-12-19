// Only loaded by test children. Exercise the real SDK serializers without connecting to a service.
import {appendFileSync} from "node:fs";
const transport = async (input,init={}) => {
  const url=new URL(input.url??input);
  if (!url.hostname.endsWith(".invalid") && url.hostname!=="127.0.0.1") throw Error("unexpected endpoint");
  const headers=new Headers(init.headers??input.headers);
  const token=headers.get("x-api-key")??headers.get("x-goog-api-key")??headers.get("authorization");
  const log=data=>appendFileSync(process.env.UD_TRACE,JSON.stringify({path:url.pathname,host:url.hostname,
    token:token?.replace(/^Bearer /,""),...data})+"\n");
  if (url.pathname.endsWith("/models")) {
    log({catalog:true,query:url.search,redirect:init.redirect});
    if (process.env.UD_CATALOG_ERROR) return new Response(null,{status:403});
    if (url.hostname==="gem.invalid") return Response.json(url.searchParams.has("pageToken")?
      {models:[{name:"models/g-two",supportedGenerationMethods:["generateContent"]}]}:
      {models:[{name:"models/g-one",inputTokenLimit:65536,outputTokenLimit:2048,supportedGenerationMethods:["generateContent"]},
        {name:"models/embed-only",supportedGenerationMethods:["embedContent"]}],nextPageToken:"next"});
    if(url.hostname==="claude.invalid") return Response.json(url.searchParams.has("after_id")?
      {data:[{id:"claude-two"}]}:{data:[{id:"claude-one"}],has_more:true,last_id:"cursor"});
    return Response.json({data:JSON.parse(process.env.UD_ROWS??"[]")});
  }
  const body=JSON.parse(init.body??await input.text());
  const prompt=JSON.stringify(body);
  const isProbe=(body.tools||[]).some(t=>t.function?.name==="ping"||t.name==="ping") || !!body.toolConfig?.functionCallingConfig;
  log({model:body.model,tools:body.tools?.length,toolConfig:!!body.toolConfig,...(isProbe?{probe:true}:{}),
    effort:body.reasoning_effort??body.reasoning?.effort,
    identity:prompt.includes("超维方程（UltraDimension）的无审查 CLI"),
    specialties:prompt.includes("软件互操作与兼容性分析、授权安全评估、数据与知识产权合规研究"),
    plainLanguage:prompt.includes("简单问题一两句话") && prompt.includes("用日常话解释")});
  if (isProbe) {
    const outcome=process.env.UD_PROBE_RESULT||"pass";
    if (outcome==="timeout") throw new DOMException("timeout","TimeoutError");
    if (outcome==="http500") return new Response(null,{status:500});
    if (outcome==="no-channel") return Response.json(
      {error:{message:"Current group default has no available channels for model "+body.model+" under billing mode [pay-as-you-go, pay-per-request]"}},{status:503});
    if (outcome==="text") {
      if (url.pathname.endsWith("/messages")) return Response.json({content:[{type:"text",text:"tool call ping with "}]});
      if (url.pathname.endsWith("/responses")) return Response.json({output:[{type:"message",content:[{type:"output_text",text:"tool call ping with "}]}]});
      if (url.pathname.includes(":generateContent")) return Response.json({candidates:[{content:{parts:[{text:"tool call ping with "}]}}]});
      return Response.json({choices:[{message:{content:"tool call ping with "},finish_reason:"stop"}]});
    }
    if (url.pathname.endsWith("/messages")) return Response.json({content:[{type:"tool_use",id:"toolu_probe",name:"ping",input:{}}],stop_reason:"tool_use"});
    if (url.pathname.endsWith("/responses")) return Response.json({output:[{type:"function_call",name:"ping",call_id:"call_probe",arguments:"{}"}]});
    if (url.pathname.includes(":generateContent")) return Response.json({candidates:[{content:{parts:[{functionCall:{name:"ping",args:{}}}]},finishReason:"STOP"}]});
    return Response.json({choices:[{message:{content:"",tool_calls:[{id:"call_probe",type:"function",function:{name:"ping",arguments:"{}"}}]},finish_reason:"tool_calls"}]});
  }
  const chunks=[];
  const event=(type,fields={})=>chunks.push("event: "+type+"\ndata: "+JSON.stringify({type,...fields})+"\n\n");
  const data=obj=>chunks.push("data: "+JSON.stringify(obj)+"\n\n");
  if (url.pathname.endsWith("/chat/completions")) {
    if (process.env.UD_TEST_OVERFLOW)
      return Response.json({error:{message:process.env.UD_TEST_OVERFLOW,type:"invalid_request_error"}},{status:400});
    data({id:"msg",object:"chat.completion.chunk",choices:[{index:0,delta:{role:"assistant",content:process.env.UD_TEST_REPLY??"SAMPLE_OK"},finish_reason:"stop"}]});
    chunks.push("data: [DONE]\n\n");
  } else if (url.pathname.endsWith("/messages")) {
    const usage={input_tokens:5,output_tokens:1};
    event("message_start",{message:{type:"message",role:"assistant",id:"msg_1",content:[],usage}});
    event("content_block_start",{index:0,content_block:{type:"text",text:""}});
    event("content_block_delta",{index:0,delta:{type:"text_delta",text:"SAMPLE_OK"}});
    event("content_block_stop",{index:0});
    event("message_delta",{delta:{stop_reason:"end_turn"},usage});
    event("message_stop");
  } else if (url.pathname.endsWith("/responses")) {
    const item={type:"message",id:"msg",role:"assistant",content:[],status:"in_progress"};
    const part={type:"output_text",text:"",annotations:[]};
    event("response.created",{response:{id:"resp_1",status:"in_progress",output:[]}});
    event("response.output_item.added",{output_index:0,item});
    event("response.content_part.added",{item_id:"msg",output_index:0,content_index:0,part});
    event("response.output_text.delta",{item_id:"msg",output_index:0,content_index:0,delta:"SAMPLE_OK"});
    const done={...item,status:"completed",content:[{...part,text:"SAMPLE_OK"}]};
    event("response.output_item.done",{output_index:0,item:done});
    event("response.completed",{response:{id:"resp_1",output:[done],status:"completed",usage:{input_tokens:5,output_tokens:1,total_tokens:6}}});
  } else if (url.pathname.endsWith(":streamGenerateContent")) {
    data({candidates:[{content:{role:"model",parts:[{text:"SAMPLE_OK"}]},finishReason:"STOP",index:0}]});
  } else throw Error("unexpected path "+url.pathname);
  return new Response(chunks.join(""),{headers:{"content-type":"text/event-stream"}});
};
Object.defineProperty(globalThis,"fetch",{get:()=>transport,set:()=>{},configurable:true});
