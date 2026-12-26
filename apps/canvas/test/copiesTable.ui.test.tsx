// @vitest-environment happy-dom
// A frame kept as a table and brought up to date (Labs, `labsOutAndBack`; useCopies.tsx, tableLink.ts, CopyMark.tsx, CopySheet.tsx): the
// whole Canvas over a faked host, with Files, the Editor and Notes played by a few lines that refuse what the real ones refuse. The note's
// own ways through the same hook are in copies.ui.test.tsx; here is what a table adds, and a frame that is both.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(data: unknown) => void>>(),
  openView: vi.fn(), send: vi.fn(), call: vi.fn(), request: vi.fn(),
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
      ui: { setTitle: () => {}, toast: () => {}, openView: mocks.openView }, intents: { send: mocks.send }, activeInterval: () => () => {},
      onActive: (cb: (on: boolean) => void) => { cb(true); return () => {}; }, cap: async () => ({ actions: [] }), call: mocks.call, request: mocks.request,
    },
  };
});
import { App } from "../src/App";
import { commands, type CommandContext } from "../src/commands";
import { COPIES_KEY, readCopies } from "../src/copies";
import type { Doc, ShapeId } from "../src/model";
import { tableName } from "../src/tableLink";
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

// ------------------------------------------------------------------ Files, the Editor and Notes, as far as Canvas asks them
const files = new Map<string, string>(), notes = new Map<string, { id: string; text: string; updatedAt: number }>();
let clock = 1000, installed: { id: string; enabled?: boolean }[] = [], before: ((action: string) => void) | null = null, size = 0, older = false;
const revision = (text: string) => { let h = 7; for (const c of text) h = (Math.imul(h, 31) + (c.codePointAt(0) ?? 0)) >>> 0; return h.toString(16).padStart(16, "0"); };
const fail = (message: string, code = "worker_error"): never => { throw Object.assign(new Error(message), { code }); };
const asked = (action: string) => mocks.call.mock.calls.filter(([a]) => a === action).length;
async function answer(action: string, input: Record<string, unknown>) {
  before?.(action);
  const app = action.split(".")[0] ?? "", path = String(input.path);
  if (!["files", "editor", "notes"].includes(app)) return {};
  if (!installed.some((a) => a.id === `dev.mini.${app}` && a.enabled !== false)) fail("No app offers that action.", "not_found");
  const text = files.get(path);
  if (action === "files.create.v1") { if (text !== undefined) fail(`"${path}" already exists in this folder.`); files.set(path, String(input.content)); return { path, bytes: 1 }; }
  if (action === "files.read.v1") {
    if (text === undefined) return fail(`${path} no longer exists.`, "not_found");
    if (size) return { path, size, preview: { kind: "oversize", size, summary: "Preview limited." } };
    if (text.includes("\0")) return { path, size: 1, preview: { kind: "binary", size: 1, summary: "Binary." } };
    return { path, size: 1, preview: { kind: "csv", size: 1, rows: text.split("\r\n").map((r) => r.split(",")), ...(input.source === true && !older ? { source: text } : {}) }, revision: revision(text) };
  }
  if (action === "editor.read.v1") return text === undefined ? fail("not found") : { path, content: text, size: text.length };
  if (action === "files.write.v1") {
    if (text === undefined || revision(text) !== input.expectedRevision) fail("The file changed since you opened it. Review the current file before saving again.", "conflict");
    files.set(path, String(input.content));
    return { path, bytes: 1, revision: revision(String(input.content)) };
  }
  if (action === "notes.create.v1") { const n = { id: `n_${notes.size + 1}`, text: String(input.text), updatedAt: ++clock }; notes.set(n.id, n); return { note: n }; }
  const n = notes.get(String(input.id));
  if (!n) return fail(`No note with id ${input.id}`);
  if (action === "notes.update.v1") { if (input.expectedUpdatedAt !== n.updatedAt) fail("That note changed since."); Object.assign(n, { text: input.text, updatedAt: ++clock }); }
  return { note: { ...n } };
}
const PLAN = "Launch plan.csv", file = (path = PLAN) => files.get(path) ?? "";
const TEXT = "\ufeffNote,Owner\r\nBook the venue,Ann\r\nCall the caterer,Ben\r\nPrint the badges,Ann\r\n";

// ------------------------------------------------------------------ the board
const box = (kind: string, x: number, y: number, text: string, parent = "root", n = 0) => ({ kind, parent: { id: parent, pos: `V${n}V` }, x, y, w: kind === "frame" ? 500 : 200, h: kind === "frame" ? 420 : 120, rot: 0, fill: "accent", stroke: "accent", text });
let net: ReturnType<typeof relay>, kv: ReturnType<typeof fakeKv>, el: HTMLElement, later = 0;
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
const docNow = (): Doc => new Map([...net.entries].filter(([, e]) => !e.tomb).map(([k, e]) => [k as ShapeId, e.value as never]));
const wordsOn = (id: string) => (net.entries.get(id)?.value as { text?: string } | undefined)?.text;
async function open(role: "member" | "viewer" = "member") {
  mocks.collab = fakeCollab(teamScope(role), net).collab;
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<App />, el); });
  await tick(80);
}
const ctx = (selection: string[]): CommandContext => ({ doc: docNow(), selection: selection as ShapeId[], readOnly: false, presenting: false });
const command = (id: string) => commands.list().find((c) => c.id === id);
const can = (id: string, selection: string[]) => { const c = command(id); return !!c && (c.enabled?.(ctx(selection)) ?? true); };
const run = async (id: string, selection: string[]) => { if (!can(id, selection)) throw new Error(`${id} is not offered`); await act(async () => { command(id)?.run(ctx(selection)); }); await tick(); };
const mark = () => el.querySelector<HTMLButtonElement>(".copy-mark");
const dialog = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => (d.getAttribute("aria-label") ?? document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent ?? "").includes(name)) ?? null;
const panel = () => dialog("a table") as HTMLElement, sheet = () => dialog("Bring both up to date");
const button = (name: string, within: ParentNode = document) => { const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no "${name}" button`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(40); };
const back = async () => { later += 5000; await act(async () => { vi.spyOn(Date, "now").mockReturnValue(Date.now() + later); window.dispatchEvent(new Event("focus")); vi.mocked(Date.now).mockRestore(); }); await tick(40); };
const kept = async () => readCopies(await kv.get(COPIES_KEY));
async function withTable(role?: "member" | "viewer") {
  await open(role);
  await run("copies.table.keep", ["f:1"]);
  await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
}
const seeChanges = async () => { await press(mark() as HTMLElement); await press(button("See the changes")); await eventually(() => expect(sheet()).toBeTruthy()); };
async function ben(act_: (r: { update(id: string, v: never): Promise<unknown>; remove(id: string): Promise<unknown> }) => Promise<unknown>) {
  const r = await fakeCollab(teamScope("member", { id: "usr_ben", name: "Ben" }), net).collab.room("canvas", {} as never);
  await act(async () => { await act_(r as never); });
  r.close();
}
const benWrites = (id: string, text: string) => ben((r) => r.update(id, { ...(net.entries.get(id)?.value as object), text } as never));

beforeEach(async () => {
  net = relay();
  const shapes = Object.entries({ "f:1": box("frame", 0, 0, "Launch plan"), "a:1": box("sticky", 24, 32, "Book the venue\nOwner: Ann", "f:1", 1), "a:2": box("sticky", 248, 32, "Call the caterer\nOwner: Ben", "f:1", 2), "a:3": box("sticky", 24, 200, "Print the badges\nOwner: Ann", "f:1", 3), "r:1": box("sticky", 900, 0, "On its own", "root", 4) });
  await ben(async (r) => { for (const [id, s] of shapes) await r.update(id, s as never); });
  kv = fakeKv();
  files.clear(); notes.clear();
  installed = ["notes", "files", "editor", "tables"].map((a) => ({ id: `dev.mini.${a}` }));
  before = null; size = 0; older = false;
  Object.assign(mocks, { kv, settings: { labsOutAndBack: true } });
  mocks.call.mockReset().mockImplementation(answer);
  mocks.request.mockReset().mockImplementation(async () => installed);
  mocks.openView.mockReset(); mocks.send.mockReset().mockResolvedValue({ status: "ok" }); mocks.listeners.clear();
});
afterEach(async () => { await act(async () => { render(null, el); }); el.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("Keep as a table", () => {
  it("off: no row, no command, nothing asked of Files", async () => {
    mocks.settings = {};
    await open();
    expect(can("copies.table.keep", ["f:1"])).toBe(false);
    await press(el.querySelector('button[aria-label="Export"]') as HTMLElement);
    expect(menuRows("Export").map(rowLabel)).not.toContain("Keep as a table");
    expect([asked("files.read.v1"), asked("files.create.v1"), asked("editor.read.v1")]).toEqual([0, 0, 0]);
  });

  it("from the Export menu beside the note: the file, the notice, the record on this device", async () => {
    await open();
    const rows = async () => { await press(el.querySelector('button[aria-label="Export"]') as HTMLElement); return menuRows("Export"); };
    const first = await rows(), names = first.map(rowLabel);
    expect(names.indexOf("Keep as a table")).toBe(names.indexOf("Keep as a note") + 1);
    await press(first.find((b) => rowLabel(b) === "Keep as a table") as HTMLElement);
    await eventually(() => expect(files.size).toBe(1));
    const [path, text] = [...files][0] ?? ["", ""];
    expect(text).toBe(`\ufeffGroup,Note,Owner\r\n,On its own,\r\nLaunch plan,Book the venue,Ann\r\nLaunch plan,Call the caterer,Ben\r\nLaunch plan,Print the badges,Ann\r\n`);
    await eventually(() => expect(el.textContent).toContain(`“${path.replace(".csv", "")}” is a table now`));
    await press(button("Open", el));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.tables", view: "main", slot: "pane", params: { path } });
    expect((await rows()).map(rowLabel)).toEqual(expect.arrayContaining(["Keep as a note", "Open its table"]));
  });

  it("a frame: the path is on this device and nowhere on the board, and is read without going into Recent", async () => {
    await withTable();
    expect(file()).toBe(TEXT);
    expect((await kept())[0]).toMatchObject({ frame: "f:1", kind: "table", ref: PLAN, title: "Launch plan", table: { words: "Note", group: null, parts: [{ name: "Owner", head: "Owner" }] } });
    expect(JSON.stringify([net.log, [...net.entries]])).not.toContain(".csv");
    const reads = mocks.call.mock.calls.filter(([a]) => a === "files.read.v1");
    expect(reads.length).toBeGreaterThan(0);
    for (const [, input] of reads) expect(input).toMatchObject({ path: PLAN, trackRecent: false });
    expect(mark()?.getAttribute("aria-label")).toBe("Launch plan: In Tables. See what this frame became");
  });

  it("takes the next free name", async () => {
    files.set(PLAN, "theirs"); files.set("Launch plan 2.csv", "theirs");
    await open();
    await run("copies.table.keep", ["f:1"]);
    await eventually(() => expect(file("Launch plan 3.csv")).toBe(TEXT));
    expect(file()).toBe("theirs");
    expect(el.textContent).toContain("“Launch plan 3” is a table now");
  });

  it("names every system takes", () => {
    expect(["Launch: plan/2?", "  .hidden. ", "CON", "com1.old", "", "\u202eevil", "a".repeat(200), "Q3 / “big” <plan>", "日本語", "..", "Budget v1.2"].map((t) => tableName(t))).toEqual(
      ["Launch plan 2.csv", "hidden.csv", "CON table.csv", "com1 table.csv", "Board.csv", "evil.csv", `${"a".repeat(60)}.csv`, "Q3 “big” plan.csv", "日本語.csv", "Board.csv", "Budget v1.2.csv"]);
    expect(tableName("Plan", 2)).toBe("Plan 2.csv");
  });

  it("without Files it says so and makes nothing; without Tables the file is shown in Files", async () => {
    installed = installed.filter((a) => a.id !== "dev.mini.files");
    await open();
    await run("copies.table.keep", ["f:1"]);
    await eventually(() => expect(el.textContent).toContain("Files is not installed here. Install it from the Library, then try again."));
    expect([files.size, (await kept()).length]).toEqual([0, 0]);
    installed = [{ id: "dev.mini.files" }, { id: "dev.mini.editor" }, { id: "dev.mini.tables", enabled: false }];
    await run("copies.table.keep", ["f:1"]);
    await eventually(() => expect(mark()).toBeTruthy());
    await run("copies.table.open", ["f:1"]);
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenLastCalledWith({ intent: "show.file", data: { path: `\${workspace}/${PLAN}` } });
  });
});

describe("The table's mark and panel", () => {
  it("moved, renamed or deleted: it says so and offers a new one", async () => {
    await withTable();
    files.set("Elsewhere.csv", file()); files.delete(PLAN);
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("Table not found"));
    await press(mark() as HTMLElement);
    expect(panel().textContent).toContain("The table was moved, renamed or deleted.");
    await press(button("Make a new table"));
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    expect([(await kept()).length, files.size]).toEqual([1, 2]);
  });

  it("a file that cannot be compared says why, and is not taken for a deleted one", async () => {
    await withTable();
    const says = async (why: string) => {
      await back();
      expect(mark()?.textContent).toBe("In Tables");
      await press(mark() as HTMLElement);
      await eventually(() => expect(panel().textContent).toContain(why));
      expect([...panel().querySelectorAll(".btn.primary")].map((b) => b.textContent)).toEqual(["Open the table"]);
      expect(button("Make a new table", panel())).toBeTruthy();
      await press(mark() as HTMLElement);
      await eventually(() => expect(dialog("a table")).toBeNull());
      expect(can("copies.table.changes", ["f:1"])).toBe(false);
    };
    size = 5_000_000;
    await says("The table is over 900 KB");
    size = 0;
    files.set(PLAN, "a\0b");
    await says("save it as “CSV UTF-8”");
    files.set(PLAN, "Owner\r\nAnn\r\n");
    await says("The table has no “Note” column any more");
    files.set(PLAN, `Note\n${"x\n".repeat(2001)}`);
    await says("more than 2,000 rows");
    expect(asked("files.write.v1")).toBe(0);
  });

  it("with an older Files and no Editor to read the text, it says so and keeps the record", async () => {
    older = true;
    await withTable();
    installed = installed.map((a) => (a.id === "dev.mini.editor" ? { ...a, enabled: false } : a));
    await back();
    await press(mark() as HTMLElement);
    await eventually(() => expect(panel().textContent).toContain("This version of Files needs the Editor to read a table. Editor is turned off."));
    expect((await kept()).length).toBe(1);
  });

  it("Files gives the text itself; only an older one leaves it to the Editor", async () => {
    await withTable();
    files.set(PLAN, TEXT.replace("Ben", "Cy"));
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 1 change"));
    expect(asked("editor.read.v1")).toBe(0);
    older = true;
    files.set(PLAN, TEXT.replaceAll("Ann", "Cy"));
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 2 changes"));
    expect(asked("editor.read.v1")).toBeGreaterThan(0);
  });
});

describe("Bring the board and its table up to date", () => {
  /** The board gives the badges to Dee; the table is sorted, has a price, a new owner for the caterer and a band. */
  const THEIRS = "\ufeffNote,Owner,Price\r\nPrint the badges,Ann,20\r\nHire a band,,\r\nCall the caterer,Cy,1200\r\nBook the venue,Ann,\r\n";
  async function bothChanged(role?: "viewer") {
    await withTable(role);
    await benWrites("a:3", "Print the badges\nOwner: Dee");
    files.set(PLAN, THEIRS);
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 3 changes"));
    await seeChanges();
  }

  it("says table where it said note, and shows a small one", async () => {
    await bothChanged();
    const s = sheet() as HTMLElement;
    expect(s.querySelector(".copy-bar")?.textContent).toContain("2 changes to the board, 1 to the table");
    expect([...s.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Coming to the frame", "Going to the table"]);
    expect([...s.querySelectorAll(".copy-cells > i")].slice(0, 4).map((c) => [c.textContent, c.hasAttribute("data-head")])).toEqual([["Note", true], ["Owner", true], ["Print the badges", false], ["Ann", false]]);
    expect(s.textContent).not.toMatch(/\bthe note\b/i);
  });

  it("one press changes both, in the file only the one cell; Undo takes both back", async () => {
    await bothChanged();
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()).toBeNull());
    expect(file()).toBe(THEIRS.replace("badges,Ann", "badges,Dee"));
    await eventually(() => expect(wordsOn("a:2")).toBe("Call the caterer\nOwner: Cy"));
    expect([...docNow().values()].map((s) => (s as { text?: string }).text)).toContain("Hire a band");
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    await press(button("Undo", el));
    await eventually(() => { expect(wordsOn("a:2")).toBe("Call the caterer\nOwner: Ben"); expect(file()).toBe(THEIRS); });
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 3 changes"));
  });

  it("the file was saved between the look and the write: Files refuses, and the board is left alone", async () => {
    await bothChanged();
    const log = net.log.length;
    before = (action) => { if (action === "files.write.v1") { before = null; files.set(PLAN, `${file()}One more,,\r\n`); } };
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()?.textContent).toContain("The table changed while this was open, so nothing was changed."));
    expect(sheet()?.textContent).toContain("One more");
    expect([file(), net.log.length]).toEqual([`${THEIRS}One more,,\r\n`, log]);
  });

  it("saved between an older Files' answer and the text: the change is refused and never written over the newer file", async () => {
    older = true;
    await bothChanged();
    // Only their own column changed, so nothing on the sheet tells of it.
    const newer = THEIRS.replace("1200", "1300");
    before = (action) => { if (action === "editor.read.v1") { before = null; files.set(PLAN, newer); } };
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()?.textContent).toContain("The table changed while this was open, so nothing was changed."));
    expect([file(), wordsOn("a:2")]).toEqual([newer, "Call the caterer\nOwner: Ben"]);
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()).toBeNull());
    expect(file()).toBe(newer.replace("badges,Ann", "badges,Dee"));
  });

  it("Undo leaves a file someone saved since as it is, and says so", async () => {
    await bothChanged();
    await press(button("Bring up to date"));
    await eventually(() => expect(sheet()).toBeNull());
    files.set(PLAN, `${file()}Mine,,\r\n`);
    const theirs = file();
    await press(button("Undo", el));
    await eventually(() => expect(el.textContent).toContain("The table changed since, so nothing was taken back."));
    expect([file(), wordsOn("a:2")]).toEqual([theirs, "Call the caterer\nOwner: Cy"]);
  });

  it("someone who may only look can bring the table up to date and not the board", async () => {
    await bothChanged("viewer");
    expect(sheet()?.textContent).toContain("so only the table can be brought up to date.");
    const log = net.log.length;
    await press(button("Bring up to date"));
    await eventually(() => expect(file()).toBe(THEIRS.replace("badges,Ann", "badges,Dee")));
    expect(net.log.length).toBe(log);
  });
});

describe("A frame that is a note and a table", () => {
  async function withBoth() {
    await withTable();
    await run("copies.note.keep", ["f:1"]);
    await eventually(() => expect(mark()?.textContent).toBe("In Notes and Tables"));
  }

  it("has one mark, a short section for each, and one main button", async () => {
    await withBoth();
    expect(el.querySelectorAll(".copy-mark")).toHaveLength(1);
    await press(mark() as HTMLElement);
    const sections = [...panel().querySelectorAll("section")];
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["Note", "Table"]);
    expect([...panel().querySelectorAll(".btn.primary")].map((b) => b.textContent)).toEqual(["Open the note"]);
    await press(button("Stop keeping the note in step"));
    await eventually(() => expect(mark()?.textContent).toBe("In Tables"));
    expect([notes.size, files.size]).toEqual([1, 1]);
  });

  it("the main button is where something waits; the count is over both", async () => {
    await withBoth();
    files.set(PLAN, TEXT.replace("Ben", "Cy"));
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Notes and Tables · 1 change"));
    await press(mark() as HTMLElement);
    const main = panel().querySelectorAll(".btn.primary");
    expect([main.length, main[0]?.textContent, main[0]?.closest("section")?.getAttribute("aria-label")]).toEqual([1, "See the changes", "Table"]);
    notes.clear();
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Tables · 1 change · Note deleted"));
  });

  it("what comes in from the note is then a change for the table, and each comes to rest", async () => {
    await withBoth();
    const n = notes.get("n_1") as { text: string; updatedAt: number };
    Object.assign(n, { text: n.text.replace("Book the venue", "Book the hall"), updatedAt: ++clock });
    await back();
    await eventually(() => expect(mark()?.textContent).toBe("In Notes and Tables · 1 change"));
    await seeChanges();
    expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("1 change to the board");
    await press(button("Bring up to date"));
    await eventually(() => expect(wordsOn("a:1")).toBe("Book the hall\nOwner: Ann"));
    // The note is done; the table has not been told yet, and nobody wrote in it.
    await eventually(() => expect(mark()?.textContent).toBe("In Notes and Tables · 1 change"));
    expect(file()).toBe(TEXT);
    await seeChanges();
    expect(sheet()?.querySelector(".copy-bar")?.textContent).toContain("1 change to the table");
    await press(button("Bring up to date"));
    await eventually(() => expect(file()).toBe(TEXT.replace("venue", "hall")));
    await eventually(() => expect(mark()?.textContent).toBe("In Notes and Tables"));
  });

  it("the whole board: one line at a time, the table's behind the note's", async () => {
    await open();
    await run("copies.note.keep", []);
    await eventually(() => expect(notes.size).toBe(1));
    await run("copies.table.keep", []);
    await eventually(() => expect(files.size).toBe(1));
    await press(button("Open", el));
    await benWrites("r:1", "All on its own");
    const line = () => el.querySelector('[data-mini-region="copy-line"]')?.textContent;
    await eventually(() => expect(line()).toContain("The board’s note has 1 change"));
    await press(button("See them", el));
    await press(button("Bring up to date"));
    await eventually(() => expect(notes.get("n_1")?.text).toContain("All on its own"));
    await press(el.querySelector('.toast-wrap [aria-label="Dismiss"]') as HTMLElement);
    await eventually(() => expect(line()).toContain("The board’s table has 1 change"));
  });
});
