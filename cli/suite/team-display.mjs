export { answerText } from "../../pi-ui/reply.ts";

const labels = new Map([
  ["failed", "失败"], ["rejected", "未通过"], ["partial", "未完成"], ["paused", "已暂停"],
  ["stopped", "已停止"], ["running", "执行中"], ["queued", "排队中"], ["complete", "已完成"],
]);

export function agentStatus(status) {
  return labels.get(status) ?? status;
}

// The background widget counts runs, not the steps inside each workflow.
export function backgroundSummary(jobs) {
  if (jobs.every(job => job.status === "complete")) return "";
  const counts = new Map();
  for (const { status } of jobs) {
    const label = labels.get(status) ?? "状态未知";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return "后台任务  " + [...counts].map(([label, count]) => count + " 项" + label).join(" · ");
}
