// @vitest-environment happy-dom
// A reading table on screen: starting one, adding words to it beside what is read, and the table in Preview (src/readtable). Notes
// itself is a stand-in here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), view: { id: "beside", params: {} as Record<string, unknown> },
  listeners: new Set<(c: { name: string; args?: unknown }) => void>(),
  ui: { toast: vi.fn(), openView: vi.fn(), close: vi.fn(), setTitle: vi.fn() },
}));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "w" }, view: sdk.view, ui: sdk.ui, kv: { get: async (k: string) => sdk.kv.get(k) ?? null, set: async (k: string, v: unknown) => { sdk.kv.set(k, structuredClone(v)); } },
    call: async (a: string) => { throw new Error(a); },
    invoke: async (a: string, i: { paths: string[] }) => ({ status: "ok", output: { documents: a === "reader.cite.details.v1" ? i.paths.filter((p) => p === "a.pdf").map((path) => ({ path, details: { title: "Attention", authors: ["Vaswani, Ashish"], year: "2017" } })) : [] } }),
    on: (_t: string, fn: (c: { name: string; args?: unknown }) => void) => { sdk.listeners.add(fn); return () => sdk.listeners.delete(fn); },
  },
}));
vi.mock("../src/App", () => ({ App: () => <div class="app" /> }));
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
import { BesideView } from "../src/beside/BesideView";
import { TABLES_KEY, type TableRecord } from "../src/readtable/index";
import { newTableText } from "../src/readtable/model";
import { ReadingTableCard } from "../src/readtable/ReadingTableCard";
import { Markdown } from "../src/markdown";
import { setPort, type NotesPort } from "../src/beside/port";
import type { NoteView } from "../src/core";

type N = Pick<NoteView, "id" | "text" | "updatedAt">;
let notes: N[], open: string | null, home: NotesPort["home"];
const port = (): NotesPort => ({
  home, openId: open,
  open: async (id) => { if (!notes.some((n) => n.id === id)) return false; open = id; await act(async () => { setPort(port()); }); return true; },
  workspace: () => "w",
  store: () => ({
    list: async () => notes, search: async (q: string) => notes.filter((n) => n.text.includes(q)),
    create: async (text: string) => { const id = `n${notes.length + 1}`; notes = [...notes, { id, text, updatedAt: 9 }]; return { id }; },
    remove: async (id: string) => { notes = notes.filter((n) => n.id !== id); return true; },
  }) as unknown as ReturnType<NotesPort["store"]>,
  change: async (id, change) => { const n = notes.find((x) => x.id === id), next = n && change(n.text); if (!n || next == null) return false; notes = notes.map((x) => (x === n ? { ...x, text: next } : x)); return true; },
});
const host = document.createElement("div"); document.body.append(host);
const tick = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (params: Record<string, unknown>) => { sdk.view.params = params; await act(async () => { setPort(port()); render(<BesideView />, host); }); await tick(); };
const tell = async (name: string, args: unknown) => { await act(async () => { for (const fn of [...sdk.listeners]) fn({ name, args }); }); await tick(); };
const press = async (label: string) => { const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.includes(label)); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); }); await tick(); };
const kept = () => (sdk.kv.get(TABLES_KEY) ?? []) as TableRecord[];
const box = (label: string) => { const l = [...host.querySelectorAll("label")].find((x) => x.textContent?.includes(label)); if (!l) throw new Error(`no ${label}`); return l.querySelector("input") as HTMLInputElement; };
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null, v: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const SOURCES = [{ kind: "document", path: "a.pdf", title: "a" }, { kind: "document", path: "dir/b.pdf", title: "B paper" }, { kind: "page", url: "https://example.org/c", title: "C page" }];
const start = (pick = false, at = Date.now()) => ({ table: { at, start: { sources: SOURCES, pick } } });
const add = (noteId: string, words = "Words from\nthe page") => ({ noteId, mode: "preview", table: { at: Date.now(), add: { reading: { path: "a.pdf", page: 3, title: "a" }, words } } });
const TEXT = newTableText("Mine", ["Method", "Limits"], ["Attention · a.pdf", "[C page](https://example.org/c)"]);
const has = (text = TEXT, more: Partial<TableRecord> = {}) => { notes = [{ id: "t", text, updatedAt: 5 }]; sdk.kv.set(TABLES_KEY, [{ noteId: "t", title: "Mine", at: 1, rows: [{ key: "document:a.pdf" }], ...more }]); };

beforeEach(() => { vi.clearAllMocks(); sdk.kv.clear(); notes = [{ id: "n0", text: "Harbour\n\nold", updatedAt: 5 }]; open = null; home = { room: false, readOnly: false }; });
afterEach(() => { act(() => render(null, host)); setPort(null); });

describe("starting one", () => {
  it("fills the rows from what the Reader knows, takes the columns, and opens the note", async () => {
    await mount(start());
    expect(host.textContent).toContain("Rows: 3 of 3 pages and PDFs");
    expect(host.textContent).toContain("Vaswani, 2017");
    await act(async () => { box("C page").click(); });
    await press("Products");
    expect(host.querySelector(".rt-columns")?.textContent).toBe("PriceGood atWeak at");
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Remove Weak at"]')?.click(); });
    // Typed and not entered: it counts.
    await type(host.querySelector('[aria-label="Another column"]'), "Who sells it");
    await press("Make the table");
    expect(notes[1]?.text).toContain("Reading table\n\n| Source | Price | Good at | Who sells it |");
    expect(notes[1]?.text).toContain("| Attention · Vaswani, 2017 · a.pdf |  |  |  |");
    expect(notes[1]?.text).not.toContain("C page");
    expect(kept()[0]).toMatchObject({ noteId: "n2", rows: [{ key: "document:a.pdf" }, { key: "document:dir/b.pdf" }] });
    expect(sdk.ui.openView).toHaveBeenCalledWith({ view: "beside", params: { noteId: "n2", mode: "preview" } });
    expect(host.querySelector(".rt-start")).toBeNull();
  });
  it("ticks none where the person is to choose, and makes none without a row", async () => {
    await mount(start(true));
    expect([...host.querySelectorAll("button")].find((b) => b.textContent === "Make the table")?.disabled).toBe(true);
    await press("Select all");
    expect(host.textContent).toContain("Rows: 3 of 3");
  });
  it("adds the ones it has no row of to a table that is there", async () => {
    has();
    await mount(start());
    await act(async () => { const s = host.querySelector("select"); if (s) { s.value = "t"; s.dispatchEvent(new Event("change", { bubbles: true })); } });
    await press("Add 3 rows");
    expect(notes).toHaveLength(1);
    expect(notes[0]?.text.match(/a\.pdf/g)).toHaveLength(1);
    expect(notes[0]?.text).toContain("| B paper · dir/b.pdf |  |  |");
  });
  it("keeps a PDF's path out of a team's note, and remembers it here", async () => {
    home = { room: true, team: "Design", readOnly: false };
    await mount(start());
    expect(host.textContent).toContain("shared with everyone in Design");
    await press("Make the table");
    expect(notes[1]?.text).toContain("| B paper · PDF |");
    expect(notes[1]?.text).not.toContain("b.pdf");
    expect(kept()[0]).toMatchObject({ room: true, team: "Design", rows: [{ key: "document:a.pdf", cell: "Attention · Vaswani, 2017 · PDF" }, { key: "document:dir/b.pdf", cell: "B paper · PDF" }, { key: "page:example.org/c" }] });
  });
  it("does not come back after a restart, and cannot be made where notes are view only", async () => {
    await mount(start(false, 1));
    expect(host.querySelector(".rt-start")).toBeNull();
    home = { room: true, team: "Design", readOnly: true };
    await mount({}); await tell("view.params", start());
    expect(host.textContent).toContain("You can only view the notes of Design");
    expect(host.textContent).not.toContain("Make the table");
  });
});

describe("adding words", () => {
  it("puts the shortened words under the column pressed, says so, and takes them out again", async () => {
    has();
    await mount(add("t"));
    expect(host.querySelector(".beside-title")?.textContent).toBe("Attention");
    const field = host.querySelector("textarea");
    expect(field?.value).toBe("Words from the page");
    await type(field, "Short");
    await press("Method");
    expect(notes[0]?.text).toContain("| Short [1] |  |");
    expect(notes[0]?.text).toContain("> [1] Words from\n> the page");
    expect(notes[0]?.text).toContain("a.pdf, page 3 · via Reader");
    expect(sdk.ui.toast).toHaveBeenCalledWith("Added to “Method”", "Undo add");
    expect(host.querySelector(".rt-add")).toBeNull();
    await tell("toast.action", { action: "Undo add" });
    expect(notes[0]?.text).toBe(TEXT);
  });
  it("makes a new column for them, which goes with the Undo", async () => {
    has();
    await mount(add("t"));
    await press("New column");
    await type(host.querySelector('[aria-label="Name of the new column"]'), "Data");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Add")?.click(); }); await tick();
    expect(notes[0]?.text).toContain("| Source | Method | Limits | Data |");
    expect(notes[0]?.text).toContain("|  |  | Words from the page [1] |");
    await tell("toast.action", { action: "Undo add" });
    expect(notes[0]?.text).toBe(TEXT);
  });
  it("says when the row or the table is gone, and writes nothing", async () => {
    has(TEXT.replace("Attention · a.pdf", "Attention"));
    await mount(add("t"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("no row for what you are reading");
    has("Just words"); await tell("view.params", add("t"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("no reading table");
  });
});

describe("the table in Preview", () => {
  const opened = vi.fn();
  const draw = async (text: string, onChange?: (fn: (t: string) => string | null) => boolean, known: TableRecord["rows"] = []) => {
    opened.mockClear();
    await act(async () => { render(<Markdown text={text} readOnly table={(t) => <ReadingTableCard table={t} text={text} known={known} onOpen={opened} onChange={onChange} />} />, host); });
  };
  const FILLED = `${TEXT.replace("| Attention · a.pdf |  |", "| Attention · a.pdf | Short [1]; plain [7] |")}\n## Passages\n\n> [1] The very words\n\n> — Source: Attention · a.pdf, page 3 · via Reader\n`;
  it("counts what is filled, opens the paper from an empty cell and the passage from its number", async () => {
    await draw(FILLED);
    expect(host.querySelector(".rt-count")?.textContent).toBe("1 of 4 filled in");
    expect(host.querySelectorAll(".rt-fill")).toHaveLength(3);
    host.querySelector<HTMLButtonElement>('[aria-label^="Limits of Attention is empty"]')?.click();
    expect(opened).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "document", path: "a.pdf" }));
    host.querySelector<HTMLButtonElement>("button.rt-n")?.click();
    expect(opened).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "document", path: "a.pdf", page: 3, quote: "The very words" }));
    // A number no passage has is the person's own words.
    expect(host.querySelector("td")?.textContent).toContain("plain [7]");
  });
  it("adds a column only where the note can be changed", async () => {
    await draw(TEXT);
    expect(host.textContent).not.toContain("Add a column");
    let next: string | null = null;
    await draw(TEXT, (fn) => { next = fn(TEXT); return next !== null; });
    await press("Add a column");
    await type(host.querySelector('[aria-label="Name of the new column"]'), "Cost");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Add")?.click(); });
    expect(next).toContain("| Source | Method | Limits | Cost |");
  });
  it("opens a PDF of a shared table only where its path is known", async () => {
    const shared = TEXT.replace("Attention · a.pdf", "Attention · PDF");
    await draw(shared);
    expect(host.querySelector("tbody tr:first-child th button")).toBeNull();
    await draw(shared, undefined, [{ key: "document:a.pdf", cell: "Attention · PDF" }]);
    host.querySelector<HTMLButtonElement>("tbody tr:first-child th button")?.click();
    expect(opened).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "document", path: "a.pdf" }));
  });
});
