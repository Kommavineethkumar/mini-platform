// @vitest-environment happy-dom
// Notes from a list (Labs, listNotes.ts and useListNotes.ts): the switch, reading a pasted list or spreadsheet cells
// into groups, laying the notes out on a real layout, the words, copying notes back out as a list that pastes back the
// same, and the board's paste: only with the switch on, and never for Mermaid, an outline, a field or a view-only board.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyListWords, gridCols, groupFill, headingOf, LIST_GAP, LIST_NOTE, LIST_NOTES_MAX, listNotesLab, listNotesOps,
  listNotesWords, listText, mapAsNotesOps, noteWords, readList, type ListRead,
} from "../src/listNotes";
import { outlineOps } from "../src/mindOps";
import type { BoxShape, Doc, DocOp, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { type ListNotesHost, takenElsewhere, useListNotes } from "../src/useListNotes";

const id = (s: string) => s as ShapeId;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const counter = () => { let n = 0; return () => id(`n:${++n}`); };
const counter2 = () => { let n = 0; return () => id(`m:${++n}`); };
const empty = () => new Layout(new Map() as Doc);
const created = (ops: readonly DocOp[]): Map<ShapeId, BoxShape> =>
  new Map(ops.map((o) => { if (o.op !== "create") throw new Error("not a create"); return [o.id, o.shape as BoxShape]; }));
const placeOn = (read: ListRead, base: Layout = empty(), anchor = { x: 0, y: 0 }) => {
  const placed = listNotesOps(read, { doc: base.doc, tree: base.tree, parent: "root", anchor, nextId: counter(), base: "progress" });
  const doc = new Map<ShapeId, Shape>(base.doc);
  for (const [k, s] of created(placed.ops)) doc.set(k, s);
  return { placed, layout: new Layout(doc as Doc) };
};

describe("Notes from a list: reading", () => {
  it("is on only for an explicit true", () => {
    expect(listNotesLab({ labsListNotes: true })).toBe(true);
    expect(listNotesLab({ labsListNotes: 1 })).toBe(false);
    expect(listNotesLab(null)).toBe(false);
  });

  it("drops list marks and extra spaces from a line", () => {
    expect(noteWords("  - [ ] Book   the room ")).toBe("Book the room");
    expect(noteWords("12) Ship it")).toBe("Ship it");
    expect(noteWords("• Café")).toBe("Café");
    expect(noteWords("2026 plans")).toBe("2026 plans");
  });

  it("takes a heading from a colon or a Markdown heading, not from a sentence", () => {
    expect(headingOf("Went well:")).toBe("Went well");
    expect(headingOf("## Next steps")).toBe("Next steps");
    expect(headingOf("We should ship")).toBeNull();
    expect(headingOf(":")).toBeNull();
  });

  it("makes one group from one run of lines", () => {
    const r = must(readList("Ship the beta\nWrite the notes\r\nTell the team\n"));
    expect(r.groups).toEqual([{ title: null, items: ["Ship the beta", "Write the notes", "Tell the team"] }]);
    expect(r).toMatchObject({ notes: 3, left: 0, table: false });
  });

  it("splits runs on blank lines and takes a heading only for a run of two or more lines", () => {
    const r = must(readList("Went well:\nDeploy\nDemo\n\nTo improve:\nTests\n\nJust a line:"));
    expect(r.groups).toEqual([
      { title: "Went well", items: ["Deploy", "Demo"] },
      { title: "To improve", items: ["Tests"] },
      { title: null, items: ["Just a line:"] },
    ]);
  });

  it("reads spreadsheet cells as columns named by the top row", () => {
    const r = must(readList("Went well\tTo improve\tNext\nDeploy\tTests\tPlan\nDemo\t\tDocs\n"));
    expect(r.table).toBe(true);
    expect(r.groups).toEqual([
      { title: "Went well", items: ["Deploy", "Demo"] },
      { title: "To improve", items: ["Tests"] },
      { title: "Next", items: ["Plan", "Docs"] },
    ]);
    expect(must(readList("a\tb\tc")).groups).toEqual([{ title: null, items: ["a", "b", "c"] }]);
  });

  it("keeps the first notes up to the limit and counts the rest", () => {
    const r = must(readList(Array.from({ length: LIST_NOTES_MAX + 5 }, (_, i) => `Idea ${i + 1}`).join("\n")));
    expect(r.notes).toBe(LIST_NOTES_MAX);
    expect(r.left).toBe(5);
    expect(r.groups[0]?.items.at(-1)).toBe(`Idea ${LIST_NOTES_MAX}`);
  });

  it("finds nothing in blank text or bare marks", () => {
    expect(readList("  \n\n\t")).toBeNull();
    expect(readList("- \n* ")).toBeNull();
  });

  it("leaves Mermaid and outlines to the board's own paste", () => {
    expect(takenElsewhere("flowchart TD\nA-->B")).toBe(true);
    expect(takenElsewhere("Plan\n- one\n- two")).toBe(true);
    expect(takenElsewhere("one\ntwo")).toBe(false);
  });
});

describe("Notes from a list: a list with bullets, which the board makes a mind map of", () => {
  const text = "# To do\n- Book the hall\n- Print badges\n\n# Done\n- Choose the date";
  const map = () => {
    const l = empty(), out = must(outlineOps(text, { doc: l.doc, tree: l.tree, parent: "root", anchor: { x: 400, y: 300 }, nextId: counter() }));
    if (!out.placed.ok) throw new Error(out.placed.message);
    const doc = created(out.placed.ops);
    return { made: [...doc.keys()], layout: new Layout(doc as unknown as Doc) };
  };

  it("becomes sticky notes in the map's place, in one step", () => {
    const { made, layout } = map(), out = must(mapAsNotesOps(text, made, layout, counter2()));
    expect(out.ops.filter((o) => o.op === "delete").map((o) => o.id).sort()).toEqual([...made].sort());
    const shapes = out.ops.flatMap((o) => (o.op === "create" ? [o.shape as BoxShape] : []));
    expect(shapes.filter((s) => s.kind === "frame").map((s) => s.text)).toEqual(["To do", "Done"]);
    expect(shapes.filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["Book the hall", "Print badges", "Choose the date"]);
    expect(out.top).toHaveLength(2);
  });

  it("stays a map once somebody took a part of it away", () => {
    const { made, layout } = map(), doc = new Map(layout.doc);
    doc.delete(must(made.at(-1)));
    expect(mapAsNotesOps(text, made, new Layout(doc as Doc), counter2())).toBeNull();
  });
});

describe("Notes from a list: layout", () => {
  it("lays one run out as a square-ish grid and long columns two wide", () => {
    expect([1, 3, 4, 5, 9, 12, 50].map((n) => gridCols(n, true))).toEqual([1, 3, 4, 3, 3, 4, 6]);
    expect([3, 6, 7].map((n) => gridCols(n, false))).toEqual([1, 1, 2]);
  });

  it("keeps one group in the sticky colour and steps more groups through the colours", () => {
    expect(groupFill(0, 1, "ok")).toBe("ok");
    expect([0, 1, 2].map((i) => groupFill(i, 3, "ok"))).toEqual(["ok", "danger", "private"]);
    expect(groupFill(0, 2, "neutral")).toBe("progress");
  });

  it("centres a grid on the anchor, notes in rows, none overlapping", () => {
    const read = must(readList("a\nb\nc\nd\ne"));
    const { placed, layout } = placeOn(read, empty(), { x: 1000, y: 500 });
    expect(placed.notes).toHaveLength(5);
    expect(placed.top).toEqual(placed.notes);
    const boxes = placed.notes.map((n) => must(layout.doc.get(n)) as BoxShape);
    // Three wide and two rows: 3 notes and 2 gaps across, 2 notes and 1 gap down, centred on the anchor.
    const x0 = 1000 - (3 * LIST_NOTE + 2 * LIST_GAP) / 2, y0 = 500 - (2 * LIST_NOTE + LIST_GAP) / 2, step = LIST_NOTE + LIST_GAP;
    expect(boxes.map((b) => [b.x, b.y])).toEqual([[x0, y0], [x0 + step, y0], [x0 + 2 * step, y0], [x0, y0 + step], [x0 + step, y0 + step]]);
    expect(boxes.map((b) => b.text)).toEqual(["a", "b", "c", "d", "e"]);
    expect(new Set(boxes.map((b) => b.fill))).toEqual(new Set(["progress"]));
  });

  it("makes a frame for each titled group, sized to the notes it holds", () => {
    const read = must(readList(`Went well:\nDeploy\nDemo\n\nIdeas\n${"A longer idea that wraps over several lines of a sticky note. ".repeat(4)}`));
    const { placed, layout } = placeOn(read);
    const frames = placed.top.filter((t) => layout.doc.get(t)?.kind === "frame");
    expect(frames).toHaveLength(1);
    const frame = must(layout.doc.get(must(frames[0]))) as BoxShape;
    expect(frame.text).toBe("Went well");
    const inside = layout.tree.children.get(must(frames[0])) ?? [];
    expect(inside).toHaveLength(2);
    for (const n of inside) {
      const s = must(layout.doc.get(n)) as BoxShape;
      expect(s.x).toBeGreaterThanOrEqual(LIST_GAP);
      expect(s.x + s.w).toBeLessThanOrEqual(frame.w - LIST_GAP);
      expect(s.y + s.h).toBeLessThanOrEqual(frame.h - LIST_GAP);
    }
    const tall = must(layout.doc.get(must(placed.notes.at(-1)))) as BoxShape;
    expect(tall.h).toBeGreaterThan(LIST_NOTE);
    // The loose group sits to the right of the frame, tops aligned, in the next colour.
    expect(tall.x).toBeGreaterThan(frame.x + frame.w);
    const ideas = must([...layout.doc.values()].find((s) => s.kind === "sticky" && (s as BoxShape).text === "Ideas")) as BoxShape;
    expect(ideas.y).toBe(frame.y);
    expect(tall.y).toBe(ideas.y + ideas.h + LIST_GAP);
    expect(tall.fill).not.toBe((must(layout.doc.get(must(inside[0]))) as BoxShape).fill);
  });

  it("goes in front of what the board already holds, frames before their notes", () => {
    const base = new Layout(new Map([[id("old:1"), { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "neutral", stroke: "neutral" } as BoxShape]]) as Doc);
    const { placed, layout } = placeOn(must(readList("A:\none\ntwo")), base);
    expect(placed.ops[0]?.op === "create" && placed.ops[0].shape.kind).toBe("frame");
    const top = layout.tree.children.get("root") ?? [];
    expect(top[0]).toBe(id("old:1"));
  });

  it("says what was added and what was left out", () => {
    expect(listNotesWords(must(readList("one")))).toBe("Added a sticky note from the pasted list.");
    expect(listNotesWords(must(readList("A:\none\ntwo")))).toBe("Added 2 sticky notes from the pasted list in a frame named A.");
    expect(listNotesWords(must(readList("A:\none\n\nB:\ntwo")))).toBe("Added 2 sticky notes from the pasted list in 2 frames.");
    expect(listNotesWords(must(readList("x\ty\n1\t2")))).toBe("Added 2 sticky notes from the pasted cells in 2 frames.");
    const many = must(readList(Array.from({ length: LIST_NOTES_MAX + 1 }, (_, i) => `n${i}`).join("\n")));
    expect(listNotesWords(many)).toBe(`Added ${LIST_NOTES_MAX} sticky notes from the pasted list. 1 line past ${LIST_NOTES_MAX} was left out.`.replace("1 line", "a line"));
  });
});

describe("Notes from a list: copy as a list", () => {
  it("writes loose notes in reading order, then each frame as a heading over its notes", () => {
    const read = must(readList("Went well:\nDeploy\nDemo\n\nTo improve:\nTests\n\nLoose one\nLoose two"));
    const { placed, layout } = placeOn(read);
    const out = must(listText(layout, placed.top));
    expect(out.text).toBe("Loose one\nLoose two\n\nWent well:\nDeploy\nDemo\n\nTo improve:\nTests");
    expect(out).toMatchObject({ notes: 5, groups: 3 });
    // Pasted back, the same groups come out.
    const again = must(readList(out.text));
    expect(again.groups.map((g) => [g.title, g.items])).toEqual([[null, ["Loose one", "Loose two"]], ["Went well", ["Deploy", "Demo"]], ["To improve", ["Tests"]]]);
  });

  it("puts a note's own line breaks on one line and leaves out shapes with no words", () => {
    const doc = new Map<ShapeId, Shape>([
      [id("a:1"), { kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 80, rot: 0, fill: "accent", stroke: "none", text: "Two\nlines" } as BoxShape],
      [id("b:1"), { kind: "rect", parent: { id: "root", pos: "W" }, x: 200, y: 0, w: 100, h: 80, rot: 0, fill: "accent", stroke: "accent" } as BoxShape],
    ]);
    const layout = new Layout(doc as Doc);
    expect(listText(layout, [id("a:1"), id("b:1")])?.text).toBe("Two lines");
    expect(listText(layout, [id("b:1")])).toBeNull();
    expect(copyListWords(1, 1)).toBe("Copied a note as a list. Paste it into a message or a doc, or back onto a board.");
    expect(copyListWords(5, 3)).toBe("Copied 5 notes as a list in 3 groups. Paste it into a message or a doc, or back onto a board.");
  });
});

describe("Notes from a list: the board's paste", () => {
  let host: HTMLElement | null = null;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

  const mount = (o: Partial<ListNotesHost> = {}) => {
    const commit = vi.fn((_ops: DocOp[]) => true), say = vi.fn(), setSelection = vi.fn();
    const stage = document.createElement("div");
    const full: ListNotesHost = {
      on: true, ready: true, readOnly: false, selection: () => [], layout: () => empty(), stage: () => stage,
      viewport: () => ({ x: 0, y: 0, zoom: 1 }), nextId: counter(), fits: () => true, commit, setSelection,
      copyTarget: () => () => true, pasteTarget: () => () => true, say, ...o,
    };
    const Probe = () => { useListNotes(full); return null; };
    host = document.createElement("div");
    document.body.append(host);
    act(() => { render(h(Probe, {}), must(host)); });
    return { commit, say, setSelection };
  };
  const paste = (text: string, target: EventTarget = document.body): boolean => {
    const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? text : "") } });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it("turns a pasted list into notes, selects them and says so", () => {
    const { commit, say, setSelection } = mount();
    expect(paste("one\ntwo\nthree")).toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(created(commit.mock.calls[0]?.[0] ?? []).size).toBe(3);
    expect(setSelection).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith("Added 3 sticky notes from the pasted list.", true);
  });

  it("leaves the paste alone with the switch off, on a view-only board, in a field, and for Mermaid or an outline", () => {
    expect(paste("one\ntwo", document.body)).toBe(false);
    for (const o of [{ on: false }, { readOnly: true }, { ready: false }]) {
      const { commit } = mount(o);
      expect(paste("one\ntwo")).toBe(false);
      expect(commit).not.toHaveBeenCalled();
      render(null, must(host));
    }
    const { commit } = mount();
    const field = document.createElement("input");
    document.body.append(field);
    expect(paste("one\ntwo", field)).toBe(false);
    expect(paste("flowchart TD\nA-->B")).toBe(false);
    expect(paste("Plan\n- one\n- two")).toBe(false);
    expect(paste("   ")).toBe(false);
    expect(commit).not.toHaveBeenCalled();
    field.remove();
  });

  it("adds nothing when the board has no room", () => {
    const { commit } = mount({ fits: () => false });
    expect(paste("one\ntwo")).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });
});
