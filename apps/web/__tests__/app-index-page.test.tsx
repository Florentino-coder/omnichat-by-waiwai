import { render, waitFor } from "@testing-library/react";
import AppIndexPage from "../app/app/page";
import { useAuthSession } from "../app/lib/use-auth-session";

const replaceMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: jest.fn() })
}));

jest.mock("../app/lib/use-auth-session", () => ({
  useAuthSession: jest.fn()
}));

const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;

function sessionFor(role: string | undefined, isLoading = false) {
  return {
    user: role ? { id: "u1", email: "u@test.com", displayName: "U", role } : null,
    isLoading,
    error: null
  };
}

describe("/app index", () => {
  beforeEach(() => replaceMock.mockReset());

  it.each([
    ["OWNER", "/app/inbox"],
    ["AGENT", "/app/inbox"],
    ["QC", "/app/qa"],
    ["VIEWER", "/app/reports"]
  ])("sends %s to %s", async (role, path) => {
    mockedUseAuthSession.mockReturnValue(sessionFor(role));
    render(<AppIndexPage />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith(path));
  });

  it("waits for the session before redirecting", () => {
    mockedUseAuthSession.mockReturnValue(sessionFor(undefined, true));
    render(<AppIndexPage />);
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
