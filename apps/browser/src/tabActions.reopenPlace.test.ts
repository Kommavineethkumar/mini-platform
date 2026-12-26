// Undo of a close and "Reopen closed tab" put a tab back where it was in the list, not at the end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { closeTab, closeUnpinnedTabs, openTab, reopenClosed, reopenClosedTab, undoCloseTab } from "./tabActions";
import { closedEntry, readClosed, tabsBefore } from "./core/closed";
import { KV } from "./core/types";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
});
afterEach(() => vi.restoreAllMocks());

const names = () => tabs.peek().tabs.map((t) => new URL(t.url).hostname.split(".")[0]).join(" ");
const make = async (list: string) => {
  const ids: Record<string, string> = {};
  for (const n of list.split(" ")) ids[n] = await openTab(`https://${n}.example/`);
  return ids as Record<"a" | "b" | "c" | "d" | "e", string>;
};

describe("a reopened tab's place", () => {
  it("is where it was: first, middle and last", async () => {
    const t = await make("a b c");
    for (const id of [t.a, t.b, t.c]) {
      await closeTab(id);
      expect(await undoCloseTab(id)).toBe(id);
      expect(names()).toBe("a b c");
      expect(tabs.peek().activeId).toBe(id);
    }
  });

  it("holds for several closes brought back newest first", async () => {
    const t = await make("a b c d e");
    for (const id of [t.b, t.d, t.c, t.a]) await closeTab(id);
    expect(names()).toBe("e");
    for (let i = 0; i < 4; i++) await reopenClosedTab();
    expect(names()).toBe("a b c d e");
  });

  it("holds when only the older close is undone, and the newer one after it", async () => {
    const t = await make("a b c d e");
    await closeTab(t.b);
    await closeTab(t.c);
    await undoCloseTab(t.b);
    expect(names()).toBe("a b d e");
    await undoCloseTab(t.c);
    expect(names()).toBe("a b c d e");
  });

  it("holds for every order of closing and undoing neighbours", async () => {
    const orders = (list: string[]): string[][] => list.length < 2 ? [list] : list.flatMap((x) => orders(list.filter((y) => y !== x)).map((rest) => [x, ...rest]));
    const t = await make("a b c d e");
    for (const closes of orders([t.b, t.c, t.d])) for (const undos of orders([t.b, t.c, t.d])) {
      for (const id of closes) await closeTab(id);
      for (const id of undos) await undoCloseTab(id);
      expect(names()).toBe("a b c d e");
    }
  });

  it("holds for a whole batch undone at once, whatever order its tabs were last used in", async () => {
    const t = await make("a b c d e");
    const { closed } = await closeUnpinnedTabs([t.d, t.b, t.c]);
    expect(names()).toBe("a e");
    await reopenClosed(closed);
    expect(names()).toBe("a b c d e");
  });

  it("puts a tab opened meanwhile after it, and follows a neighbour that moved", async () => {
    const t = await make("a b c");
    await closeTab(t.b);
    await openTab("https://new.example/", { after: t.a });
    await undoCloseTab(t.b);
    expect(names()).toBe("a b new c");
  });

  it("does not take a loose tab into the group of the tab before it, and keeps a grouped tab in its group", async () => {
    const t = await make("a b c");
    await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: t.a });
    await closeTab(t.b);
    await undoCloseTab(t.b);
    expect(names()).toBe("a b c");
    expect(tabs.peek().tabs.map((x) => x.group ?? null)).toEqual(["g1", null, null]);
    await closeTab(t.a);
    await undoCloseTab(t.a);
    expect(names()).toBe("a b c");
    expect(tabs.peek().tabs.map((x) => x.group ?? null)).toEqual(["g1", null, null]);
  });

  it("keeps a pinned tab among the pinned ones and a loose tab under them", async () => {
    const t = await make("a b c d");
    await dispatch({ type: "pin", id: t.a, pinned: true }, { type: "pin", id: t.b, pinned: true });
    await closeTab(t.a);
    await undoCloseTab(t.a);
    expect(names()).toBe("a b c d");
    await closeTab(t.c);
    await dispatch({ type: "pin", id: t.b, pinned: false }, { type: "pin", id: t.d, pinned: true });
    await undoCloseTab(t.c);
    expect(names()).toBe("a d b c");
  });

  it("comes back last, as before, from a record that kept no place", async () => {
    const t = await make("a b c");
    await closeTab(t.a);
    const stored = await browser.mini.kv.get<Record<string, unknown>[]>(KV.closed);
    await browser.mini.kv.set(KV.closed, stored?.map(({ before: _before, ...rest }) => rest));
    await undoCloseTab(t.a);
    expect(names()).toBe("b c a");
  });
});

describe("the kept place", () => {
  const tab = (id: string, extra: object = {}) => ({ id, private: false, ...extra });

  it("lists the tabs before it, nearest first, without private or Peek tabs, and at most 20", () => {
    expect(tabsBefore([tab("a"), tab("p", { private: true }), tab("k", { peek: true }), tab("b"), tab("c"), tab("d")], "c")).toEqual(["b", "a"]);
    expect(tabsBefore([tab("a")], "a")).toEqual([]);
    expect(tabsBefore([tab("a")], "gone")).toBeUndefined();
    const many = Array.from({ length: 40 }, (_, i) => tab(`t${i}`));
    expect(tabsBefore(many, "t39")).toEqual(Array.from({ length: 20 }, (_, i) => `t${38 - i}`));
  });

  it("survives storage, and anything that is not a list of tab ids is dropped", () => {
    const e = closedEntry({ id: "b", url: "https://b.example/", title: "B", private: false, agent: false, pinned: false }, [], undefined, 5, ["a"]);
    expect(readClosed(JSON.parse(JSON.stringify([e])))[0]?.before).toEqual(["a"]);
    for (const before of ["a", [1], ["no good"], Array.from({ length: 21 }, (_, i) => `t${i}`)]) {
      const [read] = readClosed([{ ...e, before }]);
      expect(read?.tabId).toBe("b");
      expect(read?.before).toBeUndefined();
    }
  });
});
