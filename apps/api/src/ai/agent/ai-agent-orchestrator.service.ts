import { randomUUID } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import {
  AiAgentGender,
  AiAgentRunOutcome,
  AiAutoReplyMode,
  AuditAction,
  ConversationHandler,
  MessageDirection,
  MessageType,
  Prisma
} from "@prisma/client";
import { LineReplyService } from "../../line/line-reply.service";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";
import { RedisService } from "../../redis/redis.service";
import {
  AI_AUTO_REPLY_CONV_RATE_LIMIT,
  AI_AUTO_REPLY_CONV_RATE_TTL_SECONDS,
  AI_AUTO_REPLY_DEBOUNCE_MS,
  AI_AUTO_REPLY_TENANT_RATE_LIMIT,
  AI_AUTO_REPLY_TENANT_RATE_TTL_SECONDS,
  AiAutoReplySkipReason,
  DEFAULT_AI_AUTO_REPLY_BUSINESS_HOUR_END,
  DEFAULT_AI_AUTO_REPLY_BUSINESS_HOUR_START,
  getEscalationKeywordsForMatching,
  getMatchedEscalationKeywords,
  getTenantLocalHour,
  passesAutoReplyModeGuard,
  sanitizeAutoReplyText
} from "../ai-auto-reply.constants";
import { runWithAiCredit } from "../ai-credit.util";
import { AiHybridDraftService } from "../ai-hybrid-draft.service";
import { AiPolicyService } from "../ai-policy.service";
import { AiReplyGeneratorService } from "../ai-reply-generator.service";
import { AiReplyGenerateSuccess, AiToolCallRecord } from "../ai-reply-generator.types";
import { AI_AGENT_LOCK_TTL_SECONDS, HandoffReason } from "./ai-agent.constants";
import { AiAgentJobData } from "./ai-agent-queue.service";
import { AiAgentToolsService, createToolRunState } from "./ai-agent-tools.service";
import { AiHandoffService, HandoffDraft } from "./ai-handoff.service";
import { CONVERSATION_UPDATED_EVENT } from "./conversation-handler.util";

export type AiAgentRunResult = {
  outcome: "replied" | "handed_off" | "skipped" | "failed";
  reason?: string;
};

type RunMetrics = {
  confidence?: number | null;
  toolCalls?: AiToolCallRecord[];
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  creditsUsed: number;
  errorCode?: string;
};

type InboundSnapshot = {
  latestMessageId: string;
  customerText: string;
};

type RunContext = {
  tenantId: string;
  conversationId: string;
  inboundMessageId: string;
  customerText: string;
  runId: string;
  metrics: RunMetrics;
};

const OUTCOME_BY_RESULT: Record<AiAgentRunResult["outcome"], AiAgentRunOutcome> = {
  replied: AiAgentRunOutcome.REPLIED,
  handed_off: AiAgentRunOutcome.HANDED_OFF,
  skipped: AiAgentRunOutcome.SKIPPED,
  failed: AiAgentRunOutcome.FAILED
};

/** Reasons where the AI never ran, so the inbox may still want a hybrid draft. */
const HYBRID_DRAFT_REASONS = new Set(["disabled", "mode_blocked", "human_handler"]);

@Injectable()
export class AiAgentOrchestratorService {
  private readonly logger = new Logger(AiAgentOrchestratorService.name);
  private readonly localLocks = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly aiReplyGenerator: AiReplyGeneratorService,
    private readonly aiPolicyService: AiPolicyService,
    private readonly lineReplyService: LineReplyService,
    private readonly realtimeService: RealtimeService,
    private readonly handoffService: AiHandoffService,
    private readonly toolsService: AiAgentToolsService,
    private readonly hybridDraftService?: AiHybridDraftService
  ) {}

  /** One AI agent turn for a conversation. Safe to call twice for the same message. */
  async run(job: AiAgentJobData): Promise<AiAgentRunResult> {
    const lockKey = `ai-agent:lock:${job.conversationId}`;
    const lockToken = randomUUID();
    const lock = await this.acquireLock(lockKey, lockToken);
    if (!lock) {
      return { outcome: "skipped", reason: "locked" };
    }

    try {
      return await this.runLocked(job);
    } finally {
      await lock.release();
    }
  }

  /**
   * Redis `SET NX` lock per conversation. Without Redis (local dev) it falls
   * back to an in-process lock, which is enough for a single API instance.
   */
  private async acquireLock(
    key: string,
    token: string
  ): Promise<{ release: () => Promise<void> } | null> {
    try {
      const locked = await this.redisService.client.set(
        key,
        token,
        "EX",
        AI_AGENT_LOCK_TTL_SECONDS,
        "NX"
      );
      if (locked !== "OK") {
        return null;
      }
      return {
        release: async () => {
          const holder = await this.redisService.client.get(key).catch(() => null);
          if (holder === token) {
            await this.redisService.client.del(key).catch(() => undefined);
          }
        }
      };
    } catch (error) {
      this.logger.warn(
        `Redis lock unavailable, using in-process lock: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      const expiresAt = this.localLocks.get(key);
      if (expiresAt !== undefined && expiresAt > Date.now()) {
        return null;
      }
      this.localLocks.set(key, Date.now() + AI_AGENT_LOCK_TTL_SECONDS * 1000);
      return {
        release: async () => {
          this.localLocks.delete(key);
        }
      };
    }
  }

  private async runLocked(job: AiAgentJobData): Promise<AiAgentRunResult> {
    const inbound = await this.loadInbound(job.tenantId, job.conversationId);
    if (!inbound) {
      return { outcome: "skipped", reason: "no_inbound_message" };
    }

    let runId: string;
    try {
      const run = await this.prisma.aiAgentRun.create({
        data: {
          tenantId: job.tenantId,
          conversationId: job.conversationId,
          inboundMessageId: inbound.latestMessageId
        },
        select: { id: true }
      });
      runId = run.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { outcome: "skipped", reason: "duplicate" };
      }
      throw error;
    }

    const ctx: RunContext = {
      tenantId: job.tenantId,
      conversationId: job.conversationId,
      inboundMessageId: inbound.latestMessageId,
      customerText: inbound.customerText,
      runId,
      metrics: { creditsUsed: 0 }
    };

    const startedAt = Date.now();
    let result: AiAgentRunResult;
    try {
      result = await this.execute(ctx);
    } catch (error) {
      this.logger.error(
        `AI agent run ${runId} crashed`,
        error instanceof Error ? error.stack : String(error)
      );
      ctx.metrics.errorCode = "UNEXPECTED_ERROR";
      await this.audit(ctx, AuditAction.AI_AUTO_REPLY_FAILED, {
        error: error instanceof Error ? error.message : String(error)
      });
      result = { outcome: "failed", reason: "error" };
    }

    await this.prisma.aiAgentRun.update({
      where: { id: runId },
      data: {
        outcome: OUTCOME_BY_RESULT[result.outcome],
        confidence: ctx.metrics.confidence ?? null,
        toolCalls: ctx.metrics.toolCalls
          ? (ctx.metrics.toolCalls as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        provider: ctx.metrics.provider ?? null,
        model: ctx.metrics.model ?? null,
        latencyMs: Date.now() - startedAt,
        inputTokens: ctx.metrics.inputTokens ?? null,
        outputTokens: ctx.metrics.outputTokens ?? null,
        creditsUsed: ctx.metrics.creditsUsed,
        errorCode: ctx.metrics.errorCode ?? (result.outcome === "skipped" ? result.reason : null)
      }
    });

    if (result.outcome === "replied") {
      await this.prisma.conversation.updateMany({
        where: { id: ctx.conversationId, tenantId: ctx.tenantId },
        data: { aiTurnCount: { increment: 1 } }
      });
    }

    if (result.outcome !== "skipped") {
      await this.realtimeService.publishTenantEvent(ctx.tenantId, CONVERSATION_UPDATED_EVENT, {
        conversationId: ctx.conversationId,
        change: "ai_run",
        outcome: result.outcome,
        reason: result.reason ?? null
      });
    }

    return result;
  }

  private async execute(ctx: RunContext): Promise<AiAgentRunResult> {
    const [settings, conversation, tenant] = await Promise.all([
      this.prisma.tenantSettings.findUnique({ where: { tenantId: ctx.tenantId } }),
      this.prisma.conversation.findFirst({
        where: { id: ctx.conversationId, tenantId: ctx.tenantId, deletedAt: null },
        select: {
          id: true,
          assignedToMemberId: true,
          handler: true,
          aiPausedUntil: true,
          aiTurnCount: true
        }
      }),
      this.prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { planId: true, isActive: true } })
    ]);

    if (!conversation || !tenant) {
      return { outcome: "skipped", reason: "not_found" };
    }

    // Super Owner suspended this tenant: keep storing messages, never answer.
    if (tenant.isActive === false) {
      return this.skip(ctx, "tenant_suspended");
    }

    if (!ctx.customerText.trim()) {
      return this.skip(ctx, "non_text");
    }

    if (!settings?.enableAiAutoReply || settings.aiAutoReplyMode === AiAutoReplyMode.OFF) {
      return this.skip(ctx, "disabled", undefined, settings);
    }

    const currentHour = getTenantLocalHour(settings.timezone ?? "Asia/Bangkok");
    const modeAllowed = passesAutoReplyModeGuard({
      mode: settings.aiAutoReplyMode,
      assignedToMemberId: conversation.assignedToMemberId,
      currentHour,
      businessHourStart:
        settings.aiAutoReplyBusinessHourStart ?? DEFAULT_AI_AUTO_REPLY_BUSINESS_HOUR_START,
      businessHourEnd:
        settings.aiAutoReplyBusinessHourEnd ?? DEFAULT_AI_AUTO_REPLY_BUSINESS_HOUR_END
    });
    if (!modeAllowed) {
      return this.skip(
        ctx,
        "mode_blocked",
        {
          mode: settings.aiAutoReplyMode,
          currentHour,
          assignedToMemberId: conversation.assignedToMemberId
        },
        settings
      );
    }

    // A person holds this chat: the AI must never answer over them.
    if (conversation.handler !== ConversationHandler.AI) {
      return this.skip(ctx, "human_handler", undefined, settings);
    }
    if (conversation.aiPausedUntil && conversation.aiPausedUntil.getTime() > Date.now()) {
      return this.skip(ctx, "paused");
    }

    return runWithAiCredit<AiAgentRunResult>(
      this.prisma,
      ctx.tenantId,
      tenant.planId,
      async (credit) => {
        const consume = () => {
          credit.consume();
          ctx.metrics.creditsUsed = 1;
        };

        if (conversation.aiTurnCount >= settings.aiMaxTurnsBeforeHandoff) {
          return this.handOff(ctx, "max_turns");
        }

        const keywords = getEscalationKeywordsForMatching(settings.aiEscalationKeywords);
        const matchedKeywords = getMatchedEscalationKeywords(ctx.customerText, keywords);
        if (matchedKeywords.length > 0) {
          await this.audit(ctx, AuditAction.AI_AUTO_REPLY_ESCALATED, {
            messageText: ctx.customerText,
            matchedKeywords
          });
          return this.handOff(ctx, "keyword", { matchedKeywords });
        }

        if (await this.hasRecentOutbound(ctx)) {
          return this.skip(ctx, "debounce");
        }
        if (await this.isRateLimited(ctx.tenantId, ctx.conversationId)) {
          return this.skip(ctx, "rate_limited");
        }

        const provider = (settings.aiProvider || process.env.LLM_PROVIDER || "gemini").toLowerCase();
        const toolState = createToolRunState();
        const enabledTools = settings.aiEnabledTools ?? [];
        const toolContext = {
          tenantId: ctx.tenantId,
          conversationId: ctx.conversationId,
          inboundMessageId: ctx.inboundMessageId,
          runId: ctx.runId,
          enabledTools,
          slipToolsEnabled: settings.enableSlipAutoAcknowledge,
          state: toolState
        };
        const tools = this.toolsService.definitionsFor(enabledTools);

        const generated = await this.aiReplyGenerator.generate({
          tenantId: ctx.tenantId,
          conversationId: ctx.conversationId,
          userId: "system",
          actionType: "generate",
          aiAgentGender: settings.aiAgentGender ?? AiAgentGender.FEMALE,
          provider,
          applyScenarioActions: false,
          extraInstructions: settings.aiAutoReplyInstructions,
          includeConfidence: true,
          agentProfile: { name: settings.aiAgentName, persona: settings.aiAgentPersona },
          includeCustomerAttributes: true,
          ...(tools.length > 0
            ? {
                toolLoop: {
                  tools,
                  execute: (call) => this.toolsService.execute(toolContext, call)
                }
              }
            : {})
        });

        ctx.metrics.provider = generated.provider;
        if (generated.outcome !== "knowledge_only" && generated.toolCalls) {
          ctx.metrics.toolCalls = generated.toolCalls;
        }
        if (generated.outcome === "success") {
          ctx.metrics.model = generated.model;
          ctx.metrics.inputTokens = generated.usage?.inputTokens;
          ctx.metrics.outputTokens = generated.usage?.outputTokens;
        }

        if (toolState.handedOff) {
          consume();
          return { outcome: "handed_off", reason: toolState.handoffReason ?? "customer_request" };
        }
        if (toolState.toolFailed) {
          consume();
          return this.handOff(ctx, "tool_failure");
        }

        if (generated.outcome === "knowledge_only") {
          await this.logSkipped(ctx, "knowledge_only", { mode: "knowledge_only" });
          return this.handOff(ctx, "knowledge_only", {
            draft: {
              suggestionText: null,
              compiledPrompt: null,
              provider: generated.provider,
              latencyMs: 0,
              citations: generated.knowledgeCitations,
              confidence: null
            }
          });
        }

        if (generated.outcome === "llm_failed") {
          ctx.metrics.errorCode = generated.errorCode;
          await this.audit(ctx, AuditAction.AI_AUTO_REPLY_FAILED, {
            provider: generated.provider,
            errorCode: generated.errorCode
          });
          await this.handOff(ctx, "ai_error");
          return { outcome: "failed", reason: "llm_failed" };
        }

        return this.deliverReply(ctx, generated, settings, toolState.closed, consume);
      },
      async () => {
        await this.audit(ctx, AuditAction.PLAN_LIMIT_EXCEEDED, {
          metric: "ai_credits",
          planId: tenant.planId,
          triggeredBy: "ai_agent"
        });
        return this.handOff(ctx, "plan_limit");
      }
    );
  }

  private async deliverReply(
    ctx: RunContext,
    generated: AiReplyGenerateSuccess,
    settings: {
      aiAutoReplyConfidenceThreshold: number;
      aiPolicyBlockedTopics: string[];
    },
    closedByTool: boolean,
    consume: () => void
  ): Promise<AiAgentRunResult> {
    const replyText = sanitizeAutoReplyText(generated.suggestionText);
    if (!replyText) {
      if (closedByTool) {
        consume();
        return { outcome: "skipped", reason: "closed_without_reply" };
      }
      await this.logSkipped(ctx, "provider_unavailable", { reason: "empty_reply" });
      ctx.metrics.errorCode = "EMPTY_REPLY";
      consume();
      await this.handOff(ctx, "ai_error");
      return { outcome: "failed", reason: "empty_reply" };
    }

    const confidence = generated.confidence ?? 0;
    ctx.metrics.confidence = confidence;
    const draft: HandoffDraft = {
      suggestionText: replyText,
      compiledPrompt: generated.compiledPrompt,
      provider: generated.provider,
      latencyMs: generated.latencyMs,
      citations: generated.knowledgeCitations,
      confidence
    };

    const threshold = settings.aiAutoReplyConfidenceThreshold ?? 0.8;
    if (confidence < threshold) {
      consume();
      await this.logSkipped(ctx, "low_confidence", { mode: "low_confidence", confidence });
      return this.handOff(ctx, "low_confidence", { draft });
    }

    const policyCheck = this.aiPolicyService.checkReply(replyText, settings.aiPolicyBlockedTopics);
    if (!policyCheck.allowed) {
      consume();
      await this.audit(ctx, AuditAction.AI_POLICY_BLOCKED, {
        matchedTopics: policyCheck.matchedTopics,
        triggeredBy: "system"
      });
      await this.logSkipped(ctx, "policy_blocked", {
        mode: "policy_blocked",
        confidence,
        matchedTopics: policyCheck.matchedTopics
      });
      return this.handOff(ctx, "policy", { draft, matchedKeywords: policyCheck.matchedTopics });
    }

    try {
      await this.lineReplyService.replyText(ctx.tenantId, "system", ctx.conversationId, {
        text: replyText
      });
    } catch (error) {
      this.logger.error(
        "Failed to send AI agent reply via LINE",
        error instanceof Error ? error.stack : String(error)
      );
      ctx.metrics.errorCode = "LINE_SEND_FAILED";
      await this.audit(ctx, AuditAction.AI_AUTO_REPLY_FAILED, {
        provider: generated.provider,
        error: error instanceof Error ? error.message : "LINE send failed"
      });
      await this.handOff(ctx, "ai_error", { notifyCustomer: false });
      return { outcome: "failed", reason: "send_failed" };
    }

    consume();
    await this.audit(ctx, AuditAction.AI_AUTO_REPLY_SENT, {
      provider: generated.provider,
      latencyMs: generated.latencyMs,
      confidence,
      triggeredBy: "system"
    });
    return { outcome: "replied" };
  }

  private async handOff(
    ctx: RunContext,
    reason: HandoffReason,
    extra: { draft?: HandoffDraft; matchedKeywords?: string[]; notifyCustomer?: boolean } = {}
  ): Promise<AiAgentRunResult> {
    await this.handoffService.handoff({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      reason,
      inboundMessageId: ctx.inboundMessageId,
      runId: ctx.runId,
      triggeredBy: "system",
      ...extra
    });
    return { outcome: "handed_off", reason };
  }

  private async skip(
    ctx: RunContext,
    reason: AiAutoReplySkipReason,
    details?: Record<string, unknown>,
    settings?: { enableHybridAutoDraft: boolean; enableAiSuggest: boolean } | null
  ): Promise<AiAgentRunResult> {
    await this.logSkipped(ctx, reason, details);
    if (
      HYBRID_DRAFT_REASONS.has(reason) &&
      settings?.enableHybridAutoDraft &&
      settings.enableAiSuggest &&
      this.hybridDraftService
    ) {
      await this.hybridDraftService
        .tryHybridDraft(ctx.tenantId, ctx.conversationId, ctx.inboundMessageId, ctx.customerText)
        .catch((error: unknown) =>
          this.logger.error(
            "Failed to trigger background auto-draft suggestion",
            error instanceof Error ? error.stack : String(error)
          )
        );
    }
    return { outcome: "skipped", reason };
  }

  /** Latest inbound message plus every customer text since our last outbound message. */
  private async loadInbound(
    tenantId: string,
    conversationId: string
  ): Promise<InboundSnapshot | null> {
    const latest = await this.prisma.message.findFirst({
      where: { tenantId, conversationId, direction: MessageDirection.INBOUND, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true }
    });
    if (!latest) {
      return null;
    }

    const lastOutbound = await this.prisma.message.findFirst({
      where: { tenantId, conversationId, direction: MessageDirection.OUTBOUND, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true }
    });
    const pending = await this.prisma.message.findMany({
      where: {
        tenantId,
        conversationId,
        direction: MessageDirection.INBOUND,
        deletedAt: null,
        type: MessageType.TEXT,
        ...(lastOutbound ? { createdAt: { gt: lastOutbound.createdAt } } : {})
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { text: true }
    });

    return {
      latestMessageId: latest.id,
      customerText: pending
        .reverse()
        .map((message) => message.text?.trim() ?? "")
        .filter(Boolean)
        .join("\n")
    };
  }

  private async hasRecentOutbound(ctx: RunContext): Promise<boolean> {
    const recentOutbound = await this.prisma.message.findFirst({
      where: {
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        direction: MessageDirection.OUTBOUND,
        deletedAt: null,
        type: MessageType.TEXT
      },
      orderBy: { sentAt: "desc" },
      select: { sentAt: true }
    });
    if (!recentOutbound?.sentAt) {
      return false;
    }
    return Date.now() - recentOutbound.sentAt.getTime() < AI_AUTO_REPLY_DEBOUNCE_MS;
  }

  private async isRateLimited(tenantId: string, conversationId: string): Promise<boolean> {
    const conversationKey = `ai-auto-reply:conv:${conversationId}`;
    const tenantKey = `ai-auto-reply:tenant:${tenantId}`;
    let convCount: number;
    let tenantCount: number;
    try {
      [convCount, tenantCount] = await Promise.all([
        this.redisService.client.incr(conversationKey),
        this.redisService.client.incr(tenantKey)
      ]);
    } catch {
      // No Redis (local dev): credits still cap usage, so do not block the reply.
      return false;
    }
    if (convCount === 1) {
      await this.redisService.client.expire(conversationKey, AI_AUTO_REPLY_CONV_RATE_TTL_SECONDS);
    }
    if (tenantCount === 1) {
      await this.redisService.client.expire(tenantKey, AI_AUTO_REPLY_TENANT_RATE_TTL_SECONDS);
    }
    return (
      convCount > AI_AUTO_REPLY_CONV_RATE_LIMIT || tenantCount > AI_AUTO_REPLY_TENANT_RATE_LIMIT
    );
  }

  private async logSkipped(
    ctx: RunContext,
    reason: AiAutoReplySkipReason,
    details?: Record<string, unknown>
  ): Promise<void> {
    await this.audit(ctx, AuditAction.AI_AUTO_REPLY_SKIPPED, { reason, ...details });
  }

  private async audit(
    ctx: RunContext,
    action: AuditAction,
    metadata: Record<string, unknown>
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        tenantId: ctx.tenantId,
        action,
        targetType: "Conversation",
        targetId: ctx.conversationId,
        metadata: {
          inboundMessageId: ctx.inboundMessageId,
          runId: ctx.runId,
          ...metadata
        } as Prisma.InputJsonValue
      }
    });
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}
