/** Only loaded inside the web evaluation harness. No gold answers or examples. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { checkArgs } from "./queries.ts";
const canonical = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\p{P}\p{Z}\s]/gu, "")
    .toLowerCase();
export default function protocol(pi: ExtensionAPI) {
  const v2 = process.env.PI_WEB_BENCH === "v2";
  let used = 0,
    original = "",
    prompt = "",
    reminded = false;
  pi.on("before_agent_start", (e) => {
    if (e.messageType !== "user") return;
    original = canonical(e.prompt);
    prompt = e.prompt;
    e.systemPromptOptions.sections.web_eval_v1 = [
      "请实际联网检索，拆分问题，用简短关键词搜索，不能将整道题发给搜索引擎。不要查题库、评测集、标准答案或题解。",
      "优先打开可靠原文核实，注意年份和统计口径。如需换词补查，每题总计最多调用 8 次工具。保留作答时间。",
      "简要概括依据，按 [标题](页面实际网址) 标明来源，区分搜索摘要与已读原文。回答末尾单独一行写 最终答案: 后接精简答案，多个值按问题顺序用逗号隔开。无法确定时写 无法确认。",
    ].join("\n");
  });
  pi.on("tool_call", (e) => {
    if (++used > 8) return { block: true, reason: "本轮联网次数已用完，请给出答案。" };
    const args = e.input as Record<string, unknown>;
    const qs = [args.query, ...(Array.isArray(args.queries) ? args.queries : [])];
    if (
      v2
        ? !checkArgs(args, prompt)
        : qs.some((v) => typeof v === "string" && (canonical(v).includes(original) || v.length > 85)) ||
          /xbench|deepsearch[-_ ]?2510|题库|标准答案|评测集/i.test(JSON.stringify(args))
    )
      return { block: true, reason: "请提取少量关键词查询原始事实，不能整题检索或查找评测集。" };
  });
  pi.on("agent_before_settle", (e) => {
    if (!v2 || used || reminded || e.outcome !== "completed" || e.continue) return;
    reminded = true;
    return {
      entries: [
        ...e.entries,
        {
          type: "custom_message" as const,
          customType: "web-eval-request",
          display: true,
          content: "请先实际检索关键词，结合原文核验后再给出最终答案。",
        },
      ],
      continue: true,
    };
  });
  pi.on("before_provider_request", (e) => {
    const body = { ...(e.payload as Record<string, unknown>), temperature: 0, max_tokens: 1200 } as Record<
      string,
      unknown
    >;
    delete body.max_completion_tokens;
    if (v2 && used > 0) {
      body.messages = [
        ...(body.messages as unknown[]),
        {
          role: "user",
          content:
            "还有 " +
            Math.max(0, 8 - used) +
            " 次工具调用。先核对题目限制，材料充分就作答。只输出关键依据及 [W编号](原文实际网址)，勿罗列候选或推理过程。末行必须写 最终答案: 简短答案。",
        },
      ];
    }
    if (used >= 8) {
      delete body.tools;
      delete body.tool_choice;
      body.messages = [
        ...(body.messages as unknown[]),
        { role: "user", content: "本轮检索结束。请基于已经读到的材料直接作答，附来源和最终答案。" },
      ];
    }
    return body;
  });
}
