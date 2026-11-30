import type { Locale } from "./i18n";

/** Who is answering the customer (Stage 11, `Conversation.handler`). */
export type ConversationHandler = "AI" | "HUMAN";

export type HandoffReason =
  | "keyword"
  | "low_confidence"
  | "policy"
  | "customer_request"
  | "tool_failure"
  | "max_turns"
  | "plan_limit"
  | "knowledge_only"
  | "ai_error"
  | "media";

export type MemberAvailability = "ONLINE" | "AWAY" | "OFFLINE";

export type HandlerFields = {
  handler?: ConversationHandler | null;
  handlerChangedAt?: string | null;
  handoffReason?: string | null;
  handoffSummary?: string | null;
  aiTurnCount?: number | null;
  status?: string | null;
};

const HANDOFF_REASON_LABELS: Record<HandoffReason, Record<Locale, string>> = {
  keyword: { th: "ลูกค้าพิมพ์คำที่ต้องให้คนตอบ", en: "Customer used an escalation keyword" },
  low_confidence: { th: "AI ไม่มั่นใจในคำตอบ", en: "AI was not confident enough" },
  policy: { th: "เป็นหัวข้อที่ห้าม AI ตอบ", en: "Topic is blocked for AI" },
  customer_request: { th: "ลูกค้าขอคุยกับคน", en: "Customer asked for a person" },
  tool_failure: { th: "AI ทำงานต่อไม่ได้", en: "An AI action failed" },
  max_turns: { th: "คุยกับ AI ครบจำนวนรอบแล้ว", en: "Reached the AI turn limit" },
  plan_limit: { th: "เครดิต AI เดือนนี้หมด", en: "AI credits for this month ran out" },
  knowledge_only: { th: "ไม่มีข้อมูลในคลังความรู้", en: "No matching knowledge" },
  ai_error: { th: "AI ตอบไม่สำเร็จ", en: "AI could not reply" },
  media: { th: "ลูกค้าส่งไฟล์ที่ AI อ่านไม่ได้", en: "Customer sent media AI cannot read" }
};

export function handoffReasonLabel(reason: string | null | undefined, locale: Locale): string | null {
  if (!reason) {
    return null;
  }
  const known = HANDOFF_REASON_LABELS[reason as HandoffReason];
  return known ? known[locale] : reason;
}

/** Conversations default to AI when the API predates Stage 11 and sends no handler. */
export function resolveHandler(conversation: HandlerFields | null | undefined): ConversationHandler {
  return conversation?.handler === "HUMAN" ? "HUMAN" : "AI";
}

/** Waiting on a person: AI handed it off and nobody closed it yet. */
export function isAwaitingHuman(conversation: HandlerFields | null | undefined): boolean {
  return (
    resolveHandler(conversation) === "HUMAN" &&
    Boolean(conversation?.handoffReason) &&
    conversation?.status !== "RESOLVED"
  );
}

export function formatConfidence(confidence: number | null | undefined): string | null {
  if (confidence == null || Number.isNaN(confidence)) {
    return null;
  }
  return Math.min(Math.max(confidence, 0), 1).toFixed(2);
}

export const AVAILABILITY_LABELS: Record<MemberAvailability, Record<Locale, string>> = {
  ONLINE: { th: "ออนไลน์", en: "Online" },
  AWAY: { th: "ไม่อยู่", en: "Away" },
  OFFLINE: { th: "ออฟไลน์", en: "Offline" }
};

export function isMemberAvailability(value: string | null | undefined): value is MemberAvailability {
  return value === "ONLINE" || value === "AWAY" || value === "OFFLINE";
}
