// @vitest-environment happy-dom
// "Change it by pointing" inside an app (CONTRACT § 5, "Pointing at an app's parts"): the shared checks the shell runs on every
// answer, and the SDK side: `mini.point.parts(map)` answers `point.at` with the named part there (keyed by `data-mini-region`), or
// `part: null`; an app that named no parts answers nothing, so the frame stays one part.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPointLabel, parsePointAt, parsePointList, parsePointPart, parsePointPartDef, parsePointPartMessage, parsePointPartsMessage, parseShellKeyPoint, pointPartRows, POINT_HOVER_FRESH_MS, POINT_PART_ROWS_MAX, POINT_PARTS_MAX } from "@mini/types/pointParts";
import { cleanPartMap, makePoint, partAt, partsIn } from "../src/pointParts";

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const box = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect; };
const LIST = { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 40, w: 240, h: 500 } };

afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the shared checks", () => {
  it("takes a well-formed part and drops anything else in it", () => {
    expect(parsePointPart({ ...LIST, extra: "x" })).toEqual(LIST);
    expect(parsePointPart({ ...LIST, row: undefined, section: "widgets" })).toEqual({ id: "note-list", label: "Notes list", section: "widgets", rect: LIST.rect });
    // A row only means something in the app's own settings.
    expect(parsePointPart({ ...LIST, section: "data" })).not.toHaveProperty("row");
  });

  it("refuses a bad id, label, section or rect", () => {
    expect(parsePointPart({ ...LIST, id: "" })).toBeNull();
    expect(parsePointPart({ ...LIST, id: "has space" })).toBeNull();
    expect(parsePointPart({ ...LIST, label: "" })).toBeNull();
    expect(parsePointPart({ ...LIST, label: "x".repeat(61) })).toBeNull();
    expect(parsePointPart({ ...LIST, label: "Notes‮list" })).toBeNull();
    expect(parsePointPart({ ...LIST, section: "grants" })).toBeNull();
    expect(parsePointPart({ ...LIST, rect: { x: 0, y: 0, w: -1, h: 10 } })).toBeNull();
    expect(parsePointPart({ ...LIST, rect: { x: Number.NaN, y: 0, w: 1, h: 10 } })).toBeNull();
    expect(parsePointPart({ ...LIST, rect: null })).toBeNull();
    expect(parsePointPartDef({ label: "Notes", section: "settings", row: "bad row" })).toEqual({ label: "Notes", section: "settings" });
    expect(cleanPointLabel("  Notes list  ")).toBe("Notes list");
  });

  it("keeps a part's further rows, in order, and drops bad, repeated and extra ones", () => {
    expect(parsePointPart({ ...LIST, rows: ["title", "pinned"] })).toEqual({ ...LIST, rows: ["title", "pinned"] });
    // A bad key, `row` again, a repeat and anything past five rows in all are left out.
    const def = parsePointPartDef({ label: "Screen", section: "settings", row: "fontSize", rows: ["bad row", "fontSize", "fontFamily", "fontFamily", 7, "cursorStyle", "cursorBlink", "scheme", "minContrast"] });
    expect(def).toEqual({ label: "Screen", section: "settings", row: "fontSize", rows: ["fontFamily", "cursorStyle", "cursorBlink", "scheme"] });
    expect(POINT_PART_ROWS_MAX).toBe(5);
    expect(pointPartRows(must(def))).toEqual(["fontSize", "fontFamily", "cursorStyle", "cursorBlink", "scheme"]);
    // Rows only mean something in the app's own settings; with no row the first good entry is the row.
    expect(parsePointPartDef({ label: "Data", section: "data", row: "a", rows: ["b"] })).toEqual({ label: "Data", section: "data" });
    expect(parsePointPartDef({ label: "Screen", section: "settings", rows: ["bad row", "fontSize", "scheme"] })).toEqual({ label: "Screen", section: "settings", row: "fontSize", rows: ["scheme"] });
    expect(parsePointPartDef({ label: "Screen", section: "settings", row: "fontSize", rows: "scheme" })).toEqual({ label: "Screen", section: "settings", row: "fontSize" });
    expect(pointPartRows({ section: "settings" })).toEqual([]);
    expect(pointPartRows({ section: "settings", row: "sort" })).toEqual(["sort"]);
  });

  it("checks the messages both ways", () => {
    expect(parsePointPartMessage({ seq: 3, part: null })).toEqual({ type: "point.part", seq: 3, part: null });
    expect(parsePointPartMessage({ seq: 3, part: LIST })).toEqual({ type: "point.part", seq: 3, part: LIST });
    expect(parsePointPartMessage({ seq: 3 })).toBeNull();
    expect(parsePointPartMessage({ seq: 1.5, part: null })).toBeNull();
    expect(parsePointPartMessage({ seq: 3, part: { ...LIST, section: "nope" } })).toBeNull();
    expect(parsePointAt({ x: 10, y: 20, seq: 1 })).toEqual({ x: 10, y: 20, seq: 1 });
    expect(parsePointAt({ x: "10", y: 20, seq: 1 })).toBeNull();
  });

  it("checks the list both ways (keyboard reach)", () => {
    expect(parsePointList({ seq: 4 })).toEqual({ seq: 4 });
    expect(parsePointList({ seq: -1 })).toBeNull();
    expect(parsePointPartsMessage({ seq: 4, parts: [] })).toEqual({ type: "point.parts", seq: 4, parts: [] });
    expect(parsePointPartsMessage({ seq: 4, parts: [LIST, { ...LIST, label: "Again" }] })).toEqual({ type: "point.parts", seq: 4, parts: [LIST] });
    // One bad entry, a list that is too long or not a list drops the whole message.
    expect(parsePointPartsMessage({ seq: 4, parts: [LIST, { ...LIST, id: "x y" }] })).toBeNull();
    expect(parsePointPartsMessage({ seq: 4, parts: Array.from({ length: POINT_PARTS_MAX + 1 }, (_, i) => ({ ...LIST, id: `p${i}` })) })).toBeNull();
    expect(parsePointPartsMessage({ seq: 4, parts: LIST })).toBeNull();
    expect(parsePointPartsMessage({ parts: [] })).toBeNull();
  });
});

describe("the SDK side", () => {
  function page() {
    document.body.innerHTML = '<section data-mini-region="note-list"><div data-mini-region="note-list/tags"><button id="tag">#work</button></div></section><main data-mini-region="editor"><p id="text">Hi</p></main>';
    box(must(document.querySelector('[data-mini-region="note-list"]')), 0, 40, 240, 500);
    return { tag: must(document.getElementById("tag")), text: must(document.getElementById("text")) };
  }

  it("keeps only valid map entries", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const m = cleanPartMap({ "note-list": { label: "Notes list", section: "settings", row: "sort" }, "bad id!": { label: "x", section: "settings" }, editor: { label: "", section: "settings" } });
    expect([...m.keys()]).toEqual(["note-list"]);
  });

  it("finds the nearest named region up from the element", () => {
    const { tag, text } = page();
    const map = cleanPartMap({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    expect(partAt(map, tag)).toEqual(LIST);
    expect(partAt(map, text)).toBeNull();
    expect(partAt(map, null)).toBeNull();
  });

  function wired() {
    const subs = new Map<string, (m: Record<string, unknown>) => void>();
    const post = vi.fn();
    const point = makePoint({ onBridge: (t, cb) => { subs.set(t, cb); }, post, getDocument: () => document });
    const ask = (x: number, y: number, seq: number) => subs.get("point.at")?.({ mini: 1, type: "point.at", x, y, seq });
    const list = (seq: number) => subs.get("point.list")?.({ mini: 1, type: "point.list", seq });
    return { point, post, ask, list, subs };
  }

  it("lists every named part on screen, in document order, for point.list", () => {
    page();
    const tags = must(document.querySelector('[data-mini-region="note-list/tags"]'));
    box(tags, 0, 40, 240, 30);
    const map = cleanPartMap({ "note-list": { label: "Notes list", section: "settings", row: "sort" }, "note-list/tags": { label: "Tags", section: "data" }, editor: { label: "Editor", section: "settings" } });
    // The editor has an empty box (happy-dom lays nothing out), so it is not on screen and not listed.
    expect(partsIn(map, document)).toEqual([LIST, { id: "note-list/tags", label: "Tags", section: "data", rect: { x: 0, y: 40, w: 240, h: 30 } }]);

    const { point, post, list, subs } = wired();
    expect(subs.has("point.list")).toBe(false);
    const stop = point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    list(7);
    expect(post).toHaveBeenLastCalledWith("point.parts", { seq: 7, parts: [LIST] });
    post.mockClear();
    subs.get("point.list")?.({ seq: "x" });
    expect(post).not.toHaveBeenCalled();
    stop();
    list(8);
    expect(post).not.toHaveBeenCalled();
  });

  it("answers point.at with the part there, or null, and nothing until parts are named", () => {
    const { tag, text } = page();
    const { point, post, ask, subs } = wired();
    expect(subs.has("point.at")).toBe(false);
    let under: Element = tag;
    (document as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = () => under;
    const stop = point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    ask(10, 60, 1);
    expect(post).toHaveBeenLastCalledWith("point.part", { seq: 1, part: LIST });
    under = text;
    ask(400, 60, 2);
    expect(post).toHaveBeenLastCalledWith("point.part", { seq: 2, part: null });
    // A malformed question is not answered.
    post.mockClear();
    subs.get("point.at")?.({ x: "a", y: 0, seq: 3 });
    expect(post).not.toHaveBeenCalled();
    // Stopped: silent again, so the shell keeps the frame as one part.
    stop();
    ask(10, 60, 4);
    expect(post).not.toHaveBeenCalled();
  });
});

// The gesture over an app (round twenty-three): ⌘, pressed in the frame carries whether the pointer points here and the named part
// under it, so the shell can open that part's panel. The position never leaves the frame.
describe("what ⌘, says about the pointer", () => {
  it("checks shell.key's point", () => {
    expect(parseShellKeyPoint({ here: true, part: LIST })).toEqual({ here: true, part: LIST });
    expect(parseShellKeyPoint({ here: true, part: null })).toEqual({ here: true, part: null });
    expect(parseShellKeyPoint({ here: true })).toEqual({ here: true, part: null });
    // Not pointing here: any part sent along is dropped.
    expect(parseShellKeyPoint({ here: false, part: LIST })).toEqual({ here: false, part: null });
    expect(parseShellKeyPoint({ here: true, part: { ...LIST, section: "nope" } })).toBeNull();
    expect(parseShellKeyPoint({ here: "yes", part: null })).toBeNull();
    expect(parseShellKeyPoint(undefined)).toBeNull();
  });

  function setup() {
    document.body.innerHTML = '<section data-mini-region="note-list"><button id="tag">#work</button></section><main id="text">Hi</main>';
    box(must(document.querySelector('[data-mini-region="note-list"]')), 0, 40, 240, 500);
    const tag = must(document.getElementById("tag"));
    const text = must(document.getElementById("text"));
    let under: Element | null = tag;
    const seen: [number, number][] = [];
    (document as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = (x, y) => { seen.push([x, y]); return under; };
    let t = 1_000;
    const point = makePoint({ onBridge: () => {}, post: vi.fn(), getDocument: () => document, now: () => t });
    const ev = (type: string, x: number, y: number, o: PointerEventInit = {}) => document.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerType: "mouse", bubbles: true, ...o }));
    return { point, ev, seen, at: (ms: number) => { t += ms; }, over: (el: Element | null) => { under = el; }, text };
  }

  it("says nothing until the app names parts, then the part under a pointer that moved here lately", () => {
    const { point, ev, seen, at, over, text } = setup();
    ev("pointermove", 10, 60);
    expect(point.here()).toBeUndefined();
    const stop = point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    // Named after the move: the frame had not been watching, so the pointer is not known to be here yet.
    expect(point.here()).toEqual({ here: false, part: null });
    ev("pointermove", 12, 64);
    expect(point.here()).toEqual({ here: true, part: LIST });
    expect(seen.at(-1)).toEqual([12, 64]);
    over(text);
    expect(point.here()).toEqual({ here: true, part: null });
    // Resting longer than the shell's rule: not pointing.
    over(must(document.getElementById("tag")));
    at(POINT_HOVER_FRESH_MS + 1);
    expect(point.here()).toEqual({ here: false, part: null });
    stop();
    expect(point.here()).toBeUndefined();
  });

  it("does not count a pointer that pressed, rests on the press, or left the frame", () => {
    const { point, ev } = setup();
    point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    ev("pointermove", 10, 60);
    ev("pointerdown", 10, 60);
    expect(point.here()?.here).toBe(false);
    // A jiggle on the press is still the press; a real move points again.
    ev("pointermove", 12, 61);
    expect(point.here()?.here).toBe(false);
    ev("pointermove", 40, 90);
    expect(point.here()?.here).toBe(true);
    ev("pointerout", 0, 90);
    expect(point.here()?.here).toBe(false);
    // Touch moves are not a pointer resting over a part.
    ev("pointermove", 40, 90, { pointerType: "touch" });
    expect(point.here()?.here).toBe(false);
  });
});
