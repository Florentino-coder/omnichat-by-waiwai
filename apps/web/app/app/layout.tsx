"use client";

import { Suspense } from "react";
import { LanguageProvider, useLanguage } from "../lib/language-context";
import { useAuthSession } from "../lib/use-auth-session";
import { useProactiveSessionRefresh } from "../lib/use-proactive-session-refresh";
import { TenantInboundNotificationListener } from "./tenant-inbound-notification-listener";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export default function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <LanguageProvider>
      <AppLayoutContent>{children}</AppLayoutContent>
    </LanguageProvider>
  );
}

function AppLayoutContent({ children }: Readonly<{ children: React.ReactNode }>) {
  const { locale, setLocale } = useLanguage();
  const { user, isLoading: isAuthLoading } = useAuthSession();
  useProactiveSessionRefresh();
  const role = user?.role ?? null;

  return (
    <main className="flex h-dvh overflow-hidden bg-surface text-foreground">
      <TenantInboundNotificationListener />
      <Suspense fallback={<nav aria-label="Primary" className="w-60 shrink-0 border-r border-border bg-card" />}>
        <Sidebar role={role} locale={locale} isLoading={isAuthLoading} />
      </Suspense>
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar role={role} locale={locale} onToggleLocale={() => setLocale(locale === "th" ? "en" : "th")} />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </section>
    </main>
  );
}
