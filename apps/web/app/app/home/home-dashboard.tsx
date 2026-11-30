"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Check } from "lucide-react";
import { apiFetch } from "../../lib/api-client";
import { handoffReasonLabel } from "../../lib/ai-handler";
import {
  countChange,
  formatCount,
  formatPercent,
  formatSeconds,
  periodRanges,
  rankReasons,
  rateChange,
  shortDayLabel,
  type AiAgentReport,
  type PeriodDays,
  type ReportingSummary
} from "../../lib/home-metrics";
import type { Locale } from "../../lib/i18n";

const HANDOFF_QUEUE_LIMIT = 50;

type HomeData = {
  todaySummary: ReportingSummary | null;
  yesterdaySummary: ReportingSummary | null;
  aiReport: AiAgentReport | null;
  previousAiReport: AiAgentReport | null;
  waitingCount: number | null;
  lineChannelCount: number | null;
  knowledgeCount: number | null;
  memberCount: number | null;
  aiAutoReplyOn: boolean | null;
  aiUsage: { used: number; limit: number } | null;
  agentUsage: { used: number; limit: number } | null;
};

async function settle<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

function lengthOf(value: unknown): number | null {
  return Array.isArray(value) ? value.length : null;
}

export function HomeDashboard({
  locale,
  workspaceId,
  now: nowOverride
}: {
  locale: Locale;
  workspaceId: string | null;
  now?: Date;
}) {
  const th = locale === "th";
  const [days, setDays] = useState<PeriodDays>(7);
  const [data, setData] = useState<HomeData | null>(null);
  const now = useMemo(() => nowOverride ?? new Date(), [nowOverride]);
  const ranges = useMemo(() => periodRanges(days, now), [days, now]);

  useEffect(() => {
    let active = true;
    const q = (from: string, to: string) => `from=${from}&to=${to}`;
    void Promise.all([
      settle(apiFetch<ReportingSummary>(`/api/v1/reporting/summary?${q(ranges.today, ranges.today)}`)),
      settle(apiFetch<ReportingSummary>(`/api/v1/reporting/summary?${q(ranges.yesterday, ranges.yesterday)}`)),
      settle(apiFetch<AiAgentReport>(`/api/v1/reporting/ai-agent?${q(ranges.current.from, ranges.current.to)}`)),
      settle(apiFetch<AiAgentReport>(`/api/v1/reporting/ai-agent?${q(ranges.previous.from, ranges.previous.to)}`)),
      settle(apiFetch<unknown[]>(`/api/v1/inbox/conversations?view=handoff&limit=${HANDOFF_QUEUE_LIMIT}&offset=0`)),
      settle(apiFetch<unknown[]>("/api/v1/line/channels")),
      settle(apiFetch<unknown[]>("/api/v1/knowledge/articles")),
      settle(apiFetch<unknown[]>("/api/v1/knowledge/documents")),
      workspaceId ? settle(apiFetch<unknown[]>(`/api/v1/workspaces/${workspaceId}/members`)) : Promise.resolve(null),
      settle(apiFetch<{ enableAiAutoReply?: boolean }>("/api/v1/ai/agent/settings")),
      settle(apiFetch<{ used: number; limit: number }>("/api/v1/inbox/ai-usage")),
      settle(apiFetch<{ limits?: { maxAgents?: number }; usage?: { agents?: number } }>("/api/v1/tenants/me/plan"))
    ]).then(([today, yesterday, ai, prevAi, waiting, channels, articles, documents, members, agent, aiUsage, plan]) => {
      if (!active) return;
      const articleCount = lengthOf(articles);
      const documentCount = lengthOf(documents);
      setData({
        todaySummary: today,
        yesterdaySummary: yesterday,
        aiReport: ai,
        previousAiReport: prevAi,
        waitingCount: lengthOf(waiting),
        lineChannelCount: lengthOf(channels),
        knowledgeCount:
          articleCount == null && documentCount == null ? null : (articleCount ?? 0) + (documentCount ?? 0),
        memberCount: lengthOf(members),
        aiAutoReplyOn: typeof agent?.enableAiAutoReply === "boolean" ? agent.enableAiAutoReply : null,
        aiUsage: aiUsage && typeof aiUsage.used === "number" ? { used: aiUsage.used, limit: aiUsage.limit } : null,
        agentUsage:
          plan?.usage?.agents != null && plan?.limits?.maxAgents != null
            ? { used: plan.usage.agents, limit: plan.limits.maxAgents }
            : null
      });
    });
    return () => {
      active = false;
    };
  }, [ranges, workspaceId]);

  const monthTitle = now.toLocaleDateString(th ? "th-TH" : "en-GB", { month: "long", year: "numeric" });
  const versusPrevious = th ? "vs ช่วงก่อน" : "vs previous period";
  const ai = data?.aiReport;
  const waiting = data?.waitingCount;

  return (
    <div className="h-full overflow-y-auto bg-surface">
      <section aria-labelledby="home-heading" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 id="home-heading" className="font-heading text-2xl font-medium text-foreground">
            {monthTitle}
          </h1>
          <div role="group" aria-label={th ? "ช่วงเวลา" : "Period"} className="flex rounded-md border border-border bg-card p-0.5">
            {([7, 30] as PeriodDays[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={`h-8 rounded px-3 text-sm transition-colors ${
                  days === option ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {th ? `${option} วัน` : `${option} days`}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label={th ? "แชทวันนี้" : "Chats today"}
            value={formatCount(chatsToday(data?.todaySummary))}
            change={countChange(
              chatsToday(data?.todaySummary),
              chatsToday(data?.yesterdaySummary),
              th ? "vs เมื่อวาน" : "vs yesterday"
            )}
          />
          <StatCard
            label={th ? "AI ปิดเอง" : "Closed by AI"}
            value={ai?.conversations?.withAi ? formatPercent(ai.conversations.resolutionRate) : "—"}
            change={
              ai?.conversations?.withAi && data?.previousAiReport?.conversations?.withAi
                ? rateChange(ai.conversations.resolutionRate, data.previousAiReport.conversations.resolutionRate, locale, versusPrevious)
                : null
            }
            accent
          />
          <StatCard
            label={th ? "รอคนตอบ" : "Waiting for a person"}
            value={waiting == null ? "—" : waiting >= HANDOFF_QUEUE_LIMIT ? `${HANDOFF_QUEUE_LIMIT}+` : formatCount(waiting)}
            href="/app/inbox"
            hrefLabel={th ? "เปิดกล่องข้อความ" : "Open inbox"}
          />
          <StatCard
            label={th ? "AI ตอบเฉลี่ย" : "AI reply time"}
            value={formatSeconds(ai?.latencyMs?.p50, locale)}
            change={ai?.latencyMs?.p95 != null ? `p95 ${formatSeconds(ai.latencyMs.p95, locale)}` : null}
          />
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <AiVsHumanChart report={ai ?? null} locale={locale} />
          <HandoffReasons report={ai ?? null} locale={locale} />
        </div>

        <SetupAndUsage data={data} locale={locale} />
      </section>
    </div>
  );
}

/** Chats customers wrote in today; older APIs only know newly opened ones. */
function chatsToday(summary: ReportingSummary | null | undefined): number | undefined {
  return summary?.conversationsWithInbound ?? summary?.totalConversations;
}

function StatCard({
  label,
  value,
  change,
  accent = false,
  href,
  hrefLabel
}: {
  label: string;
  value: string;
  change?: string | null;
  accent?: boolean;
  href?: string;
  hrefLabel?: string;
}) {
  return (
    <div data-testid="stat-card" className="space-y-1 rounded-lg border border-border bg-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`font-mono text-3xl tabular-nums ${accent ? "text-primary" : "text-foreground"}`}>{value}</p>
      {change ? <p className="text-xs text-muted-foreground">{change}</p> : null}
      {href ? (
        <Link href={href} className="inline-block text-xs text-primary hover:underline">
          {hrefLabel}
        </Link>
      ) : null}
    </div>
  );
}

function AiVsHumanChart({ report, locale }: { report: AiAgentReport | null; locale: Locale }) {
  const th = locale === "th";
  const points = (report?.daily ?? []).map((day) => ({ ...day, label: shortDayLabel(day.date, locale) }));
  const hasData = points.some((point) => point.aiOnly > 0 || point.handedOff > 0);
  const aiLabel = th ? "AI ปิดเอง" : "Closed by AI";
  const humanLabel = th ? "ส่งต่อคน" : "Handed off";

  return (
    <section data-testid="ai-vs-human-chart" className="rounded-lg border border-border bg-card p-5 lg:col-span-2">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-medium text-foreground">{th ? "AI ปิดเอง vs ส่งต่อคน" : "Closed by AI vs handed off"}</h2>
        <p className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-4 rounded bg-primary" />
            {aiLabel}
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-4 rounded bg-muted-light" />
            {humanLabel}
          </span>
        </p>
      </div>
      {hasData ? (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--card-border)" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground-light)", fontSize: 11, fontFamily: "var(--font-mono)" }} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground-light)", fontSize: 11, fontFamily: "var(--font-mono)" }} />
              <Tooltip
                contentStyle={{ border: "1px solid var(--card-border)", borderRadius: 8, fontSize: 12 }}
                labelStyle={{ color: "var(--foreground)" }}
              />
              <Line type="monotone" dataKey="aiOnly" name={aiLabel} stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="handedOff" name={humanLabel} stroke="var(--muted-foreground-light)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
          {th ? "ยังไม่มีแชทที่ AI ตอบในช่วงนี้" : "No chats answered by AI in this period"}
        </p>
      )}
    </section>
  );
}

function HandoffReasons({ report, locale }: { report: AiAgentReport | null; locale: Locale }) {
  const th = locale === "th";
  const reasons = rankReasons(report?.handoffs?.byReason).slice(0, 5);

  return (
    <section data-testid="handoff-reasons" className="rounded-lg border border-border bg-card p-5">
      <h2 className="mb-4 text-base font-medium text-foreground">{th ? "เหตุผลที่ส่งต่อ" : "Why AI handed off"}</h2>
      {reasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">{th ? "ยังไม่มีการส่งต่อ" : "No handoffs yet"}</p>
      ) : (
        <ul className="space-y-3">
          {reasons.map((item) => (
            <li key={item.reason} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-foreground">{handoffReasonLabel(item.reason, locale)}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{formatPercent(item.share)}</span>
              </div>
              <div className="h-1 rounded bg-secondary">
                <div className="h-1 rounded bg-muted-light" style={{ width: `${Math.max(item.share * 100, 2)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SetupAndUsage({ data, locale }: { data: HomeData | null; locale: Locale }) {
  const th = locale === "th";
  if (!data) return null;

  const steps = [
    {
      id: "line",
      done: (data.lineChannelCount ?? 0) > 0,
      label: th ? "เชื่อม LINE OA" : "Connect a LINE OA",
      href: "/app/settings?tab=channels"
    },
    {
      id: "knowledge",
      done: (data.knowledgeCount ?? 0) > 0,
      label:
        (data.knowledgeCount ?? 0) > 0
          ? th
            ? `เพิ่มความรู้ ${formatCount(data.knowledgeCount)} รายการ`
            : `${formatCount(data.knowledgeCount)} knowledge items`
          : th
            ? "เพิ่มความรู้ให้ AI"
            : "Add knowledge for AI",
      href: "/app/settings?tab=knowledge&sub=documents"
    },
    {
      id: "team",
      done: (data.memberCount ?? 0) > 1,
      label: th ? "เชิญทีม" : "Invite your team",
      href: "/app/settings/team"
    },
    {
      id: "ai",
      done: data.aiAutoReplyOn === true,
      label: th ? "เปิดให้ AI ตอบลูกค้า" : "Let AI answer customers",
      href: "/app/settings?tab=ai"
    }
  ];
  const showChecklist = steps.some((step) => !step.done);

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5">
      {showChecklist ? (
        <div data-testid="setup-checklist" className="space-y-3">
          <h2 className="text-base font-medium text-foreground">{th ? "ตั้งค่าให้ครบ" : "Finish setting up"}</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step) => (
              <li key={step.id}>
                <Link
                  href={step.href}
                  data-done={step.done ? "true" : "false"}
                  className="flex h-10 items-center gap-2 rounded-md border border-border px-3 text-sm transition-colors hover:bg-secondary"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      step.done ? "border-primary bg-primary text-white" : "border-muted-light"
                    }`}
                  >
                    {step.done ? <Check size={10} strokeWidth={2} /> : null}
                  </span>
                  <span className={step.done ? "text-muted-foreground" : "text-foreground"}>{step.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p data-testid="usage-line" className="text-sm text-muted-foreground">
        {th ? "การใช้งาน" : "Usage"}:{" "}
        <span className="text-foreground">
          {th ? "เครดิต AI" : "AI credits"}{" "}
          <span className="font-mono tabular-nums">
            {data.aiUsage ? `${formatCount(data.aiUsage.used)} / ${formatCount(data.aiUsage.limit)}` : "—"}
          </span>
        </span>
        <span aria-hidden="true"> · </span>
        <span className="text-foreground">
          {th ? "ทีม" : "Team"}{" "}
          <span className="font-mono tabular-nums">
            {data.agentUsage ? `${formatCount(data.agentUsage.used)} / ${formatCount(data.agentUsage.limit)}` : "—"}
          </span>
        </span>
      </p>
    </section>
  );
}
