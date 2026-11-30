import { NotFoundException } from "@nestjs/common";
import { AuditAction } from "@prisma/client";
import { AiQaService } from "./ai/ai-qa.service";
import { CustomersService } from "./customers/customers.service";
import { PrismaService } from "./prisma/prisma.service";
import { ReportingService } from "./reporting/reporting.service";
import { UsersService } from "./users/users.service";

/** Service-level tests for the Stage 11 endpoints outside the AI module. */

describe("UsersService.updateAvailability", () => {
  const ctx = { sub: "user-1", tenantId: "t-1", workspaceId: "ws-1" };

  function create(member: object | null) {
    const prisma = {
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue(member),
        update: jest.fn().mockImplementation(({ data }: { data: object }) =>
          Promise.resolve({ id: "m-1", ...data })
        )
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) }
    };
    return { prisma, service: new UsersService(prisma as unknown as PrismaService) };
  }

  it("changes the caller's own membership in the token's tenant and audits it", async () => {
    const { prisma, service } = create({ id: "m-1", availability: "OFFLINE", availabilityChangedAt: null });
    const result = await service.updateAvailability(ctx, "ONLINE");

    expect(prisma.workspaceMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", tenantId: "t-1", workspaceId: "ws-1", isActive: true }
      })
    );
    expect(result).toEqual({ memberId: "m-1", availability: "ONLINE", availabilityChangedAt: expect.any(Date) });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: "t-1",
        userId: "user-1",
        action: AuditAction.MEMBER_AVAILABILITY_CHANGED,
        metadata: { previous: "OFFLINE", availability: "ONLINE" }
      })
    });
  });

  it("is a no-op when nothing changes and 404s without membership", async () => {
    const same = create({ id: "m-1", availability: "AWAY", availabilityChangedAt: null });
    await same.service.updateAvailability(ctx, "AWAY");
    expect(same.prisma.workspaceMember.update).not.toHaveBeenCalled();
    expect(same.prisma.auditLog.create).not.toHaveBeenCalled();

    await expect(create(null).service.updateAvailability(ctx, "ONLINE")).rejects.toThrow(NotFoundException);
  });

  it("reads back the caller's stored availability in the token's workspace", async () => {
    const changedAt = new Date("2026-11-30T03:00:00.000Z");
    const { prisma, service } = create({ id: "m-1", availability: "ONLINE", availabilityChangedAt: changedAt });

    await expect(service.getAvailability(ctx)).resolves.toEqual({
      memberId: "m-1",
      availability: "ONLINE",
      availabilityChangedAt: changedAt
    });
    expect(prisma.workspaceMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", tenantId: "t-1", workspaceId: "ws-1", isActive: true } })
    );
    await expect(create(null).service.getAvailability(ctx)).rejects.toThrow(NotFoundException);
  });
});

describe("CustomersService list and attribute edits", () => {
  function create() {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "c-1",
            displayName: "Som",
            avatarUrl: null,
            phone: "081",
            email: null,
            attributes: null,
            notes: null,
            createdAt: new Date("2026-11-01"),
            updatedAt: new Date("2026-11-02"),
            _count: { conversations: 2 },
            conversations: [{ lastMessageAt: new Date("2026-11-03T04:00:00.000Z"), handler: "HUMAN" }]
          },
          {
            id: "c-2",
            displayName: null,
            avatarUrl: null,
            phone: null,
            email: null,
            attributes: null,
            notes: null,
            createdAt: new Date("2026-11-01"),
            updatedAt: new Date("2026-11-01"),
            _count: { conversations: 0 },
            conversations: []
          }
        ]),
        count: jest.fn().mockResolvedValue(21),
        findFirst: jest.fn().mockResolvedValue({ id: "c-1", tenantId: "t-1", attributes: { size: "S", old: "x" } }),
        update: jest.fn().mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: "c-1", ...data }))
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) }
    };
    return { prisma, service: new CustomersService(prisma as unknown as PrismaService) };
  }

  it("lists tenant customers with search and page meta", async () => {
    const { prisma, service } = create();
    const result = await service.list("t-1", { search: "som", page: 2, limit: 10 });
    const args = prisma.customer.findMany.mock.calls[0][0];
    expect(args.where.tenantId).toBe("t-1");
    expect(args.where.deletedAt).toBeNull();
    expect(args.where.OR).toHaveLength(3);
    expect(args.skip).toBe(10);
    expect(result.meta).toEqual({ page: 2, limit: 10, total: 21 });
    expect(result.data[0]).toEqual(expect.objectContaining({ id: "c-1", display_name: "Som", attributes: {} }));
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        conversation_count: 2,
        last_message_at: new Date("2026-11-03T04:00:00.000Z"),
        handler: "HUMAN"
      })
    );
    expect(result.data[1]).toEqual(
      expect.objectContaining({ conversation_count: 0, last_message_at: null, handler: null })
    );
    expect(args.select._count).toEqual({ select: { conversations: { where: { tenantId: "t-1", deletedAt: null } } } });
    expect(args.select.conversations.where).toEqual({ tenantId: "t-1", deletedAt: null });

    await service.list("t-1", {});
    expect(prisma.customer.findMany.mock.calls[1][0].where.OR).toBeUndefined();
  });

  it("merges attribute edits, removes null keys and logs each field", async () => {
    const { prisma, service } = create();
    await service.update("t-1", "user-1", "c-1", { attributes: { size: "M", old: null }, notes: "VIP" });
    expect(prisma.customer.update).toHaveBeenCalledWith({
      where: { id: "c-1" },
      data: { notes: "VIP", attributes: { size: "M" } }
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: AuditAction.CUSTOMER_UPDATED,
        metadata: { fields: ["notes", "attributes.size", "attributes.old"] }
      })
    });
  });
});

describe("ReportingService.getAiAgentReport", () => {
  it("summarises runs, AI-only conversations, handoff reasons and latency", async () => {
    const prisma = {
      aiAgentRun: {
        findMany: jest.fn().mockResolvedValue([
          { conversationId: "c-1", outcome: "REPLIED", latencyMs: 1000, creditsUsed: 1, createdAt: new Date("2026-11-02T03:00:00.000Z") },
          { conversationId: "c-1", outcome: "REPLIED", latencyMs: 3000, creditsUsed: 1, createdAt: new Date("2026-11-02T05:00:00.000Z") },
          { conversationId: "c-2", outcome: "HANDED_OFF", latencyMs: 2000, creditsUsed: 1, createdAt: new Date("2026-11-02T06:00:00.000Z") },
          { conversationId: "c-3", outcome: "SKIPPED", latencyMs: 5, creditsUsed: 0, createdAt: new Date("2026-11-03T01:00:00.000Z") },
          { conversationId: "c-4", outcome: null, latencyMs: null, creditsUsed: 0, createdAt: new Date("2026-11-03T02:00:00.000Z") }
        ])
      },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([
          { metadata: { reason: "low_confidence", summary: "AI ไม่มั่นใจ" } },
          { metadata: { reason: "keyword", summary: "" } },
          { metadata: null }
        ])
      }
    };
    const service = new ReportingService(prisma as unknown as PrismaService, {} as AiQaService);

    const report = await service.getAiAgentReport("t-1", "2026-11-01", "2026-11-29");

    expect(prisma.aiAgentRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ tenantId: "t-1" }) })
    );
    expect(report.runs).toEqual({
      total: 5,
      byOutcome: { REPLIED: 2, HANDED_OFF: 1, SKIPPED: 1, FAILED: 1 }
    });
    expect(report.conversations).toEqual({ withAi: 3, handledByAiOnly: 2, handedOff: 1, resolutionRate: 0.6667 });
    expect(report.handoffs).toEqual({
      total: 3,
      byReason: { low_confidence: 1, keyword: 1, unknown: 1 },
      withSummaryRate: 0.3333
    });
    expect(report.latencyMs).toEqual({ p50: 1000, p95: 3000 });
    expect(report.creditsUsed).toBe(3);
    expect(report.daily.find((day) => day.date === "2026-11-02")).toEqual({ date: "2026-11-02", aiOnly: 1, handedOff: 1 });
    expect(report.daily.find((day) => day.date === "2026-11-03")).toEqual({ date: "2026-11-03", aiOnly: 1, handedOff: 0 });
    expect(report.daily.find((day) => day.date === "2026-11-10")).toEqual({ date: "2026-11-10", aiOnly: 0, handedOff: 0 });
    expect(report.daily[0].date).toBe("2026-11-01");
  });

  it("returns zeros for an empty period", async () => {
    const prisma = {
      aiAgentRun: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) }
    };
    const service = new ReportingService(prisma as unknown as PrismaService, {} as AiQaService);
    const report = await service.getAiAgentReport("t-1");
    expect(report.conversations.resolutionRate).toBe(0);
    expect(report.handoffs.withSummaryRate).toBe(0);
    expect(report.latencyMs).toEqual({ p50: null, p95: null });
    expect(report.daily.length).toBeGreaterThan(0);
    expect(report.daily.every((day) => day.aiOnly === 0 && day.handedOff === 0)).toBe(true);
  });
});
