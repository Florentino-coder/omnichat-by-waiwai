import { Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { Roles } from "../../auth/decorators/roles.decorator";
import { TenantCtx } from "../../auth/decorators/tenant-context.decorator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { TenantGuard } from "../../auth/guards/tenant.guard";
import { JwtTenantPayload } from "../../auth/types/auth.types";
import { AiHandoffService } from "./ai-handoff.service";

/** Takeover / handback live under /inbox next to the other conversation actions. */
@Controller("inbox/conversations")
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class ConversationHandlerController {
  constructor(private readonly handoffService: AiHandoffService) {}

  @Post(":id/takeover")
  @HttpCode(HttpStatus.OK)
  @Roles(Role.OWNER, Role.ADMIN, Role.AGENT)
  takeover(@TenantCtx() ctx: JwtTenantPayload, @Param("id", ParseUUIDPipe) id: string) {
    return this.handoffService.takeover(ctx.tenantId, ctx.sub, id);
  }

  @Post(":id/handback")
  @HttpCode(HttpStatus.OK)
  @Roles(Role.OWNER, Role.ADMIN, Role.AGENT)
  handback(@TenantCtx() ctx: JwtTenantPayload, @Param("id", ParseUUIDPipe) id: string) {
    return this.handoffService.handback(ctx.tenantId, ctx.sub, id, "button");
  }
}
