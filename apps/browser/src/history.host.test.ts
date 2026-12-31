// History in the Browser and on the host: visits are mirrored (agent visits with their run), private tabs never are, the page
// shows the host's list with an agent marker and run name, and Delete clears both.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = new Map<string, unknown>();
let hostRows: any[] = [];
let hostDown = false;
const calls: { method: string; path: string; body?: any }[] = [];
const request = vi.fn(async (method: string, path: string, body?: any) => {
  calls.push({ method, path, body });
  if (hostDown) throw new Error("no host");
  if (method === "POST" && path === "/api/v1/history") {
    const row = { id: `host_${hostRows.length + 1}`, url: body.url, title: body.title, visitedAt: body.visitedAt, actor: body.actor ? { ...body.actor } : { kind: "person" } };
    hostRows.push(row);
    return { recorded: true, entry: row };
  }
  if (method === "GET" && path.startsWith("/api/v1/history")) {
    const q = new URL(path, "http://x").searchParams, n = (k: string, d: number) => Number(q.get(k) ?? d);
    return { entries: hostRows.filter((r) => r.visitedAt >= n("since", 0) && r.visitedAt < n("before", Infinity)).reverse().slice(0, n("limit", 50)) };
  }
  if (method === "DELETE") { const id = new URL(path, "http://x").searchParams.get("id"); hostRows = hostRows.filter((r) => r.id !== id); return { cleared: 1 }; }
  if (path === "/api/v1/data/clear-browsing" && typeof body?.since === "number") {
    const n = hostRows.filter((r) => r.visitedAt >= body.since).length;
    hostRows = hostRows.filter((r) => r.visitedAt < body.since);
    return { cleared: n, host: n, browserApp: 0 };
  }
  if (path === "/api/v1/data/clear-browsing") { hostRows = []; store.delete("browser.history"); return { cleared: 1 }; }
  return {};
});

vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    on: () => () => {},
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request,
  },
}));

// Images are unrelated to history deletion; keep this fixture from attempting favicon requests.
vi.mock("./ui/common", async (orig) => ({ ...(await orig<object>()), SiteTile: () => null }));

const S = await import("./state");
const { mini } = await import("./mini");
const { HistoryPage, agentMarker } = await import("./ui/Pages");
const { runOf } = await import("./agent");
type Tab = import("./core/types").Tab;

const tab = (o: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://a.example/", title: "", pinned: false, private: false, agent: false, lastActive: 0, ...o });
const posts = () => calls.filter((c) => c.method === "POST" && c.path === "/api/v1/history");

beforeEach(() => {
  store.clear(); hostRows = []; hostDown = false; calls.length = 0; request.mockClear();
  S.history.value = []; S.hostHistory.value = [];
});

describe("visits are mirrored to the host", () => {
  it("sends a person's visit without an actor and an agent's with its run and the run's name", async () => {
    S.noteVisit(tab(), "https://a.example/page", "A");
    S.noteVisit(tab({ id: "t2", agent: true, run: { id: "run_9", name: "Find a flight" } }), "https://fares.example/", "Fares");
    await S.flushHistory();
    expect(posts().map((c) => c.body)).toEqual([
      { url: "https://a.example/page", title: "A", visitedAt: expect.any(Number) },
      { url: "https://fares.example/", title: "Fares", visitedAt: expect.any(Number), actor: { kind: "agent", run: "run_9", runName: "Find a flight" } },
    ]);
    expect(S.allHistory.value.map((x) => [x.url, x.by, x.runName])).toEqual([["https://a.example/page", "you", undefined], ["https://fares.example/", "agent", "Find a flight"]]);
  });

  it("never sends, stores or lists a private tab's visit, whoever drives it", async () => {
    S.noteVisit(tab({ private: true }), "https://secret.example/", "Secret");
    S.noteVisit(tab({ id: "t3", private: true, agent: true, run: { id: "run_1" } }), "https://secret2.example/", "Secret 2");
    S.noteTitle(tab({ private: true }), "https://secret.example/", "Secret title");
    await S.flushHistory();
    expect(calls).toEqual([]);
    expect(JSON.stringify([...store.values()])).not.toContain("secret");
    expect(S.allHistory.value).toEqual([]);
  });

  it("uses the title that arrived after the visit", async () => {
    S.noteVisit(tab(), "https://a.example/p", "a.example");
    S.noteTitle(tab(), "https://a.example/p", "A real title");
    await S.flushHistory();
    expect(posts()[0].body.title).toBe("A real title");
  });

  it("keeps late titles and host matches in their own profile and agent run", async () => {
    const url = "https://same.example/page";
    const scopes = [tab(), tab({ profile: "project-a" }), tab({ agent: true, run: { id: "one" } }), tab({ agent: true, run: { id: "two" } })];
    for (const scope of scopes) S.noteVisit(scope, url);
    for (const [i, scope] of scopes.entries()) S.noteTitle(scope, url, `Title ${i}`);
    S.noteTitle(tab({ private: true }), url, "Private");
    await S.flushHistory();
    const titles = ["Title 0", "Title 1", "Title 2", "Title 3"];
    expect(posts().map(p => p.body.title)).toEqual(titles);
    expect(S.history.value.map(e => e.title)).toEqual(titles);
    // If only one host row is available, it must not hide the other three local records.
    S.hostHistory.value = S.hostHistory.value.slice(-1);
    expect(S.allHistory.value.map(e => e.title).sort()).toEqual(titles);
  });

  it.each([
    ["https://fixture.example/Report", "https://fixture.example/report"],
    ["https://fixture.example/report?q=PDF", "https://fixture.example/report?q=pdf"],
  ])("flushes both delayed titles for case-distinct visits %s and %s", async (first, second) => {
    const one = tab({ id: "first" }), two = tab({ id: "second" });
    S.noteVisit(one, first);
    S.noteVisit(two, second);
    await S.flushHistory();
    expect(S.history.peek().map(row => row.url)).toEqual([first, second]);
    S.noteTitle(one, first, "First fixture title");
    S.noteTitle(two, second, "Second fixture title");
    await S.flushHistory();
    expect(S.history.peek().map(row => [row.url, row.title])).toEqual([
      [first, "First fixture title"], [second, "Second fixture title"],
    ]);
  });

  it("bounds the live host cache to the newest 400 without losing local visits or host posts", async () => {
    for (let i = 0; i < 405; i++) S.noteVisit(tab(), `https://example.com/${i}`);
    await S.flushHistory();
    expect(posts()).toHaveLength(405);
    expect(S.hostHistory.value).toHaveLength(400);
    expect(S.hostHistory.value[0]?.url).toBe("https://example.com/5");
    expect(S.allHistory.value).toHaveLength(405);
    await S.loadHostHistory();
    expect(S.hostHistory.value).toHaveLength(400);
    expect(S.history.value).toHaveLength(405);
  });

  it("removes a page further back than the host's newest visits from the host too, with its visits close by, and no other", async () => {
    const now = Date.now(), minute = 60_000;
    vi.spyOn(Date, "now").mockReturnValue(now - 600 * minute);
    S.noteVisit(tab(), "https://old.example/secret"); S.noteVisit(tab(), "https://old.example/other");
    vi.spyOn(Date, "now").mockReturnValue(now - 590 * minute);
    S.noteVisit(tab(), "https://old.example/more"); S.noteVisit(tab(), "https://old.example/secret");
    vi.spyOn(Date, "now").mockReturnValue(now - 580 * minute);
    S.noteVisit(tab(), "https://old.example/secret");
    vi.spyOn(Date, "now").mockReturnValue(now);
    for (let i = 0; i < 400; i++) S.noteVisit(tab(), `https://new.example/${i}`);
    await S.flushHistory();
    vi.restoreAllMocks();
    expect(S.hostHistory.value.some((h) => h.url.includes("old"))).toBe(false);
    const row = S.allHistory.value.filter((h) => h.url.endsWith("/secret")).at(-1)!;
    expect(await S.clearHistory((h) => h.url === row.url && h.visitedAt === row.visitedAt)).toBe(true);
    // The first visit is an entry of its own in the list, and stays.
    expect(S.allHistory.value.filter((h) => h.url.includes("old")).map((h) => h.url.split("/").pop())).toEqual(["secret", "other", "more"]);
    expect(hostRows.filter((h) => h.url.includes("old")).map((h) => h.url.split("/").pop())).toEqual(["secret", "other", "more"]);
  });

  it("keeps working from its own list when the host cannot be reached", async () => {
    hostDown = true;
    S.noteVisit(tab(), "https://a.example/p", "A");
    await S.flushHistory();
    expect(S.history.value.map((x) => x.url)).toEqual(["https://a.example/p"]);
    expect(S.hostHistory.value).toEqual([]);
    await S.loadHostHistory();
    expect(S.allHistory.value).toHaveLength(1);
  });
});

describe("a visit is saved at once, not after the flush delay", () => {
  it("reaches storage without waiting for the debounced flush, so a quit right after the visit keeps it", async () => {
    S.noteVisit(tab(), "https://quick.example/", "quick.example");
    await vi.waitFor(() => expect(JSON.stringify([...store.values()])).toContain("https://quick.example/"));
    await S.flushHistory();
  });
});

describe("history deletion while visits are waiting to sync", () => {
  it.each(["all history", "one entry"] as const)("does not send deleted visits after clearing %s", async (kind) => {
    const gone = "https://cleared.example/";
    const keep = "https://other.example/";
    const fresh = "https://visited-after-clear.example/";
    S.noteVisit(tab(), gone, "To delete");
    S.noteVisit(tab({ id:"t2" }), keep, "Other prior visit");
    await vi.waitFor(() => expect(S.history.value).toHaveLength(2));
    expect(posts()).toHaveLength(0);
    const removed = S.history.value.find(v => v.url === gone)!;
    const clear = S.clearHistory(kind === "all history" ? undefined : h => h.url === removed.url && h.visitedAt === removed.visitedAt);
    S.noteVisit(tab({ id:"t3" }), fresh, "After clear");
    await clear;
    await S.flushHistory();
    const expected = kind === "all history" ? [fresh] : [keep, fresh];
    expect(posts().map(c => c.body.url)).toEqual(expected);
    expect(hostRows.map(row => row.url)).toEqual(expected);
    expect(S.allHistory.value.map(row => row.url).sort()).toEqual([...expected].sort());
  });
});

describe("the History page", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const text = () => root.textContent ?? "";
  const buttons = () => [...root.querySelectorAll("button")];

  async function seed() {
    hostRows = [
      { id: "host_1", url: "https://a.example/mine", title: "Mine", visitedAt: Date.now() - 5000, actor: { kind: "person" } },
      { id: "host_2", url: "https://fares.example/", title: "Fares", visitedAt: Date.now() - 1000, actor: { kind: "agent", run: "run_9", runName: "Find a flight" } },
    ];
    await act(() => { render(h(HistoryPage, { onOpen: () => {} }), root); });
    await settle();
  }

  it("honors Cancel before an old Delete can clear browsing history", async () => {
    await seed();
    const button = (label: string) => {
      const found = buttons().find(b => b.textContent?.trim() === label);
      if (!found) throw new Error(`Missing History action: ${label}`);
      return found;
    };
    const clears = () => calls.filter(call => call.path === "/api/v1/data/clear-browsing");
    await act(() => button("Clear history").click());
    await act(() => button("Everything").click());
    const stale = button("Delete");
    await act(() => { button("Cancel").click(); stale.click(); });
    await settle();
    expect(clears()).toEqual([]);
    expect(hostRows).toHaveLength(2);
    expect(text()).toContain("Mine");

    await act(() => button("Clear history").click());
    await act(() => button("Everything").click());
    await act(() => { const remove = button("Delete"); remove.click(); remove.click(); });
    await settle();
    expect(clears()).toHaveLength(1);
    expect(hostRows).toEqual([]);
  });

  it("marks the agent's visits with the run's name and leaves the person's alone", async () => {
    await seed();
    expect(text()).toContain("Agent · Find a flight");
    expect(text()).toContain("Mine");
    expect(text().match(/Agent ·/g)).toHaveLength(1);
  });

  it("finds an agent visit by the run's name and filters by who opened it", async () => {
    await seed();
    const input = root.querySelector("input") as HTMLInputElement;
    await act(() => { input.value = "flight"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text()).toContain("Fares");
    expect(text()).not.toContain("Mine");
    await act(() => { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { buttons().find((b) => b.textContent === "You")?.click(); });
    expect(text()).toContain("Mine");
    expect(text()).not.toContain("Fares");
  });

  it("removes only the selected visit when pages share a URL and timestamp", async () => {
    const url = "https://same.example/page", visitedAt = Date.now() - 1000;
    const local = [
      { url, visitedAt, title: "Local personal", by: "you" as const },
      { url, visitedAt, title: "Local project", by: "you" as const, profile: "project-fixture" },
    ];
    hostRows = [
      { id: "personal", url, visitedAt, title: "Fixture personal", actor: { kind: "person" } },
      { id: "project", url, visitedAt, title: "Fixture project", actor: { kind: "person", profile: "project-fixture" } },
      { id: "project-repeat", url, visitedAt, title: "Fixture repeat", actor: { kind: "person", profile: "project-fixture" } },
    ];
    store.set("browser.history", local);
    S.history.value = local;
    await act(() => render(h(HistoryPage, { onOpen: () => {} }), root));
    await settle();
    const choice = root.querySelector<HTMLButtonElement>('[aria-label="Remove Fixture project from history"]') as HTMLButtonElement;
    expect(choice).toBeTruthy();
    await act(() => choice.click());
    await settle();
    expect(calls.filter(call => call.method === "DELETE").map(call => call.path)).toEqual(["/api/v1/history?id=project"]);
    expect(hostRows.map(row => row.id)).toEqual(["personal", "project-repeat"]);
    expect(store.get("browser.history")).toEqual([local[0]]);
    expect(text()).toContain("Fixture personal");
    expect(text()).toContain("Fixture repeat");
    expect(text()).not.toContain("Fixture project");
  });

  it("removes all that a search found in one step, older pages it does not show too, after asking", async () => {
    const start = Date.now() - 900 * 3_600_000;
    const all = Array.from({ length: 450 }, (_, i) => ({ url: `https://${i % 3 ? "gone" : "stays"}.example/${i}`, title: `Page ${i}`, visitedAt: start + i * 3_600_000 }));
    hostRows = all.map((h, i) => ({ ...h, id: `h${i}`, actor: { kind: "person" } }));
    store.set("browser.history", all.map((h) => ({ ...h, by: "you" })));
    S.history.value = all.map((h) => ({ ...h, by: "you" as const }));
    await act(() => render(h(HistoryPage, { onOpen: () => {} }), root));
    await settle();
    const button = (words: string) => buttons().find((b) => b.textContent === words);
    expect(button("Remove these pages")).toBeUndefined();
    const search = root.querySelector<HTMLInputElement>(".hist-search input")!;
    await act(() => { search.value = "gone.example"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    button("Remove these pages")!.focus();
    await act(() => button("Remove these pages")!.click());
    expect(text()).toContain("Remove 300 pages? This can’t be undone.");
    expect(document.activeElement).toBe(button("Cancel"));
    await act(() => button("Cancel")!.click());
    expect(hostRows).toHaveLength(450);
    await act(() => button("Remove these pages")!.click());
    await act(() => button("Remove")!.click());
    await vi.waitFor(async () => { await settle(); expect(text()).toContain("Removed 300 pages from history."); });
    expect(hostRows).toHaveLength(150);
    expect(hostRows.every((r) => r.url.includes("stays"))).toBe(true);
    expect((store.get("browser.history") as { url: string }[]).every((r) => r.url.includes("stays"))).toBe(true);
    expect(text()).toContain("No matching pages");
  });

  it("Clear history deletes the host's list and the Browser's, in one step", async () => {
    await seed();
    S.history.value = [{ url: "https://old.example/", title: "Old", visitedAt: 1, by: "you" }];
    await store.set("browser.history", S.history.value);
    await act(() => { buttons().find((b) => /Clear history/.test(b.textContent ?? ""))?.click(); });
    await act(() => { buttons().find((b) => b.textContent === "Everything")?.click(); });
    await act(() => { buttons().find((b) => b.textContent === "Delete")?.click(); });
    await settle();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/v1/data/clear-browsing")).toBe(true);
    expect(hostRows).toEqual([]);
    expect(S.history.value).toEqual([]);
    expect(S.hostHistory.value).toEqual([]);
    expect(text()).toContain("No history yet");
  });

  it.each(["all history", "one entry"] as const)("does not bring back %s from a read started before confirmed deletion", async (kind) => {
    await seed();
    const before = [...hostRows];
    let release!: () => void;
    request.mockImplementationOnce(async (method, path) => {
      expect([method, path]).toEqual(["GET", "/api/v1/history?limit=400"]);
      await new Promise<void>(resolve => { release = resolve; });
      return { entries:before };
    });
    const stale = S.loadHostHistory();
    if (kind === "all history") {
      await act(() => { buttons().find(b => /Clear history/.test(b.textContent ?? ""))?.click(); });
      await act(() => { buttons().find(b => b.textContent === "Everything")?.click(); });
      await act(() => { buttons().find(b => b.textContent === "Delete")?.click(); });
    } else {
      await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Remove Fares from history"]')!.click(); });
    }
    await settle();
    expect(text()).not.toContain("Fares");
    await act(async () => { release(); await stale; });
    expect(text()).not.toContain("Fares");
    expect(text().includes("Mine")).toBe(kind === "one entry");
    hostRows.push({ id:"new_after_clear", url:"https://new.example/", title:"New after deletion", visitedAt:Date.now(), actor:{ kind:"person" } });
    await act(async () => { await S.loadHostHistory(); });
    expect(text()).toContain("New after deletion");
    expect(text()).not.toContain("Fares");
  });

  it("keeps one clear in progress until the host responds and explains an unconfirmed deletion", async () => {
    await seed();
    let reject!: (error: Error) => void;
    request.mockImplementationOnce(async (method, path) => {
      expect([method, path]).toEqual(["POST", "/api/v1/data/clear-browsing"]);
      return await new Promise<never>((_resolve, fail) => { reject = fail; });
    });
    await act(() => { buttons().find(b => /Clear history/.test(b.textContent ?? ""))?.click(); });
    await act(() => { buttons().find(b => b.textContent === "Everything")?.click(); });
    const remove = buttons().find(b => b.textContent === "Delete")!;
    await act(() => { remove.click(); remove.click(); });
    await settle();
    expect(text()).toContain("Deleting history");
    expect(remove.disabled).toBe(true);
    await act(async () => { reject(new Error("Lost confirmation")); });
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm the deletion");
    expect(text()).toContain("Fares");
    expect(request.mock.calls.filter(c => c[1] === "/api/v1/data/clear-browsing")).toHaveLength(1);
  });

  it("removing one row deletes that row on the host too", async () => {
    await seed();
    await act(() => { (root.querySelector('button[aria-label="Remove Fares from history"]') as HTMLButtonElement).click(); });
    await settle();
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/v1/history?id=host_2")).toBe(true);
    expect(hostRows.map((r) => r.id)).toEqual(["host_1"]);
    expect(text()).not.toContain("Fares");
  });
});

describe("BRW-18: delete the last hour or today", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing History action: ${label}`);
    return found;
  };
  const clears = () => calls.filter(c => c.path === "/api/v1/data/clear-browsing");
  const hour = 3_600_000;

  it("names the count, deletes only the last hour here and on the host, and offers no Undo for what the host held", async () => {
    const now = Date.now();
    hostRows = [
      { id: "old", url: "https://old.example/", title: "Yesterday's page", visitedAt: now - 30 * hour, actor: { kind: "person" } },
      { id: "recent1", url: "https://r1.example/", title: "Recent one", visitedAt: now - 10 * 60_000, actor: { kind: "person" } },
      { id: "recent2", url: "https://r2.example/", title: "Recent two", visitedAt: now - 5 * 60_000, actor: { kind: "agent", run: "run_1" } },
    ];
    await act(() => { render(h(HistoryPage, { onOpen: () => {} }), root); });
    await settle();
    await act(() => button("Clear history").click());
    expect(root.querySelector('fieldset[aria-label="Delete history from"]')).toBeTruthy();
    await act(() => button("Last hour").click());
    expect(root.textContent).toContain("Delete 2 pages from the last hour?");
    await act(() => button("Delete").click());
    await settle();
    expect(clears()).toHaveLength(1);
    const since = clears()[0]?.body.since;
    expect(since).toBeGreaterThan(now - hour - 1000);
    expect(since).toBeLessThanOrEqual(Date.now() - hour);
    expect(hostRows.map(r => r.id)).toEqual(["old"]);
    expect(root.textContent).toContain("Yesterday's page");
    expect(root.textContent).not.toContain("Recent one");
    // The confirmation names the range, not a count: the count came from a preview and may be stale.
    expect(root.textContent).toContain("Cleared history from the last hour.");
    expect([...root.querySelectorAll("button")].some(b => b.textContent === "Undo")).toBe(false);
  });

  it("Cancel in the range choice or the confirm deletes nothing", async () => {
    hostRows = [{ id: "r", url: "https://r.example/", title: "Recent", visitedAt: Date.now() - 1000, actor: { kind: "person" } }];
    await act(() => { render(h(HistoryPage, { onOpen: () => {} }), root); });
    await settle();
    await act(() => button("Clear history").click());
    await act(() => button("Cancel").click());
    await act(() => button("Clear history").click());
    await act(() => button("Last hour").click());
    expect(root.textContent).toContain("Delete 1 page from the last hour?");
    await act(() => button("Cancel").click());
    await settle();
    expect(clears()).toEqual([]);
    expect(root.textContent).toContain("Recent");
  });

  it("puts back the Browser's own entries with Undo when the host held none of them", async () => {
    const now = Date.now();
    const local = [
      { url: "https://kept.example/", title: "Long ago", visitedAt: now - 48 * hour, by: "you" as const },
      { url: "https://offline.example/", title: "Visited offline", visitedAt: now - 60_000, by: "you" as const },
    ];
    store.set("browser.history", local);
    S.history.value = local;
    await act(() => { render(h(HistoryPage, { onOpen: () => {} }), root); });
    await settle();
    await act(() => button("Clear history").click());
    await act(() => button("Last hour").click());
    await act(() => button("Delete").click());
    await settle();
    expect(store.get("browser.history")).toEqual([local[0]]);
    expect(root.textContent).not.toContain("Visited offline");
    await act(() => button("Undo").click());
    await settle();
    expect(store.get("browser.history")).toEqual(local);
    expect(root.textContent).toContain("Visited offline");
    expect([...root.querySelectorAll("button")].some(b => b.textContent === "Undo")).toBe(false);
  });

  it("drops visits waiting to be mirrored in that range, so they never reach the host", async () => {
    S.noteVisit(tab(), "https://just-now.example/", "Just now");
    S.clearHistorySince(Date.now() - hour);
    await S.flushHistory();
    expect(posts()).toEqual([]);
    expect(S.history.value).toEqual([]);
  });

  it("offers a range only when it holds pages", async () => {
    hostRows = [{ id: "old", url: "https://old.example/", title: "Old", visitedAt: Date.now() - 72 * hour, actor: { kind: "person" } }];
    await act(() => { render(h(HistoryPage, { onOpen: () => {} }), root); });
    await settle();
    await act(() => button("Clear history").click());
    expect(button("Last hour").disabled).toBe(true);
    expect(button("Today").disabled).toBe(true);
    expect(button("Everything").disabled).toBe(false);
  });
});

describe("runs", () => {
  it("takes the run from the action input, trimmed and bounded", () => {
    expect(runOf({ runId: " run_1 ", runName: " Find a flight " })).toEqual({ id: "run_1", name: "Find a flight" });
    expect(runOf({ runId: "run_1" })).toEqual({ id: "run_1" });
    expect(runOf({ runName: "no id" })).toBeUndefined();
    expect(runOf(undefined)).toBeUndefined();
    expect(runOf({ runId: "r".repeat(200), runName: "n".repeat(300) })!.id).toHaveLength(80);
    expect(runOf({ runId: "r", runName: "n".repeat(300) })!.name).toHaveLength(120);
  });
  it("shortens a long name in the marker", () => {
    expect(agentMarker({})).toBe("Agent");
    expect(agentMarker({ runName: "Short" })).toBe("Agent · Short");
    expect(agentMarker({ runName: "x".repeat(60) }).length).toBeLessThan(50);
  });
});


// A pinned install supplies the Browser identity and stores; the rendered History page uses current source.
it.skipIf(!process.env.MINI_P192_HOST)("clears real Browser history before older reads or queued visits can return, including after restart", async () => {
  const { MINI_P192_HOST: binary, MINI_P192_HOST_SHA256: hostHash, MINI_P192_APP_SHA256: appHash } = process.env;
  if (!binary || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
    createHash("sha256").update(await readFile(binary)).digest("hex") !== hostHash) {
    throw new Error("Expected a checksum-pinned disposable Host and Browser package.");
  }
  const app = "dev.mini.browser", key = "browser.history";
  const old = "https://before-clear.fixture.invalid/", queued = "https://pending-clear.fixture.invalid/";
  const fresh = "https://after-clear.fixture.invalid/", secret = "https://not-recorded.fixture.invalid/";
  const fixture = await guardedHostFixture(binary, app, (code, message, status) => Object.assign(new Error(message), { code, status }));
  const originalRequest = request.getMockImplementation()!;
  const root = document.createElement("div");
  document.body.append(root);
  let release: () => void = () => {};
  let oldRead: Promise<void> | undefined;
  let restoreKv = () => {};
  try {
    let host = await fixture.open();
    const firstPid = host.pid;
    const verify = async () => {
      expect(await host.shell("GET", `/apps/${app}`)).toMatchObject({ id:app, sha256:appHash, firstParty:true, enabled:true });
      expect(await host.shell("GET", "/models/providers")).toEqual([]);
    };
    const install = await host.shell("POST", "/apps/install", { source:{ kind:"catalog", from:"local", packageId:app }, trustFirstParty:true });
    if (install.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId:install.review.id, grants:["storage.kv"] });
    await verify();
    const workspace = (await host.shell("GET", "/contexts")).active.workspace as string;
    expect(workspace.startsWith("local:")).toBe(true);
    const view = (instance: string, method: string, path: string, body?: unknown) =>
      host.appViewRequest(method, path, instance, null, body);
    const observer = async () => ((await view("p192-observer", "GET", "/history?limit=400")) as { entries:{ url:string }[] }).entries.map(row => row.url);
    const storage = <T,>(method: string, path: string, body: unknown) => host.appViewRequest<T>(method, path, "p192-author", null, body);
    const read = async <T,>(k: string) => (await storage<{ value?:T | null }>("POST", "/cap/storage.kv/getGuarded", { key:k, expectedWorkspace:workspace })).value ?? undefined;
    const write = async (k: string, value: unknown) => { await storage("POST", "/cap/storage.kv/setGuarded", { key:k, value, expectedWorkspace:workspace }); };
    const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(read);
    const writeSpy = vi.spyOn(mini.kv, "set").mockImplementation(write);
    restoreKv = () => { readSpy.mockRestore(); writeSpy.mockRestore(); };
    let deletes = 0;
    let stale: unknown;
    let hold = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const mirrored: string[] = [];
    request.mockImplementation(async (method, path, body) => {
      if (method === "POST" && path === "/api/v1/data/clear-browsing") deletes++;
      if (method === "POST" && path === "/api/v1/history") mirrored.push(body.url);
      const result = await view("p192-author", method, path.slice("/api/v1".length), body);
      if (hold && method === "GET" && path.startsWith("/api/v1/history")) {
        hold = false; stale = result; await gate;
      }
      return result as Awaited<ReturnType<typeof originalRequest>>;
    });
    await view("p192-observer", "POST", "/history", { url:old, title:"Old shared history" });
    await write(key, [{ url:old, title:"Old Browser history", by:"you", visitedAt:Date.now() }]);
    await act(async () => S.loadHistory());
    expect(await observer()).toEqual([old]);
    const open = () => act(() => render(h(HistoryPage, { onOpen:() => {} }), root));
    const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
    await open();
    await vi.waitFor(() => expect(button("Clear history")).toBeTruthy());
    // Settle the page's initial GET before intentionally holding an older response.
    await vi.waitFor(() => expect(request.mock.results.filter(r => r.type === "return").length).toBeGreaterThanOrEqual(2));
    await act(async () => S.loadHostHistory());
    hold = true;
    oldRead = S.loadHostHistory();
    await vi.waitFor(() => expect(stale).toMatchObject({ entries:[{ url:old }] }));
    S.noteVisit(tab(), queued, "Waiting to sync");
    S.noteVisit(tab({ private:true }), secret, "Private");
    await act(() => button("Clear history").click());
    await act(() => button("Everything").click());
    await act(() => button("Delete").click());
    await vi.waitFor(() => expect(root.textContent).toContain("No history yet"));
    expect(await observer()).toEqual([]);
    expect(await read(key)).toEqual([]);
    await act(async () => { release(); await oldRead; });
    expect(root.textContent).not.toContain("Old shared history");
    S.noteVisit(tab(), fresh, "After deletion");
    await act(async () => S.flushHistory());
    expect(mirrored).toEqual([fresh]);
    expect(deletes).toBe(1);
    expect(await observer()).toEqual([fresh]);
    await act(() => render(null, root));
    host = await fixture.restart();
    expect(host.pid).not.toBe(firstPid);
    await verify();
    expect(await observer()).toEqual([fresh]);
    expect(await read(key)).toMatchObject([{ url:fresh }]);
    S.history.value = []; S.hostHistory.value = [];
    await act(async () => S.loadHistory());
    await open();
    expect(root.textContent).toContain("After deletion");
    expect(S.allHistory.value.map(row => row.url)).toEqual([fresh]);
    expect(deletes).toBe(1);
    // Fill the local cache past the real KV byte limit, then navigate, restart and clear it.
    await act(() => render(null, root));
    const start = Date.now() - 60000;
    await S.restoreHistory(Array.from({ length: 4000 }, (_, i) => ({
      url: `https://load.fixture.invalid/${i}`, title: "本".repeat(100), by: "you", visitedAt: start + i,
    })));
    const newest = "https://newest.fixture.invalid/";
    S.noteVisit(tab(), newest, "Newest");
    S.noteVisit(tab({ private: true }), secret, "Private");
    await S.flushHistory();
    const saved = await read<{ url: string }[]>(key);
    expect(saved?.at(-1)?.url).toBe(newest);
    expect(saved?.length).toBeGreaterThan(2500);
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThanOrEqual(1024 * 1024);
    host = await fixture.restart();
    await verify();
    expect(await read(key)).toEqual(saved);
    expect(await observer()).toEqual([newest, fresh]);
    expect(await S.clearHistory()).toBe(true);
    expect(await read(key)).toEqual([]);
    expect(await observer()).toEqual([]);
  } finally {
    release();
    await oldRead;
    restoreKv();
    request.mockImplementation(originalRequest);
    try { await act(() => render(null, root)); } finally { root.remove(); await fixture.close(); }
  }
}, 18000);
