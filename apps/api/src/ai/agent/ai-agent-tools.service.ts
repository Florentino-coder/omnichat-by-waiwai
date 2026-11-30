import { Inject, Injectable, Logger, forwardRef } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate, ValidationError } from "class-validator";
import { AuditAction, MessageDirection, MessageType, Prisma } from "@prisma/client";
import { LlmToolCall, LlmToolDefinition } from "../../common/llm/llm.interface";
import { KnowledgeService } from "../../knowledge/knowledge.service";
import { PrismaService } from "../../prisma/prisma.service";
import { SlipService } from "../../slip/slip.service";
import { AiToolExecution } from "../ai-reply-generator.types";
import {
  AI_ACTOR,
  AI_TOOL_HANDOFF_REASONS,
  AiAgentToolName,
  CUSTOMER_HUMAN_EDIT_PROTECTION_MS,
  HandoffReason,
  isAiAgentToolName
} from "./ai-agent.constants";
import { AiHandoffService } from "./ai-handoff.service";
import {
  AddTagArgsDto,
  CloseConversationArgsDto,
  HandoffArgsDto,
  SearchKnowledgeArgsDto,
  UpdateCustomerArgsDto,
  VerifySlipArgsDto
} from "./dto/ai-tool-args.dto";

/** Everything a tool may touch comes from here, never from the model's arguments. */
export type AiToolContext = {
  tenantId: string;
  conversationId: string;
  inboundMessageId: string;
  runId: string;
  enabledTools: string[];
  slipToolsEnabled: boolean;
  state: AiToolRunState;
};

export type AiToolRunState = {
  handedOff: boolean;
  handoffReason?: HandoffReason;
  toolFailed: boolean;
  closed: boolean;
};

export const createToolRunState = (): AiToolRunState => ({
  handedOff: false,
  toolFailed: false,
  closed: false
});

type ArgsClass = new () => object;

const TOOL_ARG_CLASSES: Record<AiAgentToolName, ArgsClass> = {
  add_tag: AddTagArgsDto,
  update_customer: UpdateCustomerArgsDto,
  verify_slip: VerifySlipArgsDto,
  search_knowledge: SearchKnowledgeArgsDto,
  close_conversation: CloseConversationArgsDto,
  handoff: HandoffArgsDto
};

export const AI_AGENT_TOOL_DEFINITIONS: Record<AiAgentToolName, LlmToolDefinition> = {
  add_tag: {
    name: "add_tag",
    description: "ติดแท็กที่ร้านสร้างไว้แล้วให้แชทนี้ สร้างแท็กใหม่ไม่ได้",
    parameters: {
      type: "object",
      properties: { tagName: { type: "string", description: "ชื่อแท็กที่มีอยู่แล้ว" } },
      required: ["tagName"]
    }
  },
  update_customer: {
    name: "update_customer",
    description:
      "บันทึกข้อมูลลูกค้าที่ลูกค้าบอกเองในแชท เช่น เบอร์โทร อีเมล ที่อยู่ ไซส์ ความชอบ",
    parameters: {
      type: "object",
      properties: {
        phone: { type: "string" },
        email: { type: "string" },
        attributes: {
          type: "array",
          description: "ข้อมูลอื่นแบบ key/value เช่น address, size",
          items: {
            type: "object",
            properties: { key: { type: "string" }, value: { type: "string" } },
            required: ["key", "value"]
          }
        }
      }
    }
  },
  verify_slip: {
    name: "verify_slip",
    description: "ตรวจสลิปโอนเงินรูปล่าสุดที่ลูกค้าส่งในแชทนี้",
    parameters: { type: "object", properties: {} }
  },
  search_knowledge: {
    name: "search_knowledge",
    description: "ค้นข้อมูลร้านเพิ่มเติมจาก Knowledge Base",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"]
    }
  },
  close_conversation: {
    name: "close_conversation",
    description:
      "ปิดแชทเมื่อลูกค้ายืนยันเองว่าเรื่องจบแล้ว ต้องยกคำพูดของลูกค้าที่ยืนยันมาใส่ใน customerConfirmation",
    parameters: {
      type: "object",
      properties: { customerConfirmation: { type: "string" } },
      required: ["customerConfirmation"]
    }
  },
  handoff: {
    name: "handoff",
    description: "ส่งต่อแชทให้เจ้าหน้าที่ พร้อมสรุป 2-3 บรรทัดให้เจ้าหน้าที่อ่าน",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", enum: [...AI_TOOL_HANDOFF_REASONS] },
        summary: { type: "string", description: "สรุปเรื่องของลูกค้าและสิ่งที่ต้องทำต่อ" }
      },
      required: ["reason", "summary"]
    }
  }
};

class ToolError extends Error {}

@Injectable()
export class AiAgentToolsService {
  private readonly logger = new Logger(AiAgentToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeService: KnowledgeService,
    private readonly handoffService: AiHandoffService,
    @Inject(forwardRef(() => SlipService))
    private readonly slipService: SlipService
  ) {}

  definitionsFor(enabledTools: string[]): LlmToolDefinition[] {
    return enabledTools
      .filter(isAiAgentToolName)
      .filter((name, index, all) => all.indexOf(name) === index)
      .map((name) => AI_AGENT_TOOL_DEFINITIONS[name]);
  }

  async execute(ctx: AiToolContext, call: LlmToolCall): Promise<AiToolExecution> {
    if (!isAiAgentToolName(call.name) || !ctx.enabledTools.includes(call.name)) {
      return this.fail(ctx, call, "tool_not_enabled", false);
    }

    const errors = await validateArgs(TOOL_ARG_CLASSES[call.name], call.args);
    if (errors.length > 0) {
      // Bad arguments mean the model is confused: stop and hand off.
      ctx.state.toolFailed = true;
      return this.fail(ctx, call, "invalid_arguments", true, flattenErrors(errors));
    }

    try {
      switch (call.name) {
        case "add_tag":
          return await this.addTag(ctx, call.args as unknown as AddTagArgsDto);
        case "update_customer":
          return await this.updateCustomer(
            ctx,
            plainToInstance(UpdateCustomerArgsDto, call.args)
          );
        case "verify_slip":
          return await this.verifySlip(ctx);
        case "search_knowledge":
          return await this.searchKnowledge(ctx, call.args as unknown as SearchKnowledgeArgsDto);
        case "close_conversation":
          return await this.closeConversation(
            ctx,
            call.args as unknown as CloseConversationArgsDto
          );
        case "handoff":
          return await this.handoff(ctx, call.args as unknown as HandoffArgsDto);
      }
    } catch (error) {
      if (error instanceof ToolError) {
        return this.fail(ctx, call, error.message, false);
      }
      this.logger.error(
        `AI tool ${call.name} crashed`,
        error instanceof Error ? error.stack : String(error)
      );
      ctx.state.toolFailed = true;
      return this.fail(ctx, call, "tool_error", true);
    }
  }

  private async addTag(ctx: AiToolContext, args: AddTagArgsDto): Promise<AiToolExecution> {
    const tag = await this.prisma.conversationTag.findFirst({
      where: { tenantId: ctx.tenantId, name: args.tagName.trim(), deletedAt: null },
      select: { id: true, name: true }
    });
    if (!tag) {
      throw new ToolError("tag_not_found");
    }

    const existing = await this.prisma.conversationTagLink.findFirst({
      where: { tenantId: ctx.tenantId, conversationId: ctx.conversationId, tagId: tag.id }
    });
    if (existing?.deletedAt === null) {
      return { ok: true, result: { tagName: tag.name, alreadyTagged: true } };
    }
    if (existing) {
      await this.prisma.conversationTagLink.update({
        where: { id: existing.id },
        data: { deletedAt: null }
      });
    } else {
      await this.prisma.conversationTagLink.create({
        data: { tenantId: ctx.tenantId, conversationId: ctx.conversationId, tagId: tag.id }
      });
    }

    await this.audit(ctx, AuditAction.CONVERSATION_TAG_ADDED, "Conversation", ctx.conversationId, {
      tagId: tag.id,
      tagName: tag.name
    });
    return { ok: true, result: { tagName: tag.name } };
  }

  private async updateCustomer(
    ctx: AiToolContext,
    args: UpdateCustomerArgsDto
  ): Promise<AiToolExecution> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: ctx.conversationId, tenantId: ctx.tenantId, deletedAt: null },
      select: { customerId: true }
    });
    const customer = conversation?.customerId
      ? await this.prisma.customer.findFirst({
          where: { id: conversation.customerId, tenantId: ctx.tenantId, deletedAt: null },
          select: { id: true, attributes: true }
        })
      : null;
    if (!customer) {
      throw new ToolError("customer_not_found");
    }

    const requested: Record<string, string> = {};
    if (args.phone !== undefined) requested.phone = args.phone.trim();
    if (args.email !== undefined) requested.email = args.email.trim();
    for (const attribute of args.attributes ?? []) {
      requested[`attributes.${attribute.key.trim()}`] = attribute.value.trim();
    }
    if (Object.keys(requested).length === 0) {
      throw new ToolError("nothing_to_update");
    }

    const protectedFields = await this.findHumanEditedFields(ctx.tenantId, customer.id);
    const written: string[] = [];
    const skipped: string[] = [];
    const data: Prisma.CustomerUpdateInput = {};
    const attributes = { ...asRecord(customer.attributes) };
    let attributesChanged = false;

    for (const [field, value] of Object.entries(requested)) {
      if (protectedFields.has(field)) {
        skipped.push(field);
        continue;
      }
      written.push(field);
      if (field === "phone") data.phone = value;
      else if (field === "email") data.email = value;
      else {
        attributes[field.slice("attributes.".length)] = value;
        attributesChanged = true;
      }
    }

    if (attributesChanged) {
      data.attributes = attributes as Prisma.InputJsonValue;
    }

    if (written.length > 0) {
      await this.prisma.customer.update({ where: { id: customer.id }, data });
      await this.audit(ctx, AuditAction.CUSTOMER_UPDATED, "Customer", customer.id, {
        fields: written,
        skippedFields: skipped,
        conversationId: ctx.conversationId
      });
    }

    return { ok: true, result: { updated: written, skippedBecauseStaffEdited: skipped } };
  }

  private async verifySlip(ctx: AiToolContext): Promise<AiToolExecution> {
    if (!ctx.slipToolsEnabled) {
      throw new ToolError("slip_verification_disabled");
    }

    let slip = await this.findLatestSlip(ctx);
    if (!slip) {
      const image = await this.prisma.message.findFirst({
        where: {
          tenantId: ctx.tenantId,
          conversationId: ctx.conversationId,
          direction: MessageDirection.INBOUND,
          type: MessageType.IMAGE,
          deletedAt: null
        },
        orderBy: { createdAt: "desc" },
        select: { externalMessageId: true }
      });
      if (!image?.externalMessageId) {
        throw new ToolError("no_slip_image");
      }
      await this.slipService.processImageAsync(
        ctx.tenantId,
        ctx.conversationId,
        image.externalMessageId
      );
      slip = await this.findLatestSlip(ctx);
    }
    if (!slip) {
      throw new ToolError("slip_not_detected");
    }

    const result = {
      verifyStatus: slip.verifyStatus,
      bankName: slip.bankName,
      amount: slip.amount === null ? null : Number(slip.amount),
      transferDate: slip.transferDate?.toISOString() ?? null
    };
    await this.audit(ctx, AuditAction.AI_TOOL_EXECUTED, "SlipVerification", slip.id, {
      tool: "verify_slip",
      result
    });
    return { ok: true, result };
  }

  private async searchKnowledge(
    ctx: AiToolContext,
    args: SearchKnowledgeArgsDto
  ): Promise<AiToolExecution> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: ctx.conversationId, tenantId: ctx.tenantId, deletedAt: null },
      select: { lineChannelId: true }
    });
    const knowledge = await this.knowledgeService.buildKnowledgeContextWithCitations(
      ctx.tenantId,
      args.query,
      conversation?.lineChannelId
    );
    return { ok: true, result: { context: knowledge.context.slice(0, 3000) } };
  }

  private async closeConversation(
    ctx: AiToolContext,
    args: CloseConversationArgsDto
  ): Promise<AiToolExecution> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: ctx.conversationId, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true, status: true }
    });
    if (!conversation) {
      throw new ToolError("conversation_not_found");
    }

    // The customer has to have said it: the quote must appear in their recent messages.
    const recentInbound = await this.prisma.message.findMany({
      where: {
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        direction: MessageDirection.INBOUND,
        deletedAt: null
      },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { text: true }
    });
    const quote = normalizeForMatch(args.customerConfirmation);
    const confirmed = recentInbound.some((message) =>
      normalizeForMatch(message.text ?? "").includes(quote)
    );
    if (!quote || !confirmed) {
      throw new ToolError("customer_has_not_confirmed");
    }

    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: "RESOLVED", inProgressStartedAt: null }
    });
    await this.audit(ctx, AuditAction.CONVERSATION_STATUS_CHANGED, "Conversation", conversation.id, {
      previousStatus: conversation.status,
      status: "RESOLVED"
    });
    ctx.state.closed = true;
    return { ok: true, result: { status: "RESOLVED" } };
  }

  private async handoff(ctx: AiToolContext, args: HandoffArgsDto): Promise<AiToolExecution> {
    const result = await this.handoffService.handoff({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      reason: args.reason,
      summary: args.summary,
      inboundMessageId: ctx.inboundMessageId,
      runId: ctx.runId,
      triggeredBy: "ai_tool"
    });
    ctx.state.handedOff = result.handedOff;
    ctx.state.handoffReason = args.reason;
    return { ok: result.handedOff, result: { handedOff: result.handedOff }, stop: true };
  }

  private async findLatestSlip(ctx: AiToolContext) {
    return this.prisma.slipVerification.findFirst({
      where: { tenantId: ctx.tenantId, conversationId: ctx.conversationId },
      orderBy: { createdAt: "desc" },
      select: { id: true, verifyStatus: true, bankName: true, amount: true, transferDate: true }
    });
  }

  /** Fields a staff member changed in the last 24 hours (the AI must not overwrite them). */
  private async findHumanEditedFields(tenantId: string, customerId: string): Promise<Set<string>> {
    const logs = await this.prisma.auditLog.findMany({
      where: {
        tenantId,
        action: AuditAction.CUSTOMER_UPDATED,
        targetType: "Customer",
        targetId: customerId,
        userId: { not: null },
        createdAt: { gte: new Date(Date.now() - CUSTOMER_HUMAN_EDIT_PROTECTION_MS) }
      },
      select: { metadata: true }
    });
    const fields = new Set<string>();
    for (const log of logs) {
      const logged = asRecord(log.metadata).fields;
      if (Array.isArray(logged)) {
        for (const field of logged) {
          if (typeof field === "string") fields.add(field);
        }
      }
    }
    return fields;
  }

  private async fail(
    ctx: AiToolContext,
    call: LlmToolCall,
    errorCode: string,
    stop: boolean,
    details?: string[]
  ): Promise<AiToolExecution> {
    await this.audit(ctx, AuditAction.AI_TOOL_FAILED, "Conversation", ctx.conversationId, {
      tool: call.name,
      errorCode,
      ...(details ? { details } : {})
    });
    return { ok: false, result: { error: errorCode, ...(details ? { details } : {}) }, stop };
  }

  private async audit(
    ctx: AiToolContext,
    action: AuditAction,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        tenantId: ctx.tenantId,
        userId: null,
        action,
        targetType,
        targetId,
        metadata: {
          ...metadata,
          actor: AI_ACTOR,
          runId: ctx.runId,
          triggeredBy: "ai_agent"
        } as Prisma.InputJsonValue
      }
    });
  }
}

async function validateArgs(cls: ArgsClass, args: Record<string, unknown>): Promise<ValidationError[]> {
  const instance = plainToInstance(cls, args ?? {});
  // forbidUnknownValues would reject argument classes with no fields (verify_slip).
  return validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: false
  });
}

function flattenErrors(errors: ValidationError[], prefix = ""): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map((message) => `${path}: ${message}`);
    return [...own, ...flattenErrors(error.children ?? [], path)];
  });
}

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
