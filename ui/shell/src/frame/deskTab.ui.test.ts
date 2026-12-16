// @vitest-environment happy-dom
// Tab for the desk (Labs), in the shell: with the switch off nothing is heard and nothing shows. On, it hears the actions run from
// the command bar through Recipes by doing's own hook (no recorder of its own) and the pages opened in a Browser pane through its
// desk watcher; after the same move twice the third shows as a faint ghost in the pane it would land in, with "Tab to finish, Esc
// to ignore". Tab does exactly one move and stops; a held Tab does nothing more; Esc ignores it for good. It never offers a step
// that sends, deletes, posts or approves, nor one whose pane has gone; a step that did not run, or held a secret, breaks the move;
// and locking Mini or turning the lab off forgets everything. Nothing is written to storage.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import type { ActionSeen } from "../state/recdo";
import { PROBLEM_MS, deskTabClock, deskTabDone, deskTabLog, deskTabNext, deskTabProblem, finishDeskTab, observeDeskTab, resetDeskTabForTests, setDeskTabDeps, wireDeskTab } from "../state/deskTabStore";
import { labDeskTab } from "../state/labs";
import type { ShellLayout, ViewItem } from "../state/layout";
import { protection } from "../state/lock";
import { noteRecdoAction, resetRecdoForTests, setRecdoDeps } from "../state/recdoStore";
import { entries, sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import type { OpenRequest } from "../state/store";
import { apps, layout, paletteOpen } from "../state/store";
import { DESKTAB_FINISH, DESKTAB_IGNORE } from "./deskTabCommands";
import { paletteCommands, runCommand } from "./commands";
import { DESK_TAB_HOLD, DeskTabMount, deskTabKey, keysBlocked } from "./DeskTab";
import { FRESH_MS } from "../state/deskTab";
import { LIFTABLE_REASONS, OVERLAY_BOX_SELECTOR, occlusionReasons } from "../state/occlusion";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const MAIL = "dev.mini.mail";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const v = (id: string, appId: string, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const desk = (...items: ViewItem[]): ShellLayout => ({ mode: Math.min(3, Math.max(1, items.length)) as 1 | 2 | 3, items });
const row = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url, state: { active: true }, ...extra });
const APPEND = { appId: NOTES, appName: "Notes", id: "notes.appendLine.v1", title: "Add a line", sideEffect: "local", schema: { type: "object", properties: { list: { type: "string" }, text: { type: "string" } } } };
const SEND = { appId: MAIL, appName: "Mail", id: "mail.send.v1", title: "Send", sideEffect: "external", schema: { type: "object", properties: { to: { type: "string" }, text: { type: "string" } } } };
const LOGIN = { appId: NOTES, appName: "Notes", id: "notes.unlock.v1", title: "Unlock a note", sideEffect: "local", schema: { type: "object", properties: { note: { type: "string" }, password: { type: "string" } } } };

let invoked: InvokeRequest[] = [];
let opened: OpenRequest[] = [];
let said: string[] = [];
let answer: InvokeResponse["status"] = "ok";
let clock = Date.UTC(2026, 11, 9, 9, 0);
let root: HTMLElement;

const tick = (ms: number) => { clock += ms; };
/** A run from the command bar, heard through the shell's one hook. */
async function ran(a: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] = "ok") {
  await act(async () => { await noteRecdoAction(a, input, status); });
  tick(5_000);
}
const ghost = () => root.querySelector<HTMLElement>(".desktab");
const ghostLines = () => [...root.querySelectorAll(".desktab-ghost")].map((e) => e.textContent);
const byText = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const key = async (k: string, extra: KeyboardEventInit = {}) => {
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra })); await Promise.resolve(); await Promise.resolve(); });
};
const keyUp = async (k: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true })); }); };
const rows = () => paletteCommands().filter((c) => c.name.startsWith("desktab.")).map((c) => c.title);
const mount = () => act(() => { render(h(DeskTabMount, {}), root); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetRecdoForTests();
  resetDeskTabForTests();
  invoked = []; opened = []; said = []; answer = "ok";
  clock = Date.UTC(2026, 11, 9, 9, 0);
  setRecdoDeps({ actions: async () => [{ ...APPEND, input: APPEND.schema, handler: "worker" }] as never, now: () => clock, announce: () => {} });
  setDeskTabDeps({
    invoke: async (r) => { invoked.push(r); return (answer === "pending" ? { status: "pending", request: "rq1" } : answer === "ok" ? { status: "ok", output: {}, invocation: "i1" } : { status: answer, error: { message: "No." } }) as InvokeResponse; },
    open: (r) => { opened.push(r); return r.instance ?? "x"; },
    announce: (t) => { said.push(t); },
    toast: () => 1,
    now: () => clock,
  });
  apps.value = [app(BROWSER, "Browser"), app(NOTES, "Notes"), app(MAIL, "Mail")];
  sidebarEntries.value = [];
  layout.value = desk(v("b1", BROWSER), v("n1", NOTES));
  protection.value = null;
  paletteOpen.value = false;
  labDeskTab.value = false;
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
  protection.value = null;
  apps.value = [];
  sidebarEntries.value = [];
  layout.value = { mode: 1, items: [] };
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("with the lab off", () => {
  it("hears nothing, shows nothing, lists nothing, and Tab is left alone", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(deskTabLog.value.steps).toEqual([]);
    expect(ghost()).toBeNull();
    expect(rows()).toEqual([]);
    const ev = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(runCommand(DESKTAB_FINISH)).toBe(false);
    expect(invoked).toEqual([]);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { act(() => { labDeskTab.value = true; }); });

  it("after the same command twice with the next row, the third is a faint ghost in Notes' pane, and the command bar lists it", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    expect(ghost()).toBeNull();
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    expect(ghost()).not.toBeNull();
    expect(ghostLines()).toEqual(["Add a line with “Row 5”"]);
    expect(ghost()?.textContent).toContain("Tab to finish, Esc to ignore");
    expect(ghost()?.textContent).toContain("never sends, deletes, posts or approves");
    expect(deskTabNext.value?.pane).toBe("n1");
    expect(rows()).toEqual(["Finish the repeated move", "Ignore the repeated move"]);
    expect(invoked).toEqual([]);
  });

  it("Tab does exactly one move, through the ordinary action path, and stops; a held Tab does nothing more", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    await key("Tab");
    expect(invoked).toEqual([{ action: "notes.appendLine.v1", input: { list: "Groceries", text: "Row 5" } }]);
    expect(deskTabDone.value).toBe("Add a line with “Row 5”");
    mount();
    expect(ghost()?.textContent).toContain("Done: Add a line with “Row 5”");
    expect(said.at(-1)).toContain("stopped there");
    // Held down: repeats are ignored, and so is a second press before the key comes up.
    await key("Tab", { repeat: true });
    await act(async () => { vi.advanceTimersByTime(3_000); });
    mount();
    expect(ghostLines()).toEqual(["Add a line with “Row 6”"]);
    await key("Tab", { repeat: true });
    await key("Tab");
    expect(invoked).toHaveLength(1);
    await keyUp("Tab");
    await key("Tab");
    expect(invoked.map((r) => (r.input as { text: string }).text)).toEqual(["Row 5", "Row 6"]);
  });

  it("Esc ignores that move for good, and Tab then goes on as usual; a new move is offered again", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    await key("Escape");
    mount();
    expect(ghost()).toBeNull();
    expect(said.at(-1)).toContain("Ignored");
    const ev = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    await ran(APPEND, { list: "Groceries", text: "Row 5" });
    mount();
    expect(ghostLines()).toEqual(["Add a line with “Row 6”"]);
  });

  it("the buttons and the command bar do the same; Ignore by name", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    await act(async () => { byText("Finish")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(invoked).toHaveLength(1);
    resetDeskTabForTests();
    setDeskTabDeps({ invoke: async (r) => { invoked.push(r); return { status: "ok", output: {}, invocation: "i" } as InvokeResponse; }, now: () => clock, announce: () => {}, toast: () => 1 });
    wireDeskTab();
    await ran(APPEND, { list: "Groceries", text: "Row 7" });
    await ran(APPEND, { list: "Groceries", text: "Row 8" });
    expect(runCommand(DESKTAB_IGNORE)).toBe(true);
    expect(deskTabNext.value).toBeNull();
    expect(invoked).toHaveLength(1);
  });

  it("keys are not taken while the command bar is open or a text field has the keyboard", async () => {
    expect(deskTabKey({ key: "Tab", repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false }, true, true)).toBeNull();
    expect(deskTabKey({ key: "Tab", repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: true, isComposing: false, defaultPrevented: false }, true, false)).toBeNull();
    expect(deskTabKey({ key: "Escape", repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false }, false, false)).toBe("ignore");
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    paletteOpen.value = true;
    await key("Tab");
    paletteOpen.value = false;
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    await key("Tab");
    input.remove();
    expect(invoked).toEqual([]);
  });

  it("leaves editor and composing keys alone until focus returns to the shell, then Escape ignores the ghost", async () => {
    const fixtureId = "dev.fixture.scratchpad";
    const mockLayout = desk(v("fixture-pane", fixtureId));
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.tabIndex = 0;
    const shellButton = document.createElement("button");
    shellButton.textContent = "Fictional shell control";
    document.body.append(editor, shellButton);
    const transport = vi.mocked(globalThis.fetch); // The existing per-test offline mock.
    const writes = vi.spyOn(Storage.prototype, "setItem");
    const removes = vi.spyOn(Storage.prototype, "removeItem");
    const press = (target: HTMLElement, name: string, isComposing = false) => {
      const event = new KeyboardEvent("keydown", { key: name, isComposing, bubbles: true, cancelable: true });
      act(() => { target.dispatchEvent(event); });
      return event;
    };

    try {
      const fictional = { kind: "action" as const, appId: fixtureId, appName: "Fictional scratchpad",
        action: "scratchpad.appendLine.v1", title: "Add a line", sideEffect: "local" };
      act(() => {
        apps.value = [app(fixtureId, "Fictional scratchpad")];
        layout.value = mockLayout;
        deskTabClock.value = clock;
        deskTabLog.value = { steps: [
          { ...fictional, at: clock - 10_000, input: { text: "Row 3" } },
          { ...fictional, at: clock - 5_000, input: { text: "Row 4" } },
        ] };
      });
      mount();
      expect(ghostLines()).toEqual(["Add a line with “Row 5”"]);
      const offer = deskTabNext.value;

      act(() => editor.focus());
      expect(document.activeElement).toBe(editor);
      for (const composing of [false, true]) {
        expect(press(editor, "Tab", composing).defaultPrevented).toBe(false);
        expect(press(editor, "Escape", composing).defaultPrevented).toBe(false);
      }
      expect(deskTabNext.value).toBe(offer);
      expect(document.activeElement).toBe(editor);

      act(() => shellButton.focus());
      expect(document.activeElement).toBe(shellButton);
      expect(press(shellButton, "Tab", true).defaultPrevented).toBe(false);
      expect(press(shellButton, "Escape", true).defaultPrevented).toBe(false);
      expect(deskTabNext.value).toBe(offer);
      expect(press(shellButton, "Escape").defaultPrevented).toBe(true);
      expect(ghost()).toBeNull();
      expect(press(shellButton, "Tab").defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(shellButton);
      expect(layout.value).toBe(mockLayout);

      expect(invoked).toEqual([]);
      expect(opened).toEqual([]);
      expect(transport).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
      expect(removes).not.toHaveBeenCalled();
    } finally {
      writes.mockRestore();
      removes.mockRestore();
      editor.remove();
      shellButton.remove();
    }
  });

  it("never offers a move that sends, and a step that did not run or held a password breaks the move", async () => {
    mount();
    await ran(SEND, { to: "me@example.com", text: "Row 1" });
    await ran(SEND, { to: "me@example.com", text: "Row 2" });
    mount();
    expect(ghost()).toBeNull();
    expect(deskTabNext.value).toBeNull();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" }, "denied");
    expect(deskTabLog.value.steps).toEqual([]);
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(LOGIN, { note: "n", password: "hunter2" });
    expect(deskTabLog.value.steps).toEqual([]);
    expect(JSON.stringify(deskTabLog.value)).not.toContain("hunter2");
  });

  it("only in panes still on the desk: with Notes gone, nothing is offered", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(deskTabNext.value).not.toBeNull();
    act(() => { layout.value = desk(v("b1", BROWSER)); });
    expect(deskTabNext.value).toBeNull();
    expect(await finishDeskTab()).toBe(false);
    expect(invoked).toEqual([]);
  });

  it("the next page in the same Browser pane, from what the desk watcher saw; Tab opens it in that pane", async () => {
    mount();
    const go = (url: string) => { act(() => { sidebarEntries.value = [row("t1", url)]; }); observeDeskTab(layout.value, entries.value, clock); tick(9_000); };
    go("https://ex.com/issues/41");
    go("https://ex.com/issues/42");
    mount();
    expect(ghostLines()).toEqual(["Open ex.com/issues/43 in Browser"]);
    expect(deskTabNext.value?.pane).toBe("b1");
    await key("Tab");
    expect(opened).toEqual([{ appId: BROWSER, viewId: "main", instance: "b1", params: { url: "https://ex.com/issues/43" } }]);
    // The Browser reporting the same page later is not a second step.
    go("https://ex.com/issues/43");
    expect(deskTabLog.value.steps.map((s) => (s.kind === "navigate" ? s.url : ""))).toEqual(["https://ex.com/issues/41", "https://ex.com/issues/42", "https://ex.com/issues/43"]);
  });

  it("an approval stops the move there, and says so", async () => {
    answer = "pending";
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    await act(async () => { await finishDeskTab(); });
    expect(invoked).toHaveLength(1);
    expect(said.at(-1)).toContain("waits for your approval");
    expect(deskTabNext.value).toBeNull();
  });

  it("a press that stopped short keeps saying why on screen after the ghost has gone, until the next step or a while has passed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answer = "pending";
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    await act(async () => { await finishDeskTab(); });
    mount();
    expect(deskTabNext.value).toBeNull();
    expect(ghost()?.hasAttribute("data-stopped")).toBe(true);
    expect(ghost()?.textContent).toContain("waits for your approval");
    expect(root.querySelector("button")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(PROBLEM_MS + 10); });
    mount();
    expect(ghost()).toBeNull();
  });

  it("why the last press stopped goes when the person does something else", async () => {
    answer = "pending";
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    await act(async () => { await finishDeskTab(); });
    expect(deskTabProblem.value).toContain("waits for your approval");
    answer = "ok";
    await ran(APPEND, { list: "Chores", text: "Sweep" });
    expect(deskTabProblem.value).toBeNull();
  });

  it("says aloud that a ghost has come, once per move", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    expect(said).toEqual([]);
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Add a line with “Row 5”");
    expect(said[0]).toContain("Tab finishes it and Escape ignores it");
    mount();
    expect(said).toHaveLength(1);
  });

  it("on the ghost's own buttons Tab moves the focus as usual and Esc still ignores; a menu or a dialog keeps both keys", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    byText("Finish")?.focus();
    expect(keysBlocked("Tab")).toBe(true);
    expect(keysBlocked("Escape")).toBe(false);
    await key("Tab");
    expect(invoked).toEqual([]);
    (document.activeElement as HTMLElement).blur();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);
    expect(keysBlocked("Tab")).toBe(true);
    expect(keysBlocked("Escape")).toBe(true);
    await key("Tab");
    await key("Escape");
    menu.remove();
    expect(invoked).toEqual([]);
    expect(deskTabNext.value).not.toBeNull();
    expect(keysBlocked("Tab")).toBe(false);
  });

  it("a Tab still held after the finish does not walk the focus away", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    mount();
    await key("Tab");
    expect(invoked).toHaveLength(1);
    const held = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, repeat: true });
    await act(async () => { window.dispatchEvent(held); });
    expect(held.defaultPrevented).toBe(true);
    await keyUp("Tab");
    const fresh = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(fresh); });
    expect(fresh.defaultPrevented).toBe(false);
  });

  it("the lab turned off while a step runs: nothing is said or shown after, and no further step runs", async () => {
    mount();
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    said = [];
    let release: (r: InvokeResponse) => void = () => {};
    setDeskTabDeps({ invoke: (r) => { invoked.push(r); return new Promise<InvokeResponse>((res) => { release = res; }); } });
    let p: Promise<boolean> = Promise.resolve(false);
    await act(async () => { p = finishDeskTab(); await Promise.resolve(); });
    act(() => { labDeskTab.value = false; });
    await act(async () => { release({ status: "ok", output: {} } as never); await p; });
    mount();
    expect(await p).toBe(false);
    expect(deskTabDone.value).toBeNull();
    expect(deskTabProblem.value).toBeNull();
    expect(said).toEqual([]);
    expect(ghost()).toBeNull();
  });

  it("a move that went stale while the machine slept is not run by a late press", async () => {
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(deskTabNext.value).not.toBeNull();
    tick(FRESH_MS + 60_000);
    let ok = true;
    await act(async () => { ok = await finishDeskTab(); });
    expect(ok).toBe(false);
    expect(invoked).toEqual([]);
  });

  it("an action whose app said nothing about what it changes is never offered", async () => {
    const BARE = { ...APPEND, sideEffect: undefined };
    await ran(BARE as never, { list: "Groceries", text: "Row 3" });
    await ran(BARE as never, { list: "Groceries", text: "Row 4" });
    expect(deskTabNext.value).toBeNull();
  });

  it("locking Mini or turning the lab off forgets the session's log; nothing is written to storage", async () => {
    const before = localStorage.length;
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    await ran(APPEND, { list: "Groceries", text: "Row 4" });
    expect(deskTabLog.value.steps).toHaveLength(2);
    act(() => { protection.value = { state: "locked" } as never; });
    expect(deskTabLog.value.steps).toEqual([]);
    act(() => { protection.value = null; });
    await ran(APPEND, { list: "Groceries", text: "Row 3" });
    expect(deskTabLog.value.steps).toHaveLength(1);
    act(() => { labDeskTab.value = false; });
    expect(deskTabLog.value.steps).toEqual([]);
    expect(localStorage.length).toBe(before);
  });

  it("over a native page the ghost is a small liftable box, and away from a desktop that lifts it never turns the page into a picture", async () => {
    expect(LIFTABLE_REASONS.has(DESK_TAB_HOLD)).toBe(true);
    expect(OVERLAY_BOX_SELECTOR).toContain(".desktab");
    const page = document.createElement("iframe");
    page.setAttribute("data-native", "");
    page.setAttribute("data-item", "n1");
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(page);
    const real = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) { return this.classList.contains("desktab") ? ({ left: 12, top: 400, right: 392, bottom: 588, width: 380, height: 188, x: 12, y: 400, toJSON: () => ({}) } as DOMRect) : real.call(this); };
    try {
      mount();
      await ran(APPEND, { list: "Groceries", text: "Row 3" });
      await ran(APPEND, { list: "Groceries", text: "Row 4" });
      mount();
      mount();
      expect(ghost()).not.toBeNull();
      expect(occlusionReasons.value).not.toContain(DESK_TAB_HOLD);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = real;
      page.remove();
    }
  });
});
