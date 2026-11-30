import { IsInt, IsOptional, Max, Min } from "class-validator";

export class UpdatePlanLimitDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  maxWorkspaces?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  maxAgents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  maxAiCreditsPerMonth?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  maxIntegrations?: number;
}
