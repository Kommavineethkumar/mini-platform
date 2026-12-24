// @vitest-environment happy-dom
// A Browser tab dropped on the open note (src/sources/usePageDrop.ts): Notes says it takes pages while a note is open, puts the
// page in as a source line after the paragraph being written, offers Undo, and refuses in words where a note cannot change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PagesAnswer, PagesTaken } from "@mini/sdk";

const PLAN = { id: "n_1", text: "Plan\nfirst line\n\nsecond part", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as (typeof PLAN)[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const hub = vi.hoisted(() => ({ take: null as null | ((t: unknown) => unknown), into: [] as unknown[], commands: new Set<(c: unknown) => void>(), toast: vi.fn(), params: { noteId: "n_1" } as Record<string, unknown> }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, get view() { return { params: hub.params, slot: "pane" }; },
    on: (name: string, fn: (c: unknown) => void) => { if (name === "command") hub.commands.add(fn); return () => { hub.commands.delete(fn); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: hub.toast, openView: vi.fn() },
    pages: { into: (w: unknown) => { hub.into.push(w); }, onTake: (fn: (t: unknown) => unknown) => { hub.take = fn; return () => { hub.take = null; }; } },
  },
}));
import { App } from "../src/App";
import { afterParagraph, pageLines, pageRefusal } from "../src/sources/usePageDrop";
import { citesOf } from "../src/sources/parse";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const box = () => host.querySelector("textarea") as HTMLTextAreaElement;
const TIDES = { url: "https://tides.example/a(b)", title: "Tides [2026]", tabId: "t1" };
const LINE = "> — Source: [Tides (2026)](https://tides.example/a%28b%29) · via Browser";
const drop = async (taken: PagesTaken): Promise<PagesAnswer> => {
  let out: unknown;
  await act(async () => { out = await hub.take?.(taken); });
  return out as PagesAnswer;
};
const undo = () => act(async () => { for (const fn of hub.commands) fn({ name: "toast.action", args: { action: "Undo" } }); await Promise.resolve(); });

describe("the source line and its place", () => {
  it("is a line Notes reads back as a source, one for each page", () => {
    expect(pageLines([TIDES])).toBe(LINE);
    const cites = citesOf(`Plan\n\n${pageLines([TIDES, { url: "https://b.example/" }])}\n`);
    expect(cites.map((c) => c.place)).toEqual([{ kind: "page", url: TIDES.url, title: "Tides (2026)" }, { kind: "page", url: "https://b.example/" }]);
  });
  it("goes after the paragraph the caret is in, never inside its words or a code block", () => {
    const d = "one two\nthree\n\nfour";
    expect(afterParagraph(d, 3)).toBe(13);
    expect(afterParagraph(d, 13)).toBe(13);
    expect(afterParagraph(d, 16)).toBe(d.length);
    expect(afterParagraph("a\n\n\nb", 3)).toBe(3);
    const code = "a\n\n```\nlet x\n\nlet y\n```\n\nend";
    expect(afterParagraph(code, code.indexOf("let x"))).toBe(code.length);
  });
  it("says why not, in words", () => {
    const ok = { trash: false, open: true, readOnly: false, conflict: false, locked: false, length: 10 };
    expect(pageRefusal(ok)).toBeNull();
    expect(pageRefusal({ ...ok, trash: true })).toBe("This note is in Trash. Restore it, then add the page.");
    expect(pageRefusal({ ...ok, open: false })).toBe("Open a note first, then add the page.");
    expect(pageRefusal({ ...ok, readOnly: true })).toBe("This note is view only, so the page was not added.");
    expect(pageRefusal({ ...ok, conflict: true })).toBe("This note has two versions. Choose one, then add the page.");
    expect(pageRefusal({ ...ok, locked: true })).toBe("This note is being deleted, so the page was not added.");
    expect(pageRefusal({ ...ok, length: 10_000_000 })).toContain("too long");
  });
});

describe("in the app", () => {
  beforeEach(async () => {
    hub.into = []; hub.toast.mockClear(); hub.params = { noteId: "n_1" };
    apiMocks.list.mockResolvedValue([PLAN]);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); });

  it("takes pages while a note is open, and nothing once the view is gone", async () => {
    expect(hub.into.at(-1)).toBe("note");
    await act(async () => { render(null, host); });
    expect(hub.into.at(-1)).toBeNull();
  });
  it("adds the page at the end, says so with Undo, and Undo takes exactly that back out", async () => {
    expect(await drop({ pages: [TIDES] })).toEqual({ ok: true });
    expect(box().value).toBe(`${PLAN.text}\n\n${LINE}\n\n`);
    expect(hub.toast).toHaveBeenCalledExactlyOnceWith("Page added to this note", "Undo");
    await undo();
    expect(box().value).toBe(PLAN.text);
    // Nothing of ours is left to undo, and the note was never deleted, so a second press changes nothing.
    await undo();
    expect(box().value).toBe(PLAN.text);
  });
  it("adds it after the paragraph last written in, and counts several", async () => {
    await act(async () => { box().focus(); box().setSelectionRange(7, 7); box().blur(); });
    await drop({ pages: [TIDES, { url: "https://b.example/", title: "B" }] });
    expect(box().value).toBe(`Plan\nfirst line\n\n${LINE}\n\n> — Source: [B](https://b.example/) · via Browser\n\nsecond part`);
    expect(hub.toast).toHaveBeenCalledWith("2 pages added to this note", "Undo");
  });
  it("the toast's Undo is only ever about the last change: a list used again after the page keeps the page", async () => {
    hub.params = { noteId: "n_2" };
    const ticked = { ...PLAN, id: "n_2", text: "Plan\n- [x] one\n- [ ] two" };
    apiMocks.list.mockResolvedValue([ticked]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick();
    await drop({ pages: [TIDES] });
    const press = (find: (b: HTMLElement) => boolean) => act(async () => { [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(find)?.click(); });
    await press((b) => /ticked/.test(b.textContent ?? ""));
    await press((b) => /Untick all/.test(b.textContent ?? ""));
    expect(box().value).toContain("- [ ] one");
    await undo();
    expect(box().value).toContain("- [x] one");
    expect(box().value).toContain(LINE);
  });
  it("leaves the page in when its line was changed since, and says so", async () => {
    await drop({ pages: [TIDES] });
    await act(async () => { const ta = box(); ta.value = ta.value.replace("Tides", "High tides"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await undo();
    expect(box().value).toContain("High tides");
    expect(hub.toast).toHaveBeenLastCalledWith("The note changed since, so the page was left in it.");
  });
});
