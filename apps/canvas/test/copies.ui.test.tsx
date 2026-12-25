// @vitest-environment happy-dom
// A frame kept as a note and brought up to date (Labs, `labsOutAndBack`; useCopies.tsx, CopyMark.tsx, CopySheet.tsx): the whole Canvas over a
// faked host, with Notes played by a few lines that refuse what the real one refuses. The menu row, the mark, the small panel, the sheet,
// one step of Undo on both sides, and what happens when the note changed meanwhile, is gone, or Notes is not there.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(data: unknown) => void>>(),
  active: new Set<(on: boolean) => void>(), openView: vi.fn(), toast: vi.fn(), call: vi.fn(), request: vi.fn(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; },
      view: { params: {} }, handle, duplicate: real.makeDuplicate(handle), visible: true,
      on: (ev: string, cb: (d: unknown) => void) => { const s = mocks.listeners.get(ev) ?? new Set(); s.add(cb); mocks.listeners.set(ev, s); return () => s.delete(cb); },
      ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView }, activeInterval: () => () => {},
      onActive: (cb: (on: boolean) => void) => { mocks.active.add(cb); cb(true); return () => { mocks.active.delete(cb); }; },
      cap: async () => ({ actions: [] }), call: mocks.call, request: mocks.request,
    },
  };
});
import { App } from "../src/App";
import { commands, type CommandContext } from "../src/commands";
import { COPIES_KEY, readCopies } from "../src/copies";
import type { Doc, ShapeId } from "../src/model";
import { loadEvery } from "../src/late";
import { menuRows, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

// ------------------------------------------------------------------ Notes, as far as Canvas asks it
interface Note { id: string; text: string; updatedAt: number; trashed?: boolean }
const notes = new Map<string, Note>();
let clock = 1000, installed: { id: string; enabled?: boolean }[] = [], before: ((action: string) => void) | null = null;
const view = (n: Note) => ({ id: n.id, title: n.text.split("\n").find((l) => l.trim())?.replace(/^#+\s+/, "") ?? "Untitled", text: n.text, updatedAt: n.updatedAt });
const asked = (action: string) => mocks.call.mock.calls.filter(([a]) => a === action).length;
const write = (id: string, text: string) => { const n = notes.get(id); if (n) { n.text = text; n.updatedAt = ++clock; } };
async function notesAnswer(action: string, input: Record<string, unknown>) {
  before?.(action);
  if (!action.startsWith("notes.")) return {};
  if (!installed.some((a) => a.id === "dev.mini.notes" && a.enabled !== false)) throw new Error("No app offers that action.");
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== "ws_1") throw new Error("Workspace changed; return to the original workspace to save.");
  if (action === "notes.create.v1") { const n = { id: `n_${notes.size + 1}`, text: String(input.text), updatedAt: ++clock }; notes.set(n.id, n); return { id: n.id, note: view(n) }; }
  const n = notes.get(String(input.id));
  if (!n) throw new Error(`No note with id ${input.id}`);
  if (n.trashed) throw new Error("That note is in Trash, so it can't be read. Restore it first.");
  if (action === "notes.get.v1") return { note: view(n) };
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
  write(n.id, String(input.text));
  return { note: view(n) };
}
const note = () => [...notes.values()].at(-1) as Note;

// ------------------------------------------------------------------ the board
const box = (kind: string, x: number, y: number, text: string, parent = "root", n = 0) => ({ kind, parent: { id: parent, pos: `V${n}V` }, x, y, w: kind === "frame" ? 500 : 200, h: kind === "frame" ? 420 : 120, rot: 0, fill: "accent", stroke: "accent", text });
const PLAN = "# Launch plan\n\n- Book the venue\n- Call the caterer\n- Print the badges\n";
let net: ReturnType<typeof relay>, kv: ReturnType<typeof fakeKv>, el: HTMLElement;
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
const docNow = (): Doc => new Map([...net.entries].filter(([, e]) => !e.tomb).map(([k, e]) => [k as ShapeId, e.value as never]));
const wordsOn = (id: string) => (net.entries.get(id)?.value as { text?: string } | undefined)?.text;
async function open(scope: CollabScope = teamScope("member")) {
  mocks.collab = fakeCollab(scope, net).collab;
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<App />, el); });
  await tick(80);
}
const ctx = (selection: string[]): CommandContext => { const doc = docNow(); return { doc, selection: selection as ShapeId[], readOnly: false, presenting: false }; };
const command = (id: string) => commands.list().find((c) => c.id === id);
const can = (id: string, selection: string[]) => { const c = command(id); return !!c && (c.enabled?.(ctx(selection)) ?? true); };
const run = async (id: string, selection: string[]) => { if (!can(id, selection)) throw new Error(`${id} is not offered`); await act(async () => { command(id)?.run(ctx(selection)); }); await tick(); };
const mark = () => el.querySelector<HTMLButtonElement>(".copy-mark");
const dialog = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => (d.getAttribute("aria-label") ?? document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent ?? "").includes(name)) ?? null;
const sheet = () => dialog("Bring both up to date");
const button = (name: string, within: ParentNode = document) => { const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no "${name}" button`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(40); };
const rows = () => [...(sheet()?.querySelectorAll<HTMLElement>(".copy-row") ?? [])].map((r) => ({ text: r.textContent ?? "", box: r.querySelector<HTMLInputElement>("input"), el: r }));
const rowOf = (words: string) => { const r = rows().find((x) => x.text.includes(words)); if (!r) throw new Error(`no row "${words}" in ${rows().map((x) => x.text).join(" / ")}`); return r; };
let later = 0;
const back = async () => { later += 5000; await act(async () => { vi.spyOn(Date, "now").mockReturnValue(Date.now() + later); window.dispatchEvent(new Event("focus")); vi.mocked(Date.now).mockRestore(); }); await tick(40); };
const kept = async () => readCopies(await kv.get(COPIES_KEY));
/** A board whose frame is a note, both the same. */
async function withNote(scope?: CollabScope) {
  await open(scope);
  await run("copies.note.keep", ["f:1"]);
  await eventually(() => expect(mark()).toBeTruthy());
}
const seeChanges = async () => { await press(mark() as HTMLElement); await press(button("See the changes")); await eventually(() => expect(sheet()).toBeTruthy()); };

/** Someone else on the board does something. */
async function ben(act_: (r: { update(id: string, v: never): Promise<unknown>; remove(id: string): Promise<unknown> }) => Promise<unknown>) {
  const r = await fakeCollab(teamScope("member", { id: "usr_ben", name: "Ben" }), net).collab.room("canvas", {} as never);
  await act(async () => { await act_(r as never); });
  r.close();
}
const benWrites = (id: string, text: string) => ben((r) => r.update(id, { ...(net.entries.get(id)?.value as object), text } as never));

beforeEach(async () => {
  net = relay();
  const shapes = Object.entries({ "f:1": box("frame", 0, 0, "Launch plan"), "a:1": box("sticky", 24, 32, "Book the venue", "f:1", 1), "a:2": box("sticky", 248, 32, "Call the caterer", "f:1", 2), "a:3": box("sticky", 24, 200, "Print the badges", "f:1", 3), "r:1": box("sticky", 900, 0, "On its own", "root", 4) });
  await ben(async (r) => { for (const [id, s] of shapes) await r.update(id, s as never); });
  kv = fakeKv();
  notes.clear();
  installed = [{ id: "dev.mini.notes" }];
  before = null;
  Object.assign(mocks, { kv, settings: { labsOutAndBack: true } });
  mocks.call.mockReset().mockImplementation(notesAnswer);
  mocks.request.mockReset().mockImplementation(async () => installed);
  mocks.openView.mockReset(); mocks.toast.mockReset(); mocks.active.clear(); mocks.listeners.clear();
});
afterEach(async () => { await act(async () => { render(null, el); }); el.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("Keep as a note", () => {
  it("off: no row, no command, nothing read or written", async () => {
    mocks.settings = {};
    await kv.set(COPIES_KEY, { v: 1, copies: [{ id: "c", board: "x", workspace: "ws_1", frame: "f:1", kind: "note", ref: "n_1", title: "T", at: 1, stamp: "1", lines: [] }] });
    const get = vi.spyOn(kv, "get");
    await open();
    expect(can("copies.note.keep", ["f:1"])).toBe(false);
    await press(el.querySelector('button[aria-label="Export"]') as HTMLElement);
    expect(menuRows("Export").map(rowLabel)).toContain("Write up as a note…");
    expect(menuRows("Export").map(rowLabel)).not.toContain("Keep as a note");
    expect(get.mock.calls.some(([k]) => k === COPIES_KEY)).toBe(false);
    expect(mocks.call.mock.calls.filter(([a]) => String(a).startsWith("notes."))).toEqual([]);
    expect(mark()).toBeNull();
  });

  it("from the Export menu: the whole board, then its own note", async () => {
    await open();
    const row = async () => { await press(el.querySelector('button[aria-label="Export"]') as HTMLElement); return menuRows("Export"); };
    const first = await row();
    expect(first.map(rowLabel)).toContain("Keep as a note");
    expect(first.map(rowLabel)).not.toContain("Write up as a note…");
    await press(first.find((b) => rowLabel(b) === "Keep as a note") as HTMLElement);
    await eventually(() => expect(notes.size).toBe(1));
    expect(note().text).toMatch(/\n\n- On its own\n\n## Launch plan\n\n- Book the venue\n/);
    await eventually(() => expect(el.textContent).toContain("is a note now"));
    // The whole board has no corner: no mark, and no line while both are the same.
    expect(mark()).toBeNull();
    expect(el.querySelector('[data-mini-region="copy-line"]')).toBeNull();
    await press(button("Open", el));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_1" } });
    expect((await row()).map(rowLabel)).toContain("Open its note");
  });

  it("a frame: the note, the notice, the record on this device and the mark", async () => {
    await withNote();
    expect(note().text).toBe(PLAN);
    expect(el.textContent).toContain("“Launch plan” is a note now");
    expect(mark()?.textContent).toBe("In Notes");
    expect(mark()?.getAttribute("aria-label")).toBe("Launch plan: In Notes. See what this frame became");
    const [c] = await kept();
    expect(c).toMatchObject({ frame: "f:1", kind: "note", ref: "n_1", workspace: "ws_1", title: "Launch plan" });
    expect(c?.lines).toHaveLength(4);
    // The note's id is on this device and nowhere on the board.
    expect(JSON.stringify(net.log)).not.toContain("n_1");
    expect(JSON.stringify([...net.entries])).not.toContain("n_1");
    expect([can("copies.note.keep", ["f:1"]), can("copies.note.open", ["f:1"]), can("copies.note.changes", ["f:1"]), can("copies.note.stop", ["f:1"])]).toEqual([false, true, false, true]);
    expect(can("copies.note.keep", ["a:1"])).toBe(false);
  });

  it("without Notes it says so and makes nothing", async () => {
    installed = [];
    await open();
    await run("copies.note.keep", ["f:1"]);
    await eventually(() => expect(el.textContent).toContain("Notes is not installed here. Install it from the Library, then try again."));
    installed = [{ id: "dev.mini.notes", enabled: false }];
    await run("copies.note.keep", ["f:1"]);
    await eventually(() => expect(el.textContent).toContain("Notes is turned off."));
    expect([notes.size, (await kept()).length]).toEqual([0, 0]);
  });

  it("a frame with no words is not a note", async () => {
    await ben((r) => r.update("e:1", box("frame", 0, 900, "Empty") as never));
    await open();
    await run("copies.note.keep", ["e:1"]);
    await eventually(() => expect(el.textContent).toContain("There are no words in this frame yet."));
    expect(notes.size).toBe(0);
  });
});

describe("The mark and its panel", () => {
  it("both the same: one sentence, and the note as the main button", async () => {
    await withNote();
    await press(mark() as HTMLElement);
    const panel = dialog("a note") as HTMLElement;
    expect(panel.textContent).toContain("Both were the same a moment ago.");
    expect(mark()?.getAttribute("aria-expanded")).toBe("true");
    expect(panel.querySelectorAll(".btn.primary")).toHaveLength(1);
    await press(button("Open the note", panel));
    expect(mocks.openView).toHaveBeenCalledOnce();
    expect(dialog("a note")).toBeNull();
  });

  it("counts what changed on either side when the person comes back, and not before", async () => {
    await withNote();
    const reads = asked("notes.get.v1");
    write("n_1", PLAN.replace("Book the venue", "Book the big venue").concat("- Hire a band\n"));
    await tick(80);
    expect(asked("notes.get.v1")).toBe(reads);
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 2 changes"));
    await press(mark() as HTMLElement);
    expect(dialog("a note")?.textContent).toContain("2 changes since both were the same, a moment ago.");
    expect(document.querySelector(".copy-panel .btn.primary")?.textContent).toBe("See the changes");
  });

  it("a note in Trash, or deleted, says so and offers a new one", async () => {
    await withNote();
    note().trashed = true;
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("Note in Trash"));
    notes.clear();
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("Note deleted"));
    await press(mark() as HTMLElement);
    expect(dialog("a note")?.textContent).toContain("This note was deleted.");
    await press(button("Make a new note"));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
    expect((await kept()).map((c) => c.ref)).toEqual(["n_1"]);
    expect(notes.size).toBe(1);
  });

  it("stops: the mark goes, the note stays", async () => {
    await withNote();
    await press(mark() as HTMLElement);
    await press(button("Stop keeping in step"));
    await eventually(() => expect(mark()).toBeNull());
    expect([notes.size, (await kept()).length]).toEqual([1, 0]);
  });

  it("Notes that cannot be asked says nothing about the note", async () => {
    await withNote();
    installed = [];
    await back();
    expect(mark()?.textContent).toBe("In Notes");
    await press(mark() as HTMLElement);
    await eventually(() => expect(dialog("a note")?.textContent).toContain("Notes is not installed here."));
    expect((await kept()).length).toBe(1);
  });
});

describe("Bring both up to date", () => {
  /** The board says "Print the name badges", the note a bigger venue, a band, and no caterer. */
  async function bothChanged(scope?: CollabScope) {
    await withNote(scope);
    await benWrites("a:3", "Print the name badges");
    write("n_1", "# Launch plan\n\nKept by hand.\n\n- [x] Book the big venue\n- Print the badges\n- Hire a band\n");
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 5 changes"));
    await seeChanges();
  }

  it("lists what goes where, with removals unticked, and says what the button will do", async () => {
    await bothChanged();
    expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("3 changes to the board, 1 to the note");
    expect(rowOf("Book the").box?.checked).toBe(true);
    expect(rowOf("Call the caterer").box?.checked).toBe(false);
    expect(rowOf("Call the caterer").text).toContain("Also remove it from the board");
    expect(rowOf("Book the").el.querySelector("ins")?.textContent?.trim()).toBe("big");
    await press(rowOf("Hire a band").box as HTMLElement);
    expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("2 changes to the board, 1 to the note");
    // One main button in the whole sheet.
    expect(sheet()?.querySelectorAll(".btn.primary")).toHaveLength(1);
  });

  it("one press changes both, the note only where it has to; Undo takes both back", async () => {
    await bothChanged();
    const theirs = note().text;
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()).toBeNull());
    expect(note().text).toBe(theirs.replace("Print the badges", "Print the name badges"));
    await eventually(() => expect(wordsOn("a:1")).toBe("Book the big venue"));
    expect([...docNow().values()].map((s) => (s as { text?: string }).text)).toEqual(expect.arrayContaining(["Kept by hand.", "Hire a band", "Call the caterer"]));
    expect(el.textContent).toContain("Brought up to date. 1 change was left as it is");
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 1 change"));
    await press(button("Undo", el));
    await eventually(() => { expect(wordsOn("a:1")).toBe("Book the venue"); expect(note().text).toBe(theirs); });
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 5 changes"));
    expect(docNow().size).toBe(5);
  });

  it("the note changed while the sheet was open: nothing is written, and the sheet shows what it says now", async () => {
    await bothChanged();
    write("n_1", note().text.replace("Hire a band", "Hire a choir"));
    const theirs = note().text, log = net.log.length;
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("Something changed while this was open."));
    expect(rowOf("Hire a choir").box?.checked).toBe(true);
    expect([note().text, net.log.length]).toEqual([theirs, log]);
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()).toBeNull());
    expect(note().text).toContain("Print the name badges");
  });

  it("the note changed between the look and the write: Notes refuses, and the board is left alone", async () => {
    await bothChanged();
    const log = net.log.length;
    before = (action) => { if (action === "notes.update.v1") { before = null; write("n_1", `${note().text}- One more\n`); } };
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()?.textContent).toContain("The note changed while this was open, so nothing was changed."));
    expect(rowOf("One more").box).toBeTruthy();
    expect([wordsOn("a:1"), net.log.length]).toEqual(["Book the venue", log]);
  });

  it("the note went to Trash meanwhile: it says so and changes nothing", async () => {
    await bothChanged();
    const log = net.log.length;
    note().trashed = true;
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()?.textContent).toContain("The note is in Trash, so nothing was changed."));
    expect(net.log.length).toBe(log);
  });

  it("a line changed on both sides waits for a choice", async () => {
    await withNote();
    await benWrites("a:1", "Book the small venue");
    write("n_1", PLAN.replace("Book the venue", "Book the big venue"));
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 1 change"));
    await seeChanges();
    expect(sheet()?.textContent).toContain("Changed in both");
    expect(button("Bring up to date").disabled).toBe(true);
    const choice = sheet()?.querySelector('[role="radiogroup"]') as HTMLElement;
    expect([...choice.querySelectorAll('[role="radio"]')].map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([["Board’s words", "false"], ["Note’s words", "false"]]);
    await press(button("Board’s words"));
    await press(button("Bring up to date"));
    await eventually(() => expect(note().text).toBe(PLAN.replace("Book the venue", "Book the small venue")));
    expect(wordsOn("a:1")).toBe("Book the small venue");
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
  });

  it("on a board other people can open it says that they will see the words; on one's own it does not", async () => {
    await bothChanged();
    expect(sheet()?.textContent).toContain("Everyone on this board will see them.");
  });

  it("on a personal board nobody else is named", async () => {
    mocks.settings = { labsOutAndBack: true, labsListNotes: true };
    await open(personalCollabScope("ws_1"));
    await act(async () => {
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: { getData: () => "Book the venue\nCall the caterer", files: [], items: [], types: ["text/plain"] } });
      window.dispatchEvent(paste);
    });
    await tick(60);
    await run("copies.note.keep", []);
    await eventually(() => expect(notes.size).toBe(1));
    write("n_1", `${note().text}- Hire a band\n`);
    await back();
    await press(button("Open", el));
    await eventually(() => button("See them", el));
    await press(button("See them", el));
    await eventually(() => expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("1 change to the board"));
    expect(sheet()?.textContent).not.toContain("Everyone on this board");
  });

  it("someone who may only look can bring the note up to date and not the board", async () => {
    await bothChanged(teamScope("viewer"));
    expect(sheet()?.textContent).toContain("You can look at this board and not change it, so only the note can be brought up to date.");
    expect(rowOf("Hire a band").box).toMatchObject({ checked: false, disabled: true });
    expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("1 change to the note");
    const log = net.log.length;
    await press(button("Bring up to date"));
    await eventually(() => expect(note().text).toContain("Print the name badges"));
    expect(net.log.length).toBe(log);
  });

  it("the whole board has a quiet line instead of a mark", async () => {
    await open();
    await run("copies.note.keep", []);
    await eventually(() => expect(notes.size).toBe(1));
    await press(button("Open", el));
    write("n_1", note().text.replace("On its own", "All on its own"));
    await back();
    await eventually(() => expect(el.querySelector('[data-mini-region="copy-line"]')?.textContent).toContain("The board’s note has 1 change"));
    await press(button("See them", el));
    await eventually(() => expect(sheet()).toBeTruthy());
    await press(button("Bring up to date"));
    await eventually(() => expect(wordsOn("r:1")).toBe("All on its own"));
    expect(el.textContent).toContain("Both are up to date");
  });

  it("a frame taken off the board takes its mark with it, and Undo brings both back", async () => {
    await withNote();
    const f = net.entries.get("f:1") as { value: unknown };
    await ben(async (r) => { for (const id of ["a:1", "a:2", "a:3", "f:1"]) await r.remove(id); });
    await eventually(() => expect(mark()).toBeNull());
    expect((await kept()).length).toBe(1);
    await ben((r) => r.update("f:1", f.value as never));
    await eventually(() => expect(mark()).toBeTruthy());
  });

  it("works from the keyboard: the button has the focus, Escape closes and changes nothing", async () => {
    await bothChanged();
    const log = net.log.length, theirs = note().text;
    expect(document.activeElement?.textContent).toBe("Bring up to date");
    for (const r of rows()) expect(r.box?.closest("label")?.textContent?.trim() || r.el.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBeTruthy();
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await eventually(() => expect(sheet()).toBeNull());
    expect([net.log.length, note().text]).toEqual([log, theirs]);
  });
});
