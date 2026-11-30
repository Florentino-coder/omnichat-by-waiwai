import { AiAutoReplyMode, AuditAction } from "@prisma/client";
import { AiAgentOrchestratorService } from "../src/ai/agent/ai-agent-orchestrator.service";
import { AiAgentToolsService } from "../src/ai/agent/ai-agent-tools.service";
import { AiHandoffService } from "../src/ai/agent/ai-handoff.service";
import { AiPolicyService } from "../src/ai/ai-policy.service";
import { parseConfidenceTag, runToolLoop } from "../src/ai/ai-reply-generator.service";
import {
  AiReplyGenerateInput,
  AiReplyGenerateResult
} from "../src/ai/ai-reply-generator.types";
import { AiReplyGeneratorService } from "../src/ai/ai-reply-generator.service";
import { AiHybridDraftService } from "../src/ai/ai-hybrid-draft.service";
import { LLMClient, LlmToolResponse } from "../src/common/llm/llm.interface";
import { getCurrentMonthUsagePeriod, AI_SUGGEST_USAGE_METRIC } from "../src/inbox/thai-speech.util";
import { KnowledgeService } from "../src/knowledge/knowledge.service";
import { LineReplyService } from "../src/line/line-reply.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { RealtimeService } from "../src/realtime/realtime.service";
import { RedisService } from "../src/redis/redis.service";
import { SlipService } from "../src/slip/slip.service";
import { AiMediaService } from "../src/ai/agent/ai-media.service";
import { createInMemoryPrisma, InMemoryPrisma, Row, seed } from "./helpers/in-memory-prisma";

/**
 * End-to-end flow of the Stage 11 AI agent over an in-memory database: the
 * real orchestrator, tools, handoff service and tool loop, with a scripted
 * fake LLM and a fake LINE sender. No network, no Postgres.
 */

type Script = (LlmToolResponse | Error)[];

type ScriptedLlm = LLMClient & { calls: number };

function createScriptedLlm(script: Script): ScriptedLlm {
  const client: ScriptedLlm = {
    calls: 0,
    generateReply: jest.fn(async (): Promise<string> => {
      throw new Error("plain generateReply should not be used when tools are enabled");
    }),
    generateWithTools: jest.fn(async (): Promise<LlmToolResponse> => {
      const next: LlmToolResponse | Error = script[client.calls] ?? {
        text: "[CONFIDENCE: 0.9]\nขอบคุณค่ะ",
        toolCalls: []
      };
      client.calls += 1;
      if (next instanceof Error) throw next;
      return next;
    })
  };
  return client;
}

/** Generator stand-in that runs the real tool loop against the scripted LLM. */
function createLoopGenerator(llm: LLMClient) {
  return {
    generate: jest.fn(async (input: AiReplyGenerateInput): Promise<AiReplyGenerateResult> => {
      try {
        const outcome = input.toolLoop
          ? await runToolLoop(llm, {
              systemPrompt: "test",
              conversationHistory: [{ role: "customer", text: "hi" }],
              toolLoop: input.toolLoop
            })
          : { text: await llm.generateReply({ systemPrompt: "t", conversationHistory: [] }), records: [], stopped: false, usage: { inputTokens: 0, outputTokens: 0 }, model: undefined };
        const text = outcome.text ?? "";
        const parsed = text ? parseConfidenceTag(text) : null;
        return {
          outcome: "success",
          suggestionText: parsed ? parsed.textToNormalize.trim() : "",
          compiledPrompt: "compiled",
          knowledgeCitations: [],
          latencyMs: 5,
          provider: "gemini",
          confidence: parsed?.confidence,
          toolCalls: outcome.records,
          stoppedByTool: outcome.stopped,
          usage: { inputTokens: 100, outputTokens: 20 },
          model: "fake-model"
        };
      } catch (error) {
        return { outcome: "llm_failed", errorCode: "AI_GENERATION_FAILED", llmError: error, provider: "gemini" };
      }
    })
  };
}

function createRedis() {
  const store = new Map<string, string>();
  return {
    store,
    client: {
      set: jest.fn(async (key: string, value: string, ...args: unknown[]) => {
        if (args.includes("NX") && store.has(key)) return null;
        store.set(key, value);
        return "OK";
      }),
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      del: jest.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
      incr: jest.fn(async (key: string) => {
        const next = Number(store.get(key) ?? 0) + 1;
        store.set(key, String(next));
        return next;
      }),
      expire: jest.fn(async () => 1)
    }
  };
}

type World = ReturnType<typeof createWorld>;

function createWorld(script: Script = []) {
  const prisma = createInMemoryPrisma();
  const redis = createRedis();
  const llm = createScriptedLlm(script);
  const generator = createLoopGenerator(llm);
  const sent: { tenantId: string; userId: string; conversationId: string; text?: string }[] = [];
  const lineReply = {
    replyText: jest.fn(async (tenantId: string, userId: string, conversationId: string, dto: { text?: string }) => {
      sent.push({ tenantId, userId, conversationId, text: dto.text });
      seed(prisma, "message", {
        tenantId,
        conversationId,
        direction: "OUTBOUND",
        type: "TEXT",
        text: dto.text,
        sentAt: new Date(Date.now() - 60_000),
        createdAt: new Date()
      });
    })
  };
  const realtime = { publishTenantEvent: jest.fn(async () => undefined) };
  const knowledge = {
    buildKnowledgeContextWithCitations: jest.fn(async () => ({ context: "ร้านเปิด 9 โมง", citations: [] }))
  };
  const slip = { processImageAsync: jest.fn(async () => undefined) };
  const hybrid = { tryHybridDraft: jest.fn(async () => undefined) };

  const handoff = new AiHandoffService(
    prisma as unknown as PrismaService,
    lineReply as unknown as LineReplyService,
    realtime as unknown as RealtimeService
  );
  const tools = new AiAgentToolsService(
    prisma as unknown as PrismaService,
    knowledge as unknown as KnowledgeService,
    handoff,
    slip as unknown as SlipService
  );
  // Stage 11 B2: images are read through this; tests choose what each image looks like.
  const media = {
    isKnownSlip: jest.fn().mockResolvedValue(false),
    readImage: jest.fn().mockResolvedValue({ kind: "image", description: "รูปเสื้อสีแดง ไซซ์ M" })
  };
  const orchestrator = new AiAgentOrchestratorService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    generator as unknown as AiReplyGeneratorService,
    new AiPolicyService(),
    lineReply as unknown as LineReplyService,
    realtime as unknown as RealtimeService,
    handoff,
    tools,
    hybrid as unknown as AiHybridDraftService,
    media as unknown as AiMediaService
  );

  return { prisma, redis, llm, generator, sent, lineReply, realtime, knowledge, slip, hybrid, handoff, tools, media, orchestrator };
}

type TenantFixture = {
  tenantId: string;
  workspaceId: string;
  conversation: Row;
  customer: Row;
  inbound: Row;
};

function seedTenant(
  prisma: InMemoryPrisma,
  name: string,
  options: { settings?: Row; conversation?: Row; credits?: number; used?: number; text?: string } = {}
): TenantFixture {
  const tenantId = `tenant-${name}`;
  const workspaceId = `workspace-${name}`;
  const planId = `plan-${name}`;
  seed(prisma, "tenant", { id: tenantId, planId });
  seed(prisma, "planLimit", { planId, maxAiCreditsPerMonth: options.credits ?? 100 });
  if (options.used !== undefined) {
    const { periodStart, periodEnd } = getCurrentMonthUsagePeriod();
    seed(prisma, "usageCounter", {
      tenantId,
      metric: AI_SUGGEST_USAGE_METRIC,
      periodStart,
      periodEnd,
      value: options.used
    });
  }
  seed(prisma, "tenantSettings", {
    tenantId,
    enableAiAutoReply: true,
    aiAutoReplyMode: AiAutoReplyMode.ALWAYS,
    aiAutoReplyBusinessHourStart: 8,
    aiAutoReplyBusinessHourEnd: 23,
    aiAutoReplyInstructions: null,
    aiEscalationKeywords: ["แอดมิน"],
    aiPolicyBlockedTopics: ["คืนเงิน"],
    aiAutoReplyConfidenceThreshold: 0.8,
    enableAiSuggest: true,
    enableHybridAutoDraft: true,
    aiProvider: "gemini",
    aiAgentGender: "FEMALE",
    timezone: "Asia/Bangkok",
    aiAgentName: "น้องไว",
    aiAgentPersona: null,
    aiMaxTurnsBeforeHandoff: 8,
    aiHandBackAfterMinutes: 30,
    aiDebounceSeconds: 4,
    aiEnabledTools: ["add_tag", "update_customer", "verify_slip", "search_knowledge", "close_conversation", "handoff"],
    aiHandoffMessage: "ขอส่งต่อให้เจ้าหน้าที่นะคะ",
    enableSlipAutoAcknowledge: true,
    ...options.settings
  });
  const customer = seed(prisma, "customer", { tenantId, displayName: `Customer ${name}` });
  const conversation = seed(prisma, "conversation", {
    tenantId,
    workspaceId,
    lineChannelId: `line-${name}`,
    customerId: customer.id,
    ...options.conversation
  });
  const inbound = seed(prisma, "message", {
    tenantId,
    conversationId: conversation.id,
    direction: "INBOUND",
    type: "TEXT",
    text: options.text ?? "ร้านเปิดกี่โมงคะ",
    sentAt: new Date(),
    createdAt: new Date()
  });
  return { tenantId, workspaceId, conversation, customer, inbound };
}

function job(fixture: TenantFixture) {
  return {
    tenantId: fixture.tenantId,
    conversationId: fixture.conversation.id as string,
    inboundMessageId: fixture.inbound.id as string
  };
}

function audits(world: World, action: AuditAction): Row[] {
  return world.prisma.auditLog.rows.filter((row) => row.action === action);
}

function conversationRow(world: World, fixture: TenantFixture): Row {
  return world.prisma.conversation.rows.find((row) => row.id === fixture.conversation.id) as Row;
}

const reply = (confidence: number, text: string): LlmToolResponse => ({
  text: `[CONFIDENCE: ${confidence}]\n${text}`,
  toolCalls: []
});
const call = (name: string, args: Record<string, unknown>): LlmToolResponse => ({
  text: null,
  toolCalls: [{ id: `${name}-1`, name, args }]
});

describe("Stage 11 AI agent flow (in-memory e2e)", () => {
  it("answers, records the run and counts the turn", async () => {
    const world = createWorld([reply(0.93, "ร้านเปิด 9 โมงค่ะ")]);
    const a = seedTenant(world.prisma, "a");

    const result = await world.orchestrator.run(job(a));

    expect(result).toEqual({ outcome: "replied" });
    expect(world.sent).toEqual([
      expect.objectContaining({ tenantId: a.tenantId, userId: "system", text: "ร้านเปิด 9 โมงค่ะ" })
    ]);
    const [run] = world.prisma.aiAgentRun.rows;
    expect(run).toEqual(
      expect.objectContaining({
        tenantId: a.tenantId,
        inboundMessageId: a.inbound.id,
        outcome: "REPLIED",
        confidence: 0.93,
        creditsUsed: 1,
        inputTokens: 100,
        outputTokens: 20,
        model: "fake-model"
      })
    );
    expect(typeof run.latencyMs).toBe("number");
    expect(conversationRow(world, a).aiTurnCount).toBe(1);
    expect(audits(world, AuditAction.AI_AUTO_REPLY_SENT)).toHaveLength(1);
    expect(world.prisma.usageCounter.rows[0].value).toBe(1);
    expect(world.realtime.publishTenantEvent).toHaveBeenCalledWith(
      a.tenantId,
      "conversation.updated",
      expect.objectContaining({ change: "ai_run", outcome: "replied" })
    );
  });

  it("does not reply twice when the webhook is retried for the same message", async () => {
    const world = createWorld([reply(0.95, "ตอบครั้งเดียว"), reply(0.95, "ตอบซ้ำ")]);
    const a = seedTenant(world.prisma, "a");

    const first = await world.orchestrator.run(job(a));
    const retry = await world.orchestrator.run(job(a));

    expect(first.outcome).toBe("replied");
    expect(retry).toEqual({ outcome: "skipped", reason: "duplicate" });
    expect(world.sent).toHaveLength(1);
    expect(world.prisma.aiAgentRun.rows).toHaveLength(1);
    expect(world.llm.calls).toBe(1);
  });

  it("never answers over a person: handler HUMAN skips the LLM and drafts for the agent", async () => {
    const world = createWorld([reply(0.99, "should not send")]);
    const a = seedTenant(world.prisma, "a", {
      conversation: { handler: "HUMAN", assignedToMemberId: "member-x" }
    });

    const result = await world.orchestrator.run(job(a));

    expect(result).toEqual({ outcome: "skipped", reason: "human_handler" });
    expect(world.llm.calls).toBe(0);
    expect(world.sent).toHaveLength(0);
    expect(world.hybrid.tryHybridDraft).toHaveBeenCalledWith(
      a.tenantId,
      a.conversation.id,
      a.inbound.id,
      "ร้านเปิดกี่โมงคะ"
    );
    expect(world.prisma.aiAgentRun.rows[0]).toEqual(
      expect.objectContaining({ outcome: "SKIPPED", errorCode: "human_handler" })
    );
  });

  it("keeps the AI quiet while paused", async () => {
    const world = createWorld();
    const a = seedTenant(world.prisma, "a", {
      conversation: { aiPausedUntil: new Date(Date.now() + 60_000) }
    });
    expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "paused" });
    expect(world.llm.calls).toBe(0);
  });

  it("answers the latest message once for a burst (debounced batch)", async () => {
    const world = createWorld([reply(0.9, "ตอบรวม")]);
    const a = seedTenant(world.prisma, "a", { text: "สวัสดีค่ะ" });
    const later = seed(world.prisma, "message", {
      tenantId: a.tenantId,
      conversationId: a.conversation.id,
      direction: "INBOUND",
      type: "TEXT",
      text: "ขอคุยกับแอดมินหน่อย",
      createdAt: new Date(Date.now() + 1000)
    });

    // The job still names the first message; the worker answers the batch.
    const result = await world.orchestrator.run(job(a));

    expect(result).toEqual({ outcome: "handed_off", reason: "keyword" });
    expect(world.prisma.aiAgentRun.rows[0].inboundMessageId).toBe(later.id);
    expect(world.llm.calls).toBe(0);
    expect(audits(world, AuditAction.AI_AUTO_REPLY_ESCALATED)).toHaveLength(1);
  });

  it("skips while another run holds the conversation lock", async () => {
    const world = createWorld();
    const a = seedTenant(world.prisma, "a");
    world.redis.store.set(`ai-agent:lock:${a.conversation.id}`, "someone-else");

    expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "locked" });
    expect(world.prisma.aiAgentRun.rows).toHaveLength(0);
  });

  describe("gates", () => {
    it("skips when auto-reply is disabled and triggers the hybrid draft", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a", { settings: { enableAiAutoReply: false } });
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "disabled" });
      expect(world.hybrid.tryHybridDraft).toHaveBeenCalled();
    });

    it("skips assigned conversations in WHEN_UNASSIGNED mode", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a", {
        settings: { aiAutoReplyMode: AiAutoReplyMode.WHEN_UNASSIGNED },
        conversation: { assignedToMemberId: "member-1" }
      });
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "mode_blocked" });
    });

    it("never answers for a suspended tenant and does not hand off", async () => {
      const world = createWorld([reply(0.99, "should not send")]);
      const a = seedTenant(world.prisma, "a");
      world.prisma.tenant.rows.forEach((row: Row) => {
        if (row.id === a.tenantId) row.isActive = false;
      });

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "tenant_suspended" });
      expect(world.llm.calls).toBe(0);
      expect(conversationRow(world, a)).toEqual(expect.objectContaining({ handler: "AI" }));
    });

    it("hands off with plan_limit when credits are used up", async () => {
      const world = createWorld([reply(0.99, "no")]);
      const a = seedTenant(world.prisma, "a", { credits: 5, used: 5 });

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "plan_limit" });
      expect(world.llm.calls).toBe(0);
      expect(audits(world, AuditAction.PLAN_LIMIT_EXCEEDED)).toHaveLength(1);
      expect(conversationRow(world, a)).toEqual(
        expect.objectContaining({ handler: "HUMAN", handoffReason: "plan_limit" })
      );
      expect(world.prisma.usageCounter.rows[0].value).toBe(5);
    });

    it("hands off after the configured number of AI turns", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a", {
        settings: { aiMaxTurnsBeforeHandoff: 2 },
        conversation: { aiTurnCount: 2 }
      });
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "max_turns" });
      expect(world.llm.calls).toBe(0);
      // No LLM call: the reserved credit goes back.
      expect(world.prisma.usageCounter.rows[0].value).toBe(0);
    });

    it("hands off on an escalation keyword without calling the LLM", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a", { text: "ขอคุยกับแอดมิน" });
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "keyword" });
      const message = world.prisma.message.rows.find((row) => row.id === a.inbound.id) as Row;
      expect((message.rawPayload as Row).omnichatMeta).toEqual(
        expect.objectContaining({ escalation: true, matchedKeywords: ["แอดมิน"], escalationReason: "keyword" })
      );
    });

    it("hands off on low confidence and keeps the draft for the agent", async () => {
      const world = createWorld([reply(0.4, "ไม่แน่ใจค่ะ")]);
      const a = seedTenant(world.prisma, "a");

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "low_confidence" });
      expect(world.prisma.aiSuggestion.rows[0]).toEqual(
        expect.objectContaining({ suggestionText: "ไม่แน่ใจค่ะ", confidence: 0.4, status: "shown" })
      );
      expect(world.sent.map((item) => item.text)).toEqual(["ขอส่งต่อให้เจ้าหน้าที่นะคะ"]);
      expect(world.prisma.usageCounter.rows[0].value).toBe(1);
    });

    it("hands off when the reply hits a blocked policy topic", async () => {
      const world = createWorld([reply(0.95, "คืนเงินได้ภายใน 7 วันค่ะ")]);
      const a = seedTenant(world.prisma, "a");
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "policy" });
      expect(audits(world, AuditAction.AI_POLICY_BLOCKED)).toHaveLength(1);
    });

    it("marks the run FAILED and hands off when the LLM fails", async () => {
      const world = createWorld([new Error("boom")]);
      const a = seedTenant(world.prisma, "a");
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "failed", reason: "llm_failed" });
      expect(world.prisma.aiAgentRun.rows[0]).toEqual(
        expect.objectContaining({ outcome: "FAILED", errorCode: "AI_GENERATION_FAILED" })
      );
      expect(conversationRow(world, a).handoffReason).toBe("ai_error");
    });

    it("hands off when the LINE send fails, without messaging the customer again", async () => {
      const world = createWorld([reply(0.95, "ตอบ")]);
      world.lineReply.replyText.mockRejectedValueOnce(new Error("LINE 500"));
      const a = seedTenant(world.prisma, "a");
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "failed", reason: "send_failed" });
      expect(world.lineReply.replyText).toHaveBeenCalledTimes(1);
      expect(conversationRow(world, a).handler).toBe("HUMAN");
    });
  });

  describe("handoff", () => {
    it("assigns the least busy ONLINE agent of the same workspace and notifies", async () => {
      const world = createWorld([
        call("handoff", { reason: "customer_request", summary: "ลูกค้าต้องการเปลี่ยนที่อยู่จัดส่ง ออเดอร์ #12" })
      ]);
      const a = seedTenant(world.prisma, "a");
      const busy = seed(world.prisma, "workspaceMember", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, role: "AGENT", availability: "ONLINE"
      });
      const free = seed(world.prisma, "workspaceMember", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, role: "AGENT", availability: "ONLINE"
      });
      seed(world.prisma, "workspaceMember", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, role: "AGENT", availability: "AWAY"
      });
      seed(world.prisma, "workspaceMember", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, role: "QC", availability: "ONLINE"
      });
      seed(world.prisma, "conversation", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, assignedToMemberId: busy.id, status: "OPEN"
      });

      const result = await world.orchestrator.run(job(a));

      expect(result).toEqual({ outcome: "handed_off", reason: "customer_request" });
      expect(conversationRow(world, a)).toEqual(
        expect.objectContaining({
          handler: "HUMAN",
          handoffReason: "customer_request",
          handoffSummary: "ลูกค้าต้องการเปลี่ยนที่อยู่จัดส่ง ออเดอร์ #12",
          assignedToMemberId: free.id,
          priority: "HIGH"
        })
      );
      expect(audits(world, AuditAction.AI_HANDOFF_TO_HUMAN)[0].metadata).toEqual(
        expect.objectContaining({ reason: "customer_request", autoAssigned: true, triggeredBy: "ai_tool" })
      );
      expect(audits(world, AuditAction.CONVERSATION_ASSIGNED)).toHaveLength(1);
      expect(world.sent.map((item) => item.text)).toEqual(["ขอส่งต่อให้เจ้าหน้าที่นะคะ"]);
      expect(world.realtime.publishTenantEvent).toHaveBeenCalledWith(
        a.tenantId,
        "conversation.updated",
        expect.objectContaining({ change: "handoff", assignedToMemberId: free.id })
      );
      const tag = world.prisma.conversationTag.rows.find((row) => row.name === "ai-escalated");
      expect(tag).toBeDefined();
      expect(world.prisma.aiAgentRun.rows[0].outcome).toBe("HANDED_OFF");
    });

    it("leaves the chat unassigned when nobody is ONLINE and always writes a summary", async () => {
      const world = createWorld([reply(0.2, "ไม่รู้")]);
      const a = seedTenant(world.prisma, "a");
      await world.orchestrator.run(job(a));
      const conversation = conversationRow(world, a);
      expect(conversation.assignedToMemberId).toBeNull();
      expect(conversation.handoffSummary).toContain("AI ไม่มั่นใจในคำตอบ");
      expect(conversation.handoffSummary).toContain("ร้านเปิดกี่โมงคะ");
    });

    it("rejects a handoff call without a summary and hands off as tool_failure", async () => {
      const world = createWorld([call("handoff", { reason: "customer_request" })]);
      const a = seedTenant(world.prisma, "a");
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "tool_failure" });
      expect(audits(world, AuditAction.AI_TOOL_FAILED)[0].metadata).toEqual(
        expect.objectContaining({ tool: "handoff", errorCode: "invalid_arguments" })
      );
    });
  });

  describe("tools", () => {
    it("tenant isolation: ids from the LLM are rejected and tenant B data is never touched", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a");
      const b = seedTenant(world.prisma, "b");
      seed(world.prisma, "conversationTag", { tenantId: b.tenantId, name: "VIP-B" });
      seed(world.prisma, "workspaceMember", {
        tenantId: b.tenantId, workspaceId: a.workspaceId, role: "AGENT", availability: "ONLINE"
      });
      world.llm.generateWithTools = jest
        .fn()
        .mockResolvedValueOnce(call("add_tag", { tagName: "VIP-B" }))
        .mockResolvedValueOnce(
          call("update_customer", {
            phone: "0811111111",
            tenantId: b.tenantId,
            customerId: b.customer.id
          })
        );

      const result = await world.orchestrator.run(job(a));

      // Tag lookup is scoped to tenant A, so B's tag does not exist for it.
      const failures = audits(world, AuditAction.AI_TOOL_FAILED).map((row) => row.metadata as Row);
      expect(failures[0]).toEqual(expect.objectContaining({ tool: "add_tag", errorCode: "tag_not_found" }));
      // Extra id arguments fail validation: the agent stops and hands off.
      expect(failures[1]).toEqual(expect.objectContaining({ tool: "update_customer", errorCode: "invalid_arguments" }));
      expect(result).toEqual({ outcome: "handed_off", reason: "tool_failure" });

      expect(world.prisma.conversationTagLink.rows).toEqual(
        expect.not.arrayContaining([expect.objectContaining({ tenantId: b.tenantId })])
      );
      const customerB = world.prisma.customer.rows.find((row) => row.id === b.customer.id) as Row;
      expect(customerB.phone).toBeNull();
      // Auto-assign never picks a member of another tenant.
      expect(conversationRow(world, a).assignedToMemberId).toBeNull();
      expect(world.prisma.auditLog.rows.every((row) => row.tenantId === a.tenantId)).toBe(true);
    });

    it("add_tag links an existing tenant tag and audits CONVERSATION_TAG_ADDED as the AI", async () => {
      const world = createWorld([call("add_tag", { tagName: "สนใจโปร" }), reply(0.9, "ได้เลยค่ะ")]);
      const a = seedTenant(world.prisma, "a");
      const tag = seed(world.prisma, "conversationTag", { tenantId: a.tenantId, name: "สนใจโปร" });

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "replied" });
      expect(world.prisma.conversationTagLink.rows).toEqual([
        expect.objectContaining({ tenantId: a.tenantId, conversationId: a.conversation.id, tagId: tag.id })
      ]);
      const [log] = audits(world, AuditAction.CONVERSATION_TAG_ADDED);
      expect(log).toEqual(expect.objectContaining({ userId: null }));
      expect(log.metadata).toEqual(expect.objectContaining({ actor: "ai", tagName: "สนใจโปร" }));
      expect(world.prisma.aiAgentRun.rows[0].toolCalls).toEqual([
        expect.objectContaining({ name: "add_tag", ok: true })
      ]);
    });

    it("add_tag refuses tools the tenant switched off", async () => {
      const world = createWorld([call("add_tag", { tagName: "x" }), reply(0.9, "ok")]);
      const a = seedTenant(world.prisma, "a", { settings: { aiEnabledTools: ["handoff", "search_knowledge"] } });
      // add_tag is not offered, and a call to it anyway is refused.
      await world.orchestrator.run(job(a));
      expect(audits(world, AuditAction.AI_TOOL_FAILED)[0].metadata).toEqual(
        expect.objectContaining({ tool: "add_tag", errorCode: "tool_not_enabled" })
      );
    });

    it("update_customer writes new facts but not fields staff edited in the last 24h", async () => {
      const world = createWorld([
        call("update_customer", {
          phone: "0899999999",
          email: "new@example.com",
          attributes: [{ key: "size", value: "M" }]
        }),
        reply(0.9, "บันทึกแล้วค่ะ")
      ]);
      const a = seedTenant(world.prisma, "a");
      seed(world.prisma, "auditLog", {
        tenantId: a.tenantId,
        userId: "staff-1",
        action: AuditAction.CUSTOMER_UPDATED,
        targetType: "Customer",
        targetId: a.customer.id,
        metadata: { fields: ["phone"] },
        createdAt: new Date(Date.now() - 60 * 60 * 1000)
      });

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "replied" });
      const customer = world.prisma.customer.rows.find((row) => row.id === a.customer.id) as Row;
      expect(customer.phone).toBeNull();
      expect(customer.email).toBe("new@example.com");
      expect(customer.attributes).toEqual({ size: "M" });
      const aiLog = audits(world, AuditAction.CUSTOMER_UPDATED).find((row) => row.userId === null) as Row;
      expect(aiLog.metadata).toEqual(
        expect.objectContaining({ fields: ["email", "attributes.size"], skippedFields: ["phone"], actor: "ai" })
      );
    });

    it("close_conversation needs the customer's own confirmation", async () => {
      const world = createWorld([
        call("close_conversation", { customerConfirmation: "เรียบร้อยแล้ว" }),
        reply(0.9, "ขอบคุณค่ะ")
      ]);
      const a = seedTenant(world.prisma, "a", { text: "ร้านเปิดกี่โมงคะ" });
      await world.orchestrator.run(job(a));
      expect(conversationRow(world, a).status).toBe("OPEN");
      expect(audits(world, AuditAction.AI_TOOL_FAILED)[0].metadata).toEqual(
        expect.objectContaining({ errorCode: "customer_has_not_confirmed" })
      );

      const world2 = createWorld([
        call("close_conversation", { customerConfirmation: "ได้รับของแล้ว ขอบคุณ" }),
        reply(0.9, "ยินดีค่ะ")
      ]);
      const b = seedTenant(world2.prisma, "b", { text: "ได้รับของแล้ว ขอบคุณค่ะ" });
      await world2.orchestrator.run(job(b));
      expect(conversationRow(world2, b).status).toBe("RESOLVED");
      expect(audits(world2, AuditAction.CONVERSATION_STATUS_CHANGED)[0].metadata).toEqual(
        expect.objectContaining({ status: "RESOLVED", actor: "ai" })
      );
    });

    it("verify_slip reads the latest slip and audits AI_TOOL_EXECUTED; it is off without slip auto-acknowledge", async () => {
      const world = createWorld([call("verify_slip", {}), reply(0.9, "ได้รับยอดแล้วค่ะ")]);
      const a = seedTenant(world.prisma, "a");
      seed(world.prisma, "slipVerification", {
        tenantId: a.tenantId,
        conversationId: a.conversation.id,
        verifyStatus: "VERIFIED",
        bankName: "KBANK",
        amount: 500,
        transferDate: null
      });
      await world.orchestrator.run(job(a));
      expect(audits(world, AuditAction.AI_TOOL_EXECUTED)[0].metadata).toEqual(
        expect.objectContaining({
          tool: "verify_slip",
          result: expect.objectContaining({ verifyStatus: "VERIFIED", amount: 500 })
        })
      );

      const off = createWorld([call("verify_slip", {}), reply(0.9, "ok")]);
      const b = seedTenant(off.prisma, "b", { settings: { enableSlipAutoAcknowledge: false } });
      await off.orchestrator.run(job(b));
      expect(audits(off, AuditAction.AI_TOOL_FAILED)[0].metadata).toEqual(
        expect.objectContaining({ errorCode: "slip_verification_disabled" })
      );
    });

    it("verify_slip asks the slip service to read the newest image when no slip exists yet", async () => {
      const world = createWorld([call("verify_slip", {}), reply(0.9, "ok")]);
      const a = seedTenant(world.prisma, "a");
      seed(world.prisma, "message", {
        tenantId: a.tenantId,
        conversationId: a.conversation.id,
        direction: "INBOUND",
        type: "IMAGE",
        externalMessageId: "line-img-1",
        createdAt: new Date(Date.now() - 1000)
      });
      await world.orchestrator.run(job(a));
      expect(world.slip.processImageAsync).toHaveBeenCalledWith(a.tenantId, a.conversation.id, "line-img-1");
      expect(audits(world, AuditAction.AI_TOOL_FAILED)[0].metadata).toEqual(
        expect.objectContaining({ errorCode: "slip_not_detected" })
      );
    });

    it("search_knowledge stays inside the tenant and is not audited", async () => {
      const world = createWorld([call("search_knowledge", { query: "เวลาเปิดร้าน" }), reply(0.9, "9 โมงค่ะ")]);
      const a = seedTenant(world.prisma, "a");
      await world.orchestrator.run(job(a));
      expect(world.knowledge.buildKnowledgeContextWithCitations).toHaveBeenCalledWith(
        a.tenantId,
        "เวลาเปิดร้าน",
        "line-a"
      );
      expect(audits(world, AuditAction.AI_TOOL_EXECUTED)).toHaveLength(0);
    });

    it("stops after 3 tool rounds and makes the model answer in text", async () => {
      const world = createWorld([
        call("search_knowledge", { query: "a1" }),
        call("search_knowledge", { query: "a2" }),
        call("search_knowledge", { query: "a3" }),
        reply(0.9, "สรุปค่ะ")
      ]);
      const a = seedTenant(world.prisma, "a");
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "replied" });
      const lastCall = (world.llm.generateWithTools as jest.Mock).mock.calls[3][0];
      expect(lastCall.toolChoice).toBe("none");
      expect(lastCall.tools.length).toBeGreaterThan(0);
      expect(lastCall.previousRounds).toHaveLength(3);
    });
  });

  describe("takeover and handback", () => {
    it("takeover assigns the actor; handback resets turns and unassigns", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a", { conversation: { aiTurnCount: 5 } });
      const member = seed(world.prisma, "workspaceMember", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, userId: "user-1", role: "AGENT"
      });

      await world.handoff.takeover(a.tenantId, "user-1", a.conversation.id as string);
      expect(conversationRow(world, a)).toEqual(
        expect.objectContaining({ handler: "HUMAN", assignedToMemberId: member.id })
      );
      expect(audits(world, AuditAction.CONVERSATION_TAKEN_OVER)[0]).toEqual(
        expect.objectContaining({ userId: "user-1" })
      );

      await world.handoff.handback(a.tenantId, "user-1", a.conversation.id as string);
      expect(conversationRow(world, a)).toEqual(
        expect.objectContaining({ handler: "AI", aiTurnCount: 0, assignedToMemberId: null, handoffReason: null })
      );
      expect(audits(world, AuditAction.AI_HANDBACK_TO_AI)[0].metadata).toEqual(
        expect.objectContaining({ trigger: "button", previousHandler: "HUMAN" })
      );
    });

    it("takeover/handback of another tenant's conversation is not found", async () => {
      const world = createWorld();
      const a = seedTenant(world.prisma, "a");
      const b = seedTenant(world.prisma, "b");
      await expect(world.handoff.takeover(a.tenantId, "user-1", b.conversation.id as string)).rejects.toThrow(
        "Conversation not found"
      );
      await expect(world.handoff.handback(a.tenantId, "user-1", b.conversation.id as string)).rejects.toThrow(
        "Conversation not found"
      );
      expect(conversationRow(world, b).handler).toBe("AI");
    });

    it("hands unpicked handoffs back to the AI after aiHandBackAfterMinutes, except plan_limit", async () => {
      const world = createWorld();
      const old = new Date(Date.now() - 31 * 60 * 1000);
      const a = seedTenant(world.prisma, "a", {
        conversation: { handler: "HUMAN", handoffReason: "low_confidence", handlerChangedAt: old }
      });
      const limit = seed(world.prisma, "conversation", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, handler: "HUMAN", handoffReason: "plan_limit", handlerChangedAt: old
      });
      const picked = seed(world.prisma, "conversation", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, handler: "HUMAN", handoffReason: "keyword",
        handlerChangedAt: old, assignedToMemberId: "member-1"
      });
      const fresh = seed(world.prisma, "conversation", {
        tenantId: a.tenantId, workspaceId: a.workspaceId, handler: "HUMAN", handoffReason: "keyword",
        handlerChangedAt: new Date()
      });

      expect(await world.handoff.handBackStaleConversations()).toBe(1);
      expect(conversationRow(world, a).handler).toBe("AI");
      const byId = (id: unknown) => world.prisma.conversation.rows.find((row) => row.id === id) as Row;
      expect(byId(limit.id).handler).toBe("HUMAN");
      expect(byId(picked.id).handler).toBe("HUMAN");
      expect(byId(fresh.id).handler).toBe("HUMAN");
      expect(audits(world, AuditAction.AI_HANDBACK_TO_AI)[0]).toEqual(
        expect.objectContaining({ userId: null, metadata: expect.objectContaining({ trigger: "timeout" }) })
      );
    });
  });

  describe("media (B2)", () => {
    function seedMedia(world: World, fixture: TenantFixture, type: string, externalMessageId: string, offsetMs = 1) {
      return seed(world.prisma, "message", {
        tenantId: fixture.tenantId,
        conversationId: fixture.conversation.id,
        direction: "INBOUND",
        type,
        text: null,
        externalMessageId,
        sentAt: new Date(),
        createdAt: new Date(Date.now() + offsetMs)
      });
    }

    function promptInput(world: World) {
      return (world.generator.generate as jest.Mock).mock.calls[0]?.[0];
    }

    it("stays quiet for a sticker on its own", async () => {
      const world = createWorld([reply(0.99, "should not send")]);
      const a = seedTenant(world.prisma, "a", { text: "" });
      seedMedia(world, a, "STICKER", "stk-1");

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "sticker_only" });
      expect(world.llm.calls).toBe(0);
      expect(world.sent).toHaveLength(0);
    });

    it("answers text sent with a sticker and tells the model about the sticker", async () => {
      const world = createWorld([reply(0.95, "เปิด 9 โมงค่ะ")]);
      const a = seedTenant(world.prisma, "a");
      seedMedia(world, a, "STICKER", "stk-1");

      expect(await world.orchestrator.run(job(a))).toEqual(expect.objectContaining({ outcome: "replied" }));
      expect(promptInput(world).mediaNotes).toEqual(["ลูกค้าส่งสติกเกอร์ ไม่ต้องตอบเรื่องสติกเกอร์"]);
      expect(world.media.readImage).not.toHaveBeenCalled();
    });

    it("hands voice, video and files to a person with a summary", async () => {
      const world = createWorld([reply(0.99, "no")]);
      const a = seedTenant(world.prisma, "a", { text: "ฟังอันนี้หน่อย" });
      seedMedia(world, a, "AUDIO", "aud-1");
      seedMedia(world, a, "VIDEO", "vid-1", 2);

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "media" });
      expect(world.llm.calls).toBe(0);
      const row = conversationRow(world, a);
      expect(row).toEqual(expect.objectContaining({ handler: "HUMAN", handoffReason: "media" }));
      expect(row.handoffSummary).toContain("ข้อความเสียง และวิดีโอ");
      expect(row.handoffSummary).toContain("ฟังอันนี้หน่อย");
    });

    it("describes an image for the reply and charges one extra credit", async () => {
      const world = createWorld([reply(0.92, "มีไซซ์ M ค่ะ")]);
      const a = seedTenant(world.prisma, "a", { text: "ตัวนี้มีไซซ์ไหม" });
      seedMedia(world, a, "IMAGE", "img-1");

      expect(await world.orchestrator.run(job(a))).toEqual(expect.objectContaining({ outcome: "replied" }));
      expect(world.media.readImage).toHaveBeenCalledWith(a.tenantId, a.conversation.id, "img-1");
      expect(promptInput(world).mediaNotes).toEqual(["ลูกค้าส่งรูป: รูปเสื้อสีแดง ไซซ์ M"]);
      expect(world.prisma.aiAgentRun.rows[0].creditsUsed).toBe(2);
      expect(world.prisma.usageCounter.rows[0].value).toBe(2);
    });

    it("answers an image sent without text", async () => {
      const world = createWorld([reply(0.9, "สวยมากค่ะ มีสีแดงไซซ์ M ค่ะ")]);
      const a = seedTenant(world.prisma, "a", { text: "" });
      seedMedia(world, a, "IMAGE", "img-1");

      expect(await world.orchestrator.run(job(a))).toEqual(expect.objectContaining({ outcome: "replied" }));
      expect(world.sent).toHaveLength(1);
    });

    it("leaves a known slip to the slip pipeline without reading it", async () => {
      const world = createWorld([reply(0.99, "no")]);
      const a = seedTenant(world.prisma, "a", { text: "" });
      seedMedia(world, a, "IMAGE", "slip-1");
      world.media.isKnownSlip.mockResolvedValue(true);

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "slip_handled" });
      expect(world.media.readImage).not.toHaveBeenCalled();
      expect(world.llm.calls).toBe(0);
      expect(world.prisma.usageCounter.rows[0].value).toBe(0);
    });

    it("skips when vision says the image is a slip, but still answers text that came with it", async () => {
      const world = createWorld([reply(0.95, "รับทราบค่ะ ระบบกำลังตรวจสลิปให้ค่ะ")]);
      const a = seedTenant(world.prisma, "a", { text: "" });
      seedMedia(world, a, "IMAGE", "slip-1");
      world.media.readImage.mockResolvedValue({ kind: "slip" });
      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "skipped", reason: "slip_handled" });

      const second = createWorld([reply(0.95, "รับทราบค่ะ ระบบกำลังตรวจสลิปให้ค่ะ")]);
      const b = seedTenant(second.prisma, "b", { text: "โอนแล้วนะคะ" });
      seedMedia(second, b, "IMAGE", "slip-2");
      second.media.readImage.mockResolvedValue({ kind: "slip" });
      expect(await second.orchestrator.run(job(b))).toEqual(expect.objectContaining({ outcome: "replied" }));
      expect(promptInput(second).mediaNotes).toEqual([
        "ลูกค้าส่งสลิปโอนเงินด้วย ระบบตรวจสลิปจะตรวจให้ ห้ามยืนยันยอดเงินหรือสถานะการชำระเงินเอง"
      ]);
    });

    it("hands off when the image cannot be read", async () => {
      const world = createWorld([reply(0.99, "no")]);
      const a = seedTenant(world.prisma, "a", { text: "ดูรูปนี้หน่อย" });
      seedMedia(world, a, "IMAGE", "img-1");
      world.media.readImage.mockRejectedValue(new Error("LINE content download failed: 404"));

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "media" });
      expect(world.llm.calls).toBe(0);
      expect(conversationRow(world, a).handoffSummary).toContain("AI เปิดหรืออ่านรูปไม่ได้");
      expect(world.prisma.usageCounter.rows[0].value).toBe(0);
    });

    it("hands off with plan_limit when there is no credit left for the image", async () => {
      const world = createWorld([reply(0.99, "no")]);
      const a = seedTenant(world.prisma, "a", { credits: 1, used: 0, text: "ตัวนี้ราคาเท่าไหร่" });
      seedMedia(world, a, "IMAGE", "img-1");

      expect(await world.orchestrator.run(job(a))).toEqual({ outcome: "handed_off", reason: "plan_limit" });
      expect(world.media.readImage).not.toHaveBeenCalled();
      expect(audits(world, AuditAction.PLAN_LIMIT_EXCEEDED)[0].metadata).toEqual(
        expect.objectContaining({ triggeredBy: "ai_agent_vision" })
      );
      expect(world.prisma.usageCounter.rows[0].value).toBe(0);
    });

    it("reads at most the two newest images of a burst", async () => {
      const world = createWorld([reply(0.9, "ค่ะ")]);
      const a = seedTenant(world.prisma, "a", { text: "แบบไหนดี" });
      seedMedia(world, a, "IMAGE", "img-1", 1);
      seedMedia(world, a, "IMAGE", "img-2", 2);
      seedMedia(world, a, "IMAGE", "img-3", 3);

      await world.orchestrator.run(job(a));
      expect(world.media.readImage.mock.calls.map((call) => call[2])).toEqual(["img-2", "img-3"]);
    });
  });
});
