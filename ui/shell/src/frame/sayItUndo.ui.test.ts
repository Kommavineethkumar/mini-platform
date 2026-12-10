// @vitest-environment happy-dom
// Say it, see it (Labs), Undo for 10 minutes, in the shell: after a spoken plan ran, the bar's Done line, the command bar's "Undo
// what I said" and the words "undo that" take back its steps that have a known reverse, last step first, once, and only for ten
// minutes; the steps that can't be undone are named. The real steps: a pane Say it opened is closed; an action's own undo runs
// through api.invoke (so the host's approvals apply), and an undo that deletes is refused without a call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { isApplePlatform } from "@mini/kit";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import { labSayIt } from "../state/labs";
import type { ViewItem } from "../state/layout";
import type { SayCatalog, SayStep } from "../state/sayIt";
import {
  confirmSayIt, followSayVoice, openSayIt, resetSayItForTests, sayDone, sayNote, sayUndo, setSayDeps, undoSayIt, wireSayIt,
} from "../state/sayItStore";
import { SAYIT_UNDO_MS, type SayRan, type SayReverse } from "../state/sayItUndo";
import { apps, layout, paletteOpen } from "../state/store";
import { runCommand } from "./commands";
import { SayItMount, sayUndoBlocked } from "./SayItBar";
import { SAYIT_PALETTE_COMMANDS, SAYIT_UNDO } from "./sayItCommands";
import { runReverse, runStep } from "./sayItRun";

const VOICE = "dev.mini.voice";
const CAT: SayCatalog = {
  apps: [{ id: "dev.mini.browser", name: "Browser" }, { id: "dev.mini.notes", name: "Notes" }],
  panes: [{ id: "b1", appId: "dev.mini.browser", name: "Browser" }],
  commands: [{ name: "layout.undo", title: "Undo layout change", keywords: ["undo", "layout"] }],
  actions: [{ id: "focus.session.start.v1", title: "Session Start", appName: "Focus", risky: false, needsInput: false }],
  focus: true,
  agent: true,
};
const PANE: SayReverse = { kind: "pane", appId: "dev.mini.notes", appName: "Notes", pane: "n1" };
const restore = (line = "Put the list back"): SayReverse => ({
  kind: "action", line, step: { kind: "action", at: 0, appId: "dev.mini.notes", appName: "Notes", action: "notes.revisions.restore.v1", title: "Restore", sideEffect: "local", input: { id: "n_1" } },
});

let ran: SayStep[] = [];
let leaves: SayRan[] | null = null;
let undone: SayReverse[] = [];
let undoAnswer: (r: SayReverse) => string | null = () => null;
let said: string[] = [];
let clock = Date.UTC(2026, 11, 10, 9, 0);
let n = 1;
let root: HTMLElement;

const heard = (text: string) => followSayVoice("voice.session", VOICE, { v: 1, n: n++, phase: "ready", face: "ready", muted: false, interim: "", heard: text, engine: "browser" });
const listening = () => followSayVoice("voice.session", VOICE, { v: 1, n, phase: "listening", face: "listening", muted: false, interim: "", heard: "", engine: "browser" });
const speak = async (text: string) => { await act(async () => { listening(); heard(text); await Promise.resolve(); await Promise.resolve(); }); };
const mount = () => act(() => { render(h(SayItMount, {}), root); });
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const undoRow = () => SAYIT_PALETTE_COMMANDS.find((c) => c.name === SAYIT_UNDO);

/** Say "open notes", "do it", and let the step say what it left behind. */
async function didOpenNotes(left: SayRan[] = [{ title: "Open Notes", reverse: PANE }]): Promise<void> {
  leaves = left;
  openSayIt();
  await speak("open notes");
  await act(async () => { confirmSayIt(); await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  resetSayItForTests();
  ran = []; leaves = null; undone = []; said = []; n = 1;
  undoAnswer = () => null;
  clock = Date.UTC(2026, 11, 10, 9, 0);
  setSayDeps({
    catalog: () => CAT,
    tellVoice: () => true,
    run: (s) => { ran.push(s); return Promise.resolve(leaves); },
    undo: async (r) => { undone.push(r); return undoAnswer(r); },
    announce: (t) => { said.push(t); },
    now: () => clock,
  });
  labSayIt.value = true;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labSayIt.value = false;
  resetSayItForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Say it: Undo for 10 minutes", () => {
  it("keeps what a confirmed plan ran and says Undo is there; nothing is undone without the person", async () => {
    await didOpenNotes();
    expect(ran).toEqual([{ kind: "open", appId: "dev.mini.notes", beside: null }]);
    expect(sayDone.value?.said).toBe("Open Notes");
    expect(sayUndo.value).toEqual({ ok: true, reverses: [PANE], cant: [] });
    expect(said.at(-1)).toMatch(/^Undo is kept for 10 minutes: Close Notes\. Say “undo that”/);
    expect(undone).toEqual([]);
  });

  it("the bar's Done line offers Undo, which runs the reverses last step first, once", async () => {
    await didOpenNotes([{ title: "Open Notes", reverse: PANE }, { title: "Add a line", reverse: restore() }]);
    openSayIt();
    mount();
    const done = document.querySelector(".si-done");
    expect(done?.textContent).toMatch(/Done: Open Notes\./);
    expect(done?.textContent).toMatch(/Put the list back, then Close Notes\. Say “undo that” or press \S+Z, for 10 more minutes\./);
    await act(async () => { byText("Undo")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(undone).toEqual([restore(), PANE]);
    expect(sayDone.value).toBeNull();
    expect(sayNote.value).toBe("Undone: Put the list back, then Close Notes.");
    expect(document.querySelector(".si-done")).toBeNull();
    // Used up: a second press does nothing.
    expect(await undoSayIt()).toBe(false);
    expect(undone).toHaveLength(2);
  });

  it("names the steps that can't be undone, and offers no Undo when none can", async () => {
    await didOpenNotes([{ title: "Undo layout change", reverse: "it is one of Mini's own commands, which keep their own undo (such as Undo layout change)" }]);
    openSayIt();
    mount();
    expect(byText("Undo")).toBeUndefined();
    expect(document.querySelector(".si-done")?.textContent).toMatch(/“Undo layout change” can't be undone: it is one of Mini's own commands/);
    expect(undoRow()?.available()).toBe(false);
  });

  it("“undo that”, said in the bar, takes it back; said with nothing to undo, it says so and runs no command", async () => {
    await didOpenNotes();
    openSayIt();
    await speak("undo that");
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(undone).toEqual([PANE]);
    expect(said).toContain("Undone: Close Notes.");
    ran = [];
    await speak("undo that");
    expect(undone).toHaveLength(1);
    expect(ran).toEqual([]);
    expect(sayNote.value).toMatch(/nothing of Say it's to undo/);
  });

  it("the command bar's Undo what I said is listed only while there is something to undo, and runs it", async () => {
    expect(undoRow()?.available()).toBe(false);
    await didOpenNotes();
    expect(undoRow()?.available()).toBe(true);
    expect(undoRow()?.sub).toBe("Close Notes. What Say it did, for 10 minutes.");
    runCommand(SAYIT_UNDO);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(undone).toEqual([PANE]);
    expect(undoRow()?.available()).toBe(false);
  });

  it("is gone after ten minutes, and when the lab goes off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await didOpenNotes();
      clock += SAYIT_UNDO_MS;
      expect(await undoSayIt()).toBe(false);
      vi.advanceTimersByTime(SAYIT_UNDO_MS);
      expect(sayDone.value).toBeNull();
      expect(undoRow()?.available()).toBe(false);
    } finally { vi.useRealTimers(); }
    clock = Date.UTC(2026, 11, 10, 10, 0);
    wireSayIt({ onState: () => {} });
    await didOpenNotes();
    expect(sayUndo.value?.ok).toBe(true);
    labSayIt.value = false;
    expect(sayDone.value).toBeNull();
    labSayIt.value = true;
    expect(await undoSayIt()).toBe(false);
    expect(undone).toEqual([]);
  });

  it("stops at the first reverse that can't go, and says why", async () => {
    await didOpenNotes([{ title: "Open Notes", reverse: PANE }, { title: "Add a line", reverse: restore() }]);
    undoAnswer = (r) => (r.kind === "action" ? "Restore waits for your approval." : null);
    expect(await undoSayIt()).toBe(false);
    expect(undone).toEqual([restore()]);
    expect(said.at(-1)).toBe("Restore waits for your approval. Undo stopped there.");
  });

  it("a review or a draft ran nothing from Say it, so there is nothing to undo", async () => {
    leaves = null;
    openSayIt();
    await speak("ask the agent to tidy my notes");
    await act(async () => { confirmSayIt(); await Promise.resolve(); });
    expect(sayDone.value).toBeNull();
  });
});

describe("Say it: ⌘Z while the Done line offers Undo", () => {
  const MAC = isApplePlatform();
  /** ⌘Z on a Mac, Ctrl+Z elsewhere, pressed where the keyboard is now. Answers whether the shell took it. */
  const undoKey = async (o: KeyboardEventInit = {}) => {
    const t = (document.activeElement ?? document.body) as HTMLElement;
    const e = new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: MAC, ctrlKey: !MAC, bubbles: true, cancelable: true, ...o });
    await act(async () => { t.dispatchEvent(e); await Promise.resolve(); await Promise.resolve(); });
    return e.defaultPrevented;
  };
  const shown = async (left: SayRan[] = [{ title: "Open Notes", reverse: PANE }]) => {
    await didOpenNotes(left);
    openSayIt();
    mount();
  };
  afterEach(() => { paletteOpen.value = false; });

  it("runs that Undo, once, while the keyboard is on the bar's words", async () => {
    await shown([{ title: "Open Notes", reverse: PANE }, { title: "Add a line", reverse: restore() }]);
    expect(document.activeElement?.classList.contains("si-words")).toBe(true);
    expect(await undoKey()).toBe(true);
    expect(undone).toEqual([restore(), PANE]);
    expect(sayNote.value).toBe("Undone: Put the list back, then Close Notes.");
    // Used up: the Done line is gone and the key is left alone.
    expect(document.querySelector(".si-done")).toBeNull();
    expect(await undoKey()).toBe(false);
    expect(undone).toHaveLength(2);
  });

  it("is the key alone: not with Shift or Alt, not the other platform's modifier, not a held key", async () => {
    await shown();
    expect(await undoKey({ shiftKey: true })).toBe(false);
    expect(await undoKey({ altKey: true })).toBe(false);
    expect(await undoKey({ metaKey: !MAC, ctrlKey: MAC })).toBe(false);
    expect(await undoKey({ repeat: true })).toBe(false);
    expect(await undoKey({ key: "y", code: "KeyY" })).toBe(false);
    expect(undone).toEqual([]);
  });

  it("leaves ⌘Z to a field, the command bar, another dialog or an app frame", async () => {
    await shown();
    // A chip the person types in: ⌘Z undoes their typing there.
    const chip = document.createElement("input");
    document.querySelector(".si-body")?.appendChild(chip);
    chip.focus();
    expect(await undoKey()).toBe(false);
    chip.remove();
    (document.querySelector(".si-words") as HTMLElement).focus();
    // The command bar.
    paletteOpen.value = true;
    expect(await undoKey()).toBe(false);
    paletteOpen.value = false;
    // Another dialog over the bar.
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    document.body.appendChild(dlg);
    expect(await undoKey()).toBe(false);
    dlg.remove();
    // An app frame has the keyboard (the shell would not even hear the key there).
    const frame = document.createElement("iframe");
    const active = vi.spyOn(document, "activeElement", "get").mockReturnValue(frame);
    expect(sayUndoBlocked()).toBe(true);
    active.mockRestore();
    expect(undone).toEqual([]);
    expect(sayUndoBlocked()).toBe(false);
    expect(await undoKey()).toBe(true);
    expect(undone).toEqual([PANE]);
  });

  it("does nothing when no Undo is offered, or with the lab off", async () => {
    await shown([{ title: "Undo layout change", reverse: "it is one of Mini's own commands, which keep their own undo (such as Undo layout change)" }]);
    expect(await undoKey()).toBe(false);
    act(() => { render(null, root); });
    await shown();
    act(() => { labSayIt.value = false; });
    expect(await undoKey()).toBe(false);
    expect(undone).toEqual([]);
  });
});

describe("Say it: the real steps and their reverses", () => {
  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] } }) as never;
  const v = (id: string, appId: string, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
  const NOTES_ACTIONS = [
    { appId: "dev.mini.notes", appName: "Notes", id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", input: {} },
    { appId: "dev.mini.notes", appName: "Notes", id: "notes.revisions.restore.v1", title: "Restore an earlier version", sideEffect: "local", handler: "worker", input: {} },
    { appId: "dev.mini.notes", appName: "Notes", id: "notes.purge.v1", title: "Purge", sideEffect: "destructive", handler: "worker", input: {} },
  ];
  let invoked: InvokeRequest[] = [];
  let before: { apps: typeof apps.value; layout: typeof layout.value };
  beforeEach(() => {
    invoked = [];
    before = { apps: apps.value, layout: layout.value };
    vi.stubGlobal("fetch", async () => new Response("{}", { headers: { "content-type": "application/json" } }));
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes")];
    layout.value = { mode: 2, items: [v("b1", "dev.mini.browser")] };
    vi.spyOn(api, "actions").mockResolvedValue(NOTES_ACTIONS as never);
  });
  afterEach(() => { apps.value = before.apps; layout.value = before.layout; });

  it("a pane Say it opened is closed by its Undo; one already on the desk is left alone", async () => {
    const left = await runStep({ kind: "open", appId: "dev.mini.notes", beside: null });
    const r = left?.[0]?.reverse;
    expect(left?.[0]?.title).toBe("Open Notes");
    if (!r || typeof r === "string") throw new Error(`expected a reverse, got ${String(r)}`);
    expect(layout.value.items.map((i) => i.appId)).toContain("dev.mini.notes");
    expect(await runReverse(r)).toBeNull();
    expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.browser"]);
    // Gone already: says so, closes nothing.
    expect(await runReverse(r)).toMatch(/no longer on the desk/);
    // Opening an app already there opens nothing new, so there is nothing to close.
    const again = await runStep({ kind: "open", appId: "dev.mini.browser", beside: null });
    expect(typeof again?.[0]?.reverse).toBe("string");
  });

  it("an action's own undo runs through api.invoke; an undo that deletes is refused without a call", async () => {
    let answer: unknown = { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1" }, title: "Remove the new note" } };
    vi.spyOn(api, "invoke").mockImplementation(async (r) => { invoked.push(r); return { status: "ok", output: answer, invocation: "i" } as InvokeResponse; });
    const left = await runStep({ kind: "invoke", action: "notes.create.v1", input: {}, title: "Create a note" });
    expect(invoked).toEqual([{ action: "notes.create.v1", input: {} }]);
    const r = left?.[0]?.reverse;
    if (!r || typeof r === "string") throw new Error(`expected a reverse, got ${String(r)}`);
    expect(r).toMatchObject({ kind: "action", line: "Remove the new note" });
    answer = {};
    expect(await runReverse(r)).toBeNull();
    expect(invoked.at(-1)).toEqual({ action: "notes.revisions.restore.v1", input: { id: "n_1" } });

    // An app that answers with an undo that deletes: no reverse at all.
    invoked = [];
    answer = { undo: { action: "notes.purge.v1", input: { id: "n_1" } } };
    const purge = await runStep({ kind: "invoke", action: "notes.create.v1", input: {}, title: "Create a note" });
    expect(purge?.[0]?.reverse).toMatch(/never runs \(it deletes or overwrites\)/);
    // And one that came to delete since it was kept is refused just before it would run, with no call.
    vi.mocked(api.actions).mockResolvedValue(NOTES_ACTIONS.map((a) => (a.id === "notes.revisions.restore.v1" ? { ...a, sideEffect: "destructive" } : a)) as never);
    invoked = [];
    expect(await runReverse(r)).toBe("Mini does not run that undo: it deletes or overwrites.");
    expect(invoked).toEqual([]);
  });

  it("an undo that waits for approval stops there and says so", async () => {
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "pending", request: "rq1", expiresAt: 0, invocation: "i" } as InvokeResponse);
    expect(await runReverse(restore())).toBe("Restore an earlier version waits for your approval.");
  });
});
