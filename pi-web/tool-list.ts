// Only remove declarations. Enforcement still runs at tool_call, including
// for providers that ignore the declared list or return a mixed batch.
export function visibleTools(payload: any, permitted: (name: string) => boolean) {
  const original = payload?.config?.tools ? payload.config : payload;
  if (!Array.isArray(original?.tools)) return;
  const keep = (tool: any) => {
    const name = typeof tool === "string" ? tool : tool?.function?.name ?? tool?.name;
    return typeof name !== "string" || permitted(name);
  };
  const tools = original.tools.flatMap((tool: any) => {
    if (!Array.isArray(tool?.functionDeclarations)) return keep(tool) ? [tool] : [];
    const declarations = tool.functionDeclarations.filter(keep);
    if (declarations.length === tool.functionDeclarations.length) return [tool];
    return declarations.length ? [{ ...tool, functionDeclarations: declarations }] : [];
  });
  if (tools.length === original.tools.length && tools.every((t: any, i: number) => t === original.tools[i])) return;
  const result = { ...original, tools };
  if (!tools.length) {
    delete result.tools;
    delete result.tool_choice;
    delete result.toolConfig;
    delete result.parallel_tool_calls;
  } else {
    if (typeof result.tool_choice === "object" && !keep(result.tool_choice)) delete result.tool_choice;
    const policy = result.toolConfig?.functionCallingConfig;
    if (Array.isArray(policy?.allowedFunctionNames)) {
      const names = policy.allowedFunctionNames.filter(keep);
      if (names.length) result.toolConfig = { ...result.toolConfig, functionCallingConfig: { ...policy, allowedFunctionNames: names } };
      else delete result.toolConfig;
    }
  }
  return original === payload ? result : { ...payload, config: result };
}
