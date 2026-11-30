import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min
} from "class-validator";
import { AI_AGENT_TOOL_NAMES } from "../ai-agent.constants";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class UpdateAiAgentSettingsDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  aiAgentName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  aiAgentPersona?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  aiMaxTurnsBeforeHandoff?: number;

  /** 0 turns the automatic handback off. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  aiHandBackAfterMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  aiDebounceSeconds?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(AI_AGENT_TOOL_NAMES.length)
  @IsIn([...AI_AGENT_TOOL_NAMES], { each: true })
  aiEnabledTools?: string[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  aiHandoffMessage?: string;
}

export class ListAiAgentRunsQueryDto {
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class AiAgentTestDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  message!: string;
}
