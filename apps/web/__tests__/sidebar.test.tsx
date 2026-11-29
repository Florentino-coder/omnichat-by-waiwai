import { fireEvent, render, screen, within } from "@testing-library/react";
import { Sidebar } from "../app/app/sidebar";

let mockPathname = "/app/inbox";
let mockSearch = "";

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch)
}));

describe("Sidebar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockPathname = "/app/inbox";
    mockSearch = "";
  });

  it("shows labelled groups for owners", () => {
    render(<Sidebar role="OWNER" locale="en" isLoading={false} />);
    const nav = screen.getByLabelText("Primary");

    expect(within(nav).getByText("Chat")).toBeInTheDocument();
    expect(within(nav).getByText("Workspace")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "AI Agent" })).toHaveAttribute("href", "/app/settings?tab=ai");
    expect(within(nav).getByRole("link", { name: "Inbox" })).toHaveAttribute("aria-current", "page");
  });

  it("hides workspace admin from agents", () => {
    render(<Sidebar role="AGENT" locale="th" isLoading={false} />);
    const nav = screen.getByLabelText("Primary");

    expect(within(nav).getByRole("link", { name: "กล่องข้อความ" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "บรอดแคสต์" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "ทีม" })).not.toBeInTheDocument();
    expect(within(nav).queryByText("Workspace")).toBeInTheDocument();
  });

  it("marks the settings tab from the query as current", () => {
    mockPathname = "/app/settings";
    mockSearch = "tab=channels";
    render(<Sidebar role="ADMIN" locale="en" isLoading={false} />);
    const nav = screen.getByLabelText("Primary");

    expect(within(nav).getByRole("link", { name: "LINE channels" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Inbox" })).not.toHaveAttribute("aria-current");
  });

  it("treats a bare settings URL as the role's default tab", () => {
    mockPathname = "/app/settings";
    render(<Sidebar role="AGENT" locale="en" isLoading={false} />);
    const nav = screen.getByLabelText("Primary");

    expect(within(nav).getByRole("link", { name: "Quick replies" })).toHaveAttribute("aria-current", "page");
  });

  it("collapses to icons and remembers the choice", () => {
    const { unmount } = render(<Sidebar role="OWNER" locale="en" isLoading={false} />);
    const nav = screen.getByLabelText("Primary");

    fireEvent.click(screen.getByRole("button", { name: "Collapse menu" }));
    expect(nav).toHaveAttribute("data-collapsed", "true");
    expect(nav).toHaveClass("w-14");
    expect(within(nav).queryByText("Chat")).not.toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Inbox" })).toHaveAttribute("title", "Inbox");
    expect(window.localStorage.getItem("chatwai.sidebarCollapsed")).toBe("1");

    unmount();
    render(<Sidebar role="OWNER" locale="en" isLoading={false} />);
    expect(screen.getByLabelText("Primary")).toHaveAttribute("data-collapsed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Expand menu" }));
    expect(screen.getByLabelText("Primary")).toHaveAttribute("data-collapsed", "false");
    expect(window.localStorage.getItem("chatwai.sidebarCollapsed")).toBe("0");
  });

  it("renders skeleton rows while the session loads", () => {
    render(<Sidebar role={null} locale="en" isLoading />);
    const nav = screen.getByLabelText("Primary");

    expect(nav.querySelectorAll("[data-nav-skeleton]")).toHaveLength(5);
    expect(within(nav).queryAllByRole("link")).toHaveLength(0);
  });
});
