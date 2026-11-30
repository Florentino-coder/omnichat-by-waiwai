import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AiAgentPanel } from "../app/app/settings/ai-agent-panel";
import { apiFetch } from "../app/lib/api-client";

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn()
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

const settings = {
  aiAgentName: "น้องไว",
  aiAgentPersona: null,
  aiMaxTurnsBeforeHandoff: 8,
  aiHandBackAfterMinutes: 30,
  aiDebounceSeconds: 4,
  aiEnabledTools: ["add_tag", "update_customer", "verify_slip", "search_knowledge", "close_conversation", "handoff"],
  aiHandoffMessage: "ขอส่งต่อให้เจ้าหน้าที่นะคะ",
  enableAiAutoReply: false,
  aiAutoReplyConfidenceThreshold: 0.8,
  availableTools: ["add_tag", "update_customer", "verify_slip", "search_knowledge", "close_conversation", "handoff"]
};

function mockApi(overrides?: Partial<Record<string, (init?: RequestInit) => unknown>>) {
  mockedApiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const handler = overrides?.[`${init?.method ?? "GET"} ${path}`];
    if (handler) return handler(init) as never;
    if (path === "/api/v1/ai/agent/settings" && !init?.method) return settings as never;
    if (path === "/api/v1/ai/agent/settings" && init?.method === "PATCH") {
      return { ...settings, ...JSON.parse(String(init.body)) } as never;
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
}

function lastBody(path: string): Record<string, unknown> {
  const call = [...mockedApiFetch.mock.calls].reverse().find(([url]) => url === path);
  return JSON.parse(String((call?.[1] as RequestInit).body));
}

describe("AiAgentPanel", () => {
  beforeEach(() => mockedApiFetch.mockReset());

  it("loads settings and warns while auto reply is off", async () => {
    mockApi();
    render(<AiAgentPanel locale="th" />);

    expect(await screen.findByDisplayValue("น้องไว")).toBeInTheDocument();
    expect(screen.getByTestId("ai-agent-off-notice")).toBeInTheDocument();
    expect(screen.getByText(/ต่ำกว่า 0.80/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /ปิดแชท/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "บันทึก" })).toBeDisabled();
  });

  it("saves edited fields and turned-off tools", async () => {
    mockApi();
    render(<AiAgentPanel locale="en" />);
    const nameInput = await screen.findByDisplayValue("น้องไว");

    fireEvent.change(nameInput, { target: { value: "Wai" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Close chats/ }));
    fireEvent.change(screen.getByLabelText("Max AI turns"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    const body = lastBody("/api/v1/ai/agent/settings");
    expect(body).toMatchObject({ aiAgentName: "Wai", aiMaxTurnsBeforeHandoff: 5, aiAgentPersona: "" });
    expect(body.aiEnabledTools).not.toContain("close_conversation");
    expect(body.aiEnabledTools).toContain("handoff");
  });

  it("blocks invalid values before calling the API", async () => {
    mockApi();
    render(<AiAgentPanel locale="en" />);
    const nameInput = await screen.findByDisplayValue("น้องไว");

    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Max AI turns"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Use 1-50 characters")).toBeInTheDocument();
    expect(screen.getByText("1-50")).toBeInTheDocument();
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/v1/ai/agent/settings", expect.objectContaining({ method: "PATCH" }));
  });

  it("shows a save error", async () => {
    mockApi({
      "PATCH /api/v1/ai/agent/settings": () => {
        throw new Error("boom");
      }
    });
    render(<AiAgentPanel locale="en" />);
    fireEvent.change(await screen.findByDisplayValue("น้องไว"), { target: { value: "Wai" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
  });

  it("shows a load error", async () => {
    mockedApiFetch.mockRejectedValue(new Error("Forbidden"));
    render(<AiAgentPanel locale="en" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });

  it("runs a dry-run test and shows the result", async () => {
    mockApi({
      "POST /api/v1/ai/agent/test": () => ({
        reply: "ร้านเปิด 9 โมงค่ะ",
        confidence: 0.92,
        wouldSend: true,
        wouldHandOff: null,
        toolCalls: [{ name: "search_knowledge" }],
        provider: "gemini",
        latencyMs: 812
      })
    });
    render(<AiAgentPanel locale="th" />);
    await screen.findByDisplayValue("น้องไว");

    fireEvent.change(screen.getByRole("textbox", { name: "ข้อความทดสอบ" }), { target: { value: "ร้านเปิดกี่โมง" } });
    fireEvent.click(screen.getByRole("button", { name: "ถาม" }));

    const result = await screen.findByTestId("ai-agent-test-result");
    expect(result).toHaveTextContent("จะตอบลูกค้า");
    expect(result).toHaveTextContent("0.92");
    expect(result).toHaveTextContent("ร้านเปิด 9 โมงค่ะ");
    expect(result).toHaveTextContent("search_knowledge");
    expect(lastBody("/api/v1/ai/agent/test")).toEqual({ message: "ร้านเปิดกี่โมง" });
  });

  it("shows when the test would hand off", async () => {
    mockApi({
      "POST /api/v1/ai/agent/test": () => ({
        reply: null,
        confidence: 0.3,
        wouldSend: false,
        wouldHandOff: "low_confidence",
        toolCalls: []
      })
    });
    render(<AiAgentPanel locale="en" />);
    await screen.findByDisplayValue("น้องไว");

    const input = screen.getByRole("textbox", { name: "Test message" });
    fireEvent.change(input, { target: { value: "refund please" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const result = await screen.findByTestId("ai-agent-test-result");
    expect(result).toHaveTextContent("Would hand off");
    expect(result).toHaveTextContent("AI was not confident enough");
  });

  it("shows a test error", async () => {
    mockApi({
      "POST /api/v1/ai/agent/test": () => {
        throw new Error("Rate limited");
      }
    });
    render(<AiAgentPanel locale="en" />);
    await screen.findByDisplayValue("น้องไว");
    fireEvent.change(screen.getByRole("textbox", { name: "Test message" }), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Rate limited"));
  });
});
