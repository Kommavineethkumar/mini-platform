// History in the Browser and on the host: visits are mirrored (agent visits with their run), private tabs never are, the page
// shows the host's list with an agent marker and run name, and Delete clears both.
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
  if (method === "GET" && path.startsWith("/api/v1/history")) return { entries: [...hostRows].reverse() };
  if (method === "DELETE") { const id = new URL(path, "http://x").searchParams.get("id"); hostRows = hostRows.filter((r) => r.id !== id); return { cleared: 1 }; }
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

const S = await import("./state");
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
    expect(posts()[0]!.body.title).toBe("A real title");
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

  it("Clear history deletes the host's list and the Browser's, in one step", async () => {
    await seed();
    S.history.value = [{ url: "https://old.example/", title: "Old", visitedAt: 1, by: "you" }];
    await store.set("browser.history", S.history.value);
    await act(() => { buttons().find((b) => /Clear history/.test(b.textContent ?? ""))?.click(); });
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
