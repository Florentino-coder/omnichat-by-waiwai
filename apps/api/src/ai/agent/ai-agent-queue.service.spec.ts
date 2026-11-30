import { PrismaService } from "../../prisma/prisma.service";
import { AI_AGENT_JOB_NAME } from "./ai-agent.constants";
import {
  AiAgentQueuePort,
  AiAgentQueueService,
  BullQueueLike,
  createBullmqAiAgentQueue,
  createInlineAiAgentQueue,
  createNoopAiAgentQueue,
  resolveAiAgentQueueMode
} from "./ai-agent-queue.service";
import { AiAgentWorker } from "./ai-agent.worker";
import { AiAgentOrchestratorService } from "./ai-agent-orchestrator.service";

const job = { tenantId: "t-1", conversationId: "c-1", inboundMessageId: "m-1" };

function bullQueue(existing?: { state: string }) {
  const jobHandle = existing
    ? {
        getState: jest.fn().mockResolvedValue(existing.state),
        updateData: jest.fn().mockResolvedValue(undefined),
        changeDelay: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined)
      }
    : undefined;
  const queue = {
    add: jest.fn().mockResolvedValue({}),
    getJob: jest.fn().mockResolvedValue(jobHandle ?? null),
    close: jest.fn().mockResolvedValue(undefined)
  };
  return { queue, jobHandle };
}

describe("AI agent queue", () => {
  describe("BullMQ debounce", () => {
    it("adds one delayed job per conversation", async () => {
      const { queue } = bullQueue();
      await createBullmqAiAgentQueue(queue as unknown as BullQueueLike).schedule(job, 4000);
      expect(queue.add).toHaveBeenCalledWith(
        AI_AGENT_JOB_NAME,
        job,
        expect.objectContaining({ jobId: "c-1", delay: 4000, removeOnComplete: true, removeOnFail: true })
      );
    });

    it("pushes back the delay of a job that is still waiting (burst becomes one job)", async () => {
      const { queue, jobHandle } = bullQueue({ state: "delayed" });
      const next = { ...job, inboundMessageId: "m-2" };
      await createBullmqAiAgentQueue(queue as unknown as BullQueueLike).schedule(next, 4000);
      expect(jobHandle?.updateData).toHaveBeenCalledWith(next);
      expect(jobHandle?.changeDelay).toHaveBeenCalledWith(4000);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it("only refreshes data of a job about to run", async () => {
      const { queue, jobHandle } = bullQueue({ state: "waiting" });
      await createBullmqAiAgentQueue(queue as unknown as BullQueueLike).schedule(job, 4000);
      expect(jobHandle?.updateData).toHaveBeenCalled();
      expect(jobHandle?.changeDelay).not.toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it("gives a message that arrives during a run its own job", async () => {
      const { queue } = bullQueue({ state: "active" });
      await createBullmqAiAgentQueue(queue as unknown as BullQueueLike).schedule(
        { ...job, inboundMessageId: "m-9" },
        4000
      );
      expect(queue.add).toHaveBeenCalledWith(
        AI_AGENT_JOB_NAME,
        expect.objectContaining({ inboundMessageId: "m-9" }),
        expect.objectContaining({ jobId: "c-1-m-9-0", delay: 4000 })
      );
    });

    it("replaces a finished job left behind", async () => {
      const { queue, jobHandle } = bullQueue({ state: "completed" });
      const port = createBullmqAiAgentQueue(queue as unknown as BullQueueLike);
      await port.schedule(job, 1000);
      expect(jobHandle?.remove).toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalledWith(AI_AGENT_JOB_NAME, job, expect.objectContaining({ jobId: "c-1" }));
      await port.close?.();
      expect(queue.close).toHaveBeenCalled();
    });
  });

  describe("inline fallback", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("debounces per conversation and runs the last job once", async () => {
      const port = createInlineAiAgentQueue();
      const processor = { processJob: jest.fn().mockResolvedValue(undefined) };
      port.attachProcessor?.(processor);

      await port.schedule(job, 4000);
      await port.schedule({ ...job, conversationId: "c-2" }, 4000);
      jest.advanceTimersByTime(3000);
      // A second message for c-1 restarts its wait; c-2 is unaffected.
      await port.schedule({ ...job, inboundMessageId: "m-2" }, 4000);
      jest.advanceTimersByTime(1000);
      expect(processor.processJob).toHaveBeenCalledTimes(1);
      expect(processor.processJob).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "c-2" }));
      jest.advanceTimersByTime(3000);
      expect(processor.processJob).toHaveBeenCalledTimes(2);
      expect(processor.processJob).toHaveBeenLastCalledWith({ ...job, inboundMessageId: "m-2" });
    });

    it("drops jobs safely without a processor and clears timers on close", async () => {
      const port = createInlineAiAgentQueue();
      await port.schedule(job, 10);
      jest.advanceTimersByTime(10);
      const processor = { processJob: jest.fn().mockRejectedValue(new Error("boom")) };
      port.attachProcessor?.(processor);
      await port.schedule(job, 10);
      jest.advanceTimersByTime(10);
      expect(processor.processJob).toHaveBeenCalledTimes(1);
      await port.schedule(job, 10);
      await port.close?.();
      jest.advanceTimersByTime(10);
      expect(processor.processJob).toHaveBeenCalledTimes(1);
    });
  });

  it("noop queue accepts jobs", async () => {
    await expect(createNoopAiAgentQueue().schedule(job, 1)).resolves.toBeUndefined();
  });

  it("follows AI_AGENT_QUEUE_MODE, then LINE_WEBHOOK_QUEUE_MODE", () => {
    expect(resolveAiAgentQueueMode({ aiAgentQueueMode: "BullMQ" })).toBe("bullmq");
    expect(resolveAiAgentQueueMode({ lineWebhookQueueMode: "bullmq" })).toBe("bullmq");
    expect(resolveAiAgentQueueMode({ aiAgentQueueMode: "inline", lineWebhookQueueMode: "bullmq" })).toBe("inline");
    expect(resolveAiAgentQueueMode({})).toBe("inline");
  });

  describe("AiAgentQueueService", () => {
    function create(debounce: number | null) {
      const port: AiAgentQueuePort = {
        schedule: jest.fn().mockResolvedValue(undefined),
        attachProcessor: jest.fn(),
        close: jest.fn().mockResolvedValue(undefined)
      };
      const prisma = {
        tenantSettings: {
          findUnique: jest.fn().mockResolvedValue(debounce === null ? null : { aiDebounceSeconds: debounce })
        }
      };
      return { port, prisma, service: new AiAgentQueueService(port, prisma as unknown as PrismaService) };
    }

    it("uses the tenant's debounce seconds, clamped to 0-60", async () => {
      const a = create(4);
      await a.service.enqueue(job);
      expect(a.port.schedule).toHaveBeenCalledWith(job, 4000);
      expect(a.prisma.tenantSettings.findUnique).toHaveBeenCalledWith({
        where: { tenantId: "t-1" },
        select: { aiDebounceSeconds: true }
      });

      const b = create(500);
      await b.service.enqueue(job);
      expect(b.port.schedule).toHaveBeenCalledWith(job, 60000);

      const c = create(null);
      await c.service.enqueue(job);
      expect(c.port.schedule).toHaveBeenCalledWith(job, 4000);
    });

    it("reschedules, attaches the inline processor and closes the queue", async () => {
      const { port, service } = create(4);
      await service.reschedule(job, 5000);
      expect(port.schedule).toHaveBeenCalledWith(job, 5000);
      const processor = { processJob: jest.fn() };
      service.attachInlineProcessor(processor);
      expect(port.attachProcessor).toHaveBeenCalledWith(processor);
      await service.onModuleDestroy();
      expect(port.close).toHaveBeenCalled();
    });
  });

  describe("AiAgentWorker", () => {
    function create(result: { outcome: string; reason?: string }) {
      const orchestrator = { run: jest.fn().mockResolvedValue(result) };
      const queueService = { reschedule: jest.fn().mockResolvedValue(undefined), attachInlineProcessor: jest.fn() };
      const worker = new AiAgentWorker(
        orchestrator as unknown as AiAgentOrchestratorService,
        queueService as unknown as AiAgentQueueService
      );
      return { orchestrator, queueService, worker };
    }

    it("attaches itself as the inline processor and starts no BullMQ worker in tests", async () => {
      const { worker, queueService } = create({ outcome: "replied" });
      worker.onModuleInit();
      expect(queueService.attachInlineProcessor).toHaveBeenCalledWith(worker);
      await expect(worker.onModuleDestroy()).resolves.toBeUndefined();
    });

    it("runs the orchestrator once per job", async () => {
      const { worker, orchestrator, queueService } = create({ outcome: "replied" });
      await worker.processJob(job);
      expect(orchestrator.run).toHaveBeenCalledWith(job);
      expect(queueService.reschedule).not.toHaveBeenCalled();
    });

    it("puts a locked job back, up to the retry limit", async () => {
      const { worker, queueService } = create({ outcome: "skipped", reason: "locked" });
      await worker.processJob(job);
      expect(queueService.reschedule).toHaveBeenCalledWith({ ...job, lockRetries: 1 }, 5000);

      queueService.reschedule.mockClear();
      await worker.processJob({ ...job, lockRetries: 5 });
      expect(queueService.reschedule).not.toHaveBeenCalled();
    });
  });
});
