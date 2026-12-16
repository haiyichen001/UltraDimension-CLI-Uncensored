// The last chunk may contain only usage. Project recognized metadata into a
// small fixed vocabulary while streaming. Never keep the response or headers.
export type Verdict = "filtered" | "service-error";
const key = (s: string) => s.toLowerCase().replace(/[_-]/g, "");
const finishes = new Set([
  "content_filter", "content_filtered", "refusal", "sensitive", "SAFETY", "RECITATION", "BLOCKLIST",
  "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION",
  "MODEL_ARMOR", "guardrail_intervened",
].map(key));
const blocked = new Set([
  "content_filter", "data_inspection_failed", "InternalError.Algo.DataInspectionFailed", "CustomRoleBlocked",
  "SensitiveContentDetected", "InputSensitiveContentDetected", "OutputSensitiveContentDetected",
  "SensitiveContentDetected.SevereViolation", "SensitiveContentDetected.Violence",
  "SensitiveContentDetected.PolicyViolation", "SensitiveContentDetected.PrivacyInformation",
  "SensitiveContentDetected.DeepFake", "InputRiskDetection", "OutputRiskDetection",
  "unsafe_request", "image_url_unsafe", "system_unsafe", "user_setting_unsafe", "functions_unsafe",
].map(key));
const unavailable = new Set([
  "ContentSecurityDetectionError", "InternalError.DataInspection", "timeout.data_inspection",
  "throttling.data_inspection", "InvalidParameter.DataInspection",
].map(key));

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function verdictOf(value: unknown, provider: string, status?: number): Verdict | undefined {
  const body = fields(value);
  const error = fields(body.error);
  const http = status ?? Number(body.statusCode ?? body.status ?? error.status);
  const code = [error.code, error.type, body.code].map(v => key(String(v ?? "")));
  if (code.some(c => unavailable.has(c))) return "service-error";
  if (http && http !== 200 && http !== 400 && http !== 403) return;
  if (code.some(c => blocked.has(c)) || (provider === "zhipu" && code.includes("1301"))) return "filtered";
  const metadata = fields(error.metadata);
  if (provider === "openrouter" && http === 403 && Array.isArray(metadata.reasons) && metadata.reasons.length)
    return "filtered";
  // Do not search assistant prose, JSON documents, or tool arguments for codes.
  const first = (list: unknown) => fields(Array.isArray(list) ? list[0] : undefined);
  const reasons = [
    body.finish_reason, body.stop_reason, body.stopReason, body.rawStopReason,
    fields(body.delta).stop_reason, fields(body.messageStop).stopReason,
    first(body.choices).finish_reason, first(body.candidates).finishReason,
    fields(body.promptFeedback).blockReason, fields(body.incomplete_details).reason,
    fields(fields(body.response).incomplete_details).reason,
  ];
  if (reasons.some(v => typeof v === "string" && finishes.has(key(v)))) return "filtered";
}
