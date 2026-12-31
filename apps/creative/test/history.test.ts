// Undo together (Labs): undo takes back only your own change and keeps what others did after you; removed cards wait on
// a shelf that anyone can put back from.
import { describe, expect, it } from "vitest";
import {
  agoText, cancels, isShelf, joinStep, planUndo, putBackOps, sayStep, shelfId, shelfList, shelfOf, shelfTrim, SHELF_MAX,
  type Step, touchesOf, undoTogetherLab,
} from "../src/history";
import { type Item, validEntry } from "../src/model";

const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const card = (text: string, lane = "ideas", by = me): Item => ({ t: "card", text, lane, by, at: 1 }) as Item;
const vote = (c: string, by = asha): Item => ({ t: "vote", card: c, by, at: 2 }) as Item;
/** The first of a list, which the test needs to be there. */
function first<T>(xs: readonly T[]): T {
  const x = xs[0];
  if (x === undefined) throw new Error("expected at least one");
  return x;
}
const board = (rows: Record<string, Item>) => (id: string) => rows[id];

describe("the Labs switch", () => {
  it("is off unless turned on", () => {
    expect(undoTogetherLab({})).toBe(false);
    expect(undoTogetherLab(null)).toBe(false);
    expect(undoTogetherLab({ labsUndoTogether: true })).toBe(true);
  });
});

describe("planUndo", () => {
  it("takes back your edit when nobody changed it since", () => {
    const step: Step = { touches: [{ id: "c1", before: card("Hack week"), after: card("Hack month") }], at: 5 };
    const plan = planUndo(step, board({ c1: card("Hack month") }), 6);
    expect(plan.ops).toEqual([{ op: "set", id: "c1", value: card("Hack week") }]);
    expect(plan.kept).toEqual([]);
  });

  it("keeps a field someone changed after you and still takes back the rest", () => {
    const step: Step = { touches: [{ id: "c1", before: card("Hack week", "ideas"), after: card("Hack month", "later") }], at: 5 };
    // Asha rewrote the text after you moved and renamed it; only the move goes back.
    const plan = planUndo(step, board({ c1: card("Hack season", "later") }), 6);
    expect(plan.ops).toEqual([{ op: "set", id: "c1", value: card("Hack season", "ideas") }]);
    expect(plan.kept).toEqual([{ id: "c1", reason: "changed" }]);
  });

  it("leaves your new card when someone has edited it", () => {
    const step: Step = { touches: [{ id: "c1", after: card("Mine") }], at: 5 };
    const plan = planUndo(step, board({ c1: card("Mine, and Asha's") }), 6);
    expect(plan.ops).toEqual([]);
    expect(plan.kept).toEqual([{ id: "c1", reason: "changed" }]);
  });

  it("removes your new card when nobody touched it", () => {
    const step: Step = { touches: [{ id: "c1", after: card("Mine") }], at: 5 };
    expect(planUndo(step, board({ c1: card("Mine") }), 6).ops).toEqual([{ op: "del", id: "c1" }]);
  });

  it("brings back a removed card before its votes, and only what is still missing", () => {
    const step: Step = { touches: [
      { id: "v:c1:asha", before: vote("c1") },
      { id: "c1", before: card("Hack week") },
    ], at: 5 };
    const plan = planUndo(step, board({}), 6);
    expect(plan.ops.map((o) => o.id)).toEqual(["c1", "v:c1:asha"]);
    const again = planUndo(step, board({ c1: card("Hack week") }), 6);
    expect(again.ops.map((o) => o.id)).toEqual(["v:c1:asha"]);
  });

  it("does nothing to a card someone else already removed", () => {
    const step: Step = { touches: [{ id: "c1", before: card("A"), after: card("B") }], at: 5 };
    const plan = planUndo(step, board({}), 6);
    expect(plan.ops).toEqual([]);
    expect(plan.kept).toEqual([{ id: "c1", reason: "gone" }]);
  });

  it("gives a redo step that puts your change back", () => {
    const step: Step = { touches: [{ id: "c1", before: card("A"), after: card("B") }], at: 5 };
    const plan = planUndo(step, board({ c1: card("B") }), 6);
    const redo = planUndo(plan.inverse, board({ c1: card("A") }), 7);
    expect(redo.ops).toEqual([{ op: "set", id: "c1", value: card("B") }]);
  });
});

describe("steps", () => {
  it("reads touches from a change against what the board held", () => {
    const prev = new Map<string, Item>([["c1", card("A")], ["c2", card("B")]]);
    const t = touchesOf(prev, [{ id: "c1", value: card("A2") }, { id: "c3", value: card("C") }], ["c2"]);
    expect(t).toEqual([
      { id: "c1", before: card("A"), after: card("A2") },
      { id: "c3", before: undefined, after: card("C") },
      { id: "c2", before: card("B"), after: undefined },
    ].map((x) => (x.before === undefined ? { id: x.id, after: x.after } : x.after === undefined ? { id: x.id, before: x.before } : x)));
  });

  it("joins quick writes into one step and spots a rolled-back write", () => {
    const one = joinStep([], [{ id: "c1", before: card("A"), after: card("B") }], 100);
    const two = joinStep(one, [{ id: "c1", before: card("B"), after: card("C") }], 150);
    expect(two).toHaveLength(1);
    expect(first(two).touches[0]).toEqual({ id: "c1", before: card("A"), after: card("C") });
    expect(cancels(first(one), [{ id: "c1", before: card("B"), after: card("A") }])).toBe(true);
  });

  it("says what a step did in plain words", () => {
    const said = sayStep({ touches: [{ id: "c1", before: card("Hack week", "ideas"), after: card("Hack week", "later") }], at: 1 },
      (l) => (l === "later" ? "Later" : "Ideas"), () => "Hack week");
    expect(said).toMatchObject({ what: "moved to Later", card: "Hack week", kind: "move" });
  });
});

describe("the shelf", () => {
  const removal = [{ id: "c1", before: card("Hack week") }, { id: "v:c1:asha", before: vote("c1") }];

  it("keeps a removed card with its votes, and it passes the room's checks", () => {
    const s = first(shelfOf(removal, me, 50));
    expect(s.items.map((i) => i.id)).toEqual(["c1", "v:c1:asha"]);
    expect(isShelf(s)).toBe(true);
    expect(validEntry(shelfId("c1"), s)).toBeNull();
    expect(validEntry(shelfId("c2"), s)).not.toBeNull();
    expect(validEntry("c1", s)).not.toBeNull();
  });

  it("leaves out only what is too large to keep, never the votes with it", () => {
    const stroke = { c: 0, w: 0, p: "x".repeat(40_000) };
    const big = { t: "detail", card: "c1", part: "notes", text: "x".repeat(40_000), by: me, at: 3 } as unknown as Item;
    const s = first(shelfOf([{ id: "ink:c1:me", before: { t: "ink", card: "c1", by: me, at: 3, strokes: [stroke] } as unknown as Item }, { id: "dt:c1:notes", before: big }, ...removal], me, 50));
    expect(s.items.map((i) => i.id)).toEqual(["c1", "v:c1:asha"]);
    expect(isShelf(s)).toBe(true);
  });

  it("refuses a shelf that smuggles another card's items", () => {
    const s = first(shelfOf(removal, me, 50));
    expect(isShelf({ ...s, items: [...s.items, { id: "v:c9:asha", value: vote("c9") }] })).toBe(false);
    expect(isShelf({ ...s, items: [{ id: "c9", value: card("x") }] })).toBe(false);
  });

  it("lists cards still gone, newest first, and puts one back with its votes", () => {
    const a = first(shelfOf(removal, me, 50));
    const b = first(shelfOf([{ id: "c2", before: card("Book club") }], asha, 90));
    const rows = [{ id: shelfId("c1"), value: a as Item }, { id: shelfId("c2"), value: b as Item }];
    expect(shelfList(rows, () => false).map((s) => s.card)).toEqual(["c2", "c1"]);
    expect(shelfList(rows, (id) => id === "c2").map((s) => s.card)).toEqual(["c1"]);
    expect(putBackOps(a, board({}))).toEqual([
      { op: "set", id: "c1", value: card("Hack week") }, { op: "set", id: "v:c1:asha", value: vote("c1") }, { op: "del", id: shelfId("c1") },
    ]);
  });

  it("keeps at most the newest cards and drops copies of cards that came back", () => {
    const rows = Array.from({ length: SHELF_MAX }, (_, i) => ({ id: shelfId(`c${i}`), value: first(shelfOf([{ id: `c${i}`, before: card(`n${i}`) }], me, i)) as Item }));
    const adding = shelfOf([{ id: "new", before: card("new") }], me, 999);
    const ops = shelfTrim(rows, adding, (id) => id === "c5");
    expect(ops).toContainEqual({ op: "del", id: shelfId("c5") });
    expect(ops).toHaveLength(1);
    // With nothing back, the oldest goes to make room.
    expect(shelfTrim(rows, adding, () => false)).toEqual([{ op: "del", id: shelfId("c0") }]);
  });

  it("says how long ago in a few words", () => {
    expect(agoText(0, 10_000)).toBe("just now");
    expect(agoText(0, 4 * 60_000)).toBe("4 min ago");
  });
});
