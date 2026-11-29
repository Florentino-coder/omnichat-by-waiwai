import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { Roles } from "../../auth/decorators/roles.decorator";
import { TenantCtx } from "../../auth/decorators/tenant-context.decorator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { TenantGuard } from "../../auth/guards/tenant.guard";
import { JwtTenantPayload } from "../../auth/types/auth.types";
import { AiAgentSettingsService } from "./ai-agent-settings.service";
import {
  AiAgentTestDto,
  ListAiAgentRunsQueryDto,
  UpdateAiAgentSettingsDto
} from "./dto/ai-agent-settings.dto";

@Controller("ai/agent")
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class AiAgentController {
  constructor(private readonly settingsService: AiAgentSettingsService) {}

  @Get("settings")
  @Roles(Role.OWNER, Role.ADMIN)
  getSettings(@TenantCtx() ctx: JwtTenantPayload) {
    return this.settingsService.getSettings(ctx.tenantId);
  }

  @Patch("settings")
  @Roles(Role.OWNER, Role.ADMIN)
  updateSettings(@TenantCtx() ctx: JwtTenantPayload, @Body() dto: UpdateAiAgentSettingsDto) {
    return this.settingsService.updateSettings(ctx.tenantId, ctx.sub, dto);
  }

  @Get("runs")
  @Roles(Role.OWNER, Role.ADMIN, Role.QC)
  listRuns(@TenantCtx() ctx: JwtTenantPayload, @Query() query: ListAiAgentRunsQueryDto) {
    return this.settingsService.listRuns(ctx.tenantId, query);
  }

  @Post("test")
  @HttpCode(HttpStatus.OK)
  @Roles(Role.OWNER, Role.ADMIN)
  test(@TenantCtx() ctx: JwtTenantPayload, @Body() dto: AiAgentTestDto) {
    return this.settingsService.testReply(ctx.tenantId, dto);
  }
}
