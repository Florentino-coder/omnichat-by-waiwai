import { Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, MemberAvailability } from "@prisma/client";
import { JwtTenantPayload } from "../auth/types/auth.types";
import { PrismaService } from "../prisma/prisma.service";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { SafeUserProfile } from "./types/user.types";

const safeUserSelect = {
  id: true,
  email: true,
  displayName: true,
  avatarUrl: true,
  username: true,
  emailVerified: true,
  twoFaEnabled: true,
  lastLoginAt: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  memberships: {
    select: {
      id: true,
      tenantId: true,
      workspaceId: true,
      role: true,
      isActive: true,
      joinedAt: true
    }
  }
} as const;

export type MemberAvailabilityResult = {
  memberId: string;
  availability: MemberAvailability;
  availabilityChangedAt: Date | null;
};

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getMe(userId: string, tenantId: string): Promise<SafeUserProfile> {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        deletedAt: null,
        memberships: {
          some: {
            tenantId,
            isActive: true
          }
        }
      },
      select: safeUserSelect
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return user;
  }

  async updateMe(
    userId: string,
    tenantId: string,
    dto: UpdateProfileDto
  ): Promise<SafeUserProfile> {
    await this.getMe(userId, tenantId);
    await this.prisma.user.update({
      where: { id: userId },
      data: dto
    });
    return this.getMe(userId, tenantId);
  }

  /** The caller's availability in the token's workspace (what AI handoffs use). */
  async getAvailability(
    ctx: Pick<JwtTenantPayload, "sub" | "tenantId" | "workspaceId">
  ): Promise<MemberAvailabilityResult> {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { userId: ctx.sub, tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, isActive: true },
      select: { id: true, availability: true, availabilityChangedAt: true }
    });
    if (!member) {
      throw new NotFoundException("Workspace membership not found");
    }
    return {
      memberId: member.id,
      availability: member.availability,
      availabilityChangedAt: member.availabilityChangedAt
    };
  }

  async updateAvailability(
    ctx: Pick<JwtTenantPayload, "sub" | "tenantId" | "workspaceId">,
    availability: MemberAvailability
  ): Promise<MemberAvailabilityResult> {
    const member = await this.prisma.workspaceMember.findFirst({
      where: {
        userId: ctx.sub,
        tenantId: ctx.tenantId,
        workspaceId: ctx.workspaceId,
        isActive: true
      },
      select: { id: true, availability: true, availabilityChangedAt: true }
    });
    if (!member) {
      throw new NotFoundException("Workspace membership not found");
    }

    if (member.availability === availability) {
      return {
        memberId: member.id,
        availability,
        availabilityChangedAt: member.availabilityChangedAt
      };
    }

    const updated = await this.prisma.workspaceMember.update({
      where: { id: member.id },
      data: { availability, availabilityChangedAt: new Date() },
      select: { id: true, availability: true, availabilityChangedAt: true }
    });

    await this.prisma.auditLog.create({
      data: {
        tenantId: ctx.tenantId,
        userId: ctx.sub,
        action: AuditAction.MEMBER_AVAILABILITY_CHANGED,
        targetType: "WorkspaceMember",
        targetId: member.id,
        metadata: { previous: member.availability, availability }
      }
    });

    return {
      memberId: updated.id,
      availability: updated.availability,
      availabilityChangedAt: updated.availabilityChangedAt
    };
  }
}
