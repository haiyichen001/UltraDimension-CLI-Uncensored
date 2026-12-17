import { isDeepStrictEqual } from "node:util";

// A Web read closes the turn to new local operations. Ask about every fixed
// research or read-only assignment before the first read, even on a one-slot machine.
// Keep the decisions inside this workflow, never in a global or session cache.
export function researchApprovals({prepare, describe, approve, agents, cwd, eligible, onReview}) {
  const pending = new Map();
  const fixedAssignment = ({key, params}) => {
    if (!/^task-\d+$/.test(key)) return false;
    const role = agents.find(a => a.name === params.agent);
    return role?.source === "builtin" && !role.override && !role.runner && !role.machine && !role.launcher &&
      (role.acceptanceRole === "read-only" || ["researcher","webresearch"].includes(role.name));
  };
  return {
    async admit(calls, signal) {
      if (!eligible || calls.length < 2 || !calls.every(fixedAssignment)) return;
      const plans = calls.map(({key, params}) => describe(key, prepare(key, params), params.agent));
      if (plans.some(p => p.cwd !== cwd || p.worktree || p.resume || p.commands?.length || p.async)) return;
      for (const plan of plans) {
        signal.throwIfAborted();
        // Permission hooks may rewrite the task. Keep the original for the
        // comparison and pass their decision (including refusals) on unchanged.
        const decision = await approve(() => structuredClone(plan), signal);
        const review = agents.some(a=>a.name===plan.agent && a.acceptanceRole==="read-only" &&
          a.source==="builtin" && !a.override && !a.runner && !a.machine && !a.launcher);
        pending.set(plan.key, {plan, decision, review});
      }
    },
    launch(key, request, agent, signal) {
      signal.throwIfAborted();
      const saved = pending.get(key);
      pending.delete(key);
      const current = () => describe(key, request, agent);
      if (saved && isDeepStrictEqual(saved.plan, current())) {
        if (saved.review && !saved.decision.refusal && !saved.plan.output)
          onReview?.({workflow:saved.plan.workflowRunId,key,agent:saved.plan.agent});
        return saved.decision;
      }
      return approve(current, signal);
    },
  };
}
