import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Topbar } from "../app/app/topbar";
import { apiFetch } from "../app/lib/api-client";

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn()
}));

jest.mock("../app/app/user-menu", () => ({
  UserMenu: () => <div>User menu</div>
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

function mockApi(routes: Record<string, unknown>) {
  mockedApiFetch.mockImplementation(async (path: string) => {
    if (path in routes) return routes[path] as never;
    throw new Error(`unexpected ${path}`);
  });
}

describe("Topbar", () => {
  beforeEach(() => mockedApiFetch.mockReset());

  it("shows workspace name and AI credit usage for owners", async () => {
    mockApi({
      "/api/v1/tenants/me": { id: "t1", name: "ร้านขนมบ้านสวน" },
      "/api/v1/inbox/ai-usage": { used: 3120, limit: 5000, planId: "pro" }
    });
    render(<Topbar role="OWNER" locale="en" onToggleLocale={() => {}} />);

    expect(await screen.findByText("ร้านขนมบ้านสวน")).toBeInTheDocument();
    expect(await screen.findByTestId("topbar-usage")).toHaveTextContent("pro · 3,120/5,000 AI credits");
  });

  it("does not request usage for agents", async () => {
    mockApi({ "/api/v1/tenants/me": { id: "t1", name: "Shop" } });
    render(<Topbar role="AGENT" locale="th" onToggleLocale={() => {}} />);

    expect(await screen.findByText("Shop")).toBeInTheDocument();
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/v1/inbox/ai-usage");
    expect(screen.queryByTestId("topbar-usage")).not.toBeInTheDocument();
  });

  it("falls back to the product name when the tenant cannot load", async () => {
    mockedApiFetch.mockRejectedValue(new Error("nope"));
    render(<Topbar role="OWNER" locale="en" onToggleLocale={() => {}} />);

    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalled());
    expect(screen.getByTestId("topbar-workspace")).toHaveTextContent("Chat-Wai");
    expect(screen.queryByTestId("topbar-usage")).not.toBeInTheDocument();
  });

  it("toggles the language with a text button", () => {
    mockApi({ "/api/v1/tenants/me": { id: "t1", name: "Shop" } });
    const onToggle = jest.fn();
    render(<Topbar role="AGENT" locale="th" onToggleLocale={onToggle} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Switch to English" })).toHaveTextContent("EN");
  });
});
