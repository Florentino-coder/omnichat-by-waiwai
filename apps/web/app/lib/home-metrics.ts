import type { Locale } from "./i18n";

export type AiAgentReport = {
  conversations?: { withAi?: number; handledByAiOnly?: number; handedOff?: number; resolutionRate?: number };
  handoffs?: { total?: number; byReason?: Record<string, number> };
  latencyMs?: { p50?: number | null; p95?: number | null };
  daily?: Array<{ date: string; aiOnly: number; handedOff: number }>;
};

export type ReportingSummary = {
  totalConversations?: number;
  /** Chats a customer wrote in during the range, opened then or earlier. */
  conversationsWithInbound?: number;
  activeConversations?: number;
};

export type PeriodDays = 7 | 30;

/** `YYYY-MM-DD` in the shop's local time, the format `/reporting/*` expects. */
export function isoDay(date: Date, timeZone = "Asia/Bangkok"): string {
  return date.toLocaleDateString("en-CA", { timeZone });
}

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/** Current period ending today and the same-length period right before it. */
export function periodRanges(days: PeriodDays, now: Date) {
  const to = now;
  const from = shiftDays(now, -(days - 1));
  const prevTo = shiftDays(from, -1);
  const prevFrom = shiftDays(prevTo, -(days - 1));
  return {
    current: { from: isoDay(from), to: isoDay(to) },
    previous: { from: isoDay(prevFrom), to: isoDay(prevTo) },
    today: isoDay(now),
    yesterday: isoDay(shiftDays(now, -1))
  };
}

const integer = new Intl.NumberFormat("en-US");

export function formatCount(value: number | null | undefined): string {
  return value == null || Number.isNaN(value) ? "—" : integer.format(value);
}

export function formatPercent(rate: number | null | undefined): string {
  return rate == null || Number.isNaN(rate) ? "—" : `${Math.round(rate * 100)}%`;
}

export function formatSeconds(ms: number | null | undefined, locale: Locale): string {
  if (ms == null || Number.isNaN(ms)) return "—";
  const seconds = ms / 1000;
  const text = seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds));
  return locale === "th" ? `${text} วิ` : `${text} s`;
}

/** "+9% vs เมื่อวาน" style change line; null when there is nothing to compare. */
export function countChange(
  current: number | null | undefined,
  previous: number | null | undefined,
  versusLabel: string
): string | null {
  if (current == null || previous == null) return null;
  if (previous === 0) {
    return current === 0 ? `0 ${versusLabel}` : null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  return `${pct > 0 ? "+" : ""}${pct}% ${versusLabel}`;
}

/** Change of a rate in percentage points, for example "+4 จุด vs ช่วงก่อน". */
export function rateChange(
  current: number | null | undefined,
  previous: number | null | undefined,
  locale: Locale,
  versusLabel: string
): string | null {
  if (current == null || previous == null) return null;
  const points = Math.round((current - previous) * 100);
  const unit = locale === "th" ? "จุด" : points === 1 || points === -1 ? "pt" : "pts";
  return `${points > 0 ? "+" : ""}${points} ${unit} ${versusLabel}`;
}

/** Handoff reasons as share of all handoffs, largest first. */
export function rankReasons(byReason: Record<string, number> | undefined): Array<{ reason: string; count: number; share: number }> {
  const entries = Object.entries(byReason ?? {}).filter(([, count]) => count > 0);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return entries
    .map(([reason, count]) => ({ reason, count, share: total > 0 ? count / total : 0 }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/** Short axis label for a `YYYY-MM-DD` day, e.g. "30 พ.ย." / "30 Nov". */
export function shortDayLabel(day: string, locale: Locale): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString(locale === "th" ? "th-TH" : "en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  });
}
