import { Injectable, Logger } from "@nestjs/common";
import {
  LLMClient,
  LlmHistoryItem,
  LlmToolCall,
  LlmToolDefinition,
  LlmToolResponse,
  LlmToolRound
} from "./llm.interface";

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 503]);
const HTTP_MAX_ATTEMPTS = 3;
const EMPTY_CONTENT_MAX_ATTEMPTS = 2;

type GeminiPart = Record<string, unknown> & { text?: string };
type GeminiContent = { role: string; parts: GeminiPart[] };

/** Gemini needs alternating roles and at least one entry. */
export function buildGeminiHistory(history: LlmHistoryItem[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const item of history) {
    const role = item.role === "customer" ? "user" : "model";
    const text = item.text || "";
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text = `${last.parts[0].text ?? ""}\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "สวัสดี" }] });
  }
  return contents;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class GeminiClient implements LLMClient {
  private readonly logger = new Logger(GeminiClient.name);

  async generateReply(params: {
    systemPrompt: string;
    conversationHistory: { role: "customer" | "agent"; text: string }[];
  }): Promise<string> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      this.logger.error("GEMINI_API_KEY is not defined");
      throw new Error("GEMINI_API_KEY is not defined");
    }

    const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

    const contents: { role: string; parts: { text: string }[] }[] = [];
    for (const item of params.conversationHistory) {
      const role = item.role === "customer" ? "user" : "model";
      const text = item.text || "";
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts[0].text += `\n${text}`;
      } else {
        contents.push({
          role,
          parts: [{ text }]
        });
      }
    }

    // Gemini requires at least one content entry
    if (contents.length === 0) {
      contents.push({
        role: "user",
        parts: [{ text: "สวัสดี" }]
      });
    }

    const body = {
      contents,
      systemInstruction: {
        parts: [{ text: params.systemPrompt }]
      },
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2048
      }
    };

    let lastFinishReason: string | undefined;

    for (let contentAttempt = 0; contentAttempt < EMPTY_CONTENT_MAX_ATTEMPTS; contentAttempt++) {
      const response = await this.fetchWithRetry(url, body);

      const data = (await response.json()) as {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string }> };
        }>;
        usageMetadata?: unknown;
      };

      const candidate = data.candidates?.[0];
      lastFinishReason = candidate?.finishReason;
      const parts = candidate?.content?.parts ?? [];
      const text = parts
        .map((part) => part.text ?? "")
        .join("")
        .trim();

      if (text) {
        return text;
      }

      this.logger.error(
        `Gemini returned empty content (finishReason=${lastFinishReason ?? "unknown"}, attempt=${contentAttempt + 1})`,
        JSON.stringify({ finishReason: lastFinishReason, usageMetadata: data.usageMetadata })
      );

      if (contentAttempt < EMPTY_CONTENT_MAX_ATTEMPTS - 1) {
        continue;
      }
    }

    throw new Error(
      `Gemini returned empty content (finishReason=${lastFinishReason ?? "unknown"})`
    );
  }

  async generateWithTools(params: {
    systemPrompt: string;
    conversationHistory: LlmHistoryItem[];
    tools: LlmToolDefinition[];
    previousRounds: LlmToolRound[];
    toolChoice?: "auto" | "none";
  }): Promise<LlmToolResponse> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      this.logger.error("GEMINI_API_KEY is not defined");
      throw new Error("GEMINI_API_KEY is not defined");
    }

    const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

    const contents: GeminiContent[] = buildGeminiHistory(params.conversationHistory);
    for (const round of params.previousRounds) {
      contents.push({
        role: "model",
        parts: round.calls.map((call) => ({
          functionCall: { name: call.name, args: call.args }
        }))
      });
      contents.push({
        role: "user",
        parts: round.results.map((result) => ({
          functionResponse: { name: result.name, response: { result: result.result } }
        }))
      });
    }

    const body = {
      contents,
      systemInstruction: { parts: [{ text: params.systemPrompt }] },
      tools: [
        {
          functionDeclarations: params.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters
          }))
        }
      ],
      ...(params.toolChoice === "none"
        ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } }
        : {}),
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 }
    };

    const response = await this.fetchWithRetry(url, body);
    const data = (await response.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name?: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const roundIndex = params.previousRounds.length;
    const toolCalls: LlmToolCall[] = parts
      .filter((part) => part.functionCall?.name)
      .map((part, index) => ({
        id: `gemini-${roundIndex}-${index}`,
        name: part.functionCall?.name ?? "",
        args: part.functionCall?.args ?? {}
      }));
    const text = parts
      .map((part) => part.text ?? "")
      .join("")
      .trim();

    if (!text && toolCalls.length === 0) {
      throw new Error(
        `Gemini returned empty content (finishReason=${data.candidates?.[0]?.finishReason ?? "unknown"})`
      );
    }

    return {
      text: text || null,
      toolCalls,
      model: modelName,
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0
      }
    };
  }

  async analyzeImage(params: {
    systemPrompt: string;
    imageBuffer: Buffer;
    mimeType: string;
  }): Promise<string> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      this.logger.error("GEMINI_API_KEY is not defined");
      throw new Error("GEMINI_API_KEY is not defined");
    }

    const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

    const base64Data = params.imageBuffer.toString("base64");

    const body = {
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: params.mimeType,
                data: base64Data
              }
            },
            {
              text: params.systemPrompt
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 2048,
        responseMimeType: "application/json"
      }
    };

    let lastFinishReason: string | undefined;

    for (let contentAttempt = 0; contentAttempt < EMPTY_CONTENT_MAX_ATTEMPTS; contentAttempt++) {
      const response = await this.fetchWithRetry(url, body);

      const data = (await response.json()) as {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string }> };
        }>;
        usageMetadata?: unknown;
      };

      const candidate = data.candidates?.[0];
      lastFinishReason = candidate?.finishReason;
      const parts = candidate?.content?.parts ?? [];
      const text = parts
        .map((part) => part.text ?? "")
        .join("")
        .trim();

      if (text) {
        return text;
      }

      this.logger.error(
        `Gemini vision returned empty content (finishReason=${lastFinishReason ?? "unknown"}, attempt=${contentAttempt + 1})`
      );

      if (contentAttempt < EMPTY_CONTENT_MAX_ATTEMPTS - 1) {
        continue;
      }
    }

    throw new Error(
      `Gemini vision returned empty content (finishReason=${lastFinishReason ?? "unknown"})`
    );
  }

  private async fetchWithRetry(
    url: string,
    body: Record<string, unknown>
  ): Promise<Response> {
    let lastErrorText = "";

    for (let attempt = 0; attempt < HTTP_MAX_ATTEMPTS; attempt++) {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      });

      if (response.ok) {
        return response;
      }

      const errorText = await response.text();
      lastErrorText = errorText;
      const isRetryable =
        RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < HTTP_MAX_ATTEMPTS - 1;

      if (isRetryable) {
        const delayMs = 1000 * Math.pow(2, attempt);
        this.logger.warn(
          `Gemini API ${response.status}, retrying in ${delayMs}ms (attempt ${attempt + 1}/${HTTP_MAX_ATTEMPTS})`
        );
        await sleep(delayMs);
        continue;
      }

      this.logger.error(`Gemini API error: ${response.status} - ${errorText}`);
      throw new Error(`Gemini API failed with status ${response.status}: ${errorText}`);
    }

    throw new Error(`Gemini API failed after retries: ${lastErrorText}`);
  }
}
