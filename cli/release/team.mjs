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
    }],
    ["src/extension/doctor.js", (_, replace) => {
      replace("const configured = resolveMaxSubagentSpawnsPerRun(input.config.maxSubagentSpawnsPerRun);",
        'const limit = resolveMaxSubagentSpawnsPerRun(input.config.maxSubagentSpawnsPerRun); const configured = limit === Number.MAX_SAFE_INTEGER ? "dynamic" : limit;');
    }],
    ["src/runs/foreground/subagent-executor.js", (source, replace) => {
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
