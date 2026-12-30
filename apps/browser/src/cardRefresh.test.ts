// A page opened in the background for its live card: only on an allowed site, only for a look that lasts, without sound, and back to
// sleep after. The pages module is a stand-in that notes what it is asked, in order.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

type T = { id: string; url: string; sleeping?: boolean; muted?: boolean; private?: boolean; agent?: boolean; snoozedUntil?: number | null };
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "front" });
const pages = signal<Record<string, { wvId?: string }>>({});
let log: string[] = [];
const patch = (id: string, p: Partial<T>) => { tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) }; };
let opens = true, sleeps = true;
vi.mock("./unseen", async (orig) => { const real = await orig<typeof import("./unseen")>(); return { ...real, setQuiet: (id: string, on: boolean) => { log.push(on ? "quiet" : "sound"); real.setQuiet(id, on); } }; });
vi.mock("./state", () => ({ tabs, dispatch: async (a: { type: string; id: string }) => { log.push(a.type); if (a.type === "wake") patch(a.id, { sleeping: false }); } }));
vi.mock("./pages", () => ({
  pages,
  ensurePage: async (t: T) => { log.push(`open ${t.url} ${quiet.value.has(t.id) ? "quiet" : "loud"}`); if (opens) pages.value = { ...pages.value, [t.id]: { wvId: "wv" } }; },
  sleepTab: async (id: string, ok?: () => boolean) => { if (ok && !ok()) return; if (!sleeps) throw new Error("storage"); log.push("sleep"); patch(id, { sleeping: true }); pages.value = {}; },
}));
const { AGAIN_MS, LOOKED_MS, REST_MS, cardTabShown, lookAtAsleep, stopCardRefresh } = await import("./cardRefresh");
const { quiet } = await import("./unseen");
const { cardInSight } = await import("./cardInSight");

const ON = ["shop.example"];
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** As a card that is open asks: every three seconds. */
const look = async (times: number, id = "a", allowed = ON) => { const out: boolean[] = []; for (let i = 0; i < times; i++) { out.push(lookAtAsleep(id, allowed)); await wait(3_000); } return out; };
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); log = []; opens = sleeps = true; pages.value = {}; tabs.value = { activeId: "front", tabs: [{ id: "front", url: "https://news.example/" }, { id: "a", url: "https://shop.example/orders/9", sleeping: true }, { id: "b", url: "https://shop.example/cart", sleeping: true }] }; });
afterEach(async () => { await stopCardRefresh(); vi.useRealTimers(); });

it("opens the tab's own page without sound once the look has lasted, and puts it back to sleep after", async () => {
  expect(await look(1)).toEqual([false]);
  expect(log).toEqual([]);
  expect(await look(1)).toEqual([true]);
  expect(log).toEqual(["quiet", "wake", "open https://shop.example/orders/9 quiet"]);
  expect(cardInSight("a")).toBe(true);
  await look(4);
  expect(log).toHaveLength(3);
  await wait(REST_MS + 2_000);
  expect(log.slice(3)).toEqual(["sleep", "sound"]);
  expect(tabs.value.tabs.find((t) => t.id === "a")).toMatchObject({ sleeping: true });
  expect(cardInSight("a")).toBe(false);
});
it("opens nothing for a pointer that passes by, or a site that was not allowed", async () => {
  lookAtAsleep("a", ON); await wait(60_000); lookAtAsleep("a", ON);
  await look(5, "a", ["other.example"]);
  await look(5, "a", []);
  expect(LOOKED_MS).toBeLessThan(3_000);
  expect(log).toEqual([]);
});
it.each([["private", { private: true }], ["an agent's", { agent: true }], ["snoozed", { snoozedUntil: 1 }]])("never opens a tab that is %s", async (_, over) => {
  patch("a", over); await look(5); expect(log).toEqual([]);
});
it("holds one page at a time, and opens the same one again only after a while", async () => {
  await look(2);
  expect(await look(3, "b")).toEqual([false, false, false]);
  await wait(REST_MS + 5_000); log = [];
  await look(4); expect(log).toEqual([]);
  await wait(AGAIN_MS); await look(2); expect(log).toContain("wake");
});
it("leaves the page to the person who goes to the tab, with its sound", async () => {
  await look(2); log = [];
  tabs.value = { ...tabs.value, activeId: "a" }; cardTabShown("a");
  await wait(REST_MS * 3);
  expect(log).toEqual(["sound"]);
});
it("keeps a tab the person muted muted, and goes back to sleep when the page cannot open", async () => {
  patch("a", { muted: true }); opens = false;
  await look(2);
  expect(log).toEqual(["quiet", "wake", "open https://shop.example/orders/9 quiet", "sleep", "sound"]);
  expect(tabs.value.tabs.find((t) => t.id === "a")?.muted).toBe(true);
});
it("never writes the silence down in the tab, so that Mini closing in the middle leaves no tab muted", async () => {
  await look(2);
  expect(pages.value.a?.wvId).toBe("wv");
  expect(tabs.value.tabs.find((t) => t.id === "a")?.muted).toBeFalsy();
});
it("gives the tab its sound back when it cannot be put to sleep again", async () => {
  await look(2); sleeps = false;
  await wait(REST_MS + 5_000);
  expect(quiet.value.has("a")).toBe(false);
  expect(tabs.value.tabs.find((t) => t.id === "a")?.muted).toBeFalsy();
  sleeps = true;
});
