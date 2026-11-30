import { Module } from "@nestjs/common";
import { SuperAdminService } from "./super-admin.service";
import { SuperAdminController } from "./super-admin.controller";
import { AiMonitorService } from "./ai-monitor.service";
import { AiModule } from "../ai/ai.module";
import { PrismaModule } from "../prisma/prisma.module";
import { AuthModule } from "../auth/auth.module";
import { IntegrationsAdminService } from "./integrations-admin.service";
import { BackupModule } from "../backup/backup.module";
import { ReportingModule } from "../reporting/reporting.module";
import { PlatformConsoleService } from "./platform-console.service";

@Module({
  imports: [PrismaModule, AuthModule, BackupModule, AiModule, ReportingModule],
  controllers: [SuperAdminController],
  providers: [SuperAdminService, AiMonitorService, IntegrationsAdminService, PlatformConsoleService]
})
export class SuperAdminModule {}
