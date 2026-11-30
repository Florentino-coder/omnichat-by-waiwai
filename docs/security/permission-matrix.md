# Permission Matrix — OmniChat SaaS

Version: 1.0 | Stage: 0 (Architecture)

> Legend: ✅ Allowed | ❌ Denied | ⚡ Own Only | 👁 Read Only

---

## Tenant & Workspace Management

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Create Tenant                 | ✅    | ❌    | ❌    | ❌  | ❌     |
| Delete Tenant                 | ✅    | ❌    | ❌    | ❌  | ❌     |
| Edit Tenant Settings          | ✅    | ✅    | ❌    | ❌  | ❌     |
| View Tenant Settings          | ✅    | ✅    | ❌    | ❌  | ❌     |
| Create Workspace              | ✅    | ✅    | ❌    | ❌  | ❌     |
| Delete Workspace              | ✅    | ❌    | ❌    | ❌  | ❌     |

---

## User Management

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Invite User                   | ✅    | ✅    | ❌    | ❌  | ❌     |
| Remove User from Workspace    | ✅    | ✅    | ❌    | ❌  | ❌     |
| Change User Role              | ✅    | ✅    | ❌    | ❌  | ❌     |
| View All Members              | ✅    | ✅    | ✅    | ✅  | ✅     |
| Edit Own Profile              | ✅    | ✅    | ✅    | ✅  | ✅     |
| Enable/Disable 2FA (self)     | ✅    | ✅    | ✅    | ✅  | ✅     |
| Reset Other User Password     | ✅    | ✅    | ❌    | ❌  | ❌     |

---

## LINE OA Channel (Stage 2)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Connect LINE OA               | ✅    | ✅    | ❌    | ❌  | ❌     |
| Disconnect LINE OA            | ✅    | ✅    | ❌    | ❌  | ❌     |
| View Channel Settings         | ✅    | ✅    | 👁    | 👁  | ❌     |
| Edit Channel Settings         | ✅    | ✅    | ❌    | ❌  | ❌     |
| View Webhook Logs             | ✅    | ✅    | ❌    | ❌  | ❌     |

---

## External Integrations

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Manage ChatWai Connect        | ✅    | ✅    | ❌    | ❌  | ❌     |
| Look Up Customer/Order        | ✅    | ✅    | ✅    | ❌  | ❌     |

Only the platform Super Owner can suspend or resume a connection, from `/super-admin/integrations`. The Super Owner sees connection metadata and lookup counts, never secrets or lookup results, and cannot change a merchant's URL.

---

## Super Owner Console (platform)

Every `/api/v1/super-admin/*` route uses `JwtAuthGuard` + `SuperOwnerGuard`: the user must have `isSuperOwner` **and** 2FA enabled. No tenant role (OWNER included) can reach these routes.

| Action                                   | Super Owner | Tenant roles |
|------------------------------------------|-------------|--------------|
| View platform overview                   | ✅          | ❌           |
| List / create tenants                    | ✅          | ❌           |
| View tenant detail (members, usage)      | ✅          | ❌           |
| Change a tenant's plan                   | ✅          | ❌           |
| Suspend / reactivate a tenant            | ✅          | ❌           |
| View / edit plan limits                  | ✅          | ❌           |

**Suspended tenants:** `TenantGuard` rejects every tenant route with 403 `TENANT_SUSPENDED` (status cached for at most 30 s, cleared on change). Login and refresh already exclude inactive tenants. LINE webhooks still store messages, and the AI agent skips with `tenant_suspended`.

---

## Conversations & Inbox (Stage 3)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View All Conversations        | ✅    | ✅    | ⚡    | 👁  | ❌     |
| View Assigned Conversations   | ✅    | ✅    | ✅    | 👁  | ❌     |
| Reply to Conversation         | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Assign Conversation to Agent  | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Reassign Conversation         | ✅    | ✅    | ❌    | ❌  | ❌     |
| Close Conversation            | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Reopen Conversation           | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Add Tag to Conversation       | ✅    | ✅    | ✅    | ❌  | ❌     |
| Manage Conversation Tags      | ✅    | ✅    | ❌    | ❌  | ❌     |
| Remove Tag from Conversation  | ✅    | ✅    | ✅    | ❌  | ❌     |
| Set Priority                  | ✅    | ✅    | ✅    | ❌  | ❌     |
| View Internal Notes           | ✅    | ✅    | ✅    | 👁  | ❌     |
| Add Internal Note             | ✅    | ✅    | ✅    | ❌  | ❌     |
| Delete Internal Note          | ✅    | ✅    | ✅    | ❌  | ❌     |
| Create Saved Reply Lite       | ✅    | ✅    | ❌    | ❌  | ❌     |
| Edit Saved Reply Lite         | ✅    | ✅    | ❌    | ❌  | ❌     |
| Delete Saved Reply Lite       | ✅    | ✅    | ❌    | ❌  | ❌     |
| Use Saved Reply Lite          | ✅    | ✅    | ✅    | 👁  | ❌     |
| Change Inbox Language         | ✅    | ✅    | ✅    | ✅  | ❌     |
| Delete Message (own)          | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Delete Any Message            | ✅    | ✅    | ❌    | ❌  | ❌     |

> ⚡ Own Only = only conversations assigned to themselves

---

## Customer CRM (Stage 4)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View Customer Profile         | ✅    | ✅    | ✅    | 👁  | ❌     |
| Edit Customer Profile         | ✅    | ✅    | ✅    | ❌  | ❌     |
| Add Customer Note             | ✅    | ✅    | ✅    | ✅  | ❌     |
| Add Customer Tag              | ✅    | ✅    | ✅    | ❌  | ❌     |
| Merge Customer Profiles       | ✅    | ✅    | ❌    | ❌  | ❌     |
| Export Customer Data          | ✅    | ✅    | ❌    | ❌  | ❌     |

---

## Knowledge Base (Stage 5)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Create KB Article             | ✅    | ✅    | ✅    | ❌  | ❌     |
| Edit KB Article               | ✅    | ✅    | ⚡    | ❌  | ❌     |
| Delete KB Article             | ✅    | ✅    | ❌    | ❌  | ❌     |
| View KB Articles              | ✅    | ✅    | ✅    | ✅  | ✅     |
| Create Saved Reply            | ✅    | ✅    | ✅    | ❌  | ❌     |
| Use Saved Reply               | ✅    | ✅    | ✅    | ❌  | ❌     |

---

## Reports & Analytics (Stage 6-7)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View Dashboard                | ✅    | ✅    | ⚡    | 👁  | ✅     |
| View Team Reports             | ✅    | ✅    | ❌    | 👁  | 👁     |
| View Own KPI                  | ✅    | ✅    | ✅    | ❌  | ❌     |
| View All Agent KPIs           | ✅    | ✅    | ❌    | 👁  | ❌     |
| Export Reports                | ✅    | ✅    | ❌    | 👁  | ❌     |

---

## QC Center (Stage 8)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Review Conversation           | ✅    | ✅    | ❌    | ✅  | ❌     |
| Score Conversation            | ✅    | ✅    | ❌    | ✅  | ❌     |
| Add QC Feedback               | ✅    | ✅    | ❌    | ✅  | ❌     |
| View Own QC Score             | ✅    | ✅    | ✅    | ❌  | ❌     |
| View All QC Scores            | ✅    | ✅    | ❌    | ✅  | ❌     |
| Dispute QC Score              | ✅    | ✅    | ✅    | ❌  | ❌     |

---

## Audit Logs (Stage 9)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View Audit Logs               | ✅    | ✅    | ❌    | ❌  | ❌     |
| Export Audit Logs             | ✅    | ❌    | ❌    | ❌  | ❌     |
| Delete Audit Logs             | ❌    | ❌    | ❌    | ❌  | ❌     |

> Audit logs are IMMUTABLE. No role can delete them.

---

## Billing Lite (Stage 1)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View Plan & Usage             | โ…    | โ…    | โ    | โ  | โ     |
| Change Plan (manual MVP)      | โ…    | โ    | โ    | โ  | โ     |

---

## Automation (Stage 10)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Create Automation Rule        | ✅    | ✅    | ❌    | ❌  | ❌     |
| Edit Automation Rule          | ✅    | ✅    | ❌    | ❌  | ❌     |
| Delete Automation Rule        | ✅    | ✅    | ❌    | ❌  | ❌     |
| View Automation Rules         | ✅    | ✅    | 👁    | ❌  | ❌     |
| Toggle Automation On/Off      | ✅    | ✅    | ❌    | ❌  | ❌     |

---

## Billing (Stage 17)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| View Subscription             | ✅    | ✅    | ❌    | ❌  | ❌     |
| Change Plan                   | ✅    | ❌    | ❌    | ❌  | ❌     |
| View Invoices                 | ✅    | ✅    | ❌    | ❌  | ❌     |
| Cancel Subscription           | ✅    | ❌    | ❌    | ❌  | ❌     |
| Update Payment Method         | ✅    | ❌    | ❌    | ❌  | ❌     |

---

## AI Features (Stage 12-16)

| Action                        | OWNER | ADMIN | AGENT | QC  | VIEWER |
|-------------------------------|-------|-------|-------|-----|--------|
| Use AI Reply Suggestion       | ✅    | ✅    | ✅    | ❌  | ❌     |
| Enable/Disable AI Copilot     | ✅    | ✅    | ❌    | ❌  | ❌     |
| Upload RAG Documents          | ✅    | ✅    | ❌    | ❌  | ❌     |
| Configure AI Agent            | ✅    | ✅    | ❌    | ❌  | ❌     |
| View AI QA Scores             | ✅    | ✅    | ⚡    | ✅  | ❌     |

---

## Full AI Agent (Stage 11)

| Action                                   | OWNER | ADMIN | AGENT | QC  | VIEWER | Route | Audit |
|------------------------------------------|-------|-------|-------|-----|--------|-------|-------|
| Take over a conversation from the AI     | ✅    | ✅    | ✅    | ❌  | ❌     | `POST /inbox/conversations/:id/takeover` | `CONVERSATION_TAKEN_OVER` |
| Hand a conversation back to the AI       | ✅    | ✅    | ✅    | ❌  | ❌     | `POST /inbox/conversations/:id/handback` | `AI_HANDBACK_TO_AI` |
| Filter inbox by handler / handoff view   | ✅    | ✅    | ✅    | 👁  | ❌     | `GET /inbox/conversations?handler=&view=handoff` | — |
| View AI agent settings                   | ✅    | ✅    | ❌    | ❌  | ❌     | `GET /ai/agent/settings` | — |
| Edit AI agent settings                   | ✅    | ✅    | ❌    | ❌  | ❌     | `PATCH /ai/agent/settings` | `AI_AGENT_SETTINGS_UPDATED` |
| View AI agent runs                       | ✅    | ✅    | ❌    | 👁  | ❌     | `GET /ai/agent/runs` | — |
| Test the AI agent (sandbox, no LINE send)| ✅    | ✅    | ❌    | ❌  | ❌     | `POST /ai/agent/test` | — (uses 1 AI credit) |
| Set own availability (ONLINE/AWAY/OFFLINE)| ✅   | ✅    | ✅    | ❌  | ❌     | `PATCH /users/me/availability` | `MEMBER_AVAILABILITY_CHANGED` |
| List / search customers                  | ✅    | ✅    | ✅    | 👁  | ❌     | `GET /customers` | — |
| Edit customer (incl. attributes, notes)  | ✅    | ✅    | ✅    | ❌  | ❌     | `PATCH /customers/:id` | `CUSTOMER_UPDATED` |
| View AI agent report                     | ✅    | ✅    | ❌    | 👁  | 👁     | `GET /reporting/ai-agent` | — |

Notes:

- A person replying through `POST /line/conversations/:id/reply` while the AI holds the chat (or while it is unassigned) also takes it over (`CONVERSATION_TAKEN_OVER`, `trigger: "human_reply"`).
- The AI agent acts with `userId = null` and `metadata.actor = "ai"` in every audit entry it writes (`AI_HANDOFF_TO_HUMAN`, `AI_TOOL_EXECUTED`, `AI_TOOL_FAILED`, `CONVERSATION_TAG_ADDED`, `CUSTOMER_UPDATED`, `CONVERSATION_STATUS_CHANGED`, `CONVERSATION_ASSIGNED`).
- AI tools only receive `tenantId` / `conversationId` from the job context. Tool arguments are validated with class-validator DTOs that accept no ids; any extra property fails validation and the agent hands off (`tool_failure`).
- The AI never overwrites a customer field a person changed in the last 24 hours (read from `CUSTOMER_UPDATED` audit entries with a `userId`).

---

## Implementation Notes

```typescript
// NestJS Guard implementation reference

@Injectable()
export class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.get<Role[]>('roles', context.getHandler());
    const { user } = context.switchToHttp().getRequest();
    return requiredRoles.some(role => user.role === role || user.role === Role.OWNER);
  }
}

// Usage on controller
@Roles(Role.ADMIN, Role.OWNER)
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Delete(':id')
remove(@Param('id') id: string) { ... }
```

---

_Last updated: 2026 | Part of Stage 0 Architecture docs_
