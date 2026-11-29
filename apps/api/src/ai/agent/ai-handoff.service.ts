import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  AuditAction,
  ConversationHandler,
  ConversationPriority,
  MessageDirection,
  Prisma,
  Role
} from "@prisma/client";
import { LineReplyService } from "../../line/line-reply.service";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";
import { AI_ESCALATED_TAG_COLOR, AI_ESCALATED_TAG_NAME } from "../ai-auto-reply.constants";
import {
  AI_ACTOR,
  buildHandoffSummary,
  HandoffReason,
  NO_AUTO_HANDBACK_REASONS
} from "./ai-agent.constants";
import { CONVERSATION_UPDATED_EVENT, takeOverConversation } from "./conversation-handler.util";

export type HandoffDraft = {
  suggestionText: string | null;
  compiledPrompt: string | null;
  provider: string;
  latencyMs: number;
  citations: unknown[];
  confidence: number | null;
};

export type HandoffParams = {
  tenantId: string;
  conversationId: string;
  reason: HandoffReason;
  summary?: string | null;
  inboundMessageId?: string;
  matchedKeywords?: string[];
  /** Draft reply kept for the agent (low confidence / policy). */
  draft?: HandoffDraft;
  runId?: string;
  /** Send `aiHandoffMessage` to the customer. Default true. */
  notifyCustomer?: boolean;
  triggeredBy?: "system" | "ai_tool";
};

export type HandoffResult = {
  handedOff: boolean;
  assignedToMemberId: string | null;
  autoAssigned: boolean;
  summary: string | null;
};

const ASSIGNABLE_ROLES: Role[] = [Role.OWNER, Role.ADMIN, Role.AGENT];
const OPEN_STATUSES_FOR_LOAD = ["OPEN", "IN_PROGRESS"];

@Injectable()
export class AiHandoffService {
  private readonly logger = new Logger(AiHandoffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lineReplyService: LineReplyService,
    private readonly realtimeService: RealtimeService
  ) {}

  async handoff(params: HandoffParams): Promise<HandoffResult> {
    const { tenantId, conversationId, reason } = params;
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId, deletedAt: null },
      select: {
        id: true,
        workspaceId: true,
        priority: true,
        status: true,
        handler: true,
        assignedToMemberId: true
      }
    });

    if (!conversation) {
      return { handedOff: false, assignedToMemberId: null, autoAssigned: false, summary: null };
    }

    const lastCustomerText = await this.findLastCustomerText(tenantId, conversationId);
    const summary = params.summary?.trim() || buildHandoffSummary(reason, lastCustomerText);

    await this.addEscalatedTag(tenantId, conversationId);
    if (params.inboundMessageId) {
      await this.markInboundMessageEscalated(
        tenantId,
        params.inboundMessageId,
        params.matchedKeywords ?? [],
        // The inbox UI already knows "policy_blocked" from the Stage 9 auto-reply.
        reason === "policy" ? "policy_blocked" : reason,
        params.draft?.suggestionText ?? undefined
      );
    }

    const autoAssignee = conversation.assignedToMemberId
      ? null
      : await this.pickLeastBusyOnlineMember(tenantId, conversation.workspaceId);
    const assignedToMemberId = conversation.assignedToMemberId ?? autoAssignee;

    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        handler: ConversationHandler.HUMAN,
        handlerChangedAt: new Date(),
        handoffReason: reason,
        handoffSummary: summary,
        assignedToMemberId,
        ...(conversation.priority !== ConversationPriority.HIGH
          ? { priority: ConversationPriority.HIGH }
          : {}),
        ...(conversation.status !== "OPEN" && conversation.status !== "IN_PROGRESS"
          ? { status: "OPEN", inProgressStartedAt: null }
          : {})
      }
    });

    if (autoAssignee) {
      await this.prisma.auditLog.create({
        data: {
          tenantId,
          userId: null,
          action: AuditAction.CONVERSATION_ASSIGNED,
          targetType: "Conversation",
          targetId: conversation.id,
          metadata: {
            previousAssignedToMemberId: null,
            assignedToMemberId: autoAssignee,
            triggeredBy: "ai_handoff"
          }
        }
      });
    }

    if (params.draft) {
      await this.saveDraftForAgent(tenantId, conversationId, reason, params.draft);
    }

    await this.prisma.auditLog.create({
      data: {
        tenantId,
        userId: null,
        action: AuditAction.AI_HANDOFF_TO_HUMAN,
        targetType: "Conversation",
        targetId: conversation.id,
        metadata: {
          reason,
          summary,
          inboundMessageId: params.inboundMessageId ?? null,
          runId: params.runId ?? null,
          assignedToMemberId,
          autoAssigned: Boolean(autoAssignee),
          triggeredBy: params.triggeredBy ?? "system",
          actor: AI_ACTOR
        }
      }
    });

    const wasWithAi = conversation.handler === ConversationHandler.AI;
    if (wasWithAi && params.notifyCustomer !== false) {
      await this.sendHandoffMessage(tenantId, conversationId);
    }

    await this.realtimeService.publishTenantEvent(tenantId, CONVERSATION_UPDATED_EVENT, {
      conversationId,
      change: "handoff",
      handler: ConversationHandler.HUMAN,
      handoffReason: reason,
      handoffSummary: summary,
      assignedToMemberId
    });

    return {
      handedOff: true,
      assignedToMemberId,
      autoAssigned: Boolean(autoAssignee),
      summary
    };
  }

  async takeover(tenantId: string, userId: string, conversationId: string) {
    const conversation = await this.findConversationOrThrow(tenantId, conversationId);
    const result = await takeOverConversation(this.prisma, this.realtimeService, {
      tenantId,
      userId,
      conversation,
      trigger: "button"
    });
    return { id: conversation.id, ...result };
  }

  async handback(
    tenantId: string,
    userId: string | null,
    conversationId: string,
    trigger: "button" | "timeout" = "button"
  ) {
    const conversation = await this.findConversationOrThrow(tenantId, conversationId);

    await this.prisma.conversation.updateMany({
      where: { id: conversation.id, tenantId, deletedAt: null },
      data: {
        handler: ConversationHandler.AI,
        handlerChangedAt: new Date(),
        aiTurnCount: 0,
        aiPausedUntil: null,
        handoffReason: null,
        handoffSummary: null,
        assignedToMemberId: null
      }
    });

    await this.prisma.auditLog.create({
      data: {
        tenantId,
        userId,
        action: AuditAction.AI_HANDBACK_TO_AI,
        targetType: "Conversation",
        targetId: conversation.id,
        metadata: {
          trigger,
          previousHandler: conversation.handler,
          previousAssignedToMemberId: conversation.assignedToMemberId
        }
      }
    });

    await this.realtimeService.publishTenantEvent(tenantId, CONVERSATION_UPDATED_EVENT, {
      conversationId: conversation.id,
      change: "handback",
      handler: ConversationHandler.AI,
      assignedToMemberId: null
    });

    return { id: conversation.id, handler: ConversationHandler.AI, assignedToMemberId: null };
  }

  /**
   * Conversations the AI handed off that nobody picked up go back to the AI
   * after the tenant's `aiHandBackAfterMinutes`. A person replying assigns the
   * chat to them, so "unassigned" means nobody has answered.
   */
  async handBackStaleConversations(now = new Date()): Promise<number> {
    const tenants = await this.prisma.tenantSettings.findMany({
      where: { enableAiAutoReply: true, aiHandBackAfterMinutes: { gt: 0 } },
      select: { tenantId: true, aiHandBackAfterMinutes: true }
    });

    let handedBack = 0;
    for (const tenant of tenants) {
      const cutoff = new Date(now.getTime() - tenant.aiHandBackAfterMinutes * 60 * 1000);
      const stale = await this.prisma.conversation.findMany({
        where: {
          tenantId: tenant.tenantId,
          deletedAt: null,
          handler: ConversationHandler.HUMAN,
          assignedToMemberId: null,
          handlerChangedAt: { lt: cutoff },
          status: { not: "RESOLVED" },
          OR: [{ handoffReason: null }, { handoffReason: { notIn: NO_AUTO_HANDBACK_REASONS } }]
        },
        select: { id: true },
        take: 100
      });

      for (const conversation of stale) {
        try {
          await this.handback(tenant.tenantId, null, conversation.id, "timeout");
          handedBack += 1;
        } catch (error) {
          this.logger.error(
            `Auto handback failed for conversation ${conversation.id}`,
            error instanceof Error ? error.stack : String(error)
          );
        }
      }
    }
    return handedBack;
  }

  /** ONLINE member in the conversation's workspace with the fewest open chats. */
  async pickLeastBusyOnlineMember(tenantId: string, workspaceId: string): Promise<string | null> {
    const members = await this.prisma.workspaceMember.findMany({
      where: {
        tenantId,
        workspaceId,
        isActive: true,
        availability: "ONLINE",
        role: { in: ASSIGNABLE_ROLES }
      },
      select: { id: true, availabilityChangedAt: true },
      orderBy: { availabilityChangedAt: "asc" }
    });

    let best: { id: string; load: number } | null = null;
    for (const member of members) {
      const load = await this.prisma.conversation.count({
        where: {
          tenantId,
          assignedToMemberId: member.id,
          deletedAt: null,
          status: { in: OPEN_STATUSES_FOR_LOAD }
        }
      });
      if (!best || load < best.load) {
        best = { id: member.id, load };
      }
    }
    return best?.id ?? null;
  }

  private async findConversationOrThrow(tenantId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId, deletedAt: null },
      select: { id: true, workspaceId: true, handler: true, assignedToMemberId: true }
    });
    if (!conversation) {
      throw new NotFoundException("Conversation not found");
    }
    return conversation;
  }

  private async findLastCustomerText(
    tenantId: string,
    conversationId: string
  ): Promise<string | null> {
    const message = await this.prisma.message.findFirst({
      where: { tenantId, conversationId, direction: MessageDirection.INBOUND, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { text: true }
    });
    return message?.text ?? null;
  }

  private async sendHandoffMessage(tenantId: string, conversationId: string): Promise<void> {
    const settings = await this.prisma.tenantSettings.findUnique({
      where: { tenantId },
      select: { aiHandoffMessage: true }
    });
    const text = settings?.aiHandoffMessage?.trim();
    if (!text) {
      return;
    }
    try {
      await this.lineReplyService.replyText(tenantId, "system", conversationId, { text });
    } catch (error) {
      this.logger.error(
        "Failed to send handoff message to customer",
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  private async saveDraftForAgent(
    tenantId: string,
    conversationId: string,
    reason: HandoffReason,
    draft: HandoffDraft
  ): Promise<void> {
    await this.prisma.aiSuggestion.updateMany({
      where: { conversationId, tenantId, status: "shown" },
      data: { status: "superseded" }
    });

    const suggestion = await this.prisma.aiSuggestion.create({
      data: {
        tenantId,
        conversationId,
        actionType: "generate",
        promptUsed: draft.compiledPrompt,
        suggestionText: draft.suggestionText,
        status: "shown",
        provider: draft.provider,
        latencyMs: draft.latencyMs,
        citations: draft.citations as Prisma.InputJsonValue,
        confidence: draft.confidence,
        isProgrammatic: true
      }
    });

    await this.prisma.auditLog.create({
      data: {
        tenantId,
        userId: null,
        action: AuditAction.AI_SUGGEST_GENERATED,
        targetType: "AiSuggestion",
        targetId: suggestion.id,
        metadata: {
          conversationId,
          actionType: "generate",
          provider: draft.provider,
          latencyMs: draft.latencyMs,
          programmatic: true,
          outcome: reason,
          triggeredBy: "system"
        }
      }
    });

    await this.realtimeService.publishTenantEvent(tenantId, "ai-suggestion.created", {
      conversationId,
      suggestionId: suggestion.id
    });
  }

  private async addEscalatedTag(tenantId: string, conversationId: string): Promise<void> {
    let tag = await this.prisma.conversationTag.findFirst({
      where: { tenantId, name: AI_ESCALATED_TAG_NAME, deletedAt: null }
    });
    if (!tag) {
      tag = await this.prisma.conversationTag.create({
        data: { tenantId, name: AI_ESCALATED_TAG_NAME, color: AI_ESCALATED_TAG_COLOR }
      });
    }

    const existingLink = await this.prisma.conversationTagLink.findFirst({
      where: { tenantId, conversationId, tagId: tag.id }
    });
    if (existingLink?.deletedAt === null) {
      return;
    }
    if (existingLink) {
      await this.prisma.conversationTagLink.update({
        where: { id: existingLink.id },
        data: { deletedAt: null }
      });
      return;
    }
    await this.prisma.conversationTagLink.create({
      data: { tenantId, conversationId, tagId: tag.id }
    });
  }

  private async markInboundMessageEscalated(
    tenantId: string,
    inboundMessageId: string,
    matchedKeywords: string[],
    reason: string,
    aiDraftText?: string
  ): Promise<void> {
    const message = await this.prisma.message.findFirst({
      where: { id: inboundMessageId, tenantId, deletedAt: null },
      select: { id: true, rawPayload: true }
    });
    if (!message) {
      return;
    }

    const existing = asRecord(message.rawPayload);
    const existingMeta = asRecord(existing.omnichatMeta);
    await this.prisma.message.update({
      where: { id: message.id },
      data: {
        rawPayload: {
          ...existing,
          omnichatMeta: {
            ...existingMeta,
            escalation: true,
            matchedKeywords,
            escalationReason: reason,
            ...(aiDraftText ? { aiDraftText } : {})
          }
        } as Prisma.InputJsonValue
      }
    });
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
