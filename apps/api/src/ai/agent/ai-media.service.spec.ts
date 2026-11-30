import { MessageType } from "@prisma/client";
import { CryptoSecretService } from "../../auth/crypto-secret.service";
import { GeminiClient } from "../../common/llm/gemini.client";
import { PrismaService } from "../../prisma/prisma.service";
import { describeUnsupportedMedia } from "./ai-agent-orchestrator.service";
import { AiMediaService, MAX_IMAGE_BYTES, SLIP_SCORE_THRESHOLD, parseImageReading } from "./ai-media.service";

function createService(overrides: { lineChannel?: unknown } = {}) {
  const prisma = {
    slipVerification: { findFirst: jest.fn().mockResolvedValue(null) },
    conversation: {
      findFirst: jest.fn().mockResolvedValue(
        "lineChannel" in overrides ? overrides.lineChannel : { lineChannel: { encryptedChannelAccessToken: "enc" } }
      )
    }
  };
  const crypto = { decrypt: jest.fn().mockReturnValue("line-token") };
  const gemini = { analyzeImage: jest.fn().mockResolvedValue("รูปเสื้อสีแดง") };
  const service = new AiMediaService(
    prisma as unknown as PrismaService,
    crypto as unknown as CryptoSecretService,
    gemini as unknown as GeminiClient
  );
  return { prisma, crypto, gemini, service };
}

function respond(body: Buffer, headers: Record<string, string>, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
  } as unknown as Response;
}

describe("AiMediaService", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("looks up slips scored by the slip pipeline within the tenant", async () => {
    const { prisma, service } = createService();
    prisma.slipVerification.findFirst.mockResolvedValueOnce({ id: "s-1" });

    await expect(service.isKnownSlip("t-1", "c-1", "line-1")).resolves.toBe(true);
    await expect(service.isKnownSlip("t-1", "c-1", "line-2")).resolves.toBe(false);
    expect(prisma.slipVerification.findFirst).toHaveBeenCalledWith({
      where: { tenantId: "t-1", conversationId: "c-1", messageId: "line-1", slipScore: { gte: SLIP_SCORE_THRESHOLD } },
      select: { id: true }
    });
  });

  it("downloads the LINE image with the channel token and describes it", async () => {
    const { prisma, gemini, service } = createService();
    const fetchMock = jest.fn().mockResolvedValue(respond(Buffer.from("img"), { "content-type": "image/png" }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(service.readImage("t-1", "c-1", "line-1")).resolves.toEqual({ kind: "image", description: "รูปเสื้อสีแดง" });
    expect(prisma.conversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "c-1", tenantId: "t-1", deletedAt: null } })
    );
    expect(fetchMock).toHaveBeenCalledWith("https://api-data.line.me/v2/bot/message/line-1/content", {
      headers: { Authorization: "Bearer line-token" }
    });
    expect(gemini.analyzeImage).toHaveBeenCalledWith(expect.objectContaining({ mimeType: "image/png" }));
  });

  it("refuses missing channels, failed downloads, huge files and non-images", async () => {
    const missing = createService({ lineChannel: null });
    await expect(missing.service.readImage("t-1", "c-1", "x")).rejects.toThrow("LINE channel not found");

    const { service, gemini } = createService();
    globalThis.fetch = jest.fn().mockResolvedValue(respond(Buffer.from(""), {}, 404)) as unknown as typeof fetch;
    await expect(service.readImage("t-1", "c-1", "x")).rejects.toThrow("404");

    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(respond(Buffer.from("x"), { "content-type": "image/jpeg", "content-length": String(MAX_IMAGE_BYTES + 1) })) as unknown as typeof fetch;
    await expect(service.readImage("t-1", "c-1", "x")).rejects.toThrow("Image too large");

    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(respond(Buffer.from("x"), { "content-type": "video/mp4" })) as unknown as typeof fetch;
    await expect(service.readImage("t-1", "c-1", "x")).rejects.toThrow("Unsupported content type");
    expect(gemini.analyzeImage).not.toHaveBeenCalled();
  });
});

describe("parseImageReading", () => {
  it("detects the slip marker and trims descriptions", () => {
    expect(parseImageReading("SLIP")).toEqual({ kind: "slip" });
    expect(parseImageReading("```\nslip\n```")).toEqual({ kind: "slip" });
    expect(parseImageReading("  รองเท้าผ้าใบสีขาว  ")).toEqual({ kind: "image", description: "รองเท้าผ้าใบสีขาว" });
    expect(parseImageReading("ก".repeat(600))).toEqual({ kind: "image", description: "ก".repeat(500) });
    expect(() => parseImageReading("   ")).toThrow("Empty image description");
  });
});

describe("describeUnsupportedMedia", () => {
  it("names each media type once and quotes the last text", () => {
    expect(describeUnsupportedMedia([MessageType.AUDIO, MessageType.AUDIO, MessageType.FILE], "")).toBe(
      "ลูกค้าส่งข้อความเสียง และไฟล์ที่ AI เปิดไม่ได้ กรุณาเปิดดูในแชทและตอบลูกค้า"
    );
    expect(describeUnsupportedMedia([MessageType.VIDEO], "ดูคลิปนี้")).toContain('ข้อความล่าสุด: "ดูคลิปนี้"');
  });
});
