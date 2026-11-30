import { apiFetchPage } from "../app/lib/api-client";

function respond(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);
}

describe("apiFetchPage", () => {
  afterEach(() => {
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  function installFetch(impl: () => Promise<Response>) {
    const fetchMock = jest.fn(impl);
    Object.defineProperty(globalThis, "fetch", { configurable: true, value: fetchMock });
    return fetchMock;
  }

  it("returns data with page meta", async () => {
    installFetch(() => respond(200, { success: true, data: [{ id: "c1" }], meta: { page: 2, limit: 20, total: 41 } }));
    await expect(apiFetchPage("/api/v1/customers?page=2")).resolves.toEqual({
      data: [{ id: "c1" }],
      meta: { page: 2, limit: 20, total: 41 }
    });
  });

  it("returns null meta when the envelope has none or there is no envelope", async () => {
    installFetch(() => respond(200, { success: true, data: [] }));
    await expect(apiFetchPage("/x")).resolves.toEqual({ data: [], meta: null });

    installFetch(() => respond(200, [1, 2]));
    await expect(apiFetchPage("/x")).resolves.toEqual({ data: [1, 2], meta: null });
  });

  it("throws the API error message", async () => {
    installFetch(() => respond(403, { success: false, error: { code: "FORBIDDEN", message: "Forbidden resource" } }));
    await expect(apiFetchPage("/x")).rejects.toThrow("FORBIDDEN: Forbidden resource");

    installFetch(() => respond(200, { success: false, error: { message: "Nope" } }));
    await expect(apiFetchPage("/x")).rejects.toThrow("Nope");
  });
});
