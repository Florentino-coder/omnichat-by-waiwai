import {
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateBy,
  ValidationOptions
} from "class-validator";

const MAX_ATTRIBUTES = 30;

/** `attributes` is a flat key/value map of strings (null removes a key). */
function IsAttributeMap(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: "isAttributeMap",
      validator: {
        validate: (value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return false;
          const entries = Object.entries(value as Record<string, unknown>);
          return (
            entries.length <= MAX_ATTRIBUTES &&
            entries.every(
              ([key, item]) =>
                key.trim().length > 0 &&
                key.length <= 40 &&
                !/[.$]/.test(key) &&
                (item === null || (typeof item === "string" && item.length <= 500))
            )
          );
        },
        defaultMessage: () =>
          `attributes must be up to ${MAX_ATTRIBUTES} keys (max 40 chars, no '.' or '$') with string values up to 500 chars`
      }
    },
    options
  );
}

export class PatchCustomerDto {
  @IsString()
  @IsOptional()
  displayName?: string;

  @IsString()
  @IsOptional()
  display_name?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @IsOptional()
  @IsObject()
  @IsAttributeMap()
  attributes?: Record<string, string | null>;
}
