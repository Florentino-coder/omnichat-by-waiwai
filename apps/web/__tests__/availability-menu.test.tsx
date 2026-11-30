import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AUTO_AWAY_MS, AvailabilityMenu } from "../app/app/availability-menu";
import { apiFetch } from "../app/lib/api-client";

jest.mock("../app/lib/api-client", () => ({
  apiFetch: jest.fn()
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function lastPatchBody(): unknown {
  const call = [...mockedApiFetch.mock.calls].reverse().find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
  return call ? JSON.parse(String((call[1] as RequestInit).body)) : null;
}

function mockServer(stored: string | Error) {
  mockedApiFetch.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return {} as never;
    if (stored instanceof Error) throw stored;
    return { memberId: "m-1", availability: stored } as never;
  });
}

describe("AvailabilityMenu", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockedApiFetch.mockReset();
    setVisibility("visible");
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("shows the status stored on the server for this workspace", async () => {
    mockServer("AWAY");
    render(<AvailabilityMenu locale="th" />);

    expect(await screen.findByRole("button", { name: "สถานะ: ไม่อยู่" })).toBeInTheDocument();
    expect(mockedApiFetch).toHaveBeenCalledWith("/api/v1/users/me/availability");
  });

  it("ignores a stale local value and keeps Offline when the server cannot be read", async () => {
    window.localStorage.setItem("chatwai.availability", "ONLINE");
    mockServer(new Error("down"));
    render(<AvailabilityMenu locale="en" />);

    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Status: Offline" })).toBeInTheDocument();
  });

  it("saves a new status to the server", async () => {
    mockServer("OFFLINE");
    render(<AvailabilityMenu locale="en" />);
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Status: Offline" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Online" }));

    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedApiFetch).toHaveBeenCalledWith(
        "/api/v1/users/me/availability",
        expect.objectContaining({ method: "PATCH" })
      )
    );
    expect(lastPatchBody()).toEqual({ availability: "ONLINE" });
  });

  it("rolls back and shows an error when saving fails", async () => {
    mockedApiFetch.mockImplementation(async (_path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new Error("nope");
      return { availability: "OFFLINE" } as never;
    });
    render(<AvailabilityMenu locale="en" />);
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Status: Offline" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Online" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not change status");
    expect(screen.getByRole("button", { name: "Status: Offline" })).toBeInTheDocument();
  });

  it("goes away after the tab is hidden for 10 minutes and comes back online", async () => {
    mockServer("ONLINE");
    jest.useFakeTimers();
    render(<AvailabilityMenu locale="en" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();

    act(() => setVisibility("hidden"));
    await act(async () => {
      jest.advanceTimersByTime(AUTO_AWAY_MS);
    });
    expect(screen.getByRole("button", { name: "Status: Away" })).toBeInTheDocument();
    expect(lastPatchBody()).toEqual({ availability: "AWAY" });

    await act(async () => setVisibility("visible"));
    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();
    expect(lastPatchBody()).toEqual({ availability: "ONLINE" });
  });

  it("does not auto-away when the person is not online", async () => {
    mockServer("OFFLINE");
    jest.useFakeTimers();
    render(<AvailabilityMenu locale="en" />);
    await act(async () => {
      await Promise.resolve();
    });
    act(() => setVisibility("hidden"));
    await act(async () => {
      jest.advanceTimersByTime(AUTO_AWAY_MS);
    });
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/v1/users/me/availability", expect.objectContaining({ method: "PATCH" }));
  });
});
