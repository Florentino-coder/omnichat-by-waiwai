import { NAV_GROUPS, isNavItemActive, landingPathForRole, navGroupsForRole } from "../app/lib/nav-config";

function itemIds(role: string | null): string[] {
  return navGroupsForRole(role).flatMap((group) => group.items.map((item) => item.id));
}

describe("nav-config", () => {
  it("gives owners and admins the full workspace menu", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      expect(itemIds(role)).toEqual([
        "home",
        "inbox",
        "contacts",
        "replies",
        "ai-agent",
        "knowledge",
        "scenarios",
        "ai-curation",
        "broadcast",
        "slips",
        "reports",
        "qa",
        "team",
        "channels",
        "automation",
        "integrations",
        "audit-logs",
        "profile"
      ]);
    }
  });

  it("keeps agents on conversation work only", () => {
    expect(itemIds("AGENT")).toEqual(["inbox", "contacts", "replies", "knowledge", "profile"]);
  });

  it("gives QC review tools without workspace admin", () => {
    expect(itemIds("QC")).toEqual(["inbox", "contacts", "knowledge", "ai-curation", "reports", "qa", "profile"]);
  });

  it("gives viewers reports and their profile only", () => {
    expect(itemIds("VIEWER")).toEqual(["reports", "profile"]);
  });

  it("returns no menu for unknown or missing roles", () => {
    expect(navGroupsForRole(null)).toEqual([]);
    expect(navGroupsForRole("SUPER")).toEqual([]);
  });

  it("drops groups that have no visible items", () => {
    const groupIds = navGroupsForRole("VIEWER").map((group) => group.id);
    expect(groupIds).toEqual(["insights", "workspace"]);
  });

  it("sends each role to its own landing page", () => {
    expect(landingPathForRole("OWNER")).toBe("/app/home");
    expect(landingPathForRole("ADMIN")).toBe("/app/home");
    expect(landingPathForRole("AGENT")).toBe("/app/inbox");
    expect(landingPathForRole("QC")).toBe("/app/qa");
    expect(landingPathForRole("VIEWER")).toBe("/app/reports");
    expect(landingPathForRole(undefined)).toBe("/app/inbox");
  });

  it("matches path items by prefix and settings items by tab", () => {
    const items = NAV_GROUPS.flatMap((group) => group.items);
    const inbox = items.find((item) => item.id === "inbox")!;
    const team = items.find((item) => item.id === "team")!;
    const channels = items.find((item) => item.id === "channels")!;

    expect(isNavItemActive(inbox, "/app/inbox", null)).toBe(true);
    expect(isNavItemActive(inbox, "/app/inboxes", null)).toBe(false);
    expect(isNavItemActive(team, "/app/settings/team", null)).toBe(true);
    expect(isNavItemActive(channels, "/app/settings", "channels")).toBe(true);
    expect(isNavItemActive(channels, "/app/settings", "replies")).toBe(false);
    expect(isNavItemActive(channels, "/app/settings/team", null)).toBe(false);
  });

  it("only links settings tabs that settings-rbac allows for the role", async () => {
    const { canAccessSettingsTab } = await import("../app/lib/settings-rbac");
    for (const role of ["OWNER", "ADMIN", "AGENT", "QC", "VIEWER"]) {
      for (const group of navGroupsForRole(role)) {
        for (const item of group.items) {
          if (item.settingsTab) {
            expect(canAccessSettingsTab(item.settingsTab, role)).toBe(true);
          }
        }
      }
    }
  });
});
