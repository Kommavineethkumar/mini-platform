// @vitest-environment happy-dom
// Living seams, round twenty-three: the Editor does both sides of Undo one item and Take the change. A paste or drop from
// another pane into the file in front gives the shell a landing token; a copy out of it gives a source token, followed
// through this pane's edits, and `seam.changed` says when it reads differently. Only tokens leave; the code moves only on
// the commands the shell sends on the person's press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { Text } from "@codemirror/state";
import type { makeSeam } from "@mini/sdk/seam";
import { createSeamFollow, editBetween, editorSeamRefusal, mapRange, swapChange, undoChange, type SeamEdit } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const doc = (s: string) => Text.of(s.split("\n"));

describe("the Editor's seam follower, by itself", () => {
  it("keeps a landing as tokens only and follows it through edits before and after it", () => {
    const changed: string[] = [];
    const f = createSeamFollow((t) => changed.push(t), 20, "pg");
    const before = doc("let a = 1;"), after = doc("let a = secret;");
    const token = must(f.land("a.ts", before, after), "token");
    expect(token).toMatch(/^elpg\.\d+$/);
    expect(token).not.toContain("secret");
    const l = must(f.landing(token), "landing");
    expect([l.start, l.end, l.inserted, l.replaced]).toEqual([8, 14, "secret", "1"]);
    // Typing before it moves it; typing right after it leaves it.
    const typed = doc("// x\nlet a = secret;");
    f.edited("a.ts", [{ at: 0, removed: 0, inserted: 5 }], after, typed);
    expect(undoChange(l, typed)).toEqual({ from: 13, to: 19, insert: "1" });
    // An edit this pane did not see (a reload) is caught up by comparing the texts.
    const reloaded = doc("// xy\nlet a = secret;");
    f.sync("a.ts", reloaded);
    expect(undoChange(l, reloaded)).toEqual({ from: 14, to: 20, insert: "1" });
    // An edit inside it means it is no longer as it landed.
    const inside = doc("// xy\nlet a = secXret;");
    f.edited("a.ts", [{ at: 17, removed: 0, inserted: 1 }], reloaded, inside);
    expect(undoChange(l, inside)).toBeNull();
    expect(swapChange(l, inside, "2")).toBeNull();
    expect(changed).toEqual([]);
  });

  it("gives no landing when nothing arrived, and keeps at most so many", () => {
    const f = createSeamFollow(() => {}, 2, "pg");
    expect(f.land("a.ts", doc("x"), doc("x"))).toBeNull();
    const first = f.land("a.ts", doc(""), doc("a"));
    f.land("a.ts", doc(""), doc("b")); f.land("a.ts", doc(""), doc("c"));
    expect(f.landing(first)).toBeUndefined();
    expect(f.size.landings).toBe(2);
  });

  it("says once when a source reads differently, gives it as it reads now, then follows it afresh", () => {
    const changed: string[] = [];
    const f = createSeamFollow((t) => changed.push(t), 20, "pg");
    const d0 = doc("alpha beta gamma");
    const token = must(f.source("a.ts", d0, 6, 10), "token"); // "beta"
    expect(token).toMatch(/^espg\.\d+$/);
    expect(f.source("a.ts", d0, 3, 3)).toBeNull(); // nothing selected
    // Typing right before and right after it is not a change to it.
    const d1 = doc("alpha  beta gamma");
    f.edited("a.ts", [{ at: 6, removed: 0, inserted: 1 }], d0, d1);
    const d2 = doc("alpha  beta, gamma");
    f.edited("a.ts", [{ at: 11, removed: 0, inserted: 1 }], d1, d2);
    expect(changed).toEqual([]);
    // Inside it is.
    const d3 = doc("alpha  beTa, gamma");
    f.edited("a.ts", [{ at: 9, removed: 1, inserted: 1 }], d2, d3);
    expect(changed).toEqual([token]);
    f.edited("a.ts", [{ at: 0, removed: 0, inserted: 1 }], d3, doc(`x${d3.toString()}`));
    expect(changed).toEqual([token]); // once
    expect(f.take(token, doc(`x${d3.toString()}`))).toEqual({ ok: true, text: "beTa" });
    expect(f.take("es-nope", d3)).toEqual({ ok: false, reason: "The Editor no longer knows where that came from." });
    expect(f.take(token, undefined)).toEqual({ ok: false, reason: "The file it came from is no longer open in the Editor." });
  });

  it("does not offer a passage that is gone, keeps items across a rename and forgets them on a workspace switch", () => {
    const changed: string[] = [];
    const f = createSeamFollow((t) => changed.push(t), 20, "pg");
    const d0 = doc("keep cut keep");
    const token = must(f.source("draft:1", d0, 5, 8), "token");
    const d1 = doc("keep  keep");
    f.edited("draft:1", [{ at: 5, removed: 3, inserted: 0 }], d0, d1);
    expect(changed).toEqual([]);
    f.rename("draft:1", "notes.md");
    expect(must(f.sourceOf(token), "source").path).toBe("notes.md");
    expect(f.take(token, d1)).toEqual({ ok: false, reason: "That passage is no longer in the file." });
    f.clear();
    expect(f.sourceOf(token)).toBeUndefined();
  });

  it("maps several edits of one step in order, and finds the span two texts differ in", () => {
    let r = { start: 4, end: 8 };
    const steps: SeamEdit[] = [{ at: 0, removed: 1, inserted: 3 }, { at: 12, removed: 0, inserted: 2 }];
    for (const e of steps) { const m = mapRange(r, e); r = { start: m.start, end: m.end }; }
    expect(r).toEqual({ start: 6, end: 10 });
    expect(editBetween("abc", "abXc")).toEqual({ at: 2, removed: 0, inserted: 1 });
    expect(editBetween("same", "same")).toBeNull();
  });

  it("says why it cannot change what landed", () => {
    expect(editorSeamRefusal({ open: false, active: null, editing: false }, "a.ts")).toBe("The file it went into is no longer open in the Editor.");
    expect(editorSeamRefusal({ open: true, active: "b.ts", editing: true }, "a.ts")).toBe("Open the file it went into in this pane, then try again.");
    expect(editorSeamRefusal({ open: true, active: "a.ts", editing: false }, "a.ts")).toBe("Show the file it went into in this pane, then try again.");
    expect(editorSeamRefusal({ open: true, active: "a.ts", editing: true }, "a.ts")).toBeNull();
  });
});

const fs = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
const host = vi.hoisted(() => ({
  handlers: new Map<string, (input: unknown) => unknown>(),
  crossed: [] as Record<string, unknown>[],
  changed: [] as Record<string, unknown>[],
  now: 0,
}));
vi.mock("@mini/sdk", async () => {
  const { makeSeam: make } = await import("@mini/sdk/seam");
  return { mini: {
    fs, kv, context: { workspace: "ws-seam-follow" }, view: { params: {} },
    handle: (name: string, fn: (input: unknown) => unknown) => { host.handlers.set(name, fn); return () => { if (host.handlers.get(name) === fn) host.handlers.delete(name); }; },
    on: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
    seam: make((p) => host.crossed.push(p), () => host.now, () => document, (p) => host.changed.push(p)),
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

describe("Undo and Take the change, in the Editor", () => {
  let root: HTMLDivElement;
  let stopWatch: () => void;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"), ".cm-editor")), "editor view");
  const showing = (text: string) => vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el || (EditorView.findFromDOM(el) as EditorView).state.doc.toString() !== text) throw new Error(`not showing ${text}`);
  });
  const seam = async () => ((await import("@mini/sdk")).mini as unknown as { seam: ReturnType<typeof makeSeam> }).seam;
  const call = (name: string, input: unknown) => must(host.handlers.get(name), name)(input) as { ok: boolean; reason?: string; text?: string };
  const paste = async (text: string) => {
    host.now += 5000; // past the SDK's one crossing a second
    (document.activeElement as HTMLElement | null)?.blur?.();
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? text : ""), dropEffect: "none" } });
    editor().contentDOM.dispatchEvent(e);
    await flush();
    host.now += 1000;
  };
  /** The `n`th crossing reported (from 1), once the SDK has sent it. */
  const crossing = (n: number) => vi.waitFor(() => must(host.crossed[n - 1], "crossing"));
  const open = async (name: string, text: string) => {
    await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); }); await flush();
    await showing(text);
  };

  beforeEach(async () => {
    localStorage.clear();
    host.crossed.length = 0; host.changed.length = 0;
    fs.list.mockResolvedValue([{ name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }]);
    fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
    fs.read.mockImplementation(async (p: string) => (String(p).endsWith("b.txt") ? "bee" : "one two"));
    kv.get.mockResolvedValue(undefined);
    const { App } = await import("../src/App");
    const { watchSeams } = await import("../src/seams");
    stopWatch = watchSeams();
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); }); await flush();
  });
  afterEach(() => { stopWatch(); act(() => render(null, root)); root.remove(); });

  it("gives a landing token for a paste into the file, and takes it back out only on seam.undo", async () => {
    await open("a.txt", "one two");
    act(() => editor().dispatch({ selection: { anchor: 3, head: 3 } }));
    await paste(" secret");
    await showing("one secret two");
    await vi.waitFor(() => expect(host.crossed).toEqual([{ kind: "text", landing: expect.stringMatching(/^el/) }]));
    expect(JSON.stringify(host.crossed)).not.toContain("secret");
    const landing = String(must(host.crossed[0], "crossing").landing);

    // Another file in front: refused, nothing changes.
    await open("b.txt", "bee");
    expect(call("seam.undo", { landing })).toEqual({ ok: false, reason: "Open the file it went into in this pane, then try again." });
    await open("a.txt", "one secret two");
    // Typing before it does not stop it.
    act(() => editor().dispatch({ changes: { from: 0, insert: ">" } }));
    expect(call("seam.undo", { landing })).toEqual({ ok: true });
    await showing(">one two");
    expect(call("seam.undo", { landing })).toEqual({ ok: false, reason: "The Editor no longer knows where that went." });
  });

  it("leaves what landed alone once it was changed", async () => {
    await open("a.txt", "one two");
    act(() => editor().dispatch({ selection: { anchor: 7, head: 7 } }));
    await paste(" three");
    await showing("one two three");
    const landing = String((await crossing(1)).landing);
    act(() => editor().dispatch({ changes: { from: 10, insert: "X" } }));
    expect(call("seam.undo", { landing })).toEqual({ ok: false, reason: "It was changed since, so the Editor left it as it is." });
    expect(call("seam.update", { landing, text: "four" })).toEqual({ ok: false, reason: "It was changed since, so the Editor left it as it is." });
    await showing("one two thXree");
  });

  it("names a copied passage by a token, says when it changes here, gives it on seam.source and swaps a change in on seam.update", async () => {
    await open("a.txt", "one two");
    const v = editor();
    Object.defineProperty(v, "hasFocus", { get: () => true, configurable: true });
    act(() => v.dispatch({ selection: { anchor: 4, head: 7 } })); // "two"
    const s = await seam();
    expect(s.sourceNow("cut")).toBeUndefined(); // a cut leaves nothing to follow
    const source = must(s.sourceNow("copy"), "source");
    expect(source).toMatch(/^es/);
    expect(host.changed).toEqual([]);
    act(() => v.dispatch({ changes: { from: 7, insert: "!" } })); // right after it: not a change to it
    expect(host.changed).toEqual([]);
    act(() => v.dispatch({ changes: { from: 5, to: 6, insert: "O" } })); // "tOo"
    expect(host.changed).toEqual([{ source }]);
    expect(call("seam.source", { source })).toEqual({ ok: true, text: "tOo" });

    // The other side: what landed here is swapped for the change, and Undo afterwards puts back what it replaced.
    act(() => v.dispatch({ selection: { anchor: 0, head: 3 } }));
    await paste("ONE");
    await showing("ONE tOo!");
    const landing = String((await crossing(1)).landing);
    expect(call("seam.update", { landing, text: "" })).toEqual({ ok: false, reason: "The Editor could not take that change." });
    expect(call("seam.update", { landing, text: "Uno" })).toEqual({ ok: true });
    await showing("Uno tOo!");
    expect(call("seam.undo", { landing })).toEqual({ ok: true });
    await showing("one tOo!");
  });

  it("does not name a passage when the editor does not have the keyboard", async () => {
    await open("a.txt", "one two");
    act(() => editor().dispatch({ selection: { anchor: 0, head: 3 } }));
    Object.defineProperty(editor(), "hasFocus", { get: () => false, configurable: true });
    expect((await seam()).sourceNow("copy")).toBeUndefined();
  });
});
