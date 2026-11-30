"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card } from "@omnichat/ui";
import Link from "next/link";
import { LineChannelForm } from "./line-channel-form";
import { QuickReplyManager } from "./quick-reply-manager";
import { KnowledgeSettingsPanel } from "./knowledge-settings-panel";
import { ConnectSettings } from "./connect-settings";
import { ScenarioManager } from "./scenario-manager";
import { AutomationManager } from "./automation-manager";
import { ProfileEditor } from "./profile-editor";
import { AiSettings } from "./ai-settings";
import { AiAgentPanel } from "./ai-agent-panel";
import { AiCurationManager } from "./ai-curation-manager";
import { useLanguage } from "../../lib/language-context";
import { getMessages } from "../../lib/i18n";
import {
  canAccessSettingsTab,
  isOwnerOrAdmin,
  resolveSettingsTab,
  type SettingsTab
} from "../../lib/settings-rbac";
import { useAuthSession } from "../../lib/use-auth-session";

type SettingsSectionLink = {
  tab: SettingsTab | "team" | "audit-logs";
  label: string;
  href: string;
};

/** Tabs that share a section with `tab`, so the page can offer its siblings. */
function sectionLinksFor(
  tab: SettingsTab,
  role: string | null,
  t: ReturnType<typeof getMessages>
): { title: string; links: SettingsSectionLink[] } {
  const manager = isOwnerOrAdmin(role);
  const tabLink = (id: SettingsTab, label: string): SettingsSectionLink => ({
    tab: id,
    label,
    href: `/app/settings?tab=${id}`
  });

  const sections: { title: string; links: SettingsSectionLink[] }[] = [
    {
      title: t.settingsGroupChannel,
      links: [
        ...(manager ? [tabLink("channels", t.lineOaTab)] : []),
        ...(canAccessSettingsTab("replies", role) ? [tabLink("replies", t.quickReplyTab)] : []),
        ...(manager
          ? [
              { tab: "team" as const, label: t.teamTab, href: "/app/settings/team" },
              { tab: "audit-logs" as const, label: t.auditLogsTab, href: "/app/settings/audit-logs" }
            ]
          : [])
      ]
    },
    {
      title: t.settingsGroupAi,
      links: [
        ...(canAccessSettingsTab("knowledge", role) ? [tabLink("knowledge", t.knowledgeTab)] : []),
        ...(canAccessSettingsTab("scenarios", role) ? [tabLink("scenarios", t.scenariosTab)] : []),
        ...(canAccessSettingsTab("ai", role) ? [tabLink("ai", t.aiAssistantTab)] : []),
        ...(canAccessSettingsTab("ai-curation", role) ? [tabLink("ai-curation", t.aiCurationTab)] : [])
      ]
    },
    {
      title: t.settingsGroupWorkflow,
      links: [
        ...(canAccessSettingsTab("automation", role) ? [tabLink("automation", t.automationTab)] : []),
        ...(canAccessSettingsTab("integrations", role) ? [tabLink("integrations", t.integrationsTab)] : [])
      ]
    },
    {
      title: t.settingsGroupAccount,
      links: role ? [tabLink("profile", t.profileTab)] : []
    }
  ];

  return sections.find((section) => section.links.some((link) => link.tab === tab)) ?? {
    title: t.settingsTitle,
    links: []
  };
}

function SettingsContent() {
  const { locale } = useLanguage();
  const t = getMessages(locale);
  const { user, isLoading: isAuthLoading } = useAuthSession();
  const role = user?.role ?? null;
  const [activeTab, setActiveTab] = useState<SettingsTab>("profile");
  const searchParams = useSearchParams();

  useEffect(() => {
    if (isAuthLoading) {
      return;
    }
    setActiveTab(resolveSettingsTab(searchParams.get("tab"), role));
  }, [searchParams, role, isAuthLoading]);

  const section = sectionLinksFor(activeTab, role, t);

  return (
    <div className="h-full overflow-y-auto bg-surface p-4 sm:p-6 md:p-8">
      <section aria-labelledby="settings-heading" className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-col gap-1 border-b border-border pb-4">
          <p className="text-xs text-muted-foreground">{section.title}</p>
          <h1 id="settings-heading" className="font-heading text-2xl font-medium text-foreground">
            {t.settingsTitle}
          </h1>
          <p className="text-sm text-muted-foreground">{t.settingsSubtitle}</p>
        </div>

        {section.links.length > 1 && (
          <nav aria-label={section.title} className="flex flex-wrap gap-1">
            {section.links.map((link) => {
              const active = link.tab === activeTab;
              return (
                <Link
                  key={link.tab}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-8 items-center rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
                    active
                      ? "bg-card text-foreground shadow-[inset_0_0_0_1px_var(--card-border)]"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        )}


        {/* Tab Content Panels (Mounted for mock fetch sequence, hidden via CSS) */}
        <div>
          {(role === "OWNER" || role === "ADMIN") && (
            <div className={`${activeTab === "channels" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">LINE OA Integration</h2>
                  <p className="text-sm text-muted-foreground">
                    Connect and configure LINE Official Accounts to sync conversations and verify webhooks.
                  </p>
                </div>
                <LineChannelForm />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN" || role === "AGENT") && (
            <div className={`${activeTab === "replies" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">Quick Reply Templates</h2>
                  <p className="text-sm text-muted-foreground">
                    Manage reusable replies scoped to specific LINE OAs. Agents can quickly insert these into composers.
                  </p>
                </div>
                <QuickReplyManager />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN") && (
            <div className={`${activeTab === "integrations" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <ConnectSettings />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN" || role === "AGENT" || role === "QC") && (
            <div className={`${activeTab === "knowledge" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">{t.knowledgeTitle}</h2>
                  <p className="text-sm text-muted-foreground">{t.knowledgeSubtitle}</p>
                </div>
                <KnowledgeSettingsPanel />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN" || role === "AGENT" || role === "QC" || role === "VIEWER") && (
            <div className={`${activeTab === "scenarios" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">{t.scenariosTitle}</h2>
                  <p className="text-sm text-muted-foreground">{t.scenariosSubtitle}</p>
                </div>
                <ScenarioManager />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN" || role === "AGENT" || role === "QC" || role === "VIEWER") && (
            <div className={`${activeTab === "automation" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">{t.automationTitle}</h2>
                  <p className="text-sm text-muted-foreground">{t.automationSubtitle}</p>
                </div>
                <AutomationManager />
              </Card>
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN") && (
            <div className={`${activeTab === "team" ? "block" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                <div>
                  <h2 className="font-heading text-lg font-medium text-foreground">Team & Collaborators</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Invite new agents, change member roles, and review access privileges for this workspace.
                  </p>
                </div>
                <Link
                  className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-white transition-colors hover:bg-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  href="/app/settings/team"
                >
                  Open Team Settings
                </Link>
              </Card>
            </div>
          )}

          {role && (
            <div className={`${activeTab === "profile" ? "block" : "hidden"}`}>
              <ProfileEditor active={activeTab === "profile"} />
            </div>
          )}

          {(role === "OWNER" || role === "ADMIN") && (
            <div className={`${activeTab === "ai" ? "block space-y-6" : "hidden"}`}>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">AI Agent</h2>
                  <p className="text-sm text-muted-foreground">
                    {locale === "th"
                      ? "AI ตอบลูกค้าเองและส่งต่อให้คนเมื่อจำเป็น"
                      : "AI answers customers and hands off to your team when needed"}
                  </p>
                </div>
                {activeTab === "ai" ? <AiAgentPanel locale={locale} /> : null}
              </Card>
              <Card className="border border-border bg-card p-4 sm:p-6 rounded-lg">
                <div className="flex flex-col gap-1 border-b border-border pb-4 mb-6">
                  <h2 className="font-heading text-lg font-medium text-foreground">{t.aiAssistantTitle}</h2>
                  <p className="text-sm text-muted-foreground">{t.aiAssistantSubtitle}</p>
                </div>
                <AiSettings />
              </Card>
            </div>
          )}
          {(role === "OWNER" || role === "ADMIN" || role === "QC") && (
            <div className={`${activeTab === "ai-curation" ? "block" : "hidden"}`}>
              <AiCurationManager />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={
      <div className="flex h-full items-center justify-center bg-surface">
        <div className="text-sm text-muted-foreground">Loading settings...</div>
      </div>
    }>
      <SettingsContent />
    </Suspense>
  );
}
