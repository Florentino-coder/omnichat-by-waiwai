export type LlmHistoryItem = { role: "customer" | "agent"; text: string };

/** JSON-schema subset that both Gemini function declarations and OpenAI tools accept. */
export type LlmToolParameterSchema = {
  type: "object";
  properties: Record<string, LlmToolPropertySchema>;
  required?: string[];
};

export type LlmToolPropertySchema = {
  type: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: LlmToolPropertySchema;
  properties?: Record<string, LlmToolPropertySchema>;
  required?: string[];
};

export type LlmToolDefinition = {
  name: string;
  description: string;
  parameters: LlmToolParameterSchema;
};

export type LlmToolCall = {
  /** Provider call id (OpenAI) or a generated one (Gemini has none). */
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type LlmToolRound = {
  calls: LlmToolCall[];
  results: { id: string; name: string; result: unknown }[];
};

export type LlmUsage = { inputTokens: number; outputTokens: number };

export type LlmToolResponse = {
  /** Final text when the model answered instead of calling tools. */
  text: string | null;
  toolCalls: LlmToolCall[];
  usage?: LlmUsage;
  model?: string;
};

export interface LLMClient {
  generateReply(params: {
    systemPrompt: string;
    conversationHistory: LlmHistoryItem[];
  }): Promise<string>;

  /**
   * One model turn with function calling. Stateless: the caller passes every
   * earlier tool round so the client can rebuild the provider transcript.
   */
  generateWithTools?(params: {
    systemPrompt: string;
    conversationHistory: LlmHistoryItem[];
    tools: LlmToolDefinition[];
    previousRounds: LlmToolRound[];
    /** "none" keeps the tools declared (needed for the transcript) but forces a text answer. */
    toolChoice?: "auto" | "none";
  }): Promise<LlmToolResponse>;

  analyzeImage?(params: {
    systemPrompt: string;
    imageBuffer: Buffer;
    mimeType: string;
  }): Promise<string>;
}
