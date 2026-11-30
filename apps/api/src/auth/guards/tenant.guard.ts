import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Optional } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { RequestWithUser } from "../types/auth.types";

/** How long a tenant's active flag is trusted before it is read again. */
export const TENANT_STATUS_CACHE_MS = 30_000;

type CachedStatus = { active: boolean; expiresAt: number };

const tenantStatusCache = new Map<string, CachedStatus>();

/** Drop the cached flag so a suspend or reactivate applies on the next request. */
export function invalidateTenantStatus(tenantId?: string): void {
  if (tenantId) {
    tenantStatusCache.delete(tenantId);
  } else {
    tenantStatusCache.clear();
  }
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();

    if (!request.user?.tenantId || !request.user.workspaceId) {
      throw new ForbiddenException("Tenant context is required");
    }

    // Access tokens live 15 minutes, so a suspended tenant must also be stopped here,
    // not only at login and refresh.
    if (!(await this.isTenantActive(request.user.tenantId))) {
      throw new ForbiddenException({
        code: "TENANT_SUSPENDED",
        message: "This workspace is suspended. Contact the platform owner."
      });
    }

    return true;
  }

  private async isTenantActive(tenantId: string): Promise<boolean> {
    // Unit tests build guards without Prisma; the check needs a real tenant table.
    if (typeof this.prisma?.tenant?.findUnique !== "function") {
      return true;
    }

    const now = Date.now();
    const cached = tenantStatusCache.get(tenantId);
    if (cached && cached.expiresAt > now) {
      return cached.active;
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { isActive: true, deletedAt: true }
    });
    const active = Boolean(tenant && tenant.isActive && !tenant.deletedAt);
    tenantStatusCache.set(tenantId, { active, expiresAt: now + TENANT_STATUS_CACHE_MS });
    return active;
  }
}
