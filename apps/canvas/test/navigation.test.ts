// The pure parts of getting around a board: the command registry and its fuzzy search, recents and context
// filtering (commands.ts, boardCommands.ts), the slide deck (slides.ts), links (links.ts) and fitting (fit.ts).
import { describe, expect, it, vi } from "vitest";
import { boardCommands, frameCommands, registerAll, type BoardActions } from "../src/boardCommands";
import { createRegistry, fuzzyScore, menuRows, needsEditableSelection, needsSelection, pushRecent, readRecents, RECENT_MAX, type Command, type CommandContext } from "../src/commands";
import { boundsOfAll, fitViewport, worldBounds } from "../src/fit";
import { decodeLink, encodeLink, linkOfParams, linkParams, LINK_MAX_TARGETS, resolveLink } from "../src/links";
import { buildTree, transact, validShape, type Doc, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { slideAt, slideCount, slideOrder, slidesShown, slidesSkipped, startSlide, stepSlide, toggleSkip } from "../src/slides";
import { Layout } from "../src/spatial";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const id = (s: string) => s as ShapeId;
const need = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing value"); return v; };
const ctxOf = (o: Partial<CommandContext> = {}): CommandContext => ({ selection: [], readOnly: false, doc: new Map(), presenting: false, ...o });
const cmd = (cid: string, label: string, o: Partial<Command> = {}): Command => ({ id: cid, label, run: () => {}, ...o });

describe("fuzzy matching", () => {
  it("matches the letters in order, whatever the case or accents, and nothing else", () => {
    expect(fuzzyScore("zf", "Zoom to fit")).not.toBeNull();
    expect(fuzzyScore("ZOOM", "zoom in")).not.toBeNull();
    expect(fuzzyScore("resume", "Résumé frame")).not.toBeNull();
    expect(fuzzyScore("fz", "Zoom to fit")).toBeNull();
    expect(fuzzyScore("zoomx", "Zoom to fit")).toBeNull();
  });
  it("ignores spaces in the query and matches everything on an empty one", () => {
    expect(fuzzyScore("zoom fit", "Zoom to fit")).not.toBeNull();
    expect(fuzzyScore("", "Anything")).not.toBeNull();
    expect(fuzzyScore("   ", "Anything")).not.toBeNull();
  });
  it("ranks a run of letters and a word start above scattered letters", () => {
    const run = need(fuzzyScore("undo", "Undo")), scattered = need(fuzzyScore("undo", "Bring under shadow"));
    expect(run).toBeGreaterThan(scattered);
    expect(need(fuzzyScore("bf", "Bring to front"))).toBeGreaterThan(need(fuzzyScore("bf", "Subframe")));
  });
  it("orders the menu by best match and finds a command by a keyword", () => {
    const list = [cmd("a", "Send to back"), cmd("b", "Bring to front"), cmd("c", "Duplicate selection", { keywords: ["clone"] })];
    expect(menuRows(list, "front", []).map((r) => r.command.id)).toEqual(["b"]);
    expect(menuRows(list, "clone", []).map((r) => r.command.id)).toEqual(["c"]);
    expect(menuRows(list, "qqq", [])).toEqual([]);
  });
});

describe("recents", () => {
  it("keeps the last three, newest first, without repeats", () => {
    let r: string[] = [];
    for (const c of ["a", "b", "c", "d", "b"]) r = pushRecent(r, c);
    expect(r).toEqual(["b", "d", "c"]);
    expect(r).toHaveLength(RECENT_MAX);
  });
  it("reads back only a well-formed list", () => {
    expect(readRecents(["a", 3, "b", "a", null, "c", "d"])).toEqual(["a", "b", "c"]);
    expect(readRecents("a")).toEqual([]);
    expect(readRecents(undefined)).toEqual([]);
  });
  it("puts recents first with nothing typed, newest first, then the rest in registered order", () => {
    const list = [cmd("a", "Alpha"), cmd("b", "Beta"), cmd("c", "Gamma"), cmd("d", "Delta")];
    const rows = menuRows(list, "", ["c", "a"]);
    expect(rows.map((r) => r.command.id)).toEqual(["c", "a", "b", "d"]);
    expect(rows.map((r) => r.recent)).toEqual([true, true, false, false]);
  });
  it("leaves out a recent command that does not apply now", () => {
    const rows = menuRows([cmd("a", "Alpha"), cmd("b", "Beta")], "", ["gone", "b"]);
    expect(rows.map((r) => r.command.id)).toEqual(["b", "a"]);
  });
});

describe("the registry and context", () => {
  it("lists what applies, replaces a command registered again under the same id, and unregisters", () => {
    const reg = createRegistry<CommandContext>();
    const changed = vi.fn();
    reg.subscribe(changed);
    reg.register(cmd("del", "Delete", { enabled: needsEditableSelection }));
    const off = reg.register(cmd("fit", "Zoom to fit"));
    reg.register(cmd("link", "Copy link to selection", { enabled: needsSelection }));
    expect(changed).toHaveBeenCalledTimes(3);
    expect(reg.available(ctxOf()).map((c) => c.id)).toEqual(["fit"]);
    expect(reg.available(ctxOf({ selection: [id("a1:1")] })).map((c) => c.id)).toEqual(["del", "fit", "link"]);
    expect(reg.available(ctxOf({ selection: [id("a1:1")], readOnly: true })).map((c) => c.id)).toEqual(["fit", "link"]);
    reg.register(cmd("fit", "Fit the board"));
    expect(reg.list().map((c) => c.label)).toContain("Fit the board");
    expect(reg.list()).toHaveLength(3);
    off();
    expect(reg.list()).toHaveLength(3); // the replacement is another registration: the first one's undo leaves it
  });
  it("treats a predicate that throws as not applying", () => {
    const reg = createRegistry<CommandContext>();
    reg.register(cmd("bad", "Bad", { enabled: () => { throw new Error("no"); } }));
    expect(reg.available(ctxOf())).toEqual([]);
  });

  const actions = (o: Partial<BoardActions> = {}): BoardActions => ({
    tools: [{ value: "rect", label: "Rectangle", key: "r" }], setTool: vi.fn(), travel: vi.fn(), canUndo: true, canRedo: false,
    removeSelection: vi.fn(), duplicateSelection: vi.fn(), reorderSelection: vi.fn(), selectAll: vi.fn(), zoomBy: vi.fn(), fit: vi.fn(),
    panels: [{ id: "layers", label: "Layers", available: true, open: false, show: vi.fn() }, { id: "chat", label: "Chat", available: false, open: false, show: vi.fn() }],
    present: vi.fn(), hasSlides: true, copyLink: vi.fn(), goTo: vi.fn(), ...o,
  });
  const board = (a: BoardActions, ctx: CommandContext) => {
    const reg = createRegistry<CommandContext>();
    registerAll(reg, boardCommands(() => a));
    return reg.available(ctx).map((c) => c.id);
  };
  const doc = docOf([["a1:1", shape({ kind: "frame" })], ["a1:2", shape()]]);

  it("offers selection commands only with a selection, and editing ones only on a board that can be changed", () => {
    const none = board(actions(), ctxOf({ doc }));
    for (const c of ["edit.delete", "edit.duplicate", "order.front", "order.back", "link.selection", "link.frame"]) expect(none).not.toContain(c);
    expect(none).toEqual(expect.arrayContaining(["tool.rect", "edit.undo", "view.fit", "view.zoomIn", "view.zoomOut", "panel.layers", "present.start", "edit.selectAll"]));
    expect(none).not.toContain("edit.redo");
    expect(none).not.toContain("panel.chat");

    const one = board(actions(), ctxOf({ doc, selection: [id("a1:2")] }));
    expect(one).toEqual(expect.arrayContaining(["edit.delete", "edit.duplicate", "order.front", "order.back", "link.selection"]));
    expect(one).not.toContain("link.frame");
    expect(board(actions(), ctxOf({ doc, selection: [id("a1:1")] }))).toContain("link.frame");

    const viewer = board(actions(), ctxOf({ doc, selection: [id("a1:2")], readOnly: true }));
    for (const c of ["edit.delete", "edit.duplicate", "order.front", "tool.rect", "edit.undo"]) expect(viewer).not.toContain(c);
    expect(viewer).toEqual(expect.arrayContaining(["link.selection", "view.fit", "present.start"]));
  });
  it("offers a panel only while it is closed, presenting only with a frame, and little while presenting", () => {
    expect(board(actions({ panels: [{ id: "layers", label: "Layers", available: true, open: true, show: vi.fn() }] }), ctxOf({ doc }))).not.toContain("panel.layers");
    expect(board(actions({ hasSlides: false }), ctxOf({ doc }))).not.toContain("present.start");
    expect(board(actions(), ctxOf({ doc, presenting: true }))).toEqual([]);
  });
  it("makes a go-to command for each frame, which drops out when the frame is deleted", () => {
    const a = actions();
    const reg = createRegistry<CommandContext>();
    registerAll(reg, frameCommands([{ id: id("a1:1"), name: "Plan" }], () => a));
    const [go] = reg.available(ctxOf({ doc }));
    expect(go?.label).toBe("Go to frame: Plan");
    void go?.run(ctxOf({ doc }));
    expect(a.goTo).toHaveBeenCalledWith(["a1:1"]);
    expect(reg.available(ctxOf({ doc: new Map() }))).toEqual([]);
  });
});

describe("slides", () => {
  const doc = docOf([
    ["a1:1", shape({ kind: "frame", parent: { id: "root", pos: "c" } })],
    ["a1:2", shape({ kind: "frame", parent: { id: "root", pos: "a" } })],
    ["a1:3", shape({ parent: { id: "root", pos: "b" } })],
    ["a1:4", shape({ kind: "frame", parent: { id: "a1:1" as ShapeId, pos: "a" } })],
    ["a1:5", shape({ kind: "frame", parent: { id: "root", pos: "e" } })],
  ]);
  const order = slideOrder(doc, buildTree(doc));

  it("takes the top-level frames in layers order: no nested frame, no other shape", () => {
    expect(order).toEqual(["a1:2", "a1:1", "a1:5"]);
  });
  it("leaves out the skipped frames and steps over them", () => {
    const skipping = transact(doc, toggleSkip(doc, id("a1:1"))).doc;
    expect([...slidesSkipped(skipping, order)]).toEqual(["a1:1"]);
    const shown = slidesShown(order, slidesSkipped(skipping, order));
    expect(shown).toEqual(["a1:2", "a1:5"]);
    const first = startSlide(shown);
    expect(first).toEqual({ slide: "a1:2", index: 0 });
    expect(stepSlide(shown, first, 1)).toEqual({ slide: "a1:5", index: 1 });
  });
  it("keeps what is skipped on the frame, as one step that undoes, and only on a frame", () => {
    const t = transact(doc, toggleSkip(doc, id("a1:1")));
    expect((t.doc.get(id("a1:1")) as BoxShape).skip).toBe(true);
    expect(slidesSkipped(transact(t.doc, t.inverse).doc, order).size).toBe(0);
    expect(slidesSkipped(transact(t.doc, toggleSkip(t.doc, id("a1:1"))).doc, order).size).toBe(0);
    expect(toggleSkip(doc, id("a1:3"))).toEqual([]);
    expect(toggleSkip(doc, id("a9:9"))).toEqual([]);
  });
  it("is safe beside a build without the field: the shape is valid there, and its edits keep the mark", () => {
    const frame = shape({ kind: "frame", skip: true });
    expect(validShape("a1:1", frame)).toBeNull();
    expect(validShape("a1:1", shape({ kind: "frame", skip: false }))).toBeNull();
    expect(validShape("a1:1", { ...frame, skip: "yes" })).toMatch(/skip/);
    // What an older build does with it: a box may carry a field its validator does not know (only connectors are
    // checked key by key), and an update merges into the stored shape, so a move there does not show the frame again.
    expect(validShape("a1:1", { ...shape({ kind: "frame" }), fromALaterBuild: true })).toBeNull();
    const moved = transact(docOf([["a1:1", frame]]), [{ op: "update", id: id("a1:1"), patch: { x: 40 } }]).doc;
    expect(moved.get(id("a1:1"))).toMatchObject({ x: 40, skip: true });
    // And a frame written by one has no mark: it is shown.
    expect(slidesSkipped(doc, order).size).toBe(0);
  });
  it("stops at either end and starts on the chosen frame when it is a slide", () => {
    expect(stepSlide(order, startSlide(order), -1).index).toBe(0);
    expect(stepSlide(order, { slide: id("a1:5"), index: 2 }, 1)).toEqual({ slide: "a1:5", index: 2 });
    expect(startSlide(order, id("a1:1"))).toEqual({ slide: "a1:1", index: 1 });
    expect(startSlide(order, id("a1:4"))).toEqual({ slide: "a1:2", index: 0 });
    expect(slideCount(order, startSlide(order, id("a1:1")))).toBe("2 of 3");
  });
  it("follows the shown frame through a reorder, and moves on when it is deleted", () => {
    const on: { slide: ShapeId | null; index: number } = { slide: id("a1:1"), index: 1 };
    expect(slideAt([id("a1:1"), id("a1:2"), id("a1:5")], on)).toEqual({ slide: "a1:1", index: 0 });
    expect(slideAt([id("a1:2"), id("a1:5")], on)).toEqual({ slide: "a1:5", index: 1 });
    expect(slideAt([id("a1:2")], { slide: id("a1:5"), index: 2 })).toEqual({ slide: "a1:2", index: 0 });
    expect(slideAt([], on)).toEqual({ slide: null, index: 0 });
    expect(slideCount([], on)).toBe("No slides");
  });
});

describe("links", () => {
  it("round-trips a frame, a selection and a copy board", () => {
    const one = encodeLink([id("a1:7")]);
    expect(one).toBe("mini://open?app=dev.mini.canvas&view=main&go=a1:7");
    expect(decodeLink(need(one))).toEqual({ ids: ["a1:7"], board: null });
    const many = encodeLink([id("a1:7"), id("b2:12")], "canvas.copy.abc");
    expect(decodeLink(need(many))).toEqual({ ids: ["a1:7", "b2:12"], board: "canvas.copy.abc" });
    expect(linkParams([id("a1:7"), id("b2:12")])).toEqual({ go: "a1:7,b2:12" });
  });
  it("has nothing to encode without a target, and caps how many a link carries", () => {
    expect(encodeLink([])).toBeNull();
    expect(encodeLink(["not an id" as ShapeId])).toBeNull();
    const lots = Array.from({ length: LINK_MAX_TARGETS + 5 }, (_, i) => id(`a1:${i + 1}`));
    expect(need(decodeLink(need(encodeLink(lots)))).ids).toHaveLength(LINK_MAX_TARGETS);
  });
  it("reads no link from anything malformed or meant for another app", () => {
    for (const text of ["", "https://example.com/?go=a1:1", "mini://open?app=dev.mini.notes&view=main&go=a1:1", "mini://open?app=dev.mini.canvas&view=other&go=a1:1", "mini://open?app=dev.mini.canvas&go=", "mini://open?app=dev.mini.canvas&go=<script>"]) {
      expect(decodeLink(text)).toBeNull();
    }
    for (const params of [null, undefined, "go", [], {}, { go: 7 }, { go: "nope" }, { surfaceShape: "a1:1" }]) expect(linkOfParams(params)).toBeNull();
    expect(linkOfParams({ go: "a1:1,bad id,a1:1,a1:2", board: "../x y" })).toEqual({ ids: ["a1:1", "a1:2"], board: null });
    expect(linkOfParams({ go: ["a1:1", 4] })).toEqual({ ids: ["a1:1"], board: null });
  });
  it("resolves to what is still on the board, and says gone when the target was deleted", () => {
    const doc = docOf([["a1:1", shape()], ["a1:2", shape()]]);
    expect(resolveLink({ ids: [id("a1:1"), id("a1:2")], board: null }, doc)).toEqual({ kind: "found", ids: ["a1:1", "a1:2"], missing: 0 });
    expect(resolveLink({ ids: [id("a1:1"), id("a1:9")], board: null }, doc)).toEqual({ kind: "found", ids: ["a1:1"], missing: 1 });
    expect(resolveLink({ ids: [id("a1:9")], board: null }, doc)).toEqual({ kind: "gone" });
    const after = transact(doc, [{ op: "delete", id: id("a1:1") }]).doc;
    expect(resolveLink(need(decodeLink(need(encodeLink([id("a1:1")])))), after)).toEqual({ kind: "gone" });
  });
});

describe("fitting", () => {
  it("fits a box into the stage with padding, centred, within the zoom limits", () => {
    const v = fitViewport({ x: 100, y: 100, w: 400, h: 200 }, { width: 800, height: 600, pad: 0, zoomMin: 0.1, zoomMax: 8 });
    expect(v.zoom).toBe(2);
    expect(v.x).toBe(100);
    expect(v.y).toBe(50); // 200 high at 2x leaves 200px: 100 above, which is 50 board units
    expect(fitViewport({ x: 0, y: 0, w: 1, h: 1 }, { width: 800, height: 600, zoomMin: 0.1, zoomMax: 8 }).zoom).toBe(8);
    expect(fitViewport({ x: 0, y: 0, w: 1e6, h: 1e6 }, { width: 800, height: 600, zoomMin: 0.1, zoomMax: 8 }).zoom).toBe(0.1);
    expect(Number.isFinite(fitViewport({ x: 0, y: 0, w: 0, h: 0 }, { width: 800, height: 600, zoomMin: 0.1, zoomMax: 8 }).zoom)).toBe(true);
  });
  it("skips a shape that has no box rather than failing: one that is gone, or a kind without one", () => {
    const layout = new Layout(docOf([["a1:1", shape({ x: 10, y: 20 })], ["a1:2", shape({ x: 200, y: 0 })]]));
    expect(boundsOfAll(layout, [id("a1:1"), id("a1:9"), id("a1:2")])).toEqual({ x: 10, y: 0, w: 290, h: 120 });
    expect(boundsOfAll(layout, [id("a1:9")])).toBeNull();
    expect(worldBounds({ bounds: () => ({ x: NaN, y: 0, w: 1, h: 1 }) }, id("a1:1"))).toBeNull();
    expect(worldBounds({ bounds: () => { throw new Error("no box"); } }, id("a1:1"))).toBeNull();
    expect(worldBounds({ bounds: () => undefined }, id("a1:1"))).toBeNull();
  });
});
