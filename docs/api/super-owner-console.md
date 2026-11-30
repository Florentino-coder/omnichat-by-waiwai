# Super Owner Console API (Phase E)

All routes are under `/api/v1/super-admin`, use `JwtAuthGuard` + `SuperOwnerGuard` (Super Owner with 2FA), and answer with the standard envelope. Tenant roles get 403.

## `GET /overview`

```json
{
  "tenants": { "active": 8, "suspended": 2, "total": 10 },
  "messages30d": 15400,
  "ai": {
    "creditsConsumedMonth": 812,
    "calls24h": 40,
    "successRate": 0.95,
    "byProvider": [{ "provider": "gemini", "providerLabel": "Gemini", "count": 40, "avgLatencyMs": 900 }]
  },
  "topTenants": [{ "id": "…", "name": "ร้านขนม", "planId": "pro", "isActive": true, "messages30d": 900 }]
}
```

`topTenants` is the 10 tenants with the most messages in the last 30 days. AI numbers come from `AiMonitorService.getStats()`.

## `GET /tenants/:id`

`:id` must be a UUID (400 otherwise). 404 for unknown or deleted tenants.

```json
{
  "tenant": { "id": "…", "name": "ร้านขนม", "slug": "shop", "planId": "pro", "isActive": true, "trialEndsAt": null, "createdAt": "…" },
  "limits": { "planId": "pro", "maxWorkspaces": 3, "maxAgents": 10, "maxAiCreditsPerMonth": 5000, "maxIntegrations": 2, "updatedAt": "…" },
  "usage": { "workspaces": 1, "agents": 4, "lineChannels": 1, "aiCreditsUsed": 120, "aiCreditsLimit": 5000 },
  "activity30d": { "inboundMessages": 300, "outboundMessages": 280, "conversations": 45, "aiConversations": 30, "aiResolutionRate": 0.7, "handoffs": 9 },
  "members": [{ "id": "…", "role": "OWNER", "joinedAt": "…", "userId": "…", "email": "…", "displayName": "…" }],
  "lineChannels": [{ "id": "…", "name": "Main", "lineChannelId": "123", "isActive": true, "createdAt": "…" }]
}
```

`usage.agents` counts active memberships, the same as `GET /tenants/me/plan`. AI fields are `null` when AI usage or the AI agent report cannot be read.

## `PATCH /tenants/:id/status`

Body `{ "isActive": false, "reason": "ค้างชำระ" }` or `{ "isActive": true }`. `reason` (3-500 chars) is required to suspend. Writes `TENANT_SUSPENDED` or `TENANT_REACTIVATED` to the tenant's audit log with `{ name, reason? }`. A request that does not change the status returns `changed: false` and writes nothing.

While suspended:
- every tenant route returns 403 `TENANT_SUSPENDED` (`TenantGuard`, status cached at most 30 s and cleared on change)
- login and token refresh already skip inactive tenants
- LINE webhooks still store messages, and the AI agent skips them with `tenant_suspended`

## `GET /plans`

`PlanLimit` rows with `tenantCount` (tenants on each plan).

## `PATCH /plans/:planId`

Body: any of `maxWorkspaces` (1-1000), `maxAgents` (1-10000), `maxAiCreditsPerMonth` (0-10,000,000), `maxIntegrations` (0-1000). Only changed fields are saved. `AuditLog.tenantId` is required, so `PLAN_LIMIT_UPDATED` with `{ planId, changes: { field: { from, to } } }` is written to every tenant on the plan; with no tenants on it, the change goes to the server log only.

## Existing routes used by the console

`GET /tenants`, `POST /tenants`, `PATCH /tenants/:id/plan` (writes `PLAN_CHANGED`), `ai/*`, `backups/*`, `integrations/*`.
