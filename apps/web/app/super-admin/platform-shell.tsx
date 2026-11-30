"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Activity, Brain, Building2, Database, Gauge, Layers, LogOut, Plug, ShieldCheck } from "lucide-react";
import { logoutSession } from "../lib/api-client";

type PlatformNavItem = { href: string; label: string; icon: LucideIcon; exact?: boolean };

export const PLATFORM_NAV: Array<{ label: string; items: PlatformNavItem[] }> = [
  {
    label: "Platform",
    items: [
      { href: "/super-admin", label: "Overview", icon: Gauge, exact: true },
      { href: "/super-admin/tenants", label: "Tenants", icon: Building2 },
      { href: "/super-admin/plans", label: "Plans", icon: Layers }
    ]
  },
  {
    label: "Operations",
    items: [
      { href: "/super-admin/ai", label: "AI & cost", icon: Brain },
      { href: "/super-admin/integrations", label: "Integrations", icon: Plug },
      { href: "/super-admin/backups", label: "Backups", icon: Database },
      { href: "/app/admin/monitor", label: "Latency monitor", icon: Activity }
    ]
  },
  {
    label: "Account",
    items: [{ href: "/super-admin/security", label: "Security", icon: ShieldCheck }]
  }
];

export function isPlatformNavActive(item: PlatformNavItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/**
 * Super Owner Console frame: graphite sidebar and topbar with an amber accent,
 * so the platform owner always knows they are outside any tenant workspace.
 */
export function PlatformShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname() ?? "";

  return (
    <div className="platform-console flex h-dvh overflow-hidden bg-surface text-foreground">
      <nav aria-label="Platform" className="flex w-60 shrink-0 flex-col bg-[#141415] text-[#B4B2AD]">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4">
          <span className="text-sm font-medium text-[#F2F2F0]">Chat-Wai</span>
          <span className="font-mono text-xs text-[#C98A1B]">Platform</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4">
          {PLATFORM_NAV.map((group) => (
            <div key={group.label} className="mt-6 first:mt-4">
              <p className="mb-2 px-3 text-xs text-[#7C7A76]">{group.label}</p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isPlatformNavActive(item, pathname);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`flex h-9 items-center gap-2.5 rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C98A1B] ${
                          active
                            ? "bg-[#242426] text-[#F2F2F0] shadow-[inset_2px_0_0_#C98A1B]"
                            : "hover:bg-[#1C1C1E] hover:text-[#F2F2F0]"
                        }`}
                      >
                        <Icon aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-white/[0.08] p-2">
          <button
            type="button"
            onClick={() => void logoutSession()}
            className="flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-sm transition-colors hover:bg-[#1C1C1E] hover:text-[#F2F2F0]"
          >
            <LogOut aria-hidden="true" size={16} strokeWidth={1.5} />
            Sign out
          </button>
        </div>
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
}
