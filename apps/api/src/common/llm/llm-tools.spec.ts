import { buildGeminiHistory, GeminiClient } from "./gemini.client";
import { LlmToolDefinition } from "./llm.interface";
import { OpenAIClient, parseToolArguments } from "./openai.client";

const tools: LlmToolDefinition[] = [
  {
    name: "add_tag",
    description: "tag",
    parameters: { type: "object", properties: { tagName: { type: "string" } }, required: ["tagName"] }
  }
];
const previousRounds = [
  {
    calls: [{ id: "call-1", name: "add_tag", args: { tagName: "vip" } }],
    results: [{ id: "call-1", name: "add_tag", result: { ok: true } }]
  }
];

function mockFetch(body: unknown, ok = true, status = 200) {
  const fetchMock = jest.fn().mockResolvedValue({
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function sentBody(fetchMock: jest.Mock): Record<string, unknown> {
  return JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as Record<string, unknown>;
}

describe("LLM tool calling", () => {
  const originalFetch = global.fetch;
  const env = { ...process.env };

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "g-key";
    process.env.OPENAI_API_KEY = "o-key";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...env };
  });

  describe("Gemini", () => {
    it("sends function declarations and prior rounds, and returns function calls with usage", async () => {
      const fetchMock = mockFetch({
        candidates: [{ content: { parts: [{ functionCall: { name: "add_tag", args: { tagName: "vip" } } }] } }],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 7 }
      });

      const response = await new GeminiClient().generateWithTools({
        systemPrompt: "sys",
        conversationHistory: [{ role: "customer", text: "hi" }],
        tools,
        previousRounds
      });

      expect(response).toEqual({
        text: null,
        toolCalls: [{ id: "gemini-1-0", name: "add_tag", args: { tagName: "vip" } }],
        model: "gemini-2.5-flash",
        usage: { inputTokens: 50, outputTokens: 7 }
      });
      const body = sentBody(fetchMock);
      expect(body.tools).toEqual([{ functionDeclarations: tools }]);
      expect(body.contents).toEqual([
        { role: "user", parts: [{ text: "hi" }] },
        { role: "model", parts: [{ functionCall: { name: "add_tag", args: { tagName: "vip" } } }] },
        { role: "user", parts: [{ functionResponse: { name: "add_tag", response: { result: { ok: true } } } }] }
      ]);
    });

    it("returns text answers and fails on empty content or a missing key", async () => {
      mockFetch({ candidates: [{ content: { parts: [{ text: " ตอบค่ะ " }] } }] });
      await expect(
        new GeminiClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).resolves.toEqual(expect.objectContaining({ text: "ตอบค่ะ", toolCalls: [] }));

      mockFetch({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] });
      await expect(
        new GeminiClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).rejects.toThrow("finishReason=SAFETY");

      delete process.env.GEMINI_API_KEY;
      await expect(
        new GeminiClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).rejects.toThrow("GEMINI_API_KEY is not defined");
    });

    it("forces a text answer with functionCallingConfig NONE", async () => {
      const fetchMock = mockFetch({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
      await new GeminiClient().generateWithTools({
        systemPrompt: "s",
        conversationHistory: [],
        tools,
        previousRounds,
        toolChoice: "none"
      });
      expect(sentBody(fetchMock).toolConfig).toEqual({ functionCallingConfig: { mode: "NONE" } });
    });

    it("merges consecutive roles and never sends an empty history", () => {
      expect(buildGeminiHistory([])).toEqual([{ role: "user", parts: [{ text: "สวัสดี" }] }]);
      expect(
        buildGeminiHistory([
          { role: "customer", text: "a" },
          { role: "customer", text: "b" },
          { role: "agent", text: "c" }
        ])
      ).toEqual([
        { role: "user", parts: [{ text: "a\nb" }] },
        { role: "model", parts: [{ text: "c" }] }
      ]);
    });
  });

  describe("OpenAI", () => {
    it("sends tools and tool messages, and parses tool calls with usage", async () => {
      const fetchMock = mockFetch({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id: "call-2", function: { name: "add_tag", arguments: "{\"tagName\":\"new\"}" } }]
            }
          }
        ],
        usage: { prompt_tokens: 40, completion_tokens: 9 }
      });

      const response = await new OpenAIClient().generateWithTools({
        systemPrompt: "sys",
        conversationHistory: [{ role: "customer", text: "hi" }],
        tools,
        previousRounds
      });

      expect(response).toEqual({
        text: null,
        toolCalls: [{ id: "call-2", name: "add_tag", args: { tagName: "new" } }],
        model: "gpt-4o-mini",
        usage: { inputTokens: 40, outputTokens: 9 }
      });
      const body = sentBody(fetchMock);
      expect(body.tools).toEqual([{ type: "function", function: tools[0] }]);
      expect(body.messages).toEqual([
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call-1", type: "function", function: { name: "add_tag", arguments: "{\"tagName\":\"vip\"}" } }
          ]
        },
        { role: "tool", tool_call_id: "call-1", content: "{\"ok\":true}" }
      ]);
    });

    it("fails on HTTP errors, bad bodies and a missing key", async () => {
      mockFetch({ error: "nope" }, false, 429);
      await expect(
        new OpenAIClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).rejects.toThrow("status 429");

      mockFetch({ choices: [] });
      await expect(
        new OpenAIClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).rejects.toThrow("Invalid response structure");

      delete process.env.OPENAI_API_KEY;
      await expect(
        new OpenAIClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] })
      ).rejects.toThrow("OPENAI_API_KEY is not defined");
    });

    it("passes tool_choice through (auto by default)", async () => {
      const fetchMock = mockFetch({ choices: [{ message: { content: "ok" } }] });
      await new OpenAIClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds: [] });
      expect(sentBody(fetchMock).tool_choice).toBe("auto");
      const second = mockFetch({ choices: [{ message: { content: "ok" } }] });
      await new OpenAIClient().generateWithTools({ systemPrompt: "s", conversationHistory: [], tools, previousRounds, toolChoice: "none" });
      expect(sentBody(second).tool_choice).toBe("none");
    });

    it("turns malformed tool arguments into an empty object", () => {
      expect(parseToolArguments(undefined)).toEqual({});
      expect(parseToolArguments("not json")).toEqual({});
      expect(parseToolArguments("[1,2]")).toEqual({});
      expect(parseToolArguments("{\"a\":1}")).toEqual({ a: 1 });
    });
  });
});
