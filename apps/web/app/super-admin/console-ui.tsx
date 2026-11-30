"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api-client";

export const FALLBACK_PLAN_IDS = ["free", "starter", "pro", "enterprise"];

export type PlanLimitView = {
  planId: string;
  maxWorkspaces: number;
  maxAgents: number;
  maxAiCreditsPerMonth: number;
  maxIntegrations: number;
  tenantCount?: number;
  updatedAt?: string;
};

const integer = new Intl.NumberFormat("en-US");

export function formatInt(value: number | null | undefined): string {
  return value == null || Number.isNaN(value) ? "—" : integer.format(value);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function GateFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-sm text-muted-foreground">Verifying authorization...</p>
    </div>
  );
}

export function ConsolePage({
  title,
  description,
  actions,
  children
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto">
      <section className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-heading text-2xl font-medium text-foreground">{title}</h1>
            {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
          </div>
          {actions}
        </div>
        {children}
      </section>
    </div>
  );
}

export function StatusDot({ active }: { active: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${active ? "bg-success" : "bg-danger"}`} />
      <span className={active ? "text-foreground" : "text-danger"}>{active ? "Active" : "Suspended"}</span>
    </span>
  );
}

/** Plan ids from the API, or the built-in four while it loads or if it fails. */
export function usePlanIds(enabled: boolean): string[] {
  const [planIds, setPlanIds] = useState<string[]>(FALLBACK_PLAN_IDS);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiFetch<PlanLimitView[]>("/api/v1/super-admin/plans")
      .then((plans) => {
        if (active && Array.isArray(plans) && plans.length > 0) {
          setPlanIds(plans.map((plan) => plan.planId));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [enabled]);
  return planIds;
}

/** Plan limit input check, same bounds as `UpdatePlanLimitDto`. */
export function limitError(value: string, min: number, max: number): string | null {
  if (!/^\d+$/.test(value.trim())) return "Whole number";
  const number = Number(value);
  if (number < min || number > max) return `${formatInt(min)}-${formatInt(max)}`;
  return null;
}

export const inputClass =
  "h-10 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-light focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60";
