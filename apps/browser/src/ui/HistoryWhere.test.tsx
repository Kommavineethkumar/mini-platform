// "This workspace" or "All workspaces" over History (Labs: History by workspace): what is listed, what a project adds to the same line,
// what Clear history covers and says, and that with the switch off nothing is asked, stored, sent or shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";

type Row = { id: string; url: string; title: string; visitedAt: number; actor: { kind: string }; workspace?: string };
const store = new Map<string, unknown>(), reads: string[] = [], heard = new Map<string, ((v: unknown) => void)[]>();
let rows: Row[] = [], refuse = false;
const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
const context: { workspace?: string } = {};
const slot = (k: string) => `${context.workspace}|${k}`;
const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>): Promise<unknown> => {
  calls.push({ method, path, body });
  if (method === "POST" && path === "/api/v1/history") {
    const row = { id: `h${rows.length}`, url: String(body?.url), title: String(body?.title), visitedAt: Number(body?.visitedAt), actor: { kind: "person" }, ...(body?.workspace ? { workspace: String(body.workspace) } : {}) };
    rows.push(row);
    return { recorded: true, entry: row };
  }
  if (method === "GET") return { entries: [...rows].reverse() };
  const q = new URL(path, "http://x").searchParams, ws = q.get("workspace");
  if (method === "DELETE" && ws) {
    // An older Mini knows no such delete.
    if (refuse) throw new Error("Say what to delete");
    const since = Number(q.get("since") ?? -1), before = rows.length;
    const own = (store.get(`${ws}|browser.history`) ?? []) as { url: string; visitedAt: number }[];
    rows = rows.filter((r) => r.visitedAt < since || (r.workspace ? r.workspace !== ws : !own.some((o) => o.url === r.url && o.visitedAt === r.visitedAt)));
    store.set(`${ws}|browser.history`, own.filter((o) => o.visitedAt < since));
    return { host: before - rows.length, left: rows.filter((r) => !r.workspace && r.visitedAt >= since).length };
  }
  if (path === "/api/v1/data/clear-browsing") { rows = []; return { cleared: 1, host: 1 }; }
  return {};
});
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context, audience: {}, call: vi.fn(), handle: () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    on: (n: string, fn: (v: unknown) => void) => { heard.set(n, [...(heard.get(n) ?? []), fn]); return () => { heard.set(n, (heard.get(n) ?? []).filter((x) => x !== fn)); }; },
    kv: { get: async (k: string) => { reads.push(k); return structuredClone(store.get(slot(k))); }, set: async (k: string, v: unknown) => { store.set(slot(k), structuredClone(v)); }, delete: async (k: string) => { store.delete(slot(k)); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request,
  },
}));
vi.mock("./common", async (orig) => ({ ...(await orig<object>()), SiteTile: () => null }));
const S = await import("../state");
const W = await import("../historyWhere");
const T = await import("../projectTrail");
const { mini } = await import("../mini");
const { DEFAULT_SETTINGS, KV } = await import("../core/types");
const { WORKSPACE_NAMES_COMMAND } = await import("../core/historyWhere");
const { HistoryPage } = await import("./Pages");

const now = Date.now(), DAY = 86_400_000;
let root: HTMLElement, stops: (() => void)[] = [];
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const send = (name: string, v: unknown) => act(async () => { for (const fn of heard.get(name) ?? []) fn(v); await wait(); });
const lab = (on: boolean) => act(async () => { S.settings.value = { ...DEFAULT_SETTINGS, labsWorkspaceHistory: on }; await wait(); });
const tellNames = (...workspaces: { id: string; name?: string }[]) => send("command", { name: WORKSPACE_NAMES_COMMAND, args: { workspaces } });
const both = () => tellNames({ id: "home", name: "Personal" }, { id: "work", name: "Work" });
const host = (name: string, ago: number, workspace?: string): Row => ({ id: `r-${name}`, url: `https://${name}.example/`, title: name, visitedAt: now - ago, actor: { kind: "person" }, ...(workspace ? { workspace } : {}) });
const own = (name: string, ago: number) => ({ url: `https://${name}.example/`, title: name, visitedAt: now - ago, by: "you" as const });
const show = () => act(async () => { render(<HistoryPage onOpen={() => {}} />, root); await wait(); });
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string) => {
  const b = buttons().find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label}: ${buttons().map((x) => x.textContent).join(" | ")}`);
  return b;
};
const press = (label: string) => act(async () => { button(label).click(); await wait(); });
const type = (text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>('input[placeholder="Search history"]'); if (!i) throw new Error("no search"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); await wait(); });
const choices = () => [...root.querySelectorAll('.project-only [role="radio"]')].map((b) => b.textContent);
const checked = () => root.querySelector('.project-only [aria-checked="true"]')?.textContent;
const titles = () => [...root.querySelectorAll(".hist-row .ti")].map((x) => x.textContent);
const text = () => root.textContent ?? "";

/** Two visits of this workspace (one from before Mini noted it), one of Work, and one nobody can place. */
async function seed() {
  rows = [host("unknown", 3 * DAY), host("old", 2 * DAY), host("work", 2000, "work"), host("new", 1000, "home")];
  const list = [own("old", 2 * DAY), own("new", 1000)];
  store.set("home|browser.history", list);
  S.history.value = list;
}
beforeEach(async () => {
  store.clear(); rows = []; reads.length = 0; calls.length = 0; refuse = false; context.workspace = "home";
  root = document.body.appendChild(document.createElement("div"));
  W.workspaceNames.value = null;
  stops = [W.watchWorkspaceNames(mini) as () => void, T.startProjectTrail(), W.startHistoryWhere()];
});
afterEach(async () => {
  render(null, root); await act(async () => { setProjectHere(null); await wait(); });
  for (const stop of stops) stop?.();
  S.settings.value = { ...DEFAULT_SETTINGS }; S.history.value = []; S.hostHistory.value = []; document.body.innerHTML = "";
});

describe("with the switch off", () => {
  it("History, Clear history and what is sent and stored are as they were", async () => {
    await seed();
    await both();
    await show();
    expect(titles()).toEqual(["new", "work", "old", "unknown"]);
    expect(choices()).toEqual([]);
    expect(text()).not.toMatch(/workspace/i);
    await press("Clear history");
    expect(text()).toContain("Delete from:");
    await press("Everything");
    expect(text()).toContain("Delete all history (4 pages)? This can’t be undone.");
    S.noteVisit({ id: "t", url: "https://x.example/", title: "", pinned: false, private: false, agent: false, lastActive: 0 }, "https://x.example/", "X");
    await S.flushHistory();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ url: "https://x.example/", title: "X", visitedAt: expect.any(Number) });
    expect(reads).not.toContain(KV.historyEverywhere);
    expect([...store.keys()]).toEqual(["home|browser.history"]);
  });
});

it("retires a saved All-workspaces choice arriving after the switch was turned off", async () => {
  const get = mini.kv.get.bind(mini.kv);
  const waiting: ((value: unknown) => void)[] = [];
  const read = vi.spyOn(mini.kv, "get").mockImplementation(async (key, ...args) => {
    if (key !== KV.historyEverywhere) return get(key, ...args);
    return new Promise((resolve) => waiting.push(resolve));
  });
  try {
    await lab(true);
    expect(waiting).toHaveLength(1);
    await lab(false);
    const earlier = waiting[0];
    if (!earlier) throw new Error("missing earlier history preference read");
    await act(async () => { earlier(true); await wait(); });
    expect(W.everyWorkspace.peek()).toBe(false);
    await lab(true);
    expect(waiting).toHaveLength(2);
    expect(W.everyWorkspace.peek()).toBe(false);
    const current = waiting[1];
    if (!current) throw new Error("missing current history preference read");
    await act(async () => { current(true); await wait(); });
    expect(W.everyWorkspace.peek()).toBe(true);
  } finally { read.mockRestore(); }
});

it("a retired All-workspaces choice cannot write with the switch off", async () => {
  await lab(true);
  W.setEveryWorkspace(true);
  await lab(false);
  const before = store.get(`home|${KV.historyEverywhere}`);
  W.setEveryWorkspace(false);
  expect(W.everyWorkspace.peek()).toBe(false);
  expect(store.get(`home|${KV.historyEverywhere}`)).toBe(before);
});

describe("with it on", () => {
  beforeEach(async () => { await lab(true); await both(); });

  it("shows a page another workspace opened a moment ago, as soon as all of them are asked for", async () => {
    await seed();
    await show();
    rows.push(host("just-now", 0, "work"));
    expect(titles()).not.toContain("just-now");
    await press("All workspaces");
    await vi.waitFor(async () => { await act(async () => { await wait(5); }); expect(titles()).toContain("just-now"); });
    rows.push(host("later-still", 0, "work"));
    await act(async () => { dispatchEvent(new Event("focus")); await wait(); });
    await vi.waitFor(async () => { await act(async () => { await wait(5); }); expect(titles()).toContain("later-still"); });
  });


  it("a visit says its workspace to Mini and not in the Browser's own list; a private one is sent nowhere", async () => {
    const tab = { id: "t", url: "https://x.example/", title: "", pinned: false, private: false, agent: false, lastActive: 0 };
    S.noteVisit(tab, "https://x.example/", "X");
    S.noteVisit({ ...tab, private: true }, "https://secret.example/", "S");
    await S.flushHistory();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ url: "https://x.example/", title: "X", visitedAt: expect.any(Number), workspace: "home" }]);
    expect(store.get("home|browser.history")).toEqual([{ url: "https://x.example/", title: "X", visitedAt: expect.any(Number), by: "you" }]);
  });

  it("opens on this workspace, says once what it cannot place, and shows the rest with their workspace on a press", async () => {
    await seed();
    await show();
    expect([choices(), checked(), titles()]).toEqual([["This workspace", "All workspaces"], "This workspace", ["new", "old"]]);
    expect(root.querySelector(".mini-page-head, header")?.textContent ?? text()).toContain("2 pages");
    expect(text().match(/Mini did not note the workspace of some pages from before .+\. They are under All workspaces\./g)).toHaveLength(1);
    expect(root.querySelector(".hist-where")).toBeNull();
    await press("All workspaces");
    expect(titles()).toEqual(["new", "work", "old", "unknown"]);
    expect([...root.querySelectorAll(".hist-row")].map((r) => r.querySelector(".hist-where")?.textContent)).toEqual([undefined, "in Work", undefined, undefined]);
    expect(text()).not.toContain("did not note");
    expect(store.get(`home|${KV.historyEverywhere}`)).toBe(true);
  });

  it("never names a workspace the person cannot open now, nor any while someone may be looking", async () => {
    await seed();
    await show();
    await press("All workspaces");
    await tellNames({ id: "home", name: "Personal" }, { id: "club", name: "Club" });
    expect(root.querySelector(".hist-where")?.textContent).toBe("in another workspace");
    await tellNames({ id: "home" }, { id: "work" });
    expect(root.querySelector(".hist-where")?.textContent).toBe("in another workspace");
  });

  it("remembers the choice for each workspace", async () => {
    await seed();
    await show();
    await press("All workspaces");
    context.workspace = "work";
    await send("context", context);
    expect(W.everyWorkspace.value).toBe(false);
    context.workspace = "home";
    await send("context", context);
    expect(W.everyWorkspace.value).toBe(true);
  });

  it("offers no choice to a person with one workspace and nothing from another", async () => {
    await tellNames({ id: "home", name: "Personal" });
    rows = [host("unknown", DAY), host("new", 1000, "home")];
    await show();
    expect(choices()).toEqual([]);
    expect(titles()).toEqual(["new", "unknown"]);
    expect(text()).not.toMatch(/workspace/i);
  });

  it("searches inside the choice, and offers the wider one when nothing is found", async () => {
    await seed();
    await show();
    await type("work");
    expect(titles()).toEqual([]);
    expect(text()).toContain("Only this workspace was looked through.");
    await press("Look in all workspaces");
    expect([checked(), titles()]).toEqual(["All workspaces", ["work"]]);
  });

  it("in a project is one line of three, and leaving the project goes back to the choice from before", async () => {
    await seed();
    await act(async () => { setProjectHere(parseProjectHere({ key: "pj", name: "Lisbon", color: "#0a84ff", ids: ["t"], pages: [{ id: "t", title: "new", url: "https://new.example/" }] })); await wait(); });
    await show();
    expect(root.querySelectorAll(".project-only")).toHaveLength(1);
    expect([choices(), checked()]).toEqual([["In Lisbon", "This workspace", "All workspaces"], "This workspace"]);
    await press("All workspaces");
    await press("In Lisbon");
    expect([checked(), titles()]).toEqual(["In Lisbon", ["new"]]);
    expect(root.querySelector(".project-only-count")?.textContent).toBe("1 page");
    await press("Clear history");
    expect(text()).toContain("Delete from this workspace, not only Lisbon:");
    await press("Cancel");
    await act(async () => { setProjectHere(null); await wait(); });
    expect([choices(), checked()]).toEqual([["This workspace", "All workspaces"], "All workspaces"]);
  });

  it("is one choice for the keyboard, named, moved with the arrows", async () => {
    await seed();
    await show();
    const group = root.querySelector('.project-only [role="radiogroup"]');
    expect(group?.getAttribute("aria-label")).toBe("Which ones to show");
    expect([...(group?.querySelectorAll("button") ?? [])].map((b) => b.tabIndex)).toEqual([0, -1]);
    await act(async () => { button("This workspace").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); await wait(); });
    expect(checked()).toBe("All workspaces");
  });

  it("Clear history while this workspace shows deletes from it alone, and says what stays", async () => {
    await seed();
    await show();
    await press("Clear history");
    expect(text()).toContain("Delete from this workspace:");
    await press("Everything");
    expect(text()).toContain("Delete all history in this workspace (2 pages)? This can’t be undone. Pages Mini noted no workspace for stay under All workspaces.");
    await press("Delete");
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/api/v1/history?workspace=home"]);
    expect(calls.some((c) => c.path.includes("clear-browsing"))).toBe(false);
    expect(text()).toContain("Deleted all history in this workspace. Pages Mini noted no workspace for stay under All workspaces.");
    expect(titles()).toEqual([]);
    expect(store.get("home|browser.history")).toEqual([]);
    await press("All workspaces");
    expect(titles()).toEqual(["work", "unknown"]);
  });

  it("a range of this workspace leaves the rest of it, and the page says so", async () => {
    await seed();
    await show();
    await press("Clear history");
    await press("Last hour");
    expect(text()).toContain("Delete 1 page from the last hour in this workspace? This can’t be undone.");
    await press("Delete");
    expect(calls.find((c) => c.method === "DELETE")?.path).toMatch(/workspace=home&since=\d+$/);
    expect(titles()).toEqual(["old"]);
    expect(rows.map((r) => r.title)).toEqual(["unknown", "old", "work"]);
  });

  it("deletes nothing when Mini cannot do it, and does not say it did", async () => {
    await seed();
    refuse = true;
    await show();
    await press("Clear history");
    await press("Everything");
    await press("Delete");
    expect(text()).toContain("couldn’t confirm the deletion");
    expect(text()).not.toContain("Deleted all");
    expect([rows.length, titles()]).toEqual([4, ["new", "old"]]);
    expect(store.get("home|browser.history")).toHaveLength(2);
  });

  it("Clear history while all workspaces show says it covers all of them", async () => {
    await seed();
    await show();
    await press("All workspaces");
    await press("Clear history");
    expect(text()).toContain("Delete from all workspaces:");
    await press("Everything");
    expect(text()).toContain("Delete all history in all workspaces (4 pages)?");
    await press("Delete");
    expect(calls.some((c) => c.path === "/api/v1/data/clear-browsing")).toBe(true);
  });
});
