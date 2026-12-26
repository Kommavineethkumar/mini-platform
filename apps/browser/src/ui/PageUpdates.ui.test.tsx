// The Page updates page: what is new, having looked at it, and the person's times.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { mini, ready as init } from "../mini";
import { pageUpdates, updatePrefs, type PageUpdate } from "../pageUpdates";
import { historyShown, WATCHED_URL } from "../watchPages";
import { PageUpdatesPage, timesWords } from "./PageUpdates";

const opened = vi.hoisted(() => ({ tool: [] as string[], fails: false }));
vi.mock("../tabActions", async (real) => ({ ...(await real<object>()), openToolTab: async (url: string) => { if (opened.fails) throw new Error("no"); opened.tool.push(url); return "t"; } }));

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const need = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`Expected ${what}.`); return v; };
const update = (id: string, o: Partial<PageUpdate> = {}): PageUpdate => ({ id, url: `https://${id}.example/`, title: `Page ${id}`, ask: "", at: Date.now(), seenAt: 0, times: 1, rightAway: false, goesOn: true, quote: "€22", added: ["€22"], gone: ["€24"], ...o });
let list: PageUpdate[], calls: [string, unknown][], settings: Record<string, unknown>[], root: HTMLElement, broken = "";
const onOpen = vi.fn();
/** The page reads the news once it is there: `act` runs that only when its own work is over, so there is a second one to wait in. */
const show = async () => { await act(async () => { render(h(PageUpdatesPage, { onOpen }), root); }); await act(async () => { await wait(); }); };
const button = (label: string) => need([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label), label);
const press = (label: string) => act(async () => { button(label).click(); await wait(); });
/** A row's own menu, and one of its lines. */
const lines = () => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")];
const choose = async (page: string, line: string) => { await press(`More for ${page}`); await act(async () => { need(lines().find((x) => x.textContent === line), line).click(); await wait(); }); };
const titles = () => [...root.querySelectorAll(".pu-row .ti")].map((x) => x.textContent);
const type = (label: string, value: string) => act(async () => { const f = need(root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`), label); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); await wait(); });

beforeEach(async () => {
  await init();
  list = [update("a"), update("b", { times: 3 })]; calls = []; settings = []; broken = ""; onOpen.mockClear();
  const gone = new Map<string, PageUpdate>();
  vi.spyOn(mini, "call").mockImplementation((async (action: string, input: { id: string; ids: string[]; seen?: boolean; tell?: string }) => {
    calls.push([action, input]);
    if (action === broken) throw new Error("no");
    if (action === "browser.watch.updates.v1") return { updates: list };
    if (action === "browser.watch.list.v1") return { watches: [{}] };
    if (action === "browser.watch.seen.v1") {
      if (input.seen) { for (const u of list) if (input.ids.includes(u.id)) gone.set(u.id, u); list = list.filter((u) => !input.ids.includes(u.id)); }
      else list = [...input.ids.flatMap((id) => gone.get(id) ?? []), ...list];
    }
    if (action === "browser.watch.edit.v1") list = list.map((u) => (u.id === input.id ? { ...u, rightAway: input.tell === "notice" } : u));
    return {};
  }) as typeof mini.call);
  vi.spyOn(mini, "updateSettings").mockImplementation(async (p) => { settings.push(p); return p; });
  pageUpdates.value = { status: "loading", list: [], watching: false };
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

describe("what is new", () => {
  it("shows each page with its new words and the old ones", async () => {
    await show();
    expect(titles()).toEqual(["Page a", "Page b"]);
    expect(need(root.querySelector(".pu-row")).textContent).toContain("€22Before: €24");
    expect(root.textContent).toContain("changed 3 times");
  });
  it("leads to each change of a page that changed more than once, and leaves the news as it is", async () => {
    await show();
    await press("More for Page a");
    expect(lines().map((x) => x.textContent)).toEqual(["Tell me right away"]);
    await press("More for Page a");
    await choose("Page b", "Changes over time");
    expect(historyShown.value).toBe("b");
    expect(opened.tool).toEqual([WATCHED_URL]);
    expect(titles()).toEqual(["Page a", "Page b"]);
    opened.fails = true;
    await choose("Page b", "Changes over time");
    expect(historyShown.value).toBeNull();
    opened.fails = false;
  });
  it("opens a page and has it looked at", async () => {
    await show();
    await act(async () => { need(root.querySelector<HTMLElement>(".pu-row .lnk")).click(); await wait(); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(titles()).toEqual(["Page b"]);
  });
  it("says when there may be more new posts, and opens the site for them", async () => {
    list = [update("a", { ask: "new posts", quote: "Letter 5", now: "8 or more new posts, the newest “Letter 5”", posts: { n: 8, more: true, list: [{ title: "Letter 5", url: "https://a.example/5" }] } })];
    await show();
    expect(need(root.querySelector(".pu-now")).textContent).toBe("8 or more new posts");
    await press("There may be more. Open the site");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a", url: "https://a.example/" }));
    expect(onOpen.mock.calls[0]?.[0]).not.toHaveProperty("quote");
    expect(titles()).toEqual(["Page a"]);
  });
  it("names several new posts, each a press away, and leaves the others when one is opened", async () => {
    const list_ = [{ title: "Letter 5", url: "https://a.example/5" }, { title: "Letter 4", url: "https://a.example/4" }];
    list = [update("a", { ask: "new posts", quote: "Letter 5", now: "8 new posts, the newest “Letter 5”", posts: { n: 8, list: list_ } }), update("b", { url: "https://b.example/1", now: "New post: “Only one”", posts: { n: 1, list: [{ title: "Only one", url: "https://b.example/1" }] } })];
    await show();
    expect([...root.querySelectorAll(".pu-now")].map((x) => x.textContent)).toEqual(["8 new posts", "New post: “Only one”"]);
    expect(need(root.querySelector(".pu-posts")).textContent).toBe("Letter 5Letter 4and 6 more");
    expect(root.querySelectorAll(".pu-posts")).toHaveLength(1);
    await press("Letter 4");
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ url: "https://a.example/4" });
    expect(onOpen.mock.calls[0]?.[0]).not.toHaveProperty("quote");
    expect(titles()).toEqual(["Page a", "Page b"]);
  });
  it("marks all as seen, and takes that back", async () => {
    await show();
    await press("Mark all as seen");
    expect(titles()).toEqual([]);
    expect(root.textContent).toContain("Nothing new");
    await press("Undo");
    expect(titles()).toEqual(["Page a", "Page b"]);
  });
  it("marks a page to be told of right away, and only one that is still watched", async () => {
    list = [update("a"), update("b", { goesOn: false })];
    await show();
    const bell = async () => { await press("More for Page a"); const on = need(lines()[0]).getAttribute("aria-current"); await press("More for Page a"); return on; };
    expect(await bell()).toBeNull();
    await choose("Page a", "Tell me right away");
    expect(calls).toContainEqual(["browser.watch.edit.v1", { id: "a", tell: "notice" }]);
    expect(await bell()).toBe("true");
    expect(root.querySelector('[aria-label="More for Page b"]')).toBeNull();
  });
  it("goes on to the next page's button when one is seen, and to the heading after the last", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await show();
    button("Mark Page a as seen").focus();
    await press("Mark Page a as seen");
    expect(document.activeElement).toBe(button("Mark Page b as seen"));
    await press("Mark Page b as seen");
    expect(document.activeElement?.textContent).toBe("Page updates");
  });
  it("walks the pages with Up and Down", async () => {
    await show();
    const links = [...root.querySelectorAll<HTMLElement>(".pu-row .lnk")], key = (k: string) => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    need(links[0]).focus();
    key("ArrowDown");
    expect(document.activeElement).toBe(links[1]);
    key("ArrowDown");
    expect(document.activeElement).toBe(links[1]);
    key("ArrowUp");
    expect(document.activeElement).toBe(links[0]);
  });
  it("says when it can not be read or saved", async () => {
    broken = "browser.watch.seen.v1";
    await show();
    await press("Mark Page a as seen");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t save that. Try again.");
    expect(titles()).toHaveLength(2);
    broken = "browser.watch.updates.v1"; pageUpdates.value = { status: "loading", list: [], watching: false };
    render(null, root); await show();
    expect(root.textContent).toContain("Couldn’t load the updates.");
  });
});

describe("when Mini tells", () => {
  it("says the times in the closed row", () => {
    const words = (p: Parameters<typeof timesWords>[0]) => timesWords(p).replace(/\s/g, " ");
    expect(words({ summaryAt: "09:00", quiet: { from: "22:00", to: "08:00" } })).toMatch(/^One summary at 0?9:00.*\. Quiet from .* to 0?8:00.*\.$/);
    expect(words({ summaryAt: "07:00", quiet: { from: "22:00", to: "08:00" } })).toMatch(/^One summary at 0?8:00/);
    expect(words({ summaryAt: null, quiet: null })).toBe("No summary.");
  });
  it("keeps a new time and has the worker look again", async () => {
    await show();
    await type("Time of the summary", "17:30");
    expect(settings).toEqual([{ updatesSummary: true, updatesSummaryAt: "17:30", updatesQuiet: true, updatesQuietFrom: "22:00", updatesQuietTo: "08:00" }]);
    expect(calls.at(-1)?.[0]).toBe("browser.watch.updates.tell.v1");
    expect(updatePrefs.value.summaryAt).toBe("17:30");
  });
  it("turns the summary off, and says so when that could not be kept", async () => {
    await show();
    vi.mocked(mini.updateSettings).mockRejectedValueOnce(new Error("no"));
    await press("Daily summary");
    expect(updatePrefs.value.summaryAt).not.toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t save the time. Try again.");
    await press("Daily summary");
    expect(settings.at(-1)).toMatchObject({ updatesSummary: false });
    expect(root.querySelector('input[aria-label="Time of the summary"]')).toBeNull();
  });
});
