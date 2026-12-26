// Watched pages, over the watcher's real worker (test-support/watchHost.ts): the groups, the one press in each row, the menu, Undo, and
// where the keyboard is after each.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const host = vi.hoisted(() => ({ now: null as unknown as ReturnType<typeof import("../test-support/watchHost").watchHost> }));
vi.mock("../mini", async (real) => ({ ...(await real<object>()), mini: new Proxy({}, { get: (_t, k) => (host.now?.mini as Record<PropertyKey, unknown> | undefined)?.[k] ?? (k === "on" ? () => () => {} : undefined) }) }));
const toasts = vi.hoisted(() => [] as { text: string; action?: { label: string; run(): void } }[]);
vi.mock("../live", async (real) => ({ ...(await real<object>()), quietToast: (text: string, action?: { label: string; run(): void }) => { toasts.push({ text, ...(action ? { action } : {}) }); } }));

import { pageHtml, watchHost } from "../test-support/watchHost";
import { historyShown, loadWatched, startWatch, startWatched, watchAsk, watchLabel, watchTab, watched } from "../watchPages";
import { describePart } from "../core/pagePart";
import { treeOfHtml, wordsOf } from "../core/pagePartTree";
import { DEFAULT_SETTINGS } from "../core/types";
import { settings } from "../state";
import { watchOffer } from "../watchOfferNow";
import { LOG_KV } from "../watch/log/log";
import { WatchedPages } from "./WatchedPages";

let root: HTMLElement, stop: () => void;
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const page = () => document.querySelector('[data-testid="watched-pages"]') as HTMLElement;
const rows = () => [...page().querySelectorAll<HTMLElement>(".wp-row")];
const titles = () => rows().map((r) => r.querySelector(".ti")?.textContent);
const button = (name: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`no ${name}: ${[...document.querySelectorAll("button")].map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); return b; };
const press = async (name: string) => { await act(async () => { const b = button(name); b.focus(); b.click(); }); await settle(); };
const add = (n: string, o: Record<string, unknown> = {}) => host.now.mini.call("browser.watch.create.v1", { url: `https://${n}.example/page`, title: n, check: false, ...o });
const opened = vi.fn();
const show = async () => { await act(async () => { render(h(WatchedPages, { onOpen: opened, onOpenBackground: vi.fn() }), root); }); await settle(); };

beforeEach(async () => {
  host.now = watchHost(); toasts.length = 0; watchAsk.value = null; opened.mockClear();
  root = document.body.appendChild(document.createElement("div"));
  stop = startWatched();
});
afterEach(() => { stop(); render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("starting one", () => {
  it("takes away the line that offers to watch that page, and no other", async () => {
    const offer = (url: string) => ({ tabId: "t", url, title: "Lamp", why: "soldout" as const, mark: "m", workspace: undefined });
    const choice = { ask: "when it’s back in stock", every: 60, at: null, once: true, rightAway: true, allowModel: false };
    watchOffer.value = offer("https://other.example/page");
    await startWatch({ url: "https://lamp.example/page" }, choice);
    expect(watchOffer.value).not.toBeNull();
    watchOffer.value = offer("https://desk.example/page");
    await startWatch({ url: "https://desk.example/page" }, choice);
    expect(watchOffer.value).toBeNull();
  });
});

describe("pages you visit", () => {
  const title = "Show what changed since your last visit";
  const sw = () => page().querySelector<HTMLButtonElement>(`[role=switch][aria-label="${title}"]`)!;
  const updateSettings = vi.fn(async (_patch: Record<string, unknown>) => ({}));
  beforeEach(() => { updateSettings.mockReset(); updateSettings.mockResolvedValue({}); settings.value = { ...DEFAULT_SETTINGS }; Object.assign(host.now.mini, { updateSettings, ui: { ...(host.now.mini as { ui?: object }).ui, toastError: (t: string) => { toasts.push({ text: t }); } } }); });
  afterEach(() => { settings.value = { ...DEFAULT_SETTINGS }; });
  it("is off on a new Mini and says what turning it on keeps; a press saves the Browser's setting", async () => {
    await show();
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect(page().textContent).toContain("it keeps the text of pages you visit, on this device, for 30 days");
    await press(title);
    expect(updateSettings).toHaveBeenCalledWith({ labsLookAgain: true });
    expect(settings.value.labsLookAgain).toBe(true);
    expect(sw().getAttribute("aria-checked")).toBe("true");
    expect(page().textContent).toContain("Turning this off deletes it");
    await press(title);
    expect(updateSettings).toHaveBeenLastCalledWith({ labsLookAgain: false });
    expect(settings.value.labsLookAgain).toBe(false);
  });
  it("reads on for somebody who had it on in Labs", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await show();
    expect(sw().getAttribute("aria-checked")).toBe("true");
  });
  it("goes back and says so when it couldn't be saved", async () => {
    updateSettings.mockRejectedValue(new Error("no"));
    await show();
    await press(title);
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect(settings.value.labsLookAgain).toBe(false);
    expect(toasts.at(-1)?.text).toBe("That couldn’t be saved. Try again.");
  });
});

describe("the list", () => {
  it("is empty with one way to begin", async () => {
    await show();
    expect(page().textContent).toContain("No watched pages yet");
    await press("Watch a page");
    expect(watchAsk.value).toEqual({ url: "" });
  });
  it("shows a new watch by itself, and has no headings or search for a few", async () => {
    await show();
    await act(async () => { await add("Tickets", { ask: "when it says “Book now”", every: "day", at: "08:00" }); });
    await settle();
    expect(rows()[0]?.textContent).toContain("It says “Book now” · every day at 8:00 AM");
    expect(page().querySelector(".wp-groups > section:not(.wp-visited) h2")).toBeNull();
    expect(page().querySelector("[role=searchbox]")).toBeNull();
  });
  it("puts a page that did its job under Finished with what it found, and watches it again in one press", async () => {
    await host.now.mini.call("browser.watch.create.v1", { url: "https://hall.example/page", title: "Hall", ask: "when it says “Book now”" });
    host.now.state.site = { body: pageHtml("<p>Book now for Friday</p>") };
    await host.now.mini.call("browser.watch.check.v1", { id: watched.value[0]?.id });
    await show();
    expect(page().querySelector("h2")?.textContent).toBe("Finished");
    expect(rows()[0]?.querySelector(".wp-line")?.textContent).toBe("Happened just now: Book now for Friday");
    await act(async () => { rows()[0]?.querySelector<HTMLElement>(".lnk")?.click(); });
    expect(opened.mock.calls[0]?.[0]).toMatchObject({ url: "https://hall.example/page", lastMatch: { quote: "Book now for Friday" } });
    await press("Watch again: Hall");
    expect(watched.value).toMatchObject([{ status: "on" }]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Changes over time: Hall");
  });
  it("goes on with the keyboard from where all of the finished ones begin", async () => {
    await show();
    await act(async () => { for (const n of ["A", "B", "C", "D", "E", "F", "G"]) await add(n, { days: 1 }); });
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 86_400_000);
    await act(async () => { await host.now.mini.call("browser.watch.tick.v1", {}).catch(() => {}); await loadWatched(); }); await settle();
    expect(rows()).toHaveLength(5);
    await press("Show all 7");
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(rows()).toHaveLength(7);
    expect(document.activeElement).toBe(rows()[5]?.querySelector(".lnk"));
    later.mockRestore();
  });
  it("says that notifications are off only while something is watched", async () => {
    host.now.state.outside = false;
    await show();
    expect(page().textContent).not.toContain("Notifications are off");
    await act(async () => { await add("A"); });
    await settle();
    await press("Turn on notifications");
    expect(host.now.opened).toHaveLength(1);
  });
  it("says so when it can't be read, and reads it again", async () => {
    host.now.state.fail.add("browser.watch.list.v1");
    await show();
    expect(page().querySelector("[role=alert]")?.textContent).toBe("Couldn’t load your watched pages.");
    host.now.state.fail.clear();
    await press("Try again");
    expect(page().querySelector("[role=alert]")).toBeNull();
  });
});

describe("one row", () => {
  beforeEach(async () => { for (const n of ["A", "B", "C"]) await add(n); await show(); });
  it("pauses and goes on, and the keyboard goes along to the row's new place", async () => {
    // A page that stands still has nothing standing beside it but its menu.
    expect([...page().querySelectorAll(".wp-row .row-acts button")].map((b) => b.getAttribute("aria-label")).sort()).toEqual(["More for A", "More for B", "More for C"]);
    await press("More for B"); await press("Pause");
    expect([...page().querySelectorAll("section:not(.wp-visited) > h2")].map((x) => x.textContent)).toEqual(["Watching", "Paused"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Resume: B");
    await press("Resume: B");
    expect(document.activeElement?.querySelector(".ti")?.textContent).toBe("B");
  });
  it("is removed with an Undo that brings back the same watch, its checks included", async () => {
    await host.now.mini.call("browser.watch.check.v1", { id: watched.value.find((w) => w.title === "B")?.id });
    const was = watched.value.find((w) => w.title === "B");
    await press("More for B");
    await press("Remove");
    expect(titles()).not.toContain("B");
    // The row took its button along: the keyboard is on a row that is there.
    expect(rows().some((r) => r.contains(document.activeElement))).toBe(true);
    await act(async () => { toasts.at(-1)?.action?.run(); });
    await settle(20);
    const back = watched.value.find((w) => w.title === "B");
    expect(back).toMatchObject({ id: was?.id, createdAt: was?.createdAt, until: was?.until, status: "on" });
    expect(((await host.now.mini.call("browser.watch.results.v1", { id: was?.id })) as { checks: { result: string }[] }).checks.map((c) => c.result)).toEqual(["first"]);
  });
  it("keeps a log from its own menu, which an Undo brings back with the rows that wait", async () => {
    const id = watched.value.find((w) => w.title === "B")?.id as string;
    await press("More for B");
    await press("Keep a log…");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Each change becomes a row in a table or a line in a note.");
    button("Start a log");
    await press("Done");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    const log = { v: 1, to: { kind: "table", path: "B.csv" }, when: "every", since: 5, zone: "UTC" }, state = { v: 1, waiting: [{ at: 7, value: "Sold out" }], written: 3 };
    host.now.kv.set(LOG_KV.log(id), log); host.now.kv.set(LOG_KV.state(id), state);
    await press("More for B");
    button("Log…");
    await press("Remove");
    expect([host.now.kv.has(LOG_KV.log(id)), host.now.kv.has(LOG_KV.state(id))]).toEqual([false, false]);
    await act(async () => { toasts.at(-1)?.action?.run(); });
    await settle(20);
    expect([host.now.kv.get(LOG_KV.log(id)), host.now.kv.get(LOG_KV.state(id))]).toEqual([log, state]);
  });
  it("opens Recipes for this page from its own menu, and only where Recipes is here", async () => {
    await press("More for B");
    expect(document.body.textContent).not.toContain("When it changes, do…");
    render(null, root); document.body.replaceChildren(root);
    const openView = vi.fn(), id = watched.value.find((w) => w.title === "B")?.id;
    Object.assign(host.now.mini, { actions: { list: async () => [{ id: "recipes.events.wanted.v1", appId: "dev.mini.recipes" }] }, ui: { ...(host.now.mini as { ui?: object }).ui, openView } });
    await show();
    await press("More for B");
    await press("When it changes, do…");
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { routine: { event: "browser.page.changed", watch: { id, title: "B" } } } });
  });
  it("tells right away or in the summary, from its own menu", async () => {
    await press("More for B");
    const item = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent === "Tell me right away");
    expect(item()?.getAttribute("aria-current")).toBeNull();
    await act(async () => { item()?.click(); });
    await settle();
    expect(watched.value.find((w) => w.title === "B")?.tell).toBe("notice");
    expect(toasts.at(-1)?.text).toBe("Mini tells you about “B” right away.");
    await press("More for B");
    expect(item()?.getAttribute("aria-current")).toBe("true");
  });
  it("opens the form with E and walks with the arrows", async () => {
    const links = rows().map((r) => r.querySelector<HTMLElement>(".lnk") as HTMLElement);
    const key = (el: HTMLElement | undefined, k: string) => act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    links[0]?.focus();
    await key(links[0], "ArrowDown");
    expect(document.activeElement).toBe(links[1]);
    await key(links[1], "e");
    expect(watchAsk.value?.watch?.title).toBe(titles()[1]);
  });
  it("keeps its place when a press did not work, and says so", async () => {
    host.now.state.fail.add("browser.watch.pause.v1");
    await press("More for B"); await press("Pause");
    expect(host.now.errors).toEqual(["Couldn’t pause that. Try again."]);
    expect(watched.value.every((w) => w.status === "on")).toBe(true);
  });
});

describe("a page that can’t be checked", () => {
  const broken = async (o: Record<string, unknown>) => {
    await add("Shop", { ask: "when it says “Open”" });
    const kept = host.now.kv.get("browser.watch.list") as { watches: { problem?: unknown; fails: number }[] };
    host.now.kv.set("browser.watch.list", { ...kept, watches: kept.watches.map((w) => ({ ...w, fails: 3, problem: { since: 1, first: 1, at: 1, n: 3, told: true, ...o } })) });
    await show();
  };
  it("says what is wrong and what to do, with that as its one button", async () => {
    await broken({ code: "sign_in" });
    expect(rows()[0]?.querySelector(".wp-line")?.textContent).toBe("This page needs a sign-in, and Mini checks pages without yours. Open it and choose Watch this page there, to use your sign-in.");
    await press("Open page: Shop");
    expect(opened).toHaveBeenCalledTimes(1);
  });
  it("is watched where it moved to in one press, with the same words", async () => {
    await broken({ code: "moved", to: "https://shop.example/new-page" });
    await press("Watch the new page: Shop");
    expect(watched.value).toMatchObject([{ url: "https://shop.example/new-page", ask: "when it says “Open”", status: "on" }]);
    expect(watched.value[0]?.problem).toBeUndefined();
  });
  it("opens the form with its address to change when the site can’t be found", async () => {
    await broken({ code: "no_site" });
    await press("Change address: Shop");
    expect(watchAsk.value).toMatchObject({ url: "", watch: { title: "Shop" } });
  });
});

describe("a watched part that is gone from its page", () => {
  const rate = (inner: string) => pageHtml(`<h2>Exchange rate</h2><div>${inner}</div>`, "Rates");
  const gone = async () => {
    host.now.state.site = { body: rate("<p>We no longer show rates here, and never will again.</p>") };
    await loadWatched(); for (const _ of [1, 2]) await host.now.mini.call("browser.watch.check.v1", { id: watched.value[0]?.id ?? "" });
  };
  const menuRows = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
  const whole = async () => { await press("More for Rates"); await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Watch the whole page")?.click(); }); await settle(20); };
  beforeEach(async () => {
    const body = rate("<span>One dollar:</span> <b>84.91</b>"), tree = treeOfHtml(body), el = tree.els.filter((e) => wordsOf(tree, e) === "84.91").at(-1), d = describePart(tree, el?.i ?? -1);
    if (!d.ok) throw new Error(d.why);
    host.now.state.site = { body };
    await host.now.mini.call("browser.watch.create.v1", { url: "https://rates.example/page", part: d.ref });
  });
  it("offers nothing of the kind while the part is there", async () => {
    await show(); await press("More for Rates");
    expect(rows()[0]?.querySelector(".ho")?.textContent).toMatch(/^One dollar: /);
    expect(menuRows()).toContain("Pause"); expect(menuRows()).not.toContain("Watch the whole page");
  });
  it("watches the whole page instead in one press, and Undo goes back to the part", async () => {
    await gone();
    await show(); expect(watched.value[0]?.problem?.code).toBe("part_gone");
    await whole();
    expect(watched.value[0]?.part).toBeUndefined(); expect(watched.value[0]?.problem).toBeUndefined();
    expect(rows()[0]?.querySelector(".ho")?.textContent).not.toContain("One dollar");
    expect(toasts.at(-1)?.text).toBe("Watching all of “Rates”.");
    await act(async () => { toasts.at(-1)?.action?.run(); }); await settle(20);
    expect(watched.value[0]?.part?.name).toBe("One dollar"); expect(toasts.at(-1)?.text).toBe("Watching only “One dollar” again.");
  });
  it("stays as it is when that could not be saved, and says so", async () => {
    await gone();
    await show(); host.now.state.fail.add("browser.watch.edit.v1"); await whole();
    expect(watched.value[0]?.part?.name).toBe("One dollar"); expect(host.now.errors).toEqual(["Couldn’t change that. Try again."]);
  });
});

describe("Mini’s own offers", () => {
  const menu = async () => { await press("More for all pages"); return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.startsWith("Offer to watch pages")); };
  it("are turned off and on again here, also while nothing is watched", async () => {
    host.now.kv.set("browser.watchOffers", { v: 1, off: true, last: 9, noes: 2, skip: [] });
    await show();
    const row = await menu();
    expect(row?.getAttribute("aria-current")).toBeNull();
    await act(async () => { row?.click(); });
    await settle();
    expect(host.now.kv.get("browser.watchOffers")).toMatchObject({ v: 1, last: 9 });
    expect(host.now.kv.get("browser.watchOffers")).not.toHaveProperty("off");
    expect((await menu())?.getAttribute("aria-current")).toBe("true");
  });
  it("say so when that could not be kept", async () => {
    await show();
    host.now.state.fail.add("kv");
    const row = await menu();
    await act(async () => { row?.click(); });
    await settle();
    expect(host.now.errors).toEqual(["That couldn’t be saved. Try again."]);
  });
});

describe("many at once", () => {
  it("has a search, and one press for all", async () => {
    for (let i = 0; i < 20; i++) await add(`Page ${String.fromCharCode(97 + i)}`.replace(" ", "-"));
    await show();
    expect(rows()).toHaveLength(20);
    const box = page().querySelector<HTMLInputElement>("[role=searchbox]") as HTMLInputElement;
    await act(async () => { box.value = "page-c"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(titles()).toEqual(["Page-c"]);
    await act(async () => { box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("More for all pages");
    await press("Pause all 20");
    await settle(40);
    expect(watched.value.every((w) => w.status === "paused")).toBe(true);
    expect(toasts.at(-1)?.text).toBe("Paused 20 pages.");
    await act(async () => { toasts.at(-1)?.action?.run(); });
    await settle(60);
    expect(watched.value.every((w) => w.status === "on")).toBe(true);
  });
});

describe("the page in front", () => {
  it("is called by what a press does: set up, or change what is there", async () => {
    const tab = { id: "t1", url: "https://a.example/page", title: "A" };
    expect(watchLabel(tab.url)).toBe("Watch this page…");
    watchTab(tab);
    expect(watchAsk.value).toEqual({ url: tab.url, title: "A", tabId: "t1" });
    await add("a");
    await settle();
    expect(watchLabel(tab.url)).toBe("Edit this watch…");
    watchTab(tab);
    expect(watchAsk.value?.watch?.url).toBe(tab.url);
  });
});

describe("how a page changed over time", () => {
  const view = () => document.querySelector('[data-testid="watched-history"]') as HTMLElement;
  const says = () => [...view().querySelectorAll(".wh-say")].map((x) => x.textContent);
  const URL_ = "https://hall.example/page", DAY = 86_400_000;
  /** Changes on several days, put in as the watcher stores them. */
  const kept = async (texts: string[][], o: { gap?: number } = {}) => {
    await add("hall"); await loadWatched();
    const id = watched.value[0]!.id, now = Date.now();
    const { pack } = await import("../watch/core/history");
    host.now.kv.set(`browser.watch.history.${id}`, pack(texts.map((lines, i) => ({ at: now - (texts.length - 1 - i) * (o.gap ?? DAY), via: "fetch" as const, lines, ...(i ? { told: true as const } : { base: true as const }) }))));
    await show(); await act(async () => { await loadWatched(); });
    await press("More for hall"); await press("Changes over time");
    return id;
  };
  const row = ["Winter season in the large hall and the garden"], three = [[...row, "Sold out"], [...row, "Buy tickets"], [...row, "Few tickets left", "There is now a second evening in March as well"]];

  it("is one press from its row, newest first, with the newest open and the keyboard on its name", async () => {
    await kept(three);
    // One thing that changed is there to read already: said in words to a screen reader, and shown in one line, the old struck through.
    expect(says()).toEqual(["“Buy tickets” became “Few tickets left”, and 1 more change", "“Sold out” became “Buy tickets”Sold out Buy tickets", "How the page was at first"]);
    expect([...view().querySelectorAll(".wh-say [aria-hidden] > *")].map((x) => `${x.tagName} ${x.textContent}`)).toEqual(["DEL Sold out", "INS Buy tickets"]);
    expect([...view().querySelectorAll("h2")].map((x) => x.textContent?.split(" ")[0])).toEqual(["Today", "Yesterday", expect.any(String)]);
    expect(document.activeElement?.textContent).toBe("hall");
    expect([...view().querySelectorAll(".wh-changes li")].map((x) => x.textContent)).toEqual(["ChangedBuy Few tickets left", "NewThere is now a second evening in March as well"]);
    // Only a change of several things opens.
    const opens = [...view().querySelectorAll<HTMLButtonElement>("button.wh-line")];
    expect(opens.map((b) => b.getAttribute("aria-expanded"))).toEqual(["true"]);
    await act(async () => { opens[0]?.click(); });
    expect(view().querySelectorAll(".wh-changes")).toHaveLength(0);
    await press("Watched pages");
    expect(document.activeElement?.querySelector(".ti")?.textContent).toBe("hall");
  });
  it("compares any two versions, the earlier one always first", async () => {
    await kept(three);
    await press("Compare two versions");
    const picks = () => [...view().querySelectorAll<HTMLSelectElement>(".wh-compare select")], status = () => view().querySelector(".wh-compare [role=status]")?.textContent;
    expect(document.activeElement).toBe(picks()[0]);
    expect(status()).toBe("“Sold out” became “Few tickets left”, and 1 more change");
    const [newest, middle, first] = [...picks()[0]!.options].map((o) => o.value);
    const set = async (i: number, v = "") => { await act(async () => { const s = picks()[i]!; s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
    await set(1, middle);
    expect(status()).toBe("“Sold out” became “Buy tickets”");
    await set(0, newest);
    expect(picks().map((p) => p.value)).toEqual([middle, newest]);
    await set(1, middle);
    expect(status()).toBe("Pick two different versions.");
    await set(1, first);
    expect(picks().map((p) => p.value)).toEqual([first, middle]);
    await press("Done");
    expect(view().querySelector(".wh-compare")).toBeNull();
  });
  it("opens from elsewhere in the place of the list, and is the list again the next time", async () => {
    const id = await kept(three);
    await act(async () => { render(null, root); });
    expect(historyShown.value).toBeNull();
    historyShown.value = id;
    await show(); await settle(20);
    expect(says()).toHaveLength(3);
    // The watch is gone: there is nothing to show but the list.
    await act(async () => { historyShown.value = "w_nothere"; });
    expect(rows()).toHaveLength(1);
  });
  it("copies one change as text, without opening it, and says so when it can't", async () => {
    await kept(three);
    const copied: string[] = [], before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let works = true;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { if (!works) throw new Error("no"); copied.push(t); } } });
    try {
      const buttons = () => [...view().querySelectorAll<HTMLButtonElement>(".wh-copy button")], lists = view().querySelectorAll(".wh-changes").length;
      // How the page was at first is no change.
      expect(buttons()).toHaveLength(2);
      await act(async () => { buttons()[1]?.click(); }); await settle();
      expect(copied[0]?.split("\n").filter((_l, i) => i !== 2)).toEqual(["hall", URL_, "", "“Sold out” became “Buy tickets”"]);
      expect(toasts.at(-1)?.text).toBe("Change copied.");
      expect(view().querySelectorAll(".wh-changes")).toHaveLength(lists);
      works = false;
      await act(async () => { buttons()[0]?.click(); }); await settle();
      expect(host.now.errors.at(-1)).toBe("Couldn’t copy that. Try again.");
    } finally { if (before) Object.defineProperty(navigator, "clipboard", before); else Reflect.deleteProperty(navigator, "clipboard"); }
  });
  it("can be deleted, and brought back", async () => {
    const id = await kept(three);
    await press("Delete history"); await settle(30);
    expect(view().textContent).toContain("No changes yet");
    expect(host.now.kv.has(`browser.watch.history.${id}`)).toBe(false);
    expect(watched.value).toHaveLength(1);
    expect(toasts.at(-1)).toMatchObject({ text: "Deleted how “hall” changed.", action: { label: "Undo" } });
    await act(async () => { toasts.at(-1)?.action?.run(); }); await settle(20); await settle();
    expect(says()).toHaveLength(3);
  });
  it("comes back with a page that was removed by mistake", async () => {
    const id = await kept(three);
    await press("Watched pages");
    await press("More for hall"); await press("Remove");
    expect(host.now.kv.has(`browser.watch.history.${id}`)).toBe(false);
    await act(async () => { toasts.at(-1)?.action?.run(); }); await settle(20);
    await press("More for hall"); await press("Changes over time");
    expect(says()).toHaveLength(3);
  });
  it("says so when there is nothing yet, and when it can't be read", async () => {
    await add("hall"); await show(); await act(async () => { await loadWatched(); });
    await press("More for hall"); await press("Changes over time");
    expect(view().textContent).toContain("No changes yet");
    expect(view().textContent).not.toContain("Delete history");
    await press("Watched pages");
    const cap = host.now.mini.cap;
    host.now.mini.cap = async (c: string, op: string, a?: Record<string, unknown>) => { if (String(a?.key).includes("history")) throw new Error("no"); return cap(c, op, a); };
    await press("More for hall"); await press("Changes over time");
    expect(view().querySelector("[role=alert]")?.textContent).toBe("Couldn’t load the changes of this page.");
    host.now.mini.cap = cap;
    await press("Try again");
    expect(view().textContent).toContain("No changes yet");
  });
  it("shows a long one a part at a time, and grows by itself when a check finds something", async () => {
    await kept(Array.from({ length: 70 }, (_, i) => [...row, `Place ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))} is the winner of this evening again`]), { gap: 3_600_000 });
    expect(says()).toHaveLength(20);
    await press("Show older (50)");
    expect(says()).toHaveLength(40);
    host.now.state.site = { body: pageHtml("<p>Sold out</p>") };
    await host.now.mini.call("browser.watch.check.v1", { id: watched.value[0]!.id });
    host.now.state.site = { body: pageHtml("<p>Buy tickets</p>") };
    await host.now.mini.call("browser.watch.check.v1", { id: watched.value[0]!.id });
    await settle(30);
    expect(says()[0]).toContain("“Sold out” became “Buy tickets”");
    expect(watched.value[0]?.url).toBe(URL_);
  });
});
