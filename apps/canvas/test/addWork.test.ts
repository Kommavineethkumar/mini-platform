// Add to a task… (addWork.ts): what goes to Board for a selection and for a whole board, and what is refused.
import { describe, expect, it } from "vitest";
import { ADD_WORK_TITLE_MAX, addWork, boardTitle, onlyHere, planWork, type WorkSource } from "../src/addWork";
import { handoffId } from "../src/handoff";
import { LINK_MAX_TARGETS, LINK_RULES, wholeBoardOf } from "../src/links";
import { buildTree, type BoxShape, type Doc, type ShapeId } from "../src/model";

const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const source = (shapes: Record<string, BoxShape>): WorkSource => {
  const doc: Doc = new Map(Object.entries(shapes) as [ShapeId, BoxShape][]);
  return { doc, tree: buildTree(doc), bounds: (id) => { const s = shapes[id]; return s && { x: s.x, y: s.y, w: s.w, h: s.h }; }, frameName: () => "Frame 2" };
};
const SHARED = { board: null, title: "Design" };
const F = "a:1" as ShapeId, S = "a:2" as ShapeId, T = "a:3" as ShapeId;

describe("what goes to a task", () => {
  const src = source({ [F]: box({ kind: "frame", text: "Checkout  flow\nv2" }), [S]: box({ x: 300, text: "Ship it\n\n2 votes" }), [T]: box({ x: 200, text: "" }) });

  it("names a frame by its label and a sticky by its words, on one line, without its votes", () => {
    expect(planWork(src, [F], SHARED)).toEqual({ ok: true, title: "Checkout flow v2", back: { go: "a:1" } });
    expect(planWork(src, [S], SHARED)).toEqual({ ok: true, title: "Ship it", back: { go: "a:2" } });
    expect(planWork(src, [T, S], SHARED)).toEqual({ ok: true, title: "Ship it", back: { go: "a:3,a:2" } });
  });

  it("falls back to the frame's number, then to the board's name", () => {
    expect(planWork(source({ [F]: box({ kind: "frame" }) }), [F], SHARED)).toMatchObject({ title: "Frame 2" });
    expect(planWork(src, [T], SHARED)).toMatchObject({ title: "Design" });
  });

  it("cuts a long title to one line, and never through an emoji", () => {
    for (const text of ["x".repeat(500), `${"x".repeat(ADD_WORK_TITLE_MAX - 2)}${"🎉".repeat(9)}`]) {
      const plan = planWork(source({ [S]: box({ text }) }), [S], SHARED);
      if (!plan.ok) throw new Error(plan.message);
      expect(plan.title.length).toBeLessThanOrEqual(ADD_WORK_TITLE_MAX);
      expect(plan.title).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  it("points at the whole board with no shapes, and at a board on this device by its name", () => {
    expect(planWork(src, null, SHARED)).toEqual({ ok: true, title: "Design", back: {} });
    const own = { board: "canvas.copy.abc", title: "Board 2" };
    expect(planWork(src, null, own)).toEqual({ ok: true, title: "Board 2", back: { board: "canvas.copy.abc" } });
    expect(planWork(src, [F], own)).toMatchObject({ back: { go: "a:1", board: "canvas.copy.abc" } });
  });

  it("never cuts a large selection short: their one frame stands for them, or it says so", () => {
    const many = (parent: string) => Object.fromEntries(Array.from({ length: LINK_MAX_TARGETS + 1 }, (_, i) => [`b:${i}`, box({ parent: { id: parent as ShapeId, pos: `V${i.toString(36)}` }, text: `n${i}` })]));
    const kids = many(F);
    expect(planWork(source({ [F]: box({ kind: "frame", text: "All of it" }), ...kids }), Object.keys(kids) as ShapeId[], SHARED)).toEqual({ ok: true, title: "All of it", back: { go: F } });
    const loose = many("root");
    expect(planWork(source(loose), Object.keys(loose) as ShapeId[], SHARED)).toMatchObject({ ok: false, message: expect.stringContaining("25 are selected") });
    expect(planWork(src, [], SHARED).ok).toBe(false);
    expect(planWork(src, ["gone:1" as ShapeId], SHARED).ok).toBe(false);
  });

  it("sends exactly the agreed fields", () => {
    const { addWork: w } = addWork("Design", { go: "a:1" }, handoffId(), 5);
    expect(Object.keys(w)).toEqual(["v", "id", "at", "from", "title", "back"]);
    expect(w.id).toMatch(/^[a-z0-9]{16}$/);
    expect(w.back.go).toMatch(LINK_RULES.go);
  });
});

describe("the board's name and place", () => {
  it("is the person's own name for it, or the project's or workspace's, and never a raw id", () => {
    const o = { own: null, label: { workspace: "Design", project: "Launch" }, workspace: "acc/ws_1" };
    expect(boardTitle({ ...o, board: null })).toBe("Launch");
    expect(boardTitle({ ...o, board: "canvas.copy.a", own: "Board 2" })).toBe("Board 2");
    expect(boardTitle({ ...o, board: null, label: { workspace: "local:ws_1" }, workspace: "local:ws_1" })).toBe("Shared board");
  });

  it("knows a board nobody else can open: one on this device, in a team's workspace", () => {
    expect(onlyHere("canvas.copy.a", "acc/ws_1")).toBe(true);
    expect(onlyHere("canvas.copy.a", "local:ws_1")).toBe(false);
    expect(onlyHere(null, "acc/ws_1")).toBe(false);
  });

  it("is read back strictly: {} is the shared board, { board } one of this device, anything else neither", () => {
    expect(wholeBoardOf({})).toBeNull();
    expect(wholeBoardOf({ board: "canvas.copy.a" })).toBe("canvas.copy.a");
    for (const p of [undefined, null, [], "x", { board: 4 }, { board: "a b" }, { board: "a", chat: true }, { chat: true }]) expect(wholeBoardOf(p)).toBeUndefined();
  });
});
