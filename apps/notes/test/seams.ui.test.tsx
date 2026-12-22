// @vitest-environment happy-dom
// Living seams: Notes reports a paste or drop into the note being written, by kind only, never the words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { makeSeam } from "@mini/sdk/seam";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as any[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as any[]), revisions: vi.fn(async () => [] as any[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; }, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { createLandings, landedEdit, placeSeams, SEAM_UNDO, seamUndoRefusal, undoLanding, watchSeams } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("Notes and Living seams", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    sent = []; t = 0;
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { stop(); render(null, host); });

  const fire = async (target: Element, type: "paste" | "drop", types: string[], data: Record<string, string>, files: { type: string }[] = []) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { types, files, items: [], getData: (k: string) => data[k] ?? "" } });
    target.dispatchEvent(e);
    await new Promise((r) => setTimeout(r, 0));
    t += 1000;
  };

  it("reports a link pasted into the note, and never the address", async () => {
    const editor = host.querySelector("textarea")!;
    expect(editor).toBeTruthy();
    await fire(editor, "paste", ["text/plain"], { "text/plain": "https://example.com/plan" });
    expect(sent).toEqual([{ kind: "link" }]);
    expect(JSON.stringify(sent)).not.toContain("example.com");
  });

  it("reports text dropped on the note as a drop", async () => {
    await fire(host.querySelector("textarea")!, "drop", ["text/plain"], { "text/plain": "a quoted line" });
    expect(sent).toEqual([{ kind: "text", via: "drop" }]);
  });

  it("leaves out a file dropped on the note, which Notes does not take", async () => {
    await fire(host.querySelector("textarea")!, "drop", ["Files"], {}, [{ type: "application/pdf" }]);
    expect(sent).toEqual([]);
  });

  it("does nothing on an SDK without seams", () => {
    expect(() => watchSeams(undefined)()).not.toThrow();
  });
});

describe("where a copy in Notes comes from (round fifteen)", () => {
  it("names the open note by its id only, and nothing when none is open", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    let open: string | null = "n_1";
    const stop = placeSeams(() => open, seam);
    expect(seam.placeNow()).toEqual({ noteId: "n_1" });
    open = null;
    expect(seam.placeNow()).toBeUndefined();
    open = "n_1"; stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(() => "n_1", undefined)()).not.toThrow();
  });
});

describe("Undo one item: what landed in a note, taken back out on the seam's Undo", () => {
  it("finds what a paste or drop changed, as one span", () => {
    expect(landedEdit("Plan\nfirst", "Plan\nhttps://x.invalid first")).toEqual({ at: 5, inserted: "https://x.invalid ", replaced: "" });
    expect(landedEdit("Plan\nold words", "Plan\nnew")).toEqual({ at: 5, inserted: "new", replaced: "old words" });
    expect(landedEdit("same", "same")).toBeNull();
    expect(landedEdit("abc", "ac")).toBeNull(); // only taken away: nothing landed
  });
  it("takes it back out where it landed, or where it moved to when it is there once, and otherwise leaves the note", () => {
    const l = { at: 5, inserted: "pasted ", replaced: "" };
    expect(undoLanding("Plan\npasted first", l)).toBe("Plan\nfirst");
    expect(undoLanding("Title\nPlan\npasted first", l)).toBe("Title\nPlan\nfirst"); // an edit above moved it
    expect(undoLanding("Plan\nfirst", l)).toBeNull(); // changed since
    expect(undoLanding("pasted pasted ", { at: 99, inserted: "pasted ", replaced: "" })).toBeNull(); // twice: cannot tell which
    expect(undoLanding("Plan\nnew", { at: 5, inserted: "new", replaced: "old words" })).toBe("Plan\nold words"); // puts back what it replaced
  });
  it("keeps the latest landings by token", () => {
    const ls = createLandings(2);
    const a = ls.add({ noteId: "n", at: 0, inserted: "a", replaced: "" });
    const b = ls.add({ noteId: "n", at: 0, inserted: "b", replaced: "" });
    ls.add({ noteId: "n", at: 0, inserted: "c", replaced: "" });
    expect(ls.get(a)).toBeUndefined();
    expect(ls.get(b)?.inserted).toBe("b");
    expect(a).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
  it("says why not, in words", () => {
    const ok = { readOnly: false, conflict: false, trash: false, locked: false, openNote: "n_1" };
    expect(seamUndoRefusal(ok, "n_1")).toBeNull();
    expect(seamUndoRefusal({ ...ok, openNote: "n_2" }, "n_1")).toBe("Open the note it went into in this pane, then try again.");
    expect(seamUndoRefusal({ ...ok, readOnly: true }, "n_1")).toBe("This note is view only.");
  });

  describe("in the app", () => {
    let sent: Record<string, unknown>[];
    let t: number;
    let stop: () => void;
    beforeEach(async () => {
      apiMocks.list.mockResolvedValue([PLAN]);
      sent = []; t = 0;
      stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
      await act(async () => { render(<App />, host); });
      await tick();
    });
    afterEach(() => { stop(); render(null, host); });

    /** A paste the engine puts in the textarea: the event first, then the new value and its input event. */
    const paste = async (ta: HTMLTextAreaElement, text: string, at: number, end = at, then?: () => void) => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: () => text } });
      ta.dispatchEvent(e);
      await act(async () => {
        ta.value = ta.value.slice(0, at) + text + ta.value.slice(end);
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        then?.();
      });
      await new Promise((r) => setTimeout(r, 0));
      t += 1000;
    };

    it("sends a token, never the words, and takes the paste back out on seam.undo", async () => {
      const ta = must(host.querySelector("textarea"), "textarea");
      expect(ta.value).toBe("Plan\nfirst line");
      await paste(ta, "secret words ", 5);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ kind: "text" });
      const landing = must(sent[0], "sent seam").landing;
      expect(typeof landing).toBe("string");
      expect(JSON.stringify(sent)).not.toContain("secret");
      const undo = must(handlers.get(SEAM_UNDO), "undo handler");
      let out: unknown;
      await act(async () => { out = await undo({ landing }); });
      expect(out).toEqual({ ok: true });
      expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\nfirst line");
      await act(async () => { out = await undo({ landing }); });
      expect(out).toEqual({ ok: false, reason: "Notes no longer knows where that went." });
    });

    it("reports a crossing without an Undo token when another edit lands before observation", async () => {
      const ta = must(host.querySelector("textarea"), "textarea");
      const revised = "Plan\nclip !first line";
      await paste(ta, "clip ", 5, 5, () => {
        expect(ta.value).toBe("Plan\nclip first line");
        ta.value = revised;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(ta.value).toBe(revised);
      expect(sent).toEqual([{ kind: "text" }]);
    });

    it("keeps Undo for a single paste that replaces part of the note", async () => {
      const ta = must(host.querySelector("textarea"), "textarea");
      ta.setSelectionRange(5, 10);
      await paste(ta, "new", 5, 10);
      expect(ta.value).toBe("Plan\nnew line");
      expect(sent).toEqual([{ kind: "text", landing: expect.any(String) }]);
      const landing = must(sent[0], "replacement crossing").landing;
      let out: unknown;
      await act(async () => { out = await must(handlers.get(SEAM_UNDO), "undo handler")({ landing }); });
      expect(out).toEqual({ ok: true });
      expect(ta.value).toBe(PLAN.text);
    });

    it("does not undo the wrong copy when pasted text appears twice after an edit", async () => {
      const ta = must(host.querySelector("textarea"), "textarea");
      await paste(ta, "abc ", 5);
      const landing = must(sent[0], "sent seam").landing;
      const revised = "Plan\nabc reminder\nabc first line";
      await act(async () => { ta.value = revised; ta.dispatchEvent(new Event("input", { bubbles: true })); });
      let out: unknown;
      await act(async () => { out = await must(handlers.get(SEAM_UNDO), "undo handler")({ landing }); });
      expect(out).toMatchObject({ ok: false });
      expect(must(host.querySelector("textarea"), "textarea").value).toBe(revised);
    });

    it("leaves the note as it is when the text was changed since", async () => {
      const ta = must(host.querySelector("textarea"), "textarea");
      await paste(ta, "abc ", 5);
      const landing = must(sent[0], "sent seam").landing;
      await act(async () => { ta.value = "Plan\nab first line"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
      let out: unknown;
      await act(async () => { out = await must(handlers.get(SEAM_UNDO), "undo handler")({ landing }); });
      expect(out).toEqual({ ok: false, reason: "It was changed since, so Notes left it as it is." });
      expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\nab first line");
    });
  });
});
