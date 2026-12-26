// The directions of a chat as data: the tree, the names, the versions at a split, taking one out and putting it back, the
// history a trimmed one gets again, files changed elsewhere, and the layout and moves of the chat map.
import { describe, expect, it } from "vitest";
import { branchBlocked, branchForRegenerate, branchFromItem, historyFromThread, putBackBranch, removeBranch, renameBranch, switchBranch } from "../src/core/branch";
import type { Conversation, ConvItem, ModelMessage } from "../src/core/types";
import { directionName, directionNames, directionTo, endBranches, filesElsewhere, shortWords, threadTree, turnBranches } from "../src/ui/run/branches";
import { bringTo, firstView, fitView, inSight, layoutMap, moveFrom, zoomAt } from "../src/ui/map/model";

const say = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const answer = (id: string, runId = `r-${id}`): ConvItem => ({ kind: "run", id, runId, at: 1 });
const turn = (n: number, text = `Question ${n}`) => [say(`m${n}`, text), answer(`a${n}`)];
const historyOf = (items: ConvItem[]): ModelMessage[] => items.map((it) => (it.kind === "user" ? { role: "user", content: it.text } : { role: "assistant", content: `Reply ${it.id}` }));
const chat = (turns = 2): Conversation => {
  const items = Array.from({ length: turns }, (_, i) => turn(i + 1)).flat();
  return { id: "c", title: "Trip", createdAt: 1, updatedAt: 1, items, history: historyOf(items) } as Conversation;
};
let n = 0;
const at = (now: number) => ({ now, newId: (p: string) => `${p}${++n}` });
const add = (c: Conversation, ...items: ConvItem[]) => { c.items.push(...items); c.history.push(...historyOf(items)); };
/** Trip: after the first answer, two ways on; open is the second. */
const split = () => {
  const c = chat();
  const r = branchFromItem(c, "a1", at(10));
  if (!r.ok) throw new Error(r.reason);
  add(c, say("x1", "Go by **train** instead"), answer("xa1"));
  return { c, other: r.branch.id };
};

describe("versions and names", () => {
  it("offers the ways on from an answer at the message each one starts with, and where a new one has nothing yet", () => {
    const c = chat();
    branchFromItem(c, "a1", at(10));
    expect(endBranches(c)).toMatchObject({ index: 1, items: ["m2", undefined] });
    expect(directionName(c, c.activeBranchId!)).toBe("New direction");
    add(c, say("x1", "Go by train"));
    expect(endBranches(c)).toBeUndefined();
    expect(turnBranches(c, "x1")).toMatchObject({ index: 1, items: ["m2", "x1"] });
    expect(turnBranches(c, "m1")).toBeUndefined();
  });

  it("lists every version of a message changed twice, also when the second change was made from the first", () => {
    const c = chat();
    branchFromItem(c, "m2", at(10));
    add(c, say("m2b", "Second"), answer("b2"));
    branchFromItem(c, "m2b", at(20));
    add(c, say("m2c", "Third"));
    expect(turnBranches(c, "m2c")).toMatchObject({ index: 2, items: ["m2", "m2b", "m2c"] });
  });

  it("names a direction by the first words of its own, an answer asked again by its number, and keeps the person's name", () => {
    const { c, other } = split();
    expect(directionNames(c).get("main")).toBe("Question 2");
    expect(directionName(c, other)).toBe("Go by train instead");
    renameBranch(c, other, "  Train ");
    expect(directionName(c, other)).toBe("Train");
    renameBranch(c, other, " ");
    expect(directionName(c, other)).toBe("Go by train instead");
    const again = chat();
    branchForRegenerate(again, "m2", at(10));
    add(again, say("m2b", "Question 2"), answer("a2b"));
    expect([...directionNames(again).entries()].filter(([k]) => k).map(([, v]) => v)).toEqual(["Question 2 · answer 1", "Question 2 · answer 2"]);
    expect(shortWords("# Plan the **whole** journey from Mumbai to Goa by road")).toBe("Plan the whole journey from…");
  });
});

describe("why one cannot start, and taking one out", () => {
  it("says busy, unknown, summarised or full, and never for a place that works", () => {
    expect(branchBlocked(chat(), "a1")).toBeUndefined();
    expect(branchBlocked(chat(), "m1")).toBeUndefined();
    expect(branchBlocked({ ...chat(), lastStatus: "running" }, "a1")).toBe("busy");
    expect(branchBlocked(chat(), "zz")).toBe("not_found");
    const c = chat(3);
    c.history = c.history.slice(4);
    expect([branchBlocked(c, "m1"), branchBlocked(c, "a1"), branchBlocked(c, "a2"), branchBlocked(c, "a3")]).toEqual(["compacted", "compacted", undefined, undefined]);
  });

  it("removes the open one by opening where it came from, and puts everything back", () => {
    const { c, other } = split();
    branchFromItem(c, "xa1", at(20));
    const child = c.activeBranchId!;
    add(c, say("y1", "And back by boat"));
    switchBranch(c, other, 25);
    const before = structuredClone(c);
    const r = removeBranch(c, other, 30);
    if (!r.ok) throw new Error(r.reason);
    expect(c.activeBranchId).toBe("main");
    expect(c.branches!.find((b) => b.id === child)?.parentBranchId).toBe("main");
    // What the other one shared with it is still there.
    expect(threadTree(c).byItem.has("xa1")).toBe(true);
    expect(putBackBranch(c, r.removed, 40)).toBe(true);
    expect(c.activeBranchId).toBe(other);
    expect(c.items).toEqual(before.items);
    expect(c.history).toEqual(before.history);
    expect(c.branches!.map((b) => [b.id, b.parentBranchId])).toEqual(before.branches!.map((b) => [b.id, b.parentBranchId]));
  });

  it("refuses the last one and a chat that is working", () => {
    const { c, other } = split();
    expect(removeBranch({ ...c, lastStatus: "running" }, other)).toEqual({ ok: false, reason: "busy" });
    expect(removeBranch(c, other).ok).toBe(true);
    expect(removeBranch(c, "main")).toEqual({ ok: false, reason: "last" });
  });

  it("makes the history of a trimmed direction again from what was said", () => {
    expect(historyFromThread([say("a", "Hi"), answer("b", "r1"), say("c", "More"), answer("d", "gone"), say("e", "Still there?")], (id) => (id === "r1" ? "Hello" : undefined)))
      .toEqual([{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }, { role: "user", content: "More\n\nStill there?" }]);
  });
});

describe("files changed in another direction", () => {
  const cp = (runId: string, more: object = {}) => ({ id: `cp-${runId}`, runId, label: "", itemCount: 0, historyLength: 0, createdAt: 1, files: [{ action: "notes.update.v1", app: "notes", id: "n1", title: "Packing", existed: true, at: 1 }], ...more }) as never;
  it("are told, but not ones of the shared part, undone ones, or ones Go back put back", () => {
    const { c } = split();
    c.checkpoints = [cp("r-a1"), cp("r-a2")];
    expect(filesElsewhere(c)).toEqual([{ branch: "main", itemId: "a2", files: 1 }]);
    c.checkpoints = [cp("r-a2", { undone: { at: 2, files: ["notes/n1"] } })];
    expect(filesElsewhere(c)).toEqual([]);
    const back = chat();
    back.checkpoints = [cp("r-a2")];
    branchFromItem(back, "m2", { ...at(10), label: "After going back" });
    add(back, say("z", "Again"));
    expect(filesElsewhere(back)).toEqual([]);
  });
});

describe("the map", () => {
  it("puts the first way on under its answer and the next beside it, with the open thread marked to where it stops", () => {
    const { c } = split();
    const m = layoutMap(threadTree(c));
    const place = Object.fromEntries(m.nodes.map((x) => [x.id, [x.row, x.col, x.onPath]]));
    expect(place).toEqual({ m1: [0, 0, true], a1: [1, 0, true], m2: [2, 0, false], a2: [3, 0, false], x1: [2, 1, true], xa1: [3, 1, true] });
    expect(m.here?.id).toBe("xa1");
    const here = m.byId.get("x1")!;
    expect(moveFrom(m, here, "left").id).toBe("m2");
    expect(moveFrom(m, here, "up").id).toBe("a1");
    expect(moveFrom(m, m.byId.get("a1")!, "down").id).toBe("x1");
    expect(moveFrom(m, m.byId.get("m2")!, "right").id).toBe("x1");
    expect(moveFrom(m, here, "start").id).toBe("m1");
  });

  it("gives a direction with nothing in it a card of its own, and opens the right one for a card", () => {
    const c = chat();
    branchFromItem(c, "a1", at(10));
    const tree = threadTree(c), m = layoutMap(tree);
    expect(m.here).toMatchObject({ kind: "open", row: 2, col: 1 });
    expect(directionTo(tree, tree.byItem.get("a2")!)).toBe("main");
    expect(directionTo(tree, tree.byItem.get("a1")!)).toBe(c.activeBranchId);
  });

  it("folds long straight stretches of a long chat, except what must stay in sight", () => {
    const c = chat(20);
    const tree = threadTree(c);
    const m = layoutMap(tree);
    expect(m.nodes.map((x) => x.kind)).toEqual(["item", "fold", "item"]);
    expect(m.nodes[1]!.hidden).toHaveLength(38);
    expect(layoutMap(tree, { show: new Set(["m10"]) }).nodes.map((x) => x.id)).toEqual(["m1", "fold:a1", "m10", "fold:a10", "a20"]);
    expect(layoutMap(tree, { open: new Set(["fold:a1"]) }).nodes).toHaveLength(40);
    expect(layoutMap(tree, { openAll: true }).folds).toBe(1);
  });

  it("lays out and draws a chat of two thousand messages quickly, only what is in sight", () => {
    const c = chat(1000);
    for (let i = 0; i < 20; i++) { switchBranch(c, "main", 100 + i); branchFromItem(c, `a${i * 40 + 10}`, at(200 + i)); add(c, say(`w${i}`, `Way ${i}`), answer(`wa${i}`)); }
    const t0 = performance.now();
    const m = layoutMap(threadTree(c), { openAll: true });
    directionNames(c);
    expect(performance.now() - t0).toBeLessThan(400);
    expect(m.nodes).toHaveLength(2040);
    expect(inSight(m, firstView(m, 900, 600), 900, 600).length).toBeLessThan(60);
  });

  it("zooms around a point, fits, and moves only as far as it must", () => {
    const { c } = split();
    const m = layoutMap(threadTree(c));
    const v = zoomAt({ x: 10, y: 20, k: 1 }, 2, 110, 120);
    expect(v.k).toBe(1.6);
    expect((110 - v.x) / v.k).toBeCloseTo(100);
    expect(fitView(m, 4000, 4000).k).toBe(1);
    const still = { x: 0, y: 0, k: 1 };
    expect(bringTo(still, m.nodes[0]!, 900, 600)).toBe(still);
    expect(bringTo({ x: -500, y: 0, k: 1 }, m.nodes[0]!, 900, 600).x).toBe(-24);
  });
});
