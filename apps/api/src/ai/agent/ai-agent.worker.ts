import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Worker } from "bullmq";
import {
  AI_AGENT_LOCK_RETRY_DELAY_MS,
  AI_AGENT_MAX_LOCK_RETRIES,
  AI_AGENT_QUEUE_NAME
} from "./ai-agent.constants";
import { AiAgentOrchestratorService, AiAgentRunResult } from "./ai-agent-orchestrator.service";
import {
  AiAgentInlineProcessor,
  AiAgentJobData,
  AiAgentQueueService,
  resolveAiAgentQueueMode
} from "./ai-agent-queue.service";

@Injectable()
export class AiAgentWorker implements AiAgentInlineProcessor, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiAgentWorker.name);
  private worker?: Worker<AiAgentJobData>;

  constructor(
    private readonly orchestrator: AiAgentOrchestratorService,
    private readonly queueService: AiAgentQueueService,
    private readonly configService?: ConfigService
  ) {}

  onModuleInit(): void {
    this.queueService.attachInlineProcessor(this);

    if (process.env.NODE_ENV === "test") {
      return;
    }

    const mode = resolveAiAgentQueueMode({
      aiAgentQueueMode:
        process.env.AI_AGENT_QUEUE_MODE ?? this.configService?.get<string>("AI_AGENT_QUEUE_MODE"),
      lineWebhookQueueMode:
        process.env.LINE_WEBHOOK_QUEUE_MODE ??
        this.configService?.get<string>("LINE_WEBHOOK_QUEUE_MODE")
    });
    if (mode !== "bullmq") {
      return;
    }

    const redisUrl = this.configService?.get<string>("REDIS_URL") ?? "redis://localhost:6379";
    this.worker = new Worker<AiAgentJobData>(
      AI_AGENT_QUEUE_NAME,
      (job) => this.processJob(job.data),
      { connection: { url: redisUrl }, concurrency: 5 }
    );
  }

  async processJob(data: AiAgentJobData): Promise<void> {
    const result: AiAgentRunResult = await this.orchestrator.run(data);
    if (result.outcome === "skipped" && result.reason === "locked") {
      const lockRetries = (data.lockRetries ?? 0) + 1;
      if (lockRetries > AI_AGENT_MAX_LOCK_RETRIES) {
        this.logger.warn(`AI agent gave up waiting for lock on ${data.conversationId}`);
        return;
      }
      // Another run holds this conversation: try again once it is done.
      await this.queueService.reschedule({ ...data, lockRetries }, AI_AGENT_LOCK_RETRY_DELAY_MS);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
