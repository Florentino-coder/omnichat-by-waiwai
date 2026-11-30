import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HomeDashboard } from "../app/app/home/home-dashboard";
import HomePage from "../app/app/home/page";
import { apiFetch } from "../app/lib/api-client";
import { useAuthSession } from "../app/lib/use-auth-session";

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn()
}));

jest.mock("../app/lib/use-auth-session", () => ({
  useAuthSession: jest.fn()
}));

const replaceMock = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: jest.fn() })
}));

jest.mock("../app/lib/language-context", () => ({
  useLanguage: () => ({ locale: "th", setLocale: () => {} })
}));

// recharts needs a real layout engine; render the chart container only.
jest.mock("recharts", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => <div data-testid="recharts">{children}</div>;
  const Empty = () => null;
  return {
    ResponsiveContainer: Passthrough,
    LineChart: Passthrough,
    CartesianGrid: Empty,
    Line: Empty,
    Tooltip: Empty,
    XAxis: Empty,
    YAxis: Empty
  };
});

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;
const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;
const NOW = new Date("2026-11-30T05:00:00.000Z");

function aiReport(rate: number, withAi: number, extra: Record<string, unknown> = {}) {
  return {
    conversations: { withAi, handledByAiOnly: Math.round(withAi * rate), handedOff: 0, resolutionRate: rate },
    handoffs: { total: 9, byReason: { low_confidence: 5, keyword: 2, media: 2 } },
    latencyMs: { p50: 2100, p95: 9800 },
    daily: [
      { date: "2026-11-29", aiOnly: 10, handedOff: 3 },
      { date: "2026-11-30", aiOnly: 12, handedOff: 2 }
    ],
    ...extra
  };
}

function mockApi(overrides: Record<string, unknown> = {}) {
  const routes: Array<[RegExp, unknown]> = [
    [/reporting\/summary\?from=2026-11-30/, { totalConversations: 20, conversationsWithInbound: 184 }],
    [/reporting\/summary\?from=2026-11-29/, { totalConversations: 15, conversationsWithInbound: 169 }],
    [/reporting\/ai-agent\?from=2026-11-24/, aiReport(0.71, 60)],
    [/reporting\/ai-agent\?from=2026-11-17/, aiReport(0.67, 50)],
    [/reporting\/ai-agent\?from=2026-11-01/, aiReport(0.7, 200)],
    [/reporting\/ai-agent\?from=2026-10-02/, aiReport(0.6, 150)],
    [/inbox\/conversations\?view=handoff/, [{}, {}, {}, {}, {}, {}]],
    [/line\/channels/, [{ id: "l1" }]],
    [/knowledge\/articles/, [{}, {}]],
    [/knowledge\/documents/, Array.from({ length: 10 }, () => ({}))],
    [/workspaces\/ws-1\/members/, [{ id: "m1" }]],
    [/ai\/agent\/settings/, { enableAiAutoReply: false }],
    [/inbox\/ai-usage/, { used: 3120, limit: 5000 }],
    [/tenants\/me\/plan/, { limits: { maxAgents: 5 }, usage: { agents: 3 } }]
  ];
  mockedApiFetch.mockImplementation(async (path: string) => {
    for (const [key, value] of Object.entries(overrides)) {
      if (path.includes(key)) {
        if (value instanceof Error) throw value;
        return value as never;
      }
    }
    const match = routes.find(([pattern]) => pattern.test(path));
    if (!match) throw new Error(`unexpected ${path}`);
    return match[1] as never;
  });
}

describe("HomeDashboard", () => {
  beforeEach(() => {
    mockedApiFetch.mockReset();
    replaceMock.mockReset();
  });

  it("shows today's numbers with what they compare to", async () => {
    mockApi();
    render(<HomeDashboard locale="th" workspaceId="ws-1" now={NOW} />);

    const cards = await screen.findAllByTestId("stat-card");
    await waitFor(() => expect(cards[0]).toHaveTextContent("184"));
    expect(cards[0]).toHaveTextContent("+9% vs เมื่อวาน");
    expect(cards[1]).toHaveTextContent("71%");
    expect(cards[1]).toHaveTextContent("+4 จุด vs ช่วงก่อน");
    expect(cards[2]).toHaveTextContent("6");
    expect(within(cards[2]).getByRole("link", { name: "เปิดกล่องข้อความ" })).toHaveAttribute("href", "/app/inbox");
    expect(cards[3]).toHaveTextContent("2.1 วิ");
    expect(cards[3]).toHaveTextContent("p95 9.8 วิ");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2569");
  });

  it("draws the AI vs human chart and ranks handoff reasons", async () => {
    mockApi();
    render(<HomeDashboard locale="th" workspaceId="ws-1" now={NOW} />);

    const chart = await screen.findByTestId("ai-vs-human-chart");
    await waitFor(() => expect(within(chart).getAllByTestId("recharts").length).toBeGreaterThan(0));
    const reasons = within(screen.getByTestId("handoff-reasons")).getAllByRole("listitem");
    expect(reasons[0]).toHaveTextContent("AI ไม่มั่นใจในคำตอบ");
    expect(reasons[0]).toHaveTextContent("56%");
    expect(reasons).toHaveLength(3);
  });

  it("lists unfinished setup steps and usage", async () => {
    mockApi();
    render(<HomeDashboard locale="en" workspaceId="ws-1" now={NOW} />);

    const checklist = await screen.findByTestId("setup-checklist");
    expect(within(checklist).getByRole("link", { name: /Connect a LINE OA/ })).toHaveAttribute("data-done", "true");
    expect(within(checklist).getByRole("link", { name: /12 knowledge items/ })).toHaveAttribute("data-done", "true");
    expect(within(checklist).getByRole("link", { name: /Invite your team/ })).toHaveAttribute("data-done", "false");
    expect(within(checklist).getByRole("link", { name: /Let AI answer customers/ })).toHaveAttribute(
      "href",
      "/app/settings?tab=ai"
    );
    expect(screen.getByTestId("usage-line")).toHaveTextContent("AI credits 3,120 / 5,000");
    expect(screen.getByTestId("usage-line")).toHaveTextContent("Team 3 / 5");
  });

  it("hides the checklist once setup is complete", async () => {
    mockApi({
      "/members": [{ id: "m1" }, { id: "m2" }],
      "ai/agent/settings": { enableAiAutoReply: true }
    });
    render(<HomeDashboard locale="en" workspaceId="ws-1" now={NOW} />);

    await screen.findByTestId("usage-line");
    expect(screen.queryByTestId("setup-checklist")).not.toBeInTheDocument();
  });

  it("switches to 30 days", async () => {
    mockApi();
    render(<HomeDashboard locale="en" workspaceId="ws-1" now={NOW} />);
    await screen.findAllByTestId("stat-card");

    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    await waitFor(() =>
      expect(mockedApiFetch).toHaveBeenCalledWith("/api/v1/reporting/ai-agent?from=2026-11-01&to=2026-11-30")
    );
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.getAllByTestId("stat-card")[1]).toHaveTextContent("70%"));
    expect(screen.getAllByTestId("stat-card")[1]).toHaveTextContent("+10 pts vs previous period");
  });

  it("shows dashes and empty states when data is missing", async () => {
    mockApi({
      "reporting/": new Error("down"),
      "view=handoff": Array.from({ length: 50 }, () => ({}))
    });
    render(<HomeDashboard locale="en" workspaceId={null} now={NOW} />);

    const cards = await screen.findAllByTestId("stat-card");
    await waitFor(() => expect(cards[2]).toHaveTextContent("50+"));
    expect(cards[0]).toHaveTextContent("—");
    expect(cards[1]).toHaveTextContent("—");
    expect(cards[3]).toHaveTextContent("—");
    expect(screen.getByText("No chats answered by AI in this period")).toBeInTheDocument();
    expect(screen.getByText("No handoffs yet")).toBeInTheDocument();
    expect(mockedApiFetch).not.toHaveBeenCalledWith(expect.stringContaining("/members"));
  });
});

describe("HomePage", () => {
  beforeEach(() => {
    mockedApiFetch.mockReset();
    replaceMock.mockReset();
  });

  it("sends agents to their landing page", async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: "u", email: "a@test", displayName: "A", role: "AGENT" },
      isLoading: false,
      error: null
    });
    const { container } = render(<HomePage />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/app/inbox"));
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the dashboard for owners", async () => {
    mockApi();
    mockedUseAuthSession.mockReturnValue({
      user: { id: "u", email: "o@test", displayName: "O", role: "OWNER", workspaceId: "ws-1" },
      isLoading: false,
      error: null
    });
    render(<HomePage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
