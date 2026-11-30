# Stage 11 — Full AI Agent schema

Migration: `prisma/migrations/20261129120000_stage11_full_ai_agent/migration.sql` (folder name follows `prisma migrate dev --name stage11-full-ai-agent`).

The SQL was produced with `prisma migrate diff --from-schema-datamodel <previous schema> --to-schema-datamodel prisma/schema.prisma --script` because the only configured database was a remote one. Apply it with `prisma migrate deploy` (or `migrate dev` against a local database to confirm it).

## Enums

```prisma
enum ConversationHandler { AI HUMAN }
enum AiAgentRunOutcome  { REPLIED HANDED_OFF SKIPPED FAILED }
enum MemberAvailability { ONLINE AWAY OFFLINE }
```

New `AuditAction` values: `AI_AGENT_SETTINGS_UPDATED`, `AI_HANDOFF_TO_HUMAN`, `AI_HANDBACK_TO_AI`, `CONVERSATION_TAKEN_OVER`, `AI_TOOL_EXECUTED`, `AI_TOOL_FAILED`, `MEMBER_AVAILABILITY_CHANGED`, `CUSTOMER_UPDATED`.

## `ai_agent_runs` (new)

| Column | Type | Note |
|---|---|---|
| `id` | uuid | |
| `tenant_id` | FK tenants | every query filters on it |
| `conversation_id` | FK conversations | |
| `inbound_message_id` | text, **unique** | idempotency key: a retried webhook or job stops here |
| `outcome` | `AiAgentRunOutcome?` | null while running |
| `confidence` | float? | |
| `tool_calls` | jsonb? | `[{ name, args, result, ok }]` |
| `provider`, `model` | text? | |
| `latency_ms`, `input_tokens`, `output_tokens` | int? | |
| `credits_used` | int, default 0 | 1 when an LLM call was charged |
| `error_code` | text? | skip reason or provider error code |
| `created_at`, `updated_at` | timestamp | |

Indexes: `(tenant_id, created_at)`, `(tenant_id, outcome)`, `(conversation_id)`.

## Changed tables

| Table | Column | Type / default |
|---|---|---|
| `conversations` | `handler` | `ConversationHandler`, default `AI` |
| | `handler_changed_at` | timestamp? |
| | `handoff_reason` | text? (`keyword`, `low_confidence`, `policy`, `customer_request`, `tool_failure`, `max_turns`, `plan_limit`, `knowledge_only`, `ai_error`, `media`) |
| | `handoff_summary` | text? (2-3 lines for the agent) |
| | `ai_paused_until` | timestamp? |
| | `ai_turn_count` | int, default 0 |
| | index | `(tenantId, handler, status)` |
| `tenant_settings` | `ai_agent_name` | text, default `น้องไว` |
| | `ai_agent_persona` | text? |
| | `ai_max_turns_before_handoff` | int, default 8 |
| | `ai_hand_back_after_minutes` | int, default 30 |
| | `ai_debounce_seconds` | int, default 4 |
| | `ai_enabled_tools` | text[], default `add_tag, update_customer, verify_slip, close_conversation, handoff` |
| | `ai_handoff_message` | text, default `ขอส่งต่อให้เจ้าหน้าที่นะคะ รอสักครู่ค่ะ` |
| `workspace_members` | `availability` | `MemberAvailability`, default `OFFLINE` |
| | `availability_changed_at` | timestamp? |
| `customers` | `attributes` | jsonb? (flat key/value) |
| | `notes` | text? |

`ai_handoff_message` is not listed in plan section 5.1; it backs the "message to the customer at handoff is configurable" rule in 5.5.

## Backfill

```sql
UPDATE "conversations"
SET "handler" = 'HUMAN', "handler_changed_at" = CURRENT_TIMESTAMP
WHERE "assignedToMemberId" IS NOT NULL;
```

Everything else stays with the AI (`handler` default).

`PlanLimit` is unchanged: every run reserves a credit against `maxAiCreditsPerMonth` (usage metric `ai_suggest`) before the LLM call.
