import { AuditAction, MessageDirection, MessageSource, MessageType } from "@prisma/client";
import { CryptoSecretService } from "../auth/crypto-secret.service";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { LineWebhookService } from "./line-webhook.service";
import { AiAgentQueueService } from "../ai/agent/ai-agent-queue.service";
import { AutomationService } from "../automation/automation.service";

type MockPrisma = {
  lineChannel: {
    findUnique: jest.Mock<Promise<unknown>, [unknown]>;
    update: jest.Mock<Promise<unknown>, [unknown]>;
  };
  conversation: {
    upsert: jest.Mock<Promise<unknown>, [unknown]>;
    findUnique: jest.Mock<Promise<unknown>, [unknown]>;
    findFirst: jest.Mock<Promise<unknown>, [unknown]>;
  };
  message: {
    upsert: jest.Mock<Promise<unknown>, [unknown]>;
  };
  auditLog: {
    create: jest.Mock<Promise<unknown>, [unknown]>;
  };
  customerChannel: {
    findFirst: jest.Mock<Promise<unknown>, [unknown]>;
  };
  customer: {
    create: jest.Mock<Promise<unknown>, [unknown]>;
    update: jest.Mock<Promise<unknown>, [unknown]>;
  };
  tenantSettings: {
    findUnique: jest.Mock<Promise<unknown>, [unknown]>;
  };
};

const createPrisma = (): MockPrisma => ({
  lineChannel: {
    findUnique: jest.fn<Promise<unknown>, [unknown]>(),
    update: jest.fn<Promise<unknown>, [unknown]>()
  },
  conversation: {
    upsert: jest.fn<Promise<unknown>, [unknown]>(),
    findUnique: jest.fn<Promise<unknown>, [unknown]>(),
    findFirst: jest.fn().mockResolvedValue(null)
  },
  message: {
    upsert: jest.fn<Promise<unknown>, [unknown]>()
  },
  auditLog: {
    create: jest.fn<Promise<unknown>, [unknown]>()
  },
  customerChannel: {
    findFirst: jest.fn().mockResolvedValue(null)
  },
  customer: {
    create: jest.fn().mockResolvedValue({ id: "customer-1" }),
    update: jest.fn().mockResolvedValue({ id: "customer-1" })
  },
  tenantSettings: {
    findUnique: jest.fn().mockResolvedValue(null)
  }
});

const activeLineChannel = (overrides: Record<string, unknown> = {}) => ({
  id: "line-channel-1",
  tenantId: "tenant-1",
  workspaceId: "workspace-1",
  lineChannelId: "line-channel-1",
  deletedAt: null,
  isActive: true,
  encryptedChannelSecret: "encrypted-secret",
  encryptedChannelAccessToken: "encrypted-token",
  ...overrides
});

describe("LineWebhookService", () => {
  it("stores inbound LINE text messages inside tenant scope", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    await new LineWebhookService(prisma as unknown as PrismaService, crypto).process(
      "line-channel-1",
      {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: { id: "msg-1", type: "text", text: "hello" },
            timestamp: 1700000000000
          }
        ]
      }
    );

    expect(prisma.conversation.upsert).toHaveBeenCalledWith({
      where: {
        tenantId_source_lineChannelId_externalThreadId: {
          tenantId: "tenant-1",
          source: MessageSource.LINE,
          lineChannelId: "line-channel-1",
          externalThreadId: "U123"
        }
      },
      create: expect.objectContaining({
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        lineChannelId: "line-channel-1",
        source: MessageSource.LINE,
        externalThreadId: "U123"
      }),
      update: expect.objectContaining({
        lastMessageAt: expect.any(Date)
      })
    });
    expect(prisma.message.upsert).toHaveBeenCalledWith({
      where: {
        lineChannelId_externalMessageId: {
          lineChannelId: "line-channel-1",
          externalMessageId: "msg-1"
        }
      },
      create: expect.objectContaining({
        tenantId: "tenant-1",
        conversationId: "conversation-1",
        lineChannelId: "line-channel-1",
        direction: MessageDirection.INBOUND,
        source: MessageSource.LINE,
        type: MessageType.TEXT,
        externalMessageId: "msg-1",
        text: "hello"
      }),
      update: expect.objectContaining({
        rawPayload: expect.objectContaining({ type: "message" })
      })
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: "tenant-1",
        action: AuditAction.LINE_MESSAGE_RECEIVED,
        targetType: "Message",
        targetId: "message-1"
      })
    });
  });

  it("reopens resolved conversations to open when a new inbound message arrives", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.findUnique.mockResolvedValue({
      id: "conversation-1",
      displayName: "Customer",
      pictureUrl: "https://example.com/avatar.png"
    });
    prisma.conversation.findFirst.mockResolvedValue({
      id: "conversation-1",
      status: "RESOLVED",
      inProgressStartedAt: new Date("2026-06-14T00:00:00.000Z")
    });
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    await new LineWebhookService(prisma as unknown as PrismaService, crypto).process(
      "line-channel-1",
      {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: {
              id: "msg-1",
              type: "text",
              text: "follow up",
              markAsReadToken: "read-token"
            },
            timestamp: 1700000000000
          }
        ]
      }
    );

    expect(prisma.conversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          status: "OPEN",
          inProgressStartedAt: null
        })
      })
    );
    expect(prisma.message.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          markAsReadToken: "read-token"
        })
      })
    );
  });

  it("broadcasts inbound messages to tenant SSE streams", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-token"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;
    const realtime = {
      publishTenantEvent: jest.fn<Promise<void>, [string, string, unknown, string?]>().mockResolvedValue(undefined)
    };

    await new LineWebhookService(
      prisma as unknown as PrismaService,
      crypto,
      realtime as unknown as RealtimeService
    ).process("line-channel-1", {
      events: [
        {
          type: "message",
          source: { type: "user", userId: "U123" },
          message: { id: "msg-1", type: "text", text: "hello" },
          timestamp: 1700000000000
        }
      ]
    });

    expect(realtime.publishTenantEvent).toHaveBeenCalledWith(
      "tenant-1",
      "message.created",
      expect.objectContaining({
        conversationId: "conversation-1",
        messageId: "message-1",
        direction: MessageDirection.INBOUND,
        customerName: expect.any(String),
        preview: expect.any(String)
      }),
      undefined
    );
  });

  it("uses the LINE profile API to name customer conversations", async () => {
    const fetchMock = jest.fn<Promise<unknown>, [string, unknown]>().mockResolvedValue({
      ok: true,
      json: async () => ({
        displayName: "Somchai LINE",
        pictureUrl: "https://profile.line-scdn.net/customer.png",
        statusMessage: "Ready",
        language: "th"
      })
    });
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      value: fetchMock
    });
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    const crypto = {
      decrypt: jest.fn((value: string) =>
        value === "encrypted-token" ? "channel-token" : "channel-secret"
      ),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    await new LineWebhookService(prisma as unknown as PrismaService, crypto).process(
      "line-channel-1",
      {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: { id: "msg-1", type: "text", text: "hello" },
            timestamp: 1700000000000
          }
        ]
      }
    );

    expect(fetchMock).toHaveBeenCalledWith("https://api.line.me/v2/bot/profile/U123", {
      headers: { Authorization: "Bearer channel-token" }
    });
    expect(prisma.conversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          displayName: "Somchai LINE"
        }),
        update: expect.objectContaining({
          displayName: "Somchai LINE"
        })
      })
    );
    expect(prisma.message.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          rawPayload: expect.objectContaining({
            lineProfile: expect.objectContaining({
              displayName: "Somchai LINE",
              language: "th"
            })
          })
        })
      })
    );
    expect(prisma.customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          displayName: "Somchai LINE"
        })
      })
    );
  });

  it("stores inbound LINE sticker messages so non-text chats still appear", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(
      activeLineChannel({ id: "line-channel-2", lineChannelId: "1656471223" })
    );
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-2" });
    prisma.message.upsert.mockResolvedValue({ id: "message-2" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-2" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-2" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-token"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    const payload = {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: {
              id: "sticker-msg-1",
              type: "sticker",
              packageId: "11538",
              stickerId: "51626494",
              stickerResourceType: "STATIC"
            },
            timestamp: 1700000000000
          }
        ]
      };

    await new LineWebhookService(prisma as unknown as PrismaService, crypto).process(
      "1656471223",
      payload as Parameters<LineWebhookService["process"]>[1]
    );

    expect(prisma.conversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId_source_lineChannelId_externalThreadId: {
            tenantId: "tenant-1",
            source: MessageSource.LINE,
            lineChannelId: "line-channel-2",
            externalThreadId: "U123"
          }
        }
      })
    );
    expect(prisma.message.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          lineChannelId: "line-channel-2",
          type: MessageType.STICKER,
          externalMessageId: "sticker-msg-1",
          text: null,
          rawPayload: expect.objectContaining({
            message: expect.objectContaining({
              type: "sticker",
              packageId: "11538",
              stickerId: "51626494"
            })
          })
        })
      })
    );
  });

  it("keeps the same LINE user in separate conversations for separate OA channels", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique
      .mockResolvedValueOnce(
        activeLineChannel({
          id: "line-channel-1",
          lineChannelId: "2009897327",
          encryptedChannelSecret: "encrypted-secret-1",
          encryptedChannelAccessToken: "encrypted-token-1"
        })
      )
      .mockResolvedValueOnce(
        activeLineChannel({
          id: "line-channel-2",
          lineChannelId: "1656471223",
          encryptedChannelSecret: "encrypted-secret-2",
          encryptedChannelAccessToken: "encrypted-token-2"
        })
      );
    prisma.conversation.upsert
      .mockResolvedValueOnce({ id: "conversation-1" })
      .mockResolvedValueOnce({ id: "conversation-2" });
    prisma.message.upsert
      .mockResolvedValueOnce({ id: "message-1" })
      .mockResolvedValueOnce({ id: "message-2" });
    prisma.lineChannel.update
      .mockResolvedValueOnce({ id: "line-channel-1" })
      .mockResolvedValueOnce({ id: "line-channel-2" });
    prisma.auditLog.create
      .mockResolvedValueOnce({ id: "audit-1" })
      .mockResolvedValueOnce({ id: "audit-2" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-token"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;
    const service = new LineWebhookService(prisma as unknown as PrismaService, crypto);

    await service.process("2009897327", {
      events: [
        {
          type: "message",
          source: { type: "user", userId: "U-same" },
          message: { id: "msg-oa-1", type: "text", text: "from OA 1" },
          timestamp: 1700000000000
        }
      ]
    });
    await service.process("1656471223", {
      events: [
        {
          type: "message",
          source: { type: "user", userId: "U-same" },
          message: { id: "msg-oa-2", type: "text", text: "from OA 2" },
          timestamp: 1700000001000
        }
      ]
    });

    expect(prisma.conversation.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          tenantId_source_lineChannelId_externalThreadId: {
            tenantId: "tenant-1",
            source: MessageSource.LINE,
            lineChannelId: "line-channel-1",
            externalThreadId: "U-same"
          }
        }
      })
    );
    expect(prisma.conversation.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          tenantId_source_lineChannelId_externalThreadId: {
            tenantId: "tenant-1",
            source: MessageSource.LINE,
            lineChannelId: "line-channel-2",
            externalThreadId: "U-same"
          }
        }
      })
    );
    expect(prisma.message.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        create: expect.objectContaining({
          conversationId: "conversation-2",
          lineChannelId: "line-channel-2",
          text: "from OA 2"
        })
      })
    );
  });

  it("enqueues the AI agent after automation dispatch for inbound text", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });

    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    const automationService = {
      resumeWaitingRuns: jest.fn().mockResolvedValue(["rule-resumed"]),
      dispatchEvent: jest.fn().mockResolvedValue(undefined)
    } as unknown as AutomationService;

    const aiAgentQueueService = {
      enqueue: jest.fn().mockResolvedValue(undefined)
    } as unknown as AiAgentQueueService;

    await new LineWebhookService(
      prisma as unknown as PrismaService,
      crypto,
      undefined,
      undefined,
      undefined,
      automationService,
      aiAgentQueueService
    ).process("line-channel-1", {
      events: [
        {
          type: "message",
          source: { type: "user", userId: "U123" },
          message: { id: "msg-1", type: "text", text: "hello" },
          timestamp: 1700000000000
        }
      ]
    });

    expect(automationService.dispatchEvent).toHaveBeenCalledWith(
      "tenant-1",
      "conversation-1",
      expect.anything(),
      expect.objectContaining({
        skipRuleIds: ["rule-resumed"]
      })
    );
    expect(aiAgentQueueService.enqueue).toHaveBeenCalledWith({
      tenantId: "tenant-1",
      conversationId: "conversation-1",
      inboundMessageId: "message-1"
    });
  });

  it("does not wait for the AI: a failing enqueue never fails the webhook", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });

    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    const aiAgentQueueService = {
      enqueue: jest.fn().mockRejectedValue(new Error("redis down"))
    } as unknown as AiAgentQueueService;

    await expect(
      new LineWebhookService(
        prisma as unknown as PrismaService,
        crypto,
        undefined,
        undefined,
        undefined,
        undefined,
        aiAgentQueueService
      ).process("line-channel-1", {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: { id: "msg-1", type: "text", text: "hello" },
            timestamp: 1700000000000
          }
        ]
      })
    ).resolves.toBeUndefined();

    expect(aiAgentQueueService.enqueue).toHaveBeenCalledTimes(1);
    expect(prisma.lineChannel.update).toHaveBeenCalled();
  });

  it("enqueues the AI agent for stickers but not for unknown message types", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });

    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    const aiAgentQueueService = {
      enqueue: jest.fn().mockResolvedValue(undefined)
    } as unknown as AiAgentQueueService;

    await new LineWebhookService(
      prisma as unknown as PrismaService,
      crypto,
      undefined,
      undefined,
      undefined,
      undefined,
      aiAgentQueueService
    ).process("line-channel-1", {
      events: [
        {
          type: "message",
          source: { type: "user", userId: "U123" },
          message: { id: "sticker-1", type: "sticker", packageId: "1", stickerId: "2" },
          timestamp: 1700000000000
        },
        {
          type: "message",
          source: { type: "user", userId: "U123" },
          message: { id: "location-1", type: "location" },
          timestamp: 1700000000001
        }
      ]
    });

    // Stage 11 B2: stickers reach the AI agent (it decides to stay quiet); a location does not.
    expect(aiAgentQueueService.enqueue).toHaveBeenCalledTimes(1);
    expect(aiAgentQueueService.enqueue).toHaveBeenCalledWith({
      tenantId: expect.any(String),
      conversationId: "conversation-1",
      inboundMessageId: "message-1"
    });
  });

  it("stores inbound LINE image messages without downloading media to storage", async () => {
    const prisma = createPrisma();
    prisma.lineChannel.findUnique.mockResolvedValue(activeLineChannel());
    prisma.conversation.upsert.mockResolvedValue({ id: "conversation-1" });
    prisma.message.upsert.mockResolvedValue({ id: "message-1" });
    prisma.lineChannel.update.mockResolvedValue({ id: "line-channel-1" });
    prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    const crypto = {
      decrypt: jest.fn().mockReturnValue("channel-secret"),
      encrypt: jest.fn()
    } as unknown as CryptoSecretService;

    await new LineWebhookService(prisma as unknown as PrismaService, crypto).process(
      "line-channel-1",
      {
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U123" },
            message: { id: "img-1", type: "image" },
            timestamp: 1700000000000
          }
        ]
      }
    );

    expect(prisma.message.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          type: MessageType.IMAGE,
          externalMessageId: "img-1",
          text: null
        }),
        update: expect.not.objectContaining({
          mediaUrl: expect.anything()
        })
      })
    );
    expect(prisma.auditLog.create).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: AuditAction.LINE_WEBHOOK_FAILED
        })
      })
    );
  });
});
