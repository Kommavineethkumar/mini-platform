// @vitest-environment happy-dom
// A press on a Stain mark (round eighty): Notes and the Editor answer a press with `stain.show {value, origin}`. The shell only
// opens "What Stain kept" focused on that value, only for a Notes or Editor frame, a value it last told that very frame, and
// with the lab on when it reads the switch again; a frame cannot make the window show words of its own. A Forget in the sheet
// makes the relays ask the Agent again, so a value the Agent no longer answers leaves the open note or file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke } };
});
const labOnNow = vi.hoisted(() => ({ on: true }));
vi.mock("../state/labs", async (orig) => {
  const m = await orig<typeof import("../state/labs")>();
  return { ...m, readLab: vi.fn(async () => labOnNow.on) };
});

import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { NOTES_APP } from "./kinNotes";
import { STAIN_COMMAND, STAIN_EDITOR_APP, createStainShow, resetStainNotesForTest, wireStainNotes, type NoteStain } from "./stainNotes";
import { STAIN_FORGET_ACTION, STAIN_RESTORE_ACTION, closeStainKept, stainForgot, stainKeptAsk } from "../state/stainKeptAsk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { StainKeptAskSheet } from "../pages/settings/StainKept";

const SITE = "harbourferries.example";
const ADDR = { value: "pay@harbourferries.example", origin: SITE };
const LINK = { value: "https://harbourferries.example/pay", origin: SITE };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const ctxOf = (appId: string) => ({ appId }) as FrameCtx;

describe("createStainShow", () => {
  const setup = (told: Map<FrameCtx, readonly NoteStain[]>, on: () => Promise<boolean> = async () => true) => {
    const open = vi.fn();
    return { show: createStainShow({ toldTo: (c) => told.get(c), readOn: on, open }), open };
  };

  it("opens the sheet for a value it told that Notes or Editor frame", async () => {
    const notes = ctxOf(NOTES_APP);
    const editor = ctxOf(STAIN_EDITOR_APP);
    const { show, open } = setup(new Map([[notes, [ADDR]], [editor, [LINK]]]));
    expect(await show(notes, ADDR)).toBe(true);
    expect(await show(editor, LINK)).toBe(true);
    expect(open.mock.calls).toEqual([[ADDR], [LINK]]);
  });

  it("refuses another app, a frame told nothing, a value told another frame, and a value or site it never told", async () => {
    const notes = ctxOf(NOTES_APP);
    const other = ctxOf(NOTES_APP);
    const browser = ctxOf("dev.mini.browser");
    const { show, open } = setup(new Map([[notes, [ADDR]], [browser, [ADDR]]]));
    expect(await show(browser, ADDR)).toBe(false);
    expect(await show(other, ADDR)).toBe(false);
    expect(await show(ctxOf(STAIN_EDITOR_APP), ADDR)).toBe(false);
    expect(await show(notes, { value: "made up words", origin: SITE })).toBe(false);
    expect(await show(notes, { value: ADDR.value, origin: "other.example" })).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("does nothing with the lab off, when the switch cannot be read, or when the value was taken back during the read", async () => {
    const notes = ctxOf(NOTES_APP);
    const told = new Map<FrameCtx, readonly NoteStain[]>([[notes, [ADDR]]]);
    const off = setup(told, async () => false);
    expect(await off.show(notes, ADDR)).toBe(false);
    const broken = setup(told, async () => { throw new Error("away"); });
    expect(await broken.show(notes, ADDR)).toBe(false);
    const meanwhile = setup(told, async () => { told.set(notes, []); return true; });
    expect(await meanwhile.show(notes, ADDR)).toBe(false);
    expect(off.open).not.toHaveBeenCalled();
    expect(broken.open).not.toHaveBeenCalled();
    expect(meanwhile.open).not.toHaveBeenCalled();
  });
});

describe("wired to the bridge", () => {
  const regs: { unregister(): void }[] = [];
  let answer: Record<string, NoteStain[]>;
  beforeEach(() => {
    answer = { notes: [ADDR, LINK], editor: [LINK] };
    invoke.mockImplementation(async (req: { input: { app?: string } }) => ({ status: "ok", output: { values: answer[req.input.app ?? "notes"] } }));
  });
  afterEach(() => {
    regs.splice(0).forEach((r) => { r.unregister(); });
    resetStainNotesForTest();
    invoke.mockReset();
    labOnNow.on = true;
    closeStainKept();
  });

  const frame = (appId: string) => {
    const got: Record<string, unknown>[] = [];
    const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
    const reg = registerFrame({ itemId: `${appId}-${regs.length}`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    regs.push(reg);
    markReady(reg.ctx);
    const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
    const heard = () => got.filter((m) => m.type === "command" && m.name === STAIN_COMMAND).map((m) => m.args);
    return { ctx: reg.ctx, say, heard, reload: () => markReady(reg.ctx) };
  };
  const asked = () => { const a = stainKeptAsk.value; return a ? { value: a.value, origin: a.origin } : null; };

  it("opens What Mini kept from web pages for a value the shell told that Notes frame, and for the Editor's own values", async () => {
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const editor = frame(STAIN_EDITOR_APP);
    await flush();
    expect(notes.heard()).toEqual([{ on: true, values: [ADDR, LINK] }]);
    notes.say({ type: "stain.show", ...ADDR });
    await flush();
    expect(asked()).toEqual(ADDR);
    closeStainKept();
    // The Editor was told only the link: the address is not its to show, the link is.
    editor.say({ type: "stain.show", ...ADDR });
    await flush();
    expect(asked()).toBeNull();
    editor.say({ type: "stain.show", ...LINK });
    await flush();
    expect(asked()).toEqual(LINK);
  });

  it("refuses another app, a value never told, a new document told nothing, and anything with the lab off", async () => {
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const browser = frame("dev.mini.browser");
    await flush();
    browser.say({ type: "stain.show", ...ADDR });
    notes.say({ type: "stain.show", value: "Click here to win", origin: SITE });
    notes.say({ type: "stain.show", value: ADDR.value, origin: "elsewhere.example" });
    await flush();
    expect(asked()).toBeNull();
    // The lab goes off: the press reads the switch again and opens nothing.
    labOnNow.on = false;
    notes.say({ type: "stain.show", ...ADDR });
    await flush();
    expect(asked()).toBeNull();
    // The note reloads while the lab is off: the new document was told nothing, so even with the lab back on it may not ask.
    notes.reload();
    await flush();
    labOnNow.on = true;
    notes.say({ type: "stain.show", ...ADDR });
    await flush();
    expect(asked()).toBeNull();
  });

  it("asks the Agent again after a Forget in the sheet, so a value it no longer answers leaves the note and the file", async () => {
    wireStainNotes();
    const notes = frame(NOTES_APP);
    const editor = frame(STAIN_EDITOR_APP);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);
    answer = { notes: [LINK], editor: [] };
    stainForgot();
    await flush();
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(notes.heard().at(-1)).toEqual({ on: true, values: [LINK] });
    expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
    // What the frames were last told is what a press is checked against now.
    notes.say({ type: "stain.show", ...ADDR });
    await flush();
    expect(asked()).toBeNull();
  });

  // Round eighty: the marks come from the Agent's kept list. A Forget in the sheet asks the Agent to forget the value for its
  // site too, so when the relay asks again the mark is gone from the note and the file.
  describe("Forget in the sheet the press opened", () => {
    let kept: Record<string, NoteStain[]>;
    let root: HTMLElement;
    const flushUi = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    beforeEach(() => {
      kept = { notes: [ADDR, LINK], editor: [ADDR] };
      // A fake Agent: answers each app's kept values, and forgets a value for its site from every app.
      invoke.mockImplementation(async (req: { action: string; input: { app?: string; value?: string; origin?: string; all?: true } }) => {
        if (req.action === STAIN_FORGET_ACTION && req.input.all) {
          const forgot = Object.values(kept).reduce((n, list) => n + list.length, 0);
          for (const app of Object.keys(kept)) kept[app] = [];
          return { status: "ok", output: { forgot } };
        }
        if (req.action === STAIN_FORGET_ACTION) {
          let forgot = 0;
          for (const app of Object.keys(kept)) {
            const left = (kept[app] ?? []).filter((v) => !(v.value === req.input.value && v.origin === req.input.origin));
            forgot += (kept[app]?.length ?? 0) - left.length;
            kept[app] = left;
          }
          return { status: "ok", output: { forgot } };
        }
        return { status: "ok", output: { values: kept[req.input.app ?? "notes"] } };
      });
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

    it("a row's Forget asks the Agent to forget the value, and the mark leaves the open note and file", async () => {
      vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [{ id: "k1", kind: "address", display: ADDR.value, site: SITE, seenAt: Date.now(), overflowed: false }], more: 0 });
      const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
      wireStainNotes();
      const notes = frame(NOTES_APP);
      const editor = frame(STAIN_EDITOR_APP);
      await flush();
      notes.say({ type: "stain.show", ...ADDR });
      await flush();
      act(() => render(h(StainKeptAskSheet, {}), root));
      await flushUi();
      act(() => document.querySelector<HTMLButtonElement>('[data-stain-row="k1"] button.stain-forget')?.click());
      await flushUi();
      await flush();
      expect(forgetKept).toHaveBeenCalledWith({ id: "k1" });
      expect(invoke).toHaveBeenCalledWith({ action: STAIN_FORGET_ACTION, input: { ...ADDR, undo: true } });
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [LINK] });
      expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
      // The mark is gone: a press on it now opens nothing.
      closeStainKept();
      notes.say({ type: "stain.show", ...ADDR });
      await flush();
      expect(asked()).toBeNull();
    });

    // Round eighty-one: Forget all also asks the Agent to forget every value it kept for this workspace, so every mark leaves.
    it("Forget all asks the Agent to forget all, and every mark leaves the open note and file", async () => {
      vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [{ id: "k1", kind: "address", display: ADDR.value, site: SITE, seenAt: Date.now(), overflowed: false }], more: 0 });
      const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
      wireStainNotes();
      const notes = frame(NOTES_APP);
      const editor = frame(STAIN_EDITOR_APP);
      await flush();
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [ADDR, LINK] });
      expect(editor.heard().at(-1)).toEqual({ on: true, values: [ADDR] });
      notes.say({ type: "stain.show", ...ADDR });
      await flush();
      act(() => render(h(StainKeptAskSheet, {}), root));
      await flushUi();
      const all = (scope: ParentNode) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Forget all");
      act(() => all(document)?.click());
      await flushUi();
      act(() => all(document.querySelector('[role="dialog"].mini-dialog') ?? document.createElement("div"))?.click());
      await flushUi();
      await flush();
      expect(forgetKept).toHaveBeenCalledWith("all");
      expect(invoke).toHaveBeenCalledWith({ action: STAIN_FORGET_ACTION, input: { all: true, undo: true } });
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [] });
      expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
      // No mark is left: a press on one now opens nothing.
      closeStainKept();
      notes.say({ type: "stain.show", ...LINK });
      await flush();
      expect(asked()).toBeNull();
    });

    it("a marked value not in the list is forgotten with Forget this value, and its mark leaves", async () => {
      vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
      const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
      wireStainNotes();
      const notes = frame(NOTES_APP);
      await flush();
      notes.say({ type: "stain.show", ...LINK });
      await flush();
      act(() => render(h(StainKeptAskSheet, {}), root));
      await flushUi();
      act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
      await flushUi();
      await flush();
      expect(forgetKept).not.toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledWith({ action: STAIN_FORGET_ACTION, input: { ...LINK, undo: true } });
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [ADDR] });
    });
  });

  // Round ninety-two: Forget this value, offered under the sheet a press opened even when the list has the value. It asks
  // only the Agent, the marks leave the open note and file only once that went through, and their text is not touched (the
  // frames hear only the command that lists what is still marked). With the lab off it does nothing.
  describe("Forget this value in the sheet a press opened", () => {
    let kept: Record<string, NoteStain[]>;
    let failNext: boolean;
    let root: HTMLElement;
    const flushUi = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    const ROW = { id: "k1", kind: "address" as const, display: ADDR.value, site: SITE, seenAt: Date.now(), overflowed: false };
    beforeEach(() => {
      kept = { notes: [ADDR, LINK], editor: [ADDR] };
      failNext = false;
      invoke.mockImplementation(async (req: { action: string; input: { app?: string; value?: string; origin?: string } }) => {
        if (req.action === STAIN_FORGET_ACTION) {
          if (failNext) { failNext = false; return { status: "denied", error: { code: "internal", message: "Storage is busy." } }; }
          for (const app of Object.keys(kept)) kept[app] = (kept[app] ?? []).filter((v) => !(v.value === req.input.value && v.origin === req.input.origin));
          return { status: "ok", output: { forgot: 1 } };
        }
        return { status: "ok", output: { values: kept[req.input.app ?? "notes"] } };
      });
      root = document.createElement("div");
      document.body.appendChild(root);
    });
    afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
    const forgetCalls = () => invoke.mock.calls.filter(([r]) => (r as { action: string }).action === STAIN_FORGET_ACTION);
    const pressForgetValue = async () => {
      act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
      await flushUi();
      await flush();
    };

    for (const from of ["notes", "editor"] as const) {
      it(`from a mark in ${from === "notes" ? "a note" : "an Editor file"}: the marks leave only after the Agent forgot the value`, async () => {
        vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [ROW], more: 0 });
        const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
        wireStainNotes();
        const notes = frame(NOTES_APP);
        const editor = frame(STAIN_EDITOR_APP);
        await flush();
        (from === "notes" ? notes : editor).say({ type: "stain.show", ...ADDR });
        await flush();
        act(() => render(h(StainKeptAskSheet, {}), root));
        await flushUi();
        const notesTold = notes.heard().length;
        const editorTold = editor.heard().length;
        // A failure: one plain line, nothing told, the marks stay.
        failNext = true;
        await pressForgetValue();
        expect(document.body.textContent).toContain("It was not forgotten. Storage is busy.");
        expect(notes.heard()).toHaveLength(notesTold);
        expect(editor.heard()).toHaveLength(editorTold);
        // Then it goes through: the value's marks leave the note and the file, the other value stays marked.
        await pressForgetValue();
        expect(forgetCalls()).toEqual([[{ action: STAIN_FORGET_ACTION, input: { ...ADDR, undo: true } }], [{ action: STAIN_FORGET_ACTION, input: { ...ADDR, undo: true } }]]);
        expect(forgetKept).not.toHaveBeenCalled();
        expect(notes.heard().at(-1)).toEqual({ on: true, values: [LINK] });
        expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
        expect(document.querySelector('[data-stain-row="k1"]')).not.toBeNull();
        closeStainKept();
        notes.say({ type: "stain.show", ...ADDR });
        await flush();
        expect(asked()).toBeNull();
      });
    }

    // Round ninety-five: Undo puts the value back with the Agent, and only then do the marks come back in the note and file.
    it("Undo after Forget this value brings the marks back in the note and the file, only once the Agent put it back", async () => {
      const gone: Record<string, NoteStain[]> = {};
      let failUndo = true;
      invoke.mockImplementation(async (req: { action: string; input: { app?: string; value?: string; origin?: string; undo?: string | boolean } }) => {
        if (req.action === STAIN_FORGET_ACTION) {
          for (const app of Object.keys(kept)) {
            gone[app] = (kept[app] ?? []).filter((v) => v.value === req.input.value && v.origin === req.input.origin);
            kept[app] = (kept[app] ?? []).filter((v) => !(v.value === req.input.value && v.origin === req.input.origin));
          }
          return { status: "ok", output: { forgot: 2, undo: "stu_0123456789abcdef01234567" } };
        }
        if (req.action === STAIN_RESTORE_ACTION) {
          if (failUndo) { failUndo = false; return { status: "denied", error: { code: "internal", message: "Storage is busy." } }; }
          for (const app of Object.keys(kept)) kept[app] = [...(gone[app] ?? []), ...(kept[app] ?? [])];
          return { status: "ok", output: { restored: 2 } };
        }
        return { status: "ok", output: { values: kept[req.input.app ?? "notes"] } };
      });
      vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [ROW], more: 0 });
      wireStainNotes();
      const notes = frame(NOTES_APP);
      const editor = frame(STAIN_EDITOR_APP);
      await flush();
      notes.say({ type: "stain.show", ...ADDR });
      await flush();
      act(() => render(h(StainKeptAskSheet, {}), root));
      await flushUi();
      await pressForgetValue();
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [LINK] });
      expect(editor.heard().at(-1)).toEqual({ on: true, values: [] });
      const undo = () => document.querySelector<HTMLButtonElement>("button.stain-undo-mark");
      expect(document.activeElement).toBe(undo());
      // A failure says one line, tells no frame, and keeps Undo with the keyboard on it.
      const told = [notes.heard().length, editor.heard().length];
      act(() => undo()?.click());
      await flushUi();
      await flush();
      expect(document.body.textContent).toContain("It was not marked again. Storage is busy.");
      expect([notes.heard().length, editor.heard().length]).toEqual(told);
      expect(document.activeElement).toBe(undo());
      act(() => undo()?.click());
      await flushUi();
      await flush();
      expect(invoke.mock.calls.filter(([r]) => (r as { action: string }).action === STAIN_RESTORE_ACTION)).toEqual([
        [{ action: STAIN_RESTORE_ACTION, input: { undo: "stu_0123456789abcdef01234567" } }],
        [{ action: STAIN_RESTORE_ACTION, input: { undo: "stu_0123456789abcdef01234567" } }],
      ]);
      expect(notes.heard().at(-1)).toEqual({ on: true, values: [ADDR, LINK] });
      expect(editor.heard().at(-1)).toEqual({ on: true, values: [ADDR] });
      expect(undo()).toBeNull();
      expect(document.activeElement).toBe(document.querySelector("button.stain-forget-mark"));
    });

    it("with the lab switched off after the press, it asks the Agent nothing and the marks stay", async () => {
      vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [ROW], more: 0 });
      wireStainNotes();
      const notes = frame(NOTES_APP);
      await flush();
      notes.say({ type: "stain.show", ...ADDR });
      await flush();
      act(() => render(h(StainKeptAskSheet, {}), root));
      await flushUi();
      const told = notes.heard().length;
      labOnNow.on = false;
      await pressForgetValue();
      expect(forgetCalls()).toEqual([]);
      expect(notes.heard()).toHaveLength(told);
      expect(kept.notes).toEqual([ADDR, LINK]);
      expect(document.querySelector("button.stain-forget-mark")).toBeNull();
    });
  });

  it("with the lab off a Forget asks nothing and tells nothing", async () => {
    labOnNow.on = false;
    wireStainNotes();
    const notes = frame(NOTES_APP);
    await flush();
    stainForgot();
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    expect(notes.heard()).toEqual([]);
  });
});
