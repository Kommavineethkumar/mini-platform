import { describe, expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import type { ShellApp } from "../../api/client";
import type { IslandMap } from "../../state/island";
import type { ShellLayout, ViewItem } from "../../state/layout";
import type { SbEntry } from "../../state/sidebarModel";
import type { StripModel } from "@mini/types/topbar";
import type { Signal } from "@preact/signals";
import { appRuns, chatRuns, sidebarLayoutEntries } from "../../state/sidebar";
import { apps, focused } from "../../state/store";
import { chromeApps, chromeLists, contextName, focusedRows, frameApps, frameLists, newAction, rowRun, rowState, splitMode, viewTitle, type ChromeList } from "./model";

// The store reads `location` at import time and the shell's DOM; the selectors under test are pure, so stand the signals in.
vi.mock("../../state/store", async () => {
  const { signal, computed } = await import("@preact/signals");
  return {
    apps: signal([]), layout: signal({ mode: 1, items: [] }), focused: signal(null), islands: signal({}), badges: signal({}), contexts: signal(null), appById: computed(() => new Map()),
    titles: signal({}), itemTitle: () => ({ app: "App", title: "", icon: "grid" }),
  };
});
vi.mock("../../state/sidebar", async () => {
  const { signal } = await import("@preact/signals");
  return { entries: signal([]), sidebarLayoutEntries: signal([]), chatRuns: signal(new Map()), appRuns: signal(new Map()) };
});

const app = (id: string, name = id) => ({ id, manifest: { name } }) as unknown as ShellApp;
const view = (id: string, appId: string) => ({ id, appId }) as unknown as ViewItem;
const layoutOf = (...items: ViewItem[]) => ({ mode: 1, items }) as unknown as ShellLayout;
const entry = (appId: string, kind: SbEntry["kind"], id = `${appId}-${kind}`) => ({ appId, id, kind, title: id }) as SbEntry;

describe("chromeApps", () => {
  const apps = [app("a"), app("b"), app("c")];
  it("marks apps with a view open and the focused view's app current", () => {
    const items = [view("v1", "a"), view("v2", "b")];
    const out = chromeApps(apps, layoutOf(...items), items[1], {}, {});
    expect(out.map((x) => [x.app.id, x.open, x.current])).toEqual([["a", true, false], ["b", true, true], ["c", false, false]]);
  });
  it("marks an app with an island entry as working", () => {
    const islands = { b: { appId: "b", kind: "working", text: "", at: 0 } } as IslandMap;
    const out = chromeApps(apps, layoutOf(), null, islands, {});
    expect(out.map((x) => x.working)).toEqual([false, true, false]);
  });
  it("does not count finished or idle island states as working", () => {
    const islands = { a: { appId: "a", kind: "done", text: "", at: 0 } } as IslandMap;
    expect(chromeApps(apps, layoutOf(), null, islands, {})[0].working).toBe(false);
  });
  it("reads badges and defaults to 0", () => {
    const out = chromeApps(apps, layoutOf(), null, {}, { a: 3 });
    expect(out.map((x) => x.badge)).toEqual([3, 0, 0]);
  });
  it("with no views every app is closed and none current", () => {
    const out = chromeApps(apps, layoutOf(), null, {}, {});
    expect(out.every((x) => !x.open && !x.current)).toBe(true);
  });
});

describe("chromeLists", () => {
  it("is empty for no entries", () => expect(chromeLists([], null)).toEqual([]));
  it("leaves out item entries of an unfocused app", () => {
    expect(chromeLists([entry("a", "item")], "b")).toEqual([]);
  });
  it("orders tabs, chats, then the rest, and titles them", () => {
    const es = [entry("a", "run"), entry("a", "item"), entry("a", "chat"), entry("a", "tab"), entry("a", "session"), entry("a", "task")];
    const out = chromeLists(es, "a", "Notes");
    expect(out.map((l) => [l.kind, l.title])).toEqual([["tab", "Tabs"], ["chat", "Chats"], ["session", "Sessions"], ["task", "Tasks"], ["run", "Runs"], ["item", "Notes"]]);
  });
  it("keeps only the focused app's entries for non-tab/chat kinds", () => {
    const out = chromeLists([entry("a", "task"), entry("b", "task")], "b");
    expect(out).toHaveLength(1);
    expect(out[0].entries.map((e) => e.appId)).toEqual(["b"]);
  });
});

describe("focusedRows", () => {
  const row = (appId: string, id: string, kind: SbEntry["kind"]): SbEntry => ({ appId, id, kind, title: id });
  const list = (kind: SbEntry["kind"], entries: SbEntry[]): ChromeList => ({ kind, title: kind, entries });
  const lists = [
    list("tab", [row("browser", "t1", "tab"), row("other", "t2", "tab")]),
    list("chat", [row("agent", "c1", "chat")]),
    list("item", [row("notes", "n1", "item")]),
  ];
  it("lists the focused app's own rows only, from its first list that has any", () => {
    expect(focusedRows(lists, "browser").map((e) => e.id)).toEqual(["t1"]);
    expect(focusedRows(lists, "agent").map((e) => e.id)).toEqual(["c1"]);
    expect(focusedRows(lists, "notes").map((e) => e.id)).toEqual(["n1"]);
  });
  it("is empty with no focused app, or one that lists nothing", () => {
    expect(focusedRows(lists, null)).toEqual([]);
    expect(focusedRows(lists, "terminal")).toEqual([]);
  });
});

describe("rowState", () => {
  const row = (state?: SbEntry["state"]): SbEntry => ({ appId: "a", id: "1", kind: "tab", title: "1", state });
  it("is working while the row loads or an agent runs, before anything unread", () => {
    expect(rowState(row({ loading: true, unread: true }))).toBe("working");
    expect(rowState(row({ agent: true }))).toBe("working");
  });
  it("is new with something unread, and nothing otherwise", () => {
    expect(rowState(row({ unread: true }))).toBe("new");
    expect(rowState(row())).toBeUndefined();
  });
  it("does not say that a chat works while its run waits on the person or has stopped", () => {
    const chat = { ...entry("a", "chat", "c"), state: { agent: true } };
    const runs = chatRuns as unknown as Signal<ReadonlyMap<string, SbEntry>>;
    const run = (state: SbEntry["state"]) => { runs.value = new Map([["a\u001fc", { ...entry("a", "run", "r"), parentId: "c", state }]]); };
    run({ agent: true, loading: true });
    expect([rowRun(chat), rowState(chat)]).toEqual(["working", "working"]);
    run({ agent: true });
    expect([rowRun(chat), rowState(chat)]).toEqual(["needs", "new"]);
    run({ unread: true });
    expect([rowRun(chat), rowState(chat)]).toEqual(["stopped", "new"]);
    runs.value = new Map();
    expect(rowRun(chat)).toBeNull();
  });
});

describe("the live lists", () => {
  it("draw a run as the mark of its chat, and say that its app works or waits with no view open", () => {
    const run = (state: SbEntry["state"]): SbEntry => ({ ...entry("a", "run", "r"), parentId: "c", state });
    (sidebarLayoutEntries as unknown as Signal<SbEntry[]>).value = [entry("a", "chat", "c"), run({ agent: true })];
    (focused as unknown as Signal<ViewItem | null>).value = view("v", "a");
    expect(frameLists.value.map((l) => [l.kind, l.entries.map((e) => e.id)])).toEqual([["chat", ["c"]]]);
    (apps as unknown as Signal<ShellApp[]>).value = [app("a")];
    const said = appRuns as unknown as Signal<ReadonlyMap<string, string>>;
    said.value = new Map([["a", "working"]]);
    expect(frameApps.value[0]?.working).toBe(true);
    said.value = new Map([["a", "needs"]]);
    expect(frameApps.value[0]?.working).toBe(false);
  });
});

describe("viewTitle", () => {
  const v = view("v1", "a");
  it("prefers the title the app published for the view", () => {
    expect(viewTitle(v, { v1: { title: "Live" } }, { title: "Base" })).toBe("Live");
  });
  it("falls back to the view's own title, which may be empty", () => {
    expect(viewTitle(v, {}, { title: "Base" })).toBe("Base");
    expect(viewTitle(v, { v1: { title: "" } }, { title: "" })).toBe("");
  });
});

describe("newAction", () => {
  const act = (id: string, icon: string) => ({ id, title: id, icon, action: `x.${id}` });
  const model = (visible: ReturnType<typeof act>[], more: ReturnType<typeof act>[] = []) => ({ visible, more, hidden: [], all: [...visible, ...more] }) as unknown as StripModel;
  it("is the focused app's first shown action drawn with a plus", () => {
    expect(newAction({ appId: "b", model: model([act("find", "search"), act("tab", "plus")]) }, "b")?.id).toBe("tab");
    expect(newAction({ appId: "b", model: model([act("find", "search")], [act("chat", "plus")]) }, "b")?.id).toBe("chat");
  });
  it("is null for another app's strip, no strip, or no plus action", () => {
    expect(newAction({ appId: "a", model: model([act("tab", "plus")]) }, "b")).toBeNull();
    expect(newAction(null, "b")).toBeNull();
    expect(newAction({ appId: "b", model: model([act("find", "search")]) }, "b")).toBeNull();
    expect(newAction({ appId: "b", model: model([act("tab", "plus")]) }, null)).toBeNull();
  });
});

describe("splitMode", () => {
  it("splits one pane into two, and puts a split back to one", () => {
    expect(splitMode(1, 3)).toBe(2);
    expect(splitMode(2, 3)).toBe(1);
    expect(splitMode(3, 3)).toBe(1);
  });
  it("is null when the window has room for one pane only", () => {
    expect(splitMode(1, 1)).toBeNull();
  });
});

describe("contextName", () => {
  const tree = (active: ContextsTree["active"]) => ({
    local: [{ id: "w1", name: "Home" }],
    accounts: [{ id: "a1", user: { name: "Vinny", email: "v@x" }, orgs: [{ id: "o1", name: "Acme", role: "admin", workspaces: [{ id: "w2", name: "Ops", projects: [] }] }] }],
    active,
  }) as unknown as ContextsTree;
  it("names the local workspace when one is active", () => expect(contextName(tree({ workspace: "w1" }))).toBe("Home"));
  it("names the organisation when an account's workspace is active", () => expect(contextName(tree({ account: "a1", org: "o1", workspace: "w2" }))).toBe("Acme"));
  it("is null without a tree or when the active context is unknown", () => {
    expect(contextName(null)).toBeNull();
    expect(contextName(tree({ account: "a9", org: "o9", workspace: "w9" }))).toBeNull();
  });
});
