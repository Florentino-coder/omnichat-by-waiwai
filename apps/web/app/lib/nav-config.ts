import type { LucideIcon } from "lucide-react";
import {
  BookOpen,
  Bot,
  ChartNoAxesColumn,
  ClipboardCheck,
  GitBranch,
  House,
  Inbox,
  Library,
  Megaphone,
  MessageSquareCode,
  MessageSquareQuote,
  Plug,
  Receipt,
  ScrollText,
  User,
  UserSquare,
  Users,
  Workflow
} from "lucide-react";
import type { Locale } from "./i18n";
import type { SettingsTab, WorkspaceRole } from "./settings-rbac";

export type NavItem = {
  id: string;
  label: Record<Locale, string>;
  icon: LucideIcon;
  href: string;
  roles: WorkspaceRole[];
  /** Pathname prefix this item owns. */
  path: string;
  /** For `/app/settings?tab=...` items: the tab this item opens. */
  settingsTab?: SettingsTab;
};

export type NavGroup = {
  id: string;
  label: Record<Locale, string>;
  items: NavItem[];
};

const ALL_ROLES: WorkspaceRole[] = ["OWNER", "ADMIN", "AGENT", "QC", "VIEWER"];
const MANAGERS: WorkspaceRole[] = ["OWNER", "ADMIN"];

function settingsItem(
  id: string,
  tab: SettingsTab,
  label: Record<Locale, string>,
  icon: LucideIcon,
  roles: WorkspaceRole[]
): NavItem {
  return {
    id,
    label,
    icon,
    href: `/app/settings?tab=${tab}`,
    path: "/app/settings",
    settingsTab: tab,
    roles
  };
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "chat",
    label: { th: "แชท", en: "Chat" },
    items: [
      {
        id: "home",
        label: { th: "หน้าแรก", en: "Home" },
        icon: House,
        href: "/app/home",
        path: "/app/home",
        roles: MANAGERS
      },
      {
        id: "inbox",
        label: { th: "กล่องข้อความ", en: "Inbox" },
        icon: Inbox,
        href: "/app/inbox",
        path: "/app/inbox",
        roles: ["OWNER", "ADMIN", "AGENT", "QC"]
      },
      {
        id: "contacts",
        label: { th: "ลูกค้า", en: "Contacts" },
        icon: UserSquare,
        href: "/app/contacts",
        path: "/app/contacts",
        roles: ["OWNER", "ADMIN", "AGENT", "QC"]
      },
      settingsItem("replies", "replies", { th: "คำตอบด่วน", en: "Quick replies" }, MessageSquareQuote, [
        "OWNER",
        "ADMIN",
        "AGENT"
      ])
    ]
  },
  {
    id: "ai",
    label: { th: "AI", en: "AI" },
    items: [
      settingsItem("ai-agent", "ai", { th: "AI Agent", en: "AI Agent" }, Bot, MANAGERS),
      {
        ...settingsItem("knowledge", "knowledge", { th: "คลังความรู้", en: "Knowledge" }, BookOpen, [
          "OWNER",
          "ADMIN",
          "AGENT",
          "QC"
        ]),
        href: "/app/settings?tab=knowledge&sub=documents"
      },
      settingsItem("scenarios", "scenarios", { th: "Scenario", en: "Scenarios" }, GitBranch, MANAGERS),
      settingsItem("ai-curation", "ai-curation", { th: "คัดสรรข้อมูล AI", en: "AI curation" }, Library, [
        "OWNER",
        "ADMIN",
        "QC"
      ])
    ]
  },
  {
    id: "marketing",
    label: { th: "การตลาด", en: "Marketing" },
    items: [
      {
        id: "broadcast",
        label: { th: "บรอดแคสต์", en: "Broadcast" },
        icon: Megaphone,
        href: "/app/broadcast",
        path: "/app/broadcast",
        roles: MANAGERS
      }
    ]
  },
  {
    id: "shop",
    label: { th: "ร้าน", en: "Shop" },
    items: [
      {
        id: "slips",
        label: { th: "ทวนสอบสลิป", en: "Slip checks" },
        icon: Receipt,
        href: "/app/slip-verification",
        path: "/app/slip-verification",
        roles: MANAGERS
      }
    ]
  },
  {
    id: "insights",
    label: { th: "รายงาน", en: "Insights" },
    items: [
      {
        id: "reports",
        label: { th: "รายงาน", en: "Reports" },
        icon: ChartNoAxesColumn,
        href: "/app/reports",
        path: "/app/reports",
        roles: ["OWNER", "ADMIN", "QC", "VIEWER"]
      },
      {
        id: "qa",
        label: { th: "QA", en: "QA" },
        icon: ClipboardCheck,
        href: "/app/qa",
        path: "/app/qa",
        roles: ["OWNER", "ADMIN", "QC"]
      }
    ]
  },
  {
    id: "workspace",
    label: { th: "Workspace", en: "Workspace" },
    items: [
      {
        id: "team",
        label: { th: "ทีม", en: "Team" },
        icon: Users,
        href: "/app/settings/team",
        path: "/app/settings/team",
        roles: MANAGERS
      },
      settingsItem("channels", "channels", { th: "ช่องทาง LINE", en: "LINE channels" }, MessageSquareCode, MANAGERS),
      settingsItem("automation", "automation", { th: "Automation", en: "Automation" }, Workflow, MANAGERS),
      settingsItem("integrations", "integrations", { th: "เชื่อมต่อระบบ", en: "Integrations" }, Plug, MANAGERS),
      {
        id: "audit-logs",
        label: { th: "บันทึกการใช้งาน", en: "Audit log" },
        icon: ScrollText,
        href: "/app/settings/audit-logs",
        path: "/app/settings/audit-logs",
        roles: MANAGERS
      },
      settingsItem("profile", "profile", { th: "โปรไฟล์", en: "Profile" }, User, ALL_ROLES)
    ]
  }
];

function isWorkspaceRole(role: string | null | undefined): role is WorkspaceRole {
  return Boolean(role && (ALL_ROLES as string[]).includes(role));
}

/** Groups and items visible to a role; empty groups are dropped. */
export function navGroupsForRole(role: string | null | undefined): NavGroup[] {
  if (!isWorkspaceRole(role)) {
    return [];
  }
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(role))
  })).filter((group) => group.items.length > 0);
}

/** Where each role lands after entering `/app`. */
export function landingPathForRole(role: string | null | undefined): string {
  switch (role) {
    case "QC":
      return "/app/qa";
    case "VIEWER":
      return "/app/reports";
    case "OWNER":
    case "ADMIN":
      return "/app/home";
    default:
      return "/app/inbox";
  }
}

/**
 * Whether a nav item is the current page. Settings tab items match on `?tab=`;
 * when no tab is given, the role's default settings tab is treated as active.
 */
export function isNavItemActive(
  item: NavItem,
  pathname: string,
  activeSettingsTab: SettingsTab | null
): boolean {
  if (item.settingsTab) {
    return pathname === "/app/settings" && activeSettingsTab === item.settingsTab;
  }
  return pathname === item.path || pathname.startsWith(`${item.path}/`);
}
