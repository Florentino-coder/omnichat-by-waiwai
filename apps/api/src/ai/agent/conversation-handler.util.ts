import { AuditAction, ConversationHandler } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";

export const CONVERSATION_UPDATED_EVENT = "conversation.updated";

export type TakeoverTrigger = "button" | "human_reply";

/**
 * Hands a conversation to a person. Used by the takeover endpoint and by the
 * LINE reply path when a person types a reply while the AI still holds the chat.
 * The conversation must already be known to belong to `tenantId`.
 */
export async function takeOverConversation(
  prisma: PrismaService,
  realtime: Pick<RealtimeService, "publishTenantEvent"> | undefined,
  params: {
    tenantId: string;
    userId: string;
    conversation: {
      id: string;
      workspaceId: string;
      handler: ConversationHandler;
      assignedToMemberId: string | null;
    };
    trigger: TakeoverTrigger;
  }
): Promise<{ handler: ConversationHandler; assignedToMemberId: string | null }> {
  const { tenantId, userId, conversation, trigger } = params;

  let assignedToMemberId = conversation.assignedToMemberId;
  if (!assignedToMemberId) {
    const member = await prisma.workspaceMember.findFirst({
      where: { tenantId, userId, workspaceId: conversation.workspaceId, isActive: true },
      select: { id: true }
    });
    assignedToMemberId = member?.id ?? null;
  }

  await prisma.conversation.updateMany({
    where: { id: conversation.id, tenantId, deletedAt: null },
    data: {
      handler: ConversationHandler.HUMAN,
      handlerChangedAt: new Date(),
      assignedToMemberId
    }
  });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId,
      action: AuditAction.CONVERSATION_TAKEN_OVER,
      targetType: "Conversation",
      targetId: conversation.id,
      metadata: {
        trigger,
        previousHandler: conversation.handler,
        previousAssignedToMemberId: conversation.assignedToMemberId,
        assignedToMemberId
      }
    }
  });

  await realtime?.publishTenantEvent(tenantId, CONVERSATION_UPDATED_EVENT, {
    conversationId: conversation.id,
    change: "takeover",
    handler: ConversationHandler.HUMAN,
    assignedToMemberId
  });

  return { handler: ConversationHandler.HUMAN, assignedToMemberId };
}
