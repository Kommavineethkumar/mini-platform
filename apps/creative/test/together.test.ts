// Build an app together (Labs): the pure model. What a session may keep (strictly, each at its own id), who steers next, which
// card is Up next, and how the stage sketch changes between two looks.
import { describe, expect, it } from "vitest";
import { boardOf, itemProblem, validEntry, type Entry, type Item } from "../src/model";
import {
  askOpen, benchHere, benchText, firstName, joinOrder, liveOf, logWith, newAsk, nextSteerer, phaseText, stageDiff, steeringText, TG,
  togetherLab, togetherOf, TOGETHER_LIMITS, upNextOf, type Ask, type Bench, type Live, type Log, type Wheel,
} from "../src/together";

const ana = { id: "ana", name: "Ana Ruiz" };
const kenji = { id: "kenji", name: "Kenji" };
const jun = { id: "jun", name: "Jun" };
const TURN = "abcDEF23456789xy";

const bench: Bench = { t: "tg:bench", by: ana, at: 10 };
const wheel: Wheel = { t: "tg:wheel", who: kenji, by: ana, at: 10, turns: 0 };
const ask: Ask = { t: "tg:ask", turn: TURN, card: "c1", text: "A packing list with a checkbox per item", fresh: true, by: kenji, at: 20, state: "sent" };
const live: Live = {
  t: "tg:live", phase: "writing", turn: TURN, app: "Packing list", steps: ["Lay out the list", "Add the checkboxes"], step: 0,
  doing: "Changing the heading “Packing list”", screen: [{ k: "heading", t: "Packing list" }, { k: "button", t: "Add item" }], by: ana, at: 30,
};
const log: Log = { t: "tg:log", turns: [{ turn: TURN, text: "A packing list", who: kenji, card: "c1", at: 40 }], by: ana, at: 40 };

describe("build together: what a session keeps", () => {
  it("is on only when the setting is exactly true", () => {
    expect(togetherLab({ labsTogether: true })).toBe(true);
    expect(togetherLab({ labsTogether: "true" })).toBe(false);
    expect(togetherLab(null)).toBe(false);
  });

  it("keeps each item only at the id of its kind, and those ids hold nothing else", () => {
    for (const v of [bench, wheel, ask, live, log]) {
      expect(itemProblem(v)).toBeNull();
      expect(validEntry(v.t, v)).toBeNull();
      expect(validEntry("c9", v)).not.toBeNull();
    }
    expect(validEntry(TG.bench, wheel)).not.toBeNull();
    expect(validEntry(TG.ask, { t: "card", text: "x", lane: "todo", by: ana, at: 1 })).not.toBeNull();
    expect(validEntry("tg:other", { t: "card", text: "x", lane: "todo", by: ana, at: 1 })).not.toBeNull();
    expect(itemProblem({ t: "tg:other", by: ana, at: 1 })).not.toBeNull();
  });

  it("refuses keys of its own kind's only, and values that do not fit", () => {
    expect(itemProblem({ ...bench, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...bench, app: "two\nlines" })).not.toBeNull();
    expect(itemProblem({ ...bench, app: "x".repeat(TOGETHER_LIMITS.app + 1) })).not.toBeNull();
    expect(itemProblem({ ...bench, by: { id: "ana", name: "Ana", email: "a@b" } })).not.toBeNull();
    expect(itemProblem({ ...wheel, who: { id: "" } })).not.toBeNull();
    expect(itemProblem({ ...wheel, turns: -1 })).not.toBeNull();
    expect(itemProblem({ ...ask, turn: "short" })).not.toBeNull();
    expect(itemProblem({ ...ask, state: "done" })).not.toBeNull();
    expect(itemProblem({ ...ask, text: "x".repeat(TOGETHER_LIMITS.ask + 1) })).not.toBeNull();
    expect(itemProblem({ ...ask, text: "   " })).not.toBeNull();
    expect(itemProblem({ ...ask, fresh: "yes" })).not.toBeNull();
    const { card: _c, ...noCard } = ask;
    expect(itemProblem(noCard)).toBeNull();
    expect(itemProblem({ ...log, turns: Array.from({ length: TOGETHER_LIMITS.log + 1 }, () => log.turns[0]) })).not.toBeNull();
    expect(itemProblem({ ...log, turns: [{ ...log.turns[0], text: "x".repeat(TOGETHER_LIMITS.logText + 1) }] })).not.toBeNull();
    expect(itemProblem({ ...log, turns: [{ ...log.turns[0], who: "Kenji" }] })).not.toBeNull();
  });

  it("keeps the stage only as the SDK reads Builder's state, nothing cut, dropped or added", () => {
    expect(itemProblem({ ...live, phase: "dreaming" })).not.toBeNull();
    expect(itemProblem({ ...live, steps: ["a", "b", "c", "d", "e", "f"] })).not.toBeNull();
    expect(itemProblem({ ...live, step: 9 })).not.toBeNull();
    expect(itemProblem({ ...live, doing: "x".repeat(200) })).not.toBeNull();
    expect(itemProblem({ ...live, doing: "two\nlines" })).not.toBeNull();
    expect(itemProblem({ ...live, screen: [{ k: "link", t: "Go" }] })).not.toBeNull();
    expect(itemProblem({ ...live, path: "/home" })).not.toBeNull();
    expect(itemProblem({ ...live, v: 1 })).not.toBeNull();
    expect(itemProblem({ t: "tg:live", phase: "idle", by: ana, at: 5 })).toBeNull();
    expect(itemProblem({ t: "tg:live", phase: "done", by: ana, at: 5 })).not.toBeNull();
  });

  it("writes the stage from Builder's state as the session keeps it", () => {
    const s = liveOf({ v: 1, phase: "checking", turn: TURN, app: "Packing list", steps: ["One", "Two"], step: 1, at: 77 }, ana, 99);
    expect(s).toEqual({ t: "tg:live", phase: "checking", turn: TURN, app: "Packing list", steps: ["One", "Two"], step: 1, by: ana, at: 99 });
    expect(validEntry(TG.live, s)).toBeNull();
  });

  it("reads a session's items, and the stage only when the bench person wrote it", () => {
    const rows: Entry<Item>[] = [bench, wheel, ask, live, log].map((v) => ({ id: v.t, value: v }));
    const tg = togetherOf(rows);
    expect(tg.bench).toBe(bench);
    expect(tg.live).toBe(live);
    expect(togetherOf(rows.map((r) => (r.id === TG.live ? { id: r.id, value: { ...live, by: kenji } } : r))).live).toBeNull();
    expect(togetherOf([{ id: "c1", value: bench }]).bench).toBeNull();
  });

  it("says whether the ask is still open and whether the bench is here", () => {
    expect(askOpen(ask)).toBe(true);
    expect(askOpen({ ...ask, state: "building" })).toBe(true);
    expect(askOpen({ ...ask, state: "declined" })).toBe(false);
    expect(askOpen(null)).toBe(false);
    expect(benchHere(bench, new Set(["ana"]))).toBe(true);
    expect(benchHere(bench, new Set(["kenji"]))).toBe(false);
    expect(benchHere(null, new Set(["ana"]))).toBe(false);
  });

  it("cleans a new ask's words and keeps a log of at most 24 turns", () => {
    const a = newAsk({ turn: TURN, text: "  Add   a\r\n\r\n\r\nsearch box ", fresh: false, by: kenji, at: 5 });
    expect(a).toEqual({ t: "tg:ask", turn: TURN, text: "Add a\n\nsearch box", fresh: false, by: kenji, at: 5, state: "sent" });
    let l: Log | null = null;
    for (let i = 0; i < 30; i++) l = logWith(l, { turn: `turn${String(i).padStart(6, "0")}`, text: `Turn ${i} ${"x".repeat(200)}`, who: jun, at: i }, ana, i);
    expect(l?.turns).toHaveLength(24);
    expect(l?.turns[0]?.turn).toBe("turn000006");
    expect(l?.turns[0]?.text.length).toBe(TOGETHER_LIMITS.logText);
    expect(itemProblem(l)).toBeNull();
    const again = logWith(l, { turn: "turn000029", text: "Again", who: jun, at: 99 }, ana, 99);
    expect(again.turns).toHaveLength(24);
  });
});

describe("build together: the wheel", () => {
  it("keeps the order people came in", () => {
    expect(joinOrder([], ["ana", "kenji"])).toEqual(["ana", "kenji"]);
    expect(joinOrder(["ana", "kenji"], ["jun", "ana"])).toEqual(["ana", "kenji", "jun"]);
  });

  it("goes round to the next person here, skipping those who left, the bench included", () => {
    const order = ["ana", "kenji", "jun"];
    const all = new Set(order);
    expect(nextSteerer(order, all, "ana")).toBe("kenji");
    expect(nextSteerer(order, all, "kenji")).toBe("jun");
    expect(nextSteerer(order, all, "jun")).toBe("ana");
    expect(nextSteerer(order, new Set(["ana", "jun"]), "ana")).toBe("jun");
    expect(nextSteerer(order, new Set(["ana", "kenji"]), "kenji")).toBe("ana");
  });

  it("stays with someone alone, finds someone when the steerer is gone, and reaches newcomers", () => {
    expect(nextSteerer(["ana"], new Set(["ana"]), "ana")).toBe("ana");
    expect(nextSteerer(["ana", "kenji"], new Set(["kenji"]), "ana")).toBe("kenji");
    expect(nextSteerer(["ana", "kenji"], new Set(["ana", "kenji"]), "zoe")).toBe("ana");
    expect(nextSteerer(["ana"], new Set(["ana", "lee"]), "ana")).toBe("lee");
    expect(nextSteerer(["ana"], new Set(), "ana")).toBeNull();
  });

  it("says who steers and whose Builder builds in plain words", () => {
    expect(steeringText(kenji, "ana")).toBe("Kenji is steering");
    expect(steeringText(kenji, "kenji")).toBe("You're steering");
    expect(benchText(bench, "kenji")).toBe("Builds on Ana's Builder");
    expect(benchText(bench, "ana")).toBe("Builds on your Builder");
    expect(firstName("  Ana  Ruiz ")).toBe("Ana");
  });
});

describe("build together: Up next", () => {
  const card = (id: string, lane: string, at: number) => ({ id, value: { t: "card" as const, text: `Card ${id}`, lane, by: ana, at } });
  const vote = (c: string, who: typeof ana) => ({ id: `v:${c}:${who.id}`, value: { t: "vote" as const, card: c, by: who, at: 50 } });

  it("is the most-voted card in To build, a tie going to the oldest", () => {
    const rows: Entry<Item>[] = [card("a", "todo", 3), card("b", "todo", 1), card("c", "todo", 2), card("d", "doing", 0), vote("a", kenji), vote("c", jun), vote("d", kenji), vote("d", jun)];
    expect(upNextOf(boardOf(rows, "build", "ana").lanes)?.id).toBe("c");
    expect(upNextOf(boardOf([...rows, vote("a", jun)], "build", "ana").lanes)?.id).toBe("a");
    expect(upNextOf(boardOf([card("x", "todo", 9), card("y", "todo", 4)], "build", "ana").lanes)?.id).toBe("y");
    expect(upNextOf(boardOf([card("d", "doing", 0)], "build", "ana").lanes)).toBeNull();
  });
});

describe("build together: the stage", () => {
  const h = (t: string) => ({ k: "heading" as const, t });
  const b = (t: string) => ({ k: "button" as const, t });
  const f = (t: string) => ({ k: "field" as const, t });

  it("marks every part fresh on a first look", () => {
    expect(stageDiff(undefined, [h("List"), b("Add")]).map((r) => r.state)).toEqual(["fresh", "fresh"]);
  });

  it("marks new parts fresh and keeps gone parts where they stood", () => {
    const rows = stageDiff([h("List"), f("Item"), b("Add")], [h("List"), b("Add"), b("Clear")]);
    expect(rows.map((r) => `${r.state}:${r.t}`)).toEqual(["same:List", "gone:Item", "same:Add", "fresh:Clear"]);
    const tail = stageDiff([h("List"), b("Add"), b("Old")], [h("List")]);
    expect(tail.map((r) => `${r.state}:${r.t}`)).toEqual(["same:List", "gone:Add", "gone:Old"]);
  });

  it("tells repeated labels apart", () => {
    const rows = stageDiff([b("Save")], [b("Save"), b("Save")]);
    expect(rows.map((r) => r.state)).toEqual(["same", "fresh"]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });

  it("says each phase in words", () => {
    expect(phaseText("writing", 0)).toBe("Writing");
    expect(phaseText("checking", 0)).toBe("Checking");
    expect(phaseText("done", 3)).toBe("Built · turn 3");
    expect(phaseText("stopped", 3)).toBe("Stopped. Nothing changed");
    expect(phaseText("failed", 1)).toBe("Not built. Nothing changed");
    expect(phaseText("idle", 1)).toBe("");
  });
});
