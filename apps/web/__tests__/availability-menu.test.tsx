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

function lastAvailabilityBody(): unknown {
  const call = mockedApiFetch.mock.calls.at(-1);
  return call ? JSON.parse(String((call[1] as RequestInit).body)) : null;
}

describe("AvailabilityMenu", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockedApiFetch.mockReset();
    mockedApiFetch.mockResolvedValue({} as never);
    setVisibility("visible");
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("starts offline and saves a new status", async () => {
    render(<AvailabilityMenu locale="en" />);
    expect(screen.getByRole("button", { name: "Status: Offline" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Status: Offline" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Online" }));

    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedApiFetch).toHaveBeenCalledWith(
        "/api/v1/users/me/availability",
        expect.objectContaining({ method: "PATCH" })
      )
    );
    expect(lastAvailabilityBody()).toEqual({ availability: "ONLINE" });
    expect(window.localStorage.getItem("chatwai.availability")).toBe("ONLINE");
  });

  it("restores the last chosen status without calling the API", () => {
    window.localStorage.setItem("chatwai.availability", "AWAY");
    render(<AvailabilityMenu locale="th" />);
    expect(screen.getByRole("button", { name: "สถานะ: ไม่อยู่" })).toBeInTheDocument();
    expect(mockedApiFetch).not.toHaveBeenCalled();
  });

  it("rolls back and shows an error when saving fails", async () => {
    mockedApiFetch.mockRejectedValueOnce(new Error("nope"));
    render(<AvailabilityMenu locale="en" />);

    fireEvent.click(screen.getByRole("button", { name: "Status: Offline" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Online" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not change status");
    expect(screen.getByRole("button", { name: "Status: Offline" })).toBeInTheDocument();
    expect(window.localStorage.getItem("chatwai.availability")).toBeNull();
  });

  it("goes away after the tab is hidden for 10 minutes and comes back online", async () => {
    window.localStorage.setItem("chatwai.availability", "ONLINE");
    jest.useFakeTimers();
    render(<AvailabilityMenu locale="en" />);
    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();

    act(() => setVisibility("hidden"));
    await act(async () => {
      jest.advanceTimersByTime(AUTO_AWAY_MS);
    });
    expect(screen.getByRole("button", { name: "Status: Away" })).toBeInTheDocument();
    expect(lastAvailabilityBody()).toEqual({ availability: "AWAY" });

    await act(async () => setVisibility("visible"));
    expect(screen.getByRole("button", { name: "Status: Online" })).toBeInTheDocument();
    expect(lastAvailabilityBody()).toEqual({ availability: "ONLINE" });
    expect(window.localStorage.getItem("chatwai.availability")).toBe("ONLINE");
  });

  it("does not auto-away when the person is not online", async () => {
    jest.useFakeTimers();
    render(<AvailabilityMenu locale="en" />);
    act(() => setVisibility("hidden"));
    await act(async () => {
      jest.advanceTimersByTime(AUTO_AWAY_MS);
    });
    expect(mockedApiFetch).not.toHaveBeenCalled();
  });
});
