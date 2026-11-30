import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { TENANT_STATUS_CACHE_MS, TenantGuard, invalidateTenantStatus } from "./tenant.guard";

function contextFor(user: Record<string, unknown> | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) })
  } as unknown as ExecutionContext;
}

const member = { sub: "u-1", tenantId: "t-1", workspaceId: "ws-1", role: "AGENT" };

function prismaWith(tenant: { isActive: boolean; deletedAt: Date | null } | null) {
  return { tenant: { findUnique: jest.fn().mockResolvedValue(tenant) } };
}

describe("TenantGuard", () => {
  beforeEach(() => {
    invalidateTenantStatus();
    jest.useRealTimers();
  });

  it("requires tenant and workspace context", async () => {
    const guard = new TenantGuard();
    await expect(guard.canActivate(contextFor(undefined))).rejects.toThrow("Tenant context is required");
    await expect(guard.canActivate(contextFor({ tenantId: "t-1" }))).rejects.toThrow(ForbiddenException);
  });

  it("allows active tenants and skips the check without Prisma", async () => {
    await expect(new TenantGuard().canActivate(contextFor(member))).resolves.toBe(true);

    const prisma = prismaWith({ isActive: true, deletedAt: null });
    await expect(new TenantGuard(prisma as unknown as PrismaService).canActivate(contextFor(member))).resolves.toBe(true);
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: "t-1" },
      select: { isActive: true, deletedAt: true }
    });
  });

  it.each([
    ["suspended", { isActive: false, deletedAt: null }],
    ["deleted", { isActive: true, deletedAt: new Date() }],
    ["missing", null]
  ])("rejects %s tenants with TENANT_SUSPENDED", async (_label, tenant) => {
    const guard = new TenantGuard(prismaWith(tenant) as unknown as PrismaService);
    const error = await guard.canActivate(contextFor(member)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toEqual(expect.objectContaining({ code: "TENANT_SUSPENDED" }));
  });

  it("caches the status and re-reads after invalidation or expiry", async () => {
    jest.useFakeTimers();
    const prisma = prismaWith({ isActive: true, deletedAt: null });
    const guard = new TenantGuard(prisma as unknown as PrismaService);

    await guard.canActivate(contextFor(member));
    await guard.canActivate(contextFor(member));
    expect(prisma.tenant.findUnique).toHaveBeenCalledTimes(1);

    prisma.tenant.findUnique.mockResolvedValue({ isActive: false, deletedAt: null });
    invalidateTenantStatus("t-1");
    await expect(guard.canActivate(contextFor(member))).rejects.toThrow(ForbiddenException);
    expect(prisma.tenant.findUnique).toHaveBeenCalledTimes(2);

    prisma.tenant.findUnique.mockResolvedValue({ isActive: true, deletedAt: null });
    jest.advanceTimersByTime(TENANT_STATUS_CACHE_MS + 1);
    await expect(guard.canActivate(contextFor(member))).resolves.toBe(true);
    expect(prisma.tenant.findUnique).toHaveBeenCalledTimes(3);
  });
});
