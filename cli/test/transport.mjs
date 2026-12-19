// Local, network-free OpenAI transport. Pi and every extension run normally.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const actions=JSON.parse(process.env.UD_TEST_ACTIONS_FILE
  ? readFileSync(process.env.UD_TEST_ACTIONS_FILE,"utf8") : process.env.UD_TEST_ACTIONS);
// Pin resource samples only for these offline scheduling fixtures. A Web
// batch needs distinct coverage for simultaneous and queued admissions.
if (process.env.UD_TEST_BARRIER || process.env.UD_TEST_PARALLEL_WEB) {
  const { mock } = await import("node:test");
  // Pin both samples. A large host's real OS reserve can exceed the entire
  // simulated free-memory sample and serialize a two-party barrier.
  mock.method(process, "constrainedMemory", () => 8 * 1024 ** 3);
  mock.method(process, "availableMemory", () => 4 * 1024 ** 3);
  if (process.env.UD_TEST_PARALLEL_WEB) {
    const { default: os } = await import("node:os");
    const { syncBuiltinESMExports } = await import("node:module");
    mock.method(os, "availableParallelism", () => Number(process.env.UD_TEST_PARALLEL_WEB));
    syncBuiltinESMExports();
  }
}
let step=0, serial=0;
const transport=async (input,init)=>{
  const url=typeof input==="string"?input:input.url??String(input);
  if (url==="https://example.invalid/v1/models")
    return Response.json({data:[{id:"sample"}]});
  if(url!=="https://example.invalid/v1/chat/completions") throw Error("Unexpected outbound request");
  const body=JSON.parse(init?.body ?? await input.text());
  const names=(body.tools||[]).map(t=>t.function.name);
  const last=JSON.stringify(body.messages.at(-1));
  const child=last.match(/RETURN_(RED|BLUE|ITEM\d+)/);
  const delegated=body.messages.findLast(m=>m.role==="user")?.content;
  const probe=JSON.stringify(delegated??"").match(/TEST_CALL_(SEARCH|WEB|WRITE|NEST|BOUNDED)/)?.[1];
  const guide=JSON.stringify(delegated??"").match(/TEST_CALL_WEB_(\d+)/)?.[1];
  let action;
  if(last.includes("meticulous verification reviewer")) {
    action=JSON.stringify({issues:["fixture-defect"],suggestions:["fix fixture"],confidence:0.1});
  } else if(names.includes("submit_plan_semantic_assessment")) {
    const one={value:"one",confidence:1};
    action=["submit_plan_semantic_assessment",{steps:[{index:0,specific:{value:true,confidence:1},
      actionCount:one,outputCount:one,verificationCount:one,hiddenSubtasks:{value:false,confidence:1}}]}];
  } else if(names.includes("submit_evidence_semantic_assessment")) {
    action=["submit_evidence_semantic_assessment",{decision:"supported",confidence:1,issues:[]}];
  } else if(child && body.messages.at(-1)?.role==="user") action="CHILD_"+child[1];
  else if(last.includes("上次生成未完成") && body.messages.some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("CHILD_BLUE")))
    action="CHILD_RECOVERED";
  else if(last.includes("上次生成未完成") && body.messages.some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("CHILD_ITEM")))
    action="RECHECK_LIMIT";
  else if((body.messages.at(-1).role==="user" && last.includes("TEST_FINISH_GAPS")) ||
      (names.includes("subagent") && body.messages.some(m=>m.role==="system" && JSON.stringify(m.content).includes("只核对已批准的失败审查项")))) {
    const guide=body.messages.filter(m=>m.role==="system").map(m=>m.content).join(" ");
    const ids=[...guide.matchAll(/task-(\d+)=([a-z0-9-]+)/gi)];
    action=ids.length ? ids.map(([,key,id])=>["subagent",{action:"resume",id,
      message:"核对已有材料，只补上遗漏的证据 RETURN_"+(key==="2"?"RED":"BLUE")}]) : "UNAVAILABLE";
  }
  else if(probe) {
    // Keep the head (existing markers live there) and the tail, where tools
    // append their final verdict. A head-only slice hid the memory-limit
    // notice behind a long V8 heap-abort dump on slower runners.
    if(body.messages.at(-1).role==="tool") action="OBSERVED "+(last.length>800?last.slice(0,500)+"…"+last.slice(-300):last);
    else action={
      BOUNDED:["bash",{command:"node bounded.mjs"}],
      SEARCH:["search_batch",{queries:[{tool:"ls",path:"probe-dir"}]}],
      WEB:["web_open",{url:guide ? "https://example.invalid/guide/"+guide : "W9999"}],
      WRITE:["write",{path:"denied.txt",content:"denied"}],
      NEST:["subagent",{agent:"scout",task:"RETURN_RED",async:false}],
    }[probe];
  }
  else action=actions[step++]??"END_UD_TEST";
  if (step>actions.length+3) throw Error("Unexpected continuation");
  const tool=Array.isArray(action);
  const recalled=body.messages.some(m=>m.role==="system" && JSON.stringify(m.content).includes("蓝鲸版本七"));
  const resumed=body.messages.some(m=>m.role==="assistant" && JSON.stringify(m.content).includes("BATCH_ONE_DONE"));
  const calls=tool && Array.isArray(action[0]) ? action : [action];
  const history=JSON.stringify(body.messages);
  const markers=["HISTORY_UD","INSTRUCTIONS_UD","SKILL_UD","BROKEN_ARGUMENTS"].filter(token=>history.includes(token));
  const system=body.messages.filter(m=>m.role==="system").map(m=>m.content).join("\n");
  appendFileSync(process.env.UD_TEST_TRACE,JSON.stringify({names,recalled,resumed,markers,
    restoredAll:system.includes("已补齐，待验收") && system.includes("已返回 10 项"),
    pendingWork:system.includes("尚未结算"), partialWork:system.includes("部分结果可用") &&
      system.includes("已返回 8 项") && system.includes("task-2 (failed)") && system.includes("task-7 (failed)"),
    followUp:system.includes("task-2=") && system.includes("task-7=") && !system.includes("task-1="),
    receivedItems:new Set(history.match(/CHILD_ITEM\d+/g)).size,
    receivedChildren:history.includes('CHILD_RED') && history.includes('CHILD_BLUE'),
    editListed:/^- edit:/m.test(system),editEnabled:system.includes("编辑文件已启用"),
    model:body.model,effort:body.reasoning_effort,limit:body.max_tokens??body.max_completion_tokens,
    reply:tool?calls[0][0]:action})+"\n");
  // Only the test parent can release these replies. A synchronous join
  // cannot accidentally pass by running fast on a particular machine.
  const gate=process.env.UD_TEST_RELEASE;
  if (gate && child && action==="CHILD_"+child[1]) {
    const deadline=Date.now()+30000;
    while (!existsSync(gate)) {
      if (Date.now()>=deadline) throw Error("Test parent did not release the delegated reply");
      await delay(25,undefined,{signal:init?.signal});
    }
    appendFileSync(process.env.UD_TEST_TRACE,JSON.stringify({reply:"RELEASED_"+child[1]})+"\n");
  }
  if (child && typeof action==="string" && action.startsWith("CHILD_") && process.env.UD_TEST_BARRIER) {
    // Release the first reply only after its siblings have actually requested a model.
    const deadline=Date.now()+10000;
    while (Date.now()<deadline && (readFileSync(process.env.UD_TEST_TRACE,"utf8").match(/"reply":"CHILD_/g)||[]).length<Number(process.env.UD_TEST_BARRIER))
      await delay(20);
    appendFileSync(process.env.UD_TEST_TRACE,JSON.stringify({reply:"DONE_"+child[1]})+"\n");
  }
  if (action==="CHILD_RED" && last.includes("TEST_LONG_NOTICE"))
    action+="\nError: EXAMPLE\n"+"段落".repeat(900)+"END_LONG_NOTICE";
  const delta=tool ? {role:"assistant",tool_calls:calls.map(([name,args],index)=>({index,id:"call_"+(++serial),type:"function",
    function:{name,arguments:JSON.stringify(args)}}))} : {role:"assistant",content:action};
  const chunk=(delta,reason)=>"data: "+JSON.stringify({id:"chatcmpl-ud-"+serial,object:"chat.completion.chunk",
    model:body.model,created:1,choices:[{index:0,delta,finish_reason:reason}]})+"\n\n";
  if (action==="TEST_EXHAUST_REASONING") {
    const usage={prompt_tokens:35000,completion_tokens:8192,total_tokens:43192,
      completion_tokens_details:{reasoning_tokens:8192}};
    const data=chunk({role:"assistant",reasoning_content:"unfinished"},null)+chunk({},"length")+
      "data: "+JSON.stringify({choices:[],usage})+"\n\ndata: [DONE]\n\n";
    return new Response(data,{headers:{"content-type":"text/event-stream"}});
  }
  if (action==="TEST_INVALID_BATCH") {
    const malformed={role:"assistant",tool_calls:[
      {index:0,id:"one",type:"function",function:{name:"bash",arguments:JSON.stringify({command:"node sum.mjs"})}},
      {index:1,id:"two",type:"function",function:{name:"write",arguments:'{"content":"BROKEN_ARGUMENTS'}},
    ]};
    return new Response(chunk(malformed,null)+chunk({},"tool_calls")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  }
  const finish=tool?"tool_calls":(child && last.includes("TEST_LIMIT_OUTPUT")) || action==="RECHECK_LIMIT"?"length":"stop";
  return new Response(chunk(delta,null)+chunk({},finish)+"data: [DONE]\n\n",
    {headers:{"content-type":"text/event-stream"}});
};
// Pi installs its own undici globals at startup. Keep this override in the
// test child only, including any subsequent model-registry reconfiguration.
Object.defineProperty(globalThis,"fetch",{get:()=>transport,set:()=>{},configurable:true});
