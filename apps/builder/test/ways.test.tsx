// @vitest-environment happy-dom
// Other ways kept together (Labs): copies made with Try another way sit under the app they came from in Your apps.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { anotherDraft } from "../src/core/another";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { type KvLike, type ProjectInfo, Store } from "../src/core/persist";
import { baseOf, groupWays, wayLabel, waysCount, waysOn } from "../src/core/ways";
import { StartScreen } from "../src/ui/StartScreen";

const info = (id: string, name: string, updatedAt: number, copyOf?: string): ProjectInfo =>
  ({ id, name, blueprint: "focus", updatedAt, ...(copyOf ? { copyOf } : {}) });

describe("grouping", () => {
  it("is off unless the switch is on", () => {
    expect(waysOn(undefined)).toBe(false);
    expect(waysOn({ labsOtherWays: 1 })).toBe(false);
    expect(waysOn({ labsOtherWays: true })).toBe(true);
  });

  it("reads the name a copy came from, and says what it is in a word", () => {
    expect(baseOf("Tally (bolder)")).toBe("Tally");
    expect(baseOf("Tally (another way)")).toBe("Tally");
    expect(baseOf("Tally")).toBeUndefined();
    expect(wayLabel(info("b", "Tally (more playful)", 1))).toBe("More playful");
    expect(wayLabel(info("b", "Weekend version", 1, "a"))).toBe("Weekend version");
    expect(waysCount(1)).toBe("1 other way");
    expect(waysCount(3)).toBe("3 other ways");
  });

  it("puts copies under the app they came from, by origin first and then by name, and a group stands where its newest is", () => {
    const apps = [
      info("c2", "Tally (calmer)", 50, "t"),
      info("n", "Notes", 40),
      info("c1", "Renamed copy", 30, "t"),
      info("old", "Tally (bolder)", 20),
      info("t", "Tally", 10),
      info("lost", "Gone (simpler)", 5, "deleted"),
    ];
    const groups = groupWays(apps);
    expect(groups.map((g) => g.app.id)).toEqual(["t", "n", "lost"]);
    expect(groups[0]?.ways.map((w) => w.id)).toEqual(["c2", "c1", "old"]);
    expect(groups[1]?.ways).toEqual([]);
    expect(groups[2]?.ways).toEqual([]);
  });

  it("keeps a copy of a copy with the first app, and never loops", () => {
    expect(groupWays([info("b", "B", 3, "a"), info("a", "A", 2, "b")]).map((g) => g.ways.length)).toEqual([0, 0]);
    const chain = groupWays([info("cc", "Tally (bolder)", 3, "c"), info("c", "Tally (calmer)", 2, "t"), info("t", "Tally", 1)]);
    expect(chain).toHaveLength(1);
    expect(chain[0]?.ways.map((w) => w.id)).toEqual(["cc", "c"]);
  });
});

describe("where a copy came from", () => {
  const memoryKv = (): KvLike => {
    const m = new Map<string, unknown>();
    return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
  };

  it("keeps a copy separate after its original is deleted, even if another app has the old name", async () => {
    const store = new Store(memoryKv());
    const first = { ...draftOf("focus"), projectId: "t", name: "Tally" };
    await store.save(first);
    await store.save({ ...first, projectId: "copy", name: "Tally (bolder)", copyOf: "t" });
    await store.rename("t", "Counter");
    await store.save({ ...first, projectId: "other" });
    await store.save({ ...first, projectId: "legacy", name: "Tally (calmer)" });
    const family = async (id: string) =>
      groupWays(await store.projects()).find((g) => g.app.id === id)?.ways.map((w) => w.id);
    expect(await family("t")).toEqual(["copy"]);
    expect(await family("other")).toEqual(["legacy"]);
    await store.remove("t");
    expect(await family("other")).toEqual(["legacy"]);
    expect(await family("copy")).toEqual([]);
  });

  it("is kept on the copy, from the first app, and in the list of apps, also after a rename", async () => {
    const store = new Store(memoryKv());
    const first = { ...draftOf("focus"), projectId: "t", name: "Tally" };
    const copy = anotherDraft({ ...first, app: undefined }, { projectId: "c", id: "com.acme.c" });
    expect(copy).toBeUndefined(); // no app, no copy
    const withApp = { ...first, app: { html: "<!doctype html><html></html>", header: { name: "Tally", description: "", icon: "check", permissions: [] }, turns: [{ id: "1", at: 1, ask: "A tally", sha: "s", status: "done" as const, fixes: 0, added: [] }], head: 0, snapshots: { s: "<!doctype html><html></html>" } } };
    const c = anotherDraft(withApp, { projectId: "c", id: "com.acme.c" });
    expect(c?.copyOf).toBe("t");
    const cc = c && anotherDraft(c, { projectId: "cc", id: "com.acme.cc" });
    expect(cc?.copyOf).toBe("t");
    if (!c) throw new Error("no copy");
    await store.save(c);
    expect((await store.projects()).find((p) => p.id === "c")?.copyOf).toBe("t");
    await store.rename("c", "Weekend version");
    expect((await store.projects()).find((p) => p.id === "c")).toMatchObject({ name: "Weekend version", copyOf: "t" });
    expect(revive({ blueprint: "focus", copyOf: "t" }, "focus").copyOf).toBe("t");
    expect(revive({ blueprint: "focus", copyOf: 3 }, "focus").copyOf).toBeUndefined();
  });
});

describe("Your apps", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const apps = [info("c", "Tally (calmer)", 30, "t"), info("n", "Notes", 20), info("b", "Tally (bolder)", 15, "t"), info("t", "Tally", 10)];
  const show = (ways: boolean, onOpenApp = (_id: string) => {}) =>
    act(() => { render(h(StartScreen, { apps, model: null, onSend: () => {}, onContinue: () => {}, onOpenApp, onRenameApp: () => {}, ...(ways ? { ways: true } : {}) }), root); });
  const cards = () => [...root.querySelectorAll(".bd-apps-grid > .bd-app .bd-app-name")].map((n) => n.textContent);

  it("shows every copy as its own card while the switch is off", async () => {
    await show(false);
    expect(cards()).toEqual(["Tally (calmer)", "Notes", "Tally (bolder)", "Tally"]);
    expect(root.querySelector(".bd-app-ways-btn")).toBeNull();
  });

  it("shows each idea once, with its copies one press away", async () => {
    const opened: string[] = [];
    await show(true, (id) => opened.push(id));
    expect(cards()).toEqual(["Tally", "Notes"]);
    const btn = root.querySelector<HTMLButtonElement>(".bd-app-ways-btn");
    expect(btn?.textContent).toBe("2 other ways");
    expect(btn?.getAttribute("aria-expanded")).toBe("false");
    await act(() => { btn?.click(); });
    expect(btn?.getAttribute("aria-expanded")).toBe("true");
    const list = root.querySelector('ul[aria-label="Other ways of Tally"]');
    expect([...(list?.querySelectorAll(".bd-app-name") ?? [])].map((n) => n.textContent)).toEqual(["Calmer", "Bolder"]);
    const open = list?.querySelector<HTMLButtonElement>('button[aria-label="Open Tally (bolder)"]');
    await act(() => { open?.click(); });
    expect(opened).toEqual(["b"]);
    expect(list?.querySelector('button[aria-label="More for Tally (calmer)"]')).not.toBeNull();
    await act(() => { btn?.click(); });
    expect(root.querySelector('ul[aria-label="Other ways of Tally"]')).toBeNull();
  });
});
