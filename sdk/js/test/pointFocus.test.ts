// @vitest-environment happy-dom
// "Change this…" (round forty-four, settings.html#point: "a palette command 'Change this…'"): the keyboard's way to a part's panel.
// When the keyboard was in an app frame, the shell asks `point.focus {seq}`, and an app that named its parts answers
// `point.focused {seq, part}` with the named part that holds the focused element, or null. Only that part leaves the frame; an app
// that named no parts stays silent, so the shell opens the pane's panel.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePointFocus, parsePointFocusedMessage } from "@mini/types/pointParts";
import { makePoint } from "../src/pointParts";

const box = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect; };
const LIST = { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 40, w: 240, h: 500 } };
const MAP = { "note-list": { label: "Notes list", section: "settings", row: "sort" } } as const;

function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

function wired() {
  document.body.innerHTML = '<section data-mini-region="note-list"><button id="row">Weekly plan</button></section><main data-mini-region="editor"><textarea id="text"></textarea></main>';
  box(must(document.querySelector('[data-mini-region="note-list"]')), 0, 40, 240, 500);
  const subs = new Map<string, (m: Record<string, unknown>) => void>();
  const post = vi.fn();
  const point = makePoint({ onBridge: (t, cb) => { subs.set(t, cb); }, post, getDocument: () => document });
  const ask = (seq: unknown) => subs.get("point.focus")?.({ mini: 1, type: "point.focus", seq });
  return { point, post, ask, subs };
}

describe("the shared checks", () => {
  it("takes a well-formed answer and drops a malformed one", () => {
    expect(parsePointFocusedMessage({ seq: 3, part: LIST })).toEqual({ type: "point.focused", seq: 3, part: LIST });
    expect(parsePointFocusedMessage({ seq: 3, part: null })).toEqual({ type: "point.focused", seq: 3, part: null });
    expect(parsePointFocusedMessage({ seq: 3, part: { ...LIST, section: "nope" } })).toBeNull();
    expect(parsePointFocusedMessage({ seq: -1, part: null })).toBeNull();
    expect(parsePointFocus({ seq: 4 })).toEqual({ seq: 4 });
    expect(parsePointFocus({ seq: "4" })).toBeNull();
  });
});

describe("point.focus in the SDK", () => {
  it("names the part that holds focus, or none, and only once parts are named", () => {
    const { point, post, ask, subs } = wired();
    expect(subs.has("point.focus")).toBe(false);
    const stop = point.parts(MAP);
    must(document.getElementById("row")).focus();
    ask(1);
    expect(post).toHaveBeenLastCalledWith("point.focused", { seq: 1, part: LIST });
    // Focus in a region the map does not name: no part.
    must(document.getElementById("text")).focus();
    ask(2);
    expect(post).toHaveBeenLastCalledWith("point.focused", { seq: 2, part: null });
    // Focus on the page itself: no part.
    (document.activeElement as HTMLElement).blur();
    ask(3);
    expect(post).toHaveBeenLastCalledWith("point.focused", { seq: 3, part: null });
    // A malformed question is not answered.
    post.mockClear();
    ask("x");
    expect(post).not.toHaveBeenCalled();
    // Stopped naming parts: silent again, so the shell keeps the frame as one part.
    stop();
    must(document.getElementById("row")).focus();
    ask(4);
    expect(post).not.toHaveBeenCalled();
  });

  it("sends nothing about the focused element but the part the app named", () => {
    const { point, post, ask } = wired();
    point.parts(MAP);
    must(document.getElementById("row")).focus();
    ask(5);
    const sent = post.mock.calls.at(-1)?.[1] as { part: Record<string, unknown> };
    expect(Object.keys(sent.part).sort()).toEqual(["id", "label", "rect", "row", "section"]);
    expect(JSON.stringify(sent)).not.toContain("Weekly plan");
  });
});
