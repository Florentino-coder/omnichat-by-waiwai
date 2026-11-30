import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { withAuthMeHandler } from "./auth-fetch-expect";
import InboxPage from "../app/app/inbox/page";

jest.mock("../app/lib/auth-cookies.server", () => ({
  readAccessTokenFromCookies: jest.fn().mockResolvedValue("access-token")
}));

jest.mock("../app/lib/api-proxy.server", () => ({
  readApiBaseUrl: jest.fn().mockReturnValue("")
}));

jest.mock("../app/lib/language-context", () => ({
  useLanguage: () => ({ locale: "th", setLocale: () => {} }),
  LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));

type ConversationFixture = Record<string, unknown>;

function conversation(overrides: ConversationFixture): ConversationFixture {
  return {
    externalThreadId: "U1",
    status: "OPEN",
    lastMessageAt: "2026-11-30T01:00:00.000Z",
    lineChannel: { id: "line-1", name: "Main LINE", badgeColor: "#0ea5e9", lineChannelId: "1234567890" },
    messages: [{ id: "preview-1", direction: "INBOUND", text: "สวัสดีค่ะ", createdAt: "2026-11-30T01:00:00.000Z" }],
    ...overrides
  };
}

const json = (data: unknown) => Promise.resolve({ ok: true, json: async () => ({ success: true, data }) });

function installInbox(
  conversations: ConversationFixture[],
  extra?: (url: string, init?: RequestInit) => unknown,
  handlerCounts?: { awaitingHuman: number; aiHandling: number }
) {
  const fetchMock = withAuthMeHandler(
    jest.fn((url: string, init?: RequestInit) => {
      const handled = extra?.(url, init);
      if (handled) return handled;
      const handlerChange = /\/api\/v1\/inbox\/conversations\/([^/]+)\/(takeover|handback)$/.exec(url);
      if (handlerChange && init?.method === "POST") {
        // Behave like the API: persist the change so the follow-up list reload sees it.
        const target = conversations.find((item) => item.id === handlerChange[1]);
        if (target) {
          Object.assign(
            target,
            handlerChange[2] === "takeover"
              ? { handler: "HUMAN" }
              : { handler: "AI", handoffReason: null, handoffSummary: null, assignedToMemberId: null }
          );
        }
        return json({ id: handlerChange[1], handler: target?.handler ?? null });
      }
      if (/\/api\/v1\/inbox\/conversations\/[^/]+\/messages/.test(url)) return json([]);
      if (url.startsWith("/api/v1/inbox/conversations?")) return json(conversations);
      if (url.includes("/members")) {
        return json([{ id: "member-1", user: { displayName: "สมชาย", email: "somchai@shop.test" } }]);
      }
      return json([]);
    }),
    { handlerCounts }
  );
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: fetchMock });
  return fetchMock;
}

describe("Inbox AI handler", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("omnichat.accessToken", "access-token");
    window.localStorage.setItem("omnichat.user", JSON.stringify({ role: "AGENT", workspaceId: "workspace-1" }));
  });

  afterEach(() => {
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it("shows who handles each chat on the list", async () => {
    installInbox([
      conversation({ id: "c-ai", displayName: "ลูกค้า AI", handler: "AI" }),
      conversation({
        id: "c-human",
        displayName: "ลูกค้าคน",
        handler: "HUMAN",
        handoffReason: "low_confidence",
        assignedToMemberId: "member-1"
      })
    ]);
    render(await InboxPage());

    const aiCard = await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" });
    const humanCard = await screen.findByRole("button", { name: "Open conversation ลูกค้าคน" });

    expect(within(aiCard).getByTestId("handler-badge")).toHaveAttribute("data-handler", "AI");
    expect(within(humanCard).getByTestId("handler-badge")).toHaveAttribute("data-handler", "HUMAN");
    await waitFor(() => expect(within(humanCard).getByTestId("handler-badge")).toHaveTextContent("สมชาย"));
  });

  it("filters chats waiting for a person and chats AI handles", async () => {
    installInbox([
      conversation({ id: "c-ai", displayName: "ลูกค้า AI", handler: "AI" }),
      conversation({ id: "c-human", displayName: "ลูกค้าคน", handler: "HUMAN", handoffReason: "keyword" }),
      conversation({ id: "c-done", displayName: "ลูกค้าปิดแล้ว", handler: "HUMAN", handoffReason: "keyword", status: "RESOLVED" })
    ]);
    render(await InboxPage());
    await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" });

    fireEvent.click(screen.getByRole("button", { name: /รอคนตอบ/ }));
    expect(await screen.findByRole("button", { name: "Open conversation ลูกค้าคน" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open conversation ลูกค้า AI" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open conversation ลูกค้าปิดแล้ว" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /AI ดูแล/ }));
    expect(await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open conversation ลูกค้าคน" })).not.toBeInTheDocument();
  });

  it("asks the API to filter and shows tenant-wide counts on the pills", async () => {
    const fetchMock = installInbox(
      [conversation({ id: "c-ai", displayName: "ลูกค้า AI", handler: "AI" })],
      undefined,
      { awaitingHuman: 37, aiHandling: 120 }
    );
    render(await InboxPage());
    await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" });

    await waitFor(() => expect(screen.getByRole("button", { name: /รอคนตอบ/ })).toHaveTextContent("37"));
    expect(screen.getByRole("button", { name: /AI ดูแล/ })).toHaveTextContent("120");

    fireEvent.click(screen.getByRole("button", { name: /รอคนตอบ/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/inbox/conversations?limit=10&offset=0&view=handoff",
        expect.anything()
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /AI ดูแล/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/inbox/conversations?limit=10&offset=0&handler=AI",
        expect.anything()
      )
    );
  });

  it("shows the handoff card and hands the chat back to AI", async () => {
    const fetchMock = installInbox(
      [
        conversation({
          id: "c-human",
          displayName: "ลูกค้าคน",
          handler: "HUMAN",
          handoffReason: "customer_request",
          handoffSummary: "ลูกค้าถามเรื่องคืนสินค้า สั่งไปเมื่อวาน",
          handlerChangedAt: "2026-11-30T01:05:00.000Z"
        })
      ],
    );
    render(await InboxPage());
    fireEvent.click(await screen.findByRole("button", { name: "Open conversation ลูกค้าคน" }));

    const card = await screen.findByTestId("handoff-card");
    expect(card).toHaveTextContent("ลูกค้าขอคุยกับคน");
    expect(card).toHaveTextContent("ลูกค้าถามเรื่องคืนสินค้า สั่งไปเมื่อวาน");
    expect(card).toHaveTextContent("ยังไม่มีคนรับ");

    expect(screen.getByTestId("handler-action")).toHaveTextContent("คืนให้ AI");
    fireEvent.click(screen.getByTestId("handler-action"));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/inbox/conversations/c-human/handback",
        expect.objectContaining({ method: "POST" })
      )
    );
    await waitFor(() => expect(screen.queryByTestId("handoff-card")).not.toBeInTheDocument());
  });

  it("tells agents AI is answering and lets them take over", async () => {
    const fetchMock = installInbox([conversation({ id: "c-ai", displayName: "ลูกค้า AI", handler: "AI" })]);
    render(await InboxPage());
    fireEvent.click(await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" }));

    expect(await screen.findByTestId("ai-handling-notice")).toBeInTheDocument();
    expect(screen.getByTestId("handler-action")).toHaveTextContent("รับช่วงต่อ");

    fireEvent.click(screen.getByTestId("handler-action"));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/inbox/conversations/c-ai/takeover",
        expect.objectContaining({ method: "POST" })
      )
    );
    await waitFor(() => expect(screen.queryByTestId("ai-handling-notice")).not.toBeInTheDocument());
  });

  it("shows an error when the takeover fails", async () => {
    installInbox([conversation({ id: "c-ai", displayName: "ลูกค้า AI", handler: "AI" })], (url) =>
      url.endsWith("/takeover")
        ? Promise.resolve({
            ok: false,
            status: 403,
            json: async () => ({ success: false, error: { code: "FORBIDDEN", message: "Forbidden" } })
          })
        : undefined
    );
    render(await InboxPage());
    fireEvent.click(await screen.findByRole("button", { name: "Open conversation ลูกค้า AI" }));
    fireEvent.click(await screen.findByTestId("handler-action"));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("treats chats without a handler as AI", async () => {
    installInbox([conversation({ id: "c-old", displayName: "ลูกค้าเก่า" })]);
    render(await InboxPage());

    const card = await screen.findByRole("button", { name: "Open conversation ลูกค้าเก่า" });
    expect(within(card).getByTestId("handler-badge")).toHaveAttribute("data-handler", "AI");
  });
});
