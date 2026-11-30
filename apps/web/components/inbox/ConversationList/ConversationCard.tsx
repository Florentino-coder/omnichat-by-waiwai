import { type CSSProperties, type ReactNode } from "react";
import { STATUS_CONFIG, type ConvStatus } from "../status-config";

export interface ConversationCardProps {
  id: string;
  customerName: string;
  customerInitial: string;
  customerAvatar?: string | null;
  preview: string;
  time: string;
  channelTag: string;
  channelStyle?: CSSProperties;
  status: Extract<ConvStatus, "OPEN" | "PENDING" | "RESOLVED" | "UNREAD">;
  unreadCount?: number;
  aiAutoReplyBadge?: string;
  escalationBadge?: string;
  /** Stage 11: who answers the chat (HandlerBadge). */
  handlerBadge?: ReactNode;
  needsAdminHighlight?: boolean;
  isActive?: boolean;
  onSelect?: (id: string) => void;
}

export function ConversationCard({
  id,
  customerName,
  customerInitial,
  customerAvatar,
  preview,
  time,
  channelTag,
  channelStyle,
  status,
  unreadCount,
  aiAutoReplyBadge,
  escalationBadge,
  handlerBadge,
  needsAdminHighlight = false,
  isActive = false,
  onSelect
}: ConversationCardProps) {
  const config = STATUS_CONFIG[status];
  const leftBorderClass = needsAdminHighlight
    ? "border-l-[3px] border-l-amber-500"
    : isActive
      ? "border-l-[3px] border-l-primary"
      : "border-l-[3px] border-l-transparent";
  const backgroundClass = needsAdminHighlight
    ? isActive
      ? "bg-[#FFFBEB]"
      : "bg-[#FFFDF7] hover:bg-[#FFFBEB]"
    : isActive
      ? "bg-primary-soft"
      : "bg-white hover:bg-secondary";
  return (
    <button
      aria-label={`Open conversation ${customerName}`}
      className={[
        "grid min-h-[120px] w-full grid-cols-[54px_minmax(0,1fr)] gap-3 border-b border-border px-5 py-4 text-left transition-colors",
        leftBorderClass,
        backgroundClass
      ].join(" ")}
      onClick={() => onSelect?.(id)}
      type="button"
    >
      <span
        className="relative flex h-12 w-12 items-center justify-center rounded-full border text-lg font-medium overflow-hidden shrink-0"
        style={{
          backgroundColor: config.bg,
          borderColor: config.border,
          color: config.avatarText
        }}
      >
        {customerAvatar ? (
          <img src={customerAvatar} alt="" className="h-full w-full object-cover" />
        ) : (
          customerInitial
        )}
        {status !== "RESOLVED" ? (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white"
            style={{ backgroundColor: config.dot }}
          />
        ) : null}
      </span>
      <span className="min-w-0">
        <span className="flex items-start justify-between gap-3">
          <span className="truncate text-base font-semibold text-foreground">{customerName}</span>
          <span className="shrink-0 text-sm font-medium text-muted-foreground">{time}</span>
        </span>
        <span className="mt-1 block truncate text-sm text-muted-foreground">{preview}</span>
        <span className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex rounded-md border border-border bg-primary-soft px-2.5 py-1 text-sm font-semibold text-primary"
              style={channelStyle}
            >
              {channelTag}
            </span>
            {handlerBadge}
            {aiAutoReplyBadge ? (
              <span className="inline-flex rounded-md border border-border bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">
                {aiAutoReplyBadge}
              </span>
            ) : null}
            {escalationBadge ? (
              <span className="inline-flex rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {escalationBadge}
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: config.dot }} />
            {config.text}
            {unreadCount ? (
              <span 
                className="ml-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold text-white transition-colors"
                style={{ backgroundColor: status === "UNREAD" ? "#EF4444" : "#E49A27" }}
              >
                {unreadCount}
              </span>
            ) : null}
          </span>
        </span>
      </span>
    </button>
  );
}
