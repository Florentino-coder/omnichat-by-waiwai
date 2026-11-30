import { Injectable, Logger } from "@nestjs/common";
import {
  LLMClient,
  LlmHistoryItem,
  LlmToolCall,
  LlmToolDefinition,
  LlmToolResponse,
  LlmToolRound
} from "./llm.interface";

@Injectable()
export class OpenAIClient implements LLMClient {
  private readonly logger = new Logger(OpenAIClient.name);

  async generateReply(params: {
    systemPrompt: string;
    conversationHistory: { role: "customer" | "agent"; text: string }[];
  }): Promise<string> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      this.logger.error("OPENAI_API_KEY is not defined");
      throw new Error("OPENAI_API_KEY is not defined");
    }

    const modelName = process.env.OPENAI_MODEL || "gpt-4o-mini";
    const url = "https://api.openai.com/v1/chat/completions";

    const messages = [
      { role: "system", content: params.systemPrompt },
      ...params.conversationHistory.map((item) => ({
        role: item.role === "customer" ? "user" : "assistant",
        content: item.text
      }))
    ];

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: modelName,
        messages,
        temperature: 0.2,
        max_tokens: 1000
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      this.logger.error(`OpenAI API error: ${response.status} - ${errorText}`);
      throw new Error(`OpenAI API failed with status ${response.status}`);
    }

    const data = (await response.json()) as any;
    const text = data.choices?.[0]?.message?.content;
    if (!text) {
      throw new Error("Invalid response structure from OpenAI API");
    }

    return text.trim();
  }

  async generateWithTools(params: {
    systemPrompt: string;
    conversationHistory: LlmHistoryItem[];
    tools: LlmToolDefinition[];
    previousRounds: LlmToolRound[];
    toolChoice?: "auto" | "none";
  }): Promise<LlmToolResponse> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      this.logger.error("OPENAI_API_KEY is not defined");
      throw new Error("OPENAI_API_KEY is not defined");
    }

    const modelName = process.env.OPENAI_MODEL || "gpt-4o-mini";
    const messages: Record<string, unknown>[] = [
      { role: "system", content: params.systemPrompt },
      ...params.conversationHistory.map((item) => ({
        role: item.role === "customer" ? "user" : "assistant",
        content: item.text
      }))
    ];

    for (const round of params.previousRounds) {
      messages.push({
        role: "assistant",
        content: null,
        tool_calls: round.calls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args) }
        }))
      });
      for (const result of round.results) {
        messages.push({
          role: "tool",
          tool_call_id: result.id,
          content: JSON.stringify(result.result ?? null)
        });
      }
    }

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: modelName,
        messages,
        temperature: 0.2,
        max_tokens: 1000,
        tool_choice: params.toolChoice ?? "auto",
        tools: params.tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters
          }
        }))
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      this.logger.error(`OpenAI API error: ${response.status} - ${errorText}`);
      throw new Error(`OpenAI API failed with status ${response.status}`);
    }

    const data = (await response.json()) as OpenAiToolCompletion;
    const message = data.choices?.[0]?.message;
    if (!message) {
      throw new Error("Invalid response structure from OpenAI API");
    }

    const toolCalls: LlmToolCall[] = (message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      args: parseToolArguments(call.function.arguments)
    }));

    return {
      text: message.content?.trim() || null,
      toolCalls,
      model: modelName,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0
      }
    };
  }
}

type OpenAiToolCompletion = {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

/** Malformed JSON args become an empty object so DTO validation rejects them. */
export function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
