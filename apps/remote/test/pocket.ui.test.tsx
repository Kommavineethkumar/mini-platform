// @vitest-environment happy-dom
// Pocket Mini on the phone remote (Labs: labsPocket): the button, the fan on its arc, keys, back, docking, the search
// sheet, and that every press goes through the bar's own launcher.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { REMOTE_BOOTSTRAP_META, type RemoteCommand, type RemoteSnapshot } from "../src/protocol";
import type { LinkEnv, LinkSource, RemoteSource, SourceListener } from "../src/client";
import { POCKET_PREFS_KEY, POCKET_USE_KEY } from "../src/pocket";
import { RemoteApp, mount as mountRemote } from "../src/ui/App";
// The phone view is loaded on demand in the app; loading it here first keeps that wait short and steady.
import "../src/ui/Mobile";
import type { PrefStore } from "../src/ui/state";
import { app as fixtureApp, NOTES_SVG, REMOTE, snapshot as fixtureSnapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & Element>(sel) as unknown as T | null;
/** The element, or a failed test that says which one was missing. */
function must<T>(v: T | null | undefined, what = "element"): T {
  if (v === null || v === undefined) throw new Error(`no ${what}`);
  return v;
}
const stops = () => [...host.querySelectorAll<HTMLButtonElement>(".pocket-stop")];
const kk = () => must($<HTMLButtonElement>(".pocket-k"), "Pocket button");
const stop = (i: number) => must(stops()[i], `stop ${i}`);

function snap(on: boolean, shell: Partial<RemoteSnapshot["shell"]> = {}, over: Partial<RemoteSnapshot> = {}): RemoteSnapshot {
  const base = fixtureSnapshot(over, shell);
  const remote = { ...REMOTE, settingsValues: { ...REMOTE.settingsValues, labsPocket: on } };
  return { ...base, contextBoundActions: true, apps: base.apps.map((a) => (a.id === REMOTE.id ? remote : a)) } as RemoteSnapshot;
}

let listener: SourceListener | null = null;
let sent: RemoteCommand[] = [];
const source: RemoteSource = {
  via: "relay",
  start(l) { listener = l; l.state("live"); return () => { listener = null; }; },
  send: vi.fn(async (cmd: RemoteCommand) => { sent.push(cmd); return { ok: true, status: "ok" as const }; }),
  refresh: async () => {},
};
const store: PrefStore = { load: async () => ({}), savePref: async () => {}, savePins: async () => {} };

async function mountWith(s: RemoteSnapshot) {
  await act(async () => { render(<RemoteApp source={source} store={store} />, host); });
  await act(async () => { listener?.snapshot(s); });
  // The phone view is loaded on demand: wait until it is on screen.
  for (let i = 0; i < 100 && !host.querySelector(".m-strip"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(host.querySelector(".m-strip")).not.toBeNull();
}
const push = async (s: RemoteSnapshot) => { await act(async () => { listener?.snapshot(s); }); await flush(); };

function quietSearchSnapshot(): RemoteSnapshot {
  const base = snap(true);
  return { ...base, apps: base.apps.map((a) => ({
    ...a,
    widgets: [],
    settingsValues: a.id === REMOTE.id ? { ...a.settingsValues, hapticFeedback: false } : a.settingsValues,
  })) };
}

function stubSearchHistory() {
  // A no-op push must not inherit a Pocket entry from a previous test in the shared document.
  const state = vi.spyOn(history, "state", "get").mockReturnValue(null);
  const pushHistory = vi.spyOn(history, "pushState").mockImplementation(() => {});
  const back = vi.spyOn(history, "back").mockImplementation(() => {});
  return { back, restore: () => { pushHistory.mockRestore(); back.mockRestore(); state.mockRestore(); } };
}

beforeEach(() => { sent = []; try { localStorage.clear(); } catch { /* ignore */ } });
afterEach(async () => { await act(async () => { render(null, host); }); vi.clearAllMocks(); });

describe("Pocket Mini on the phone remote", () => {
  it("is not there while the switch is off", async () => {
    await mountWith(snap(false));
    expect($(".remote")?.getAttribute("data-layout")).toBe("mobile");
    expect($(".pocket-k")).toBeNull();
  });

  it("fans out the bar's likeliest commands for the followed app, search last, with names and keys round the arc", async () => {
    await mountWith(snap(true));
    const b = kk();
    expect(b.getAttribute("aria-label")).toBe("Commands for Notes");
    // A phone has no ⌘ key: the button shows an icon, not a keyboard shortcut.
    expect(b.textContent).not.toContain("⌘K");
    expect(b.querySelector("svg")).not.toBeNull();
    expect(b.getAttribute("aria-expanded")).toBe("false");
    await click(b);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    // A fieldset: a group, named for the app.
    expect($(".pocket-arc")?.tagName).toBe("FIELDSET");
    expect($(".pocket-arc")?.getAttribute("aria-label")).toBe("Commands for Notes");
    expect(stops().map((s) => s.querySelector(".pocket-label")?.textContent)).toEqual(["New note", "Sync notes", "Empty trash", "Search Notes"]);
    // Each stop is a button with a name and a description; the keyboard lands on the first.
    expect(stops().every((s) => s.tagName === "BUTTON" && s.getAttribute("aria-describedby"))).toBe(true);
    expect(document.getElementById(must(stop(2).getAttribute("aria-describedby")))?.textContent).toBe("Asks once before it runs");
    expect(document.activeElement).toBe(stops()[0]);
    // A right thumb: the arc climbs up and to the right, so Up moves on and Down wraps back.
    await key(stop(0), "ArrowUp");
    expect(document.activeElement).toBe(stops()[1]);
    await key(stop(1), "End");
    expect(document.activeElement).toBe(stops()[3]);
    await key(stop(3), "ArrowUp");
    expect(document.activeElement).toBe(stops()[0]);
    expect(stops().filter((s) => s.tabIndex === 0)).toHaveLength(1);
    // Escape closes and gives the keyboard back to the button.
    await key(stop(0), "Escape");
    expect($(".pocket-arc")).toBeNull();
    expect(document.activeElement).toBe(kk());
  });

  it("runs a stop through the bar's own launcher, and a risky one asks first", async () => {
    await mountWith(snap(true));
    await click(kk());
    await click(stop(1));
    expect($(".pocket-arc")).toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action")).toEqual([expect.objectContaining({ op: "invoke_action", action: "notes.sync.v1", input: {} })]);
    // Empty trash is destructive: the bar's sheet asks before anything is sent.
    await click(kk());
    await click(stop(2));
    expect(sent.filter((c) => c.op === "invoke_action")).toHaveLength(1);
    expect(document.querySelector('[role="dialog"][aria-label="Empty trash"]')).not.toBeNull();
  });

  it("follows the pane: another app changes the fan, and an open fan closes rather than change under the thumb", async () => {
    await mountWith(snap(true));
    await click(kk());
    await push(snap(true, { activeAppId: "dev.mini.terminal" }));
    expect($(".pocket-arc")).toBeNull();
    expect($(".pocket .sr-only[aria-live]")?.textContent).toContain("Now on Terminal");
    expect(kk().getAttribute("aria-label")).toBe("Commands for Terminal");
    await click(kk());
    expect(stops().map((s) => s.querySelector(".pocket-label")?.textContent)).toEqual(["New tab", "Clear", "Search Terminal"]);
  });

  it.each([false, true])("returns focus when a shorter fan replaces the followed app (focus outside: %s)", async (outside) => {
    const mockHistory = stubSearchHistory();
    const laterFocus = document.createElement("button");
    document.body.append(laterFocus);
    try {
      await mountWith(quietSearchSnapshot());
      await click(kk());
      await key(stop(0), "End");
      expect(document.activeElement).toBe(stop(3));
      if (outside) laterFocus.focus();

      const before = quietSearchSnapshot();
      await push({ ...before, at: before.at + 1, shell: { ...before.shell, activeAppId: "dev.mini.terminal" } });
      expect($(".pocket-arc")).toBeNull();
      expect(kk().getAttribute("aria-label")).toBe("Commands for Terminal");
      expect(document.activeElement).toBe(outside ? laterFocus : kk());
      expect(sent).toEqual([]);
      expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
    } finally {
      laterFocus.remove();
      mockHistory.restore();
    }
  });

  it("back closes the fan first, and closing it another way takes its history entry off", async () => {
    await mountWith(snap(true));
    const back = vi.spyOn(history, "back");
    const pushState = vi.spyOn(history, "pushState");
    await click(kk());
    expect(pushState).toHaveBeenCalledTimes(1);
    await act(async () => { globalThis.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    await flush();
    expect($(".pocket-arc")).toBeNull();
    expect($(".pocket .sr-only[aria-live]")?.textContent).toBe("Back closed the fan.");
    expect(back).not.toHaveBeenCalled();
    // Opened again and closed with the button: the entry it pushed is taken back off.
    await click(kk());
    await click(kk());
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore(); pushState.mockRestore();
  });

  it("the last stop opens a search sheet of every bar command, keyboard in its field", async () => {
    await mountWith(snap(true));
    await click(kk());
    await click(stop(3));
    expect($(".pocket-arc")).toBeNull();
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Search Notes"]'), "search sheet");
    const field = must(dialog.querySelector<HTMLInputElement>("input[type=search]"), "search field");
    expect(document.activeElement).toBe(field);
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)).toEqual(["New note", "Sync notes", "Empty trash", "Create a note…, needs details", "Search notes…, needs details"]);
    await act(async () => { field.value = "sync"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)).toEqual(["Sync notes"]);
    await key(field, "Enter");
    expect(document.querySelector('[aria-label="Search Notes"]')).toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action").map((c) => (c as { action: string }).action)).toEqual(["notes.sync.v1"]);
    // An input action from the sheet opens the bar's form, and nothing is sent yet.
    await click(kk());
    await click(stop(3));
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".pocket-row")];
    await click(must(rows.find((r) => r.textContent?.includes("Create a note")), "Create a note row"));
    expect(document.querySelector('[role="dialog"][aria-label="Create a note"]')).not.toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action")).toHaveLength(1);
  });


  it.each([false, true])("keeps an explicit Pocket pin through a held pin load when changing apps (same pin saved: %s)", async (alreadyPinned) => {
    const mockHistory = stubSearchHistory();
    const prevWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 480 });
    const saved = { "dev.mini.terminal": ["terminal.clear.v1"], ...(alreadyPinned ? { "dev.mini.notes": ["notes.sync.v1"] } : {}) };
    let release!: (value: { pins: unknown }) => void;
    const pending = new Promise<{ pins: unknown }>(resolve => { release = resolve; });
    const savePins = vi.fn(async () => {});
    const heldStore = { load: vi.fn(() => pending), savePref: async () => {}, savePins };
    const localSource = { ...source, via: "mini" as const };
    const first = quietSearchSnapshot();
    const find = () => must($<HTMLInputElement>(".pocket-field"), "search field");
    const firstRow = () => $(".pocket-row-t")?.textContent;
    const search = async () => {
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      expect(document.activeElement === find()).toBe(true);
    };
    try {
      await act(async () => { render(<RemoteApp source={localSource} store={heldStore} />, host); });
      await push(first);
      for (let i = 0; i < 30 && !$(".pocket"); i++) await flush(1);
      expect($(".remote")?.getAttribute("data-layout")).toBe("mobile");
      await click(must($('button[aria-label="Pin Sync notes"]'), "pin Notes command"));
      expect($('button[aria-label="Unpin Sync notes"]')).toBeTruthy();
      await search();
      expect(firstRow(), "the optimistic pin is first before device preferences load").toBe("Sync notes");

      const next = { ...first, at: first.at + 1, shell: { ...first.shell, activeAppId: "dev.mini.terminal" } };
      await push(next);
      expect($(".pocket-sheet")).toBeNull();
      expect(kk().getAttribute("aria-label")).toBe("Commands for Terminal");
      await search();
      const terminalSearch = find();
      expect(savePins).not.toHaveBeenCalled();
      await act(async () => { release({ pins: saved }); await pending; });
      expect(document.activeElement === terminalSearch).toBe(true);
      expect(firstRow()).toBe("Clear the terminal screen");

      await push({ ...first, at: next.at + 1 });
      expect($(".pocket-sheet")).toBeNull();
      await search();
      expect(firstRow(), "the explicit pin survives hydration and following back to Notes").toBe("Sync notes");
      expect($('button[aria-label="Unpin Sync notes"]')).toBeTruthy();
      expect(savePins).toHaveBeenCalledExactlyOnceWith({ ...saved, "dev.mini.notes": ["notes.sync.v1"] });
      expect(sent).toEqual([]);
      expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
    } finally {
      release({ pins: saved });
      if (prevWidth) Object.defineProperty(window, "innerWidth", prevWidth);
      else Reflect.deleteProperty(window, "innerWidth");
      mockHistory.restore();
    }
  });

  it.each([false, true])("keeps a Pocket action draft through reconnection (context changes: %s)", async (changed) => {
    const history = stubSearchHistory();
    try {
      const before = quietSearchSnapshot();
      await mountWith(before);
      await click(kk());
      await click(stop(3));
      await click(must([...host.querySelectorAll(".pocket-row")].find((row) => row.textContent?.includes("Create a note")), "Create a note row"));
      const form = () => $('form[aria-label="Action: Create a note"]');
      const field = must(form()?.querySelector<HTMLTextAreaElement>("textarea"), "note text field");
      await act(async () => { field.value = "Keep this thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });

      // The snapshot can announce the disconnected desktop immediately before the transport status changes.
      await push({ ...before, hostOnline: false });
      expect(form()?.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
      await act(async () => { listener?.state("offline", "Your desktop is offline."); });
      await flush();
      // An implicit form submission can fire without clicking the submit button.
      await act(async () => { must(form()).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await flush();
      expect(form()?.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Keep this thought");
      expect(form()?.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
      expect(sent).toEqual([]);

      await act(async () => { listener?.state("reconnecting"); });
      await flush();
      expect(form()?.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
      await act(async () => {
        listener?.snapshot(changed ? { ...before, context: { ...before.context, workspace: "local:two" } } : before);
        listener?.state("live");
      });
      await flush();
      expect(sent).toEqual([]);
      if (changed) {
        expect(form()).toBeNull();
        expect($('.notice')?.textContent).toContain("workspace or project changed");
      } else {
        const submit = must(form()?.querySelector<HTMLButtonElement>("button[type=submit]"));
        expect(submit.disabled).toBe(false);
        await click(submit);
        expect(sent).toEqual([{ op: "invoke_action", action: "notes.create.v1", input: { text: "Keep this thought" } }]);
        expect(form()).toBeNull();
      }
    } finally {
      history.restore();
    }
  });

  it.each(["Enter", "Escape"])("lets the input method handle %s in Search before a deliberate key press", async (k) => {
    const mockHistory = stubSearchHistory();
    try {
      await mountWith(quietSearchSnapshot());
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const field = must($<HTMLInputElement>('.pocket-sheet input[type="search"]'), "Search field");
      await act(() => {
        field.value = "sync";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect($(".pocket-row-t")?.textContent).toBe("Sync notes");
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...ime });
        await act(() => { field.dispatchEvent(ev); });
        await flush();
        expect(sent).toEqual([]);
        expect(ev.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(field);
        expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
      }
      await key(field, k);
      expect($(".pocket-sheet")).toBeNull();
      expect(sent).toEqual(k === "Enter" ? [expect.objectContaining({ op: "invoke_action", action: "notes.sync.v1" })] : []);
    } finally { mockHistory.restore(); }
  });

  it.each([
    { outside: false, result: false },
    { outside: true, result: false },
    { outside: false, result: true },
  ])("closes Search when its app changes (focus outside: $outside; focused result: $result)", async ({ outside, result }) => {
    // Neither the browser's history nor a real transport is used in this fixture.
    const mockHistory = stubSearchHistory();
    const other = fixtureApp({ id: "dev.fixture.overview", name: "Fixture overview", iconSvg: NOTES_SVG });
    const onNotes = quietSearchSnapshot();
    const first = { ...onNotes, apps: [...onNotes.apps, other] };
    const next = {
      ...first,
      at: first.at + 1,
      shell: { ...first.shell, activeAppId: other.id, focusedItemId: "other", openViews: [
        ...first.shell.openViews.map((v) => ({ ...v, focused: false })),
        { id: "other", appId: other.id, viewId: "main", slot: "pane" as const, title: other.name, focused: true },
      ] },
    };
    const laterFocus = document.createElement("button");
    laterFocus.textContent = "Independent fixture control";
    document.body.append(laterFocus);

    try {
      await mountWith(first);
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const field = must($<HTMLInputElement>('.pocket-sheet input[type="search"]'), "Search field");
      expect(document.activeElement).toBe(field);
      await act(() => {
        field.value = result ? "sync" : "placeholder";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      if (result) must($<HTMLButtonElement>(".pocket-row"), "Sync notes row").focus();
      if (outside) laterFocus.focus();

      await push(next);
      expect($(".pocket-sheet")).toBeNull();
      expect(kk().getAttribute("aria-label")).toBe("Commands for Fixture overview");
      expect(sent).toEqual([]);
      expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
      expect(mockHistory.back).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(outside ? laterFocus : kk());
    } finally {
      laterFocus.remove();
      mockHistory.restore();
    }
  });

  it("keeps keyboard Tab inside the modal Search sheet until it closes", async () => {
    const mockHistory = stubSearchHistory();
    // The DOM fixture has no layout engine. Mark the modal's rendered controls as visible for the focus scope.
    const visible = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
    const tab = async (shiftKey = false) => {
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      await act(() => { document.activeElement?.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    try {
      await mountWith(quietSearchSnapshot());
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const dialog = must($<HTMLDivElement>(".pocket-sheet"), "Search sheet");
      const field = must(dialog.querySelector<HTMLInputElement>("input"), "Search field");
      const forget = must(dialog.querySelector<HTMLButtonElement>(".pocket-use button"), "Forget button");
      expect(document.activeElement).toBe(field);
      expect(await tab(true)).toBe(true);
      expect(document.activeElement).toBe(forget);
      expect(await tab()).toBe(true);
      expect(document.activeElement).toBe(field);
      expect(await tab()).toBe(false); // Internal navigation remains native.

      await key(field, "Escape");
      expect($(".pocket-sheet")).toBeNull();
      expect(document.activeElement).toBe(kk());
      expect(await tab()).toBe(false);
      expect(sent).toEqual([]);
    } finally { visible.mockRestore(); mockHistory.restore(); }
  });

  it("keeps the chosen result under keyboard focus when the followed bar reorders", async () => {
    const mockHistory = stubSearchHistory();
    try {
      const first = quietSearchSnapshot();
      await mountWith(first);
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".pocket-row")];
      const sync = must(rows().find((r) => r.textContent?.includes("Sync notes")), "Sync notes row");
      sync.focus();
      expect(document.activeElement).toBe(sync);

      await push({ ...first, at: first.at + 1, apps: first.apps.map((a) => a.id === "dev.mini.notes" ? { ...a, actions: [...a.actions].reverse() } : a) });
      expect(rows().map((r) => r.querySelector(".pocket-row-t")?.textContent).slice(0, 3)).toEqual(["New note", "Empty trash", "Sync notes"]);
      expect(document.activeElement?.textContent).toBe("Sync notes");
      expect(sent).toEqual([]);
      await click(must(document.activeElement, "focused result"));
      expect(sent).toEqual([expect.objectContaining({ op: "invoke_action", action: "notes.sync.v1" })]);
      expect(document.activeElement).toBe(kk());
    } finally { mockHistory.restore(); }
  });

  it.each([false, true])("returns focus when a chosen result disappears (focus moved elsewhere: %s)", async (outside) => {
    const mockHistory = stubSearchHistory();
    const laterFocus = document.createElement("button");
    document.body.append(laterFocus);
    try {
      const first = quietSearchSnapshot();
      await mountWith(first);
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const field = must($<HTMLInputElement>(".pocket-field"), "search field");
      const sync = must([...host.querySelectorAll<HTMLButtonElement>(".pocket-row")].find((r) => r.textContent?.includes("Sync notes")), "Sync notes row");
      sync.focus();
      if (outside) laterFocus.focus();

      await push({ ...first, at: first.at + 1, apps: first.apps.map((a) => a.id === "dev.mini.notes" ? { ...a, actions: a.actions.filter((action) => action.id !== "notes.sync.v1") } : a) });
      expect(host.querySelector(".pocket-sheet")?.textContent).not.toContain("Sync notes");
      expect(document.activeElement).toBe(outside ? laterFocus : field);
      expect(sent).toEqual([]);
      expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
    } finally { laterFocus.remove(); mockHistory.restore(); }
  });

  it("does not carry result focus onto a replacement preset under the same bar button", async () => {
    const mockHistory = stubSearchHistory();
    try {
      const first = quietSearchSnapshot();
      await mountWith(first);
      await click(kk());
      await click(must(stops().at(-1), "Search stop"));
      const field = must($<HTMLInputElement>(".pocket-field"), "search field");
      const newNote = must($<HTMLButtonElement>(".pocket-row"), "New note row");
      newNote.focus();
      expect(newNote.textContent).toBe("New note");
      const next = { ...first, at: first.at + 1, apps: first.apps.map((a) => a.id === "dev.mini.notes" ? {
        ...a, topbarActions: a.topbarActions.map((button) => ({ ...button, input: { text: "refreshed preset" } })),
      } : a) };

      await push(next);
      expect(newNote.isConnected).toBe(false);
      expect($(".pocket-row")?.textContent).toBe("New note");
      expect(document.activeElement).toBe(field);
      expect(sent).toEqual([]);
    } finally { mockHistory.restore(); }
  });

  it("Escape closes the search sheet", async () => {
    const mockHistory = stubSearchHistory();
    try {
      await mountWith(quietSearchSnapshot());
      await click(kk());
      await click(stop(3));
      await key(must(document.querySelector('[aria-label="Search Notes"] input'), "search field"), "Escape");
      expect(document.querySelector('[aria-label="Search Notes"]')).toBeNull();
      expect(document.activeElement).toBe(kk());
      expect(sent).toEqual([]);
      expect(mockHistory.back).not.toHaveBeenCalled();
    } finally {
      mockHistory.restore();
    }
  });

  it("mirrors for a left hand and docks into the bar, and remembers both on this device", async () => {
    await mountWith(snap(true));
    expect($(".pocket")?.classList.contains("floating")).toBe(true);
    await click(kk());
    const rightFirst = stop(0).style.getPropertyValue("--dx");
    expect(rightFirst.startsWith("-")).toBe(true);
    const opt = (t: string) => must([...host.querySelectorAll<HTMLButtonElement>(".pocket-opts button")].find((b) => b.textContent?.includes(t)), t);
    const left = opt("Left hand");
    expect(left.getAttribute("aria-pressed")).toBe("false");
    await click(left);
    expect($(".pocket")?.classList.contains("hand-left")).toBe(true);
    expect(stop(0).style.getPropertyValue("--dx")).toBe(rightFirst.slice(1));
    // Left thumb: Left moves on round the arc.
    stop(0).focus();
    await key(stop(0), "ArrowLeft");
    expect(document.activeElement).toBe(stops()[1]);
    const dock = opt("Dock to bar");
    await click(dock);
    expect($(".m-strip")?.classList.contains("pocket-docked")).toBe(true);
    expect($(".m-strip .pocket")?.classList.contains("docked")).toBe(true);
    expect(JSON.parse(must(localStorage.getItem(POCKET_PREFS_KEY), "saved choices"))).toEqual({ hand: "left", docked: true });
  });

  it("starts from this device's saved choices", async () => {
    localStorage.setItem(POCKET_PREFS_KEY, JSON.stringify({ hand: "left", docked: true }));
    await mountWith(snap(true));
    expect($(".m-strip")?.className).toContain("pocket-docked hand-left");
    expect($(".pocket")?.className).toContain("hand-left");
  });

  const labels = () => stops().map((s) => s.querySelector(".pocket-label")?.textContent);
  const invokes = () => sent.filter((c) => c.op === "invoke_action") as unknown as { action: string; input: Record<string, unknown> }[];
  const saved = () => JSON.parse(localStorage.getItem(POCKET_USE_KEY) ?? "null");

  it("orders the fan by what this person pressed from the fan or the bar, counted on this device only", async () => {
    await mountWith(snap(true));
    await click(kk());
    expect(labels()).toEqual(["New note", "Sync notes", "Empty trash", "Search Notes"]);
    // From the search sheet (the fan's last stop): Search notes needs details, so the bar's form opens and nothing is sent.
    await click(stop(3));
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".pocket-row")];
    await click(must(rows().find((r) => r.textContent?.includes("Search notes")), "Search notes row"));
    expect(document.querySelector('[role="dialog"][aria-label="Search notes"]')).not.toBeNull();
    expect(invokes()).toEqual([]);
    await click(must(document.querySelector(".modal-wrap .scrim"), "the form's scrim"));
    expect(document.querySelector('[role="dialog"][aria-label="Search notes"]')).toBeNull();
    // And twice from the bar itself.
    const barSync = () => must([...host.querySelectorAll<HTMLButtonElement>(".tb-scrub .tb-btn.act")].find((b) => b.textContent?.includes("Sync notes")), "bar's Sync notes");
    await click(barSync());
    await click(barSync());
    expect(saved()).toEqual({ "dev.mini.notes": { "act:notes.search.v1": 1, "act:notes.sync.v1": 2 } });
    await click(kk());
    expect(labels()).toEqual(["Sync notes", "Search notes", "New note", "Search Notes"]);
    // A press on the fan counts too, by the bar's own key only: no input is kept.
    await click(stop(2));
    expect(saved()["dev.mini.notes"]).toEqual({ "act:notes.search.v1": 1, "act:notes.sync.v1": 2, "tb:new": 1 });
    expect(JSON.stringify(saved())).not.toContain("text");
  });

  it("counts nothing from the bar while the switch is off", async () => {
    await mountWith(snap(false));
    const barSync = must([...host.querySelectorAll<HTMLButtonElement>(".tb-scrub .tb-btn.act")].find((b) => b.textContent?.includes("Sync notes")), "bar's Sync notes");
    await click(barSync);
    expect(invokes().map((c) => c.action)).toEqual(["notes.sync.v1"]);
    expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
  });

  it("never puts a destructive action first because of use, and it still asks before it runs", async () => {
    localStorage.setItem(POCKET_USE_KEY, JSON.stringify({ "dev.mini.notes": { "act:notes.purge.v1": 40, "act:notes.sync.v1": 3 } }));
    await mountWith(snap(true));
    await click(kk());
    expect(labels()).toEqual(["Sync notes", "Empty trash", "New note", "Search Notes"]);
    expect(document.getElementById(must(stop(1).getAttribute("aria-describedby")))?.textContent).toBe("Asks once before it runs");
    await click(stop(1));
    expect(invokes()).toEqual([]);
    expect(document.querySelector('[role="dialog"][aria-label="Empty trash"]')).not.toBeNull();
  });

  it("forgets what this person used from the search sheet, and the fan goes back to its usual order", async () => {
    localStorage.setItem(POCKET_USE_KEY, JSON.stringify({ "dev.mini.notes": { "act:notes.sync.v1": 3 }, "dev.mini.terminal": { "tb:clear": 2 } }));
    await mountWith(snap(true));
    await click(kk());
    expect(labels()[0]).toBe("Sync notes");
    await click(stop(3));
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Search Notes"]'), "search sheet");
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)[0]).toBe("Sync notes");
    expect(dialog.querySelector(".pocket-use")?.textContent).toContain("what you use most on this device comes first");
    const forget = must([...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Forget what I use"), "Forget what I use");
    await click(forget);
    expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
    expect($(".pocket .sr-only[aria-live]")?.textContent).toContain("Forgot what you use on this device");
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)[0]).toBe("New note");
    expect(dialog.querySelector(".pocket-use")?.textContent).toContain("Nothing kept");
    await key(must(dialog.querySelector("input"), "search field"), "Escape");
    await click(kk());
    expect(labels()).toEqual(["New note", "Sync notes", "Empty trash", "Search Notes"]);
  });

  const agentRun = (status: string, extra: Record<string, unknown> = {}) =>
    snap(true, { activeAppId: "dev.mini.agent" }, { agentRuns: [{ id: "run1", title: "Fix the tests", status, steps: 3, ...extra }] });

  it("while a run is live, leads with the strip's own Pause and Stop, by keyboard too, and the strip keeps its own", async () => {
    await mountWith(agentRun("running"));
    // The strip's own controls are still there.
    const strip = [...host.querySelectorAll<HTMLButtonElement>(".tb-scrub .live .tb-btn.sm")].map((b) => b.textContent);
    expect(strip).toEqual(["Pause", "Stop"]);
    await click(kk());
    expect(labels()).toEqual(["Pause run", "Stop run", "New chat", "Ask the Agent", "Search Agent"]);
    expect(document.getElementById(must(stop(0).getAttribute("aria-describedby")))?.textContent).toBe("Pauses the agent's run. Runs at once; Resume stays on the bar");
    expect(document.activeElement).toBe(stops()[0]);
    await key(stop(0), "ArrowUp");
    expect(document.activeElement).toBe(stops()[1]);
    await key(stop(1), "End");
    expect(document.activeElement).toBe(stops()[4]);
    // Pause: exactly the strip's call, and never a resume.
    stop(0).focus();
    await click(stop(0));
    expect($(".pocket-arc")).toBeNull();
    expect(document.activeElement).toBe(kk());
    expect(invokes()).toEqual([expect.objectContaining({ action: "agent.run.pause.v1", input: { task: "run1" } })]);
    // Stop: the strip's call too, at one press, as on the strip.
    await click(kk());
    await click(stop(1));
    expect(invokes().at(-1)).toEqual(expect.objectContaining({ action: "agent.run.cancel.v1", input: { task: "run1" } }));
    expect(invokes()).toHaveLength(2);
    // Run stops are not counted towards the order.
    expect(localStorage.getItem(POCKET_USE_KEY)).toBeNull();
  });

  it.each([false, true])("keeps Fan focus on the chosen command or option when a live run ends (option: %s)", async (option) => {
    const mockHistory = stubSearchHistory();
    try {
      const first = agentRun("running");
      await mountWith(first);
      await click(kk());
      const wanted = must(stops().find((button) => button.querySelector(".pocket-label")?.textContent === "Search Agent"), "Search stop");
      wanted.focus();
      const leftHand = must($<HTMLButtonElement>(".pocket-opt"), "Left hand option");
      if (option) leftHand.focus();

      const done = agentRun("done");
      await push({ ...done, at: first.at + 1 });
      expect(labels()).toEqual(["New chat", "Ask the Agent", "Pause a run", "Search Agent"]);
      const search = must(stops().at(-1), "Search stop after the run");
      expect(document.activeElement).toBe(option ? leftHand : search);
      expect(stops().filter((button) => button.tabIndex === 0)).toEqual([search]);
      expect(invokes()).toEqual([]);
    } finally { mockHistory.restore(); }
  });

  it("keeps keyboard focus on New chat while earlier run stops disappear", async () => {
    const mockHistory = stubSearchHistory();
    try {
      const first = agentRun("running");
      await mountWith(first);
      await click(kk());
      const wanted = must(stops().find((button) => button.querySelector(".pocket-label")?.textContent === "New chat"), "New chat stop");
      wanted.focus();

      await push({ ...agentRun("done"), at: first.at + 1 });
      expect(stop(0).querySelector(".pocket-label")?.textContent).toBe("New chat");
      expect(document.activeElement).toBe(stop(0));
      expect(stops().filter((button) => button.tabIndex === 0)).toEqual([stop(0)]);
      expect(invokes()).toEqual([]);
      await click(stop(0));
      expect(invokes()).toEqual([expect.objectContaining({ action: "agent.chat.new.v1" })]);
    } finally { mockHistory.restore(); }
  });

  it("offers no Resume on the fan once the run is paused, and drops the run stops when it ends", async () => {
    await mountWith(agentRun("paused", { paused: true }));
    await click(kk());
    // One run stop, so three of the app's own commands (as on the bar) fit beside it.
    expect(labels()).toEqual(["Stop run", "New chat", "Ask the Agent", "Pause a run", "Search Agent"]);
    expect(stops().some((s) => /resume/i.test(s.textContent ?? ""))).toBe(false);
    // The run ends while the fan is open: its stop goes, and the keyboard stays on a stop.
    await push(snap(true, { activeAppId: "dev.mini.agent" }, { agentRuns: [{ id: "run1", title: "Fix the tests", status: "done" }] }));
    expect(labels()).toEqual(["New chat", "Ask the Agent", "Pause a run", "Search Agent"]);
    expect(stops().filter((s) => s.tabIndex === 0)).toHaveLength(1);
    expect(invokes()).toEqual([]);
  });
});

describe("Pocket Mini over the Direct Link entry point", () => {
  const fixtureSession = "pocket-direct-fixture";
  const base = "/fixture/direct";
  let searchHistory: ReturnType<typeof stubSearchHistory>;
  beforeEach(() => { searchHistory = stubSearchHistory(); });
  afterEach(() => { searchHistory.restore(); });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status, headers: { "Content-Type": "application/json" },
  });

  async function directFixture() {
    const meta = document.createElement("meta");
    meta.name = REMOTE_BOOTSTRAP_META;
    meta.content = JSON.stringify({ sessionId: fixtureSession, apiBase: base, via: "direct" });
    document.head.appendChild(meta);
    const stored = new Map<string, string>();
    const sent: { pair: string | null; method?: string; command: Record<string, unknown> }[] = [];
    let offline = false;
    let revoked = false;
    let oldNext = false;
    let complete!: (r: Response) => void;
    const oldReply = new Promise<Response>((resolve) => { complete = resolve; });
    const state = () => ({ ...quietSearchSnapshot(), hostOnline: !offline });
    const env: LinkEnv = {
      document,
      location: { pathname: `/remote/${fixtureSession}`, search: "", hash: "#pair=FIXTUREA" },
      history: { replaceState: () => {} },
      storage: [{ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value); }, removeItem: (key) => { stored.delete(key); } }],
      fetch: async (path, init) => {
        if (path === `${base}/pair` && init?.method === "POST") {
          const { code } = JSON.parse(String(init.body)) as { code: string };
          const id = code.includes("B") ? "fixture-b" : "fixture-a";
          return json({ clientToken: id, deviceId: id, snapshot: state() });
        }
        if (path === `${base}/state`) {
          if (revoked) return json({ error: { code: "forbidden", message: "The current phone permission was revoked." } }, 403);
          return json(state());
        }
        if (path === `${base}/command` && init?.method === "POST") {
          sent.push({ pair: new Headers(init.headers).get("authorization"), method: init.method, command: JSON.parse(String(init.body)) });
          if (oldNext) { oldNext = false; return oldReply; }
          return json({ ok: true, status: "ok" });
        }
        throw new Error(`Unexpected fixture path: ${path}`);
      },
    };
    let link!: LinkSource;
    try {
      await act(async () => { link = await mountRemote(host, { linkEnv: env }) as LinkSource; });
    } finally { meta.remove(); }
    await flush();
    expect(link.deviceId()).toBe("fixture-a");
    expect($(".remote.via-direct")).not.toBeNull();
    return {
      link, sent, complete,
      pending() { oldNext = true; },
      hasSavedPairing() { return stored.has(`mini.remote.client.${fixtureSession}`); },
      restorePermissionFixture() { revoked = false; },
      async revokeCurrentPermission() {
        revoked = true;
        await act(async () => { await link.refresh(); });
        await flush();
      },
      async setOffline(next: boolean) { offline = next; await act(async () => { await link.refresh(); }); await flush(); },
    };
  }

  const fan = async (title: string) => {
    await click(kk());
    const btn = stops().find((x) => x.querySelector(".pocket-label")?.textContent === title);
    await click(must(btn, title));
  };
  const note = () => $<HTMLTextAreaElement>("form.sheet textarea");
  async function noteDraft() {
    await fan("Search Notes");
    const rows = [...host.querySelectorAll<HTMLButtonElement>(".pocket-row")];
    await click(must(rows.find((x) => x.querySelector(".pocket-row-t")?.textContent?.startsWith("Create a note")), "Create a note command"));
  }
  async function waitPairEntry() {
    for (let i = 0; i < 100 && !$(".pair-entry"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect($(".pair-entry")).not.toBeNull();
  }
  async function enterNewPair(link: LinkSource) {
    // Pairing itself is a fake LinkEnv reply; this mounts the real Direct Link page and never opens a socket.
    await act(async () => { await link.pair("FIXTUREB"); });
    await flush();
    expect(link.deviceId()).toBe("fixture-b");
    expect($(".remote.via-direct")).not.toBeNull();
  }

  it("retains a typed draft on reconnect to the same pairing, but drops its sheet on re-pair", async () => {
    const f = await directFixture();
    await noteDraft();
    const input = must(note(), "New note text field");
    await act(() => { input.value = "Keep this on the original pairing"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await f.setOffline(true);
    expect(note()?.value).toBe("Keep this on the original pairing");
    expect(f.sent).toHaveLength(0);
    await f.setOffline(false);
    expect(note()?.value).toBe("Keep this on the original pairing");
    expect(f.sent).toHaveLength(0);
    await act(() => { f.link.forget(); });
    await waitPairEntry();
    await enterNewPair(f.link);
    expect(note()).toBeNull();
    expect(f.sent).toHaveLength(0);
    await noteDraft();
    expect(note()?.value).toBe("");
  });

  it.each([401, 200])("ignores an earlier command completion (HTTP %s) after a new pairing", async (status) => {
    const f = await directFixture();
    f.pending();
    await fan("Sync notes");
    expect(f.sent.map((p) => p.pair)).toEqual(["Bearer fixture-a"]);
    const apps = must(host.querySelector<HTMLButtonElement>('.m-tabs button[role="tab"]:nth-child(2)'), "Apps tab");
    expect(apps.textContent).toContain("Apps");
    await click(apps);
    await click(must(host.querySelector<HTMLButtonElement>(".m-forget"), "Unpair this phone"));
    await waitPairEntry();
    await enterNewPair(f.link);
    await act(async () => {
      f.complete(status === 401 ? json({ error: { code: "unauthorized", message: "Earlier phone is no longer paired." } }, 401) : json({ ok: true, status: "pending" }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    expect(f.link.deviceId()).toBe("fixture-b");
    expect($(".pair-entry")).toBeNull();
    expect($(".notice")?.textContent).not.toMatch(/Earlier phone|Waiting for approval/);
    expect(f.sent).toHaveLength(1);
    await fan("Sync notes");
    expect(f.sent.map((p) => p.pair)).toEqual(["Bearer fixture-a", "Bearer fixture-b"]);
    expect($(".pair-entry")).toBeNull();
  });

  it("still unpairs when a command from the current identity is denied", async () => {
    const f = await directFixture();
    f.pending();
    await fan("Sync notes");
    expect(f.sent).toHaveLength(1);
    await act(async () => { f.complete(json({ error: { code: "unauthorized", message: "The current phone was revoked." } }, 401)); });
    await waitPairEntry();
    expect(f.link.deviceId()).toBeNull();
    expect($(".pair-entry")?.textContent).toContain("The current phone was revoked.");
  });
  it("honors current identity permission revocation after a same-link reconnect", async () => {
    const f = await directFixture();
    await noteDraft();
    const input = must(note(), "New note text field");
    await act(() => {
      input.value = "This draft stays only with its pairing";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await f.setOffline(true);
    expect(f.link.deviceId()).toBe("fixture-a");
    expect(note()?.value).toBe("This draft stays only with its pairing");
    await f.setOffline(false);
    expect(f.link.deviceId()).toBe("fixture-a");
    expect(note()?.value).toBe("This draft stays only with its pairing");
    expect(f.sent).toHaveLength(0);

    await f.revokeCurrentPermission();
    await waitPairEntry();
    expect(f.link.deviceId()).toBeNull();
    expect(f.hasSavedPairing()).toBe(false);
    expect($(".pair-entry")?.textContent).toContain("The current phone permission was revoked.");
    expect(note()).toBeNull();
    expect(f.sent).toHaveLength(0);

    f.restorePermissionFixture();
    await enterNewPair(f.link);
    expect(note()).toBeNull();
    await noteDraft();
    expect(note()?.value).toBe("");
    expect(f.sent).toHaveLength(0);
  });

});
