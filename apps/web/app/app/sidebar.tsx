"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { Locale } from "../lib/i18n";
import { isNavItemActive, navGroupsForRole } from "../lib/nav-config";
import { resolveSettingsTab } from "../lib/settings-rbac";

const COLLAPSE_STORAGE_KEY = "chatwai.sidebarCollapsed";

type SidebarProps = {
  role: string | null;
  locale: Locale;
  isLoading: boolean;
};

export function Sidebar({ role, locale, isLoading }: Readonly<SidebarProps>) {
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1");
  }, []);

  function toggleCollapsed(): void {
    setCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }

  const groups = navGroupsForRole(role);
  const activeSettingsTab =
    pathname === "/app/settings" ? resolveSettingsTab(searchParams?.get("tab") ?? null, role) : null;
  const toggleLabel = collapsed
    ? locale === "th" ? "ขยายเมนู" : "Expand menu"
    : locale === "th" ? "ย่อเมนู" : "Collapse menu";
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <nav
      aria-label="Primary"
      data-collapsed={collapsed ? "true" : "false"}
      className={`flex shrink-0 flex-col border-r border-border bg-card ${collapsed ? "w-14" : "w-60"}`}
    >
      <div className={`flex h-14 shrink-0 items-center border-b border-border ${collapsed ? "justify-center" : "justify-between px-4"}`}>
        {!collapsed && <span className="font-heading text-sm font-medium text-foreground">Chat-Wai</span>}
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={toggleLabel}
          title={toggleLabel}
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <ToggleIcon aria-hidden="true" size={16} strokeWidth={1.5} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4">
        {isLoading
          ? Array.from({ length: 5 }, (_, index) => (
              <span
                key={`nav-skeleton-${index}`}
                aria-hidden="true"
                data-nav-skeleton=""
                className="mt-2 h-9 rounded-md bg-secondary"
              />
            ))
          : groups.map((group) => (
              <div key={group.id} className="mt-6 first:mt-4">
                {!collapsed && (
                  <p className="mb-2 px-3 text-xs text-muted-light">{group.label[locale]}</p>
                )}
                <ul className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = isNavItemActive(item, pathname, activeSettingsTab);
                    const label = item.label[locale];
                    return (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          aria-label={label}
                          aria-current={active ? "page" : undefined}
                          title={collapsed ? label : undefined}
                          className={`flex h-9 items-center gap-2.5 rounded-md text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
                            collapsed ? "justify-center" : "px-3"
                          } ${
                            active
                              ? "bg-secondary text-foreground shadow-[inset_0_0_0_1px_var(--card-border)]"
                              : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                          }`}
                        >
                          <Icon aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" />
                          {!collapsed && <span className="truncate">{label}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
      </div>
    </nav>
  );
}
