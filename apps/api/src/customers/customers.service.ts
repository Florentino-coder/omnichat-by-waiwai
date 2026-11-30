import { Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ListCustomersQueryDto } from "./dto/list-customers.dto";
import { PatchCustomerDto } from "./dto/patch-customer.dto";

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string, query: ListCustomersQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();
    const where: Prisma.CustomerWhereInput = {
      tenantId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { displayName: { contains: search, mode: "insensitive" } },
              { phone: { contains: search } },
              { email: { contains: search, mode: "insensitive" } }
            ]
          }
        : {})
    };

    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          displayName: true,
          avatarUrl: true,
          phone: true,
          email: true,
          attributes: true,
          notes: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { conversations: { where: { tenantId, deletedAt: null } } } },
          conversations: {
            where: { tenantId, deletedAt: null },
            orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } },
            take: 1,
            select: { lastMessageAt: true, handler: true }
          }
        }
      }),
      this.prisma.customer.count({ where })
    ]);

    return {
      success: true as const,
      data: items.map((customer) => ({
        id: customer.id,
        display_name: customer.displayName,
        avatar_url: customer.avatarUrl,
        phone: customer.phone,
        email: customer.email,
        attributes: customer.attributes ?? {},
        notes: customer.notes,
        conversation_count: customer._count.conversations,
        last_message_at: customer.conversations[0]?.lastMessageAt ?? null,
        handler: customer.conversations[0]?.handler ?? null,
        created_at: customer.createdAt,
        updated_at: customer.updatedAt
      })),
      meta: { page, limit, total }
    };
  }

  async findOne(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: {
        id,
        tenantId,
        deletedAt: null
      }
    });

    if (!customer) {
      throw new NotFoundException("Customer not found");
    }

    // Query active conversations for this customer to aggregate tags and notes
    const conversations = await this.prisma.conversation.findMany({
      where: {
        customerId: customer.id,
        tenantId,
        deletedAt: null
      },
      orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } },
      include: {
        lineChannel: { select: { name: true } },
        tagLinks: {
          where: { deletedAt: null },
          include: { tag: true }
        },
        internalNotes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" }
        }
      }
    });

    // Extract unique tag names
    const tagsMap = new Set<string>();
    for (const conv of conversations) {
      for (const link of conv.tagLinks) {
        if (link.tag && !link.tag.deletedAt) {
          tagsMap.add(link.tag.name);
        }
      }
    }
    const tags = Array.from(tagsMap);

    // Extract and sort internal notes by date desc
    const notes = conversations
      .flatMap((conv) =>
        conv.internalNotes.map((note) => ({
          text: note.body,
          created_at: note.createdAt
        }))
      )
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());

    return {
      id: customer.id,
      display_name: customer.displayName,
      avatar_url: customer.avatarUrl,
      phone: customer.phone,
      email: customer.email,
      attributes: customer.attributes ?? {},
      customer_notes: customer.notes ?? null,
      tags,
      notes,
      conversations: conversations.map((conv) => ({
        id: conv.id,
        channel_name: conv.lineChannel?.name ?? null,
        status: conv.status,
        handler: conv.handler,
        last_message_at: conv.lastMessageAt
      }))
    };
  }

  async update(tenantId: string, userId: string, id: string, dto: PatchCustomerDto) {
    const customer = await this.prisma.customer.findFirst({
      where: {
        id,
        tenantId,
        deletedAt: null
      }
    });

    if (!customer) {
      throw new NotFoundException("Customer not found");
    }

    const displayName = dto.displayName !== undefined ? dto.displayName : dto.display_name;
    const fields: string[] = [];
    const data: Prisma.CustomerUpdateInput = {};
    if (displayName !== undefined) {
      data.displayName = displayName;
      fields.push("displayName");
    }
    if (dto.phone !== undefined) {
      data.phone = dto.phone;
      fields.push("phone");
    }
    if (dto.email !== undefined) {
      data.email = dto.email;
      fields.push("email");
    }
    if (dto.notes !== undefined) {
      data.notes = dto.notes;
      fields.push("notes");
    }
    if (dto.attributes !== undefined) {
      const attributes = { ...asRecord(customer.attributes) };
      for (const [key, value] of Object.entries(dto.attributes)) {
        if (value === null) delete attributes[key];
        else attributes[key] = value;
        fields.push(`attributes.${key}`);
      }
      data.attributes = attributes as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.customer.update({
      where: { id: customer.id },
      data
    });

    if (fields.length > 0) {
      // "fields" also tells the AI agent which values a person set in the last 24h.
      await this.prisma.auditLog.create({
        data: {
          tenantId,
          userId,
          action: AuditAction.CUSTOMER_UPDATED,
          targetType: "Customer",
          targetId: customer.id,
          metadata: { fields }
        }
      });
    }

    return {
      id: updated.id,
      display_name: updated.displayName,
      avatar_url: updated.avatarUrl,
      phone: updated.phone,
      email: updated.email,
      attributes: updated.attributes ?? {},
      notes: updated.notes ?? null
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}
