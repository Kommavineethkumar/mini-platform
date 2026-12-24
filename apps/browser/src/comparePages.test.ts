// Compare pages, the live half (Labs, `labsComparePages`): which tabs may be read and when, what is written, what a press on a value
// does, and that nothing runs with the switch off. The pages are the fixtures, each a page of its own; the engine is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture, pageFrom, type FixtureName, type FixturePage } from "./test-support/comparePages";

const fx = vi.hoisted(() => ({ run: new Map<string, (s: string) => unknown>(), evalIn: vi.fn(), wake: vi.fn(), sleep: vi.fn(), mute: vi.fn(), pick: vi.fn() }));
vi.mock("./pages", async (orig) => ({
  ...(await orig<typeof import("./pages")>()), evalIn: fx.evalIn, waitLoaded: async () => true, ensurePage: fx.wake, sleepTab: fx.sleep, setTabMuted: fx.mute,
}));
vi.mock("./elementPop", () => ({ pickElement: fx.pick }));

import { compareOn, canCompare, comparePick, openCompare } from "./compareOpen";
import { AGAIN_MS, SETTLE_MS, change, comparisons, comparisonOf, edit, followComparison, forgetCompared, goToValue, askAgentAbout, loadComparisons, makeComparison, pageStates, pickValue, readAgain, readAllAgain, readTab, resetCompareForTests, saveToNotes, tabFor } from "./comparePages";
import { addOwnRow, asMarkdown, compareUrl, sheetOf } from "./core/compare";
import { PLACE_LIT_ATTR } from "./core/place";
import { KV, type Tab } from "./core/types";
import { mini, ready as init } from "./mini";
import { pages, visible } from "./pages";
import { dispatch, settings, tabs } from "./state";
import { toasts } from "./live";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("nothing there"); return v; };
const open = new Map<string, FixturePage>();
let load = 0;
const url = (id: string) => `https://${id}.example/item`;
const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: url(id), title: `Tab ${id}`, pinned: false, private: false, agent: false, lastActive: 1, ...extra }) as Tab;
const setTabs = (...list: Tab[]) => dispatch({ type: "replace", state: { tabs: list, groups: [], activeId: list[0]?.id ?? null, rev: tabs.peek().rev + 1 } });
/** Show a page in a tab: another call is another load of it. */
const show = (id: string, p: FixturePage) => { for (const el of p.doc.querySelectorAll("*")) (el as HTMLElement).scrollIntoView = () => {}; open.set(id, p); pages.value = { ...pages.peek(), [id]: { wvId: `w-${id}`, loadStart: ++load, loadCompletion: load } as never }; };
const shops: [string, FixtureName][] = [["a", "shop-aero"], ["b", "shop-nimbus"], ["k", "shop-kestrel"]];
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const said = () => toasts.value.map((t) => t.text);
const text = (id: string, key: string) => { const s = sheetOf(must(comparisonOf(id))); return must([...s.main, ...s.same, ...s.one].find((r) => r.key === key)).cells.map((c) => c.text); };
const pageIds = (id: string) => must(comparisonOf(id)).pages.map((p) => p.id);
const make = async () => { const id = must(await makeComparison(["a", "b", "k"])); for (const p of pageIds(id)) await readAgain(id, p); return id; };

beforeEach(async () => {
  await init();
  vi.clearAllMocks(); resetCompareForTests(); await mini.kv.delete(KV.comparePages); toasts.value = []; open.clear(); pages.value = {}; visible.value = true;
  settings.value = { ...settings.value, labsComparePages: true };
  fx.evalIn.mockImplementation(async (id: string, s: string) => { const p = open.get(id); if (!p) throw new Error("not open"); return p.run(s); });
  fx.sleep.mockImplementation(async (id: string) => { const { [id]: _gone, ...rest } = pages.peek(); pages.value = rest; await dispatch({ type: "sleep", id }); });
  await setTabs(tab("a"), tab("b"), tab("k"));
  for (const [id, name] of shops) show(id, fixture(name, url(id)));
  await loadComparisons();
});
afterEach(() => { vi.useRealTimers(); settings.value = { ...settings.value, labsComparePages: false }; vi.restoreAllMocks(); });

describe("the switch", () => {
  it("off: nothing is offered, read, made or stored", async () => {
    settings.value = { ...settings.value, labsComparePages: false };
    const set = vi.spyOn(mini.kv, "set");
    expect(compareOn.value).toBe(false);
    await openCompare(["a", "b"]);
    expect(await makeComparison(["a", "b"])).toBeNull();
    expect(await readTab("a")).toBeNull();
    expect(comparePick.value).toBeNull();
    expect(fx.evalIn).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled();
  });
});

describe("which tabs", () => {
  it.each([["private", { private: true }], ["an agent's", { agent: true }], ["a peek", { peek: true as const }], ["Mini's own", { url: "mini://history" }]])("never reads or keeps %s tab, even when it is named", async (_, x) => {
    await setTabs(tab("a"), tab("b"), tab("p", x as Partial<Tab>)); show("p", fixture("shop-kestrel"));
    expect(await readTab("p")).toBeNull();
    expect(await makeComparison(["a", "p"])).toBeNull();
    const id = must(await makeComparison(["a", "b", "p"]));
    expect(must(comparisonOf(id)).pages.map((p) => p.tabId)).toEqual(["a", "b"]);
    expect(fx.evalIn.mock.calls.every(([t]) => t !== "p")).toBe(true);
  });
  it("needs two addresses, and leaves a tab that moved on alone", async () => {
    await setTabs(tab("a"), tab("b", { url: url("a") }));
    expect(canCompare()).toBe(false);
    expect(await makeComparison(["a", "b"])).toBeNull();
    await setTabs(tab("a"), tab("b"));
    const id = await makeComparison(["a", "b"]), page = must(must(comparisonOf(must(id))).pages[0]);
    await setTabs(tab("a", { url: "https://a.example/other" }), tab("b"));
    expect(tabFor(page)).toBeUndefined();
    // The same address in another of the person's tabs is as good; in another project's profile it is not.
    await setTabs(tab("z", { url: `${url("a")}#top` }), tab("b"));
    expect(tabFor(page)?.id).toBe("z");
    await setTabs(tab("z", { url: url("a"), profile: "project-x" }), tab("b"));
    expect(tabFor(page)).toBeUndefined();
  });
});

describe("making one", () => {
  it("reads the three pages into one table, kept in storage with no place on a page", async () => {
    const id = await make();
    expect(text(id, "price")).toEqual(["€1,199.00", "1.049,00 €", "€1,279.00"]);
    const kept = JSON.stringify(await mini.kv.get(KV.comparePages));
    expect(kept).toContain("Kestrel Pro 13"); expect(kept).not.toContain("nth-of-type");
  });
  it("opens a table for the tabs picked in the sidebar, and asks when there are too many", async () => {
    await openCompare(["a", "b", "a", "gone"]);
    const id = must(comparisons.value.items[0]).id;
    expect(tabs.value.tabs.find((t) => t.url === compareUrl(id))).toMatchObject({ title: "Compare 2 pages" });
    const many = Array.from({ length: 8 }, (_, i) => tab(`m${i}`));
    await setTabs(...many);
    await openCompare(many.map((t) => t.id));
    expect(comparisons.value.items).toHaveLength(1);
    expect(tabs.value.tabs.some((t) => t.url === "mini://compare")).toBe(true);
    expect(comparePick.value?.ids).toHaveLength(8);
  });
  it("opens a sleeping page for one look, without sound, and puts it back", async () => {
    await setTabs(tab("a"), tab("b", { sleeping: true }));
    const { b: _b, ...rest } = pages.peek(); pages.value = rest as never;
    fx.wake.mockImplementation(async () => { show("b", fixture("shop-nimbus", url("b"))); });
    const id = must(await makeComparison(["a", "b"])), stop = followComparison(id);
    await vi.waitFor(() => expect(text(id, "price")).toEqual(["€1,199.00", "1.049,00 €"]));
    await vi.waitFor(() => expect(fx.mute.mock.calls[0]).toEqual(["b", true]));
    expect(fx.sleep).toHaveBeenCalledWith("b", expect.any(Function));
    expect(fx.wake).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("while it is in front", () => {
  it("reads a page again after a load, and says what the price was", async () => {
    const id = await make(), stop = followComparison(id);
    await wait(20);
    const p = fixture("shop-aero", url("a")); must(p.doc.querySelector(".price")).textContent = "€1,099.00";
    show("a", p);
    await vi.waitFor(() => expect(text(id, "price")[0]).toBe("€1,099.00"));
    expect(must(sheetOf(must(comparisonOf(id))).main[0]).cells[0]?.was).toBe("€1,199.00");
    stop();
  });
  it("notices a new price with no load, writes nothing when nothing changed, and stops with the view", async () => {
    const id = await make();
    vi.useFakeTimers();
    const stop = followComparison(id); await vi.advanceTimersByTimeAsync(50);
    const set = vi.spyOn(mini.kv, "set");
    await vi.advanceTimersByTimeAsync(AGAIN_MS + 50);
    expect(set).not.toHaveBeenCalled();
    must(must(open.get("b")).doc.querySelector(".now")).textContent = "999,00 €";
    await vi.advanceTimersByTimeAsync(AGAIN_MS + 50);
    expect(text(id, "price")[1]).toBe("999,00 €");
    // Hidden: no page is asked.
    visible.value = false; fx.evalIn.mockClear();
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 4);
    expect(fx.evalIn).not.toHaveBeenCalled();
    visible.value = true; await vi.advanceTimersByTimeAsync(50); stop(); fx.evalIn.mockClear();
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 10);
    expect(fx.evalIn).not.toHaveBeenCalled();
  });
  it("gives a page that is still drawing itself a moment before it says a value is gone", async () => {
    const id = await make(), [a] = pageIds(id);
    vi.useFakeTimers();
    show("a", pageFrom("<!doctype html><h1>Aero 14</h1>", url("a")));
    const run = readAgain(id, must(a));
    await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
    open.set("a", fixture("shop-aero", url("a")));
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await run;
    expect(text(id, "price")[0]).toBe("€1,199.00");
    expect(must(comparisonOf(id)).pages[0]?.was).toBeUndefined();
  });
  it("keeps the last values of a page that is asleep, closed or in another view, and says which", async () => {
    const id = await make(), [a, b, k] = pageIds(id);
    await setTabs(tab("a", { sleeping: true }), tab("k"));
    pages.value = { k: { elsewhere: true } as never };
    for (const p of [a, b, k]) await readAgain(id, must(p));
    expect([a, b, k].map((p) => pageStates.value[must(p)])).toEqual(["asleep", "closed", "elsewhere"]);
    expect(text(id, "price")).toEqual(["€1,199.00", "1.049,00 €", "€1,279.00"]);
    expect(fx.wake).not.toHaveBeenCalled(); // only "Read the pages again" opens a sleeping one
    fx.wake.mockImplementation(async () => { show("a", fixture("shop-aero", url("a"))); });
    await readAllAgain(id);
    expect(fx.wake).toHaveBeenCalledTimes(1);
  });
  it("drops an answer from a page that moved on while it was asked", async () => {
    const id = must(await makeComparison(["a", "b"])), [a] = pageIds(id);
    fx.evalIn.mockImplementationOnce(async (t: string, s: string) => { const r = must(open.get(t)).run(s); show("a", fixture("nothing", url("a"))); return r; });
    fx.evalIn.mockImplementation(async () => null);
    vi.useFakeTimers(); const run = readAgain(id, must(a)); await vi.advanceTimersByTimeAsync(SETTLE_MS * 3); await run;
    expect(must(comparisonOf(id)).pages[0]?.facts).toEqual([]);
  });
});

describe("a press on a value", () => {
  it("brings its tab forward and lights the place that says it", async () => {
    const id = await make(), [, b] = pageIds(id);
    await goToValue(id, must(b), "weight");
    expect(tabs.value.activeId).toBe("b");
    expect(must(open.get("b")).doc.querySelectorAll(`[${PLACE_LIT_ATTR}]`)).toHaveLength(1);
    expect(said()).toEqual([]);
  });
  it("finds a value that moved, and says so when it is gone", async () => {
    const id = await make(), [a] = pageIds(id), doc = must(open.get("a")).doc;
    must(doc.querySelector("#specs")).insertAdjacentHTML("beforebegin", "<p>New here</p>");
    const row = [...doc.querySelectorAll("#specs tr")].find((r) => r.textContent?.includes("Weight")); must(row).remove();
    vi.useFakeTimers(); const run = goToValue(id, must(a), "weight"); await vi.advanceTimersByTimeAsync(3000); await run;
    // The data still gives a weight, but the page itself shows none: it is not made up.
    expect(said().join()).toMatch(/doesn't show “Weight” itself/);
    expect(doc.querySelectorAll(`[${PLACE_LIT_ATTR}]`)).toHaveLength(0);
  });
  it("says it when only the page's data states the value", async () => {
    const id = await make(), [a] = pageIds(id);
    await goToValue(id, must(a), "returns");
    expect(tabs.value.activeId).toBe("a");
    expect(said()).toEqual(["This page doesn't show “Returns” itself. It says so in its data for search engines."]);
  });
  it("opens a closed tab's page again, and only goes to the page when its name is pressed", async () => {
    const id = await make(), [, b] = pageIds(id);
    await setTabs(tab("a"), tab("k"));
    await goToValue(id, must(b));
    expect(tabs.value.tabs.find((t) => t.id === tabs.value.activeId)?.url).toBe(url("b"));
    expect(said()).toEqual([]);
  });
  it("lights nothing on another tab when the person moved on meanwhile", async () => {
    const id = await make(), [a, b] = pageIds(id);
    await Promise.all([goToValue(id, must(b), "weight"), goToValue(id, must(a), "weight")]);
    expect(tabs.value.activeId).toBe("a");
    expect(must(open.get("b")).doc.querySelectorAll(`[${PLACE_LIT_ATTR}]`)).toHaveLength(0);
  });
});

describe("a row of the person's own", () => {
  it("takes a value pointed at on the page, comes back, and follows it", async () => {
    const id = await make(), [a] = pageIds(id);
    await setTabs(tab("cmp", { url: compareUrl(id) }), tab("a"), tab("b"), tab("k"));
    await edit(id, (c) => addOwnRow(c, "r1", "Rated by"));
    fx.pick.mockImplementation(async (t: string) => ({ state: "picked", selector: "body:nth-of-type(1) > p:nth-of-type(1) > a:nth-of-type(1)", url: url(t) }));
    await pickValue(id, "r1", must(a));
    expect(text(id, "own:r1")[0]).toBe("318 people");
    expect(tabs.value.activeId).toBe("cmp");
    must(must(open.get("a")).doc.querySelector('a[href="#r"]')).textContent = "320 people";
    await readAgain(id, must(a));
    expect(must(sheetOf(must(comparisonOf(id))).main[0]).cells[0]).toMatchObject({ text: "320 people", was: "318 people" });
  });
  it("comes back with nothing changed when the pick is given up", async () => {
    const id = await make(), [a] = pageIds(id);
    await setTabs(tab("cmp", { url: compareUrl(id) }), tab("a"), tab("b"), tab("k"));
    await edit(id, (c) => addOwnRow(c, "r1", "Rated by"));
    fx.pick.mockResolvedValue({ state: "cancelled" });
    await pickValue(id, "r1", must(a));
    expect(text(id, "own:r1")[0]).toBe(""); expect(tabs.value.activeId).toBe("cmp");
  });
});

describe("what is kept, and gone", () => {
  it("goes with a site's data, with everything, and by time", async () => {
    const id = await make();
    await forgetCompared({ origins: ["https://b.example", "http://b.example"] });
    expect(must(comparisonOf(id)).pages.map((p) => p.tabId)).toEqual(["a", "k"]);
    await forgetCompared({ since: Date.now() + 1000 });
    expect(comparisons.value.items).toHaveLength(1);
    await forgetCompared({ since: Date.now() - 60_000 });
    expect(comparisons.value.items).toEqual([]);
    expect(await mini.kv.get(KV.comparePages)).toEqual({ v: 1, items: [] });
  });
  it("says so when it can't be saved, and shows nothing that isn't kept", async () => {
    const id = await make(), err = vi.fn(), ui = mini.ui;
    Object.defineProperty(mini, "ui", { value: { ...ui, toastError: err }, configurable: true });
    vi.spyOn(mini.kv, "get").mockRejectedValue(new Error("busy"));
    expect(await edit(id, (c) => addOwnRow(c, "r", "Mine"))).toBe(false);
    expect(err).toHaveBeenCalledOnce();
    expect(must(comparisonOf(id)).own).toEqual([]);
    Object.defineProperty(mini, "ui", { value: ui, configurable: true });
  });
  it("hands Notes a table to look over, with each page's link", async () => {
    const id = await make(), openView = vi.fn(), ui = mini.ui;
    Object.defineProperty(mini, "ui", { value: { ...ui, openView }, configurable: true });
    saveToNotes("Compared", asMarkdown(must(comparisonOf(id))));
    Object.defineProperty(mini, "ui", { value: ui, configurable: true });
    const v = openView.mock.calls[0]?.[0] as { app: string; view: string; params: { capture: { text: string; prefer: string; url?: string } } };
    expect(v).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { prefer: "page", app: "Browser" } } });
    expect(v.params.capture.text).toContain("[a.example](https://a.example/item)");
  });
  it("asks the Agent with the table and each page, the words only of those that are open", async () => {
    const id = await make(), send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, handler: "dev.mini.agent/view:panel", status: "opened" } as never);
    fx.evalIn.mockImplementation(async (t: string) => { if (t === "b") throw new Error("not open"); return `The words of ${t}`; });
    await askAgentAbout(id);
    const { intent, data } = send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; attachments: { kind: string; title: string; url?: string; text: string }[] } };
    expect(intent).toBe("ask.agent");
    expect(data.prompt).toContain("Compare these 3 pages");
    expect(data.attachments.map((a) => [a.kind, a.url, a.text.slice(0, 14)])).toEqual([["text", undefined, expect.stringContaining("|")], ["page", url("a"), "The words of a"], ["page", url("b"), ""], ["page", url("k"), "The words of k"]]);
  });
  it("keeps what another view changed meanwhile", async () => {
    const id = await make();
    await Promise.all([edit(id, (c) => addOwnRow(c, "r1", "One")), edit(id, (c) => addOwnRow(c, "r2", "Two")), change((s) => s)]);
    expect(must(comparisonOf(id)).own.map((r) => r.name)).toEqual(["One", "Two"]);
  });
});
