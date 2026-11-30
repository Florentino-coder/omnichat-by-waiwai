import { Module, forwardRef } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LlmModule } from "../common/llm/llm.module";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { LineModule } from "../line/line.module";
import { PrismaModule } from "../prisma/prisma.module";
import { RedisModule } from "../redis/redis.module";
import { ScenarioModule } from "../scenario/scenario.module";
import { AuthModule } from "../auth/auth.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { AiReplyGeneratorService } from "./ai-reply-generator.service";
import { AiCurationController } from "./ai-curation.controller";
import { AiCurationService } from "./ai-curation.service";
import { AiHybridDraftService } from "./ai-hybrid-draft.service";
import { AiAutomationReplyService } from "./ai-automation-reply.service";
import { AiPolicyService } from "./ai-policy.service";
import { AiGuardrailService } from "./ai-guardrail.service";
import { AiQaScorerService } from "./ai-qa-scorer.service";
import { AiQaService } from "./ai-qa.service";
import { AiQaScheduler } from "./ai-qa.scheduler";
import { SlipModule } from "../slip/slip.module";
import { AI_AGENT_QUEUE } from "./agent/ai-agent.constants";
import {
  AiAgentQueueService,
  createInlineAiAgentQueue,
  createNoopAiAgentQueue,
  createRedisAiAgentQueue,
  resolveAiAgentQueueMode
} from "./agent/ai-agent-queue.service";
import { AiAgentWorker } from "./agent/ai-agent.worker";
import { AiAgentOrchestratorService } from "./agent/ai-agent-orchestrator.service";
import { AiMediaService } from "./agent/ai-media.service";
import { AiHandoffService } from "./agent/ai-handoff.service";
import { AiAgentToolsService } from "./agent/ai-agent-tools.service";
import { AiAgentSettingsService } from "./agent/ai-agent-settings.service";
import { AiHandbackScheduler } from "./agent/ai-handback.scheduler";
import { AiAgentController } from "./agent/ai-agent.controller";
import { ConversationHandlerController } from "./agent/conversation-handler.controller";

@Module({
  imports: [
    PrismaModule,
    LlmModule,
    KnowledgeModule,
    ScenarioModule,
    RedisModule,
    AuthModule,
    RealtimeModule,
    forwardRef(() => LineModule),
    forwardRef(() => SlipModule)
  ],
  controllers: [AiCurationController, AiAgentController, ConversationHandlerController],
  providers: [
    AiReplyGeneratorService,
    AiPolicyService,
    AiCurationService,
    AiHybridDraftService,
    AiAutomationReplyService,
    AiQaScorerService,
    AiGuardrailService,
    AiQaService,
    AiQaScheduler,
    {
      provide: AI_AGENT_QUEUE,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        if (process.env.NODE_ENV === "test") {
          return createNoopAiAgentQueue();
        }
        const mode = resolveAiAgentQueueMode({
          aiAgentQueueMode: configService.get<string>("AI_AGENT_QUEUE_MODE"),
          lineWebhookQueueMode: configService.get<string>("LINE_WEBHOOK_QUEUE_MODE")
        });
        return mode === "bullmq"
          ? createRedisAiAgentQueue(configService.get<string>("REDIS_URL") ?? "redis://localhost:6379")
          : createInlineAiAgentQueue();
      }
    },
    AiAgentQueueService,
    AiHandoffService,
    AiAgentToolsService,
    AiAgentOrchestratorService,
    AiMediaService,
    AiAgentWorker,
    AiAgentSettingsService,
    AiHandbackScheduler
  ],
  exports: [
    AiReplyGeneratorService,
    AiPolicyService,
    AiCurationService,
    AiHybridDraftService,
    AiAutomationReplyService,
    AiQaService,
    AiGuardrailService,
    AiAgentQueueService,
    AiHandoffService
  ]
})
export class AiModule {}
