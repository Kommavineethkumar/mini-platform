// @vitest-environment happy-dom
// What a phone says when a press does not get through to the computer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLinkSource, type LinkEnv, type LinkSource } from "../src/client";
import { snapshot } from "./fixtures";

afterEach(() => { vi.useRealTimers(); });

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const settle = () => new Promise((r) => setTimeout(r, 20));
function phone() {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer(200, { snapshot: snapshot() }));
  const env: LinkEnv = { fetch, location: { pathname: "/remote/rs_1", search: "", hash: "" }, storage: [{ getItem: () => JSON.stringify({ clientToken: "held", deviceId: "d1" }), setItem: () => {}, removeItem: () => {} }] };
  const source = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: "direct" }, env);
  return { fetch, source, stop: source.start({ snapshot: () => {}, state: () => {} }) };
}

describe("a press that does not get through", () => {
  const press = (s: LinkSource) => s.send({ op: "set_dnd", enabled: true });

  it("says so in plain words, not the browser's", async () => {
    const t = phone();
    await settle();
    t.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect((await press(t.source)).error?.message).toMatch(/^Can't reach your computer\./);
    t.fetch.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }));
    expect((await press(t.source)).error?.message).toBe("Mini hit a problem on your computer. Try again in a moment.");
    t.stop();
  });

  it("one the computer never answered may have been done, and is said to be so", async () => {
    vi.useFakeTimers();
    const t = phone();
    await vi.advanceTimersByTimeAsync(10);
    t.fetch.mockImplementation((_url, init) => new Promise((_, no) => { init?.signal?.addEventListener("abort", () => no(new DOMException("This operation was aborted", "AbortError"))); }));
    const sent = press(t.source);
    await vi.advanceTimersByTimeAsync(35_100);
    expect((await sent).error).toEqual({ code: "timeout", message: "Your computer did not answer in time. It may still have done it, so look there before you try again." });
    t.stop();
  });

  it("keeps what the computer itself said", async () => {
    const t = phone();
    await settle();
    t.fetch.mockResolvedValueOnce(answer(403, { error: { code: "forbidden", message: "This phone may only read." } }));
    expect((await press(t.source)).error).toEqual({ code: "forbidden", message: "This phone may only read." });
    t.stop();
  });
});
