import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Fault injection for the opt-in live test only. Simulate a text-only stop
// after the first real read. The next request gets the original tool set.
export default function pauseOnce(pi: ExtensionAPI) {
  if (process.env.UD_TEST_PAUSE !== "1") return;
  let inject = false;
  pi.on("message_end", ({ message }) => {
    if (
      message.role === "toolResult" &&
      message.toolName === "read" &&
      !message.isError &&
      message.content.some((b) => b.type === "text" && b.text.startsWith("下一份文件 "))
    ) {
      if (!alreadyInjected) inject = true;
    }
  });
  let alreadyInjected = false;
  pi.on("before_provider_request", (event, ctx) => {
    if (!inject || ctx.mode !== "rpc") return;
    inject = false;
    alreadyInjected = true;
    const { tools, tool_choice, ...body } = event.payload as {
      tools?: unknown;
      tool_choice?: unknown;
      messages: unknown[];
    };
    return {
      ...body,
      messages: [
        ...body.messages,
        {
          role: "user",
          content:
            "这是一次中断恢复测试。本次只回复以下文字，不要附加其他内容：我将直接执行这些操作。开始执行。",
        },
      ],
    };
  });
}
