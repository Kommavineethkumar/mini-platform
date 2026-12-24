// A board and what it became, kept in step both ways (inStep.ts): how lines are found again, what counts as a change and which way it
// goes, and, over many made-up histories, that bringing everything up to date makes both sides say the same and loses nothing.
import { describe, expect, it } from "vitest";
import type { CopyLine } from "../src/copies";
import {
  alike, boardEdits, changeCount, changeSign, compare, firstPicks, goesTo, inOrder, LONG, nextBase, otherEdits, SHAPE_MAX, tidy, wordParts,
  type Change, type InStep, type Made, type OtherSide, type Picks,
} from "../src/inStep";
import type { ShapeId } from "../src/model";

const id = (s: string) => s as ShapeId;
/** `{ F: ["Ideas", [["a", "One"]]] }`: a frame, its name and its lines; "" is what stands outside. */
type Sketch = Record<string, [string, [string, string][]]>;
const board = (s: Sketch): CopyLine[] => Object.entries(s).flatMap(([f, [title, lines]]) => [
  ...(f ? [{ shape: id(`${f}:0`), frame: id(`${f}:0`), words: title }] : []), ...lines.map(([l, words]) => ({ shape: id(`${l}:1`), frame: f ? id(`${f}:0`) : null, words })),
]);
/** The other side: the first group is what stands before any heading. */
const other = (...groups: [string | null, string[]][]): OtherSide => {
  let n = 0;
  return { groups: groups.map(([title], i) => ({ key: `g${i}`, title })), lines: groups.flatMap(([, lines], i) => lines.map((words) => ({ key: `b${n++}`, group: `g${i}`, words }))) };
};
const told = (s: InStep) => s.changes.map((c) => `${c.to ?? "?"} ${c.kind} ${c.what === "place" ? "place " : ""}${c.before}>${c.after}`);
const every = (s: InStep, way: "board" | "other" = "board"): Picks => new Map(s.changes.map((c) => [c.id, c.to ? true : way] as const));

const BASE: Sketch = { "": ["", [["o", "Outside words"]]], F: ["Ideas", [["a", "Book the venue"], ["b", "Call the caterer"], ["c", "Print the badges"]]], G: ["Later", [["d", "Thank everyone"]]] };
const SAME = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer", "Print the badges"]], ["Later", ["Thank everyone"]]);
const look = (b: CopyLine[], o: OtherSide, base = board(BASE)) => compare({ base, board: b, other: o, top: null });

describe("What is different", () => {
  it("nothing, when neither side changed", () => {
    expect(look(board(BASE), SAME).changes).toEqual([]);
  });

  it("a line changed on one side goes to the other", () => {
    const b = board({ ...BASE, F: ["Ideas", [["a", "Book the big venue"], ["b", "Call the caterer"], ["c", "Print the badges"]]] });
    expect(told(look(b, SAME))).toEqual(["other changed Book the venue>Book the big venue"]);
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer on Monday", "Print the badges"]], ["Later", ["Thank everyone"]]);
    expect(told(look(board(BASE), o))).toEqual(["board changed Call the caterer>Call the caterer on Monday"]);
  });

  it("the same change made on both sides is no change", () => {
    const b = board({ ...BASE, F: ["Ideas", [["a", "Zebra"], ["b", "Call the caterer"], ["c", "Print the badges"]]] });
    const o = other([null, ["Outside words"]], ["Ideas", ["Zebra", "Call the caterer", "Print the badges"]], ["Later", ["Thank everyone"]]);
    const s = look(b, o);
    expect(s.changes).toEqual([]);
    expect(nextBase(s, new Map(), { lines: new Map(), frames: new Map() }).find((l) => l.shape === "a:1")?.words).toBe("Zebra");
  });

  it("a line changed on both sides is one row, and nothing is chosen", () => {
    const b = board({ ...BASE, F: ["Ideas", [["a", "Book the big venue"], ["b", "Call the caterer"], ["c", "Print the badges"]]] });
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the small venue", "Call the caterer", "Print the badges"]], ["Later", ["Thank everyone"]]);
    const s = look(b, o), [c] = s.changes as [Change];
    expect(told(s)).toEqual(["? both Book the big venue>Book the small venue"]);
    expect(firstPicks(s).size).toBe(0);
    expect(boardEdits(s, firstPicks(s))).toEqual([]);
    expect(otherEdits(s, firstPicks(s))).toEqual([]);
    expect(otherEdits(s, new Map([[c.id, "board"]]))).toEqual([{ do: "words", key: "b1", words: "Book the big venue" }]);
    expect(boardEdits(s, new Map([[c.id, "other"]]))).toEqual([{ do: "words", shape: "a:1", words: "Book the small venue" }]);
    // Left, it is there again next time, still asked.
    const again = compare({ base: nextBase(s, new Map(), { lines: new Map(), frames: new Map() }), board: b, other: o, top: null });
    expect(again.changes.map(changeSign)).toEqual(s.changes.map(changeSign));
  });

  it("gone is offered and never ticked, and says when the other side changed it since", () => {
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Print the badges"]], ["Later", ["Thank everyone"]]);
    const b = board({ ...BASE, F: ["Ideas", [["a", "Book the venue"], ["b", "Call the caterer"]]], G: ["Later", [["d", "Thank everyone warmly"]]] });
    const s = look(b, o);
    expect(told(s).sort()).toEqual(["board gone Call the caterer>", "other changed Thank everyone>Thank everyone warmly", "other gone Print the badges>"]);
    expect(s.changes.filter((c) => c.kind === "gone").every((c) => !c.tick)).toBe(true);
    const edited = look(board({ ...BASE, F: ["Ideas", [["a", "Book the venue"], ["b", "Ring them twice"], ["c", "Print the badges"]]] }), o).changes;
    expect(edited.find((c) => c.kind === "gone")).toMatchObject({ to: "board", before: "Ring them twice", edited: true });
  });

  it("a line under another heading moved; equal lines are paired in order", () => {
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Print the badges"]], ["Later", ["Thank everyone", "Call the caterer"]]);
    expect(told(look(board(BASE), o))).toEqual(["board moved place Ideas>Later"]);
    const twice: Sketch = { F: ["Ideas", [["a", "Yes"], ["b", "Yes"], ["c", "Yes"]]], G: ["Later", [["d", "Yes"]]] };
    const s = look(board(twice), other([null, []], ["Ideas", ["Yes", "Yes", "Yes, all of it"]], ["Later", ["Yes"]]), board(twice));
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]).toMatchObject({ kind: "changed", shape: "c:1", after: "Yes, all of it" });
  });

  it("order under one heading is each side's own", () => {
    const o = other([null, ["Outside words"]], ["Ideas", ["Print the badges", "Call the caterer", "Book the venue"]], ["Later", ["Thank everyone"]]);
    expect(look(board(BASE), o).changes).toEqual([]);
  });

  it("new lines are ticked; a long text and a table are offered without being counted, and one no sticky holds cannot be taken", () => {
    const long = "word ".repeat(LONG / 4), huge = "x".repeat(SHAPE_MAX + 1);
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer", "Print the badges", "Hire a band", long, huge]], ["Later", ["Thank everyone"]]);
    const table: OtherSide = { ...o, lines: [...o.lines, { key: "t", group: "g1", words: "| a | b |", apart: true }] };
    const s = look(board(BASE), table);
    expect(s.changes.map((c) => [c.kind, c.tick, c.quiet, c.blocked])).toEqual([["new", true, false, undefined], ["new", false, true, undefined], ["new", false, true, "long"], ["new", false, true, undefined]]);
    expect(changeCount(s)).toBe(1);
    expect(boardEdits(s, every(s)).map((e) => e.do === "add" && e.key)).toEqual(["b4", "b5", "t"]);
  });

  it("a renamed frame renames the heading and back, also when its lines changed", () => {
    expect(told(look(board({ ...BASE, F: ["Shortlist", BASE.F?.[1] ?? []] }), SAME))).toEqual(["other changed Ideas>Shortlist"]);
    const o = other([null, ["Outside words"]], ["What we picked", ["Book the venue", "Call the caterer today", "Print the badges"]], ["Later", ["Thank everyone"]]);
    expect(told(look(board(BASE), o))).toEqual(["board changed Ideas>What we picked", "board changed Call the caterer>Call the caterer today"]);
  });

  it("a new frame with lines is a heading to make; an empty one, on either side, is not a change", () => {
    const b = board({ ...BASE, H: ["Money", [["h", "Ask for a quote"]]], I: ["Empty", []] });
    const s = look(b, { ...SAME, groups: [...SAME.groups, { key: "g9", title: "Nothing yet" }] });
    expect(told(s)).toEqual(["other new >Ask for a quote"]);
    expect(otherEdits(s, every(s))).toEqual([{ do: "add", shape: "h:1", words: "Ask for a quote", to: { id: "H:0", frame: "H:0", group: null, title: "Money" }, after: null }]);
    const back = look(board(BASE), other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer", "Print the badges"]], ["Later", ["Thank everyone"]], ["Money", ["Ask for a quote"]]));
    expect(boardEdits(back, every(back))).toEqual([{ do: "add", key: "b5", words: "Ask for a quote", to: { id: "+g3", frame: null, group: "g3", title: "Money" } }]);
  });

  it("a heading taken away while its lines stay moves nothing unless it is ticked", () => {
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer", "Print the badges", "Thank everyone"]]);
    const s = look(board(BASE), o);
    expect(s.changes.filter((c) => c.kind === "moved").map((c) => [c.to, c.tick, c.quiet])).toEqual([["board", false, true]]);
    expect(firstPicks(s).size).toBe(0);
  });

  it("a frame that holds a picture is never offered to be removed", () => {
    const o = other([null, ["Outside words"]], ["Ideas", ["Book the venue", "Call the caterer", "Print the badges"]]);
    const at = (holds: number) => compare({ base: board(BASE), board: board(BASE), other: o, top: null, holds: () => holds }).changes.filter((c) => c.about === "group");
    expect(at(0)).toHaveLength(1);
    expect(at(1)).toHaveLength(0);
  });

  it("the frame itself is the other side's title", () => {
    const base = board({ F: ["Launch plan", [["a", "Book the venue"]]] });
    const s = compare({ base, board: base, other: other(["Launch plan, May", ["Book the venue"]]), top: id("F:0") });
    expect(told(s)).toEqual(["board changed Launch plan>Launch plan, May"]);
    expect(compare({ base, board: base, other: other([null, ["Book the venue"]]), top: id("F:0") }).changes).toEqual([]);
  });

  it("a new line goes after the one before it on the board", () => {
    const b = board({ ...BASE, F: ["Ideas", [["a", "Book the venue"], ["n", "Send the invites"], ["m", "Chase replies"], ["b", "Call the caterer"], ["c", "Print the badges"]]] });
    const s = look(b, SAME);
    expect(otherEdits(s, every(s)).map((e) => e.do === "add" && e.after)).toEqual([{ key: "b1" }, { shape: "n:1" }]);
  });

  it("what cannot be read as lines on either side makes no change of nothing", () => {
    expect(compare({ base: [], board: [], other: { groups: [], lines: [] }, top: null }).changes).toEqual([]);
    const empty = look(board(BASE), { groups: [{ key: "g0", title: null }], lines: [] });
    expect(empty.changes.length).toBeGreaterThan(0);
    expect(empty.changes.every((c) => c.kind === "gone" && !c.tick)).toBe(true);
  });
});

describe("Small parts", () => {
  it("pairs the longest run in order", () => {
    expect(inOrder([..."abcd"], [..."xbcy"], (a, b) => a === b)).toEqual([[1, 1], [2, 2]]);
    expect(inOrder([], [1], () => true)).toEqual([]);
  });
  it("tells an edit from another line", () => {
    expect(alike("Book venue", "Book the venue")).toBeGreaterThan(0.6);
    expect(alike("Call the bank", "Print the badges")).toBeLessThan(0.5);
    expect(alike("会場を予約する", "会場を予約した")).toBeGreaterThan(0.6);
  });
  it("says what changed in a line, whole words at a time", () => {
    expect(wordParts("Book the venue", "Book the big venue")).toEqual([{ text: "Book the ", is: "same" }, { text: "big ", is: "in" }, { text: "venue", is: "same" }]);
    const parts = wordParts("Call Ana, now", "Ring Ana now");
    expect(parts.filter((p) => p.is !== "in").map((p) => p.text).join("")).toBe("Call Ana, now");
    expect(parts.filter((p) => p.is !== "out").map((p) => p.text).join("")).toBe("Ring Ana now");
  });
});

// ------------------------------------------------------------------ made-up histories

/** A small seeded generator (mulberry32). */
function dice(seed: number) {
  let a = seed;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(l: readonly T[]): T => l[Math.floor(next() * l.length)] as T, chance: (p: number) => next() < p };
}
const WORDS = "venue band badge invoice slides coffee signs photos budget survey stage lights chairs poster printer lanyard speaker ticket agenda recap".split(" ");
type Group = { title: string | null; lines: string[] };

/** The other side as a list of groups, changed by the edits the plain way. */
function applyOther(o: OtherSide, s: InStep, picks: Picks): { side: OtherSide } {
  type L = { key: string; words: string };
  const groups = o.groups.map((g) => ({ ...g, lines: o.lines.filter((l) => l.group === g.key).map((l): L => ({ key: l.key, words: l.words })) }));
  const edits = otherEdits(s, picks);
  const groupFor = (to: { id: string; group: string | null; title: string }) => {
    let g = groups.find((x) => x.key === (to.group ?? `made:${to.id}`));
    if (!g) { g = { key: `made:${to.id}`, title: to.title, lines: [] }; groups.push(g); }
    return g;
  };
  const place = (l: L, to: { id: string; group: string | null; title: string }, after: { key: string } | { shape: ShapeId } | null) => {
    const g = groupFor(to), k = after && ("key" in after ? after.key : `s:${after.shape}`), i = k ? g.lines.findIndex((x) => x.key === k) : -1;
    g.lines.splice(i < 0 ? g.lines.length : i + 1, 0, l);
  };
  for (const e of edits) {
    if (e.do === "words") for (const g of groups) for (const l of g.lines) if (l.key === e.key) l.words = e.words;
    if (e.do === "name") { const g = groups.find((x) => x.key === e.group); if (g) g.title = e.words; }
    if (e.do === "remove") for (const g of groups) g.lines = g.lines.filter((l) => l.key !== e.key);
  }
  for (const e of edits) {
    if (e.do === "add") place({ key: `s:${e.shape}`, words: e.words }, e.to, e.after);
    if (e.do === "move") { const from = groups.find((g) => g.lines.some((l) => l.key === e.key)), l = from?.lines.find((x) => x.key === e.key); if (from && l) { from.lines = from.lines.filter((x) => x !== l); place(l, e.to, e.after); } }
  }
  for (const e of edits) if (e.do === "drop") { const i = groups.findIndex((g) => g.key === e.group); if (i >= 0 && !groups[i]?.lines.length) groups.splice(i, 1); }
  let n = 0;
  return { side: { groups: groups.map((g, i) => ({ key: `g${i}`, title: g.title })), lines: groups.flatMap((g, i) => g.lines.map((l) => ({ key: `b${n++}`, group: `g${i}`, words: l.words }))) } };
}

/** The board as lines, changed by the edits the plain way. */
function applyBoard(b: CopyLine[], s: InStep, picks: Picks, fresh: () => ShapeId): { lines: CopyLine[]; made: Made } {
  let lines = b.map((l) => ({ ...l }));
  const made = { lines: new Map<string, ShapeId>(), frames: new Map<string, ShapeId>() };
  const edits = boardEdits(s, picks);
  const frameFor = (to: { id: string; frame: ShapeId | null; title: string }): ShapeId | null => {
    if (to.id === "") return null;
    if (to.frame) return to.frame;
    let f = made.frames.get(to.id);
    if (!f) { f = fresh(); made.frames.set(to.id, f); lines.push({ shape: f, frame: f, words: to.title }); }
    return f;
  };
  for (const e of edits) {
    if (e.do === "words") for (const l of lines) if (l.shape === e.shape) l.words = e.words;
    if (e.do === "name") for (const l of lines) if (l.shape === e.frame) l.words = e.words;
    if (e.do === "remove") lines = lines.filter((l) => l.shape !== e.shape);
    if (e.do === "add") { const shape = fresh(), frame = frameFor(e.to); made.lines.set(e.key, shape); lines.push({ shape, frame, words: e.words }); }
    if (e.do === "move") { const frame = frameFor(e.to); for (const l of lines) if (l.shape === e.shape) l.frame = frame; }
  }
  for (const e of edits) if (e.do === "drop" && !lines.some((l) => l.frame === e.frame && l.shape !== e.frame)) lines = lines.filter((l) => l.shape !== e.frame);
  const order = new Map([...new Set(lines.map((l) => l.frame))].map((f, i) => [f, f === null ? -1 : i]));
  return { lines: lines.map((l, i) => ({ l, i })).sort((x, y) => (order.get(x.l.frame) ?? 0) - (order.get(y.l.frame) ?? 0) || Number(y.l.shape === y.l.frame) - Number(x.l.shape === x.l.frame) || x.i - y.i).map((x) => x.l), made };
}
/** Both sides as sets of lines under headings; empty headings aside. */
const boardSays = (b: CopyLine[]) => { const name = new Map(b.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words])); return b.filter((l) => l.shape !== l.frame).map((l) => `${l.frame ? name.get(l.frame) : ""}/${tidy(l.words)}`).sort(); };
const otherSays = (o: OtherSide) => o.lines.map((l) => `${o.groups.find((g) => g.key === l.group)?.title ?? ""}/${tidy(l.words)}`).sort();

function history(seed: number) {
  const d = dice(seed);
  let n = 0;
  const fresh = () => id(`n:${++n}`), sentence = () => Array.from({ length: 2 + d.int(4) }, () => d.pick(WORDS)).join(" ");
  const frames = Array.from({ length: d.int(4) }, () => fresh());
  const start: CopyLine[] = [];
  for (let k = d.int(4); k > 0; k--) start.push({ shape: fresh(), frame: null, words: sentence() });
  frames.forEach((f, i) => { start.push({ shape: f, frame: f, words: `${d.pick(WORDS)} ${i}` }); for (let k = d.int(6); k > 0; k--) start.push({ shape: fresh(), frame: f, words: d.chance(0.15) ? "Yes" : sentence() }); });
  const groups: Group[] = [{ title: null, lines: start.filter((l) => l.frame === null).map((l) => l.words) }, ...frames.map((f) => ({ title: start.find((l) => l.shape === f)?.words ?? "", lines: start.filter((l) => l.frame === f && l.shape !== f).map((l) => l.words) }))];
  const edit = (w: string) => { const parts = w.split(" "); if (d.chance(0.5)) parts.splice(d.int(parts.length + 1), 0, d.pick(WORDS)); else parts[d.int(parts.length)] = d.pick(WORDS); return parts.join(" "); };

  let now = start.map((l) => ({ ...l }));
  for (let k = d.int(5); k > 0; k--) {
    const lines = now.filter((l) => l.shape !== l.frame), l = lines.length ? d.pick(lines) : undefined, homes = [null, ...now.filter((x) => x.shape === x.frame).map((x) => x.shape)];
    switch (d.int(6)) {
      case 0: if (l) l.words = edit(l.words); break;
      case 1: if (l) now = now.filter((x) => x !== l); break;
      case 2: if (l) l.frame = d.pick(homes); break;
      case 3: now.push({ shape: fresh(), frame: d.pick(homes), words: sentence() }); break;
      case 4: { const f = now.filter((x) => x.shape === x.frame); if (f.length) { const x = d.pick(f); x.words = edit(x.words); } break; }
      default: { const f = fresh(); now.push({ shape: f, frame: f, words: `made ${sentence()}` }); if (d.chance(0.7)) now.push({ shape: fresh(), frame: f, words: sentence() }); }
    }
  }
  for (let k = d.int(5); k > 0; k--) {
    const full = groups.filter((g) => g.lines.length), g = full.length ? d.pick(full) : undefined, i = g ? d.int(g.lines.length) : 0;
    switch (d.int(7)) {
      case 0: if (g) g.lines[i] = edit(g.lines[i] ?? ""); break;
      case 1: g?.lines.splice(i, 1); break;
      case 2: if (g) d.pick(groups).lines.push(...g.lines.splice(i, 1)); break;
      case 3: { const to = d.pick(groups); to.lines.splice(d.int(to.lines.length + 1), 0, sentence()); break; }
      case 4: if (groups.length > 1) { const x = groups[1 + d.int(groups.length - 1)]; if (x) x.title = edit(x.title ?? ""); } break;
      case 5: groups.push({ title: `typed ${sentence()}`, lines: d.chance(0.7) ? [sentence()] : [] }); break;
      default: if (groups.length > 1) { const at = 1 + d.int(groups.length - 1), [x] = groups.splice(at, 1); if (x && d.chance(0.6)) groups[at - 1]?.lines.push(...x.lines); }
    }
  }
  const order = [null, ...now.filter((l) => l.shape === l.frame).map((l) => l.shape)];
  const b = order.flatMap((f) => [...now.filter((l) => l.shape === f), ...now.filter((l) => l.frame === f && l.shape !== f)]);
  return { d, base: start, board: b, other: other(...groups.map((g): [string | null, string[]] => [g.title, g.lines])), fresh };
}

describe("Over many made-up histories", () => {
  it("bringing everything up to date makes both sides say the same, and a second look finds nothing", () => {
    for (let seed = 1; seed <= 1500; seed++) {
      const h = history(seed), s = compare({ base: h.base, board: h.board, other: h.other, top: null }), picks = every(s, h.d.chance(0.5) ? "board" : "other");
      const b = applyBoard(h.board, s, picks, h.fresh), o = applyOther(h.other, s, picks).side;
      expect(boardSays(b.lines), `seed ${seed}`).toEqual(otherSays(o));
      const again = compare({ base: nextBase(s, picks, b.made), board: b.lines, other: o, top: null });
      expect(told(again), `seed ${seed}, the second look`).toEqual([]);
    }
  });

  it("with nothing ticked neither side changes, and the next look finds the same", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const h = history(seed), s = compare({ base: h.base, board: h.board, other: h.other, top: null });
      expect(boardEdits(s, new Map()), `seed ${seed}`).toEqual([]);
      expect(otherEdits(s, new Map()), `seed ${seed}`).toEqual([]);
      const again = compare({ base: nextBase(s, new Map(), { lines: new Map(), frames: new Map() }), board: h.board, other: h.other, top: null });
      expect(again.changes.map(changeSign).sort(), `seed ${seed}`).toEqual(s.changes.map(changeSign).sort());
    }
  });

  it("whatever is ticked, no words a person wrote are lost unless a tick said so", () => {
    for (let seed = 1; seed <= 1500; seed++) {
      const h = history(seed), s = compare({ base: h.base, board: h.board, other: h.other, top: null });
      const picks: Picks = new Map(s.changes.flatMap((c) => (h.d.chance(0.5) ? [[c.id, c.to ? true : h.d.pick(["board", "other"] as const)] as const] : [])));
      const b = applyBoard(h.board, s, picks, h.fresh), o = applyOther(h.other, s, picks).side;
      const has = new Set([...b.lines.map((l) => tidy(l.words)), ...o.lines.map((l) => tidy(l.words))]);
      // What a tick takes away: the words before a change, and those of a line that goes.
      const let_ = new Set(s.changes.flatMap((c) => { const to = goesTo(c, picks); return !to ? [] : c.kind === "both" ? [tidy(to === "board" ? c.before : c.after)] : [tidy(c.before)]; }));
      for (const w of [...h.board.filter((l) => l.shape !== l.frame).map((l) => tidy(l.words)), ...h.other.lines.map((l) => tidy(l.words))]) if (!let_.has(w)) expect(has.has(w), `seed ${seed}: "${w}"`).toBe(true);
      // And what was left is still there to be found: no left change has become the agreed state.
      const again = new Set(compare({ base: nextBase(s, picks, b.made), board: b.lines, other: o, top: null }).changes.map((c) => `${c.kind}${c.before}>${c.after}`));
      for (const c of s.changes) if (!goesTo(c, picks) && c.about === "line" && c.what === "words" && c.kind !== "new") expect(again.has(`${c.kind}${c.before}>${c.after}`), `seed ${seed}: left ${c.kind} "${c.before}"`).toBe(true);
    }
  });

  it("is quick on a long note", () => {
    const lines: CopyLine[] = Array.from({ length: 600 }, (_, i) => ({ shape: id(`s:${i}`), frame: null, words: `${WORDS[i % 20]} ${WORDS[(i * 7) % 20]} ${i}` }));
    const o = other([null, Array.from({ length: 6000 }, (_, i) => `${WORDS[(i * 3) % 20]} ${WORDS[(i * 11) % 20]} ${i} more`)]);
    const from = performance.now();
    compare({ base: lines, board: lines, other: o, top: null });
    expect(performance.now() - from).toBeLessThan(4000);
  });
});
