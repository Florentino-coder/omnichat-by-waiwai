"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../lib/api-client";
import { useSuperOwnerGate } from "../lib/use-super-owner-gate";
import { ConsolePage, GateFallback, StatusDot, formatInt } from "./console-ui";

type Overview = {
  tenants: { active: number; suspended: number; total: number };
  messages30d: number;
  ai: {
    creditsConsumedMonth: number;
    calls24h: number;
    successRate: number;
    byProvider: Array<{ provider: string; providerLabel: string; count: number; avgLatencyMs: number }>;
  };
  topTenants: Array<{ id: string; name: string; planId: string; isActive: boolean; messages30d: number }>;
};

export default function PlatformOverviewPage() {
  const { isLoading, isReady } = useSuperOwnerGate();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isReady) return;
    let active = true;
    apiFetch<Overview>("/api/v1/super-admin/overview")
      .then((data) => {
        if (active) setOverview(data);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load the overview");
      });
    return () => {
      active = false;
    };
  }, [isReady]);

  if (isLoading || !isReady) {
    return <GateFallback />;
  }

  const topMessages = Math.max(1, ...(overview?.topTenants.map((tenant) => tenant.messages30d) ?? [1]));

  return (
    <ConsolePage title="Platform overview" description="Every tenant on Chat-Wai, last 30 days">
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active tenants" value={formatInt(overview?.tenants.active)} detail={overview ? `${formatInt(overview.tenants.suspended)} suspended` : null} />
        <Stat label="Messages, 30 days" value={formatInt(overview?.messages30d)} />
        <Stat label="AI credits this month" value={formatInt(overview?.ai.creditsConsumedMonth)} accent />
        <Stat
          label="AI calls, 24 h"
          value={formatInt(overview?.ai.calls24h)}
          detail={overview ? `${Math.round(overview.ai.successRate * 100)}% succeeded` : null}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <section data-testid="top-tenants" className="rounded-lg border border-border bg-card p-5 lg:col-span-2">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 className="text-base font-medium text-foreground">Busiest tenants</h2>
            <Link href="/super-admin/tenants" className="text-xs text-primary hover:underline">
              All tenants
            </Link>
          </div>
          {overview && overview.topTenants.length === 0 ? (
            <p className="text-sm text-muted-foreground">No messages in the last 30 days</p>
          ) : (
            <ul className="space-y-3">
              {(overview?.topTenants ?? []).map((tenant) => (
                <li key={tenant.id} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <Link href={`/super-admin/tenants/${tenant.id}`} className="flex min-w-0 items-center gap-2 text-foreground hover:underline">
                      <span className="truncate">{tenant.name}</span>
                      <span className="shrink-0 font-mono text-xs text-muted-light">{tenant.planId}</span>
                      {!tenant.isActive ? <StatusDot active={false} /> : null}
                    </Link>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{formatInt(tenant.messages30d)}</span>
                  </div>
                  <div className="h-1 rounded bg-secondary">
                    <div
                      className="h-1 rounded bg-muted-light"
                      style={{ width: `${Math.max((tenant.messages30d / topMessages) * 100, 2)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section data-testid="ai-providers" className="rounded-lg border border-border bg-card p-5">
          <h2 className="mb-4 text-base font-medium text-foreground">AI calls by provider, 24 h</h2>
          {overview && overview.ai.byProvider.length === 0 ? (
            <p className="text-sm text-muted-foreground">No AI calls in the last 24 hours</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="pb-2 font-normal">Provider</th>
                  <th scope="col" className="pb-2 text-right font-normal">Calls</th>
                  <th scope="col" className="pb-2 text-right font-normal">Avg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(overview?.ai.byProvider ?? []).map((provider) => (
                  <tr key={provider.provider}>
                    <td className="py-2 text-foreground">{provider.providerLabel}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{formatInt(provider.count)}</td>
                    <td className="py-2 text-right font-mono text-muted-foreground tabular-nums">{formatInt(provider.avgLatencyMs)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </ConsolePage>
  );
}

function Stat({ label, value, detail, accent = false }: { label: string; value: string; detail?: string | null; accent?: boolean }) {
  return (
    <div data-testid="platform-stat" className="space-y-1 rounded-lg border border-border bg-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`font-mono text-3xl tabular-nums ${accent ? "text-primary" : "text-foreground"}`}>{value}</p>
      {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
    </div>
  );
}
