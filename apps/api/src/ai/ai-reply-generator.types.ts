import { AiAgentGender } from "@prisma/client";
import { LlmToolCall, LlmToolDefinition } from "../common/llm/llm.interface";
import { KnowledgeCitation } from "../knowledge/knowledge-rag.util";

/** Result an AI agent tool hands back to the model. `stop` ends the tool loop. */
export type AiToolExecution = {
  ok: boolean;
  result: unknown;
  stop?: boolean;
};

export type AiToolLoopOptions = {
  tools: LlmToolDefinition[];
  execute: (call: LlmToolCall) => Promise<AiToolExecution>;
  maxRounds?: number;
};

export type AiToolCallRecord = {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  ok: boolean;
};

export type AiReplyGenerateInput = {
  tenantId: string;
  conversationId: string;
  userId: string;
  actionType: string;
  currentText?: string;
  aiAgentGender: AiAgentGender;
  provider: string;
  applyScenarioActions?: boolean;
  extraInstructions?: string | null;
  includeConfidence?: boolean;
  /** Stage 11: persona/name and stored customer facts for the AI agent. */
  agentProfile?: { name: string; persona?: string | null };
  includeCustomerAttributes?: boolean;
  toolLoop?: AiToolLoopOptions;
  /** Stage 11 B2: what the customer sent that is not text (image descriptions, stickers, slips). */
  mediaNotes?: string[];
};

export type AiReplyGenerateSuccess = {
  outcome: "success";
  suggestionText: string;
  compiledPrompt: string;
  knowledgeCitations: KnowledgeCitation[];
  latencyMs: number;
  provider: string;
  confidence?: number;
  toolCalls?: AiToolCallRecord[];
  /** True when a tool asked to stop (handoff / close) before a final reply. */
  stoppedByTool?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
  model?: string;
};

export type AiReplyGenerateKnowledgeOnly = {
  outcome: "knowledge_only";
  errorCode: string;
  knowledgeCitations: KnowledgeCitation[];
  provider: string;
};

export type AiReplyGenerateFailed = {
  outcome: "llm_failed";
  errorCode: string;
  llmError: unknown;
  provider: string;
  toolCalls?: AiToolCallRecord[];
};

export type AiReplyGenerateResult =
  | AiReplyGenerateSuccess
  | AiReplyGenerateKnowledgeOnly
  | AiReplyGenerateFailed;
