// @vitest-environment happy-dom
// Living seams, a living source: a passage copied out of the note being written is followed through this pane's edits;
// the first time it reads differently, Notes says so by its token only. The seam's "Take the change" then asks for it as
// it reads now (`seam.source`), and a pane where it landed swaps it in (`seam.update`), only while what landed is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { makeSeam } from "@mini/sdk/seam";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as (typeof PLAN)[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const seamMock = vi.hoisted(() => ({ name: null as null | ((how: "copy" | "cut" | "drag") => string | null), changed: [] as string[] }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; }, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    seam: {
      source: (fn: (how: "copy" | "cut" | "drag") => string | null) => { seamMock.name = fn; return () => { if (seamMock.name === fn) seamMock.name = null; }; },
      changed: (token: string) => { seamMock.changed.push(token); return true; },
    },
  },
}));
import { App } from "../src/App";
import { createLandings, createSources, editBetween, mapRange, SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE, swapLanding, watchSeams } from "../src/seams";
import { SEAM_LANDING } from "@mini/types/seam";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("following a passage through edits", () => {
  it("finds one edit between two texts", () => {
    expect(editBetween("abc", "abXc")).toEqual({ at: 2, removed: 0, inserted: 1 });
    expect(editBetween("abcdef", "abef")).toEqual({ at: 2, removed: 2, inserted: 0 });
    expect(editBetween("same", "same")).toBeNull();
  });
  it("moves with typing before it, stays for typing after it, and grows over an edit inside it", () => {
    const r = { start: 5, end: 10 };
    expect(mapRange(r, { at: 0, removed: 0, inserted: 3 })).toEqual({ start: 8, end: 13, touched: false });
    expect(mapRange(r, { at: 5, removed: 0, inserted: 2 })).toEqual({ start: 7, end: 12, touched: false });
    expect(mapRange(r, { at: 10, removed: 0, inserted: 4 })).toEqual({ start: 5, end: 10, touched: false });
    expect(mapRange(r, { at: 6, removed: 2, inserted: 5 })).toEqual({ start: 5, end: 13, touched: true });
    expect(mapRange(r, { at: 3, removed: 4, inserted: 0 })).toEqual({ start: 3, end: 6, touched: true });
    expect(mapRange(r, { at: 0, removed: 20, inserted: 0 })).toEqual({ start: 0, end: 0, touched: true });
  });
  it("says each changed passage once, gives it as it reads now, and then follows it afresh", () => {
    const changed: string[] = [];
    const s = createSources((t) => changed.push(t), 2);
    const a = must(s.add("n", "Plan\nfirst line", 5, 10));
    expect(s.add("n", "Plan\nfirst line", 3, 3)).toBeNull();
    s.seen("n", "Plan\nfirst line, more");
    expect(changed).toEqual([]);
    s.seen("n", "Title\nPlan\nfirst line, more");
    expect(changed).toEqual([]);
    s.seen("n", "Title\nPlan\nfiRSt line, more");
    s.seen("n", "Title\nPlan\nfiRST line, more");
    expect(changed).toEqual([a]);
    expect(s.take(a)).toEqual({ ok: true, text: "fiRST" });
    s.seen("n", "Title\nPlan\nFIRST line, more");
    expect(changed).toEqual([a, a]);
    s.seen("n", "Title\nPlan\n line, more");
    expect(s.take(a)).toEqual({ ok: false, reason: "That passage is no longer in the note." });
    expect(s.take("s99")).toEqual({ ok: false, reason: "Notes no longer knows where that came from." });
    s.add("n", "Title\nPlan\n line, more", 0, 5); s.add("m", "other", 0, 2);
    expect(s.size).toBe(2);
    expect(s.take(a)).toEqual({ ok: false, reason: "Notes no longer knows where that came from." });
  });
  it("a passage that was removed (deleted, or dragged out) is not reported as a change to take", () => {
    const changed: string[] = [];
    const s = createSources((t) => changed.push(t));
    must(s.add("n", "Plan\nfirst line", 5, 10));
    s.seen("n", "Plan\n line");
    expect(changed).toEqual([]);
  });
  it("a reloaded pane's tokens never answer to one handed out before the reload", () => {
    const before = createSources(() => undefined);
    const old = must(before.add("n", "Plan\nfirst line", 5, 10));
    // The page loads again: new counters, another passage copied first.
    const after = createSources(() => undefined);
    const fresh = must(after.add("n", "Zebra crossing", 0, 5));
    expect(fresh).not.toBe(old);
    expect(after.take(old)).toEqual({ ok: false, reason: "Notes no longer knows where that came from." });
    expect(SEAM_LANDING.test(fresh)).toBe(true);
    const l1 = createLandings().add({ at: 0, inserted: "a", replaced: "" } as never);
    const l2 = createLandings().add({ at: 0, inserted: "b", replaced: "" } as never);
    expect(l1).not.toBe(l2);
    expect(SEAM_LANDING.test(l1)).toBe(true);
  });
  it("swaps what landed for the change, where it landed or where it moved once, and otherwise not", () => {
    expect(swapLanding("Plan\nold first", { at: 5, inserted: "old" }, "new")).toEqual({ draft: "Plan\nnew first", at: 5 });
    expect(swapLanding("Top\nPlan\nold first", { at: 5, inserted: "old" }, "new")).toEqual({ draft: "Top\nPlan\nnew first", at: 9 });
    expect(swapLanding("Plan\nedited", { at: 5, inserted: "old" }, "new")).toBeNull();
    expect(swapLanding("old old", { at: 99, inserted: "old" }, "new")).toBeNull();
    expect(swapLanding("Plan\nold reminder\nold first", { at: 5, inserted: "old" }, "new")).toBeNull();
  });
});

describe("in the app", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    sent = []; t = 0; seamMock.changed = [];
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { stop(); render(null, host); });

  const type = async (ta: HTMLTextAreaElement, value: string) => {
    await act(async () => { ta.value = value; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const paste = async (ta: HTMLTextAreaElement, text: string, at: number) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: () => text } });
    ta.dispatchEvent(e);
    await type(ta, ta.value.slice(0, at) + text + ta.value.slice(at));
    await new Promise((r) => setTimeout(r, 0));
    t += 1000;
  };

  it("names a copied passage by a token, says once that it changed, and gives it as it reads now", async () => {
    const ta = must(host.querySelector("textarea"), "textarea");
    ta.focus(); ta.setSelectionRange(5, 10);
    const name = must(seamMock.name, "source provider");
    expect(name("cut")).toBeNull();
    const token = must(name("copy"));
    expect(token).toMatch(/^[A-Za-z0-9_.-]+$/);
    await type(ta, "Plan\nfirst line, and more");
    expect(seamMock.changed).toEqual([]);
    await type(ta, "Plan\nfirsT line, and more");
    await type(ta, "Plan\nfirST line, and more");
    expect(seamMock.changed).toEqual([token]);
    let out: unknown;
    await act(async () => { out = await must(handlers.get(SEAM_SOURCE), "source handler")({ source: token }); });
    expect(out).toEqual({ ok: true, text: "firST" });
  });

  it("swaps what landed for the change on seam.update, and Undo still puts back how it was", async () => {
    const ta = must(host.querySelector("textarea"), "textarea");
    await paste(ta, "abc ", 5);
    const landing = must(sent[0], "sent seam").landing;
    let out: unknown;
    await act(async () => { out = await must(handlers.get(SEAM_UPDATE), "update handler")({ landing, text: "the new words " }); });
    expect(out).toEqual({ ok: true });
    expect(must(host.querySelector("textarea")).value).toBe("Plan\nthe new words first line");
    await act(async () => { out = await must(handlers.get(SEAM_UPDATE), "update handler")({ landing, text: "  " }); });
    expect(out).toEqual({ ok: false, reason: "Notes could not take that change." });
    await act(async () => { out = await must(handlers.get(SEAM_UNDO), "undo handler")({ landing }); });
    expect(out).toEqual({ ok: true });
    expect(must(host.querySelector("textarea")).value).toBe("Plan\nfirst line");
  });

  it("leaves the note as it is when what landed was changed since", async () => {
    const ta = must(host.querySelector("textarea"), "textarea");
    await paste(ta, "abc ", 5);
    const landing = must(sent[0], "sent seam").landing;
    await type(ta, "Plan\nab first line");
    let out: unknown;
    await act(async () => { out = await must(handlers.get(SEAM_UPDATE), "update handler")({ landing, text: "new" }); });
    expect(out).toEqual({ ok: false, reason: "It was changed since, so Notes left it as it is." });
    expect(must(host.querySelector("textarea")).value).toBe("Plan\nab first line");
  });
});
