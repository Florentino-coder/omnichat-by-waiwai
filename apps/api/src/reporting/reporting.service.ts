import { BadRequestException, Injectable } from "@nestjs/common";
import { AiAgentRunOutcome, AuditAction, MessageDirection } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AI_SUGGEST_USAGE_METRIC } from "../inbox/thai-speech.util";
import { AiQaService } from "../ai/ai-qa.service";

@Injectable()
export class ReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiQaService: AiQaService
  ) {}

  private parseDateRange(fromStr?: string, toStr?: string) {
    let toDate: Date;
    let fromDate: Date;

    if (toStr) {
      toDate = new Date(`${toStr}T23:59:59.999Z`);
    } else {
      toDate = new Date();
      toDate.setUTCHours(23, 59, 59, 999);
    }

    if (fromStr) {
      fromDate = new Date(`${fromStr}T00:00:00.000Z`);
    } else {
      fromDate = new Date(toDate.getTime() - 30 * 24 * 60 * 60 * 1000);
      fromDate.setUTCHours(0, 0, 0, 0);
    }

    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      throw new BadRequestException("Invalid date format. Use ISO 8601 YYYY-MM-DD.");
    }

    if (fromDate > toDate) {
      throw new BadRequestException("Start date ('from') cannot be after end date ('to').");
    }

    const diffDays = Math.ceil((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 90) {
      throw new BadRequestException("Date range cannot exceed 90 days.");
    }

    return { fromDate, toDate };
  }

  async getSummary(tenantId: string, from?: string, to?: string) {
    const { fromDate, toDate } = this.parseDateRange(from, to);

    const [
      totalConversations,
      activeConversations,
      resolvedConversations,
      totalMessages,
      inboundMessages,
      outboundMessages,
      conversationsWithInbound,
    ] = await Promise.all([
      // Total conversations created in range
      this.prisma.conversation.count({
        where: {
          tenantId,
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Active conversations created in range
      this.prisma.conversation.count({
        where: {
          tenantId,
          status: { in: ["OPEN", "IN_PROGRESS"] },
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Resolved conversations resolved/updated in range
      this.prisma.conversation.count({
        where: {
          tenantId,
          status: { in: ["RESOLVED", "CLOSED"] },
          updatedAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Total messages in range
      this.prisma.message.count({
        where: {
          tenantId,
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Inbound messages in range
      this.prisma.message.count({
        where: {
          tenantId,
          direction: MessageDirection.INBOUND,
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Outbound messages in range
      this.prisma.message.count({
        where: {
          tenantId,
          direction: MessageDirection.OUTBOUND,
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
      // Chats a customer wrote in during the range, opened then or earlier
      this.prisma.message.groupBy({
        by: ["conversationId"],
        where: {
          tenantId,
          direction: MessageDirection.INBOUND,
          createdAt: { gte: fromDate, lte: toDate },
          deletedAt: null,
        },
      }),
    ]);

    return {
      totalConversations,
      activeConversations,
      resolvedConversations,
      totalMessages,
      inboundMessages,
      outboundMessages,
      conversationsWithInbound: conversationsWithInbound.length,
    };
  }

  async getCharts(tenantId: string, from?: string, to?: string) {
    const { fromDate, toDate } = this.parseDateRange(from, to);

    // 1. Daily Message Volume
    const messages = await this.prisma.message.findMany({
      where: {
        tenantId,
        createdAt: { gte: fromDate, lte: toDate },
        deletedAt: null,
      },
      select: {
        createdAt: true,
        direction: true,
      },
    });

    const volumeMap = new Map<string, { inbound: number; outbound: number }>();
    const current = new Date(fromDate.getTime());
    while (current <= toDate) {
      const dateStr = current.toISOString().split("T")[0];
      volumeMap.set(dateStr, { inbound: 0, outbound: 0 });
      current.setUTCDate(current.getUTCDate() + 1);
    }

    for (const msg of messages) {
      const dateStr = msg.createdAt.toISOString().split("T")[0];
      const counts = volumeMap.get(dateStr);
      if (counts) {
        if (msg.direction === MessageDirection.INBOUND) {
          counts.inbound++;
        } else {
          counts.outbound++;
        }
      }
    }

    const dailyMessageVolume = Array.from(volumeMap.entries()).map(([date, counts]) => ({
      date,
      inbound: counts.inbound,
      outbound: counts.outbound,
    }));

    // 2. Tag Distribution (links created in range)
    const tagLinks = await this.prisma.conversationTagLink.findMany({
      where: {
        tenantId,
        createdAt: { gte: fromDate, lte: toDate },
        deletedAt: null,
      },
      select: {
        tagId: true,
      },
    });

    const tagCountsMap = new Map<string, number>();
    for (const link of tagLinks) {
      tagCountsMap.set(link.tagId, (tagCountsMap.get(link.tagId) ?? 0) + 1);
    }

    const tags = await this.prisma.conversationTag.findMany({
      where: {
        tenantId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        color: true,
      },
    });

    const tagDistribution = tags
      .map((tag) => ({
        name: tag.name,
        color: tag.color,
        count: tagCountsMap.get(tag.id) ?? 0,
      }))
      .filter((t) => t.count > 0)
      .sort((a, b) => b.count - a.count);

    // 3. Agent Workload (Active Open/In-progress conversations created in range per agent)
    const activeConvs = await this.prisma.conversation.findMany({
      where: {
        tenantId,
        status: { in: ["OPEN", "IN_PROGRESS"] },
        createdAt: { gte: fromDate, lte: toDate },
        deletedAt: null,
      },
      select: {
        assignedToMemberId: true,
      },
    });

    const workloadMap = new Map<string, number>();
    for (const conv of activeConvs) {
      const assigneeId = conv.assignedToMemberId ?? "unassigned";
      workloadMap.set(assigneeId, (workloadMap.get(assigneeId) ?? 0) + 1);
    }

    const members = await this.prisma.workspaceMember.findMany({
      where: {
        tenantId,
        isActive: true,
      },
      include: {
        user: {
          select: {
            displayName: true,
          },
        },
      },
    });

    const agentWorkload = Array.from(workloadMap.entries()).map(([assigneeId, count]) => {
      if (assigneeId === "unassigned") {
        return {
          agentName: "ยังไม่มีผู้รับผิดชอบ",
          count,
        };
      }
      const member = members.find((m) => m.id === assigneeId);
      return {
        agentName: member?.user?.displayName ?? "Unknown Agent",
        count,
      };
    });

    return {
      dailyMessageVolume,
      tagDistribution,
      agentWorkload,
    };
  }

  /** Stage 11: how much the AI agent handled by itself and why it handed off. */
  async getAiAgentReport(tenantId: string, from?: string, to?: string) {
    const { fromDate, toDate } = this.parseDateRange(from, to);
    const createdAt = { gte: fromDate, lte: toDate };

    const [runs, handoffLogs] = await Promise.all([
      this.prisma.aiAgentRun.findMany({
        where: { tenantId, createdAt },
        select: { conversationId: true, outcome: true, latencyMs: true, creditsUsed: true, createdAt: true }
      }),
      this.prisma.auditLog.findMany({
        where: { tenantId, action: AuditAction.AI_HANDOFF_TO_HUMAN, createdAt },
        select: { metadata: true }
      })
    ]);

    const outcomes: Record<string, number> = {
      [AiAgentRunOutcome.REPLIED]: 0,
      [AiAgentRunOutcome.HANDED_OFF]: 0,
      [AiAgentRunOutcome.SKIPPED]: 0,
      [AiAgentRunOutcome.FAILED]: 0
    };
    const aiConversations = new Set<string>();
    const handedOffConversations = new Set<string>();
    const replyLatencies: number[] = [];
    let creditsUsed = 0;
    // Per UTC day (same bucketing as getCharts): conversations AI worked on, and those it handed off.
    const dailyBuckets = new Map<string, { withAi: Set<string>; handedOff: Set<string> }>();
    for (const cursor = new Date(fromDate.getTime()); cursor <= toDate; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      dailyBuckets.set(cursor.toISOString().split("T")[0], { withAi: new Set(), handedOff: new Set() });
    }

    for (const run of runs) {
      const outcome = run.outcome ?? AiAgentRunOutcome.FAILED;
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
      creditsUsed += run.creditsUsed;
      if (outcome !== AiAgentRunOutcome.SKIPPED) {
        aiConversations.add(run.conversationId);
      }
      if (outcome === AiAgentRunOutcome.HANDED_OFF) {
        handedOffConversations.add(run.conversationId);
      }
      if (outcome === AiAgentRunOutcome.REPLIED && typeof run.latencyMs === "number") {
        replyLatencies.push(run.latencyMs);
      }
      const bucket = dailyBuckets.get(run.createdAt.toISOString().split("T")[0]);
      if (bucket && outcome !== AiAgentRunOutcome.SKIPPED) {
        bucket.withAi.add(run.conversationId);
        if (outcome === AiAgentRunOutcome.HANDED_OFF) {
          bucket.handedOff.add(run.conversationId);
        }
      }
    }

    const handoffReasons: Record<string, number> = {};
    let handoffsWithSummary = 0;
    for (const log of handoffLogs) {
      const metadata =
        log.metadata && typeof log.metadata === "object" && !Array.isArray(log.metadata)
          ? (log.metadata as Record<string, unknown>)
          : {};
      const reason = typeof metadata.reason === "string" ? metadata.reason : "unknown";
      handoffReasons[reason] = (handoffReasons[reason] ?? 0) + 1;
      if (typeof metadata.summary === "string" && metadata.summary.trim()) {
        handoffsWithSummary += 1;
      }
    }

    const handledByAiOnly = [...aiConversations].filter(
      (conversationId) => !handedOffConversations.has(conversationId)
    ).length;
    replyLatencies.sort((a, b) => a - b);

    return {
      period: { from: fromDate.toISOString(), to: toDate.toISOString() },
      runs: { total: runs.length, byOutcome: outcomes },
      conversations: {
        withAi: aiConversations.size,
        handledByAiOnly,
        handedOff: handedOffConversations.size,
        resolutionRate:
          aiConversations.size > 0 ? Number((handledByAiOnly / aiConversations.size).toFixed(4)) : 0
      },
      handoffs: {
        total: handoffLogs.length,
        byReason: handoffReasons,
        withSummaryRate:
          handoffLogs.length > 0 ? Number((handoffsWithSummary / handoffLogs.length).toFixed(4)) : 0
      },
      latencyMs: {
        p50: percentile(replyLatencies, 0.5),
        p95: percentile(replyLatencies, 0.95)
      },
      creditsUsed,
      daily: Array.from(dailyBuckets.entries()).map(([date, bucket]) => ({
        date,
        aiOnly: [...bucket.withAi].filter((conversationId) => !bucket.handedOff.has(conversationId)).length,
        handedOff: bucket.handedOff.size
      }))
    };
  }

  async getAiSummary(tenantId: string, from?: string, to?: string) {
    const { fromDate, toDate } = this.parseDateRange(from, to);

    const auditLogs = await this.prisma.auditLog.findMany({
      where: {
        tenantId,
        action: {
          in: [
            AuditAction.AI_AUTO_REPLY_SENT,
            AuditAction.AI_AUTO_REPLY_ESCALATED,
            AuditAction.AI_AUTO_REPLY_SKIPPED,
            AuditAction.AUTOMATION_AI_REPLY_SENT
          ]
        },
        createdAt: { gte: fromDate, lte: toDate }
      },
      select: {
        action: true,
        metadata: true
      }
    });

    let autoReplySent = 0;
    let autoReplyEscalated = 0;
    let automationAiReplySent = 0;
    const skippedByReason: Record<string, number> = {};

    for (const log of auditLogs) {
      if (log.action === AuditAction.AI_AUTO_REPLY_SENT) {
        autoReplySent += 1;
      } else if (log.action === AuditAction.AI_AUTO_REPLY_ESCALATED) {
        autoReplyEscalated += 1;
      } else if (log.action === AuditAction.AUTOMATION_AI_REPLY_SENT) {
        automationAiReplySent += 1;
      } else if (log.action === AuditAction.AI_AUTO_REPLY_SKIPPED) {
        const metadata =
          log.metadata && typeof log.metadata === "object" && !Array.isArray(log.metadata)
            ? (log.metadata as Record<string, unknown>)
            : {};
        const reason = typeof metadata.reason === "string" ? metadata.reason : "unknown";
        skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1;
      }
    }

    const usageCounters = await this.prisma.usageCounter.findMany({
      where: {
        tenantId,
        metric: AI_SUGGEST_USAGE_METRIC,
        periodStart: { lte: toDate },
        periodEnd: { gte: fromDate }
      },
      select: { value: true }
    });

    const aiCreditsUsed = usageCounters.reduce(
      (sum, counter) => sum + Number(counter.value),
      0
    );

    return {
      autoReplySent,
      autoReplyEscalated,
      automationAiReplySent,
      skippedByReason,
      aiCreditsUsed
    };
  }

  async getAiQaSummary(tenantId: string, from?: string, to?: string) {
    return this.aiQaService.getTenantQaSummary(tenantId, from, to);
  }
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}
