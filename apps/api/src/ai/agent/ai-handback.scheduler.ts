import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { AiHandoffService } from "./ai-handoff.service";

@Injectable()
export class AiHandbackScheduler {
  private readonly logger = new Logger(AiHandbackScheduler.name);
  private isProcessing = false;

  constructor(private readonly handoffService: AiHandoffService) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handBackUnansweredHandoffs(): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;
    try {
      const count = await this.handoffService.handBackStaleConversations();
      if (count > 0) {
        this.logger.log(`Handed ${count} unanswered conversation(s) back to the AI`);
      }
    } catch (error) {
      this.logger.error(
        "AI handback sweep failed",
        error instanceof Error ? error.stack : String(error)
      );
    } finally {
      this.isProcessing = false;
    }
  }
}
