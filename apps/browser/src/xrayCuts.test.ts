// X-ray cuts (Labs, BRW-20): each open page is told the sites cut for its own site, on navigation and when a cut
// changes; private tabs' cuts are never saved; with the switch off every page is told to block nothing.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ blocked: [] as [string, string[]][], saved: [] as unknown[], listeners: [] as ((e: unknown) => void)[], refuse: new Set<string>() }));
vi.mock("./state", async () => {
  const { signal } = await import("@preact/signals");
  return {
    settings: signal({ labsXray: false }),
    tabs: signal({ tabs: [{ id: "t1", url: "https://www.news.test/a", private: false }, { id: "t2", url: "https://news.test/b", private: true }, { id: "t3", url: "https://shop.test/", private: false }] }),
  };
});
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal({ t1: { wvId: "w1" }, t2: { wvId: "w2" }, t3: { wvId: "w3" } }) }));
vi.mock("./mini", () => ({ mini: { kv: { get: async () => ({ "news.test": ["ads.test"] }), set: async (_k: string, v: unknown) => { h.saved.push(v); } } } }));
vi.mock("./webview", () => ({
  wv: {
    setBlocked: async (id: string, hosts: string[]) => {
      if (h.refuse.has(id)) throw { code: "unsupported" };
      h.blocked.push([id, hosts]);
      return { ok: true, blocked: hosts.length };
    },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

const { startXrayCuts, setCut, setCuts, cutsForPage, cutUnsupported } = await import("./xrayCuts");
const { settings } = (await import("./state")) as unknown as { settings: ReturnType<typeof signal<{ labsXray: boolean }>> };
const emit = (e: unknown) => { for (const f of h.listeners) f(e); };
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("X-ray cuts", () => {
  it("tells each page its site's cuts only with the switch on, again on navigation, and keeps private cuts unsaved", async () => {
    startXrayCuts();
    await settle();
    expect(h.blocked, "off: nothing is sent").toEqual([]);
    settings.value = { labsXray: true };
    expect(h.blocked).toEqual([["w1", ["ads.test"]], ["w2", ["ads.test"]]]);
    h.blocked.length = 0;

    emit({ type: "webview.event", id: "w1", event: "navigated", url: "https://news.test/c" });
    expect(h.blocked, "the same site: the list is unchanged, no call").toEqual([]);
    emit({ type: "webview.event", id: "w1", event: "navigated", url: "https://shop.test/" });
    expect(h.blocked, "another site: its own (empty) list").toEqual([["w1", []]]);
    h.blocked.length = 0;

    setCut("w3", "px.test", true);
    expect(h.blocked).toEqual([["w1", ["px.test"]], ["w3", ["px.test"]]]);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"], "shop.test": ["px.test"] });
    h.blocked.length = 0;

    const saves = h.saved.length;
    setCut("w2", "cdn.test", true);
    expect(h.saved.length, "a cut in a private tab is never saved").toBe(saves);
    expect(cutsForPage("w2").sites).toEqual(["ads.test", "cdn.test"]);
    expect(h.blocked).toEqual([["w2", ["ads.test", "cdn.test"]]]);
    h.blocked.length = 0;

    h.refuse.add("w3");
    setCut("w3", "px.test", false);
    await settle();
    expect(cutUnsupported.value.has("w3"), "an engine that cannot cut says so").toBe(true);
    expect(h.blocked, "lifting the cut tells the other page of that site").toEqual([["w1", []]]);

    h.blocked.length = 0;
    const before = h.saved.length;
    setCuts("w3", ["doubleclick.net", "google-analytics.com"], true);
    expect(h.blocked, "a company's sites go as one change: one call per page (w3's engine refuses)").toEqual([["w1", ["doubleclick.net", "google-analytics.com"]]]);
    expect(h.saved.length - before, "and one save").toBe(1);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"], "shop.test": ["doubleclick.net", "google-analytics.com"] });
    setCuts("w3", ["doubleclick.net", "google-analytics.com"], false);
    expect(h.saved.at(-1)).toEqual({ "news.test": ["ads.test"] });

    h.blocked.length = 0;
    settings.value = { labsXray: false };
    expect(h.blocked, "off: every page that still had cuts is told to block nothing").toEqual([["w2", []]]);
  });
});
