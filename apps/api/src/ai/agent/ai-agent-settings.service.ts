import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { AiAgentGender, AuditAction, Prisma } from "@prisma/client";
import { ClaudeClient } from "../../common/llm/claude.client";
import { GeminiClient } from "../../common/llm/gemini.client";
import { GroqClient } from "../../common/llm/groq.client";
import { OpenAIClient } from "../../common/llm/openai.client";
import { PlanLimitExceededException } from "../../common/exceptions/plan-limit-exceeded.exception";
import { normalizeThaiPoliteParticles, buildAgentGenderInstruction } from "../../inbox/thai-speech.util";
import { KnowledgeService } from "../../knowledge/knowledge.service";
import { PrismaService } from "../../prisma/prisma.service";
import { RedisService } from "../../redis/redis.service";
import { sanitizeAutoReplyText } from "../ai-auto-reply.constants";
import { runWithAiCredit } from "../ai-credit.util";
import { buildLlmHttpException, resolveLlmClient } from "../ai-llm.util";
import { AiPolicyService } from "../ai-policy.service";
import { parseConfidenceTag, runToolLoop } from "../ai-reply-generator.service";
import { AiToolCallRecord } from "../ai-reply-generator.types";
import { AI_AGENT_TOOL_NAMES } from "./ai-agent.constants";
import { AiAgentToolsService } from "./ai-agent-tools.service";
import {
  AiAgentTestDto,
  ListAiAgentRunsQueryDto,
  UpdateAiAgentSettingsDto
} from "./dto/ai-agent-settings.dto";

export type AiAgentSettings = {
  aiAgentName: string;
  aiAgentPersona: string | null;
  aiMaxTurnsBeforeHandoff: number;
  aiHandBackAfterMinutes: number;
  aiDebounceSeconds: number;
  aiEnabledTools: string[];
  aiHandoffMessage: string;
  enableAiAutoReply: boolean;
  aiAutoReplyConfidenceThreshold: number;
  availableTools: string[];
};

export type AiAgentTestResult = {
  reply: string;
  confidence: number | null;
  wouldSend: boolean;
  wouldHandOff: string | null;
  toolCalls: AiToolCallRecord[];
  provider: string;
  latencyMs: number;
};

const SETTINGS_SELECT = {
  aiAgentName: true,
  aiAgentPersona: true,
  aiMaxTurnsBeforeHandoff: true,
  aiHandBackAfterMinutes: true,
  aiDebounceSeconds: true,
  aiEnabledTools: true,
  aiHandoffMessage: true,
  enableAiAutoReply: true,
  aiAutoReplyConfidenceThreshold: true
} satisfies Prisma.TenantSettingsSelect;

const SANDBOX_RATE_LIMIT_PER_MINUTE = 10;

@Injectable()
export class AiAgentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly knowledgeService: KnowledgeService,
    private readonly aiPolicyService: AiPolicyService,
    private readonly toolsService: AiAgentToolsService,
    private readonly geminiClient: GeminiClient,
    private readonly openaiClient: OpenAIClient,
    private readonly claudeClient: ClaudeClient,
    private readonly groqClient: GroqClient
  ) {}

  async getSettings(tenantId: string): Promise<AiAgentSettings> {
    const settings = await this.prisma.tenantSettings.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
      select: SETTINGS_SELECT
    });
    return { ...settings, availableTools: [...AI_AGENT_TOOL_NAMES] };
  }

  async updateSettings(
    tenantId: string,
    userId: string,
    dto: UpdateAiAgentSettingsDto
  ): Promise<AiAgentSettings> {
    const previous = await this.getSettings(tenantId);
    const data: Prisma.TenantSettingsUpdateInput = {};
    const changes: Record<string, { from: unknown; to: unknown }> = {};

    const assign = <K extends keyof UpdateAiAgentSettingsDto & keyof AiAgentSettings>(key: K) => {
      const value = dto[key];
      if (value === undefined) return;
      const next = key === "aiAgentPersona" && value === "" ? null : value;
      (data as Record<string, unknown>)[key] = next;
      if (JSON.stringify(previous[key]) !== JSON.stringify(next)) {
        changes[key] = { from: previous[key], to: next };
      }
    };
    assign("aiAgentName");
    assign("aiAgentPersona");
    assign("aiMaxTurnsBeforeHandoff");
    assign("aiHandBackAfterMinutes");
    assign("aiDebounceSeconds");
    assign("aiEnabledTools");
    assign("aiHandoffMessage");

    const updated = await this.prisma.tenantSettings.update({
      where: { tenantId },
      data,
      select: SETTINGS_SELECT
    });

    await this.prisma.auditLog.create({
      data: {
        tenantId,
        userId,
        action: AuditAction.AI_AGENT_SETTINGS_UPDATED,
        targetType: "TenantSettings",
        targetId: tenantId,
        metadata: { changes } as Prisma.InputJsonValue
      }
    });

    return { ...updated, availableTools: [...AI_AGENT_TOOL_NAMES] };
  }

  async listRuns(tenantId: string, query: ListAiAgentRunsQueryDto) {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const where: Prisma.AiAgentRunWhereInput = {
      tenantId,
      ...(query.conversationId ? { conversationId: query.conversationId } : {})
    };
    const [items, total] = await Promise.all([
      this.prisma.aiAgentRun.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit
      }),
      this.prisma.aiAgentRun.count({ where })
    ]);
    return {
      success: true as const,
      data: items,
      meta: { page: Math.floor(offset / limit) + 1, limit, total }
    };
  }

  /**
   * Sandbox: runs the agent prompt on a sample message. Nothing is sent to
   * LINE and tools are only described back (dry run), never executed.
   */
  async testReply(tenantId: string, dto: AiAgentTestDto): Promise<AiAgentTestResult> {
    const rateKey = `ai-agent-test:tenant:${tenantId}`;
    const count = await this.redisService.client.incr(rateKey);
    if (count === 1) {
      await this.redisService.client.expire(rateKey, 60);
    }
    if (count > SANDBOX_RATE_LIMIT_PER_MINUTE) {
      throw new HttpException(
        {
          success: false,
          error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many AI agent test requests." }
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const [settings, tenant] = await Promise.all([
      this.prisma.tenantSettings.findUnique({ where: { tenantId } }),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { planId: true } })
    ]);
    const planId = tenant?.planId ?? "free";

    return runWithAiCredit<AiAgentTestResult>(
      this.prisma,
      tenantId,
      planId,
      async (credit) => {
        const provider = (settings?.aiProvider || process.env.LLM_PROVIDER || "gemini").toLowerCase();
        const gender = settings?.aiAgentGender ?? AiAgentGender.FEMALE;
        const knowledge = await this.knowledgeService.buildKnowledgeContextWithCitations(
          tenantId,
          dto.message
        );
        const systemPrompt = [
          "คุณเป็นผู้ช่วยตอบแชทลูกค้าของร้านผ่าน LINE OA",
          buildAgentGenderInstruction(gender),
          `ชื่อของคุณคือ "${settings?.aiAgentName ?? "น้องไว"}"`,
          settings?.aiAgentPersona ? `บุคลิกและวิธีพูด: ${settings.aiAgentPersona}` : "",
          `ข้อมูลจาก Knowledge Base (ห้ามแต่งเพิ่ม):\n${knowledge.context}`,
          settings?.aiAutoReplyInstructions ? `คำสั่งเพิ่มเติมจากร้าน:\n${settings.aiAutoReplyInstructions}` : "",
          "ตอบจาก Knowledge Base เท่านั้น ถ้าไม่มีข้อมูลให้เรียก handoff",
          "บรรทัดแรกต้องเป็น [CONFIDENCE: <0.00-1.00>] ตามด้วยข้อความตอบ"
        ]
          .filter(Boolean)
          .join("\n\n");

        const client = resolveLlmClient(provider, {
          gemini: this.geminiClient,
          openai: this.openaiClient,
          claude: this.claudeClient,
          groq: this.groqClient
        });
        const history = [{ role: "customer" as const, text: dto.message }];
        const tools = this.toolsService.definitionsFor(settings?.aiEnabledTools ?? []);
        const startedAt = Date.now();

        let raw: string;
        let toolCalls: AiToolCallRecord[] = [];
        let handOffReason: string | null = null;
        try {
          if (tools.length > 0 && client.generateWithTools) {
            const outcome = await runToolLoop(client, {
              systemPrompt,
              conversationHistory: history,
              toolLoop: {
                tools,
                execute: async (call) => {
                  if (call.name === "handoff") {
                    handOffReason =
                      typeof call.args.reason === "string" ? call.args.reason : "customer_request";
                    return { ok: true, result: { dryRun: true }, stop: true };
                  }
                  return { ok: true, result: { dryRun: true } };
                }
              }
            });
            raw = outcome.text ?? "";
            toolCalls = outcome.records;
          } else {
            raw = await client.generateReply({ systemPrompt, conversationHistory: history });
          }
        } catch (error) {
          throw buildLlmHttpException(error, provider);
        }
        credit.consume();

        const parsed = raw.trim() ? parseConfidenceTag(raw) : null;
        const reply = parsed
          ? sanitizeAutoReplyText(normalizeThaiPoliteParticles(parsed.textToNormalize, gender))
          : "";
        const confidence = parsed ? parsed.confidence : null;
        const threshold = settings?.aiAutoReplyConfidenceThreshold ?? 0.8;
        const policyAllowed = reply
          ? this.aiPolicyService.checkReply(reply, settings?.aiPolicyBlockedTopics).allowed
          : true;

        if (!handOffReason) {
          if (!reply) handOffReason = "ai_error";
          else if ((confidence ?? 0) < threshold) handOffReason = "low_confidence";
          else if (!policyAllowed) handOffReason = "policy";
        }

        return {
          reply,
          confidence,
          wouldSend: handOffReason === null,
          wouldHandOff: handOffReason,
          toolCalls,
          provider,
          latencyMs: Date.now() - startedAt
        };
      },
      async () => {
        throw new PlanLimitExceededException("Monthly AI credit limit exceeded.", { planId });
      }
    );
  }
}
