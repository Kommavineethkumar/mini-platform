// @vitest-environment happy-dom
// "Change it by pointing" inside an app (CONTRACT § 5, "Pointing at an app's parts"): the shared checks the shell runs on every
// answer, and the SDK side: `mini.point.parts(map)` answers `point.at` with the named part there (keyed by `data-mini-region`), or
// `part: null`; an app that named no parts answers nothing, so the frame stays one part.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPointLabel, parsePointAt, parsePointPart, parsePointPartDef, parsePointPartMessage } from "@mini/types/pointParts";
import { cleanPartMap, makePoint, partAt } from "../src/pointParts";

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

  it("checks the messages both ways", () => {
    expect(parsePointPartMessage({ seq: 3, part: null })).toEqual({ type: "point.part", seq: 3, part: null });
    expect(parsePointPartMessage({ seq: 3, part: LIST })).toEqual({ type: "point.part", seq: 3, part: LIST });
    expect(parsePointPartMessage({ seq: 3 })).toBeNull();
    expect(parsePointPartMessage({ seq: 1.5, part: null })).toBeNull();
    expect(parsePointPartMessage({ seq: 3, part: { ...LIST, section: "nope" } })).toBeNull();
    expect(parsePointAt({ x: 10, y: 20, seq: 1 })).toEqual({ x: 10, y: 20, seq: 1 });
    expect(parsePointAt({ x: "10", y: 20, seq: 1 })).toBeNull();
  });
});

describe("the SDK side", () => {
  function page() {
    document.body.innerHTML = '<section data-mini-region="note-list"><div data-mini-region="note-list/tags"><button id="tag">#work</button></div></section><main data-mini-region="editor"><p id="text">Hi</p></main>';
    box(document.querySelector('[data-mini-region="note-list"]')!, 0, 40, 240, 500);
    return { tag: document.getElementById("tag")!, text: document.getElementById("text")! };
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
    return { point, post, ask, subs };
  }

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
