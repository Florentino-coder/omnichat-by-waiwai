import type { ConversationHandler } from "./ai-handler";

/** Row from `GET /api/v1/customers` (snake_case as the API sends it). */
export type ContactRow = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  email: string | null;
  attributes: Record<string, string>;
  notes: string | null;
  conversation_count?: number;
  last_message_at?: string | null;
  handler?: ConversationHandler | null;
  updated_at?: string;
};

/** `GET /api/v1/customers/:id`. */
export type ContactDetail = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  email: string | null;
  attributes: Record<string, string>;
  customer_notes: string | null;
  tags: string[];
  notes: Array<{ text: string; created_at: string }>;
  conversations?: Array<{
    id: string;
    channel_name: string | null;
    status: string | null;
    handler: ConversationHandler | null;
    last_message_at: string | null;
  }>;
};

export const CONTACTS_PAGE_SIZE = 20;
export const MAX_ATTRIBUTES = 30;
export const MAX_ATTRIBUTE_KEY_LENGTH = 40;

export function contactName(contact: { display_name: string | null }, fallback: string): string {
  return contact.display_name?.trim() || fallback;
}

export function formatContactTime(value: string | null | undefined, locale: "th" | "en"): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(locale === "th" ? "th-TH" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** Same rules as the API: ≤ 40 chars, no `.` or `$`. */
export function attributeKeyError(key: string, locale: "th" | "en"): string | null {
  const trimmed = key.trim();
  if (!trimmed) return locale === "th" ? "ใส่ชื่อข้อมูล" : "Enter a name";
  if (trimmed.length > MAX_ATTRIBUTE_KEY_LENGTH) {
    return locale === "th" ? `ไม่เกิน ${MAX_ATTRIBUTE_KEY_LENGTH} ตัวอักษร` : `${MAX_ATTRIBUTE_KEY_LENGTH} characters max`;
  }
  if (/[.$]/.test(trimmed)) return locale === "th" ? "ห้ามมี . หรือ $" : "No . or $";
  return null;
}

/**
 * Attribute PATCH body: changed or new keys with their value, removed keys as `null`
 * (the API merges and drops `null` keys).
 */
export function attributePatch(
  before: Record<string, string>,
  after: Record<string, string>
): Record<string, string | null> | null {
  const patch: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(after)) {
    if (before[key] !== value) patch[key] = value;
  }
  for (const key of Object.keys(before)) {
    if (!(key in after)) patch[key] = null;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}
