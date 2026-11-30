import type { ConversationHandler } from "../../app/lib/ai-handler";
import { formatConfidence } from "../../app/lib/ai-handler";

type HandlerBadgeProps = {
  handler: ConversationHandler;
  /** 0-1, shown in mono after "AI" when known. */
  confidence?: number | null;
  /** Shown after "คน/Human" when the chat has an assignee. */
  assigneeName?: string | null;
  locale: "th" | "en";
  size?: "sm" | "md";
};

/**
 * Signature detail of the AI-first inbox: who answers this chat right now.
 * `AI · 0.86` or `คน · สมชาย`, always in the same place on cards and headers.
 */
export function HandlerBadge({ handler, confidence, assigneeName, locale, size = "sm" }: HandlerBadgeProps) {
  const isAi = handler === "AI";
  const label = isAi ? "AI" : locale === "th" ? "คน" : "Human";
  const detail = isAi ? formatConfidence(confidence) : assigneeName?.trim() || null;
  const sizeClass = size === "md" ? "h-7 px-2.5 text-xs" : "h-6 px-2 text-xs";

  return (
    <span
      data-testid="handler-badge"
      data-handler={handler}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border ${sizeClass} ${
        isAi
          ? "border-primary/20 bg-primary-soft text-primary"
          : "border-border bg-secondary text-foreground"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${isAi ? "bg-primary" : "bg-muted-foreground"}`}
      />
      <span className="font-medium">{label}</span>
      {detail ? (
        <>
          <span aria-hidden="true" className="opacity-60">·</span>
          <span className={isAi ? "font-mono tabular-nums" : "max-w-32 truncate"}>{detail}</span>
        </>
      ) : null}
    </span>
  );
}
