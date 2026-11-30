import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AuditAction, MessageDirection, PlanLimit } from "@prisma/client";
import { invalidateTenantStatus } from "../auth/guards/tenant.guard";
import { PrismaService } from "../prisma/prisma.service";
import { ReportingService } from "../reporting/reporting.service";
import { AiMonitorService } from "./ai-monitor.service";
import { UpdatePlanLimitDto } from "./dto/update-plan-limit.dto";
import { UpdateTenantStatusDto } from "./dto/update-tenant-status.dto";

const DAY_MS = 24 * 60 * 60 * 1000;
const PLAN_LIMIT_FIELDS = ["maxWorkspaces", "maxAgents", "maxAiCreditsPerMonth", "maxIntegrations"] as const;

type PlanLimitField = (typeof PLAN_LIMIT_FIELDS)[number];

function isoDay(date: Date): string {
  return date.toISOString().split("T")[0];
}

/** Super Owner Console (Phase E): platform overview, tenant detail, suspension, plan limits. */
@Injectable()
export class PlatformConsoleService {
  private readonly logger = new Logger(PlatformConsoleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiMonitorService: AiMonitorService,
    private readonly reportingService: ReportingService
  ) {}

  async getOverview(now = new Date()) {
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [activeTenants, suspendedTenants, messages30d, aiStats, topByMessages, tenants] = await Promise.all([
      this.prisma.tenant.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.tenant.count({ where: { deletedAt: null, isActive: false } }),
      this.prisma.message.count({ where: { createdAt: { gte: since }, deletedAt: null } }),
      this.aiMonitorService.getStats(),
      this.prisma.message.groupBy({
        by: ["tenantId"],
        where: { createdAt: { gte: since }, deletedAt: null },
        _count: { _all: true },
        orderBy: { _count: { tenantId: "desc" } },
        take: 10
      }),
      this.prisma.tenant.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, planId: true, isActive: true }
      })
    ]);

    const tenantById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
    return {
      tenants: { active: activeTenants, suspended: suspendedTenants, total: activeTenants + suspendedTenants },
      messages30d,
      ai: {
        creditsConsumedMonth: aiStats.creditsConsumedMonth,
        calls24h: aiStats.totalCalls24h,
        successRate: aiStats.successRate,
        byProvider: aiStats.byProvider
      },
      topTenants: topByMessages
        .filter((row) => tenantById.has(row.tenantId))
        .map((row) => {
          const tenant = tenantById.get(row.tenantId)!;
          return {
            id: tenant.id,
            name: tenant.name,
            planId: tenant.planId,
            isActive: tenant.isActive,
            messages30d: row._count._all
          };
        })
    };
  }

  async getTenantDetail(tenantId: string, now = new Date()) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null }
    });
    if (!tenant) {
      throw new NotFoundException("Tenant not found");
    }

    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [limits, members, lineChannels, workspaces, inbound30d, outbound30d, conversations30d, aiUsage, aiReport] =
      await Promise.all([
        this.prisma.planLimit.findUnique({ where: { planId: tenant.planId } }),
        this.prisma.workspaceMember.findMany({
          where: { tenantId, isActive: true },
          orderBy: { joinedAt: "asc" },
          select: {
            id: true,
            role: true,
            joinedAt: true,
            user: { select: { id: true, email: true, displayName: true } }
          }
        }),
        this.prisma.lineChannel.findMany({
          where: { tenantId, deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true, lineChannelId: true, isActive: true, createdAt: true }
        }),
        this.prisma.workspace.count({ where: { tenantId, deletedAt: null } }),
        this.prisma.message.count({
          where: { tenantId, direction: MessageDirection.INBOUND, createdAt: { gte: since }, deletedAt: null }
        }),
        this.prisma.message.count({
          where: { tenantId, direction: MessageDirection.OUTBOUND, createdAt: { gte: since }, deletedAt: null }
        }),
        this.prisma.conversation.count({ where: { tenantId, createdAt: { gte: since }, deletedAt: null } }),
        this.aiMonitorService.getTenantUsage(tenantId).catch((error: unknown) => {
          this.logger.warn(`AI usage unavailable for tenant ${tenantId}: ${String(error)}`);
          return null;
        }),
        this.reportingService.getAiAgentReport(tenantId, isoDay(since), isoDay(now)).catch((error: unknown) => {
          this.logger.warn(`AI agent report unavailable for tenant ${tenantId}: ${String(error)}`);
          return null;
        })
      ]);

    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        planId: tenant.planId,
        isActive: tenant.isActive,
        trialEndsAt: tenant.trialEndsAt,
        createdAt: tenant.createdAt
      },
      limits: limits ? this.toLimitView(limits) : null,
      usage: {
        workspaces,
        // Same count as TenantsService.getPlan (active memberships), so both pages agree.
        agents: members.length,
        lineChannels: lineChannels.length,
        aiCreditsUsed: aiUsage?.used ?? null,
        aiCreditsLimit: aiUsage?.limit ?? limits?.maxAiCreditsPerMonth ?? null
      },
      activity30d: {
        inboundMessages: inbound30d,
        outboundMessages: outbound30d,
        conversations: conversations30d,
        aiConversations: aiReport?.conversations.withAi ?? null,
        aiResolutionRate: aiReport?.conversations.resolutionRate ?? null,
        handoffs: aiReport?.handoffs.total ?? null
      },
      members: members.map((member) => ({
        id: member.id,
        role: member.role,
        joinedAt: member.joinedAt,
        userId: member.user.id,
        email: member.user.email,
        displayName: member.user.displayName
      })),
      lineChannels
    };
  }

  async setTenantStatus(superOwnerId: string, tenantId: string, dto: UpdateTenantStatusDto) {
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, deletedAt: null } });
    if (!tenant) {
      throw new NotFoundException("Tenant not found");
    }
    const reason = dto.reason?.trim();
    if (!dto.isActive && !reason) {
      throw new BadRequestException("A reason is required to suspend a tenant");
    }
    if (tenant.isActive === dto.isActive) {
      return { id: tenant.id, isActive: tenant.isActive, changed: false };
    }

    const [updated] = await this.prisma.$transaction([
      this.prisma.tenant.update({
        where: { id: tenantId },
        data: { isActive: dto.isActive },
        select: { id: true, isActive: true }
      }),
      this.prisma.auditLog.create({
        data: {
          tenantId,
          userId: superOwnerId,
          action: dto.isActive ? AuditAction.TENANT_REACTIVATED : AuditAction.TENANT_SUSPENDED,
          targetType: "Tenant",
          targetId: tenantId,
          metadata: { name: tenant.name, ...(reason ? { reason } : {}) }
        }
      })
    ]);

    invalidateTenantStatus(tenantId);
    return { ...updated, changed: true };
  }

  async listPlans() {
    const [plans, tenantCounts] = await Promise.all([
      this.prisma.planLimit.findMany({ orderBy: { maxAgents: "asc" } }),
      this.prisma.tenant.groupBy({
        by: ["planId"],
        where: { deletedAt: null },
        _count: { _all: true }
      })
    ]);
    const countByPlan = new Map(tenantCounts.map((row) => [row.planId, row._count._all]));
    return plans.map((plan) => ({ ...this.toLimitView(plan), tenantCount: countByPlan.get(plan.planId) ?? 0 }));
  }

  /**
   * Edits a plan's limits. Audit logs are tenant scoped, so the change is written
   * to every tenant on the plan (and only logged when no tenant uses it yet).
   */
  async updatePlanLimit(superOwnerId: string, planId: string, dto: UpdatePlanLimitDto) {
    const plan = await this.prisma.planLimit.findUnique({ where: { planId } });
    if (!plan) {
      throw new NotFoundException("Plan not found");
    }

    const changes: Partial<Record<PlanLimitField, { from: number; to: number }>> = {};
    const data: Partial<Record<PlanLimitField, number>> = {};
    for (const field of PLAN_LIMIT_FIELDS) {
      const next = dto[field];
      if (next !== undefined && next !== plan[field]) {
        changes[field] = { from: plan[field], to: next };
        data[field] = next;
      }
    }
    if (Object.keys(data).length === 0) {
      return { ...this.toLimitView(plan), changed: false };
    }

    const tenants = await this.prisma.tenant.findMany({
      where: { planId, deletedAt: null },
      select: { id: true }
    });

    const [updated] = await this.prisma.$transaction([
      this.prisma.planLimit.update({ where: { planId }, data }),
      ...tenants.map((tenant) =>
        this.prisma.auditLog.create({
          data: {
            tenantId: tenant.id,
            userId: superOwnerId,
            action: AuditAction.PLAN_LIMIT_UPDATED,
            targetType: "PlanLimit",
            targetId: plan.id,
            metadata: { planId, changes }
          }
        })
      )
    ]);

    if (tenants.length === 0) {
      this.logger.log(`Plan ${planId} limits changed by ${superOwnerId} with no tenants on it: ${JSON.stringify(changes)}`);
    }

    return { ...this.toLimitView(updated), changed: true };
  }

  private toLimitView(plan: PlanLimit) {
    return {
      planId: plan.planId,
      maxWorkspaces: plan.maxWorkspaces,
      maxAgents: plan.maxAgents,
      maxAiCreditsPerMonth: plan.maxAiCreditsPerMonth,
      maxIntegrations: plan.maxIntegrations,
      updatedAt: plan.updatedAt
    };
  }
}
