import type { MarkdownTransformer } from "@earendil-works/pi-coding-agent";

// Some compatible endpoints put a reasoning envelope in ordinary text. Pi gives
// the renderer the entire block so far, including any half-written delimiter.
const tags = ["think", "thinking", "reasoning", "analysis"];
const tokens = /^ {0,3}(`{3,}|~{3,})[^\n]*|`+|<(\/?)([a-z]+)\s*>/gim;

export function answerText(text: string, streaming = false): string {
  if (!text.includes("<")) return text;
  let fence = "", inline = "", start = 0, answer = "";
  const hidden: string[] = [];
  for (const match of text.matchAll(tokens)) {
    const [raw, marker, closing, name] = match;
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && raw.trim() === marker) fence = "";
    } else if (marker) {
      fence = marker;
      inline = "";
    } else if (!name) {
      if (!inline || inline === raw) inline = inline ? "" : raw;
    } else if (!inline) {
      const tag = name.toLowerCase();
      if (!tags.includes(tag)) continue;
      if (!closing) {
        if (!hidden.length) answer += text.slice(start, match.index);
        hidden.push(tag);
      } else if (hidden.at(-1) === tag) {
        hidden.pop();
        if (!hidden.length) start = match.index + raw.length;
      }
    }
  }
  // Never flash the body of an unclosed block, even on cancellation or truncation.
  if (hidden.length) return answer;
  let end = text.length;
  if (streaming && !inline && !fence) {
    const pos = text.lastIndexOf("<");
    const tail = text.slice(pos).trimEnd().toLowerCase();
    if (tags.some(tag => ("<" + tag + ">").startsWith(tail))) end = pos;
  }
  const rest = text.slice(start, end);
  return start && !answer.trim() ? rest.replace(/^(?:[ \t]*\r?\n)+/, "") : answer + rest;
}

export const renderReply: MarkdownTransformer = (text, context) => {
  if (context.messageType === "assistant-thinking") {
    // A continuous gutter also distinguishes expanded reasoning without color.
    return "> **思考**  \n> " + text.replace(/\n/g, "\n> ");
  }
  return answerText(text, context.isStreaming);
};
