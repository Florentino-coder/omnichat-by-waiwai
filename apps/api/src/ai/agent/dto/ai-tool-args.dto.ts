import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested
} from "class-validator";
import { AI_TOOL_HANDOFF_REASONS } from "../ai-agent.constants";

/**
 * Arguments the LLM may send to each tool. None of them carry a tenant,
 * conversation or customer id: those come from the job context only, and
 * validation rejects any extra property.
 */
export class AddTagArgsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  tagName!: string;
}

export class CustomerAttributeArgDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  @Matches(/^[^.$]+$/, { message: "key must not contain '.' or '$'" })
  key!: string;

  @IsString()
  @MaxLength(500)
  value!: string;
}

export class UpdateCustomerArgsDto {
  @IsOptional()
  @IsString()
  @Matches(/^[0-9+\-\s()]{6,20}$/, { message: "phone must be 6-20 digits" })
  phone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CustomerAttributeArgDto)
  attributes?: CustomerAttributeArgDto[];
}

export class VerifySlipArgsDto {}

export class SearchKnowledgeArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(300)
  query!: string;
}

export class CloseConversationArgsDto {
  /** The customer's own words saying the matter is done, quoted from the chat. */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  customerConfirmation!: string;
}

export class HandoffArgsDto {
  @IsIn([...AI_TOOL_HANDOFF_REASONS])
  reason!: (typeof AI_TOOL_HANDOFF_REASONS)[number];

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  summary!: string;
}
