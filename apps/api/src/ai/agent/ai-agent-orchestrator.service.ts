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
import { AiMediaService, ImageReading, MAX_IMAGES_PER_RUN } from "./ai-media.service";
import { CONVERSATION_UPDATED_EVENT } from "./conversation-handler.util";

/** Customer media the AI cannot read: always handed to a person. */
const UNSUPPORTED_MEDIA_TYPES: MessageType[] = [MessageType.AUDIO, MessageType.VIDEO, MessageType.FILE];

type PendingMedia = {
  images: Array<{ id: string; externalMessageId: string }>;
  stickers: number;
  unsupported: MessageType[];
};

type MediaReadResult =
  | { status: "ok"; notes: string[] }
  | { status: "slip_only" }
  | { status: "failed" }
  | { status: "no_credit" };

const MEDIA_TYPE_LABELS: Partial<Record<MessageType, string>> = {
  [MessageType.AUDIO]: "ข้อความเสียง",
  [MessageType.VIDEO]: "วิดีโอ",
  [MessageType.FILE]: "ไฟล์"
};

/** Handoff summary for media the AI cannot read, e.g. "ลูกค้าส่งข้อความเสียง และวิดีโอ ...". */
export function describeUnsupportedMedia(types: MessageType[], customerText: string): string {
  const labels = [...new Set(types.map((type) => MEDIA_TYPE_LABELS[type] ?? "ไฟล์"))];
  const text = customerText.trim();
  return [
    `ลูกค้าส่ง${labels.join(" และ")}ที่ AI เปิดไม่ได้ กรุณาเปิดดูในแชทและตอบลูกค้า`,
    ...(text ? [`ข้อความล่าสุด: "${text.slice(0, 200)}"`] : [])
  ].join("\n");
}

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
  media: PendingMedia;
};

type RunContext = {
  tenantId: string;
  conversationId: string;
  inboundMessageId: string;
  customerText: string;
  media: PendingMedia;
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
    private readonly hybridDraftService?: AiHybridDraftService,
    private readonly mediaService?: AiMediaService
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
      media: inbound.media,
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

    const hasMedia =
      ctx.media.images.length > 0 || ctx.media.stickers > 0 || ctx.media.unsupported.length > 0;
    if (!ctx.customerText.trim() && !hasMedia) {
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

    // A sticker on its own needs no answer; with text it only adds context.
    if (!ctx.customerText.trim() && ctx.media.images.length === 0 && ctx.media.unsupported.length === 0) {
      return this.skip(ctx, "sticker_only");
    }

    // Voice, video and files: the AI cannot read them, so a person takes the chat.
    if (ctx.media.unsupported.length > 0) {
      return this.handOff(ctx, "media", { summary: describeUnsupportedMedia(ctx.media.unsupported, ctx.customerText) });
    }

    return runWithAiCredit<AiAgentRunResult>(
      this.prisma,
      ctx.tenantId,
      tenant.planId,
      async (credit) => {
        let replyCreditCounted = false;
        const consume = () => {
          credit.consume();
          if (!replyCreditCounted) {
            replyCreditCounted = true;
            ctx.metrics.creditsUsed += 1;
          }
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

        let mediaNotes: string[] = [];
        if (ctx.media.images.length > 0 || ctx.media.stickers > 0) {
          const media = await this.readMedia(ctx, tenant.planId);
          if (media.status === "slip_only") {
            return this.skip(ctx, "slip_handled");
          }
          if (media.status === "no_credit") {
            await this.audit(ctx, AuditAction.PLAN_LIMIT_EXCEEDED, {
              metric: "ai_credits",
              planId: tenant.planId,
              triggeredBy: "ai_agent_vision"
            });
            return this.handOff(ctx, "plan_limit");
          }
          if (media.status === "failed") {
            return this.handOff(ctx, "media", {
              summary: "ลูกค้าส่งรูปมา แต่ AI เปิดหรืออ่านรูปไม่ได้ กรุณาเปิดดูรูปในแชทและตอบลูกค้า"
            });
          }
          mediaNotes = media.notes;
        }

        const provider =(settings.aiProvider || process.env.LLM_PROVIDER || "gemini").toLowerCase();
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
          ...(mediaNotes.length > 0 ? { mediaNotes } : {}),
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
    extra: { draft?: HandoffDraft; matchedKeywords?: string[]; notifyCustomer?: boolean; summary?: string } = {}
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
        ...(lastOutbound ? { createdAt: { gt: lastOutbound.createdAt } } : {})
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, type: true, text: true, externalMessageId: true }
    });

    const ordered = pending.reverse();
    const media: PendingMedia = { images: [], stickers: 0, unsupported: [] };
    for (const message of ordered) {
      if (message.type === MessageType.IMAGE && message.externalMessageId) {
        media.images.push({ id: message.id, externalMessageId: message.externalMessageId });
      } else if (message.type === MessageType.STICKER) {
        media.stickers += 1;
      } else if (UNSUPPORTED_MEDIA_TYPES.includes(message.type)) {
        media.unsupported.push(message.type);
      }
    }

    return {
      latestMessageId: latest.id,
      customerText: ordered
        .filter((message) => message.type === MessageType.TEXT)
        .map((message) => message.text?.trim() ?? "")
        .filter(Boolean)
        .join("\n"),
      media
    };
  }

  /**
   * Stage 11 B2: images become short descriptions for the reply prompt (one extra
   * AI credit each). Slips are left to the slip pipeline, which acknowledges them.
   */
  private async readMedia(ctx: RunContext, planId: string): Promise<MediaReadResult> {
    const notes: string[] = [];
    let slips = 0;
    let described = 0;

    for (const image of ctx.media.images.slice(-MAX_IMAGES_PER_RUN)) {
      if (!this.mediaService) {
        return { status: "failed" };
      }
      const mediaService = this.mediaService;
      if (await mediaService.isKnownSlip(ctx.tenantId, ctx.conversationId, image.externalMessageId)) {
        slips += 1;
        continue;
      }

      const reading = await runWithAiCredit<ImageReading | "no_credit">(
        this.prisma,
        ctx.tenantId,
        planId,
        async (credit) => {
          const result = await mediaService.readImage(ctx.tenantId, ctx.conversationId, image.externalMessageId);
          credit.consume();
          ctx.metrics.creditsUsed += 1;
          return result;
        },
        async () => "no_credit" as const
      ).catch((error: unknown) => {
        this.logger.warn(
          `Could not read image ${image.id} for conversation ${ctx.conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return null;
      });

      if (reading === "no_credit") {
        return { status: "no_credit" };
      }
      if (!reading) {
        return { status: "failed" };
      }
      if (reading.kind === "slip") {
        slips += 1;
        continue;
      }
      described += 1;
      notes.push(`ลูกค้าส่งรูป: ${reading.description}`);
    }

    if (slips > 0 && described === 0 && !ctx.customerText.trim()) {
      return { status: "slip_only" };
    }
    if (slips > 0) {
      notes.push("ลูกค้าส่งสลิปโอนเงินด้วย ระบบตรวจสลิปจะตรวจให้ ห้ามยืนยันยอดเงินหรือสถานะการชำระเงินเอง");
    }
    if (ctx.media.stickers > 0) {
      notes.push("ลูกค้าส่งสติกเกอร์ ไม่ต้องตอบเรื่องสติกเกอร์");
    }
    return { status: "ok", notes };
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
