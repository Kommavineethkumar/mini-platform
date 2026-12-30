// @vitest-environment happy-dom
// The notes of which pages belong to a project, from a visit to storage and out again: what is noted and what never is, the limits, and
// that deleting history deletes the same pages there, with the same Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProjectHere, setProjectHere } from "@mini/kit";

const store = new Map<string, unknown>();
const writes: string[] = [];
const heard: Record<string, ((x: unknown) => void)[]> = {};
let hostKept = 0;
const kv = {
  get: async (k: string) => structuredClone(store.get(k)),
  set: async (k: string, v: unknown) => { writes.push(k); store.set(k, structuredClone(v)); },
  delete: async (k: string) => { writes.push(k); store.delete(k); },
  list: async (p = "") => [...store.keys()].filter((k) => k.startsWith(p)),
  compareExchange: async (k: string, was: unknown, v: unknown) => {
    if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false;
    writes.push(k);
    if (v === undefined) store.delete(k); else store.set(k, structuredClone(v));
    return true;
  },
};
const context = { workspace: "w1" as string | undefined };
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, context, kv,
    on: (ev: string, fn: (x: unknown) => void) => { heard[ev] = [...(heard[ev] ?? []), fn]; return () => { heard[ev] = heard[ev].filter((f) => f !== fn); }; },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), handle: () => {},
    request: vi.fn(async (_m: string, path: string) => (path === "/api/v1/data/clear-browsing" ? { host: hostKept } : {})),
  },
}));
const S = await import("./state");
const T = await import("./projectTrail");
const { saveLinkForLater } = await import("./readLater");
const { bookmarkPage } = await import("./bookmarkActions");
const { TRAIL_PROJECTS_MAX } = await import("./core/projectTrail");
const { KV } = await import("./core/types");
type Tab = import("./core/types").Tab;

const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: "Secret title", pinned: false, private: false, agent: false, lastActive: 0, openedAt: Date.now(), ...o });
const enter = (key: string | undefined, ids = ["own"], name = "Lisbon") => setProjectHere(parseProjectHere({ key, name, color: "#0a84ff", ids, pages: [] }));
const at = (key = "pj_a") => (store.get(`browser.projectTrail.${key}`) as { rows: [string, number, 1?][] } | undefined)?.rows.map((r) => r[0]) ?? null;
const soon = () => new Promise((r) => setTimeout(r, 5));
const visit = (t: Tab, url = t.url) => S.noteVisit(t, url, t.title);
const settle = async () => { await S.flushHistory(); await T.flushTrail(); await soon(); };
let stop: () => void;

beforeEach(async () => {
  store.clear(); writes.length = 0; hostKept = 0; context.workspace = "w1"; vi.useRealTimers();
  S.history.value = []; S.hostHistory.value = []; S.tabs.value = { ...S.tabs.value, tabs: [tab("own")], activeId: "own" };
  stop = T.startProjectTrail();
});
afterEach(async () => { await settle(); setProjectHere(null); stop(); });

describe("what is noted", () => {
  it("writes and reads nothing while the shell names no project, or one with no id", async () => {
    const read = vi.spyOn(kv, "list");
    visit(tab("own")); await settle();
    enter(undefined); visit(tab("own")); await settle();
    expect([...store.keys()].filter((k) => k.startsWith("browser.project"))).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });
  it("a page in the project's tab and in one opened from it, not in another tab; addresses only", async () => {
    enter("pj_a"); await soon();
    visit(tab("own"), "https://tram.example/28?token=abc&day=fri");
    visit(tab("child", { parentId: "own", openedAt: Date.now() + 1 }));
    visit(tab("grand", { parentId: "child", openedAt: Date.now() + 1 }));
    visit(tab("other"));
    visit(tab("before", { parentId: "own", openedAt: 1 }));
    visit(tab("priv", { parentId: "own", private: true }));
    visit(tab("run", { parentId: "own", agent: true }));
    expect([...(T.trailHere.value?.trail.rows.keys() ?? [])]).toHaveLength(3); // there at once
    await settle();
    expect(at()?.sort()).toEqual(["child.example", "grand.example", "tram.example/28?day=fri"]);
    expect(JSON.stringify([...store].filter(([k]) => k.startsWith("browser.projectTrail")))).not.toMatch(/Secret|Lisbon|abc/);
  });
  it("in one write for a run of pages", async () => {
    enter("pj_a"); await soon();
    for (let i = 0; i < 20; i++) visit(tab("own"), `https://a.example/${i}`);
    expect(writes.filter((k) => k.includes("projectTrail"))).toHaveLength(0);
    await settle();
    expect(writes.filter((k) => k.includes("projectTrail"))).toHaveLength(1);
    expect(at()).toHaveLength(20);
  });
  it("a link put in Read later and a page bookmarked there, though they were never opened", async () => {
    enter("pj_a"); await soon();
    await saveLinkForLater("https://later.example/x", tab("own"));
    await bookmarkPage({ url: "https://mark.example/", title: "M" });
    await saveLinkForLater("https://not.example/x", tab("other"));
    await settle();
    expect(at()?.sort()).toEqual(["later.example/x", "mark.example"]);
  });
  it("adds to what another view stored, and never writes over a note from a newer Mini", async () => {
    store.set("browser.projectTrail.pj_a", { v: 1, used: 1, rows: [["x.example", Date.now()]] });
    const newer = { v: 9, pages: ["?"] };
    store.set("browser.projectTrail.pj_new", newer);
    enter("pj_a"); visit(tab("own")); await settle();
    expect(at()?.sort()).toEqual(["own.example", "x.example"]);
    enter("pj_new"); visit(tab("own")); await settle();
    await S.clearHistorySince(0);
    expect(store.get("browser.projectTrail.pj_new")).toEqual(newer);
  });
  it("keeps a bounded number of projects, the longest unused go", async () => {
    for (let i = 0; i < TRAIL_PROJECTS_MAX; i++) store.set(`browser.projectTrail.pj_${i}`, { v: 1, used: i + 1, rows: [["a.example", 5]] });
    enter("pj_a"); visit(tab("own")); await settle();
    expect((await kv.list(KV.projectTrailPrefix))).toHaveLength(TRAIL_PROJECTS_MAX);
    expect(at("pj_0")).toBeNull();
    expect(at("pj_1")).not.toBeNull();
    expect(at()).toEqual(["own.example"]);
  });
  it("does not paint the held note from the previous visit when the same project is entered again", async () => {
    const key = "browser.projectTrail.pj_a";
    const original = kv.get.bind(kv);
    const now = Date.now();
    let old!: (v: unknown) => void, fresh!: (v: unknown) => void, reads = 0;
    const read = vi.spyOn(kv, "get").mockImplementation(async (k) => {
      if (k === key && ++reads === 1) return new Promise((resolve) => { old = resolve; });
      if (k === key && reads === 2) return new Promise((resolve) => { fresh = resolve; });
      return original(k);
    });
    try {
      enter("pj_a");
      await vi.waitFor(() => expect(old).toBeTypeOf("function"));
      setProjectHere(null);
      enter("pj_a");
      expect(T.trailHere.value).toBeNull();
      old({ v: 1, used: now, rows: [["old.example", now]] });
      await vi.waitFor(() => expect(fresh).toBeTypeOf("function"));
      expect(T.trailHere.value).toBeNull();
      fresh({ v: 1, used: now, rows: [["fresh.example", now]] });
      await vi.waitFor(() => expect([...T.trailHere.value?.trail.rows.keys() ?? []]).toEqual(["fresh.example"]));
      expect(writes).toEqual([]);
    } finally { old?.(undefined); fresh?.(undefined); read.mockRestore(); }
  });

  it("starts over in another workspace", async () => {
    enter("pj_a"); await soon();
    visit(tab("own"));
    context.workspace = "w2"; setProjectHere(null);
    for (const fn of heard.context ?? []) fn({});
    await settle();
    expect(at()).toBeNull();
    expect(T.trailHere.value).toBeNull();
  });
});

describe("deleting history", () => {
  const seed = async () => {
    const now = Date.now();
    S.history.value = [{ url: "https://old.example/", title: "", visitedAt: now - 9e6, by: "you" }, { url: "https://new.example/", title: "", visitedAt: now - 1000, by: "you" }];
    store.set(KV.history, S.history.value);
    for (const id of ["pj_a", "pj_b"]) store.set(`browser.projectTrail.${id}`, { v: 1, used: 1, rows: [["new.example", now - 1000], ["old.example", now - 9e6]] });
    enter("pj_a"); await soon();
    visit(tab("own"));
    return now;
  };
  it("everything: every project's note goes, with what still waits", async () => {
    await seed();
    expect(await S.clearHistory()).toBe(true);
    await settle();
    expect(await kv.list(KV.projectTrailPrefix)).toEqual([]);
    expect(T.trailHere.value?.trail.rows.size).toBe(0);
  });
  it("a range: the same pages go in every project, and Undo puts them back", async () => {
    const now = await seed();
    const res = await S.clearHistorySince(now - 3_600_000);
    await settle();
    expect([at("pj_a"), at("pj_b")]).toEqual([["old.example"], ["old.example"]]);
    await S.restoreHistory(res.removed, "w1", res.trail);
    expect(at("pj_a")?.sort()).toEqual(["new.example", "old.example", "own.example"]);
    expect(at("pj_b")).toEqual(["new.example", "old.example"]);
    expect(T.trailHere.value?.trail.rows.size).toBe(3);
  });
  it("one page, one site or one profile: the pages with no visit left go", async () => {
    await seed(); await settle();
    await S.clearHistory((h) => h.url === "https://old.example/");
    expect(at("pj_a")?.sort()).toEqual(["new.example", "own.example"]);
    expect(at("pj_b")).toEqual(["new.example"]);
    await S.clearHistory((h) => h.url.includes("new.example"));
    expect(at("pj_b")).toBeNull();
  });
  it("one of two visits: the page stays", async () => {
    await seed(); await settle();
    const now = Date.now();
    store.set(KV.history, [{ url: "https://new.example/", title: "", visitedAt: now - 9e6, by: "you" }, { url: "https://new.example/", title: "", visitedAt: now - 1000, by: "you" }]);
    await S.clearHistory((h) => h.visitedAt === now - 1000);
    expect(at("pj_a")).toContain("new.example");
  });
  it("in Settings, where the Browser is not asked: seen when the project is opened next", async () => {
    await seed(); await settle();
    setProjectHere(null);
    store.set(KV.history, (store.get(KV.history) as { url: string }[]).filter((h) => !h.url.includes("old")));
    store.set("browser.projectTrail.pj_b", { v: 1, used: 1, rows: [["new.example", 5], ["old.example", 5], ["saved.example", 5, 1], ["unsaved.example", 5, 1]] });
    store.set(KV.bookmarks, { folders: [], items: [{ id: "b", url: "https://saved.example/", title: "", folder: null, addedAt: 1 }] });
    enter("pj_b"); await soon(); await soon();
    expect(at("pj_b")).toEqual(["new.example", "saved.example"]);
  });
  it("in Settings with the shell's word: at once", async () => {
    const now = await seed(); await settle();
    for (const fn of heard.command ?? []) fn({ name: "lookAgain.historyCleared", args: { since: now - 3_600_000, until: now + 5000 } });
    await soon();
    expect(at("pj_a")).toEqual(["old.example"]);
  });
  it("says so when the notes could not be cleared", async () => {
    await seed();
    const list = vi.spyOn(kv, "list").mockRejectedValue(new Error("no"));
    expect(await S.clearHistory()).toBe(false);
    list.mockRestore();
  });
});

it("remembers the choice, and a choice made while it was read wins", async () => {
  store.set(KV.projectOnly, true);
  enter("pj_a"); await soon();
  expect(T.projectOnly.value).toBe(true);
  T.setProjectOnly(false); await soon();
  expect(store.get(KV.projectOnly)).toBe(false);
  stop(); stop = T.startProjectTrail();
  store.set(KV.projectOnly, false);
  T.setProjectOnly(true); await soon();
  expect(T.projectOnly.value).toBe(true);
});

// Only the fictional preference receipt is delayed; the existing in-memory store stands in for all other calls.
it.each(["workspace returns", "view restarts"] as const)("does not restore an old project-only choice after the %s", async (why) => {
  store.set(KV.projectOnly, false);
  const get = kv.get.bind(kv);
  let finish!: (value: unknown) => void;
  let first = true;
  const read = vi.spyOn(kv, "get").mockImplementation(async (key) => {
    if (key === KV.projectOnly && first) {
      first = false;
      return new Promise<unknown>(resolve => { finish = resolve; });
    }
    return get(key);
  });
  try {
    enter("pj_a");
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    if (why === "workspace returns") {
      context.workspace = "w2"; for (const fn of heard.context ?? []) fn({});
      context.workspace = "w1"; for (const fn of heard.context ?? []) fn({});
    } else {
      stop(); stop = T.startProjectTrail();
      enter("pj_a");
    }
    await soon();
    expect(T.projectOnly.peek()).toBe(false);
    finish(true); await soon();
    expect(T.projectOnly.peek()).toBe(false);
  } finally { finish?.(true); read.mockRestore(); }
});
