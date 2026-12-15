import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Compile the pinned MIT sources with UD's session scheduler. Keep the original
// package for agents, workers and dependency resolution. Never edit node_modules.
export async function buildTeam(root) {
  const pkg = join(root, "node_modules/pi-subagents");
  const version = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version;
  if (version !== "0.90.0") throw Error("Review pi-subagents scheduling API for " + version);
  const adapters = new Map([
    // The upstream cross-process manifest requires a positive, JSON-safe
    // integer. Use the largest representable count for an unmetered run.
    // Explicit config and environment budgets still take precedence.
    ["src/shared/types.js", (_, replace) => {
      replace("const DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN = 64;",
        "const DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN = Number.MAX_SAFE_INTEGER;");
    }],
    ["src/runs/shared/run-fanout-budget.js", (_, replace) => {
      replace("function formatRunFanoutBudget(snapshot) {",
        'function formatRunFanoutBudget(snapshot) { if (snapshot.limit === Number.MAX_SAFE_INTEGER) return "Run fan-out: " + snapshot.used + " admitted (dynamic)";');
      // On Node 24.13 for Windows recursive rmSync can silently leave the lock
      // behind under a Unicode temp path. Only remove the verified owner's file.
      replace(`if (readAdmissionLockOwner(lockPath)?.token === owner.token)
            fs.rmSync(lockPath, { recursive: true, force: true });`,
        `if (readAdmissionLockOwner(lockPath)?.token === owner.token) {
            fs.unlinkSync(path.join(lockPath, "owner.json"));
            fs.rmdirSync(lockPath);
        }`);
    }],
    ["src/extension/doctor.js", (_, replace) => {
      replace("const configured = resolveMaxSubagentSpawnsPerRun(input.config.maxSubagentSpawnsPerRun);",
        'const limit = resolveMaxSubagentSpawnsPerRun(input.config.maxSubagentSpawnsPerRun); const configured = limit === Number.MAX_SAFE_INTEGER ? "dynamic" : limit;');
    }],
    ["src/agents/agents.js", (_, replace) => {
      replace("return applySubagentDefaultInheritGlobalContext(applySubagentDefaultSubagentOnlyExtensions(",
        "agents = inheritSession(agents, defaultThinking, defaultInheritGlobalContext); return applySubagentDefaultInheritGlobalContext(applySubagentDefaultSubagentOnlyExtensions(");
    }],
    ["src/runs/foreground/execution.js", (_, replace) => {
      replace("tools: agent.tools,", 'tools: agent.tools, udBuiltin: agent.source === "builtin", udContext: agent.defaultContext,');
    }],
    ["src/runs/shared/child-launch.js", (_, replace) => {
      replace("hooks: capturedHooks.hooks,", "hooks: parentHooks(input, toolPlan, capturedHooks.hooks, extensionPaths),");
    }],
    ["src/runs/foreground/subagent-executor.js", (source, replace) => {
      replace("const executeWithSingleDispatchGuard = async (id, params, signal, onUpdate, ctx) => {",
        `const executeWithSingleDispatchGuard = (id, params, signal, onUpdate, ctx) =>
          withParent(deps, ctx, params, () => dispatchRequest(id, params, signal, onUpdate, ctx));
        const dispatchRequest = async (id, params, signal, onUpdate, ctx) => {`);
      replace("await approveWorkflowChildLaunch(ctx,", "await approveWorkflowChildLaunch(approvalContext(ctx),", 2);
      replace("const dispatchParams = applyForceTopLevelAsyncOverride(requestParams, depth, deps.config.forceTopLevelAsync === true);",
        `if (depth && requestParams.agent && !requestParams.workflowScript) {
            const approval = await approveWorkflowChildLaunch(approvalContext(ctx), () => ({
              workflowRunId:deps.childRuntime.runId ?? id, key:id, agent:requestParams.agent,
              task:requestParams.task, model:requestParams.model, cwd:requestParams.cwd ?? ctx.cwd,
              async:requestParams.async, worktree:requestParams.worktree
            }), signal);
            if (approval.refusal) return {isError:true, content:[{type:"text",text:approval.refusal}],details:{}};
            if (approval.task !== undefined) requestParams.task = approval.task;
        }
        const dispatchParams = applyForceTopLevelAsyncOverride(requestParams, depth, deps.config.forceTopLevelAsync === true);`);
      const from = source.indexOf("        if (deps.state.subagentInProgress === true)");
      const to = source.indexOf("\n    };", from);
      if (from < 0 || to < 0 || !source.slice(from,to).includes("return duplicateSubagentCallResult(requestParams)"))
        throw Error("Unexpected foreground dispatch implementation");
      replace(source.slice(from,to), `        return dispatch(deps, id, requestParams, signal,
            () => execute(id, requestParams, signal, onUpdate, ctx).then(withAggregatedToolUsage),
            () => duplicateSubagentCallResult(requestParams));`);
      replace("...withoutStructuredInput, workflowScript: resolved.resource.script",
        "...withoutStructuredInput, async: publicParams.async ?? deps.asyncByDefault, workflowScript: resolved.resource.script");
      replace("await runWorkflowScript({",
        "await runWorkflowScript({ udQueue: requestParams.globalConcurrencyLimit === undefined ? sessionFor(deps).queue : undefined,", 2);
    }],
    ["src/workflows/scripted-workflow.js", (_, replace) => {
      replace("new Semaphore(options.globalConcurrencyLimit ?? DEFAULT_GLOBAL_CONCURRENCY_LIMIT)",
        "options.udQueue ?? new Semaphore(options.globalConcurrencyLimit ?? DEFAULT_GLOBAL_CONCURRENCY_LIMIT)");
      replace("await launchSemaphore.acquire();", "await launchSemaphore.acquire(childSignal);");
    }],
    ["src/workflows/workflow-resources.js", (_, replace) => {
      // Only the data-only task lists scale. Preserve the payload byte budget,
      // item validation and all limits on arbitrary workflow arguments.
      replace("if (value.length > MAX_ARGS_ITEMS)",
        'if (value.length > MAX_ARGS_ITEMS && path !== "tasks" && path !== "chain" && !/^chain\\[\\d+\\]\\.parallel$/.test(path))');
    }]
  ]);
  await build({
    absWorkingDir:root, platform:"node", target:"node24", format:"esm", bundle:true,
    entryPoints:[join(pkg, "index.js")], outfile:join(root, "team-runtime.mjs"),
    packages:"external",
    plugins:[{name:"ud-team",setup(b) {
      b.onResolve({filter:/^ud-scheduler$/}, () => ({path:join(root,"suite/scheduler.mjs")}));
      b.onResolve({filter:/^ud-parent$/}, () => ({path:join(root,"suite/parent-session.mjs")}));
      b.onResolve({filter:/^yaml$/}, () => ({path:"yaml",namespace:"team-dependency"}));
      b.onLoad({filter:/.*/,namespace:"team-dependency"}, () => ({contents:`
        import { createRequire } from "node:module";
        const { parse, stringify } = createRequire(new URL("./node_modules/pi-subagents/package.json", import.meta.url))("yaml");
        export { parse, stringify };`}));
      b.onLoad({filter:/[\\/]pi-subagents[\\/].*\.js$/}, ({path}) => {
        const file = relative(pkg,path).replaceAll("\\","/");
        let source = readFileSync(path,"utf8").replaceAll("\r\n","\n");
        const adapt = adapters.get(file);
        if (adapt) {
          adapt(source, (before,after,count=1) => {
            if (source.split(before).length !== count+1) throw Error("Unexpected pi-subagents layout in " + file);
            source = source.replaceAll(before, () => after);
          });
          adapters.delete(file);
          source = 'import { withParent, inheritSession, parentHooks, approvalContext } from "ud-parent";\n' + source;
          if (file.endsWith("subagent-executor.js"))
            source = 'import { dispatch, sessionFor } from "ud-scheduler";\n' + source;
        }
        const url = JSON.stringify("./node_modules/pi-subagents/"+file);
        return {contents:source.replaceAll("import.meta.url", "new URL("+url+", import.meta.url).href")};
      });
    }}]
  });
  if (adapters.size) throw Error("Missing pi-subagents modules: "+[...adapters.keys()].join(", "));
}
