export const AI_AGENT_QUEUE = "AI_AGENT_QUEUE";
export const AI_AGENT_QUEUE_NAME = "ai-agent";
export const AI_AGENT_JOB_NAME = "run-ai-agent";

export const AI_AGENT_LOCK_TTL_SECONDS = 60;
export const AI_AGENT_LOCK_RETRY_DELAY_MS = 5000;
export const AI_AGENT_MAX_LOCK_RETRIES = 5;

/** Human edits to a customer field win over the AI for this long. */
export const CUSTOMER_HUMAN_EDIT_PROTECTION_MS = 24 * 60 * 60 * 1000;

export const AI_AGENT_TOOL_NAMES = [
  "add_tag",
  "update_customer",
  "verify_slip",
  "search_knowledge",
  "close_conversation",
  "handoff"
] as const;

export type AiAgentToolName = (typeof AI_AGENT_TOOL_NAMES)[number];

export const DEFAULT_AI_ENABLED_TOOLS: AiAgentToolName[] = [
  "add_tag",
  "update_customer",
  "verify_slip",
  "close_conversation",
  "handoff"
];

export function isAiAgentToolName(name: string): name is AiAgentToolName {
  return (AI_AGENT_TOOL_NAMES as readonly string[]).includes(name);
}

export const HANDOFF_REASONS = [
  "keyword",
  "low_confidence",
  "policy",
  "customer_request",
  "tool_failure",
  "max_turns",
  "media",
  "plan_limit",
  "knowledge_only",
  "ai_error"
] as const;

export type HandoffReason = (typeof HANDOFF_REASONS)[number];

/** Reasons the AI itself may give when it calls the `handoff` tool. */
export const AI_TOOL_HANDOFF_REASONS = [
  "customer_request",
  "low_confidence",
  "policy",
  "media"
] as const;

/** Unpicked handoffs go back to the AI after a while, except these. */
export const NO_AUTO_HANDBACK_REASONS: HandoffReason[] = ["plan_limit"];

export const HANDOFF_REASON_LABELS: Record<HandoffReason, string> = {
  keyword: "ลูกค้าพิมพ์คำที่ต้องการคุยกับเจ้าหน้าที่",
  low_confidence: "AI ไม่มั่นใจในคำตอบ",
  policy: "คำตอบเข้าหัวข้อที่ร้านห้าม AI ตอบ",
  customer_request: "ลูกค้าขอคุยกับเจ้าหน้าที่",
  tool_failure: "AI ใช้เครื่องมือไม่สำเร็จ",
  max_turns: "AI ตอบครบจำนวนรอบที่ตั้งไว้แล้ว",
  media: "ลูกค้าส่งไฟล์ที่ AI ยังไม่รองรับ",
  plan_limit: "เครดิต AI ของเดือนนี้หมดแล้ว",
  knowledge_only: "ผู้ให้บริการ AI ใช้งานไม่ได้ชั่วคราว",
  ai_error: "AI ทำงานผิดพลาด"
};

/** Builds the 2-3 line note an agent reads when a conversation is handed off. */
export function buildHandoffSummary(reason: HandoffReason, lastCustomerText?: string | null): string {
  const label = HANDOFF_REASON_LABELS[reason];
  const text = lastCustomerText?.trim();
  if (!text) {
    return label;
  }
  const clipped = text.length > 200 ? `${text.slice(0, 200)}…` : text;
  return `${label}\nข้อความล่าสุดของลูกค้า: "${clipped}"`;
}

export const AI_ACTOR = "ai";
