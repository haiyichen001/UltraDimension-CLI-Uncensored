// One ledger per Pi session. Never interpret child prose, file references or
// model-generated status lines as task state. The session log is the journal.
const token = value => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(value);
const runId = value => token(value) && value !== "unavailable";
const terminal = new Set(["completed","stopped","failed","paused"]);
const parts = value => Array.isArray(value) ? value : [];

export class AgentTasks {
  #runs = new Map();
  #recent = new Set();
  #calls = new Map();
  #launches = new Set();
  #active = new Set();
  #reviews = new Map();

  reviewLaunched(scope) {
    if (!runId(scope?.workflow) || !token(scope.key)) return;
    if (!this.#reviews.has(scope.workflow)) this.#reviews.set(scope.workflow,new Map());
    if (token(scope.agent)) this.#reviews.get(scope.workflow).set(scope.key,scope.agent);
  }

  // Only a live, approved, read-only launch may receive a targeted follow-up.
  // An intervening user turn, replay, or an earlier wake consumes this scope.
  takeReviews(message) {
    const ids = new Map();
    if (message?.customType !== "subagent-notify") return ids;
    for (const result of parts(message.details?.runs)) {
      const id = result?.workflowRunId;
      const approved = this.#reviews.get(id);
      this.#reviews.delete(id);
      if (!this.#active.delete(id) || !approved || result.status !== "failed") continue;
      for (const child of parts(result.childRuns)) {
        if (child?.status === "failed" && token(child.agent) && approved.get(child.workflowKey) === child.agent && runId(child.runId))
          ids.set(child.runId,child.workflowKey);
      }
    }
    return ids;
  }

  #find(id) {
    if (!runId(id)) return;
    for (const [workflow,run] of this.#runs)
      for (const item of run.items.values()) if (item.id === id) return {workflow,run,item};
  }

  restore(branch) {
    this.#runs.clear();
    this.#launches.clear();
    this.#calls.clear();
    this.#recent.clear();
    for (const entry of branch) this.observe(entry.message ?? entry);
    this.#launches.clear();
    this.#active.clear();
    this.#reviews.clear();
    this.#calls.clear();
    this.#recent.clear();
  }

  observe(message) {
    const {role, customType, details} = message;
    if (role === "user") {
      this.#launches.clear();
      this.#active.clear();
      this.#reviews.clear();
      this.#recent.clear();
      return;
    }
    if (role === "assistant") {
      for (const call of parts(message.content)) {
        if (call?.type !== "toolCall" || call.name !== "subagent" || !call.id || call.argumentsError) continue;
        if (Array.isArray(call.arguments?.tasks)) this.#launches.add(call.id);
        if (call.arguments?.action !== "resume") continue;
        const target = this.#find(call.arguments.id ?? call.arguments.runId);
        if (target && target.item.status==="failed") this.#calls.set(call.id,target);
      }
    }
    if (role === "toolResult" && message.toolName === "subagent") {
      const source = this.#calls.get(message.toolCallId);
      this.#calls.delete(message.toolCallId);
      const initiated = this.#launches.delete(message.toolCallId);
      if (message.isError) return;
      if (details?.mode==="workflow" && runId(details.asyncId)) {
        this.#start(details.asyncId);
        if (initiated) this.#active.add(details.asyncId);
      }
      if (source && details?.mode==="single" && runId(details.asyncId)) {
        Object.assign(source.item,{id:details.asyncId,status:"running",incomplete:false});
        source.run.revised = true;
        this.#recent.add(source.workflow);
      }
    } else if (customType === "subagent-incremental-child-notify") {
      if (!runId(details?.workflowRunId) || !token(details.childKey)) return;
      const run = this.#start(details.workflowRunId);
      if (!run.final && terminal.has(details.outcome))
        run.items.set(details.childKey, {status:details.outcome});
      this.#recent.add(details.workflowRunId);
    } else if (customType === "subagent-notify") {
      for (const result of parts(details?.runs)) {
        if (!terminal.has(result?.status)) continue;
        if (!runId(result.workflowRunId)) {
          const source = this.#find(result.runId);
          if (source?.item.status === "running") {
            source.item.status = result.status;
            this.#recent.add(source.workflow);
          }
          continue;
        }
        const run = this.#start(result.workflowRunId);
        // A workflow receipt wins over duplicate or late incremental notices.
        if (run.revised || run.final === result.status) continue;
        run.final = result.status;
        for (const child of parts(result.childRuns)) {
          if (!token(child?.workflowKey) || !terminal.has(child.status)) continue;
          run.items.set(child.workflowKey,{status:child.status, id:runId(child.runId)?child.runId:undefined});
        }
        for (const output of parts(result.childOutputs)) {
          const item = run.items.get(output?.workflowKey);
          if (item && (output.previewTruncated || output.previewUnavailableReason)) item.incomplete = true;
        }
        this.#recent.add(result.workflowRunId);
      }
      const finished = [...this.#runs].filter(([,v])=>v.final);
      for (const [key] of finished.slice(0,-8)) {
        this.#recent.delete(key);
        this.#runs.delete(key);
        this.#reviews.delete(key);
        this.#active.delete(key);
      }
    }
  }

  #start(id) {
    if (!this.#runs.has(id)) this.#runs.set(id,{items:new Map()});
    return this.#runs.get(id);
  }

  summary() {
    const lines = [];
    for (const [id,run] of this.#runs) {
      if (run.final && !this.#recent.has(id)) continue;
      const ok=[], gaps=[], review=[];
      for (const [key,item] of run.items) {
        if (item.status === "completed") {
          ok.push(key);
          if (item.incomplete) review.push(key);
        } else gaps.push(key+" ("+item.status+")");
      }
      const state = !run.final ? "尚未结算" : run.revised && !gaps.length ? "已补齐，待验收" :
        run.final==="failed" && ok.length ? "部分结果可用" :
        ({completed:"已返回",stopped:"已停止",paused:"已暂停",failed:"失败"})[run.final];
      lines.push([id+" "+state, "已返回 "+ok.length+" 项",
        gaps.length && "未完成 "+gaps.slice(0,16).join("、"),
        review.length && "正文待核对 "+review.slice(0,16).join("、")].filter(Boolean).join("，"));
    }
    if (!lines.length) return;
    return ["以下仅为实际执行状态，任务返回后仍要核对验收条件。保留已完成的结果，只补缺口。上游缺证据时暂停依赖步骤，其他独立工作可继续。",
      ...lines.slice(-8)].join("\n").slice(0,3000);
  }

  // Guidance for a user-initiated follow-up. No callback or hidden relaunch.
  followUps() {
    const latest = [...this.#runs.values()].reverse().find(r=>r.final);
    if (!latest || latest.final!=="failed") return;
    const ids=[...latest.items].filter(([,item])=>item.status==="failed" && item.id)
      .map(([key,item])=>key+"="+item.id).slice(0,16);
    if (ids.length) return "最近一组未完成的子任务 "+ids.join("、")+
      "。仅当用户要继续对应的任务时，用 subagent 的 action=resume、id 和 message 把缺少的证据交回原执行者核对。先检查已有改动，不要重放成功项。";
  }
}
