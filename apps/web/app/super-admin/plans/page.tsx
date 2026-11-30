"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@omnichat/ui";
import { apiFetch } from "../../lib/api-client";
import { useSuperOwnerGate } from "../../lib/use-super-owner-gate";
import { ConsolePage, GateFallback, formatInt, limitError, type PlanLimitView } from "../console-ui";

const LIMIT_FIELDS = [
  { key: "maxAgents", label: "Members", min: 1, max: 10000 },
  { key: "maxWorkspaces", label: "Workspaces", min: 1, max: 1000 },
  { key: "maxAiCreditsPerMonth", label: "AI credits / month", min: 0, max: 10_000_000 },
  { key: "maxIntegrations", label: "Integrations", min: 0, max: 1000 }
] as const;

type LimitKey = (typeof LIMIT_FIELDS)[number]["key"];
type Drafts = Record<string, Record<LimitKey, string>>;

function toDraft(plan: PlanLimitView): Record<LimitKey, string> {
  return {
    maxAgents: String(plan.maxAgents),
    maxWorkspaces: String(plan.maxWorkspaces),
    maxAiCreditsPerMonth: String(plan.maxAiCreditsPerMonth),
    maxIntegrations: String(plan.maxIntegrations)
  };
}

export default function PlansPage() {
  const { isLoading, isReady } = useSuperOwnerGate();
  const [plans, setPlans] = useState<PlanLimitView[]>([]);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<PlanLimitView[]>("/api/v1/super-admin/plans");
      const list = Array.isArray(data) ? data : [];
      setPlans(list);
      setDrafts(Object.fromEntries(list.map((plan) => [plan.planId, toDraft(plan)])));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load plans");
    }
  }, []);

  useEffect(() => {
    if (isReady) void load();
  }, [isReady, load]);

  if (isLoading || !isReady) {
    return <GateFallback />;
  }

  async function save(plan: PlanLimitView): Promise<void> {
    const draft = drafts[plan.planId];
    const original = toDraft(plan);
    const body: Partial<Record<LimitKey, number>> = {};
    for (const field of LIMIT_FIELDS) {
      if (draft[field.key] !== original[field.key]) body[field.key] = Number(draft[field.key]);
    }
    setSaving(plan.planId);
    setSaved(null);
    setRowError((current) => ({ ...current, [plan.planId]: "" }));
    try {
      await apiFetch(`/api/v1/super-admin/plans/${encodeURIComponent(plan.planId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      await load();
      setSaved(plan.planId);
    } catch (saveError) {
      setRowError((current) => ({
        ...current,
        [plan.planId]: saveError instanceof Error ? saveError.message : "Could not save"
      }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <ConsolePage title="Plans" description="Limits apply to every tenant on the plan right away. Each change is written to those tenants' audit logs">
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {!error && plans.length === 0 ? <p className="text-sm text-muted-foreground">No plans yet</p> : null}
      <div className="space-y-3">
        {plans.map((plan) => {
          const draft = drafts[plan.planId] ?? toDraft(plan);
          const original = toDraft(plan);
          const errors = LIMIT_FIELDS.map((field) => limitError(draft[field.key], field.min, field.max));
          const dirty = LIMIT_FIELDS.some((field) => draft[field.key] !== original[field.key]);
          return (
            <section key={plan.planId} data-testid={`plan-${plan.planId}`} className="rounded-lg border border-border bg-card p-5">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-mono text-base text-foreground">{plan.planId}</h2>
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">{formatInt(plan.tenantCount ?? 0)}</span> tenants
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {LIMIT_FIELDS.map((field, index) => (
                  <label key={field.key} className="space-y-1.5 text-sm">
                    <span className="text-foreground">{field.label}</span>
                    <input
                      inputMode="numeric"
                      aria-label={`${plan.planId} ${field.label}`}
                      value={draft[field.key]}
                      onChange={(event) =>
                        setDrafts((current) => ({
                          ...current,
                          [plan.planId]: { ...draft, [field.key]: event.target.value }
                        }))
                      }
                      className="h-10 w-full rounded-md border border-border bg-card px-3 font-mono text-sm tabular-nums text-foreground focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    />
                    {errors[index] ? <span className="block text-xs text-danger">{errors[index]}</span> : null}
                  </label>
                ))}
              </div>
              <div className="mt-4 flex items-center gap-3">
                <Button
                  type="button"
                  onClick={() => void save(plan)}
                  disabled={!dirty || errors.some(Boolean) || saving === plan.planId}
                >
                  {saving === plan.planId ? "Saving" : "Save limits"}
                </Button>
                {saved === plan.planId ? <p role="status" className="text-sm text-success">Saved</p> : null}
                {rowError[plan.planId] ? <p role="alert" className="text-sm text-danger">{rowError[plan.planId]}</p> : null}
              </div>
            </section>
          );
        })}
      </div>
    </ConsolePage>
  );
}
