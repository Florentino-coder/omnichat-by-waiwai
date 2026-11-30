import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { PrismaService } from "../../prisma/prisma.service";
import { AI_AGENT_JOB_NAME, AI_AGENT_QUEUE, AI_AGENT_QUEUE_NAME } from "./ai-agent.constants";

export interface AiAgentJobData {
  tenantId: string;
  conversationId: string;
  /** The inbound message that triggered the job; the worker answers the latest one. */
  inboundMessageId: string;
  /** How many times the job was put back because another run held the lock. */
  lockRetries?: number;
}

export interface AiAgentInlineProcessor {
  processJob(data: AiAgentJobData): Promise<void>;
}

export interface AiAgentQueuePort {
  /** Schedules a debounced run: a new message before `delayMs` passes restarts the wait. */
  schedule(data: AiAgentJobData, delayMs: number): Promise<void>;
  attachProcessor?(processor: AiAgentInlineProcessor): void;
  close?(): Promise<unknown>;
}

type BullJobLike = {
  getState(): Promise<string>;
  updateData(data: AiAgentJobData): Promise<unknown>;
  changeDelay(delay: number): Promise<unknown>;
  remove(): Promise<unknown>;
};

export type BullQueueLike = {
  add(name: string, data: AiAgentJobData, options: Record<string, unknown>): Promise<unknown>;
  getJob(jobId: string): Promise<BullJobLike | undefined | null>;
  close(): Promise<unknown>;
};

const BULL_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 },
  // Finished jobs must disappear so the next message can reuse the debounce job id.
  removeOnComplete: true,
  removeOnFail: true
};

/**
 * Debounce on BullMQ: one delayed job per conversation (`jobId = conversationId`).
 * A message that arrives while that job waits pushes its delay back; a message
 * that arrives while it runs gets its own job so it is not dropped.
 */
export function createBullmqAiAgentQueue(queue: BullQueueLike): AiAgentQueuePort {
  return {
    async schedule(data, delayMs) {
      const jobId = data.conversationId;
      const existing = await queue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === "delayed") {
          await existing.updateData(data);
          await existing.changeDelay(delayMs);
          return;
        }
        if (state === "waiting" || state === "prioritized") {
          await existing.updateData(data);
          return;
        }
        if (state === "completed" || state === "failed") {
          await existing.remove();
        } else {
          await queue.add(AI_AGENT_JOB_NAME, data, {
            ...BULL_JOB_OPTIONS,
            jobId: `${jobId}-${data.inboundMessageId}-${data.lockRetries ?? 0}`,
            delay: delayMs
          });
          return;
        }
      }
      await queue.add(AI_AGENT_JOB_NAME, data, { ...BULL_JOB_OPTIONS, jobId, delay: delayMs });
    },
    close: () => queue.close()
  };
}

export const createRedisAiAgentQueue = (redisUrl: string): AiAgentQueuePort =>
  createBullmqAiAgentQueue(
    new Queue<AiAgentJobData>(AI_AGENT_QUEUE_NAME, {
      connection: { url: redisUrl }
    }) as unknown as BullQueueLike
  );

/** In-process debounce for local dev without Redis. */
export function createInlineAiAgentQueue(
  logger = new Logger("InlineAiAgentQueue")
): AiAgentQueuePort {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let processor: AiAgentInlineProcessor | undefined;

  return {
    attachProcessor(next) {
      processor = next;
    },
    async schedule(data, delayMs) {
      const existing = timers.get(data.conversationId);
      if (existing) {
        clearTimeout(existing);
      }
      const timer = setTimeout(() => {
        timers.delete(data.conversationId);
        if (!processor) {
          logger.warn("AI agent job dropped: no inline processor attached");
          return;
        }
        processor.processJob(data).catch((error: unknown) => {
          logger.error(
            "Inline AI agent job failed",
            error instanceof Error ? error.stack : String(error)
          );
        });
      }, delayMs);
      timers.set(data.conversationId, timer);
    },
    async close() {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    }
  };
}

export const createNoopAiAgentQueue = (): AiAgentQueuePort => ({
  async schedule() {
    return undefined;
  }
});

/** `AI_AGENT_QUEUE_MODE` wins; otherwise follow `LINE_WEBHOOK_QUEUE_MODE`. */
export function resolveAiAgentQueueMode(env: {
  aiAgentQueueMode?: string;
  lineWebhookQueueMode?: string;
}): "bullmq" | "inline" {
  const mode = (env.aiAgentQueueMode ?? env.lineWebhookQueueMode ?? "").trim().toLowerCase();
  return mode === "bullmq" ? "bullmq" : "inline";
}

@Injectable()
export class AiAgentQueueService implements OnModuleDestroy {
  constructor(
    @Inject(AI_AGENT_QUEUE) private readonly queue: AiAgentQueuePort,
    private readonly prisma: PrismaService
  ) {}

  attachInlineProcessor(processor: AiAgentInlineProcessor): void {
    this.queue.attachProcessor?.(processor);
  }

  /** Called by the LINE webhook for each inbound text message. Never awaits the LLM. */
  async enqueue(data: AiAgentJobData): Promise<void> {
    const settings = await this.prisma.tenantSettings.findUnique({
      where: { tenantId: data.tenantId },
      select: { aiDebounceSeconds: true }
    });
    const seconds = Math.min(Math.max(settings?.aiDebounceSeconds ?? 4, 0), 60);
    await this.queue.schedule(data, seconds * 1000);
  }

  async reschedule(data: AiAgentJobData, delayMs: number): Promise<void> {
    await this.queue.schedule(data, delayMs);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close?.();
  }
}
