import { MemberAvailability } from "@prisma/client";
import { IsEnum } from "class-validator";

export class UpdateAvailabilityDto {
  @IsEnum(MemberAvailability)
  availability!: MemberAvailability;
}
