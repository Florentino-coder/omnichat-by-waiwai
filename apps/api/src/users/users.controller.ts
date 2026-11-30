import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { Roles } from "../auth/decorators/roles.decorator";
import { TenantCtx } from "../auth/decorators/tenant-context.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { TenantGuard } from "../auth/guards/tenant.guard";
import { JwtTenantPayload } from "../auth/types/auth.types";
import { UpdateAvailabilityDto } from "./dto/update-availability.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { SafeUserProfile } from "./types/user.types";
import { MemberAvailabilityResult, UsersService } from "./users.service";

@Controller("users")
@UseGuards(JwtAuthGuard, TenantGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get("me")
  getMe(@TenantCtx() ctx: JwtTenantPayload): Promise<SafeUserProfile> {
    return this.usersService.getMe(ctx.sub, ctx.tenantId);
  }

  @Patch("me")
  updateMe(
    @TenantCtx() ctx: JwtTenantPayload,
    @Body() dto: UpdateProfileDto
  ): Promise<SafeUserProfile> {
    return this.usersService.updateMe(ctx.sub, ctx.tenantId, dto);
  }

  /** Stage 11: read back the stored status so the topbar matches what handoffs use. */
  @Get("me/availability")
  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.ADMIN, Role.AGENT)
  getAvailability(@TenantCtx() ctx: JwtTenantPayload): Promise<MemberAvailabilityResult> {
    return this.usersService.getAvailability(ctx);
  }

  /** Stage 11: ONLINE agents receive AI handoffs (least busy first). */
  @Patch("me/availability")
  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.ADMIN, Role.AGENT)
  updateAvailability(
    @TenantCtx() ctx: JwtTenantPayload,
    @Body() dto: UpdateAvailabilityDto
  ): Promise<MemberAvailabilityResult> {
    return this.usersService.updateAvailability(ctx, dto.availability);
  }
}
