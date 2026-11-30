import { BadRequestException, NotFoundException } from "@nestjs/common";
import { AuditAction, MessageDirection } from "@prisma/client";
import * as tenantGuard from "../auth/guards/tenant.guard";
import { PrismaService } from "../prisma/prisma.service";
import { ReportingService } from "../reporting/reporting.service";
import { AiMonitorService } from "./ai-monitor.service";
import { PlatformConsoleService } from "./platform-console.service";

const NOW = new Date("2026-11-30T05:00:00.000Z");

function createPrisma() {
  const prisma = {
    tenant: {
      count: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn()
    },
    message: { count: jest.fn(), groupBy: jest.fn() },
    conversation: { count: jest.fn() },
    planLimit: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    workspaceMember: { findMany: jest.fn() },
    lineChannel: { findMany: jest.fn() },
    workspace: { count: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((operations: Array<Promise<unknown>>) => Promise.all(operations))
  };
  return prisma;
}

function createService(prisma = createPrisma()) {
  const aiMonitor = {
    getStats: jest.fn().mockResolvedValue({
      creditsConsumedMonth: 812,
      totalCalls24h: 40,
      successRate: 0.95,
      byProvider: [{ provider: "gemini", providerLabel: "Gemini", count: 40, avgLatencyMs: 900 }]
    }),
    getTenantUsage: jest.fn().mockResolvedValue({ used: 120, limit: 500 })
  };
  const reporting = {
    getAiAgentReport: jest.fn().mockResolvedValue({
      conversations: { withAi: 30, resolutionRate: 0.7 },
      handoffs: { total: 9 }
    })
  };
  const service = new PlatformConsoleService(
    prisma as unknown as PrismaService,
    aiMonitor as unknown as AiMonitorService,
    reporting as unknown as ReportingService
  );
  return { prisma, aiMonitor, reporting, service };
}

const plan = {
  id: "plan-row-1",
  planId: "pro",
  maxWorkspaces: 3,
  maxAgents: 10,
  maxAiCreditsPerMonth: 5000,
  maxIntegrations: 2,
  createdAt: NOW,
  updatedAt: NOW
};

describe("PlatformConsoleService", () => {
  describe("getOverview", () => {
    it("counts tenants, messages and AI use, and ranks the busiest tenants", async () => {
      const { prisma, service } = createService();
      prisma.tenant.count.mockResolvedValueOnce(8).mockResolvedValueOnce(2);
      prisma.message.count.mockResolvedValue(15400);
      prisma.message.groupBy.mockResolvedValue([
        { tenantId: "t-1", _count: { _all: 900 } },
        { tenantId: "t-gone", _count: { _all: 50 } }
      ]);
      prisma.tenant.findMany.mockResolvedValue([{ id: "t-1", name: "ร้านขนม", planId: "pro", isActive: true }]);

      const overview = await service.getOverview(NOW);

      expect(overview.tenants).toEqual({ active: 8, suspended: 2, total: 10 });
      expect(overview.messages30d).toBe(15400);
      expect(overview.ai).toEqual(expect.objectContaining({ creditsConsumedMonth: 812, calls24h: 40, successRate: 0.95 }));
      expect(overview.topTenants).toEqual([
        { id: "t-1", name: "ร้านขนม", planId: "pro", isActive: true, messages30d: 900 }
      ]);
      const since = prisma.message.count.mock.calls[0][0].where.createdAt.gte as Date;
      expect(since.toISOString()).toBe("2026-10-31T05:00:00.000Z");
      expect(prisma.message.groupBy).toHaveBeenCalledWith(expect.objectContaining({ by: ["tenantId"], take: 10 }));
    });
  });

  describe("getTenantDetail", () => {
    it("returns tenant, limits, usage, 30-day activity, members and channels", async () => {
      const { prisma, aiMonitor, reporting, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue({
        id: "t-1",
        name: "ร้านขนม",
        slug: "shop",
        planId: "pro",
        isActive: true,
        trialEndsAt: null,
        createdAt: NOW
      });
      prisma.planLimit.findUnique.mockResolvedValue(plan);
      prisma.workspaceMember.findMany.mockResolvedValue([
        { id: "m-1", role: "OWNER", joinedAt: NOW, user: { id: "u-1", email: "o@shop.test", displayName: "Owner" } },
        { id: "m-2", role: "AGENT", joinedAt: NOW, user: { id: "u-2", email: "a@shop.test", displayName: "Agent" } }
      ]);
      prisma.lineChannel.findMany.mockResolvedValue([{ id: "l-1", name: "Main", lineChannelId: "123", isActive: true, createdAt: NOW }]);
      prisma.workspace.count.mockResolvedValue(1);
      prisma.message.count.mockResolvedValueOnce(300).mockResolvedValueOnce(280);
      prisma.conversation.count.mockResolvedValue(45);

      const detail = await service.getTenantDetail("t-1", NOW);

      expect(detail.tenant).toEqual(expect.objectContaining({ id: "t-1", planId: "pro", isActive: true }));
      expect(detail.limits).toEqual(expect.objectContaining({ planId: "pro", maxAgents: 10 }));
      expect(detail.usage).toEqual({
        workspaces: 1,
        agents: 2,
        lineChannels: 1,
        aiCreditsUsed: 120,
        aiCreditsLimit: 500
      });
      expect(detail.activity30d).toEqual({
        inboundMessages: 300,
        outboundMessages: 280,
        conversations: 45,
        aiConversations: 30,
        aiResolutionRate: 0.7,
        handoffs: 9
      });
      expect(detail.members[1]).toEqual(
        expect.objectContaining({ id: "m-2", role: "AGENT", email: "a@shop.test", displayName: "Agent" })
      );
      expect(prisma.message.count.mock.calls[0][0].where).toEqual(
        expect.objectContaining({ tenantId: "t-1", direction: MessageDirection.INBOUND })
      );
      expect(prisma.workspaceMember.findMany.mock.calls[0][0].where).toEqual({ tenantId: "t-1", isActive: true });
      expect(aiMonitor.getTenantUsage).toHaveBeenCalledWith("t-1");
      expect(reporting.getAiAgentReport).toHaveBeenCalledWith("t-1", "2026-10-31", "2026-11-30");
    });

    it("still answers when AI usage or the AI report fail", async () => {
      const { prisma, aiMonitor, reporting, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue({ id: "t-1", planId: "free", isActive: true });
      prisma.planLimit.findUnique.mockResolvedValue(null);
      prisma.workspaceMember.findMany.mockResolvedValue([]);
      prisma.lineChannel.findMany.mockResolvedValue([]);
      prisma.workspace.count.mockResolvedValue(1);
      prisma.message.count.mockResolvedValue(0);
      prisma.conversation.count.mockResolvedValue(0);
      aiMonitor.getTenantUsage.mockRejectedValue(new Error("no usage"));
      reporting.getAiAgentReport.mockRejectedValue(new Error("no report"));

      const detail = await service.getTenantDetail("t-1", NOW);
      expect(detail.limits).toBeNull();
      expect(detail.usage.aiCreditsUsed).toBeNull();
      expect(detail.activity30d.aiResolutionRate).toBeNull();
    });

    it("404s for unknown or deleted tenants", async () => {
      const { prisma, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue(null);
      await expect(service.getTenantDetail("nope")).rejects.toThrow(NotFoundException);
      expect(prisma.tenant.findFirst).toHaveBeenCalledWith({ where: { id: "nope", deletedAt: null } });
    });
  });

  describe("setTenantStatus", () => {
    it("suspends with a reason, audits it and clears the guard cache", async () => {
      const invalidate = jest.spyOn(tenantGuard, "invalidateTenantStatus");
      const { prisma, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue({ id: "t-1", name: "ร้านขนม", isActive: true });
      prisma.tenant.update.mockResolvedValue({ id: "t-1", isActive: false });

      const result = await service.setTenantStatus("super-1", "t-1", { isActive: false, reason: " ค้างชำระ " });

      expect(result).toEqual({ id: "t-1", isActive: false, changed: true });
      expect(prisma.tenant.update).toHaveBeenCalledWith({
        where: { id: "t-1" },
        data: { isActive: false },
        select: { id: true, isActive: true }
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenantId: "t-1",
          userId: "super-1",
          action: AuditAction.TENANT_SUSPENDED,
          metadata: { name: "ร้านขนม", reason: "ค้างชำระ" }
        })
      });
      expect(invalidate).toHaveBeenCalledWith("t-1");
      invalidate.mockRestore();
    });

    it("reactivates without a reason", async () => {
      const { prisma, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue({ id: "t-1", name: "ร้านขนม", isActive: false });
      prisma.tenant.update.mockResolvedValue({ id: "t-1", isActive: true });

      await service.setTenantStatus("super-1", "t-1", { isActive: true });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: AuditAction.TENANT_REACTIVATED, metadata: { name: "ร้านขนม" } })
      });
    });

    it("requires a reason to suspend and ignores no-op changes", async () => {
      const { prisma, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue({ id: "t-1", name: "x", isActive: true });

      await expect(service.setTenantStatus("super-1", "t-1", { isActive: false, reason: "  " })).rejects.toThrow(
        BadRequestException
      );
      await expect(service.setTenantStatus("super-1", "t-1", { isActive: true })).resolves.toEqual({
        id: "t-1",
        isActive: true,
        changed: false
      });
      expect(prisma.tenant.update).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it("404s for unknown tenants", async () => {
      const { prisma, service } = createService();
      prisma.tenant.findFirst.mockResolvedValue(null);
      await expect(service.setTenantStatus("super-1", "nope", { isActive: true })).rejects.toThrow(NotFoundException);
    });
  });

  describe("plans", () => {
    it("lists plans with how many tenants use each", async () => {
      const { prisma, service } = createService();
      prisma.planLimit.findMany.mockResolvedValue([plan, { ...plan, id: "p2", planId: "free", maxAgents: 2 }]);
      prisma.tenant.groupBy.mockResolvedValue([{ planId: "pro", _count: { _all: 4 } }]);

      const plans = await service.listPlans();
      expect(plans).toEqual([
        expect.objectContaining({ planId: "pro", tenantCount: 4 }),
        expect.objectContaining({ planId: "free", tenantCount: 0 })
      ]);
    });

    it("updates only changed limits and audits every tenant on the plan", async () => {
      const { prisma, service } = createService();
      prisma.planLimit.findUnique.mockResolvedValue(plan);
      prisma.tenant.findMany.mockResolvedValue([{ id: "t-1" }, { id: "t-2" }]);
      prisma.planLimit.update.mockResolvedValue({ ...plan, maxAgents: 15 });

      const result = await service.updatePlanLimit("super-1", "pro", { maxAgents: 15, maxWorkspaces: 3 });

      expect(result).toEqual(expect.objectContaining({ planId: "pro", maxAgents: 15, changed: true }));
      expect(prisma.planLimit.update).toHaveBeenCalledWith({ where: { planId: "pro" }, data: { maxAgents: 15 } });
      expect(prisma.auditLog.create).toHaveBeenCalledTimes(2);
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenantId: "t-2",
          action: AuditAction.PLAN_LIMIT_UPDATED,
          metadata: { planId: "pro", changes: { maxAgents: { from: 10, to: 15 } } }
        })
      });
    });

    it("still updates a plan nobody uses, and skips no-op edits", async () => {
      const { prisma, service } = createService();
      prisma.planLimit.findUnique.mockResolvedValue(plan);
      prisma.tenant.findMany.mockResolvedValue([]);
      prisma.planLimit.update.mockResolvedValue({ ...plan, maxIntegrations: 5 });

      await service.updatePlanLimit("super-1", "pro", { maxIntegrations: 5 });
      expect(prisma.planLimit.update).toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();

      prisma.planLimit.update.mockClear();
      await expect(service.updatePlanLimit("super-1", "pro", { maxAgents: 10 })).resolves.toEqual(
        expect.objectContaining({ changed: false })
      );
      expect(prisma.planLimit.update).not.toHaveBeenCalled();
    });

    it("404s for unknown plans", async () => {
      const { prisma, service } = createService();
      prisma.planLimit.findUnique.mockResolvedValue(null);
      await expect(service.updatePlanLimit("super-1", "gold", { maxAgents: 3 })).rejects.toThrow(NotFoundException);
    });
  });
});
