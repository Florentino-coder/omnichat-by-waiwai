"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Search, X } from "lucide-react";
import { Button } from "@omnichat/ui";
import { apiFetch } from "../../lib/api-client";
import { useSuperOwnerGate } from "../../lib/use-super-owner-gate";
import { ConsolePage, GateFallback, StatusDot, formatDate, formatInt, inputClass, usePlanIds } from "../console-ui";

type TenantRow = {
  id: string;
  name: string;
  slug: string;
  planId: string;
  isActive: boolean;
  createdAt: string;
  userCount: number;
};

type StatusFilter = "all" | "active" | "suspended";

const PAGE_SIZE = 20;

export default function TenantsPage() {
  const { isLoading, isReady } = useSuperOwnerGate();
  const planIds = usePlanIds(isReady);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [isLoadingTenants, setIsLoadingTenants] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadTenants = useCallback(async () => {
    setIsLoadingTenants(true);
    setError(null);
    try {
      const data = await apiFetch<TenantRow[]>("/api/v1/super-admin/tenants");
      setTenants(Array.isArray(data) ? data : []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load tenants");
    } finally {
      setIsLoadingTenants(false);
    }
  }, []);

  useEffect(() => {
    if (isReady) void loadTenants();
  }, [isReady, loadTenants]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return tenants.filter((tenant) => {
      if (status === "active" && !tenant.isActive) return false;
      if (status === "suspended" && tenant.isActive) return false;
      return !query || tenant.name.toLowerCase().includes(query) || tenant.slug.toLowerCase().includes(query);
    });
  }, [search, status, tenants]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (isLoading || !isReady) {
    return <GateFallback />;
  }

  return (
    <ConsolePage
      title="Tenants"
      description={`${formatInt(tenants.length)} on the platform`}
      actions={
        <Button type="button" onClick={() => setIsCreateOpen(true)}>
          <Plus aria-hidden="true" size={16} strokeWidth={1.5} className="mr-1.5" />
          New tenant
        </Button>
      }
    >
      {notice ? (
        <p role="status" className="rounded-md border border-border bg-card px-4 py-3 text-sm text-foreground">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block w-full sm:w-72">
          <span className="sr-only">Search tenants</span>
          <Search aria-hidden="true" size={16} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-light" />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Name or slug"
            className={`${inputClass} pl-9`}
          />
        </label>
        <div role="group" aria-label="Status" className="flex rounded-md border border-border bg-card p-0.5">
          {(["all", "active", "suspended"] as StatusFilter[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={status === option}
              onClick={() => {
                setStatus(option);
                setPage(1);
              }}
              className={`h-8 rounded px-3 text-sm capitalize transition-colors ${
                status === option ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-secondary text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-normal">Tenant</th>
              <th scope="col" className="hidden px-4 py-2.5 font-normal md:table-cell">Slug</th>
              <th scope="col" className="px-4 py-2.5 font-normal">Plan</th>
              <th scope="col" className="px-4 py-2.5 text-right font-normal">Members</th>
              <th scope="col" className="px-4 py-2.5 font-normal">Status</th>
              <th scope="col" className="hidden px-4 py-2.5 font-normal sm:table-cell">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((tenant) => (
              <tr key={tenant.id} className="transition-colors hover:bg-secondary">
                <td className="px-4 py-3">
                  <Link href={`/super-admin/tenants/${tenant.id}`} className="text-foreground hover:underline">
                    {tenant.name}
                  </Link>
                </td>
                <td className="hidden px-4 py-3 font-mono text-xs text-muted-foreground md:table-cell">{tenant.slug}</td>
                <td className="px-4 py-3 font-mono text-xs text-foreground">{tenant.planId}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatInt(tenant.userCount)}</td>
                <td className="px-4 py-3"><StatusDot active={tenant.isActive} /></td>
                <td className="hidden px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums sm:table-cell">{formatDate(tenant.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isLoadingTenants ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading tenants</p>
        ) : error ? (
          <p role="alert" className="px-4 py-8 text-center text-sm text-danger">{error}</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {tenants.length === 0 ? "No tenants yet. Create the first one" : "No tenants match these filters"}
          </p>
        ) : null}
      </div>

      {pageCount > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3 text-sm">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {currentPage} / {pageCount}
          </span>
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="h-8 rounded-md border border-border bg-card px-3 transition-colors hover:bg-secondary disabled:opacity-50">
            Previous
          </button>
          <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="h-8 rounded-md border border-border bg-card px-3 transition-colors hover:bg-secondary disabled:opacity-50">
            Next
          </button>
        </nav>
      ) : null}

      {isCreateOpen ? (
        <CreateTenantDialog
          planIds={planIds}
          onClose={() => setIsCreateOpen(false)}
          onCreated={(message) => {
            setIsCreateOpen(false);
            setNotice(message);
            void loadTenants();
          }}
        />
      ) : null}
    </ConsolePage>
  );
}

function CreateTenantDialog({
  planIds,
  onClose,
  onCreated
}: {
  planIds: string[];
  onClose: () => void;
  onCreated: (message: string) => void;
}) {
  const [tenantName, setTenantName] = useState("");
  const [planId, setPlanId] = useState(planIds[0] ?? "free");
  const [ownerDisplayName, setOwnerDisplayName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape" && !isSubmitting) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isSubmitting, onClose]);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);
    if (!tenantName.trim() || !ownerEmail.trim() || !ownerDisplayName.trim() || !ownerPassword) {
      setError("Fill in every required field");
      return;
    }
    if (ownerPassword.length < 8) {
      setError("Owner password must be at least 8 characters");
      return;
    }
    setIsSubmitting(true);
    try {
      await apiFetch("/api/v1/super-admin/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantName: tenantName.trim(),
          ownerEmail: ownerEmail.trim(),
          ownerDisplayName: ownerDisplayName.trim(),
          ownerPassword,
          planId,
          ...(ownerUsername.trim() ? { ownerUsername: ownerUsername.trim() } : {})
        })
      });
      onCreated(`Created ${tenantName.trim()} with owner ${ownerDisplayName.trim()}`);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the tenant");
    } finally {
      setIsSubmitting(false);
    }
  }

  const field = (id: string, label: string, input: React.ReactNode) => (
    <label htmlFor={id} className="block space-y-1.5 text-sm">
      <span className="text-foreground">{label}</span>
      {input}
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="create-tenant-title" className="w-full max-w-md rounded-lg border border-border bg-card p-6">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="create-tenant-title" className="text-lg font-medium text-foreground">New tenant</h2>
            <p className="text-sm text-muted-foreground">Creates the workspace and its owner account</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={isSubmitting} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary">
            <X aria-hidden="true" size={16} strokeWidth={1.5} />
          </button>
        </div>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          {field("tenantName", "Business name", <input id="tenantName" value={tenantName} onChange={(e) => setTenantName(e.target.value)} disabled={isSubmitting} className={inputClass} />)}
          {field(
            "planId",
            "Plan",
            <select id="planId" value={planId} onChange={(e) => setPlanId(e.target.value)} disabled={isSubmitting} className={`${inputClass} font-mono`}>
              {planIds.map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
          )}
          <div className="space-y-4 border-t border-border pt-4">
            {field("ownerDisplayName", "Owner name", <input id="ownerDisplayName" value={ownerDisplayName} onChange={(e) => setOwnerDisplayName(e.target.value)} disabled={isSubmitting} className={inputClass} />)}
            {field("ownerEmail", "Owner email", <input id="ownerEmail" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} disabled={isSubmitting} className={inputClass} />)}
            {field("ownerUsername", "Owner username (optional)", <input id="ownerUsername" value={ownerUsername} onChange={(e) => setOwnerUsername(e.target.value)} disabled={isSubmitting} className={inputClass} />)}
            {field("ownerPassword", "Owner password", <input id="ownerPassword" type="password" value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} disabled={isSubmitting} autoComplete="new-password" className={inputClass} />)}
          </div>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Creating" : "Create tenant"}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
