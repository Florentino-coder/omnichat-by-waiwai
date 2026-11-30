import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { Role } from "@prisma/client";
import request from "supertest";
import { AiAgentController } from "../src/ai/agent/ai-agent.controller";
import { AiAgentSettingsService } from "../src/ai/agent/ai-agent-settings.service";
import { AiHandoffService } from "../src/ai/agent/ai-handoff.service";
import { ConversationHandlerController } from "../src/ai/agent/conversation-handler.controller";
import { JwtAuthGuard } from "../src/auth/guards/jwt-auth.guard";
import { RolesGuard } from "../src/auth/guards/roles.guard";
import { TenantGuard } from "../src/auth/guards/tenant.guard";
import { HttpExceptionFilter } from "../src/common/http/http-exception.filter";
import { ResponseEnvelopeInterceptor } from "../src/common/http/response-envelope.interceptor";
import { CustomersController } from "../src/customers/customers.controller";
import { CustomersService } from "../src/customers/customers.service";
import { InboxController } from "../src/inbox/inbox.controller";
import { InboxService } from "../src/inbox/inbox.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { ReportingController } from "../src/reporting/reporting.controller";
import { ReportingService } from "../src/reporting/reporting.service";
import { UsersController } from "../src/users/users.controller";
import { UsersService } from "../src/users/users.service";

/**
 * Supertest integration for the Stage 11 routes with the real JwtAuthGuard,
 * TenantGuard, RolesGuard, ValidationPipe and envelope. Services are mocks,
 * so this checks routing, RBAC (403 vs pass), validation and that the
 * tenant id handed to services always comes from the token.
 */

const JWT_SECRET = "stage11-test-secret";
const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "22222222-2222-4222-8222-222222222222";
const ALL_ROLES: Role[] = [Role.OWNER, Role.ADMIN, Role.AGENT, Role.QC, Role.VIEWER];

type Method = "get" | "post" | "patch";

describe("Stage 11 routes RBAC (Supertest)", () => {
  let app: INestApplication;
  const jwt = new JwtService();
  const services = {
    settings: {
      getSettings: jest.fn().mockResolvedValue({ aiAgentName: "น้องไว" }),
      updateSettings: jest.fn().mockResolvedValue({ aiAgentName: "ใหม่" }),
      listRuns: jest.fn().mockResolvedValue({ success: true, data: [], meta: { page: 1, limit: 20, total: 0 } }),
      testReply: jest.fn().mockResolvedValue({ reply: "ทดสอบ", wouldSend: true })
    },
    handoff: {
      takeover: jest.fn().mockResolvedValue({ id: CONVERSATION_ID, handler: "HUMAN" }),
      handback: jest.fn().mockResolvedValue({ id: CONVERSATION_ID, handler: "AI" })
    },
    users: {
      updateAvailability: jest.fn().mockResolvedValue({ memberId: "m-1", availability: "ONLINE" }),
      getAvailability: jest.fn().mockResolvedValue({ memberId: "m-1", availability: "AWAY" }),
      getMe: jest.fn(),
      updateMe: jest.fn()
    },
    customers: {
      list: jest.fn().mockResolvedValue({ success: true, data: [], meta: { page: 1, limit: 20, total: 0 } }),
      findOne: jest.fn().mockResolvedValue({ id: "c-1" }),
      update: jest.fn().mockResolvedValue({ id: "c-1" })
    },
    inbox: {
      listConversations: jest.fn().mockResolvedValue([]),
      countByHandler: jest.fn().mockResolvedValue({ awaitingHuman: 2, aiHandling: 5 })
    },
    reporting: { getAiAgentReport: jest.fn().mockResolvedValue({ runs: { total: 0 } }) }
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve({
          id: where.id,
          isActive: true,
          deletedAt: null,
          emailVerified: true,
          isSuperOwner: false,
          twoFaEnabled: false
        })
      )
    },
    workspaceMember: { findFirst: jest.fn().mockResolvedValue({ id: "membership" }) }
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        AiAgentController,
        ConversationHandlerController,
        UsersController,
        CustomersController,
        InboxController,
        ReportingController
      ],
      providers: [
        JwtAuthGuard,
        TenantGuard,
        RolesGuard,
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: { get: (key: string) => (key === "JWT_SECRET" ? JWT_SECRET : undefined) } },
        { provide: PrismaService, useValue: prisma },
        { provide: AiAgentSettingsService, useValue: services.settings },
        { provide: AiHandoffService, useValue: services.handoff },
        { provide: UsersService, useValue: services.users },
        { provide: CustomersService, useValue: services.customers },
        { provide: InboxService, useValue: services.inbox },
        { provide: ReportingService, useValue: services.reporting }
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
    Object.values(services).forEach((service) =>
      Object.values(service).forEach((fn) => (fn as jest.Mock).mockClear())
    );
  });

  function token(role: Role, tenantId = TENANT_ID): string {
    return jwt.sign(
      { sub: `user-${role}`, email: `${role}@x.test`, tenantId, workspaceId: "ws-1", role },
      { secret: JWT_SECRET }
    );
  }

  function send(method: Method, path: string, role: Role, body?: object) {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token(role)}`);
    return body ? req.send(body) : req;
  }

  async function expectRoles(method: Method, path: string, allowed: Role[], body?: object) {
    for (const role of ALL_ROLES) {
      const response = await send(method, path, role, body);
      if (allowed.includes(role)) {
        expect({ role, status: response.status }).toEqual({ role, status: 200 });
        expect(response.body.success).toBe(true);
      } else {
        expect({ role, status: response.status }).toEqual({ role, status: 403 });
        expect(response.body).toEqual({ success: false, error: expect.objectContaining({ code: expect.any(String) }) });
      }
    }
  }

  it("rejects requests without a token", async () => {
    await request(app.getHttpServer()).post(`/api/v1/inbox/conversations/${CONVERSATION_ID}/takeover`).expect(401);
    await request(app.getHttpServer()).get("/api/v1/ai/agent/settings").expect(401);
  });

  it("takeover and handback: OWNER, ADMIN, AGENT", async () => {
    await expectRoles("post", `/inbox/conversations/${CONVERSATION_ID}/takeover`, [Role.OWNER, Role.ADMIN, Role.AGENT]);
    await expectRoles("post", `/inbox/conversations/${CONVERSATION_ID}/handback`, [Role.OWNER, Role.ADMIN, Role.AGENT]);
    expect(services.handoff.takeover).toHaveBeenCalledWith(TENANT_ID, "user-AGENT", CONVERSATION_ID);
    expect(services.handoff.handback).toHaveBeenCalledWith(TENANT_ID, "user-ADMIN", CONVERSATION_ID, "button");
  });

  it("takeover rejects a non-uuid id", async () => {
    await send("post", "/inbox/conversations/not-a-uuid/takeover", Role.AGENT).expect(400);
    expect(services.handoff.takeover).not.toHaveBeenCalled();
  });

  it("AI agent settings: OWNER and ADMIN only, with validation", async () => {
    await expectRoles("get", "/ai/agent/settings", [Role.OWNER, Role.ADMIN]);
    await expectRoles("patch", "/ai/agent/settings", [Role.OWNER, Role.ADMIN], { aiAgentName: "น้องฟ้า" });
    expect(services.settings.updateSettings).toHaveBeenCalledWith(TENANT_ID, "user-OWNER", { aiAgentName: "น้องฟ้า" });

    await send("patch", "/ai/agent/settings", Role.OWNER, { aiEnabledTools: ["delete_everything"] }).expect(400);
    await send("patch", "/ai/agent/settings", Role.OWNER, { aiDebounceSeconds: 999 }).expect(400);
    await send("patch", "/ai/agent/settings", Role.OWNER, { tenantId: "other" }).expect(400);
  });

  it("AI agent runs: OWNER, ADMIN, QC; filters by conversation", async () => {
    await expectRoles("get", `/ai/agent/runs?conversationId=${CONVERSATION_ID}`, [Role.OWNER, Role.ADMIN, Role.QC]);
    expect(services.settings.listRuns).toHaveBeenCalledWith(TENANT_ID, { conversationId: CONVERSATION_ID });
    await send("get", "/ai/agent/runs?conversationId=bad", Role.OWNER).expect(400);
  });

  it("AI agent sandbox test: OWNER and ADMIN", async () => {
    await expectRoles("post", "/ai/agent/test", [Role.OWNER, Role.ADMIN], { message: "ร้านเปิดกี่โมง" });
    await send("post", "/ai/agent/test", Role.OWNER, { message: "" }).expect(400);
  });

  it("availability: OWNER, ADMIN, AGENT with a valid value", async () => {
    await expectRoles("patch", "/users/me/availability", [Role.OWNER, Role.ADMIN, Role.AGENT], { availability: "ONLINE" });
    await expectRoles("get", "/users/me/availability", [Role.OWNER, Role.ADMIN, Role.AGENT]);
    expect(services.users.getAvailability).toHaveBeenCalledWith(expect.objectContaining({ tenantId: TENANT_ID, sub: "user-AGENT" }));
    expect(services.users.updateAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ sub: "user-AGENT", tenantId: TENANT_ID }),
      "ONLINE"
    );
    await send("patch", "/users/me/availability", Role.AGENT, { availability: "BUSY" }).expect(400);
  });

  it("customers: list for OWNER/ADMIN/AGENT/QC, patch for OWNER/ADMIN/AGENT", async () => {
    await expectRoles("get", "/customers?search=som&page=2&limit=10", [Role.OWNER, Role.ADMIN, Role.AGENT, Role.QC]);
    expect(services.customers.list).toHaveBeenCalledWith(TENANT_ID, { search: "som", page: 2, limit: 10 });
    await expectRoles("patch", "/customers/c-1", [Role.OWNER, Role.ADMIN, Role.AGENT], {
      attributes: { size: "M" }
    });
    expect(services.customers.update).toHaveBeenCalledWith(TENANT_ID, "user-AGENT", "c-1", { attributes: { size: "M" } });
    await send("patch", "/customers/c-1", Role.OWNER, { attributes: { "a.b": "x" } }).expect(400);
  });

  it("inbox list accepts handler and view filters and rejects unknown values", async () => {
    await send("get", "/inbox/conversations?handler=HUMAN&view=handoff", Role.AGENT).expect(200);
    expect(services.inbox.listConversations).toHaveBeenCalledWith(TENANT_ID, expect.objectContaining({ handler: "HUMAN", view: "handoff" }));
    await send("get", "/inbox/conversations?handler=ROBOT", Role.AGENT).expect(400);
    await send("get", "/inbox/conversations?view=everything", Role.AGENT).expect(400);
    await send("get", "/inbox/conversations?handler=AI", Role.VIEWER).expect(403);

    await expectRoles("get", "/inbox/handler-counts", [Role.OWNER, Role.ADMIN, Role.AGENT, Role.QC]);
    expect(services.inbox.countByHandler).toHaveBeenCalledWith(TENANT_ID);
  });

  it("AI agent report: every role that reads reports", async () => {
    await expectRoles("get", "/reporting/ai-agent?from=2026-11-01&to=2026-11-29", [
      Role.OWNER,
      Role.ADMIN,
      Role.QC,
      Role.VIEWER
    ]);
    expect(services.reporting.getAiAgentReport).toHaveBeenCalledWith(TENANT_ID, "2026-11-01", "2026-11-29");
  });
});
