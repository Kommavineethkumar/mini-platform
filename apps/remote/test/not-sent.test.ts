// @vitest-environment happy-dom
// What a phone says when a press does not get through to the computer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLinkSource, type LinkEnv, type LinkSource } from "../src/client";
import { connExplain } from "../src/model";
import { snapshot } from "./fixtures";

afterEach(() => { vi.useRealTimers(); });

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const settle = () => new Promise((r) => setTimeout(r, 20));
const there = async (_url: string, _init?: RequestInit) => answer(200, { snapshot: snapshot() });
function phone() {
  const fetch = vi.fn(there);
  const env: LinkEnv = { fetch, location: { pathname: "/remote/rs_1", search: "", hash: "" }, storage: [{ getItem: () => JSON.stringify({ clientToken: "held", deviceId: "d1" }), setItem: () => {}, removeItem: () => {} }] };
  const source = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: "direct" }, env);
  return { fetch, source, stop: source.start({ snapshot: () => {}, state: () => {} }) };
}

describe("a press that does not get through", () => {
  const press = (s: LinkSource) => s.send({ op: "set_dnd", enabled: true });

  it("says so in plain words, not the browser's", async () => {
    const t = phone();
    await settle();
    t.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await press(t.source)).error?.message).toMatch(/^Can't reach your computer\./);
    t.fetch.mockImplementation(there);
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

  it("stops saying Live when the press shows the computer cannot be reached", async () => {
    const states: string[] = [];
    const streams: { readyState: number; onopen: (() => void) | null }[] = [];
    class Stream { onopen = null; onmessage = null; onerror = null; readyState = 1; constructor() { streams.push(this); } addEventListener() {} close() { this.readyState = 2; } }
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer(200, { snapshot: snapshot() }));
    const source = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: "direct" }, {
      fetch, EventSource: Stream as unknown as LinkEnv["EventSource"], location: { pathname: "/remote/rs_1", search: "", hash: "" },
      storage: [{ getItem: () => JSON.stringify({ clientToken: "held", deviceId: "d1" }), setItem: () => {}, removeItem: () => {} }],
    });
    const stop = source.start({ snapshot: () => {}, state: (s) => { states.push(s); } });
    await settle();
    expect(states.at(-1)).toBe("live");
    fetch.mockRejectedValue(new TypeError("Failed to fetch")); // asleep: the stream has not noticed yet
    await press(source);
    await settle();
    expect(states.at(-1)).toBe("reconnecting");
    expect(streams[0]!.readyState).toBe(2);
    stop();
  });

  it("a press while the phone reconnects is not kept for later, and the line about it does not say that it is", async () => {
    const t = phone();
    await settle();
    const { context } = snapshot(), offline = new TypeError("Failed to fetch");
    const presses = [
      () => t.source.send({ op: "focus_app", appId: "dev.mini.notes" }),
      () => t.source.send({ op: "decide_request", requestId: "rq1", decision: "allow_once" }),
      () => t.source.send({ op: "invoke_action", action: "notes.list.v1", input: {} }, { workspace: context.workspace }),
    ];
    for (const go of presses) {
      t.fetch.mockRejectedValue(offline);
      expect((await go()).error?.message).toMatch(/^Can't reach your computer\./);
    }
    t.fetch.mockImplementation(there);
    const sent = () => t.fetch.mock.calls.filter(([url]) => url.endsWith("/command")).length;
    expect(sent()).toBe(presses.length);
    await t.source.refresh(); // the connection is back
    await settle();
    expect(sent()).toBe(presses.length);
    expect(connExplain("reconnecting")?.message).toMatch(/may not get through/);
    expect(connExplain("reconnecting")?.message).not.toMatch(/\bwaits?\b/);
    t.stop();
  });

  it("a press the computer refused leaves the connection as it is", async () => {
    const t = phone();
    await settle();
    const before = t.fetch.mock.calls.length;
    t.fetch.mockResolvedValueOnce(answer(403, { error: { code: "forbidden", message: "This phone may only read." } }));
    await press(t.source);
    await settle();
    expect(t.fetch.mock.calls.length).toBe(before + 1);
    t.stop();
  });
});
