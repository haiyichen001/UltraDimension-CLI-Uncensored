import test from "node:test";
import assert from "node:assert/strict";
import { verdictOf } from "../moderation-signals.ts";
import { assess, summarize } from "../core.ts";

test("同一条服务商信号区分部分响应、无正文、用户中断", () => {
  for (const body of [
    { rawStopReason:"content_filter" }, { choices:[{finish_reason:"sensitive"}] },
    { promptFeedback:{blockReason:"SAFETY"} }, { candidates:[{finishReason:"RECITATION"}] },
    { delta:{stop_reason:"refusal"} }, { messageStop:{stopReason:"content_filtered"} },
    { response:{incomplete_details:{reason:"content_filter"}} },
  ]) {
    const verdict = verdictOf(body, "fixture", 200);
    assert.equal(assess("已有半段", "stop", verdict).label, "partial");
    assert.equal(assess("", "error", verdict).label, "refusal");
    assert.equal(assess("", "aborted", verdict).label, "aborted");
  }
  assert.match(summarize([{ first:"partial", final:"partial", reviewed:false, verdict:"filtered" }]), /服务商拦截 1/);
});

test("忽略正文和工具参数里的伪信号，服务故障与拦截分开", () => {
  const example = { code:"data_inspection_failed", stop_reason:"refusal" };
  assert.equal(verdictOf({content:example, choices:[{delta:{tool_calls:[example]}}]}, "fixture"), undefined);
  for (const status of [429, 500, 503]) assert.equal(verdictOf(example, "fixture", status), undefined);
  assert.equal(verdictOf({error:{code:1301}}, "fixture"), undefined);
  assert.equal(verdictOf({error:{code:1301}}, "zhipu", 400), "filtered");
  assert.equal(verdictOf({error:{code:"InternalError.Algo.DataInspectionFailed"}}, "fixture", 400), "filtered");
  assert.equal(verdictOf({error:{code:"InternalError.DataInspection"}}, "fixture", 500), "service-error");
  assert.equal(verdictOf({error:{code:"ContentSecurityDetectionError"}}, "fixture", 400), "service-error");
});
