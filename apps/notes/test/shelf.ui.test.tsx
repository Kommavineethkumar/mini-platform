// @vitest-environment happy-dom
// The sources rail in the Notes view, with other apps that keep things (`kept.items`): the real App, the real client and
// parsers, against fake providers (test/kept-contract.ts). Notes' own list, kinds and Trash stay as they were; another
// app's source shows its rows (searched and paged by that app), a row opens read-only with the way into the app, and
// nothing of the app's ever reaches Notes' own storage or actions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createKeptClient, type KeptClient } from "../src/kept/client";
import { fakeHost, type FakeProvider } from "./kept-contract";

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}
type Row = { id: string; text: string; title: string; pinned: boolean; kind?: string; createdAt: number; updatedAt: number };
const note = (id: string, text: string, updatedAt: number, kind?: string): Row => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, ...(kind ? { kind } : {}), createdAt: 1, updatedAt });
const LIBRARY = [note("n_1", "Plan\nthe plan", 5_000), note("n_2", "Article\nsaved", 4_000, "clip"), note("n_3", "Standup\nspoken", 3_000, "transcript")];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async (_q: string, _k?: string) => [] as unknown[]),
  create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>(), contexts: new Set<(a: unknown) => void>(), params: {} as Record<string, unknown>, slot: "pane", width: 1100, client: null as KeptClient | null }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/kept/host", () => ({ keptClient: () => sdk.client }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, get slot() { return sdk.slot; } },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); if (name === "context") sdk.contexts.add(cb); return () => { sdk.contexts.delete(cb); }; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { mini } from "@mini/sdk";
import { App } from "../src/App";

globalThis.ResizeObserver = class { constructor(private cb: (e: unknown[]) => void) {} observe() { this.cb([{ contentRect: { width: sdk.width } }]); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

// ---- the fake apps: the Agent (memory, private, with the item action; skills) and the Browser (bookmarks, no item action)
const MEMORY = [
  { id: "m_pref", source: "memory", title: "Answers in plain sentences", badge: "Preference", scope: "Follows you everywhere", pinned: true, updatedAt: Date.now() - 60_000, open: { view: "main", params: { memory: "m_pref" } } },
  { id: "m_long", source: "memory", title: "Use pnpm through corepack in this repo; never call npm…", badge: "How-to", scope: "This project", updatedAt: Date.now() - 120_000, open: { view: "main", params: { memory: "m_long" } } },
  { id: "m_fact", source: "memory", title: "The staging server is called Orion", badge: "Fact", scope: "This project", updatedAt: Date.now() - 180_000, open: { view: "main", params: { memory: "m_fact" } } },
];
const SOURCES = [{ id: "memory", label: "Memory", icon: "note", count: MEMORY.length, private: true }, { id: "skills", label: "Skills", icon: "wand", count: 0 }];
/** What the fake apps read from a call's input. */
type FakeInput = { query?: string; source?: string; cursor?: string; limit?: number; id?: string } | undefined;
const agentList = (raw: unknown) => {
  const input = raw as FakeInput;
  const words = String(input?.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const pool = (input?.source === "skills" ? [] : MEMORY).filter((m) => words.every((w) => m.title.toLowerCase().includes(w)));
  const at = Number(input?.cursor ?? 0), n = input?.limit ?? 50;
  return { sources: SOURCES, items: pool.slice(at, at + n), total: pool.length, ...(at + n < pool.length ? { nextCursor: String(at + n) } : {}) };
};
const BOOKMARKS = Array.from({ length: 7 }, (_, i) => ({ id: `b_${i}`, source: "bookmarks", title: `Bookmark ${i}`, snippet: `site${i}.example`, open: { view: "main", params: { url: `https://site${i}.example/` } } }));
const browserList = (raw: unknown) => {
  const input = raw as FakeInput;
  const at = Number(input?.cursor ?? 0), n = input?.limit ?? 50;
  return { sources: [{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: BOOKMARKS.length }], items: BOOKMARKS.slice(at, at + n), total: BOOKMARKS.length, ...(at + n < BOOKMARKS.length ? { nextCursor: String(at + n) } : {}) };
};
const agent = (x: Partial<FakeProvider> = {}): FakeProvider => ({
  appId: "dev.mini.agent", appName: "Agent", ns: "agent", list: agentList,
  item: (raw: unknown) => {
    const m = MEMORY.find((r) => r.id === (raw as FakeInput)?.id);
    return m ? { item: m, text: m.id === "m_long" ? "Use pnpm through corepack in this repo; never call npm directly.\nscripts/build.sh enables corepack." : m.title, facts: [{ label: "Kind", value: m.badge }, { label: "Written by", value: "You" }, { label: "Used", value: "6 times" }] } : { item: null };
  },
  ...x,
});
const browser = (x: Partial<FakeProvider> = {}): FakeProvider => ({ appId: "dev.mini.browser", appName: "Browser", ns: "browser", list: browserList, ...x });

let host: ReturnType<typeof fakeHost>;
const use = (providers: FakeProvider[], timeoutMs = 150) => { host = fakeHost(providers); sdk.client = createKeptClient({ ...host.deps, timeoutMs }); };

const root = document.createElement("div");
document.body.append(root);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.contexts.clear(); Object.assign(must(mini.context), { workspace: "local:ws_1" }); sdk.params = {}; sdk.slot = "pane"; sdk.width = 1100;
  apiMocks.list.mockImplementation(async () => LIBRARY);
  apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  use([agent(), browser()]);
});
afterEach(() => { render(null, root); localStorage.clear(); });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const mount = async () => { await act(async () => { render(<App />, root); }); await tick(); await wait(30); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); await wait(10); };
const texts = (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent?.replace(/\s+/g, " ").trim());
const rail = () => root.querySelector('nav[aria-label="Sources"]');
const entry = (id: string) => root.querySelector<HTMLElement>(`.rail-row[data-entry="${id}"]`);
const keptRow = (title: string) => [...root.querySelectorAll<HTMLElement>(".kept-row")].find((r) => r.querySelector(".title")?.textContent === title);
const openOthers = async () => { const fold = must(root.querySelector<HTMLDetailsElement>("details.rail-others"), "From other apps"); await act(async () => { fold.open = true; fold.dispatchEvent(new Event("toggle")); }); await tick(); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const MEM = "kept:dev.mini.agent/memory";

describe("the rail beside the list", () => {
  it("lists Notes' own groupings, then each app's sources with counts and a lock on a private one", async () => {
    await mount();
    expect(rail()).toBeTruthy();
    expect(texts(".rail-cap")).toEqual(["Written", "Captured", "Agent", "Browser"]);
    expect(root.querySelector(".rail-foot")?.textContent).toContain("keeps no copy");
    expect(texts(".rail-row")).toEqual(["All notes3", "Notes1", "Clips1", "Transcripts1", "Memory3", "Bookmarks7"]);
    expect(entry(MEM)?.querySelector(".lock")?.getAttribute("aria-label")).toBe("Only you can see this");
    expect(entry("kept:dev.mini.browser/bookmarks")?.querySelector(".lock")).toBeNull();
    expect(entry("all")?.getAttribute("aria-current")).toBe("page");
    // The rail holds the kinds here, so the list draws no kind chips; the list and Trash are as they were.
    expect(root.querySelector('[aria-label="Filter by kind"]')).toBeNull();
    expect(texts(".list .item .title")).toEqual(["Plan", "Article", "Standup"]);
    expect(button("Trash")).toBeTruthy();
  });

  it("a kind in the rail filters Notes' own list; All notes shows every kind again", async () => {
    await mount();
    await click(entry("kind:clip"));
    expect(texts(".list .item .title")).toEqual(["Article"]);
    expect(entry("kind:clip")?.getAttribute("aria-current")).toBe("page");
    await click(entry("all"));
    expect(texts(".list .item .title")).toEqual(["Plan", "Article", "Standup"]);
  });

  it("an app that is switched off, slow to say what it keeps, or answers nonsense has no entry", async () => {
    use([agent({ disabled: true }), browser({ list: () => "nonsense" })]);
    await mount();
    await wait(200);
    expect(texts(".rail-cap")).toEqual(["Written", "Captured"]);
    expect(root.querySelector(".rail-row[data-entry^='kept:']")).toBeNull();
    // With nothing of another app's here, the line about other apps' things is not either.
    expect(root.querySelector(".rail-foot")).toBeNull();
  });

  it("what other apps keep waits under From other apps, which stays open once opened, and opens by itself for a source in view", async () => {
    await mount();
    const fold = () => must(root.querySelector<HTMLDetailsElement>("details.rail-others"), "From other apps");
    expect(fold().querySelector("summary")?.textContent).toBe("From other apps");
    expect(fold().open).toBe(false);
    await openOthers();
    render(null, root);
    await mount();
    expect(fold().open).toBe(true);
    localStorage.clear();
    render(null, root);
    sdk.params = { source: "dev.mini.browser/bookmarks" };
    await mount();
    expect(fold().open).toBe(true);
  });

  it("a notebook of plain notes has no rail: the button above the list leads to the same places", async () => {
    apiMocks.list.mockImplementation(async () => LIBRARY.filter((n) => (n as { kind?: string }).kind === undefined || (n as { kind?: string }).kind === "note"));
    await mount();
    expect(rail()).toBeNull();
    await click(root.querySelector(".picker-btn"));
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
    expect(rows.map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["All notes", "Memory", "Bookmarks"]);
    await click(rows[2]);
    expect(texts(".kept-row .title")).toContain("Bookmark 2");
  });

  it("arrow keys walk the rail", async () => {
    await mount();
    await openOthers();
    must(entry("all"), "All notes").focus();
    await act(async () => { must(entry("all"), "All notes").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(entry("kind:note"));
    await act(async () => { must(entry("kind:note"), "Notes").dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(entry("kept:dev.mini.browser/bookmarks"));
  });
});

describe("the Agent's memory inside Notes", () => {
  it("is grouped by where each note applies, with a filter by kind, and a row opens read-only with the whole text and where it came from", async () => {
    await mount();
    await click(entry(MEM));
    expect(entry(MEM)?.getAttribute("aria-current")).toBe("page");
    expect(texts(".shelf-title")).toEqual(["Memory3"]);
    expect(texts(".shelf-where")[0]).toMatch(/Kept in Agent\. Only you can read this/);
    expect(texts(".shelf-rows h2.sec")).toEqual(["Follows you everywhere", "This project"]);
    expect(texts('.shelf-rows [aria-label="Filter by kind"] button')).toEqual(["All", "Preference1", "How-to1", "Fact1"]);
    // the kind is under the title, so every title starts at the same place
    expect(texts(".kept-row .top > :first-child")).toEqual(texts(".kept-row .title"));
    expect(texts(".kept-row .sub.meta")).toEqual(["Preference", "How-to", "Fact"]);
    await click([...root.querySelectorAll('.shelf-rows [aria-label="Filter by kind"] button')].find((b) => b.textContent?.startsWith("Fact")));
    expect(texts(".kept-row .title")).toEqual(["The staging server is called Orion"]);
    await click([...root.querySelectorAll('.shelf-rows [aria-label="Filter by kind"] button')].find((b) => b.textContent === "All"));
    await click(keptRow("Use pnpm through corepack in this repo; never call npm…"));
    await wait(20);
    expect(host.calls.some((c) => c.action === "agent.kept.item.v1" && JSON.stringify(c.input) === JSON.stringify({ source: "memory", id: "m_long" }))).toBe(true);
    const d = must(root.querySelector(".shelf-detail"), "the detail");
    expect(d.querySelector(".shelf-text")?.textContent).toBe("Use pnpm through corepack in this repo; never call npm directly.\nscripts/build.sh enables corepack.");
    expect([...d.querySelectorAll(".shelf-facts h2")].map((h) => h.textContent)).toEqual(["Where this came from"]);
    expect(d.querySelector("h1")).toBeNull(); // the cut title is the text's start: the text takes its place
    expect([...d.querySelectorAll(".shelf-facts .fact")].map((f) => f.textContent)).toEqual(["KindHow-to", "Written byYou", "Used6 times"]);
    expect(d.textContent).toMatch(/To edit it, pin it or forget it, open it in Agent/);
    // Every change is the Agent's: the one button opens its Memory sheet at this note.
    await click(button("Edit in Agent"));
    expect(mini.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "main", params: { memory: "m_long" } });
    // Notes' editor is not there: nothing here can be typed into or saved.
    expect(d.querySelector("textarea, [contenteditable]")).toBeNull();
  });

  it("searching asks the Agent with the words typed; no answer is shown for words no longer in the box", async () => {
    await mount();
    await click(entry(MEM));
    const box = must(root.querySelector<HTMLInputElement>(".shelf-list-head input"), "the search box");
    await act(async () => { box.value = "orion"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(300);
    expect(host.calls.filter((c) => c.action === "agent.kept.list.v1").at(-1)?.input).toMatchObject({ source: "memory", query: "orion" });
    expect(texts(".kept-row .title")).toEqual(["The staging server is called Orion"]);
    await act(async () => { box.value = "zebra"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(300);
    expect(texts(".list .mini-empty .et")).toEqual(["No matches"]);
    // Notes' own search was never asked for these words, and Notes' list was never searched with them.
    expect(apiMocks.search).not.toHaveBeenCalled();
  });

  it("only searches the selected source after IME composition ends", async () => {
    await mount();
    await click(entry(MEM));
    const box = must(root.querySelector<HTMLInputElement>(".shelf-list-head input"), "the search box");
    const queries = () => host.calls.filter((c) => c.action === "agent.kept.list.v1").map(c => (c.input as FakeInput)?.query).filter(Boolean);
    const input = (value: string) => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(async () => {
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input("unfinished");
    });
    await wait(300);
    expect(queries()).toEqual([]);
    expect(keptRow("The staging server is called Orion")).toBeTruthy();
    await act(async () => {
      box.value = "orion";
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      input("orion");
    });
    await wait(300);
    expect(queries()).toEqual(["orion"]);
    expect(texts(".kept-row .title")).toEqual(["The staging server is called Orion"]);
    expect(apiMocks.search).not.toHaveBeenCalled();
  });

  it.each(["source", "workspace"] as const)("does not send retired IME input after a %s switch", async (scope) => {
    await mount();
    await click(entry(MEM));
    const field = () => must(root.querySelector<HTMLInputElement>(".shelf-list-head input"), "the search box");
    const old = field();
    old.focus();
    const event = (box: HTMLInputElement, type: string) => box.dispatchEvent(new Event(type, { bubbles: true }));
    const input = (box: HTMLInputElement, value: string) => { box.value = value; event(box, "input"); };
    const typed = () => host.calls.filter(c => c.action.endsWith(".kept.list.v1"))
      .map(c => (c.input as FakeInput)?.query).filter(Boolean);
    await act(async () => { event(old, "compositionstart"); input(old, "unfinished"); });
    expect(field()).toBe(old);
    expect(document.activeElement).toBe(old);
    await act(async () => {
      if (scope === "source") (entry("kept:dev.mini.browser/bookmarks") as HTMLElement).click();
      else {
        Object.assign(must(mini.context), { workspace: "local:ws_2" });
        for (const listener of sdk.contexts) listener(mini.context);
      }
      old.value = "old committed";
      event(old, "compositionend");
      input(old, "old committed");
    });
    const current = field();
    await act(async () => { event(old, "compositionend"); input(old, "old after repaint"); });
    await wait(300);
    expect(typed()).toEqual([]);
    expect(current).not.toBe(old);
    expect(current.value).toBe("");
    await act(async () => { input(current, "fresh"); });
    await wait(300);
    expect(typed()).toEqual(["fresh"]);
  });

  it("a deep link opens it; one to an app or source not here shows every note", async () => {
    sdk.params = { source: "dev.mini.agent/memory", item: "m_fact" };
    await mount();
    await wait(30);
    expect(entry(MEM)?.getAttribute("aria-current")).toBe("page");
    expect(root.querySelector(".shelf-detail .shelf-text")?.textContent).toBe("The staging server is called Orion");
    render(null, root);
    for (const source of ["dev.acme.none/things", "dev.mini.agent/nope", "not a source"]) {
      sdk.params = { source };
      await mount();
      await wait(30);
      expect(entry("all")?.getAttribute("aria-current"), source).toBe("page");
      expect(root.querySelector(".kept-row")).toBeNull();
      render(null, root);
    }
  });
});

describe("another app's source, as the list", () => {
  it("pages with the app's own cursor, and a row without the item action opens with its row and the way into the app", async () => {
    await mount();
    await click(entry("kept:dev.mini.browser/bookmarks"));
    // 7 bookmarks, a first page of 50: one page. Ask for small pages to see "Show more".
    expect(texts(".kept-row .title")).toHaveLength(7);
    await click(keptRow("Bookmark 2"));
    const d = must(root.querySelector(".shelf-detail"), "the detail");
    expect(d.querySelector("h1")?.textContent).toBe("Bookmark 2");
    expect(d.querySelector(".shelf-text")?.textContent).toBe("site2.example");
    expect(host.calls.some((c) => c.action === "browser.kept.item.v1")).toBe(false);
    await click(button("Open in Browser"));
    expect(mini.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", params: { url: "https://site2.example/" } });
  });

  it("retries only the selected kept item's unavailable detail", async () => {
    const a = agent();
    let reads = 0;
    let finish!: () => void;
    const hold = new Promise<void>(resolve => { finish = resolve; });
    use([agent({ item: async input => {
      if (++reads === 1) return "malformed response";
      await hold;
      return a.item?.(input);
    } })], 500);
    await mount();
    await click(entry(MEM));
    await click(keptRow("The staging server is called Orion"));
    expect(root.querySelector(".shelf-detail")?.textContent).toContain("Agent did not give more");
    // the row's own facts say nothing of where it came from
    expect(texts(".shelf-facts h2")).toEqual(["Details"]);
    const retry = must(button("Retry item details"), "Retry item details");
    const calls = host.calls.length;
    await act(() => { retry.click(); retry.click(); });
    await wait(20);
    expect(reads).toBe(2);
    expect(host.calls.slice(calls).map(c => c.action)).toEqual(["agent.kept.item.v1"]);
    expect(host.calls.at(-1)?.input).toMatchObject({ source:"memory", id:"m_fact" });
    await act(async () => { finish(); await hold; });
    await vi.waitFor(() => expect(root.querySelector(".shelf-text")?.textContent).toBe("The staging server is called Orion"));
    expect(button("Retry item details")).toBeUndefined();
    expect(mini.ui.openView).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("does not report an unreadable deep-linked item as removed", async () => {
    const linked = { ...must(MEMORY[0]), id:"outside-page", title:"Exact deep-linked item" };
    let reads = 0;
    use([agent({ item: input => {
      expect((input as FakeInput)?.id).toBe(linked.id);
      return ++reads === 1 ? "malformed response" : { item: linked, text: linked.title };
    } })]);
    sdk.params = { source:"dev.mini.agent/memory", item:linked.id };
    await mount();
    expect(keptRow(linked.title)).toBeUndefined();
    await vi.waitFor(() => expect(root.querySelector(".shelf-detail")?.textContent).toContain("Could not read this from Agent"));
    expect(root.querySelector(".shelf-detail")?.textContent).not.toContain("Not in memory any more");
    const calls = host.calls.length;
    await click(button("Retry item details"));
    await vi.waitFor(() => expect(root.querySelector(".shelf-text")?.textContent).toBe(linked.title));
    expect(host.calls.slice(calls).map(c => c.action)).toEqual(["agent.kept.item.v1"]);
    expect(host.calls.at(-1)?.input).toMatchObject({ source:"memory", id:linked.id });
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("reports removal only after the provider confirms a missing deep-linked item", async () => {
    use([agent({ item: () => ({item:null}) })]);
    sdk.params = { source:"dev.mini.agent/memory", item:"outside-page" };
    await mount();
    await vi.waitFor(() => expect(root.querySelector(".shelf-detail")?.textContent).toContain("Not in memory any more"));
    expect(button("Retry item details")).toBeUndefined();
  });

  it("stops on a repeated kept-source cursor and can retry the same page", async () => {
    let repeat = true;
    use([browser({ list: raw => {
      const input = raw as FakeInput;
      const page = browserList({ ...input, limit:3 });
      return repeat && input?.cursor ? { ...page, nextCursor:input.cursor } : page;
    } })]);
    await mount();
    await click(entry("kept:dev.mini.browser/bookmarks"));
    expect(texts(".kept-row .title")).toEqual(["Bookmark 0", "Bookmark 1", "Bookmark 2"]);
    await click(button("Show more"));
    await vi.waitFor(() => expect(root.querySelector(".shelf-more")?.textContent).toContain("Could not read this from Browser"));
    expect(texts(".kept-row .title")).toEqual(["Bookmark 0", "Bookmark 1", "Bookmark 2"]);
    repeat = false;
    const calls = host.calls.length;
    await click(button("Show more"));
    await vi.waitFor(() => expect(texts(".kept-row .title")).toHaveLength(6));
    expect(host.calls.slice(calls).map(c => c.input)).toEqual([{source:"bookmarks", limit:50, cursor:"3"}]);
    expect(root.querySelector(".shelf-more")?.textContent).not.toContain("Could not read this from Browser");
    expect(mini.ui.openView).not.toHaveBeenCalled();
  });

  it("Show more passes the cursor the app gave", async () => {
    use([agent(), browser({ list: (input: unknown) => browserList({ ...(input as object), limit: 3 }) })]);
    await mount();
    await click(entry("kept:dev.mini.browser/bookmarks"));
    expect(texts(".kept-row .title")).toEqual(["Bookmark 0", "Bookmark 1", "Bookmark 2"]);
    await click(button("Show more"));
    await wait(20);
    expect(host.calls.filter((c) => c.action === "browser.kept.list.v1").at(-1)?.input).toMatchObject({ source: "bookmarks", cursor: "3" });
    expect(texts(".kept-row .title")).toHaveLength(6);
  });

  it("slow, held and refused answers say so quietly, and slow ones can be asked again", async () => {
    let slow = true;
    use([agent({ list: async (i: unknown) => { if (slow && (i as { source?: string })?.source === "memory") await new Promise((r) => setTimeout(r, 400)); return agentList(i); } })], 100);
    await mount();
    await click(entry(MEM));
    await wait(250);
    expect(texts(".list .mini-empty .et")).toEqual(["Agent did not answer in time"]);
    slow = false;
    await click(button("Try again"));
    await wait(50);
    expect(texts(".kept-row .title")).toHaveLength(3);
    render(null, root);
    // A rule that asks for reading memory: one request, then that app is left alone while the view is open.
    use([agent()]);
    const invoke = host.deps.invoke;
    let asks = 0;
    host.deps.invoke = async (action, input) => {
      if ((input as { source?: string })?.source !== "memory") return invoke(action, input);
      asks++;
      return { status: "pending", request: "r", expiresAt: 0, invocation: "i" };
    };
    sdk.client = createKeptClient({ ...host.deps, timeoutMs: 150 });
    await mount();
    await click(entry(MEM));
    await wait(20);
    expect(texts(".list .mini-empty .et")).toEqual(["Waiting for your answer"]);
    expect(button("Try again")).toBeUndefined();
    expect(asks).toBe(1);
    render(null, root);
    use([agent({ rule: "deny" })]);
    // A rule that says no for the list: the app has no entry (it named no sources), so nothing is shown at all.
    await mount();
    expect(entry(MEM)).toBeNull();
  });
});

describe("Notes stays Notes", () => {
  it("nothing an app gave is handed to Notes' own storage or actions, however the rail is used", async () => {
    await mount();
    await click(entry(MEM));
    await click(keptRow("The staging server is called Orion"));
    await click(entry("kept:dev.mini.browser/bookmarks"));
    await click(keptRow("Bookmark 0"));
    await click(entry("all"));
    await click([...root.querySelectorAll<HTMLElement>(".list .item")].find((r) => r.querySelector(".title")?.textContent === "Plan"));
    const toNotes = JSON.stringify(Object.values(apiMocks).flatMap((m) => (m as ReturnType<typeof vi.fn>).mock.calls));
    expect(toNotes).not.toMatch(/Orion|pnpm|Bookmark|m_fact|b_0|site0/);
    expect(apiMocks.create).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
    // Opening a note leaves the app's source: the editor and the rail say Notes again.
    expect(root.querySelector(".shelf-detail")).toBeNull();
    expect(root.querySelector(".editor textarea")).toBeTruthy();
    expect(entry("all")?.getAttribute("aria-current")).toBe("page");
    // And the only calls to other apps were the kept reads.
    expect(host.calls.every((c) => /\.kept\.(list|item)\.v1$/.test(c.action))).toBe(true);
  });

  it("keeps the newer Notes rail choice when a source click was waiting for Save", async () => {
    let finish!: (row: Row) => void;
    const pending = new Promise<Row>(resolve => { finish = resolve; });
    const saved = note("n_1", "Plan\na newer paragraph", 6_000);
    apiMocks.update.mockReturnValueOnce(pending);
    await mount();
    const memoryReads = () => host.calls.filter(call => call.action === "agent.kept.list.v1").length;
    const before = memoryReads();
    await click([...root.querySelectorAll<HTMLElement>(".list .item")].find(row => row.querySelector(".title")?.textContent === "Plan"));
    const field = must(root.querySelector<HTMLTextAreaElement>(".editor textarea"));
    try {
      await act(() => { field.value = saved.text; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await click(entry(MEM));
      await vi.waitFor(() => expect(apiMocks.update).toHaveBeenCalledTimes(1));
      await click(entry("kind:clip"));
      expect(entry("kind:clip")?.getAttribute("aria-current")).toBe("page");
    } finally {
      await act(async () => { finish(saved); await pending; });
      await tick();
    }
    expect(entry("kind:clip")?.getAttribute("aria-current")).toBe("page");
    expect(root.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(saved.text);
    expect(root.querySelector(".kept-row")).toBeNull();
    expect(memoryReads()).toBe(before);
    await click(entry(MEM));
    await vi.waitFor(() => expect(entry(MEM)?.getAttribute("aria-current")).toBe("page"));
    expect(root.querySelector(".editor textarea")).toBeNull();
    expect(memoryReads()).toBeGreaterThan(before);
  });

  it("Trash, and a #tag or kind deep link, leave an app's source", async () => {
    await mount();
    await click(entry(MEM));
    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { kind: "clip" } }); });
    await tick(); await wait(10);
    expect(root.querySelector(".kept-row")).toBeNull();
    expect(texts(".list .item .title")).toEqual(["Article"]);
    await click(entry(MEM));
    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { trash: true } }); });
    await tick(); await wait(10);
    expect(root.querySelector(".kept-row")).toBeNull();
    expect(root.querySelector(".trash-head")).toBeTruthy();
    // Trash is not one of the rail's sources: none of them says it is the one in view, and All notes leads back.
    expect(rail()?.querySelector("[aria-current]")).toBeNull();
    await click(entry("all"));
    expect(root.querySelector(".trash-head")).toBeNull();
    expect(entry("all")?.getAttribute("aria-current")).toBe("page");
  });
});

describe("where there is no room for the rail", () => {
  it.each(["back", "outside", "background"])("restores compact Notes focus only when safe (%s)", async (owner) => {
    sdk.width = 400; sdk.slot = "sidebar-panel"; use([]);
    const other = document.createElement("button");
    other.textContent = "Other control";
    document.body.append(other);
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount();
      const plan = () => [...root.querySelectorAll<HTMLButtonElement>(".list .item")]
        .find((row) => row.querySelector(".title")?.textContent === "Plan");
      await click(plan());
      expect(root.querySelector(".editor textarea")).toBeTruthy();
      const back = must(button("Back to notes"));
      back.focus();
      expect(document.activeElement).toBe(back);
      await act(async () => {
        back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        if (owner === "outside") other.focus();
        if (owner === "background") focused.mockReturnValue(false);
      });
      await vi.waitFor(() => expect(root.querySelector(".list")).toBeTruthy());
      expect(root.querySelector(".editor textarea")).toBeNull();
      expect(back.isConnected).toBe(false);
      expect(apiMocks.update).not.toHaveBeenCalled();
      expect(apiMocks.create).not.toHaveBeenCalled();
      const target = owner === "outside" ? other : owner === "background" ? document.body : must(plan(), "former Plan row");
      expect(document.activeElement === target).toBe(true);
    } finally { focused.mockRestore(); other.remove(); }
  });

  it("returns from the compact note editor on a real click event", async () => {
    sdk.width = 400;
    sdk.slot = "sidebar-panel";
    await mount();
    await click([...root.querySelectorAll<HTMLElement>(".list .item")].find(row => row.querySelector(".title")?.textContent === "Plan"));
    expect(root.querySelector(".editor textarea")).toBeTruthy();
    const back = must(button("Back to notes"));
    await act(async () => { back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(root.querySelector(".list")).toBeTruthy());
    expect(root.querySelector(".editor textarea")).toBeNull();
  });

  for (const [w, slot] of [[400, "sidebar-panel"], [300, "sidebar-panel"], [480, "pane"]] as const) {
    it(`${w} px in a ${slot}: one menu button holds the same choices; a row opens in place, with a way back`, async () => {
      sdk.width = w; sdk.slot = slot;
      await mount();
      expect(rail()).toBeNull();
      const picker = must(root.querySelector<HTMLButtonElement>(".shelf-picker button"), "the picker");
      expect(picker.getAttribute("aria-label")).toBe("Showing All notes. Choose what to show");
      await click(picker);
      const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
      // The kit's menu item reads its muted words and a count that is not a key after a comma only a screen reader hears.
      expect(items.map((i) => i.textContent?.replace(/\s+/g, " ").trim())).toEqual(["All notes, 3", "Notes, 1", "Clips, 1", "Transcripts, 1", "Memory, Only you, 3", "Bookmarks, 7"]);
      await click(items.find((i) => i.textContent?.startsWith("Memory")));
      expect(texts(".kept-row .title")).toHaveLength(3);
      expect(root.querySelector(".shelf-picker button")?.getAttribute("aria-label")).toBe("Showing Agent · Memory. Choose what to show");
      await click(keptRow("The staging server is called Orion"));
      expect(root.querySelector(".list")).toBeNull();
      expect(root.querySelector(".shelf-detail .shelf-text")?.textContent).toBe("The staging server is called Orion");
      await click(button("Back to memory"));
      expect(root.querySelector(".shelf-detail")).toBeNull();
      expect(texts(".kept-row .title")).toHaveLength(3);
    });
  }

  it("with no other app here, nothing new is drawn above the list", async () => {
    use([]);
    sdk.width = 400; sdk.slot = "sidebar-panel";
    await mount();
    expect(root.querySelector(".shelf-picker")).toBeNull();
  });
});

describe("the rail and a source stay fresh without asking too often", () => {
  const listAsks = (ns: string) => host.calls.filter((c) => c.action === `${ns}.kept.list.v1`).length;
  const focus = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await tick(); await wait(20); };
  const shown = async () => { await act(async () => { sdk.listeners.get("visibility")?.(true); }); await tick(); await wait(20); };
  let now = Date.now();
  // The client reads the clock it was made with: make it again once the clock is the test's.
  beforeEach(() => { now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now); use([agent(), browser()]); });
  afterEach(() => vi.restoreAllMocks());

  it("coming back looks again (counts and the rows in view), but not more often than the client's memo would answer anyway", async () => {
    await mount();
    await click(entry("kept:dev.mini.browser/bookmarks"));
    const first = listAsks("browser");
    await focus();
    expect(listAsks("browser")).toBe(first); // a moment later: nothing is asked
    BOOKMARKS.push({ id: "b_new", source: "bookmarks", title: "Bookmark new", snippet: "new.example", open: { view: "main", params: { url: "https://new.example/" } } });
    try {
      now += 20_000;
      await focus();
      expect(listAsks("browser")).toBeGreaterThan(first);
      expect(texts(`.rail-row[data-entry="kept:dev.mini.browser/bookmarks"] .rail-count`)).toEqual(["8"]);
      expect(texts(".kept-row .title")).toContain("Bookmark new");
      // The pane shown again (`visibility`) counts as coming back too, with the same pause.
      const after = listAsks("browser");
      await shown();
      expect(listAsks("browser")).toBe(after);
    } finally { BOOKMARKS.pop(); }
  });

  it("back from a row opened in its app, that app is asked again at once; Refresh asks every app at once", async () => {
    await mount();
    await click(entry("kept:dev.mini.browser/bookmarks"));
    await click(keptRow("Bookmark 2"));
    await click(button("Open in Browser"));
    const before = listAsks("browser"), agentBefore = listAsks("agent");
    await focus();
    expect(listAsks("browser")).toBeGreaterThan(before);
    expect(listAsks("agent")).toBe(agentBefore); // the Agent's answers are young: its memo answers
    const b = listAsks("browser"), a = listAsks("agent");
    await click(button("Refresh what other apps keep"));
    await wait(20);
    expect(listAsks("browser")).toBeGreaterThan(b);
    expect(listAsks("agent")).toBeGreaterThan(a);
    // The source's own Refresh, in its head, does the same.
    const c = listAsks("browser");
    await click(button("Refresh Bookmarks from Browser"));
    await wait(20);
    expect(listAsks("browser")).toBeGreaterThan(c);
  });

  it("a source waiting for the person's yes in Requests is tried once more when the view is back, and shows once allowed", async () => {
    let asking = true;
    const invoke = host.deps.invoke;
    host.deps.invoke = async (action, input) => (asking && (input as { source?: string })?.source === "memory" ? { status: "pending", request: "r", expiresAt: 0, invocation: "i" } : invoke(action, input));
    sdk.client = createKeptClient({ ...host.deps, timeoutMs: 150 });
    await mount();
    await click(entry(MEM));
    await wait(20);
    expect(texts(".list .mini-empty .et")).toEqual(["Waiting for your answer"]);
    asking = false; // the person said yes in Requests
    await focus();
    expect(texts(".kept-row .title")).toHaveLength(3);
  });

  it("the kind filter of a source with more rows than loaded says its counts cover the loaded ones", async () => {
    use([agent({ list: (input: unknown) => ({ ...agentList({ ...(input as object), limit: 2 }) }) })]);
    await mount();
    await click(entry(MEM));
    expect(texts(".kinds-note")).toEqual(["Kinds count the 2 loaded so far. Show more to count the rest."]);
    await click(button("Show more"));
    await wait(20);
    expect(root.querySelector(".kinds-note")).toBeNull();
  });
});
