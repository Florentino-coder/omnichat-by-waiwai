import { AuditAction } from "@prisma/client";
import { ClaudeClient } from "../../common/llm/claude.client";
import { GeminiClient } from "../../common/llm/gemini.client";
import { GroqClient } from "../../common/llm/groq.client";
import { OpenAIClient } from "../../common/llm/openai.client";
import { KnowledgeService } from "../../knowledge/knowledge.service";
import { PrismaService } from "../../prisma/prisma.service";
import { RedisService } from "../../redis/redis.service";
import { AiPolicyService } from "../ai-policy.service";
import { AiAgentSettingsService } from "./ai-agent-settings.service";
import { AiAgentToolsService } from "./ai-agent-tools.service";
import { AiHandbackScheduler } from "./ai-handback.scheduler";
import { AiHandoffService } from "./ai-handoff.service";

const stored = {
  aiAgentName: "น้องไว",
  aiAgentPersona: null,
  aiMaxTurnsBeforeHandoff: 8,
  aiHandBackAfterMinutes: 30,
  aiDebounceSeconds: 4,
  aiEnabledTools: ["handoff"],
  aiHandoffMessage: "ขอส่งต่อค่ะ",
  enableAiAutoReply: true,
  aiAutoReplyConfidenceThreshold: 0.8
};

function create(options: { gemini?: object; redisCount?: number; credits?: number } = {}) {
  const prisma = {
    tenantSettings: {
      upsert: jest.fn().mockResolvedValue(stored),
      update: jest.fn().mockImplementation(({ data }: { data: object }) => Promise.resolve({ ...stored, ...data })),
      findUnique: jest.fn().mockResolvedValue({
        ...stored,
        aiEnabledTools: ["handoff", "add_tag"],
        aiProvider: "gemini",
        aiAgentGender: "FEMALE",
        aiAgentPersona: "สุภาพ",
        aiAutoReplyInstructions: "ห้ามให้ส่วนลด",
        aiPolicyBlockedTopics: ["คืนเงิน"]
      })
    },
    tenant: { findUnique: jest.fn().mockResolvedValue({ planId: "pro" }) },
    planLimit: { findUnique: jest.fn().mockResolvedValue({ maxAiCreditsPerMonth: options.credits ?? 100 }) },
    usageCounter: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 })
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    aiAgentRun: { findMany: jest.fn().mockResolvedValue([{ id: "run-1" }]), count: jest.fn().mockResolvedValue(41) }
  };
  const redis = {
    client: { incr: jest.fn().mockResolvedValue(options.redisCount ?? 1), expire: jest.fn().mockResolvedValue(1) }
  };
  const knowledge = { buildKnowledgeContextWithCitations: jest.fn().mockResolvedValue({ context: "ร้านเปิด 9 โมง", citations: [] }) };
  const tools = {
    definitionsFor: jest.fn().mockReturnValue([
      { name: "handoff", description: "h", parameters: { type: "object", properties: {} } }
    ])
  };
  const gemini = options.gemini ?? {
    generateReply: jest.fn(),
    generateWithTools: jest.fn().mockResolvedValue({ text: "[CONFIDENCE: 0.92]\nร้านเปิด 9 โมงค่ะ", toolCalls: [] })
  };
  const service = new AiAgentSettingsService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    knowledge as unknown as KnowledgeService,
    new AiPolicyService(),
    tools as unknown as AiAgentToolsService,
    gemini as unknown as GeminiClient,
    {} as unknown as OpenAIClient,
    {} as unknown as ClaudeClient,
    {} as unknown as GroqClient
  );
  return { service, prisma, gemini, redis };
}

describe("AiAgentSettingsService", () => {
  it("reads settings for the tenant and lists the tools it can enable", async () => {
    const { service, prisma } = create();
    const settings = await service.getSettings("t-1");
    expect(prisma.tenantSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t-1" }, create: { tenantId: "t-1" } })
    );
    expect(settings.aiAgentName).toBe("น้องไว");
    expect(settings.availableTools).toEqual(
      expect.arrayContaining(["add_tag", "update_customer", "verify_slip", "search_knowledge", "close_conversation", "handoff"])
    );
  });

  it("updates only the given fields and audits what changed", async () => {
    const { service, prisma } = create();
    const result = await service.updateSettings("t-1", "user-1", {
      aiAgentName: "น้องฟ้า",
      aiAgentPersona: "",
      aiDebounceSeconds: 4,
      aiEnabledTools: ["handoff", "add_tag"]
    });

    expect(prisma.tenantSettings.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "t-1" },
        data: { aiAgentName: "น้องฟ้า", aiAgentPersona: null, aiDebounceSeconds: 4, aiEnabledTools: ["handoff", "add_tag"] }
      })
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: "t-1",
        userId: "user-1",
        action: AuditAction.AI_AGENT_SETTINGS_UPDATED,
        metadata: {
          changes: {
            aiAgentName: { from: "น้องไว", to: "น้องฟ้า" },
            aiEnabledTools: { from: ["handoff"], to: ["handoff", "add_tag"] }
          }
        }
      })
    });
    expect(result.aiAgentName).toBe("น้องฟ้า");
  });

  it("lists runs of the tenant only, newest first, with page meta", async () => {
    const { service, prisma } = create();
    const result = await service.listRuns("t-1", { conversationId: "c-1", limit: 20, offset: 40 });
    expect(prisma.aiAgentRun.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t-1", conversationId: "c-1" },
      orderBy: { createdAt: "desc" },
      skip: 40,
      take: 20
    });
    expect(result).toEqual({ success: true, data: [{ id: "run-1" }], meta: { page: 3, limit: 20, total: 41 } });
  });

  describe("sandbox test", () => {
    it("answers without sending anything and says it would send", async () => {
      const { service, gemini, prisma } = create();
      const result = await service.testReply("t-1", { message: "ร้านเปิดกี่โมง" });
      expect(result).toEqual(
        expect.objectContaining({ reply: "ร้านเปิด 9 โมงค่ะ", confidence: 0.92, wouldSend: true, wouldHandOff: null })
      );
      const prompt = (gemini as { generateWithTools: jest.Mock }).generateWithTools.mock.calls[0][0].systemPrompt;
      expect(prompt).toContain("น้องไว");
      expect(prompt).toContain("ห้ามให้ส่วนลด");
      expect(prisma.usageCounter.updateMany).toHaveBeenCalledTimes(1);
    });

    it("reports a dry-run handoff without executing tools", async () => {
      const gemini = {
        generateReply: jest.fn(),
        generateWithTools: jest.fn().mockResolvedValue({
          text: null,
          toolCalls: [{ id: "1", name: "handoff", args: { reason: "customer_request", summary: "x" } }]
        })
      };
      const { service } = create({ gemini });
      const result = await service.testReply("t-1", { message: "ขอคุยกับคน" });
      expect(result).toEqual(
        expect.objectContaining({ wouldSend: false, wouldHandOff: "customer_request", reply: "" })
      );
      expect(result.toolCalls).toEqual([expect.objectContaining({ name: "handoff", result: { dryRun: true } })]);
    });

    it("flags low confidence and blocked topics", async () => {
      const low = create({
        gemini: { generateReply: jest.fn(), generateWithTools: jest.fn().mockResolvedValue({ text: "[CONFIDENCE: 0.3]\nไม่แน่ใจ", toolCalls: [] }) }
      });
      expect((await low.service.testReply("t-1", { message: "?" })).wouldHandOff).toBe("low_confidence");

      const policy = create({
        gemini: { generateReply: jest.fn(), generateWithTools: jest.fn().mockResolvedValue({ text: "[CONFIDENCE: 0.95]\nคืนเงินได้ค่ะ", toolCalls: [] }) }
      });
      expect((await policy.service.testReply("t-1", { message: "?" })).wouldHandOff).toBe("policy");
    });

    it("uses plain replies for providers without tool calling", async () => {
      const plain = { generateReply: jest.fn().mockResolvedValue("[CONFIDENCE: 0.9]\nตอบ") };
      const { service } = create({ gemini: plain });
      expect((await service.testReply("t-1", { message: "?" })).reply).toBe("ตอบ");
    });

    it("rate limits, maps provider errors and refuses without credits", async () => {
      await expect(create({ redisCount: 11 }).service.testReply("t-1", { message: "?" })).rejects.toMatchObject({
        status: 429
      });

      const failing = create({
        gemini: { generateReply: jest.fn(), generateWithTools: jest.fn().mockRejectedValue(new Error("GEMINI_API_KEY is not defined")) }
      });
      await expect(failing.service.testReply("t-1", { message: "?" })).rejects.toMatchObject({ status: 503 });

      await expect(create({ credits: 0 }).service.testReply("t-1", { message: "?" })).rejects.toMatchObject({
        response: expect.objectContaining({ code: "PLAN_LIMIT_EXCEEDED" })
      });
    });
  });
});

describe("AiHandbackScheduler", () => {
  it("runs the sweep and survives errors", async () => {
    const handoff = { handBackStaleConversations: jest.fn().mockResolvedValueOnce(2).mockRejectedValueOnce(new Error("db")) };
    const scheduler = new AiHandbackScheduler(handoff as unknown as AiHandoffService);
    await scheduler.handBackUnansweredHandoffs();
    await expect(scheduler.handBackUnansweredHandoffs()).resolves.toBeUndefined();
    expect(handoff.handBackStaleConversations).toHaveBeenCalledTimes(2);
  });
});
