import { UserRoundCheck } from "lucide-react";
import { handoffReasonLabel } from "../../app/lib/ai-handler";

type HandoffCardProps = {
  reason: string | null | undefined;
  summary: string | null | undefined;
  handedOffAt?: string | null;
  assigneeName?: string | null;
  locale: "th" | "en";
};

function formatTime(value: string | null | undefined, locale: "th" | "en"): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(locale === "th" ? "th-TH" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** The agent's moment: why AI stepped back and what it already learned. */
export function HandoffCard({ reason, summary, handedOffAt, assigneeName, locale }: HandoffCardProps) {
  const reasonText = handoffReasonLabel(reason, locale);
  const time = formatTime(handedOffAt, locale);

  return (
    <section
      data-testid="handoff-card"
      aria-label={locale === "th" ? "AI ส่งต่อแชทนี้" : "AI handed off this chat"}
      className="rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
          <UserRoundCheck aria-hidden="true" size={16} strokeWidth={1.5} />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-sm font-medium text-foreground">
              {locale === "th" ? "AI ส่งต่อให้คน" : "AI handed off to a person"}
              {reasonText ? <span className="font-normal text-muted-foreground"> · {reasonText}</span> : null}
            </p>
            {time ? <p className="font-mono text-xs text-muted-light tabular-nums">{time}</p> : null}
          </div>
          {summary ? (
            <p className="whitespace-pre-line text-sm leading-6 text-foreground">{summary}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {locale === "th" ? "ไม่มีสรุปจาก AI" : "No summary from AI"}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {assigneeName
              ? locale === "th"
                ? `ส่งให้ ${assigneeName}`
                : `Assigned to ${assigneeName}`
              : locale === "th"
                ? "ยังไม่มีคนรับ"
                : "Not picked up yet"}
          </p>
        </div>
      </div>
    </section>
  );
}
