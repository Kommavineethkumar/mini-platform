import { describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import type { IslandMap } from "../../state/island";
import type { ShellLayout, ViewItem } from "../../state/layout";
import type { SbEntry } from "../../state/sidebarModel";
import { chromeApps, chromeLists } from "./model";

// The store reads `location` at import time and the shell's DOM; the selectors under test are pure, so stand the signals in.
vi.mock("../../state/store", async () => {
  const { signal, computed } = await import("@preact/signals");
  return { apps: signal([]), layout: signal({ mode: 1, items: [] }), focused: signal(null), islands: signal({}), badges: signal({}), contexts: signal(null), appById: computed(() => new Map()) };
});
vi.mock("../../state/sidebar", async () => ({ entries: (await import("@preact/signals")).signal([]) }));

const app = (id: string, name = id) => ({ id, manifest: { name } }) as unknown as InstalledApp;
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
