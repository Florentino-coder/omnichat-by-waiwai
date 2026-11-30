"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@omnichat/ui";
import { apiFetch } from "../../../lib/api-client";
import { ConsolePage, StatusDot, formatDate, formatInt, inputClass, usePlanIds, type PlanLimitView } from "../../console-ui";

export type TenantDetail = {
  tenant: { id: string; name: string; slug: string; planId: string; isActive: boolean; trialEndsAt: string | null; createdAt: string };
  limits: PlanLimitView | null;
  usage: {
    workspaces: number;
    agents: number;
    lineChannels: number;
    aiCreditsUsed: number | null;
    aiCreditsLimit: number | null;
  };
  activity30d: {
    inboundMessages: number;
    outboundMessages: number;
    conversations: number;
    aiConversations: number | null;
    aiResolutionRate: number | null;
    handoffs: number | null;
  };
  members: Array<{ id: string; role: string; joinedAt: string; userId: string; email: string; displayName: string }>;
  lineChannels: Array<{ id: string; name: string; lineChannelId: string; isActive: boolean; createdAt: string }>;
};

export function TenantDetailView({ id }: { id: string }) {
  const planIds = usePlanIds(true);
  const [detail, setDetail] = useState<TenantDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await apiFetch<TenantDetail>(`/api/v1/super-admin/tenants/${encodeURIComponent(id)}`));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load the tenant");
    }
  }, [id]);

  useEffect(() => {
    if (id) void load();
  }, [id, load]);

  const back = (
    <Link href="/super-admin/tenants" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft aria-hidden="true" size={16} strokeWidth={1.5} />
      All tenants
    </Link>
  );

  if (loadError) {
    return (
      <ConsolePage title="Tenant" actions={back}>
        <p role="alert" className="text-sm text-danger">{loadError}</p>
      </ConsolePage>
    );
  }
  if (!detail) {
    return (
      <ConsolePage title="Tenant" actions={back}>
        <p className="text-sm text-muted-foreground">Loading tenant</p>
      </ConsolePage>
    );
  }

  const { tenant, limits, usage, activity30d } = detail;

  return (
    <ConsolePage title={tenant.name} description={`${tenant.slug} · created ${formatDate(tenant.createdAt)}`} actions={back}>
      <div className="grid gap-3 lg:grid-cols-3">
        <PlanCard tenantId={tenant.id} planId={tenant.planId} planIds={planIds} onChanged={load} />
        <StatusCard tenantId={tenant.id} isActive={tenant.isActive} onChanged={load} />
        <section className="rounded-lg border border-border bg-card p-5">
          <h2 className="mb-3 text-base font-medium text-foreground">Usage</h2>
          <dl className="space-y-2 text-sm">
            <UsageRow label="AI credits this month" used={usage.aiCreditsUsed} limit={usage.aiCreditsLimit} />
            <UsageRow label="Members" used={usage.agents} limit={limits?.maxAgents ?? null} />
            <UsageRow label="Workspaces" used={usage.workspaces} limit={limits?.maxWorkspaces ?? null} />
            <UsageRow label="LINE channels" used={usage.lineChannels} limit={null} />
          </dl>
        </section>
      </div>

      <section data-testid="tenant-activity" className="rounded-lg border border-border bg-card p-5">
        <h2 className="mb-4 text-base font-medium text-foreground">Last 30 days</h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Figure label="Messages in" value={formatInt(activity30d.inboundMessages)} />
          <Figure label="Messages out" value={formatInt(activity30d.outboundMessages)} />
          <Figure label="New chats" value={formatInt(activity30d.conversations)} />
          <Figure label="Chats with AI" value={formatInt(activity30d.aiConversations)} />
          <Figure
            label="Closed by AI"
            value={activity30d.aiResolutionRate == null ? "—" : `${Math.round(activity30d.aiResolutionRate * 100)}%`}
            accent
          />
          <Figure label="Handoffs" value={formatInt(activity30d.handoffs)} />
        </dl>
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <h2 className="px-5 pb-3 pt-5 text-base font-medium text-foreground">Members</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border border-t border-border">
              {detail.members.map((member) => (
                <tr key={member.id}>
                  <td className="px-5 py-2.5">
                    <span className="block text-foreground">{member.displayName}</span>
                    <span className="block text-xs text-muted-foreground">{member.email}</span>
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-xs text-muted-foreground">{member.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {detail.members.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">No members</p> : null}
        </section>
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <h2 className="px-5 pb-3 pt-5 text-base font-medium text-foreground">LINE channels</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border border-t border-border">
              {detail.lineChannels.map((channel) => (
                <tr key={channel.id}>
                  <td className="px-5 py-2.5">
                    <span className="block text-foreground">{channel.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{channel.lineChannelId}</span>
                  </td>
                  <td className="px-5 py-2.5 text-right">
                    <span className={`text-xs ${channel.isActive ? "text-muted-foreground" : "text-danger"}`}>
                      {channel.isActive ? "Connected" : "Off"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {detail.lineChannels.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">No LINE channel connected</p> : null}
        </section>
      </div>
    </ConsolePage>
  );
}

function PlanCard({ tenantId, planId, planIds, onChanged }: { tenantId: string; planId: string; planIds: string[]; onChanged: () => Promise<void> }) {
  const [draft, setDraft] = useState(planId);
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const options = planIds.includes(planId) ? planIds : [planId, ...planIds];

  useEffect(() => setDraft(planId), [planId]);

  async function save(): Promise<void> {
    setState("saving");
    try {
      await apiFetch(`/api/v1/super-admin/tenants/${encodeURIComponent(tenantId)}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: draft })
      });
      await onChanged();
      setState("idle");
    } catch {
      setState("error");
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-5">
      <h2 className="text-base font-medium text-foreground">Plan</h2>
      <label className="block space-y-1.5 text-sm">
        <span className="sr-only">Plan</span>
        <select aria-label="Plan" value={draft} onChange={(event) => setDraft(event.target.value)} className={`${inputClass} font-mono`}>
          {options.map((id) => (
            <option key={id} value={id}>{id}</option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => void save()} disabled={draft === planId || state === "saving"}>
          {state === "saving" ? "Saving" : "Change plan"}
        </Button>
        {state === "error" ? <p role="alert" className="text-sm text-danger">Could not change the plan</p> : null}
      </div>
    </section>
  );
}

function StatusCard({ tenantId, isActive, onChanged }: { tenantId: string; isActive: boolean; onChanged: () => Promise<void> }) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);

  async function change(nextActive: boolean): Promise<void> {
    setState("saving");
    setError(null);
    try {
      await apiFetch(`/api/v1/super-admin/tenants/${encodeURIComponent(tenantId)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextActive ? { isActive: true } : { isActive: false, reason: reason.trim() })
      });
      setIsConfirming(false);
      setReason("");
      await onChanged();
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Could not change the status");
    } finally {
      setState("idle");
    }
  }

  return (
    <section data-testid="tenant-status" className="space-y-3 rounded-lg border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium text-foreground">Status</h2>
        <StatusDot active={isActive} />
      </div>
      {isActive ? (
        isConfirming ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Members are signed out of every request within 30 seconds. LINE messages are still stored, and AI stops replying.
            </p>
            <label className="block space-y-1.5 text-sm">
              <span className="text-foreground">Reason</span>
              <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="Shown in the tenant's audit log" />
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="danger" onClick={() => void change(false)} disabled={reason.trim().length < 3 || state === "saving"}>
                {state === "saving" ? "Suspending" : "Suspend tenant"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setIsConfirming(false)} disabled={state === "saving"}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setIsConfirming(true)}>
            Suspend
          </Button>
        )
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Members cannot use the workspace and AI does not reply.</p>
          <Button type="button" onClick={() => void change(true)} disabled={state === "saving"}>
            {state === "saving" ? "Reactivating" : "Reactivate tenant"}
          </Button>
        </div>
      )}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}

function UsageRow({ label, used, limit }: { label: string; used: number | null; limit: number | null }) {
  const over = used != null && limit != null && limit > 0 && used >= limit;
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`font-mono tabular-nums ${over ? "text-danger" : "text-foreground"}`}>
        {formatInt(used)}
        {limit != null ? <span className="text-muted-light"> / {formatInt(limit)}</span> : null}
      </dd>
    </div>
  );
}

function Figure({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`font-mono text-xl tabular-nums ${accent ? "text-primary" : "text-foreground"}`}>{value}</dd>
    </div>
  );
}
