// @vitest-environment happy-dom
// Close and Undo from the sidebar (flow TAB-03, sidebar.html#flow=TAB-03): the row's ×, its menu's Close and a frame's close
// send `sidebar.close` and the row folds away. When the app kept the tab (the Browser answers `undo: "undoClose"`), a toast
// says what closed with Undo, and only the person's press sends `undoClose` back. Nothing for a private or redacted row, an
// answer without that undo, or a close the app refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

const state = vi.hoisted(() => ({
  toasts: [] as { text: string; o: { action?: string; onAction?: () => void; undo?: boolean; ttl?: number; icon?: string } }[],
  answer: { ok: true, undo: "undoClose" } as unknown,
  undoAnswer: { ok: true, ids: ["t1"] } as unknown,
  said: [] as string[],
}));
vi.mock("./commands", () => ({
  sidebarCommand: vi.fn(async (_e: unknown, cmd: string, x?: { action?: string }) => (cmd === "action" && x?.action === "undoClose" ? state.undoAnswer : cmd === "close" ? state.answer : { ok: true })),
}));
vi.mock("../../state/store", async (orig) => ({
  ...(await orig<typeof import("../../state/store")>()),
  toast: vi.fn((text: string, o = {}) => { state.toasts.push({ text, o }); return state.toasts.length; }),
}));
vi.mock("../../state/announce", async (orig) => ({ ...(await orig<typeof import("../../state/announce")>()), announce: (t: string) => { state.said.push(t); } }));

import { sidebarCommand } from "./commands";
import { CLOSE_UNDO_MS, closedWords, closeRow, closeUndoOf, offerCloseUndo } from "./closeUndo";
import { EntryMenu, EntryRow } from "./rows";
import { closeEntry } from "../frames/actions";

const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Design doc", url: "https://doc.example/", ...extra });
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const sent = () => vi.mocked(sidebarCommand).mock.calls.map((c) => [c[1], (c[2] as { action?: string } | undefined)?.action ?? null]);
const root = document.createElement("div");
document.body.appendChild(root);

beforeEach(() => {
  vi.mocked(sidebarCommand).mockClear();
  state.toasts.length = 0; state.said.length = 0;
  state.answer = { ok: true, undo: "undoClose" }; state.undoAnswer = { ok: true, ids: ["t1"] };
});
afterEach(() => { act(() => render(null, root)); for (const n of document.querySelectorAll(".popover, [role=menu]")) n.remove(); });

describe("reading the app's answer", () => {
  it("takes only undoClose, so an answer can't name another action for the Undo button", () => {
    expect(closeUndoOf({ ok: true, undo: "undoClose" })).toBe("undoClose");
    expect([{ ok: true }, { undo: "undoPlace" }, { undo: "close" }, null, "undoClose", ["undoClose"]].map(closeUndoOf)).toEqual([null, null, null, null, null, null]);
  });

  it("names the tab, cut to fit", () => {
    expect(closedWords(tab())).toBe("Closed “Design doc”.");
    expect(closedWords(tab({ title: "  " }))).toBe("Closed “the tab”.");
    expect(closedWords(tab({ title: "y".repeat(90) }))).toBe(`Closed “${"y".repeat(60)}”.`);
  });

  it("offers nothing for a private or redacted row, or when the app kept nothing", () => {
    expect(offerCloseUndo(tab({ private: true }), state.answer)).toBe(false);
    expect(offerCloseUndo(tab({ redacted: true } as Partial<SbEntry>), state.answer)).toBe(false);
    expect(offerCloseUndo(tab(), { ok: true })).toBe(false);
    expect(offerCloseUndo(tab(), null)).toBe(false);
    expect(state.toasts).toEqual([]);
  });
});

describe("closing from the row", () => {
  it("the row's × closes, says what closed with Undo, and Undo sends undoClose only on the press", async () => {
    act(() => render(h(EntryRow, { node: { entry: tab(), children: [] }, onMenu: () => {} }), root));
    const x = must(root.querySelector<HTMLButtonElement>('button.sb-x[aria-label="Close Design doc"]'));
    await act(async () => { x.click(); await flush(); });
    expect(sent()).toEqual([["close", null]]);
    const t = must(state.toasts[0]);
    expect(t.text).toBe("Closed “Design doc”.");
    expect(t.o).toMatchObject({ action: "Undo", undo: true, ttl: CLOSE_UNDO_MS, icon: "history" });
    t.o.onAction?.();
    await flush();
    expect(sent()).toEqual([["close", null], ["action", "undoClose"]]);
    expect(state.said).toEqual(["Reopened “Design doc”."]);
  });

  it("the row menu's Close does the same", async () => {
    const at = { e: tab(), x: 10, y: 10 };
    act(() => render(h(EntryMenu, { m: at, onClose: () => {}, onSnooze: () => {} }), root));
    const close = must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Close"));
    await act(async () => { close.click(); await flush(); });
    expect(sent()).toEqual([["close", null]]);
    expect(must(state.toasts[0]).text).toBe("Closed “Design doc”.");
  });

  it("a frame's close button (frames/actions closeEntry) offers the same Undo and still answers what the app said", async () => {
    expect(await closeEntry(tab())).toEqual({ ok: true, undo: "undoClose" });
    expect(must(state.toasts[0]).text).toBe("Closed “Design doc”.");
  });

  it("no toast when the app kept nothing, refused, or the row is private; an Undo the app refuses says nothing more", async () => {
    state.answer = { ok: true };
    await closeRow(tab());
    state.answer = null; // the app refused: sidebarCommand already said why
    await closeRow(tab());
    state.answer = { ok: true, undo: "undoClose" };
    await closeRow(tab({ private: true }));
    expect(state.toasts).toEqual([]);

    await closeRow(tab());
    state.undoAnswer = null;
    must(state.toasts[0]).o.onAction?.();
    await flush();
    expect(state.said).toEqual([]);
  });
});

describe("something open that is not a tab", () => {
  const file = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.files", id: "open:a.txt", kind: "item", title: "a.txt", ...extra });
  const draw = (e: SbEntry) => act(() => { render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {} } as never), root); });
  const x = () => root.querySelector<HTMLButtonElement>('button[aria-label="Close a.txt"]');

  it("has a × when its app says it can be closed, which sends close and not the action", async () => {
    await draw(file({ actions: [{ id: "close", label: "Close" }] }));
    expect(root.querySelector('button[aria-label="More for a.txt"]')).toBeNull();
    await act(async () => { must(x()).click(); await flush(); });
    expect(sent()).toEqual([["close", null]]);
  });

  it("has none otherwise: a pin or a task is not something to close", async () => {
    await draw(file());
    expect(x()).toBeNull();
    await draw(file({ actions: [{ id: "unpin", label: "Unpin" }] }));
    expect(x()).toBeNull();
    await draw(file({ kind: "task", actions: [{ id: "close", label: "Close" }] }));
    expect(x()).toBeNull();
  });
});
