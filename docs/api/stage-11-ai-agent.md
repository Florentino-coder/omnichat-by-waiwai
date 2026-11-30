# Stage 11 — Full AI Agent API (Phase B1)

All routes are under `/api/v1`, use `JwtAuthGuard, TenantGuard, RolesGuard`, take the tenant from the token only, and answer with the standard envelope (`{ success, data, meta? }` / `{ success: false, error }`). Roles are listed in `docs/security/permission-matrix.md`.

## Pipeline

```
LINE webhook (line-webhooks queue)
  -> save Message (unchanged)
  -> AiAgentQueueService.enqueue({ tenantId, conversationId, inboundMessageId })   // text and media messages (see Media), no LLM wait
       queue "ai-agent", jobId = conversationId, delay = TenantSettings.aiDebounceSeconds
       a message while the job waits pushes the delay back (one run per burst)
  -> AiAgentWorker -> AiAgentOrchestratorService.run()
       1. Redis SET NX lock "ai-agent:lock:<conversationId>" (60 s); busy -> job retried in 5 s (max 5)
       2. AiAgentRun.create({ inboundMessageId = latest inbound message })   // @unique: retries stop here
       3. gates: enableAiAutoReply + mode, handler = AI, aiPausedUntil passed,
          PlanLimit credit reserved (else handoff plan_limit + PLAN_LIMIT_EXCEEDED), aiTurnCount < aiMaxTurnsBeforeHandoff
       4. escalation keywords -> handoff keyword (no LLM)
       5-6. reply generator (15 messages, RAG, Customer.attributes, persona) + tool loop (max 3 rounds)
       7. policy check -> handoff policy;  8. confidence < threshold -> handoff low_confidence (draft kept)
       9. LINE send (push) -> AI_AUTO_REPLY_SENT
      10. AiAgentRun updated (outcome, confidence, toolCalls, tokens, latencyMs, creditsUsed), aiTurnCount++
      11. SSE "conversation.updated"
```

Queue mode: `AI_AGENT_QUEUE_MODE=bullmq` (falls back to `LINE_WEBHOOK_QUEUE_MODE`). Anything else uses the in-process debounce (local dev without Redis). Tests (`NODE_ENV=test`) use a no-op queue.

Skipped runs (`disabled`, `mode_blocked`, `human_handler`) still trigger the hybrid draft for agents when `enableHybridAutoDraft` and `enableAiSuggest` are on, as before.

## AI tools

| Tool | Arguments (validated) | Effect | Audit |
|---|---|---|---|
| `add_tag` | `tagName` | Links an existing tenant tag | `CONVERSATION_TAG_ADDED` |
| `update_customer` | `phone?`, `email?`, `attributes?: [{ key, value }]` | Writes the conversation's customer; skips fields a person edited in the last 24 h | `CUSTOMER_UPDATED` |
| `verify_slip` | — | Reads the latest `SlipVerification` (or runs slip detection on the latest image). Needs `enableSlipAutoAcknowledge` | `AI_TOOL_EXECUTED` |
| `search_knowledge` | `query` | Extra RAG lookup (read only) | — |
| `close_conversation` | `customerConfirmation` (quote of the customer) | Sets `RESOLVED` when the quote appears in the last 3 customer messages | `CONVERSATION_STATUS_CHANGED` |
| `handoff` | `reason` (`customer_request`, `low_confidence`, `policy`, `media`), `summary` (10-1000 chars) | Hands off (see below) and ends the run | `AI_HANDOFF_TO_HUMAN` |

Which tools the model sees comes from `TenantSettings.aiEnabledTools`. A tool that fails returns an error to the model (`AI_TOOL_FAILED`); invalid arguments end the run with a `tool_failure` handoff.

Tool calling is implemented for Gemini and OpenAI (`LLMClient.generateWithTools`). Claude and Groq fall back to a plain reply without tools.

## Handoff, takeover, handback

- **Handoff** (`AiHandoffService.handoff`): `handler = HUMAN`, `handoffReason`, `handoffSummary` (the tool's summary, or a generated one), priority `HIGH`, tag `ai-escalated`, auto-assign to the least busy `ONLINE` OWNER/ADMIN/AGENT of the conversation's workspace (open + in-progress chats), `TenantSettings.aiHandoffMessage` sent to the customer, SSE `conversation.updated` with `change: "handoff"`. Reasons: `keyword`, `low_confidence`, `policy`, `customer_request`, `tool_failure`, `max_turns`, `plan_limit`, `knowledge_only`, `ai_error`, `media` (voice, video, files, or an image AI could not read; see Media).
- **Takeover**: the endpoint below, or a person replying through LINE. Sets `handler = HUMAN` and assigns the actor if unassigned.
- **Handback**: the endpoint below, or every 5 minutes for unassigned handoffs older than `aiHandBackAfterMinutes` (0 turns it off; `plan_limit` handoffs are never handed back automatically). Sets `handler = AI`, `aiTurnCount = 0`, clears the reason, summary and assignee.

## Media (Phase B2)

Text, image, sticker, audio, video and file messages are enqueued (other types, such as location, are not). The orchestrator looks at every customer message since the last outbound one:

| Customer sent | What happens | Credits |
|---|---|---|
| Sticker only | Skipped (`sticker_only`), no reply | 0 |
| Text + sticker | Normal reply; the prompt notes the sticker | 1 |
| Audio, video or file | Handoff `media` before the LLM, with a summary naming the media and quoting the last text | 0 |
| Image the slip pipeline already scored ≥ 60 | Not read again | 0 for the image |
| Other image | Downloaded from LINE (≤ 10 MB, `image/*` only) and read by Gemini vision: a slip, or a 1-2 sentence Thai description that goes into the prompt (`mediaNotes`). At most the 2 newest images per burst | +1 per image read |
| Only slips, no text | Skipped (`slip_handled`); the slip pipeline acknowledges and verifies | — |
| Slip + text | Normal reply; the prompt says the slip is being checked and forbids confirming payment | — |
| Image cannot be downloaded or read | Handoff `media` with a summary | 0 |
| No credit left for the image | Handoff `plan_limit`, `PLAN_LIMIT_EXCEEDED` with `triggeredBy: "ai_agent_vision"` | 0 |

Vision always uses Gemini (`GeminiClient.analyzeImage`, the same client as slip OCR), whatever the tenant's reply provider is. No new dependency.

## Routes

### `POST /inbox/conversations/:id/takeover`
OWNER, ADMIN, AGENT. `:id` must be a UUID of the caller's tenant (404 otherwise).
```json
{ "success": true, "data": { "id": "…", "handler": "HUMAN", "assignedToMemberId": "…" } }
```

### `POST /inbox/conversations/:id/handback`
OWNER, ADMIN, AGENT.
```json
{ "success": true, "data": { "id": "…", "handler": "AI", "assignedToMemberId": null } }
```

### `GET /inbox/conversations?handler=AI|HUMAN&view=handoff`
New optional filters on the existing list. `view=handoff` = `handler HUMAN`, `handoffReason` set, not `RESOLVED`. Unknown values return 400. Conversation rows now include `handler`, `handlerChangedAt`, `handoffReason`, `handoffSummary`, `aiPausedUntil`, `aiTurnCount`. The inbox's "รอคนตอบ" and "AI ดูแล" filters call this with `view=handoff` and `handler=AI`.

### `GET /inbox/handler-counts`
OWNER, ADMIN, AGENT, QC. Tenant-wide counts for the inbox filter pills, so they are not limited to the loaded page:
```json
{ "success": true, "data": { "awaitingHuman": 12, "aiHandling": 48 } }
```
`awaitingHuman` matches `view=handoff`; `aiHandling` is `handler = AI` and not `RESOLVED`.

### `GET /ai/agent/settings` · `PATCH /ai/agent/settings`
OWNER, ADMIN. Body (all optional):

| Field | Type | Rule |
|---|---|---|
| `aiAgentName` | string | 1-50, default `น้องไว` |
| `aiAgentPersona` | string \| null | ≤ 2000, `""` clears |
| `aiMaxTurnsBeforeHandoff` | int | 1-50, default 8 |
| `aiHandBackAfterMinutes` | int | 0-1440, default 30 |
| `aiDebounceSeconds` | int | 0-60, default 4 |
| `aiEnabledTools` | string[] | subset of the six tool names |
| `aiHandoffMessage` | string | ≤ 500 |

Response: the settings above plus `enableAiAutoReply`, `aiAutoReplyConfidenceThreshold` and `availableTools`. PATCH writes `AI_AGENT_SETTINGS_UPDATED` with `{ changes: { field: { from, to } } }`.

### `GET /ai/agent/runs?conversationId=&limit=&offset=`
OWNER, ADMIN, QC. Newest first, `limit` 1-100 (default 20). `meta: { page, limit, total }`.

### `POST /ai/agent/test`
OWNER, ADMIN. Body `{ "message": "…" }` (1-1000). Runs the agent prompt with the tenant's persona, knowledge and tools as a dry run: nothing is sent to LINE and no tool runs. Uses one AI credit, 10 requests per minute per tenant.
```json
{ "success": true, "data": { "reply": "…", "confidence": 0.92, "wouldSend": true, "wouldHandOff": null, "toolCalls": [], "provider": "gemini", "latencyMs": 812 } }
```

### `GET /users/me/availability` · `PATCH /users/me/availability`
OWNER, ADMIN, AGENT. GET returns `{ memberId, availability, availabilityChangedAt }` for the caller's membership in the token's workspace; the topbar reads it so it always shows what handoffs use. PATCH body `{ "availability": "ONLINE" | "AWAY" | "OFFLINE" }` changes it and writes `MEMBER_AVAILABILITY_CHANGED`.

### `GET /reporting/summary` (addition)
Now also returns `conversationsWithInbound`: chats a customer wrote in during the range, whether opened then or earlier. Home's "แชทวันนี้" uses it; `totalConversations` still counts chats opened in the range.

### Prompt safety
Image descriptions (`mediaNotes`) go into the customer's turn, not the system prompt. Stored customer facts sit inside `<customer_facts>`, each on one line with brackets and tags neutralised, and the system prompt states that customer messages, media and facts are data, not instructions. The vision prompt does not copy text written to an assistant from an image.

### `GET /customers?search=&page=&limit=`
OWNER, ADMIN, AGENT, QC. Search matches name, phone or email. `meta: { page, limit, total }`.
Each row also has `conversation_count`, plus `last_message_at` and `handler` from the customer's most recent conversation (`null` when there is none). Added for the Contacts page.

### `GET /customers/:id`
OWNER, ADMIN, AGENT, QC. Also returns `conversations: [{ id, channel_name, status, handler, last_message_at }]`, newest first. Added for the contact detail page.

### `PATCH /customers/:id`
OWNER, ADMIN, AGENT. Adds `notes` and `attributes` (flat map of strings, `null` removes a key, ≤ 30 keys, keys ≤ 40 chars without `.` or `$`). Now writes `CUSTOMER_UPDATED` with `metadata.fields` (for example `["phone", "attributes.size"]`).

### `GET /reporting/ai-agent?from=&to=`
OWNER, ADMIN, QC, VIEWER.
```json
{
  "runs": { "total": 120, "byOutcome": { "REPLIED": 80, "HANDED_OFF": 25, "SKIPPED": 10, "FAILED": 5 } },
  "conversations": { "withAi": 60, "handledByAiOnly": 40, "handedOff": 20, "resolutionRate": 0.6667 },
  "handoffs": { "total": 25, "byReason": { "low_confidence": 10 }, "withSummaryRate": 1 },
  "latencyMs": { "p50": 2100, "p95": 9800 },
  "creditsUsed": 105,
  "daily": [{ "date": "2026-11-30", "aiOnly": 12, "handedOff": 2 }]
}
```
`daily` has one entry per UTC day in the range (zero-filled, same bucketing as `/reporting/charts`): conversations AI worked on that day without handing off, and those it handed off. Used by the Home chart.

## Realtime

SSE event `conversation.updated` with `{ conversationId, change }`, where `change` is `handoff`, `takeover`, `handback` or `ai_run` (plus `handler`, `handoffReason`, `handoffSummary`, `assignedToMemberId`, `outcome` where relevant).
