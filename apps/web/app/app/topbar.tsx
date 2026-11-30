"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api-client";
import type { Locale } from "../lib/i18n";
import { isOwnerOrAdmin } from "../lib/settings-rbac";
import { UserMenu } from "./user-menu";
import { AvailabilityMenu } from "./availability-menu";

type TenantSummary = { id: string; name: string };
type AiUsageSummary = { used: number; limit: number; planId: string };

type TopbarProps = {
  role: string | null;
  locale: Locale;
  onToggleLocale: () => void;
};

const numberFormat = new Intl.NumberFormat("en-US");

export function Topbar({ role, locale, onToggleLocale }: Readonly<TopbarProps>) {
  const [tenantName, setTenantName] = useState<string | null>(null);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);
  const canSeeUsage = isOwnerOrAdmin(role);
  const receivesHandoffs = role === "OWNER" || role === "ADMIN" || role === "AGENT";

  useEffect(() => {
    let active = true;
    apiFetch<TenantSummary>("/api/v1/tenants/me")
      .then((tenant) => {
        if (active) setTenantName(tenant?.name ?? null);
      })
      .catch(() => {
        if (active) setTenantName(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!canSeeUsage) {
      setUsage(null);
      return;
    }
    let active = true;
    apiFetch<AiUsageSummary>("/api/v1/inbox/ai-usage")
      .then((data) => {
        if (active) setUsage(data ?? null);
      })
      .catch(() => {
        if (active) setUsage(null);
      });
    return () => {
      active = false;
    };
  }, [canSeeUsage]);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-6">
      <div className="flex min-w-0 items-center gap-3">
        <p className="truncate text-sm font-medium text-foreground" data-testid="topbar-workspace">
          {tenantName ?? "Chat-Wai"}
        </p>
        {usage && (
          <p className="hidden shrink-0 text-xs text-muted-foreground sm:block" data-testid="topbar-usage">
            <span className="capitalize">{usage.planId}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              {numberFormat.format(usage.used)}/{numberFormat.format(usage.limit)}
            </span>{" "}
            {locale === "th" ? "เครดิต AI" : "AI credits"}
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        {receivesHandoffs ? <AvailabilityMenu locale={locale} /> : null}
        <button
          type="button"
          onClick={onToggleLocale}
          aria-label={locale === "th" ? "Switch to English" : "เปลี่ยนเป็นภาษาไทย"}
          className="h-8 rounded-md border border-border bg-card px-3 font-mono text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {locale === "th" ? "EN" : "TH"}
        </button>
        <UserMenu />
      </div>
    </header>
  );
}
