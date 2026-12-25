// @vitest-environment happy-dom
// "Lay out a note or table" (Labs, `labsOutAndBack`; useLayOut.tsx, LayOut.tsx, layList.ts): the whole Canvas over a faked host, with Notes
// and Files played by a few lines. Choosing with the mouse and the keyboard, searching, answers that come late, what would come, the press and its Undo and
// Redo, and every way it cannot go on.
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
import { ROOM_MAX } from "../src/collab";
import { commands, type CommandContext } from "../src/commands";
import { COPIES_KEY, readCopies } from "../src/copies";
import type { Doc, ShapeId } from "../src/model";
import { loadEvery } from "../src/late";
import { boardAction, moreOffers } from "./fixtures/boardMenus";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

// ------------------------------------------------------------------ Notes, as far as Canvas asks it
interface Note { id: string; text: string; updatedAt: number; trashed?: boolean; kind?: string }
const notes = new Map<string, Note>();
let clock = 1000, installed: { id: string; enabled?: boolean }[] = [], before: ((action: string) => void) | null = null;
/** An answer about these words waits for this. */
const gates = new Map<string, Promise<void>>();
const view = (n: Note) => ({ id: n.id, title: n.text.split("\n").find((l) => l.trim())?.replace(/^#+\s+/, "") ?? "Untitled", text: n.text, updatedAt: n.updatedAt });
const asked = (action: string) => mocks.call.mock.calls.filter(([a]) => a === action).length;
const write = (id: string, text: string) => { const n = notes.get(id); if (n) { n.text = text; n.updatedAt = ++clock; } };
/** The workspace's folder: each file's text and when it was changed. */
const files = new Map<string, { text: string; at: number }>();
const revision = (text: string) => { let h = 7; for (const c of text) h = (Math.imul(h, 31) + (c.codePointAt(0) ?? 0)) >>> 0; return h.toString(16).padStart(16, "0"); };
function filesAnswer(action: string, input: Record<string, unknown>) {
  if (!installed.some((a) => a.id === "dev.mini.files" && a.enabled !== false)) throw new Error("No app offers that action.");
  const wire = ([path, f]: [string, { text: string; at: number }]) => ({ path, name: path.split("/").at(-1), kind: "file", size: f.text.length, mtime: f.at }), path = String(input.path), file = files.get(path);
  if (action === "files.list.v1") return { path: "", name: "", entries: [...files].filter(([p]) => !p.includes("/")).map(wire) };
  if (action === "files.search.v1") return { results: [...files].filter(([p]) => p.split("/").at(-1)?.toLowerCase().includes(String(input.query).toLowerCase())).map((f) => ({ ...wire(f), match: "name" })), bytesScanned: 0, truncated: false };
  if (!file) throw Object.assign(new Error(`${path} no longer exists.`), { code: "not_found" });
  if (action === "files.write.v1") { if (input.expectedRevision !== revision(file.text)) throw Object.assign(new Error("changed since"), { code: "conflict" }); file.text = String(input.content); return { path, bytes: 1, revision: revision(file.text) }; }
  return { path, size: 1, preview: { kind: "csv", size: 1, rows: [], source: file.text }, revision: revision(file.text) };
}
async function notesAnswer(action: string, input: Record<string, unknown>) {
  before?.(action);
  if (action.startsWith("files.")) return filesAnswer(action, input);
  if (!action.startsWith("notes.")) return {};
  if (!installed.some((a) => a.id === "dev.mini.notes" && a.enabled !== false)) throw new Error("No app offers that action.");
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== "ws_1") throw new Error("Workspace changed; return to the original workspace to save.");
  if (action === "notes.create.v1") { const n = { id: `n_${notes.size + 1}`, text: String(input.text), updatedAt: ++clock }; notes.set(n.id, n); return { id: n.id, note: view(n) }; }
  if (action === "notes.list.v1" || action === "notes.search.v1") {
    const q = String(input.query ?? "").toLowerCase(), all = [...notes.values()].filter((n) => !n.trashed && n.text.toLowerCase().includes(q)).slice(0, Number(input.limit));
    await gates.get(q);
    return { notes: all.map((n) => ({ ...view(n), kind: n.kind ?? "note", ...(q ? { snippet: `…${q}…` } : {}) })) };
  }
  const n = notes.get(String(input.id));
  if (!n) throw new Error(`No note with id ${input.id}`);
  if (n.trashed) throw new Error("That note is in Trash, so it can't be read. Restore it first.");
  if (action === "notes.get.v1") return { note: view(n) };
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
  write(n.id, String(input.text));
  return { note: view(n) };
}

// ------------------------------------------------------------------ the board
const box = (kind: string, x: number, y: number, text: string, parent = "root", n = 0) => ({ kind, parent: { id: parent, pos: `V${n}V` }, x, y, w: kind === "frame" ? 500 : 200, h: kind === "frame" ? 420 : 120, rot: 0, fill: "accent", stroke: "accent", text });
const PLAN = "# Launch plan\n\nWe open at nine.\n\n## Shortlist\n- [x] Town hall\n- The **old** mill\n\n## Budget\n| a | b |\n|---|---|\n\n- Ask for a quote\n";
let net: ReturnType<typeof relay>, kv: ReturnType<typeof fakeKv>, el: HTMLElement;
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
const docNow = (): Doc => new Map([...net.entries].filter(([, e]) => !e.tomb).map(([k, e]) => [k as ShapeId, e.value as never]));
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
const sheet = () => dialog("Lay out a note or table");
const button = (name: string, within: ParentNode = document) => { const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no "${name}" button`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(40); };
const field = () => sheet()?.querySelector<HTMLInputElement>('input[role="combobox"]') as HTMLInputElement;
const options = () => [...(sheet()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const names = () => options().map((o) => o.querySelector(".lay-name")?.textContent);
const active = () => document.getElementById(field().getAttribute("aria-activedescendant") ?? "")?.querySelector(".lay-name")?.textContent;
const says = () => sheet()?.querySelector(".lay-says")?.textContent;
const bar = () => sheet()?.querySelector(".copy-bar")?.textContent ?? "";
const type = async (words: string, ms = 260) => { await act(async () => { field().value = words; field().dispatchEvent(new Event("input", { bubbles: true })); }); await tick(ms); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
const add = (id: string, text: string, at = ++clock, more: Partial<Note> = {}) => { notes.set(id, { id, text, updatedAt: at, ...more }); };
const start = async () => { await run("copies.lay", []); await eventually(() => expect(options().length + (says()?.match(/no notes|not |off/) ? 1 : 0)).toBeGreaterThan(0)); };
const choose = async (name: string) => { const o = options().find((x) => x.querySelector(".lay-name")?.textContent === name); if (!o) throw new Error(`no "${name}" in ${names()}`); await press(o); await eventually(() => expect(bar()).not.toContain("Reading the note")); };
const frames = () => [...docNow()].filter(([, s]) => s.kind === "frame").map(([, s]) => (s as { text?: string }).text);
const stickies = () => [...docNow()].filter(([, s]) => s.kind === "sticky").map(([, s]) => (s as { text?: string }).text);
const kept = async () => readCopies(await kv.get(COPIES_KEY));
/** Someone else on the board does something. */
async function ben(act_: (r: { update(id: string, v: never): Promise<unknown>; remove(id: string): Promise<unknown> }) => Promise<unknown>) {
  const r = await fakeCollab(teamScope("member", { id: "usr_ben", name: "Ben" }), net).collab.room("canvas", {} as never);
  await act(async () => { await act_(r as never); });
  r.close();
}

beforeEach(async () => {
  net = relay();
  const shapes = Object.entries({ "r:1": box("sticky", 900, 0, "On its own") });
  await ben(async (r) => { for (const [id, s] of shapes) await r.update(id, s as never); });
  kv = fakeKv();
  notes.clear(); gates.clear(); files.clear();
  add("n_plan", PLAN); add("n_shop", "Shopping\n\n- milk\n- eggs\n");
  installed = [{ id: "dev.mini.notes" }, { id: "dev.mini.files" }, { id: "dev.mini.tables" }];
  before = null;
  Object.assign(mocks, { kv, settings: { labsOutAndBack: true } });
  mocks.call.mockReset().mockImplementation(notesAnswer);
  mocks.request.mockReset().mockImplementation(async () => installed);
  mocks.openView.mockReset(); mocks.toast.mockReset(); mocks.active.clear(); mocks.listeners.clear();
});
afterEach(async () => { await act(async () => { render(null, el); }); el.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("Choosing a note", () => {
  it("off: no row, no command, nothing asked", async () => {
    mocks.settings = {};
    await open();
    expect([can("copies.lay", []), await moreOffers("Lay out a note or table…", el)]).toEqual([false, false]);
    expect(asked("notes.list.v1")).toBe(0);
  });

  it("from More: the field has the keyboard, the newest notes stand under it, and nothing was asked before", async () => {
    await open();
    expect(asked("notes.list.v1")).toBe(0);
    await boardAction("Lay out a note or table…", el);
    await eventually(() => expect(names()).toEqual(["Shopping", "Launch plan"]));
    expect(document.activeElement).toBe(field());
    expect(options()[1]?.textContent).toContain("We open at nine. Shortlist Town hall The old mill");
    expect(active()).toBe("Shopping");
    expect(options().map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  });

  it("eight at most, by time, without the Trash, a notebook or a row that does not read", async () => {
    for (let i = 0; i < 12; i++) add(`n_${i}`, `# Note ${i}\n`, 5000 - i);
    add("n_bin", "# In the bin\n", 9000, { trashed: true });
    add("n_book", "# Cells\n", 9000, { kind: "notebook" });
    mocks.call.mockImplementation(async (a: string, i: Record<string, unknown>) => { const out = await notesAnswer(a, i) as { notes?: unknown[] }; return a === "notes.list.v1" ? { notes: [...(out.notes ?? []), null, { id: 4 }, { id: "x", updatedAt: "now" }] } : out; });
    await open();
    await start();
    expect(names()).toEqual(Array.from({ length: 8 }, (_, i) => `Note ${i}`));
  });

  it("the arrows move and wrap, Enter chooses, Escape closes and changes nothing", async () => {
    await open();
    await start();
    await key("ArrowDown"); expect(active()).toBe("Launch plan");
    await key("ArrowDown"); expect(active()).toBe("Shopping");
    await key("ArrowUp"); expect(active()).toBe("Launch plan");
    await key("Enter");
    await eventually(() => expect(bar()).toContain("2 frames with 4 sticky notes"));
    expect(document.activeElement?.textContent).toBe("Put on the board");
    const log = net.log.length;
    await key("Escape");
    await eventually(() => expect(sheet()).toBeNull());
    expect([net.log.length, (await kept()).length]).toEqual([log, 0]);
  });

  it("a search asks once when typing rests, and says when nothing has the words", async () => {
    await open();
    await start();
    await type("mi", 20); await type("mil", 20); await type("milk");
    expect(mocks.call.mock.calls.filter(([a]) => a === "notes.search.v1").map(([, i]) => (i as { query: string }).query)).toEqual(["milk"]);
    expect(names()).toEqual(["Shopping"]);
    await type("zebra");
    expect(options()).toHaveLength(0);
    expect(says()).toBe("No note or table has “zebra”. Try another word.");
    await type("");
    await eventually(() => expect(names()).toEqual(["Shopping", "Launch plan"]));
  });

  it("an answer that comes after other words were typed is dropped, and Enter does not take a row of the last search", async () => {
    let open1 = () => {}, open2 = () => {};
    gates.set("launch", new Promise((ok) => { open1 = ok; }));
    gates.set("milk", new Promise((ok) => { open2 = ok; }));
    await open();
    await start();
    await type("launch");
    await type("milk");
    await key("Enter");
    expect(field()).toBeTruthy();
    open2(); await tick();
    expect(names()).toEqual(["Shopping"]);
    open1(); await tick();
    expect(names()).toEqual(["Shopping"]);
  });

  it("no notes yet: it says so and opens Notes", async () => {
    notes.clear();
    await open();
    await start();
    expect(says()).toBe("There are no notes or tables yet. Write a note in Notes, or save a CSV file in this workspace’s folder.");
    await press(button("Open Notes"));
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.notes" }));
    expect(sheet()).toBeNull();
  });

  it("Notes missing or off: it says which, and Try again finds it once it is there", async () => {
    installed = [];
    await open();
    await start();
    expect(says()).toBe("Notes is not installed here. Install it from the Library, then try again.");
    installed = [{ id: "dev.mini.notes", enabled: false }];
    await press(button("Try again"));
    await eventually(() => expect(says()).toContain("Notes is turned off."));
    installed = [{ id: "dev.mini.notes" }];
    await press(button("Try again"));
    await eventually(() => expect(names()).toEqual(["Shopping", "Launch plan"]));
  });
});

describe("What would come, and putting it there", () => {
  const lay = async (name = "Launch plan") => { await start(); await choose(name); };

  it("says what would come, what stays and who will see it, and writes nothing", async () => {
    await open();
    const log = net.log.length;
    await lay();
    expect(bar()).toContain("Launch plan2 frames with 4 sticky notes");
    expect(bar()).toContain("Everyone on this board will see them.");
    expect(sheet()?.textContent).toContain("1 long text, table or picture stays in the note.");
    expect(sheet()?.querySelectorAll(".btn.primary")).toHaveLength(1);
    expect([net.log.length, (await kept()).length]).toEqual([log, 0]);
  });

  it("on one's own board nobody else is named", async () => {
    await open(personalCollabScope("ws_1"));
    await lay();
    expect(bar()).toContain("2 frames with 4 sticky notes");
    expect(bar()).not.toContain("Everyone");
  });

  it("one press: the frames, the record, the mark, no change to tell of, and the note's id nowhere on the board", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(sheet()).toBeNull());
    expect(frames().sort()).toEqual(["Budget", "Launch plan", "Shortlist"]);
    expect(stickies()).toEqual(expect.arrayContaining(["On its own", "We open at nine.", "Town hall", "The old mill", "Ask for a quote"]));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
    const [c] = await kept();
    expect(c).toMatchObject({ kind: "note", ref: "n_plan", workspace: "ws_1", title: "Launch plan" });
    expect((docNow().get(c?.frame as ShapeId) as { text?: string }).text).toBe("Launch plan");
    expect(c?.lines).toHaveLength(7);
    expect(notes.get("n_plan")?.text).toBe(PLAN);
    expect(asked("notes.update.v1")).toBe(0);
    expect(JSON.stringify([net.log, [...net.entries]])).not.toContain("n_plan");
    expect(mocks.toast).toHaveBeenCalledWith("“Launch plan” is on the board: 2 frames with 4 sticky notes.");
  });

  it("a later change to the note is counted under the frame", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
    write("n_plan", PLAN.replace("- Ask for a quote", "- Ask for a quote\n- Pay the deposit"));
    await act(async () => { const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10_000); window.dispatchEvent(new Event("focus")); vi.mocked(Date.now).mockRestore(); });
    await eventually(() => expect(mark()?.textContent).toBe("In Notes · 1 change"));
  });

  it("one Undo takes all of it back with the mark, and Redo brings both", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()).toBeTruthy());
    const size = docNow().size;
    await press(el.querySelector('button[aria-label^="Undo"]') as HTMLElement);
    await eventually(() => expect(docNow().size).toBe(1));
    await eventually(() => expect(mark()).toBeNull());
    expect(await kept()).toHaveLength(1);
    await press(el.querySelector('button[aria-label^="Redo"]') as HTMLElement);
    await eventually(() => expect(docNow().size).toBe(size));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
  });

  it("a note that is here already is shown, never put twice; once undone it can be laid out again", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()).toBeTruthy());
    const size = docNow().size;
    await lay();
    expect(bar()).toContain("This note is on this board already.");
    await press(button("Show it"));
    expect([sheet(), docNow().size]).toEqual([null, size]);
    expect(can("copies.note.open", [(await kept())[0]?.frame as string])).toBe(true);
    await press(el.querySelector('button[aria-label^="Undo"]') as HTMLElement);
    await eventually(() => expect(docNow().size).toBe(1));
    await lay();
    expect(bar()).toContain("2 frames with 4 sticky notes");
  });

  it("another pane put it here meanwhile: the press adds nothing and offers to show it", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()).toBeTruthy());
    const [c] = await kept(), size = docNow().size;
    await kv.set(COPIES_KEY, { v: 1, copies: [] });
    await lay();
    await kv.set(COPIES_KEY, { v: 1, copies: [c] });
    await press(button("Put on the board"));
    await eventually(() => expect(bar()).toContain("This note is on this board already."));
    expect(docNow().size).toBe(size);
  });

  it("one heading: the select appears from two headings on, and the rest is not told as changes", async () => {
    await open();
    await lay("Shopping");
    expect(sheet()?.querySelector("select")).toBeNull();
    expect(bar()).toContain("1 frame with 2 sticky notes");
    await press(button("Choose another one"));
    await eventually(() => expect(document.activeElement).toBe(field()));
    await eventually(() => expect(options()).toHaveLength(2));
    await choose("Launch plan");
    const select = sheet()?.querySelector("select") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["All of it", "Shortlist", "Budget"]);
    await act(async () => { select.value = [...select.options].find((o) => o.textContent === "Shortlist")?.value ?? ""; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await tick();
    expect(bar()).toContain("1 frame with 2 sticky notes");
    expect(sheet()?.textContent).toContain("The rest of the note stays in the note.");
    await press(button("Put on the board"));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes"));
    await tick(80);
    expect(mark()?.textContent).toBe("In Notes");
    expect(frames().sort()).toEqual(["Launch plan", "Shortlist"]);
  });

  it("a note past the limit says what stays", async () => {
    add("n_long", `# Long\n\n${Array.from({ length: 170 }, (_, i) => `- line ${i}`).join("\n")}\n`);
    await open();
    await lay("Long");
    expect(bar()).toContain("1 frame with 150 sticky notes");
    expect(sheet()?.textContent).toContain("At most 150 sticky notes and 40 headings go on the board at once, so 20 lines stay in the note.");
  });

  it("a board without room says so, and one heading may still fit", async () => {
    await ben(async (r) => { for (let i = 0; i < ROOM_MAX - 5; i++) await r.update(`z:${i}`, box("sticky", 0, 0, "") as never); });
    await open();
    await lay();
    expect(bar()).toContain("This board does not have room for 7 more shapes. Delete some, or choose one heading.");
    expect(button("Put on the board").disabled).toBe(true);
    const select = sheet()?.querySelector("select") as HTMLSelectElement;
    await act(async () => { select.selectedIndex = 1; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await tick();
    expect(button("Put on the board").disabled).toBe(false);
  }, 30_000);

  it("a board one may only look at has no row and no command", async () => {
    await open(teamScope("viewer"));
    const c = command("copies.lay");
    expect(c?.enabled?.({ ...ctx([]), readOnly: true })).toBe(false);
    expect(await moreOffers("Lay out a note or table…", el)).toBe(false);
    // Asked for all the same, nothing opens.
    await act(async () => { c?.run({ ...ctx([]), readOnly: true }); });
    expect(sheet()).toBeNull();
  });

  it("nothing for a sticky, a note in Trash and a deleted one each say so", async () => {
    add("n_art", `# Article\n\n${"word ".repeat(100)}\n`);
    await open();
    await lay("Article");
    expect(bar()).toContain("Nothing here fits on a sticky note, so it all stays in the note.");
    expect(button("Put on the board").disabled).toBe(true);
    await press(button("Choose another one"));
    await eventually(() => expect(options()).toHaveLength(3));
    (notes.get("n_plan") as Note).trashed = true;
    await choose("Launch plan");
    expect(bar()).toContain("This note is in Trash. Restore it in Notes, then try again.");
    (notes.get("n_plan") as Note).trashed = false;
    await press(button("Try again"));
    await eventually(() => expect(bar()).toContain("2 frames"));
    await press(button("Choose another one"));
    await eventually(() => expect(options()).toHaveLength(3));
    notes.delete("n_shop");
    await choose("Shopping");
    expect(bar()).toContain("This note was deleted.");
  });

  it("this device cannot keep the pair: the note is on the board and it says that they are not in step", async () => {
    await open();
    await lay();
    const set = kv.set.bind(kv);
    vi.spyOn(kv, "set").mockImplementation(async (k: string, v: unknown) => { if (k === COPIES_KEY) throw new Error("full"); return set(k, v); });
    await press(button("Put on the board"));
    await eventually(() => expect(el.textContent).toContain("so they are not kept in step."));
    expect(frames()).toContain("Launch plan");
    expect(mark()).toBeNull();
  });
});

describe("A table", () => {
  const TASKS = "\ufeffTask,Status,Owner,Price\r\nBook the venue,To do,Ann,\"1,200\"\r\nCall the caterer,Doing,Ben,\r\nPrint the badges,To do,Ann,20\r\nHire a band,,,\r\n";
  const lay = async (name = "Tasks") => { await start(); await choose(name); };
  const select = (label: string) => { const l = [...(sheet()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? "") as HTMLSelectElement; };
  const pick = async (label: string, option: string) => { const s = select(label); await act(async () => { s.value = [...s.options].find((o) => o.textContent === option)?.value ?? "?"; s.dispatchEvent(new Event("change", { bubbles: true })); }); await tick(); };
  const shown = (label: string) => [...select(label).options].find((o) => o.selected)?.textContent;
  const kinds = () => options().map((o) => `${o.querySelector(".lay-name")?.textContent}: ${o.querySelector(".canvas-cmd-recent")?.textContent?.split(" · ")[0]}`);
  const back = () => act(async () => { const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10_000); window.dispatchEvent(new Event("focus")); vi.mocked(Date.now).mockRestore(); });
  beforeEach(() => { files.set("work/Tasks.csv", { text: TASKS, at: clock + 5 }); });

  it("stands in the one list with the notes, newest first, each with a word for its kind; other files do not", async () => {
    for (const p of ["Old.tsv", "read me.txt", "~$Tasks.xlsx", ".hidden.csv", "Budget.xlsx", "x.csv.bak"]) files.set(p, { text: "a\nb\n", at: 1 });
    await open();
    expect(mocks.call.mock.calls.filter(([a]) => String(a).startsWith("files."))).toEqual([]);
    await start();
    expect(kinds()).toEqual(["Tasks: Table", "Shopping: Note", "Launch plan: Note", "Old: Table"]);
    expect(options()[0]?.textContent).toContain("work");
    // By name alone: nothing asks Files to open one.
    for (const [a, i] of mocks.call.mock.calls) if (a === "files.search.v1") expect(i).toMatchObject({ since: 0, byteBudget: 1 });
    expect(asked("files.read.v1")).toBe(0);
  });

  it("is found by its name, an Excel file too, which says what to do and opens in Tables", async () => {
    files.set("Budget.xlsx", { text: "", at: 1 });
    await open();
    await start();
    expect(names()).not.toContain("Budget.xlsx");
    await type("tas");
    expect(kinds()).toEqual(["Tasks: Table"]);
    await type("budget");
    expect(kinds()).toEqual(["Launch plan: Note", "Budget.xlsx: Excel file"].sort((a, b) => Number(a.startsWith("Launch")) - Number(b.startsWith("Launch"))));
    await press(options()[0] as HTMLElement);
    expect(bar()).toContain("This is an Excel file. Save it as CSV in Tables first, then choose that file here.");
    expect(document.activeElement?.textContent).toBe("Open in Tables");
    await press(button("Open in Tables"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.tables", view: "main", slot: "pane", params: { path: "Budget.xlsx" } });
    expect([sheet(), asked("files.read.v1")]).toEqual([null, 0]);
  });

  it("says what would come with both choices filled in, and again when another is chosen", async () => {
    await open();
    await lay();
    expect(bar()).toContain("Tasks2 frames with 4 sticky notes");
    expect(bar()).toContain("Everyone on this board will see them.");
    expect([shown("Words from"), shown("Frames from")]).toEqual(["Task", "Status"]);
    expect([...select("Frames from").options].map((o) => o.textContent)).toEqual(["No frames", "Status", "Owner", "Price"]);
    expect([...(sheet()?.querySelectorAll(".copy-cells > i[data-head]") ?? [])].map((c) => c.textContent)).toEqual(["Task", "Status", "Owner"]);
    await pick("Frames from", "No frames");
    expect(bar()).toContain("1 frame with 4 sticky notes");
    // The column the frames came from cannot be both.
    await pick("Frames from", "Owner"); await pick("Words from", "Owner");
    expect([shown("Words from"), shown("Frames from")]).toEqual(["Owner", "No frames"]);
    expect(sheet()?.textContent).toContain("1 row with nothing under “Owner” stays in the table.");
    expect([(await kept()).length, asked("files.write.v1")]).toEqual([0, 0]);
  });

  it("one press, then in step as a table: a Status in the file moves the sticky, and a sticky moved is a Status in the file", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    expect(frames().sort()).toEqual(["Doing", "Tasks", "To do"]);
    expect(stickies()).toEqual(expect.arrayContaining(["Book the venue\nOwner: Ann\nPrice: 1,200", "Hire a band"]));
    const [c] = await kept();
    expect(c).toMatchObject({ kind: "table", ref: "work/Tasks.csv", title: "Tasks", stamp: revision(TASKS), table: { words: "Task", group: "Status", parts: [{ name: "Owner", head: "Owner" }, { name: "Price", head: "Price" }] } });
    expect(JSON.stringify([net.log, [...net.entries]])).not.toContain("Tasks.csv");
    expect(mocks.toast).toHaveBeenCalledWith("“Tasks” is on the board: 2 frames with 4 sticky notes.");

    const at = (words: string) => [...docNow()].find(([, s]) => (s as { text?: string }).text?.split("\n")[0] === words) as [string, { parent: { id: string } }], under = (words: string) => (docNow().get(at(words)[1].parent.id as ShapeId) as { text?: string }).text;
    const [band, s] = at("Hire a band");
    await ben(async (r) => { await r.update(band, { ...s, parent: { id: at("Doing")[0], pos: "z" } } as never); });
    (files.get("work/Tasks.csv") as { text: string }).text = TASKS.replace("badges,To do", "badges,Doing");
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 2 changes"));
    await press(mark() as HTMLElement); await press(button("See the changes"));
    await press(button("Bring up to date"));
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    expect(files.get("work/Tasks.csv")?.text).toBe(TASKS.replace("badges,To do", "badges,Doing").replace("band,,", "band,Doing,"));
    expect(under("Print the badges")).toBe("Doing");
  });

  it("with only the first rows on the board it tells of no change, and the sheet lists a few of the others and counts the rest", async () => {
    files.set("Seats.csv", { text: `Seat,Side\n${Array.from({ length: 200 }, (_, i) => `Row ${String.fromCharCode(97 + (i % 26))}${i},${i % 2 ? "Left" : "Right"}`).join("\n")}\n`, at: 2 });
    await open();
    await lay("Seats");
    expect(bar()).toContain("with 150 sticky notes");
    expect(sheet()?.textContent).toContain("so 50 rows stay in the table.");
    await press(button("Put on the board"));
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    await tick(80);
    expect(mark()?.textContent).toBe("In Tables");
    await run("copies.table.changes", [(await kept())[0]?.frame as string]);
    const s = dialog("Bring both up to date") as HTMLElement;
    expect(s.querySelectorAll(".copy-row")).toHaveLength(30);
    expect(s.textContent).toContain("20 more lines are in the table and not on the board.");
    expect(button("Bring up to date", s).disabled).toBe(true);
  });

  it("one that is here already is shown, never put twice", async () => {
    await open();
    await lay();
    await press(button("Put on the board"));
    await eventually(() => expect(mark()).toBeTruthy());
    const size = docNow().size;
    await lay();
    expect(bar()).toContain("This table is on this board already.");
    expect(select("Words from")).toBeNull();
    await press(button("Show it"));
    expect([sheet(), docNow().size]).toEqual([null, size]);
  });

  it("gone, too large, not text, and without headings each say so", async () => {
    files.set("Bare.csv", { text: "Task,Status\n", at: 2 });
    files.set("Many.csv", { text: `Task\n${"x\n".repeat(2001)}`, at: 2 });
    await open();
    await lay("Bare");
    expect(bar()).toContain("This table has no headings with rows under them.");
    expect(button("Put on the board").disabled).toBe(true);
    await press(button("Choose another one"));
    await eventually(() => expect(options().length).toBeGreaterThan(0));
    await choose("Many");
    expect(bar()).toContain("This table has more than 2,000 rows");
    await press(button("Choose another one"));
    await eventually(() => expect(options().length).toBeGreaterThan(0));
    files.delete("work/Tasks.csv");
    await choose("Tasks");
    expect(bar()).toContain("This table was moved, renamed or deleted. Choose another one.");
    const real = mocks.call.getMockImplementation() as (a: string, i: Record<string, unknown>) => Promise<unknown>;
    for (const [kind, says] of [["oversize", "The table is over 900 KB"], ["binary", "save it as “CSV UTF-8”"]] as const) {
      mocks.call.mockImplementation(async (a: string, i: Record<string, unknown>) => (a === "files.read.v1" ? { path: i.path, size: 1, preview: { kind, size: 1 } } : real(a, i)));
      await press(button("Choose another one"));
      await eventually(() => expect(options().length).toBeGreaterThan(0));
      await choose("Bare");
      expect(bar()).toContain(says);
    }
  });

  it("without Files the notes still stand there, and it says what is missing", async () => {
    installed = installed.filter((a) => a.id !== "dev.mini.files");
    await open();
    await start();
    expect(names()).toEqual(["Shopping", "Launch plan"]);
    expect(says()).toBe("Files is not installed here. Install it from the Library, then try again.");
  });
});

describe("The dialog alone", () => {
  it("a board that becomes view only while it is open says so and adds nothing", async () => {
    const { LayOut } = await import("../src/LayOut");
    el = document.createElement("div"); el.className = "canvas-app"; document.body.append(el);
    const put = vi.fn(), show = (readOnly: boolean) => act(async () => { render(<LayOut readOnly={readOnly} shared shapes={1} find={async () => ({ is: "found", rows: [{ kind: "note", id: "n", title: "T", words: "", at: 1 }], more: false })}
      look={async () => ({ is: "read", now: { ref: "n", title: "T", text: "# T\n- a\n", stamp: "1" } })} here={async () => null} put={put} show={() => {}} openNotes={() => {}} openTable={() => {}} onClose={() => {}} />, el); });
    await show(false);
    await tick();
    await choose("T");
    expect(bar()).toContain("1 frame with 1 sticky note");
    await show(true);
    expect(bar()).toContain("You can look at this board and not change it, so no note can be put on it.");
    expect(bar()).not.toContain("Everyone");
    expect(button("Put on the board").disabled).toBe(true);
    await press(button("Put on the board"));
    expect(put).not.toHaveBeenCalled();
  });
});
