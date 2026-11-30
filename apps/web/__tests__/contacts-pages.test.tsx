import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ContactsPage from "../app/app/contacts/page";
import { ContactDetailView } from "../app/app/contacts/[id]/contact-detail-view";
import { apiFetch, apiFetchPage } from "../app/lib/api-client";

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn(),
  apiFetchPage: jest.fn()
}));

jest.mock("../app/lib/language-context", () => ({
  useLanguage: () => ({ locale: "en", setLocale: () => {} })
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;
const mockedApiFetchPage = apiFetchPage as jest.MockedFunction<typeof apiFetchPage>;

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    display_name: `Customer ${id}`,
    avatar_url: null,
    phone: "0812345678",
    email: null,
    attributes: {},
    notes: null,
    conversation_count: 2,
    last_message_at: "2026-11-30T03:00:00.000Z",
    handler: "AI",
    ...overrides
  };
}

describe("ContactsPage", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockedApiFetchPage.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function flush() {
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
  }

  it("lists contacts with chat count, last chat and handler", async () => {
    mockedApiFetchPage.mockResolvedValue({
      data: [row("c1"), row("c2", { display_name: null, handler: "HUMAN", conversation_count: 0, last_message_at: null })],
      meta: { page: 1, limit: 20, total: 2 }
    } as never);
    render(<ContactsPage />);
    await flush();

    const link = await screen.findByRole("link", { name: /Customer c1/ });
    expect(link).toHaveAttribute("href", "/app/contacts/c1");
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByTestId("handler-badge")).toHaveAttribute("data-handler", "AI");
    expect(within(rows[2]).getByText("No name")).toBeInTheDocument();
    expect(within(rows[2]).getByTestId("handler-badge")).toHaveAttribute("data-handler", "HUMAN");
    expect(within(rows[1]).getAllByRole("cell")[3]).toHaveTextContent("2");
    expect(within(rows[2]).getAllByRole("cell")[3]).toHaveTextContent("0");
    expect(mockedApiFetchPage).toHaveBeenCalledWith("/api/v1/customers?page=1&limit=20");
  });

  it("searches after typing stops", async () => {
    mockedApiFetchPage.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } } as never);
    render(<ContactsPage />);
    await flush();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: " som " } });
    await flush();

    await waitFor(() => expect(mockedApiFetchPage).toHaveBeenLastCalledWith("/api/v1/customers?page=1&limit=20&search=som"));
    expect(await screen.findByText('No contacts match "som"')).toBeInTheDocument();
  });

  it("pages through results", async () => {
    mockedApiFetchPage.mockImplementation(async (path: string) =>
      ({
        data: [row(path.includes("page=2") ? "p2" : "p1")],
        meta: { page: path.includes("page=2") ? 2 : 1, limit: 20, total: 45 }
      }) as never
    );
    render(<ContactsPage />);
    await flush();
    expect(await screen.findByText("1 / 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flush();
    expect(await screen.findByRole("link", { name: /Customer p2/ })).toBeInTheDocument();
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(screen.getByText("45")).toBeInTheDocument();
  });

  it("shows an empty state and errors", async () => {
    mockedApiFetchPage.mockResolvedValueOnce({ data: [], meta: { page: 1, limit: 20, total: 0 } } as never);
    const { unmount } = render(<ContactsPage />);
    await flush();
    expect(await screen.findByText(/No contacts yet/)).toBeInTheDocument();
    unmount();

    mockedApiFetchPage.mockRejectedValue(new Error("FORBIDDEN: Forbidden resource"));
    render(<ContactsPage />);
    await flush();
    expect(await screen.findByRole("alert")).toHaveTextContent("FORBIDDEN");
  });
});

const detail = {
  id: "c1",
  display_name: "Som",
  avatar_url: null,
  phone: "081",
  email: "som@shop.test",
  attributes: { size: "M", old: "x" },
  customer_notes: "VIP",
  tags: ["VIP", "ลูกค้าประจำ"],
  notes: [{ text: "ขอใบกำกับภาษี", created_at: "2026-11-29T03:00:00.000Z" }],
  conversations: [
    { id: "conv-1", channel_name: "Main LINE", status: "OPEN", handler: "HUMAN", last_message_at: "2026-11-30T03:00:00.000Z" }
  ]
};

describe("ContactDetailView", () => {
  beforeEach(() => mockedApiFetch.mockReset());

  function mockDetail(onPatch?: (body: Record<string, unknown>) => unknown) {
    mockedApiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        const result = onPatch?.(body);
        if (result instanceof Error) throw result;
        return {} as never;
      }
      if (path === "/api/v1/customers/c1") return detail as never;
      throw new Error(`unexpected ${path}`);
    });
  }

  it("shows details, tags, chats and chat notes", async () => {
    mockDetail();
    render(<ContactDetailView id="c1" locale="en" canEdit />);

    expect(await screen.findByRole("heading", { name: "Som" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Tags" })).toHaveTextContent("ลูกค้าประจำ");
    expect(screen.getByDisplayValue("som@shop.test")).toBeInTheDocument();
    expect(screen.getByDisplayValue("M")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Main LINE/ })).toHaveAttribute("href", "/app/inbox?conversationId=conv-1");
    expect(screen.getByText("ขอใบกำกับภาษี")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves only what changed, including removed details", async () => {
    const patches: Array<Record<string, unknown>> = [];
    mockDetail((body) => patches.push(body));
    render(<ContactDetailView id="c1" locale="en" canEdit />);
    await screen.findByRole("heading", { name: "Som" });

    fireEvent.change(screen.getByDisplayValue("081"), { target: { value: "0899999999" } });
    fireEvent.change(screen.getByDisplayValue("M"), { target: { value: "L" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove old" }));
    fireEvent.click(screen.getByRole("button", { name: "Add detail" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Detail name 2" }), { target: { value: "city" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Detail value 2" }), { target: { value: "BKK" } });
    fireEvent.change(screen.getByDisplayValue("VIP"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    expect(patches).toEqual([
      { phone: "0899999999", notes: null, attributes: { size: "L", city: "BKK", old: null } }
    ]);
  });

  it("blocks invalid and duplicate detail names", async () => {
    mockDetail();
    render(<ContactDetailView id="c1" locale="en" canEdit />);
    await screen.findByRole("heading", { name: "Som" });

    fireEvent.change(screen.getByRole("textbox", { name: "Detail name 2" }), { target: { value: "size" } });
    expect(screen.getAllByText("Duplicate name").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Detail name 2" }), { target: { value: "a.b" } });
    expect(screen.getByText("No . or $")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows a save error", async () => {
    mockDetail(() => new Error("Bad Request"));
    render(<ContactDetailView id="c1" locale="en" canEdit />);
    await screen.findByRole("heading", { name: "Som" });

    fireEvent.change(screen.getByDisplayValue("081"), { target: { value: "082" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bad Request");
  });

  it("is read only for roles that cannot edit", async () => {
    mockDetail();
    render(<ContactDetailView id="c1" locale="en" canEdit={false} />);
    await screen.findByRole("heading", { name: "Som" });

    expect(screen.getByDisplayValue("081")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add detail" })).not.toBeInTheDocument();
  });

  it("shows a load error", async () => {
    mockedApiFetch.mockRejectedValue(new Error("Customer not found"));
    render(<ContactDetailView id="missing" locale="th" canEdit />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Customer not found");
    expect(screen.getByRole("link", { name: /ลูกค้าทั้งหมด/ })).toHaveAttribute("href", "/app/contacts");
  });
});
