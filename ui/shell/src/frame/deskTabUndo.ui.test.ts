// @vitest-environment happy-dom
// Tab for the desk (Labs), the follow-up: a top-bar action button's press is a step like a run from the command bar (and one that
// asked first is not repeated), and right after a move the Done line offers Undo only when every step has a reverse the shell
// knows: closing the tab Tab opened, or the app's own undo from the action's answer. Otherwise it says the move can't be undone
// and offers nothing. ⌘Z (Ctrl+Z elsewhere) undoes while the Done line shows, never from a field. An undo that would delete,
// send or approve is never run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { isApplePlatform } from "@mini/kit";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import type { ActionSeen } from "../state/recdo";
import {
  UNDO_MS, deskTabDone, deskTabLog, deskTabNext, deskTabUndo, finishDeskTab, observeDeskTab, resetDeskTabForTests, setDeskTabDeps, undoDeskTab, wireDeskTab,
} from "../state/deskTabStore";
import { labDeskTab } from "../state/labs";
import type { ShellLayout, ViewItem } from "../state/layout";
import { protection } from "../state/lock";
import { noteRecdoAction, resetRecdoForTests, setRecdoDeps } from "../state/recdoStore";
import { entries, sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import type { OpenRequest } from "../state/store";
import { apps, confirmDlg, layout, paletteOpen } from "../state/store";
import { pressTopbarAction } from "../state/topbarActions";
import { DESKTAB_UNDO } from "./deskTabCommands";
import { paletteCommands, runCommand } from "./commands";
import { DeskTabMount, deskTabUndoKey } from "./DeskTab";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const SCHEMA = { type: "object", properties: { list: { type: "string" }, text: { type: "string" } } };
const NOTE_ACTIONS = [
  { id: "notes.appendLine.v1", title: "Add a line", sideEffect: "local", handler: "worker", input: SCHEMA },
  { id: "notes.revisions.restore.v1", title: "Restore an earlier version of a note", sideEffect: "local", handler: "worker", input: {} },
  { id: "notes.delete.v1", title: "Delete a note", sideEffect: "local", handler: "worker", input: {} },
  { id: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local", handler: "worker", input: { type: "object", properties: { list: { type: "string" } } } },
];
const app = (id: string, name: string, actions: unknown[] = []) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const desk = (...items: ViewItem[]): ShellLayout => ({ mode: Math.min(3, Math.max(1, items.length)) as 1 | 2 | 3, items });
const tab = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url, ownerInstance: "b1", ...extra });
const APPEND = { appId: NOTES, appName: "Notes", id: "notes.appendLine.v1", title: "Add a line", sideEffect: "local", schema: SCHEMA };
const TIDY = { id: "tidy", title: "Tidy", action: "notes.tidy.v1", icon: "wand", input: { list: "Groceries" } };
const MAC = isApplePlatform();
const UNDO_KEY = MAC ? { metaKey: true } : { ctrlKey: true };

let invoked: InvokeRequest[] = [];
let opened: OpenRequest[] = [];
let closed: string[] = [];
let said: string[] = [];
/** What an action answers, by its id. */
let outputs: Record<string, unknown> = {};
let clock = Date.UTC(2026, 11, 10, 9, 0);
let root: HTMLElement;

const tick = (ms: number) => { clock += ms; };
async function ran(a: ActionSeen, input: Record<string, unknown>) {
  await act(async () => { await noteRecdoAction(a, input, "ok"); });
  tick(5_000);
}
async function pressed(a: typeof TIDY) {
  await act(async () => { await pressTopbarAction(NOTES, a); await Promise.resolve(); });
  tick(5_000);
}
const ghost = () => root.querySelector<HTMLElement>(".desktab");
const ghostLines = () => [...root.querySelectorAll(".desktab-ghost")].map((e) => e.textContent);
const byText = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const mount = () => act(() => { render(h(DeskTabMount, {}), root); });
async function keyZ(extra: KeyboardEventInit = UNDO_KEY): Promise<KeyboardEvent> {
  const ev = new KeyboardEvent("keydown", { key: "z", bubbles: true, cancelable: true, ...extra });
  await act(async () => { window.dispatchEvent(ev); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  return ev;
}
/** Twice "Add a line", then Tab's third. */
async function moveOnce(): Promise<void> {
  mount();
  await ran(APPEND, { list: "Groceries", text: "Row 3" });
  await ran(APPEND, { list: "Groceries", text: "Row 4" });
  mount();
  await act(async () => { await finishDeskTab(); });
  mount();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetRecdoForTests();
  resetDeskTabForTests();
  invoked = []; opened = []; closed = []; said = []; outputs = {};
  clock = Date.UTC(2026, 11, 10, 9, 0);
  setRecdoDeps({ actions: async () => NOTE_ACTIONS.map((a) => ({ ...a, appId: NOTES, appName: "Notes" })) as never, now: () => clock, announce: () => {} });
  setDeskTabDeps({
    invoke: async (r) => { invoked.push(r); return { status: "ok", output: outputs[r.action] ?? {}, invocation: "i1" } as InvokeResponse; },
    open: (r) => { opened.push(r); return r.instance ?? "x"; },
    closeTab: async (e) => { closed.push(e.id); return {}; },
    announce: (t) => { said.push(t); },
    toast: () => 1,
    now: () => clock,
  });
  vi.spyOn(api, "invoke").mockImplementation(async (r) => { invoked.push(r); return { status: "ok", output: {}, invocation: "t" } as InvokeResponse; });
  apps.value = [app(BROWSER, "Browser"), app(NOTES, "Notes", NOTE_ACTIONS)];
  sidebarEntries.value = [];
  layout.value = desk(v("b1", BROWSER), v("n1", NOTES));
  protection.value = null;
  paletteOpen.value = false;
  confirmDlg.value = null;
  labDeskTab.value = true;
  wireDeskTab();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetDeskTabForTests();
  resetRecdoForTests();
  labDeskTab.value = false;
  confirmDlg.value = null;
  apps.value = [];
  sidebarEntries.value = [];
  layout.value = { mode: 1, items: [] };
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a top-bar action button's press is a step", () => {
  it("counts like a run from the command bar, so a move can mix both, and Tab repeats it through the ordinary path", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await pressed(TIDY);
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    await pressed(TIDY);
    expect(deskTabLog.value.steps.map((s) => (s.kind === "action" ? s.action : s.url))).toEqual(["notes.appendLine.v1", "notes.tidy.v1", "notes.appendLine.v1", "notes.tidy.v1"]);
    mount();
    expect(ghostLines()).toEqual(["Add a line with “Row 5”", "Tidy the list"]);
    invoked = [];
    await act(async () => { await finishDeskTab(); });
    expect(invoked).toEqual([{ action: "notes.appendLine.v1", input: { list: "Groceries", text: "Row 5" } }, { action: "notes.tidy.v1", input: { list: "Groceries" } }]);
  });

  it("one that asked first (the strip's confirm step) breaks the move, and nothing is heard with the lab off", async () => {
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(deskTabNext.value).not.toBeNull();
    await act(async () => { await pressTopbarAction(NOTES, { ...TIDY, confirm: "Tidy the whole list?" }); });
    expect(confirmDlg.value?.title).toBe("Tidy");
    await act(async () => { await confirmDlg.value?.run(); await Promise.resolve(); });
    expect(deskTabLog.value.steps).toEqual([]);
    expect(deskTabNext.value).toBeNull();
    labDeskTab.value = false;
    await pressed(TIDY);
    await pressed(TIDY);
    expect(deskTabLog.value.steps).toEqual([]);
  });
});

describe("Undo of a finished move", () => {
  it("runs the app's own undo from the action's answer, on the person's press, and starts the log afresh", async () => {
    outputs["notes.appendLine.v1"] = { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1", expectedUpdatedAt: 5 }, title: "Put the list back as it was" } };
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(true);
    expect(ghost()?.textContent).toContain("Done: Add a line with “Row 5”");
    expect(ghost()?.textContent).toContain("Put the list back as it was");
    expect(said.at(-1)).toContain("Undo is on screen");
    expect(paletteCommands().filter((c) => c.name.startsWith("desktab.")).map((c) => c.title)).toEqual(["Undo the repeated move"]);
    invoked = [];
    await act(async () => { byText("Undo")?.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(invoked).toEqual([{ action: "notes.revisions.restore.v1", input: { id: "n_1", expectedUpdatedAt: 5 } }]);
    mount();
    expect(ghost()?.textContent).toContain("Undone: Put the list back as it was");
    expect(byText("Undo")).toBeUndefined();
    expect(deskTabLog.value.steps).toEqual([]);
    expect(said.at(-1)).toBe("Undone: Put the list back as it was.");
    // Used up: a second press does nothing.
    expect(await undoDeskTab()).toBe(false);
    expect(invoked).toHaveLength(1);
  });

  it("the lab turned off with Undo on offer: nothing offered, ⌘Z and the command bar do nothing", async () => {
    outputs["notes.appendLine.v1"] = { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1", expectedUpdatedAt: 5 }, title: "Put the list back as it was" } };
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(true);
    invoked = [];
    act(() => { labDeskTab.value = false; });
    expect(deskTabUndo.value).toBeNull();
    expect(deskTabDone.value).toBeNull();
    expect(paletteCommands().filter((c) => c.name.startsWith("desktab."))).toEqual([]);
    expect(await undoDeskTab()).toBe(false);
    expect(invoked).toEqual([]);
  });

  it("⌘Z undoes while the Done line shows, but not from a text field; the command bar's row does the same", async () => {
    outputs["notes.appendLine.v1"] = { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1" } } };
    await moveOnce();
    invoked = [];
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    const typed = await keyZ();
    expect(typed.defaultPrevented).toBe(false);
    expect(invoked).toEqual([]);
    field.remove();
    const other = await keyZ(MAC ? { ctrlKey: true } : { metaKey: true });
    expect(other.defaultPrevented).toBe(false);
    const ev = await keyZ();
    expect(ev.defaultPrevented).toBe(true);
    expect(invoked).toEqual([{ action: "notes.revisions.restore.v1", input: { id: "n_1" } }]);
    // The bar's row, on another move.
    resetDeskTabForTests();
    setDeskTabDeps({ invoke: async (r) => { invoked.push(r); return { status: "ok", output: outputs[r.action] ?? {}, invocation: "i" } as InvokeResponse; }, now: () => clock, announce: () => {}, toast: () => 1 });
    wireDeskTab();
    invoked = [];
    await moveOnce();
    expect(runCommand(DESKTAB_UNDO)).toBe(true);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(invoked.map((r) => r.action)).toEqual(["notes.appendLine.v1", "notes.revisions.restore.v1"]);
  });

  it("an answer with no undo: the Done line says it can't be undone and offers nothing, and ⌘Z is left alone", async () => {
    await moveOnce();
    expect(deskTabUndo.value).toEqual({ ok: false, why: "Notes gave no way to take back “Add a line”" });
    expect(ghost()?.textContent).toContain("It can't be undone: Notes gave no way to take back “Add a line”.");
    expect(byText("Undo")).toBeUndefined();
    expect(said.at(-1)).toContain("It can't be undone");
    invoked = [];
    const ev = await keyZ();
    expect(ev.defaultPrevented).toBe(false);
    expect(invoked).toEqual([]);
    expect(runCommand(DESKTAB_UNDO)).toBe(false);
  });

  it("an undo that deletes is never run by Tab: that move can't be undone here", async () => {
    outputs["notes.appendLine.v1"] = { undo: { action: "notes.delete.v1", input: { id: "n_1" }, title: "Move it to Trash" } };
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(false);
    expect(ghost()?.textContent).toContain("a step Tab never runs");
    expect(await undoDeskTab()).toBe(false);
    expect(invoked.map((r) => r.action)).not.toContain("notes.delete.v1");
  });

  it("an undo naming an action its app does not list, or one with a secret in it, is no undo", async () => {
    outputs["notes.appendLine.v1"] = { undo: { action: "mail.send.v1", input: {} } };
    await moveOnce();
    expect(deskTabUndo.value).toEqual({ ok: false, why: "Notes no longer lists the action that takes back “Add a line”" });
    resetDeskTabForTests();
    setDeskTabDeps({ invoke: async () => ({ status: "ok", output: { undo: { action: "notes.revisions.restore.v1", input: { password: "hunter2" } } }, invocation: "i" }) as InvokeResponse, now: () => clock, announce: () => {}, toast: () => 1 });
    wireDeskTab();
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(false);
  });

  it("a page Tab opened in a tab of its own: Undo closes that tab, and only that one", async () => {
    mount();
    const go = (rows: SbEntry[]) => { act(() => { sidebarEntries.value = rows; }); observeDeskTab(layout.value, entries.value, clock); tick(9_000); };
    go([tab("t1", "https://ex.com/issues/41")]);
    go([tab("t1", "https://ex.com/issues/42")]);
    mount();
    await act(async () => { await finishDeskTab(); });
    expect(opened).toEqual([{ appId: BROWSER, viewId: "main", instance: "b1", params: { url: "https://ex.com/issues/43" } }]);
    mount();
    expect(ghost()?.textContent).toContain("Close ex.com/issues/43 in Browser");
    act(() => { sidebarEntries.value = [tab("t1", "https://ex.com/issues/42"), tab("t2", "https://ex.com/issues/43")]; });
    const ev = await keyZ();
    expect(ev.defaultPrevented).toBe(true);
    expect(closed).toEqual(["t2"]);
    expect(deskTabDone.value).toBe("Close ex.com/issues/43 in Browser");
  });

  it("a page that went to a tab already open has no reverse; a tab Mini cannot find is left open and said so", async () => {
    mount();
    const go = (rows: SbEntry[]) => { act(() => { sidebarEntries.value = rows; }); observeDeskTab(layout.value, entries.value, clock); tick(9_000); };
    go([tab("t1", "https://ex.com/issues/41"), tab("t9", "https://ex.com/issues/43")]);
    go([tab("t1", "https://ex.com/issues/42"), tab("t9", "https://ex.com/issues/43")]);
    await act(async () => { await finishDeskTab(); });
    expect(deskTabUndo.value?.ok).toBe(false);
    expect(deskTabUndo.value && !deskTabUndo.value.ok ? deskTabUndo.value.why : "").toContain("already open");
    // Another move, where the new tab never shows up in the sidebar.
    resetDeskTabForTests();
    setDeskTabDeps({ open: () => "b1", closeTab: async (e) => { closed.push(e.id); }, now: () => clock, announce: (t) => { said.push(t); }, toast: () => 1 });
    wireDeskTab();
    go([tab("t1", "https://ex.com/issues/51")]);
    go([tab("t1", "https://ex.com/issues/52")]);
    await act(async () => { await finishDeskTab(); });
    expect(deskTabUndo.value?.ok).toBe(true);
    expect(await undoDeskTab()).toBe(false);
    expect(closed).toEqual([]);
    expect(said.at(-1)).toContain("left it open");
  });

  it("the Undo goes once the person does something else, and with the Done line's time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    outputs["notes.appendLine.v1"] = { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1" } } };
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(true);
    await ran(APPEND, { list: "Other", text: "x" });
    expect(deskTabUndo.value).toBeNull();
    expect(deskTabDone.value).toBeNull();
    resetDeskTabForTests();
    setDeskTabDeps({ invoke: async (r) => ({ status: "ok", output: outputs[r.action] ?? {}, invocation: "i" }) as InvokeResponse, now: () => clock, announce: () => {}, toast: () => 1 });
    wireDeskTab();
    await moveOnce();
    expect(deskTabUndo.value?.ok).toBe(true);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 10); });
    expect(deskTabUndo.value).toBeNull();
    expect(await undoDeskTab()).toBe(false);
  });

  it("the key rule: ⌘Z on a Mac, Ctrl+Z elsewhere, only when offered and not blocked", () => {
    const k = (extra: Partial<KeyboardEvent>) => ({ key: "z", repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, ...extra });
    expect(deskTabUndoKey(k({ metaKey: true }), true, true, false)).toBe(true);
    expect(deskTabUndoKey(k({ ctrlKey: true }), false, true, false)).toBe(true);
    expect(deskTabUndoKey(k({ key: "Z", metaKey: true }), true, true, false)).toBe(true);
    expect(deskTabUndoKey(k({ metaKey: true, shiftKey: true }), true, true, false)).toBe(false);
    expect(deskTabUndoKey(k({ ctrlKey: true }), true, true, false)).toBe(false);
    expect(deskTabUndoKey(k({ metaKey: true }), true, false, false)).toBe(false);
    expect(deskTabUndoKey(k({ metaKey: true }), true, true, true)).toBe(false);
    expect(deskTabUndoKey(k({ metaKey: true, repeat: true }), true, true, false)).toBe(false);
  });
});
