// @vitest-environment happy-dom
// A phone's link opened again, or in two tabs of the phone's browser.
import { describe, expect, it, vi } from "vitest";
import { createLinkSource, type LinkEnv } from "../src/client";
import { snapshot } from "./fixtures";

const KEY = "mini.remote.client.rs_1";
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** The computer: the tokens it takes, and the one code it still takes. */
function computer(tokens: string[], code?: string) {
  const good = new Set(tokens);
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/pair")) {
      if (!code || JSON.parse(String(init?.body)).code !== code) return answer(403, { error: { code: "forbidden", message: "That code is wrong or has run out." } });
      good.add("fresh");
      return answer(200, { clientToken: "fresh", deviceId: "d2", sessionId: "rs_1", expiresAt: 0, snapshot: snapshot() });
    }
    const token = (init?.headers as Record<string, string> | undefined)?.Authorization?.slice(7);
    if (!good.has(token ?? "")) return answer(401, { error: { message: "This phone is no longer connected." } });
    return url.endsWith("/command") ? answer(200, { ok: true, status: "ok" }) : answer(200, { snapshot: snapshot() });
  });
  return { good, fetch };
}
const storage = (held?: string) => {
  const m = new Map<string, string>(held ? [[KEY, JSON.stringify({ clientToken: held, deviceId: "d1" })]] : []);
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
function tab(fetch: LinkEnv["fetch"], store: ReturnType<typeof storage>, hash = "") {
  const heard: [string, string | undefined][] = [];
  const env: LinkEnv = { fetch, location: { pathname: "/remote/rs_1", search: "", hash }, history: { replaceState: () => {} }, storage: [store] };
  const source = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: "direct" }, env);
  const stop = source.start({ snapshot: () => {}, state: (s, why) => { heard.push([s, why]); } });
  return { heard, source, stop, now: () => heard.at(-1)?.[0] };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("the link opened again", () => {
  it("a phone that is still connected stays so when its old link is opened once more", async () => {
    const c = computer(["held"]), store = storage("held");
    const t = tab(c.fetch, store, "#pair=USED-CODE");
    await settle();
    expect(t.now()).toBe("live");
    expect(store.m.has(KEY)).toBe(true);
    t.stop();
  });

  it("one that is not connected any more is told about the code", async () => {
    const c = computer([]), t = tab(c.fetch, storage("ended"), "#pair=USED-CODE");
    await settle();
    expect(t.heard.at(-1)).toEqual(["unpaired", "That code is wrong or has run out."]);
    t.stop();
  });
});

describe("two tabs of one phone", () => {
  it("a tab whose access ended goes on with the one the other tab was given, and does not take it away", async () => {
    const c = computer(["old"], "NEW1-CODE"), store = storage("old");
    const first = tab(c.fetch, store);
    await settle();
    c.good.delete("old");
    const second = tab(c.fetch, store, "#pair=NEW1-CODE");
    await settle();
    expect(second.now()).toBe("live");
    await first.source.refresh();
    await settle();
    expect(first.now()).toBe("live");
    expect(JSON.parse(store.m.get(KEY)!).clientToken).toBe("fresh");
    first.stop(); second.stop();
  });
});
