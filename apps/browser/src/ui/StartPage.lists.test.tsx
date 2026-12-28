// The new tab page as a whole: one place to start, one list with a tab for each kind of page that has any, and what is new above it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";

const store = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");
const { closedList } = await import("../tabActions");
const { readLater } = await import("../readLater");
const { putStartUpdates, resetStartUpdates, startUpdates } = await import("../startUpdates");
const { START_UPDATES_MAX, START_UPDATES_SETTLE_MS } = await import("./StartUpdates");

let root: HTMLElement;
type Props = Partial<Parameters<typeof P.StartPage>[0]>;
const draw = (props: Props = {}) => act(async () => { render(<P.StartPage onOpen={() => {}} privateTab={false} {...props} />, root); await new Promise((done) => setTimeout(done, 5)); });
const again = async () => { await act(() => { render(null, root); }); };
const must = <T,>(v: T | null | undefined, what: string): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const listTabs = () => [...root.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Show"] [role="tab"]')];
const tabNames = () => listTabs().map((t) => t.textContent);
const chosenTab = () => listTabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
const choose = (name: string) => act(async () => { must(listTabs().find((t) => t.textContent === name), name).click(); });
const names = (row: string) => [...root.querySelectorAll(`${row} .n`)].map((el) => el.textContent);
const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label), label);
const agentTab = { id: "a", private: false, agent: true } as never;

const visited = () => { S.history.value = [{ url: "https://one.example/", title: "One", visitedAt: 1, by: "you" }]; };
const bookmarked = () => { S.bookmarks.value = { folders: [], items: [{ id: "b", url: "https://kept.example/", title: "Kept", addedAt: 1, folder: null }] }; };
const saved = () => { readLater.value = { v: 1, items: [{ id: "l", url: "https://read.example/", title: "To read", addedAt: 1 }] }; };
const closed = () => { closedList.value = [{ url: "https://gone.example/", title: "Gone", closedAt: Date.now() }]; };
const inLisbon = () => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: [], pages: [{ id: "p", title: "Flights", url: "https://fly.example/" }] }));

beforeEach(() => { store.clear(); root = document.body.appendChild(document.createElement("div")); P.startersHidden.value = true; P.startPick.value = "none"; });
afterEach(() => {
  render(null, root); root.remove(); vi.restoreAllMocks(); resetStartUpdates(); setProjectHere(null);
  S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; readLater.value = { v: 1, items: [] }; closedList.value = [];
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; P.startersHidden.value = null; P.startPick.value = null;
});

describe("the one list", () => {
  it("has a tab for each kind of page that has any, and shows one of them at a time", async () => {
    visited(); bookmarked(); saved(); closed();
    await draw();
    expect(tabNames()).toEqual(["Recent", "Bookmarks", "Read later", "Recently closed"]);
    expect(names(".start-tile")).toEqual(["One"]);
    expect(names(".start-row")).toEqual([]);
    await choose("Read later");
    expect(names(".start-row")).toEqual(["To read"]);
    expect(names(".start-tile")).toEqual([]);
    expect(button("See all of Read later, 1 waiting")).toBeTruthy();
    await choose("Recently closed");
    expect(names(".start-row")).toEqual(["Gone"]);
    expect(root.querySelector('section[aria-label="Recently closed"] [role="tabpanel"]')).not.toBeNull();
  });

  it("opens on the list that was looked at last, and on another when that one has nothing left", async () => {
    visited(); closed();
    await draw();
    await choose("Recently closed");
    await vi.waitFor(() => expect(store.get(P.START_PICK_KEY)).toBe("closed"));
    await again(); P.startPick.value = null;
    await draw();
    await vi.waitFor(() => expect(chosenTab()).toBe("Recently closed"));
    await act(() => { closedList.value = []; });
    expect(names(".start-tile")).toEqual(["One"]);
  });

  it("says its name in place of the tabs when there is only one, and is not there with none", async () => {
    await draw();
    expect(root.querySelector(".start-picks")).toBeNull();
    await act(() => closed());
    expect(listTabs()).toEqual([]);
    expect(root.querySelector(".start-picks-title")?.textContent).toBe("Recently closed");
  });

  it("puts the project's pages first while in a project", async () => {
    visited(); inLisbon();
    await draw();
    expect(tabNames()).toEqual(["Lisbon", "Recent"]);
    expect(chosenTab()).toBe("Lisbon");
    expect(root.querySelector('section[aria-label="In Lisbon"]')).not.toBeNull();
    expect(names(".start-row")).toEqual(["Flights"]);
  });

  it.each([["private", { privateTab: true }], ["agent's", { viewer: agentTab }]] as const)("keeps the project, Read later and Recently closed out of a %s tab", async (_name, props) => {
    bookmarked(); saved(); closed(); inLisbon();
    await draw(props);
    expect(names(".start-row")).toEqual([]);
    expect(listTabs()).toEqual([]);
    expect(names(".start-tile")).toEqual(["Kept"]);
  });
});

describe("what is new", () => {
  const news = (n: number, extra: object = {}) => ({ id: `n${n}`, kind: "changed" as const, url: `https://n${n}.example/`, title: `Page ${n}`, at: Date.now() - n * 60_000, open: vi.fn(), dismiss: vi.fn(), ...extra });
  const fresh = () => names(".start-new-row");
  const settle = () => { const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + START_UPDATES_SETTLE_MS + 1); };

  it("draws nothing without news, and stands between the search and the list when there is some", async () => {
    visited();
    await draw();
    expect(root.querySelector(".start-new")).toBeNull();
    expect(root.querySelector(".start-late button")).toBeNull();
    await again();
    putStartUpdates("watch", [news(1, { what: "Price is now $89" })]);
    await draw();
    const section = must(root.querySelector(".start-new"), "news");
    expect(section.textContent).toContain("Price is now $89");
    expect(must(root.querySelector(".start-search"), "search").compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.compareDocumentPosition(must(root.querySelector(".start-tiles"), "tiles")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the newest three, and the rest when asked", async () => {
    putStartUpdates("watch", [4, 2, 5, 1, 3].map((n) => news(n)));
    await draw();
    expect(fresh()).toEqual(["Page 1", "Page 2", "Page 3"]);
    expect(fresh()).toHaveLength(START_UPDATES_MAX);
    await act(() => { button("Show all 5").click(); });
    expect(fresh()).toHaveLength(5);
  });

  it("opens a row, and clears one without opening it", async () => {
    const one = news(1), two = news(2);
    putStartUpdates("watch", [one, two]);
    await draw();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".start-new-row"), "row").click(); });
    expect(one.open).toHaveBeenCalledOnce();
    await act(async () => { button("Clear Page 2 from this list").click(); });
    expect(two.dismiss).toHaveBeenCalledOnce();
    expect(two.open).not.toHaveBeenCalled();
    await act(() => putStartUpdates("watch", []));
    expect(root.querySelector(".start-new")).toBeNull();
  });

  it("holds news that comes later behind one button, so the page does not move under the pointer", async () => {
    putStartUpdates("watch", [news(1)]);
    await draw();
    settle();
    await act(() => putStartUpdates("watch", [news(1, { at: 1 }), news(2)]));
    expect(fresh()).toEqual([]); // the first row was replaced by newer news of its own
    await act(async () => { button("Show 2 updates").click(); });
    expect(fresh()).toEqual(["Page 2", "Page 1"]);
    expect(root.querySelector(".start-late button")).toBeNull();
    expect(document.activeElement).toBe(root.querySelector(".start-new-row"));
  });

  it("takes in at once what comes while the page is still opening", async () => {
    await draw();
    await act(() => putStartUpdates("watch", [news(1)]));
    expect(fresh()).toEqual(["Page 1"]);
  });

  it.each([["private", { privateTab: true }], ["agent's", { viewer: agentTab }]] as const)("shows none in a %s tab", async (_name, props) => {
    putStartUpdates("watch", [news(1)]);
    await draw(props);
    expect(fresh()).toEqual([]);
    expect(root.querySelector(".start-late")).toBeNull();
  });

  it("names a page that came back while no Browser was open, until it is looked at", async () => {
    const at = Date.now();
    const tab = (id: string, extra: object = {}) => ({ id, url: `https://${id}.example/`, title: `Tab ${id}`, pinned: false, private: false, agent: false, sleeping: true, lastActive: at, backAt: at, ...extra });
    S.tabs.value = { tabs: [tab("back"), tab("secret", { private: true })] as never, groups: [], activeId: null, rev: 1 };
    await draw();
    expect(fresh()).toEqual(["Tab back"]);
    expect(root.querySelector(".start-new")?.textContent).toContain("Back from Snooze");
    await act(() => { S.tabs.value = { ...S.tabs.value, tabs: [tab("back", { lastActive: at + 1 })] as never, rev: 2 }; });
    expect(root.querySelector(".start-new")).toBeNull();
  });

  it("says what is new on a page that waited for a change, also when it came back while nobody was here", async () => {
    const at = Date.now();
    const changed = { why: "changed", at, changes: [{ kind: "now", text: "Buy tickets", was: "Sold out" }] };
    S.tabs.value = { tabs: [{ id: "hall", url: "https://hall.example/", title: "Harbour Hall", pinned: false, private: false, agent: false, sleeping: true, lastActive: at - 1, snoozeBack: changed }] as never, groups: [], activeId: null, rev: 1 };
    await draw();
    expect(root.querySelector(".start-new")?.textContent).toContain("This page now says “Buy tickets”");
    await act(() => { S.tabs.value = { ...S.tabs.value, tabs: [{ ...S.tabs.value.tabs[0], lastActive: at + 1 }] as never, rev: 2 }; });
    expect(root.querySelector(".start-new")).toBeNull();
  });

  it.each(["clock", "change", "same-time reason"] as const)("does not clear a newer Snooze return from an earlier row (%s)", async (kind) => {
    const at = Date.now() - 1000;
    const base = { id: "back", url: "https://fixture.invalid/", title: "Tab back", pinned: false, private: false, agent: false, openedAt: 1, sleeping: true };
    const returned = (time: number, text: string) => ({
      ...base, lastActive: time, ...(kind === "clock" ? { backAt: time } :
        { snoozeBack: { why: "changed" as const, at: time, changes: [{ kind: "now" as const, text }] } }),
    });
    const old = { tabs: [returned(at, "First")], groups: [], activeId: null, rev: 1 };
    S.tabs.value = old as never;
    store.set("browser.tabs", structuredClone(old));
    await draw();
    const stale = must(startUpdates.peek().find((r) => r.id === base.id), "earlier return row");
    expect(stale.at).toBe(at);
    const newer = returned(kind === "same-time reason" ? at : at + 1, "Second");
    const saved = { ...old, tabs: [newer], rev: 2 };
    // Another pane has already stored the new return, but this pane is still drawing the old row.
    store.set("browser.tabs", structuredClone(saved));
    expect(S.tabs.value.tabs[0]?.lastActive).toBe(at);
    await act(async () => { await stale.dismiss(); });
    expect(S.tabs.value.tabs[0]).toMatchObject(newer);
    expect((store.get("browser.tabs") as typeof saved).tabs[0]).toMatchObject(newer);
    expect(startUpdates.peek().find((r) => r.id === base.id)?.at).toBe(newer.lastActive);
  });

  it("lets go of a returned page that is cleared", async () => {
    const at = Date.now();
    S.tabs.value = { tabs: [{ id: "back", url: "https://back.example/", title: "Tab back", pinned: false, private: false, agent: false, sleeping: true, lastActive: at, backAt: at }] as never, groups: [], activeId: null, rev: 1 };
    store.set("browser.tabs", structuredClone(S.tabs.value));
    await draw();
    await act(async () => { button("Clear Tab back from this list").click(); await new Promise((done) => setTimeout(done, 20)); });
    expect(root.querySelector(".start-new")).toBeNull();
    expect(S.tabs.value.tabs).toHaveLength(1);
  });
});

it("keeps / to search in the search field", async () => {
  await draw();
  expect(root.querySelector("form.start-search .start-hint")?.textContent).toBe("/ to search");
  await act(() => { root.querySelector<HTMLInputElement>('input[name="q"]')?.blur(); expect(document.activeElement).toBe(document.body); document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(root.querySelector('input[name="q"]'));
});
