import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class UpdateTenantStatusDto {
  @IsBoolean()
  isActive!: boolean;

  /** Required when suspending; kept in the audit log. */
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
