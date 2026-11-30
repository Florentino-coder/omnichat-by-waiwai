import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { Role } from "@prisma/client";
import request from "supertest";
import { AiQaService } from "../src/ai/ai-qa.service";
import { JwtAuthGuard } from "../src/auth/guards/jwt-auth.guard";
import { RolesGuard } from "../src/auth/guards/roles.guard";
import { TenantGuard, invalidateTenantStatus } from "../src/auth/guards/tenant.guard";
import { BackupService } from "../src/backup/backup.service";
import { HttpExceptionFilter } from "../src/common/http/http-exception.filter";
import { ResponseEnvelopeInterceptor } from "../src/common/http/response-envelope.interceptor";
import { CustomersController } from "../src/customers/customers.controller";
import { CustomersService } from "../src/customers/customers.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { AiMonitorService } from "../src/super-admin/ai-monitor.service";
import { SuperOwnerGuard } from "../src/super-admin/guards/super-owner.guard";
import { IntegrationsAdminService } from "../src/super-admin/integrations-admin.service";
import { PlatformConsoleService } from "../src/super-admin/platform-console.service";
import { SuperAdminController } from "../src/super-admin/super-admin.controller";
import { SuperAdminService } from "../src/super-admin/super-admin.service";

/**
 * Supertest for the Super Owner Console routes (real JWT, SuperOwnerGuard, ValidationPipe)
 * and for TenantGuard blocking a suspended tenant on a normal tenant route.
 */

const JWT_SECRET = "phase-e-test-secret";
const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const SUSPENDED_TENANT_ID = "33333333-3333-4333-8333-333333333333";

describe("Super Owner Console routes (Supertest)", () => {
  let app: INestApplication;
  const jwt = new JwtService();
  const consoleService = {
    getOverview: jest.fn().mockResolvedValue({ tenants: { total: 3 } }),
    getTenantDetail: jest.fn().mockResolvedValue({ tenant: { id: TENANT_ID } }),
    setTenantStatus: jest.fn().mockResolvedValue({ id: TENANT_ID, isActive: false, changed: true }),
    listPlans: jest.fn().mockResolvedValue([]),
    updatePlanLimit: jest.fn().mockResolvedValue({ planId: "pro", changed: true })
  };
  const customers = { list: jest.fn().mockResolvedValue({ success: true, data: [], meta: { page: 1, limit: 20, total: 0 } }) };
  const prisma = {
    user: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve({
          id: where.id,
          isActive: true,
          deletedAt: null,
          emailVerified: true,
          isSuperOwner: where.id.startsWith("super"),
          twoFaEnabled: where.id !== "super-no-2fa"
        })
      )
    },
    workspaceMember: { findFirst: jest.fn().mockResolvedValue({ id: "membership" }) },
    tenant: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve({ isActive: where.id !== SUSPENDED_TENANT_ID, deletedAt: null })
      )
    }
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SuperAdminController, CustomersController],
      providers: [
        JwtAuthGuard,
        TenantGuard,
        RolesGuard,
        SuperOwnerGuard,
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: { get: (key: string) => (key === "JWT_SECRET" ? JWT_SECRET : undefined) } },
        { provide: PrismaService, useValue: prisma },
        { provide: PlatformConsoleService, useValue: consoleService },
        { provide: SuperAdminService, useValue: {} },
        { provide: AiMonitorService, useValue: {} },
        { provide: AiQaService, useValue: {} },
        { provide: BackupService, useValue: {} },
        { provide: IntegrationsAdminService, useValue: {} },
        { provide: CustomersService, useValue: customers }
      ]
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    invalidateTenantStatus();
    Object.values(consoleService).forEach((fn) => fn.mockClear());
  });

  function superToken(sub = "super-1"): string {
    return jwt.sign({ sub, email: "root@platform.test", isSuperOwner: true }, { secret: JWT_SECRET });
  }

  function tenantToken(role: Role, tenantId = TENANT_ID): string {
    return jwt.sign(
      { sub: `user-${role}`, email: `${role}@x.test`, tenantId, workspaceId: "ws-1", role },
      { secret: JWT_SECRET }
    );
  }

  const as = (token: string) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set("Authorization", `Bearer ${token}`),
    patch: (path: string, body: object) =>
      request(app.getHttpServer()).patch(`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body)
  });

  it("serves the console to the super owner", async () => {
    const owner = as(superToken());
    expect((await owner.get("/super-admin/overview")).status).toBe(200);
    expect((await owner.get(`/super-admin/tenants/${TENANT_ID}`)).status).toBe(200);
    expect((await owner.get("/super-admin/plans")).status).toBe(200);

    const status = await owner.patch(`/super-admin/tenants/${TENANT_ID}/status`, { isActive: false, reason: "ค้างชำระ" });
    expect(status.status).toBe(200);
    expect(consoleService.setTenantStatus).toHaveBeenCalledWith("super-1", TENANT_ID, { isActive: false, reason: "ค้างชำระ" });

    const planEdit = await owner.patch("/super-admin/plans/pro", { maxAgents: 15 });
    expect(planEdit.status).toBe(200);
    expect(consoleService.updatePlanLimit).toHaveBeenCalledWith("super-1", "pro", { maxAgents: 15 });
  });

  it("refuses tenant owners and a super owner without 2FA", async () => {
    for (const path of ["/super-admin/overview", `/super-admin/tenants/${TENANT_ID}`, "/super-admin/plans"]) {
      expect((await as(tenantToken(Role.OWNER)).get(path)).status).toBe(403);
    }
    expect((await as(tenantToken(Role.OWNER)).patch(`/super-admin/tenants/${TENANT_ID}/status`, { isActive: false, reason: "xxx" })).status).toBe(403);

    const no2fa = await as(superToken("super-no-2fa")).get("/super-admin/overview");
    expect(no2fa.status).toBe(403);
    expect(no2fa.body.error.code).toBe("SUPER_OWNER_2FA_REQUIRED");
    expect(consoleService.getOverview).not.toHaveBeenCalled();
    expect(consoleService.setTenantStatus).not.toHaveBeenCalled();
  });

  it("validates ids and bodies", async () => {
    const owner = as(superToken());
    expect((await owner.get("/super-admin/tenants/not-a-uuid")).status).toBe(400);
    expect((await owner.patch(`/super-admin/tenants/${TENANT_ID}/status`, { isActive: "no" })).status).toBe(400);
    expect((await owner.patch(`/super-admin/tenants/${TENANT_ID}/status`, { isActive: false, reason: "x" })).status).toBe(400);
    expect((await owner.patch("/super-admin/plans/pro", { maxAgents: 0 })).status).toBe(400);
    expect((await owner.patch("/super-admin/plans/pro", { maxAgents: 3, extra: 1 })).status).toBe(400);
    expect(consoleService.updatePlanLimit).not.toHaveBeenCalled();
    expect(consoleService.setTenantStatus).not.toHaveBeenCalled();
  });

  it("blocks every role of a suspended tenant on tenant routes", async () => {
    expect((await as(tenantToken(Role.AGENT)).get("/customers")).status).toBe(200);

    for (const role of [Role.OWNER, Role.AGENT]) {
      const response = await as(tenantToken(role, SUSPENDED_TENANT_ID)).get("/customers");
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        success: false,
        error: expect.objectContaining({ code: "TENANT_SUSPENDED" })
      });
    }
    expect(customers.list).toHaveBeenCalledTimes(1);
  });
});
