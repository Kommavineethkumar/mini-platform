import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { emptyTabs, groupTail, sections, splitPrivate, tabsReducer as r, topOpens, groupOpens, type TabAction } from "./core/tabs";
import { DEFAULT_SETTINGS, KV, type TabsState } from "./core/types";
import { readSettings } from "./state";
import { asHostRead } from "./test-support/hostJson";

type Open = Extract<TabAction, { type: "open" }>;
const open = (id: string, extra: Partial<Open> = {}): Open => ({ type: "open", id, url: `https://${id}.example/`, now: 1, ...extra });
const order = (s: TabsState) => s.tabs.map((t) => t.id);
const build = (...actions: TabAction[]) => actions.reduce(r, emptyTabs());

describe("reducer: a top open", () => {
  it("goes before the first unpinned tab and becomes active", () => {
    const s = r(build(open("p", { pinned: true }), open("a"), open("b")), open("n", { top: true }));
    expect(order(s)).toEqual(["p", "n", "a", "b"]);
    expect(s.activeId).toBe("n");
  });

  it("goes first with no pinned tabs, last with only pinned tabs, and an open without top still appends", () => {
    expect(order(r(build(open("a"), open("b")), open("n", { top: true })))).toEqual(["n", "a", "b"]);
    expect(order(r(build(open("p", { pinned: true })), open("n", { top: true })))).toEqual(["p", "n"]);
    expect(order(r(build(open("p", { pinned: true }), open("a")), open("n")))).toEqual(["p", "a", "n"]);
  });

  it("loses to after: the tab lands beside its source and inherits the group", () => {
    const base = build(open("a", { group: "g" }), open("b"), open("c"));
    const s = r(base, open("n", { top: true, after: "a" }));
    expect(order(s)).toEqual(["a", "n", "b", "c"]);
    expect(s.tabs[1]?.group).toBe("g");
  });

  it.each([["agent", { agent: true }], ["private", { private: true }], ["peek", { peek: true as const }]])("never moves this kind of tab to the top: %s", (_name, extra) => {
    const s = r(build(open("p", { pinned: true }), open("a")), open("n", { top: true, ...extra }));
    expect(order(s)).toEqual(["p", "a", "n"]);
  });

  it("keeps a pinned top open where a pinned open goes today", () => {
    const base = build(open("p", { pinned: true }), open("a"));
    expect(order(r(base, open("q", { top: true, pinned: true })))).toEqual(order(r(base, open("q", { pinned: true }))));
  });

  it("keeps the order of the loose and private lists", () => {
    const s = build(open("p", { pinned: true }), open("a"), open("x", { private: true }), open("b"), open("n", { top: true }));
    expect(sections(s).pinned.map((t) => t.id)).toEqual(["p"]);
    expect(sections(s).loose.map((t) => t.id)).toEqual(["n", "a", "b"]);
    expect(sections(s).priv.map((t) => t.id)).toEqual(["x"]);
    expect(splitPrivate(s).shared.tabs.map((t) => t.id)).toEqual(["p", "n", "a", "b"]);
  });
});

describe("topOpens", () => {
  it("returns the same array when off, and adds no flag", () => {
    const given = [open("a"), open("b")];
    expect(topOpens(given, false)).toBe(given);
    expect(given.some((a) => a.type === "open" && a.top)).toBe(false);
  });

  it("flags a plain open when on, without changing the action it was given", () => {
    const plain = open("a");
    const out = topOpens([plain], true);
    expect(out[0]).toMatchObject({ id: "a", top: true });
    expect(plain.top).toBeUndefined();
  });

  it("returns the same array when nothing qualifies, even when on", () => {
    const given: TabAction[] = [{ type: "activate", id: "a", now: 1 }, open("b", { after: "a" })];
    expect(topOpens(given, true)).toBe(given);
  });

  it.each([
    ["after", { after: "a" }],
    ["a group", { group: "g" }],
    ["no group (a restored tab)", { group: null }],
    ["pinned", { pinned: true }],
    ["peek", { peek: true as const }],
    ["agent", { agent: true }],
    ["private", { private: true }],
  ])("leaves an open with %s alone", (_name, extra) => {
    const given: TabAction[] = [open("n", extra)];
    expect(topOpens(given, true)).toBe(given);
  });

  it("leaves other actions untouched while flagging the plain open beside them", () => {
    const close: TabAction = { type: "close", id: "x" };
    const out = topOpens([close, open("n")], true);
    expect(out[0]).toBe(close);
    expect(out[1]).toMatchObject({ top: true });
  });
});

describe("the setting", () => {
  it("is off unless stored as true", () => {
    expect(DEFAULT_SETTINGS.newTabsOnTop).toBe(false);
    expect(readSettings(undefined).newTabsOnTop).toBe(false);
    expect(readSettings({ newTabsOnTop: "yes" }).newTabsOnTop).toBe(false);
    expect(readSettings({ newTabsOnTop: 1 }).newTabsOnTop).toBe(false);
    expect(readSettings({ newTabsOnTop: true }).newTabsOnTop).toBe(true);
  });

  it("has a manifest row whose default matches the code and whose words show no key", () => {
    const row = (manifest as { settings: { key: string; type: string; title: string; description?: string; default?: unknown }[] }).settings.find((s) => s.key === "newTabsOnTop");
    expect(row?.type).toBe("boolean");
    expect(row?.default).toBe(DEFAULT_SETTINGS.newTabsOnTop);
    expect(`${row?.title} ${row?.description}`).not.toMatch(/newTabsOnTop|\btop:|[a-z][A-Z]/);
  });
});

// The real dispatch(): these fail if the one line that reads the setting is removed.
const storage = new Map<string, unknown>();
let beforeWrite: ((view: string, key: string) => Promise<void>) | undefined;
type Value = { present: false } | { present: true; value: unknown };
const serialize = (value: unknown) => JSON.stringify(asHostRead(value));

async function frame(view: string, on: boolean | undefined, more: Record<string, unknown> = {}) {
  vi.resetModules();
  vi.doMock("./mini", () => ({
    viewInstance: () => view,
    viewParams: () => ({}),
    standalone: false,
    ready: async () => ({ settings: { ...(on === undefined ? {} : { newTabsOnTop: on }), ...more } }),
    mini: {
      app: { id: "dev.mini.browser" },
      context: { workspace: "desk" },
      on: () => () => {},
      kv: {
        get: async (key: string) => asHostRead(structuredClone(storage.get(key))),
        set: async (key: string, value: unknown) => { storage.set(key, structuredClone(value)); },
      },
      cap: async (_cap: string, _op: string, { key, expected, replacement }: { key: string; expected: Value; replacement: Value }) => {
        await beforeWrite?.(view, key);
        if (serialize(storage.get(key)) !== serialize(expected.present ? expected.value : undefined)) return { swapped: false };
        if (replacement.present) storage.set(key, structuredClone(replacement.value));
        else storage.delete(key);
        return { swapped: true };
      },
    },
  }));
  const state = await import("./state");
  await state.boot({ wipePrivate: false });
  return state;
}

type View = Awaited<ReturnType<typeof frame>>;
const send = (view: View, id: string, extra: Partial<Open> = {}) => view.dispatch(open(id, { now: Date.now(), ...extra }));
const live = (view: View) => view.tabs.value.tabs.map((t) => t.id);
const stored = () => (storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id);

beforeEach(() => { storage.clear(); beforeWrite = undefined; });
afterEach(() => { vi.doUnmock("./mini"); vi.restoreAllMocks(); });

describe("dispatch with the setting", () => {
  it("on: plain opens go newest-first under the pinned tabs, in memory and in storage", async () => {
    const v = await frame("a", true);
    await send(v, "p", { pinned: true });
    await send(v, "one");
    await send(v, "two");
    expect(live(v)).toEqual(["p", "two", "one"]);
    expect(stored()).toEqual(["p", "two", "one"]);
  });

  it("on: a plain open with no options, as the agent's open tool sends it, goes to the top", async () => {
    const v = await frame("a", true);
    await send(v, "old");
    await v.dispatch({ type: "open", id: "agent-asked", url: "https://x.example/", now: 5 });
    expect(live(v)).toEqual(["agent-asked", "old"]);
  });

  it.each([undefined, false])("unset or off (%s): the same opens append in order", async (on) => {
    const v = await frame("a", on);
    await send(v, "p", { pinned: true });
    await send(v, "one");
    await send(v, "two");
    expect(live(v)).toEqual(["p", "one", "two"]);
    expect(stored()).toEqual(["p", "one", "two"]);
  });

  it("on: an open with after stays beside its source, and an open with an explicit group is not moved", async () => {
    const v = await frame("a", true);
    await send(v, "one");
    await send(v, "two");
    await send(v, "three");
    expect(live(v)).toEqual(["three", "two", "one"]);
    await send(v, "link", { after: "one" });
    await send(v, "restored", { group: null });
    expect(live(v)).toEqual(["three", "two", "one", "link", "restored"]);
    expect(stored()).toEqual(live(v));
  });

  it("on: replayed on a changed base after a storage conflict, it sits under the pinned tabs once", async () => {
    const source = await frame("source", true);
    await send(source, "a");
    const other = await frame("other", undefined);
    await other.refreshTabs();
    beforeWrite = async (view, key) => {
      if (view !== "source" || key !== KV.tabs) return;
      beforeWrite = undefined;
      await send(other, "later");
      await other.dispatch({ type: "pin", id: "a", pinned: true });
    };
    await send(source, "n");
    expect(live(source).filter((id) => id === "n")).toHaveLength(1);
    expect(stored().filter((id) => id === "n")).toHaveLength(1);
    expect(stored().slice(0, 3)).toEqual(["a", "n", "later"]);
    await source.refreshTabs();
    expect(live(source)).toEqual(stored());
  });
});

// "Open new tabs in the current group" through the real dispatch(): it runs before "at the top", so the group wins.
describe("dispatch with Open new tabs in the current group", () => {
  const grouped = async (onTop: boolean, inGroup: boolean) => {
    const v = await frame("a", onTop, { newTabsInGroup: inGroup });
    await send(v, "x");
    await send(v, "g1");
    await v.dispatch({ type: "createGroup", id: "g", name: "Trip", tabId: "g1" });
    await send(v, "g2", { after: "g1" });
    await send(v, "y", { after: "g2" });
    await v.dispatch({ type: "setGroup", id: "y", group: null });
    await v.dispatch({ type: "activate", id: "g1", now: Date.now() });
    return v;
  };
  const groupOf = (v: View, id: string) => v.tabs.value.tabs.find((t) => t.id === id)?.group;

  it("on: a plain open lands after the group's last tab and joins it, even with new tabs at the top", async () => {
    const v = await grouped(true, true);
    const before = live(v);
    await send(v, "n");
    const at = before.indexOf("g2") + 1;
    expect(live(v)).toEqual([...before.slice(0, at), "n", ...before.slice(at)]);
    expect(groupOf(v, "n")).toBe("g");
    expect(stored()).toEqual(live(v));
  });

  it("off: the same open follows new tabs at the top and joins no group", async () => {
    const v = await grouped(true, false);
    await send(v, "n");
    expect(live(v)[0]).toBe("n");
    expect(groupOf(v, "n")).toBeNull();
  });
});


// The place a "new tab in this group" opens: the same tail "Open new tabs in the current group" uses.
describe("groupTail", () => {
  const withGroup = (...extra: TabAction[]) =>
    build(open("x"), open("g1"), { type: "createGroup", id: "g", name: "Trip", tabId: "g1" } as TabAction, open("g2", { after: "g1", group: "g" }), ...extra);

  it("is the group's last tab, wherever the group's tabs sit", () => {
    const s = withGroup(open("y", { after: "x" }));
    expect(groupTail(s, "g")?.id).toBe("g2");
  });
  it("is nothing for a group that is not there, or for a group whose last tab is private", () => {
    expect(groupTail(withGroup(), "missing")).toBeUndefined();
    const priv = withGroup(open("p", { after: "g2", group: "g", private: true }));
    expect(groupTail(priv, "g")).toBeUndefined();
  });
  it("keeps groupOpens placing a plain open after it", () => {
    const s = withGroup({ type: "activate", id: "g1", now: 2 } as TabAction);
    const placed = groupOpens([open("n")], true, s);
    expect(placed[0]).toMatchObject({ after: "g2" });
  });
});
