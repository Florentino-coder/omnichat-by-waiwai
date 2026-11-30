import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PlatformShell, isPlatformNavActive } from "../app/super-admin/platform-shell";
import TenantsPage from "../app/super-admin/tenants/page";
import { TenantDetailView, type TenantDetail } from "../app/super-admin/tenants/[id]/tenant-detail-view";
import PlansPage from "../app/super-admin/plans/page";
import { limitError } from "../app/super-admin/console-ui";
import { apiFetch, logoutSession } from "../app/lib/api-client";

let mockPathname = "/super-admin";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() })
}));

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn(),
  logoutSession: jest.fn()
}));

jest.mock("../app/lib/use-super-owner-gate", () => ({
  useSuperOwnerGate: () => ({ isLoading: false, isReady: true, isDenied: false })
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

type Handler = (init?: RequestInit) => unknown;

function mockRoutes(routes: Record<string, Handler | unknown>) {
  mockedApiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${path}`;
    const match = key in routes ? routes[key] : path in routes ? routes[path] : undefined;
    if (match === undefined) throw new Error(`unexpected ${key}`);
    const value = typeof match === "function" ? (match as Handler)(init) : match;
    if (value instanceof Error) throw value;
    return value as never;
  });
}

function bodyOf(path: string, method: string): unknown {
  const call = [...mockedApiFetch.mock.calls].reverse().find(([url, init]) => url === path && init?.method === method);
  return call ? JSON.parse(String((call[1] as RequestInit).body)) : undefined;
}

const plans = [
  { planId: "free", maxWorkspaces: 1, maxAgents: 2, maxAiCreditsPerMonth: 100, maxIntegrations: 0, tenantCount: 3 },
  { planId: "pro", maxWorkspaces: 3, maxAgents: 10, maxAiCreditsPerMonth: 5000, maxIntegrations: 2, tenantCount: 4 }
];

beforeEach(() => {
  mockedApiFetch.mockReset();
  mockPathname = "/super-admin";
});

describe("PlatformShell", () => {
  it("marks the current page and signs out", () => {
    mockPathname = "/super-admin/tenants/abc";
    render(<PlatformShell><p>content</p></PlatformShell>);
    const nav = screen.getByRole("navigation", { name: "Platform" });

    expect(within(nav).getByRole("link", { name: "Tenants" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Latency monitor" })).toHaveAttribute("href", "/app/admin/monitor");
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(nav.parentElement).toHaveClass("platform-console");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(logoutSession).toHaveBeenCalled();
  });

  it("matches Overview only on its exact path", () => {
    const overview = { href: "/super-admin", label: "Overview", icon: () => null, exact: true } as never;
    expect(isPlatformNavActive(overview, "/super-admin")).toBe(true);
    expect(isPlatformNavActive(overview, "/super-admin/plans")).toBe(false);
  });
});

describe("TenantsPage", () => {
  const tenants = [
    { id: "t-1", name: "ร้านขนม", slug: "shop-1", planId: "pro", isActive: true, createdAt: "2026-11-01T00:00:00.000Z", userCount: 4 },
    { id: "t-2", name: "Coffee Lab", slug: "coffee", planId: "free", isActive: false, createdAt: "2026-11-02T00:00:00.000Z", userCount: 1 }
  ];

  it("lists tenants and filters by status and search", async () => {
    mockRoutes({ "/api/v1/super-admin/tenants": tenants, "/api/v1/super-admin/plans": plans });
    render(<TenantsPage />);

    expect(await screen.findByRole("link", { name: "ร้านขนม" })).toHaveAttribute("href", "/super-admin/tenants/t-1");
    expect(screen.getByText("2 on the platform")).toBeInTheDocument();
    expect(screen.getByText("Suspended")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "suspended" }));
    expect(screen.queryByRole("link", { name: "ร้านขนม" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Coffee Lab" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "all" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tenants" }), { target: { value: "shop" } });
    expect(screen.getByRole("link", { name: "ร้านขนม" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Coffee Lab" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search tenants" }), { target: { value: "zzz" } });
    expect(screen.getByText("No tenants match these filters")).toBeInTheDocument();
  });

  it("creates a tenant with the API plans and reloads the list", async () => {
    let created = false;
    mockRoutes({
      "/api/v1/super-admin/tenants": () => (created ? [...tenants, { ...tenants[0], id: "t-3", name: "New Shop" }] : tenants),
      "/api/v1/super-admin/plans": plans,
      "POST /api/v1/super-admin/tenants": () => {
        created = true;
        return { tenant: { id: "t-3" } };
      }
    });
    render(<TenantsPage />);
    await screen.findByRole("link", { name: "ร้านขนม" });

    fireEvent.click(screen.getByRole("button", { name: /New tenant/ }));
    const dialog = screen.getByRole("dialog", { name: "New tenant" });
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "pro" })).toBeInTheDocument());

    fireEvent.change(within(dialog).getByLabelText("Business name"), { target: { value: "New Shop" } });
    fireEvent.change(within(dialog).getByLabelText("Plan"), { target: { value: "pro" } });
    fireEvent.change(within(dialog).getByLabelText("Owner name"), { target: { value: "Nok" } });
    fireEvent.change(within(dialog).getByLabelText("Owner email"), { target: { value: "nok@shop.test" } });
    fireEvent.change(within(dialog).getByLabelText("Owner password"), { target: { value: "short" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create tenant" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("at least 8 characters");

    fireEvent.change(within(dialog).getByLabelText("Owner password"), { target: { value: "long-enough-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create tenant" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Created New Shop with owner Nok");
    expect(bodyOf("/api/v1/super-admin/tenants", "POST")).toEqual({
      tenantName: "New Shop",
      ownerEmail: "nok@shop.test",
      ownerDisplayName: "Nok",
      ownerPassword: "long-enough-1",
      planId: "pro"
    });
    expect(await screen.findByRole("link", { name: "New Shop" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("requires every field and shows API errors", async () => {
    mockRoutes({
      "/api/v1/super-admin/tenants": [],
      "/api/v1/super-admin/plans": new Error("down"),
      "POST /api/v1/super-admin/tenants": new Error("User with this email already exists")
    });
    render(<TenantsPage />);
    expect(await screen.findByText("No tenants yet. Create the first one")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New tenant/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("option", { name: "enterprise" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create tenant" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Fill in every required field");

    fireEvent.change(within(dialog).getByLabelText("Business name"), { target: { value: "Dup" } });
    fireEvent.change(within(dialog).getByLabelText("Owner name"), { target: { value: "Dup" } });
    fireEvent.change(within(dialog).getByLabelText("Owner email"), { target: { value: "dup@x.test" } });
    fireEvent.change(within(dialog).getByLabelText("Owner password"), { target: { value: "long-enough-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create tenant" }));
    expect(await within(dialog).findByText("User with this email already exists")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a load error", async () => {
    mockRoutes({ "/api/v1/super-admin/tenants": new Error("Forbidden"), "/api/v1/super-admin/plans": plans });
    render(<TenantsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });
});

function detail(overrides: Partial<TenantDetail["tenant"]> = {}): TenantDetail {
  return {
    tenant: { id: "t-1", name: "ร้านขนม", slug: "shop-1", planId: "pro", isActive: true, trialEndsAt: null, createdAt: "2026-11-01T00:00:00.000Z", ...overrides },
    limits: { ...plans[1] },
    usage: { workspaces: 1, agents: 10, lineChannels: 1, aiCreditsUsed: 120, aiCreditsLimit: 5000 },
    activity30d: { inboundMessages: 300, outboundMessages: 280, conversations: 45, aiConversations: 30, aiResolutionRate: 0.7, handoffs: 9 },
    members: [{ id: "m-1", role: "OWNER", joinedAt: "2026-11-01T00:00:00.000Z", userId: "u-1", email: "o@shop.test", displayName: "Owner" }],
    lineChannels: [{ id: "l-1", name: "Main LINE", lineChannelId: "1234567890", isActive: true, createdAt: "2026-11-01T00:00:00.000Z" }]
  };
}

describe("TenantDetailView", () => {
  it("shows usage, activity, members and channels", async () => {
    mockRoutes({ "/api/v1/super-admin/tenants/t-1": detail(), "/api/v1/super-admin/plans": plans });
    render(<TenantDetailView id="t-1" />);

    expect(await screen.findByRole("heading", { name: "ร้านขนม" })).toBeInTheDocument();
    const activity = screen.getByTestId("tenant-activity");
    expect(activity).toHaveTextContent("300");
    expect(activity).toHaveTextContent("70%");
    const membersUsage = screen.getAllByText("Members").find((node) => node.tagName === "DT");
    expect(membersUsage?.parentElement).toHaveTextContent("10 / 10");
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText("1234567890")).toBeInTheDocument();
  });

  it("suspends with a reason and then reactivates", async () => {
    let current = detail();
    mockRoutes({
      "/api/v1/super-admin/tenants/t-1": () => current,
      "/api/v1/super-admin/plans": plans,
      "PATCH /api/v1/super-admin/tenants/t-1/status": (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        current = detail({ isActive: body.isActive });
        return { id: "t-1", isActive: body.isActive, changed: true };
      }
    });
    render(<TenantDetailView id="t-1" />);
    const status = await screen.findByTestId("tenant-status");

    fireEvent.click(within(status).getByRole("button", { name: "Suspend" }));
    expect(within(status).getByRole("button", { name: "Suspend tenant" })).toBeDisabled();
    fireEvent.change(within(status).getByLabelText("Reason"), { target: { value: "ค้างชำระ" } });
    fireEvent.click(within(status).getByRole("button", { name: "Suspend tenant" }));

    await waitFor(() => expect(within(screen.getByTestId("tenant-status")).getByText("Suspended")).toBeInTheDocument());
    expect(bodyOf("/api/v1/super-admin/tenants/t-1/status", "PATCH")).toEqual({ isActive: false, reason: "ค้างชำระ" });

    fireEvent.click(within(screen.getByTestId("tenant-status")).getByRole("button", { name: "Reactivate tenant" }));
    await waitFor(() => expect(within(screen.getByTestId("tenant-status")).getByText("Active")).toBeInTheDocument());
    expect(bodyOf("/api/v1/super-admin/tenants/t-1/status", "PATCH")).toEqual({ isActive: true });
  });

  it("changes the plan and reports failures", async () => {
    let failPlan = false;
    mockRoutes({
      "/api/v1/super-admin/tenants/t-1": detail(),
      "/api/v1/super-admin/plans": plans,
      "PATCH /api/v1/super-admin/tenants/t-1/plan": () => (failPlan ? new Error("nope") : { id: "t-1" }),
      "PATCH /api/v1/super-admin/tenants/t-1/status": new Error("Tenant not found")
    });
    render(<TenantDetailView id="t-1" />);
    const select = await screen.findByRole("combobox", { name: "Plan" });
    expect(screen.getByRole("button", { name: "Change plan" })).toBeDisabled();

    await waitFor(() => expect(within(select).getByRole("option", { name: "free" })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: "free" } });
    fireEvent.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(bodyOf("/api/v1/super-admin/tenants/t-1/plan", "PATCH")).toEqual({ planId: "free" }));

    failPlan = true;
    fireEvent.change(select, { target: { value: "free" } });
    fireEvent.click(screen.getByRole("button", { name: "Change plan" }));
    expect(await screen.findByText("Could not change the plan")).toBeInTheDocument();

    const status = screen.getByTestId("tenant-status");
    fireEvent.click(within(status).getByRole("button", { name: "Suspend" }));
    fireEvent.change(within(status).getByLabelText("Reason"), { target: { value: "test reason" } });
    fireEvent.click(within(status).getByRole("button", { name: "Suspend tenant" }));
    expect(await within(status).findByText("Tenant not found")).toBeInTheDocument();
  });

  it("shows a load error", async () => {
    mockRoutes({ "/api/v1/super-admin/tenants/x": new Error("Tenant not found"), "/api/v1/super-admin/plans": plans });
    render(<TenantDetailView id="x" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Tenant not found");
  });
});

describe("PlansPage", () => {
  it("edits limits, validates and saves only what changed", async () => {
    let current = plans.map((plan) => ({ ...plan }));
    mockRoutes({
      "/api/v1/super-admin/plans": () => current,
      "PATCH /api/v1/super-admin/plans/pro": (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        current = current.map((plan) => (plan.planId === "pro" ? { ...plan, ...body } : plan));
        return { planId: "pro", changed: true };
      }
    });
    render(<PlansPage />);
    const pro = await screen.findByTestId("plan-pro");
    expect(pro).toHaveTextContent("4 tenants");
    const save = within(pro).getByRole("button", { name: "Save limits" });
    expect(save).toBeDisabled();

    fireEvent.change(within(pro).getByLabelText("pro Members"), { target: { value: "0" } });
    expect(within(pro).getByText("1-10,000")).toBeInTheDocument();
    expect(save).toBeDisabled();

    fireEvent.change(within(pro).getByLabelText("pro Members"), { target: { value: "15" } });
    fireEvent.click(save);

    expect(await within(pro).findByRole("status")).toHaveTextContent("Saved");
    expect(bodyOf("/api/v1/super-admin/plans/pro", "PATCH")).toEqual({ maxAgents: 15 });
    expect(within(pro).getByLabelText("pro Members")).toHaveValue("15");
  });

  it("shows save and load errors", async () => {
    mockRoutes({ "/api/v1/super-admin/plans": plans, "PATCH /api/v1/super-admin/plans/free": new Error("Bad Request") });
    const { unmount } = render(<PlansPage />);
    const free = await screen.findByTestId("plan-free");
    fireEvent.change(within(free).getByLabelText("free AI credits / month"), { target: { value: "200" } });
    fireEvent.click(within(free).getByRole("button", { name: "Save limits" }));
    expect(await within(free).findByRole("alert")).toHaveTextContent("Bad Request");
    unmount();

    mockRoutes({ "/api/v1/super-admin/plans": new Error("Forbidden") });
    render(<PlansPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });

  it("checks limit inputs", () => {
    expect(limitError("12", 1, 100)).toBeNull();
    expect(limitError("1.5", 1, 100)).toBe("Whole number");
    expect(limitError("", 0, 100)).toBe("Whole number");
    expect(limitError("0", 1, 100)).toBe("1-100");
  });
});
