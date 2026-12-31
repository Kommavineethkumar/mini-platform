// @vitest-environment happy-dom
// Pointer tail in the SDK: while the shell asks (`tail.watch`), the frame tells it where the pointer and the caret are,
// positions only, at most one of each per TAIL_POINT_MS; the pointer leaving the frame and Shift+Escape are passed on; a
// password field's caret, touch, synthetic events and a Shift+Escape the app took are left alone. And the shared check.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTailAt, TAIL_MAX_COORD } from "@mini/types/tail";
import { installTail, readCaret, TAIL_POINT_MS, type TailWatch } from "../src/tail";

type Post = { type: string; payload: Record<string, unknown> };
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
}

let posts: Post[];
let tail: TailWatch;
const transport = { post: (type: string, payload: Record<string, unknown>) => { posts.push({ type, payload }); } };
const fire = (type: string, init: Record<string, unknown> = {}, target: EventTarget = window) => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "isTrusted", { value: init.isTrusted ?? true });
  for (const [k, v] of Object.entries(init)) if (k !== "isTrusted") Object.defineProperty(ev, k, { value: v });
  target.dispatchEvent(ev);
  return ev;
};

beforeEach(() => {
  vi.useFakeTimers();
  posts = [];
  document.body.innerHTML = "<main><input id=i value='Release train'><input id=pw type=password value=secret><textarea id=t>one\ntwo</textarea><div id=ed contenteditable=true>Note</div><button id=b>Save</button></main>";
  tail = installTail(transport, document);
});
afterEach(() => { tail.stop(); vi.useRealTimers(); document.body.innerHTML = ""; });

describe("installTail", () => {
  it("sends the pointer's position, at most one per interval, the latest one", () => {
    fire("pointermove", { clientX: 10.04, clientY: 20, pointerType: "mouse" });
    fire("pointermove", { clientX: 30, clientY: 40.26, pointerType: "mouse" });
    expect(posts).toEqual([]);
    vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts).toEqual([{ type: "tail.at", payload: { x: 30, y: 40.3 } }]);
    fire("pointermove", { clientX: 31, clientY: 41, pointerType: "pen" });
    vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts.length).toBe(2);
    expect(posts.every((p) => parseTailAt(p.payload) !== null)).toBe(true);
  });

  it("leaves touch and synthetic pointer events alone", () => {
    fire("pointermove", { clientX: 10, clientY: 20, pointerType: "touch" });
    fire("pointermove", { clientX: 10, clientY: 20, pointerType: "mouse", isTrusted: false });
    vi.advanceTimersByTime(TAIL_POINT_MS * 2);
    expect(posts).toEqual([]);
  });

  it("says when the pointer leaves the frame, and drops a position still waiting", () => {
    fire("pointermove", { clientX: 10, clientY: 20, pointerType: "mouse" });
    fire("pointerout", { relatedTarget: null, pointerType: "mouse" });
    vi.advanceTimersByTime(TAIL_POINT_MS * 2);
    expect(posts).toEqual([{ type: "tail.at", payload: { out: true } }]);
    // Moving between two elements of the frame is not leaving it.
    fire("pointerout", { relatedTarget: document.body, pointerType: "mouse" });
    expect(posts.length).toBe(1);
  });

  it("sends the caret's box while the person types in a text field, never a character", () => {
    const i = document.getElementById("i") as HTMLInputElement;
    i.focus(); i.setSelectionRange(4, 4);
    fire("input", {}, i);
    fire("keyup", { key: "e" }, i);
    vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts.length).toBe(1);
    const p = must(posts[0], "a post");
    expect(p.type).toBe("tail.at");
    expect(Object.keys(p.payload)).toEqual(["caret"]);
    expect(Object.keys(p.payload.caret as object).sort()).toEqual(["h", "w", "x", "y"]);
    expect(JSON.stringify(p)).not.toContain("Release");
    expect(parseTailAt(p.payload)).not.toBeNull();
  });

  it("never reports a password field's caret, and nothing when no field is in use", () => {
    const pw = document.getElementById("pw") as HTMLInputElement;
    pw.focus();
    fire("input", {}, pw);
    vi.advanceTimersByTime(TAIL_POINT_MS);
    (document.getElementById("b") as HTMLButtonElement).focus();
    fire("keyup", { key: "Tab" });
    vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts).toEqual([]);
    expect(readCaret(document)).toBeNull();
  });

  it("lays out only the caret's own paragraph while one is typed in, and nothing for a key that changed nothing", () => {
    const t = must(document.querySelector<HTMLTextAreaElement>("#t")), long = "A paragraph of a long note.\n".repeat(4000);
    const laidOut = vi.spyOn(ShadowRoot.prototype, "appendChild"), letters = () => { const n = laidOut.mock.calls.reduce((sum, [el]) => sum + (el.textContent ?? "").length, 0); laidOut.mockClear(); return n; };
    t.value = `${long}Typed`; t.focus(); t.setSelectionRange(t.value.length, t.value.length);
    expect(readCaret(document)).not.toBeNull();
    expect(letters()).toBeGreaterThan(long.length);
    t.setRangeText(" here", t.value.length, t.value.length, "end");
    expect(readCaret(document)).not.toBeNull();
    expect(letters()).toBeLessThan(20);
    expect(readCaret(document)).not.toBeNull();
    expect(laidOut).not.toHaveBeenCalled();
    t.setSelectionRange(0, 0); // another paragraph: measured again
    expect(readCaret(document)).not.toBeNull();
    expect(laidOut).toHaveBeenCalled();
    laidOut.mockRestore();
  });

  it("finds the caret without adding to the page each time, and leaves nothing in it once stopped", () => {
    must(document.querySelector<HTMLTextAreaElement>("#t")).focus();
    fire("input", {}, must(document.activeElement)); vi.advanceTimersByTime(TAIL_POINT_MS);
    const there = document.body.children.length, added = vi.spyOn(document.body, "appendChild");
    fire("input", {}, must(document.activeElement)); vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts).toHaveLength(2);
    expect(added).not.toHaveBeenCalled();
    added.mockRestore();
    tail.stop();
    expect(document.body.children.length).toBe(there - 1);
  });

  it("while nothing runs, measures and sends nothing for a letter or a move, passes Shift+Escape on, and then says where the pointer rests", () => {
    const t = must(document.querySelector<HTMLTextAreaElement>("#t")), looked = vi.spyOn(window, "getComputedStyle");
    t.focus(); tail.quiet(true);
    fire("input", {}, t); fire("keyup", {}, t); fire("pointermove", { clientX: 12, clientY: 34, pointerType: "mouse" });
    vi.advanceTimersByTime(TAIL_POINT_MS * 3);
    expect(posts).toEqual([]);
    expect(looked).not.toHaveBeenCalled();
    fire("keydown", { key: "Escape", shiftKey: true });
    expect(posts).toEqual([{ type: "tail.at", payload: { unfurl: true } }]);
    tail.quiet(false);
    expect(posts.at(-1)).toEqual({ type: "tail.at", payload: { x: 12, y: 34 } });
    fire("input", {}, t); vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts.at(-1)?.payload).toHaveProperty("caret");
    looked.mockRestore();
  });

  it("measures a textarea's and editable content's caret", () => {
    const t = document.getElementById("t") as HTMLTextAreaElement;
    t.focus(); t.setSelectionRange(5, 5);
    expect(readCaret(document)).toMatchObject({ w: 1 });
    const ed = document.getElementById("ed") as HTMLElement;
    ed.focus();
    const r = document.createRange(); r.setStart(must(ed.firstChild, "text"), 2); r.collapse(true);
    const sel = must(document.getSelection(), "selection"); sel.removeAllRanges(); sel.addRange(r);
    const c = readCaret(document);
    expect(must(c, "caret").w).toBeGreaterThanOrEqual(1);
  });

  it("passes Shift+Escape on as unfurl unless the app took it, and leaves other keys", () => {
    const ev = fire("keydown", { key: "Escape", shiftKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(posts).toEqual([{ type: "tail.at", payload: { unfurl: true } }]);
    fire("keydown", { key: "Escape" });
    fire("keydown", { key: "Escape", shiftKey: true, metaKey: true });
    fire("keydown", { key: "Escape", shiftKey: true, repeat: true });
    expect(posts.length).toBe(1);
    // The app's own handler ran first and took it.
    const took = (e: Event) => e.preventDefault();
    document.body.addEventListener("keydown", took);
    fire("keydown", { key: "Escape", shiftKey: true }, document.body);
    document.body.removeEventListener("keydown", took);
    expect(posts.length).toBe(1);
  });

  it("says where the pointer is when it arrives in the frame without moving, and not for each element it crosses", () => {
    fire("pointerout", { relatedTarget: null, pointerType: "mouse" });
    fire("pointerover", { relatedTarget: null, clientX: 12, clientY: 34, pointerType: "mouse" });
    vi.advanceTimersByTime(TAIL_POINT_MS);
    expect(posts).toEqual([{ type: "tail.at", payload: { out: true } }, { type: "tail.at", payload: { x: 12, y: 34 } }]);
    fire("pointerover", { relatedTarget: document.body, clientX: 50, clientY: 60, pointerType: "mouse" });
    fire("pointerover", { relatedTarget: null, clientX: 50, clientY: 60, pointerType: "touch" });
    fire("pointerover", { relatedTarget: null, clientX: 50, clientY: 60, pointerType: "mouse", isTrusted: false });
    vi.advanceTimersByTime(TAIL_POINT_MS * 2);
    expect(posts.length).toBe(2);
  });

  it("stops listening when stopped, and Shift+Escape is the app's again (the shell stops the watch where the tail is not drawn)", () => {
    tail.stop();
    fire("pointermove", { clientX: 10, clientY: 20, pointerType: "mouse" });
    fire("pointerover", { relatedTarget: null, clientX: 10, clientY: 20, pointerType: "mouse" });
    expect(fire("keydown", { key: "Escape", shiftKey: true }).defaultPrevented).toBe(false);
    vi.advanceTimersByTime(TAIL_POINT_MS * 2);
    expect(posts).toEqual([]);
  });
});

describe("parseTailAt", () => {
  it("takes exactly one of a position, a caret box, out or unfurl", () => {
    expect(parseTailAt({ x: 1, y: 2 })).toEqual({ type: "tail.at", x: 1, y: 2 });
    expect(parseTailAt({ caret: { x: 1, y: 2, w: 1, h: 16 } })).toEqual({ type: "tail.at", caret: { x: 1, y: 2, w: 1, h: 16 } });
    expect(parseTailAt({ out: true })).toEqual({ type: "tail.at", out: true });
    expect(parseTailAt({ unfurl: true })).toEqual({ type: "tail.at", unfurl: true });
  });
  it("drops anything else", () => {
    expect(parseTailAt({})).toBeNull();
    expect(parseTailAt({ x: 1, y: 2, out: true })).toBeNull();
    expect(parseTailAt({ x: 1 })).toBeNull();
    expect(parseTailAt({ x: Number.NaN, y: 2 })).toBeNull();
    expect(parseTailAt({ x: TAIL_MAX_COORD + 1, y: 2 })).toBeNull();
    expect(parseTailAt({ out: 1 })).toBeNull();
    expect(parseTailAt({ caret: { x: 1, y: 2, w: -1, h: 16 } })).toBeNull();
    expect(parseTailAt({ caret: [1, 2, 3, 4] })).toBeNull();
  });
});
