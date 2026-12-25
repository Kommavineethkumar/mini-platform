// @vitest-environment happy-dom
// "Make an app from this…" in a note's More menu: only while the shell says so, on recipe, notebook and team notes too, with a way
// back that opens the note again. The menu stays within ten rows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { makeAppSwitch } from "@mini/kit";
import type { MiniCollab } from "@mini/sdk";

const stored = (id: string, text: string, kind = "note") => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^#\s*/, ""), kind, pinned: false, createdAt: 1, updatedAt: 3_000 });
const NOTES = [stored("n_1", "# Plan\nfirst words"), stored("n_3", "# Trip\n\n## Packing\n\n| Item | Packed |\n| --- | --- |\n| Tent | [x] |\n\nAfter"), stored("n_5", "# Weekly\n\n1. Say hello\n2. Leave", "recipe")];
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, settings: {} as Record<string, unknown>, send: vi.fn(), toastError: vi.fn(), collab: undefined as unknown }));
vi.mock("../src/api", () => ({ api: { list: async () => NOTES, search: async () => [], create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: async () => [], restoreRevision: vi.fn(), trash: async () => [], get: vi.fn() }, explain: String }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return sdk.collab; }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: sdk.toastError, openView: vi.fn() }, intents: { send: sdk.send },
    request: async () => [], cap: async () => ({ actions: [] }), invoke: async () => ({ status: "ok", output: { runs: [] } }), invokeOrWait: vi.fn(),
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import type { Note } from "../src/core";
import { EditorMore } from "../src/ui/EditorMenus";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
beforeEach(() => { vi.clearAllMocks(); sdk.collab = undefined; sdk.settings = {}; sdk.send.mockResolvedValue({ status: "ok" }); makeAppSwitch.set(true); });
afterEach(() => { render(null, host); makeAppSwitch.set(false); rooms.splice(0).forEach((r) => { r.close(); }); });
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const names = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const row = (name: string) => rows()[names().indexOf(name)];
const show = async (noteId: string) => { sdk.params = { noteId }; await act(async () => { render(<App />, host); }); await tick(); await press(host.querySelector('.editor [aria-label="More"]')); };
/** The row, where it waits behind "More…" too. */
const makeRow = async () => { if (!row(MAKE)) await press(row("More…")); return row(MAKE); };
const MAKE = "Make an app from this…", RUN = "Run a recipe on this…";
const sent = () => sdk.send.mock.calls[0]?.[0];

describe(MAKE, () => {
  it("is not there while the switch is off", async () => {
    makeAppSwitch.set(false);
    await show("n_1");
    // Also not behind "More…".
    await press(row("More…"));
    expect(names()).toContain("Copy as Markdown");
    expect(names()).not.toContain(MAKE);
  });
  it("hands Builder the note, once, with the way back to it", async () => {
    await show("n_1");
    expect(rows().length).toBeLessThanOrEqual(10);
    await press(await makeRow());
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ intent: "make.app", data: { v: 1, kind: "note", title: "Plan", text: "first words", back: { view: "main", params: { noteId: "n_1" } } } });
    expect(rows()).toEqual([]);
    expect(sdk.toastError).not.toHaveBeenCalled();
  });
  it("takes a recipe note as its words", async () => {
    await show("n_5");
    await press(await makeRow());
    expect(sent().data).toMatchObject({ title: "Weekly", text: "1. Say hello\n2. Leave", list: [{ text: "Say hello" }, { text: "Leave" }] });
  });
  it("says so when it could not be sent", async () => {
    sdk.send.mockRejectedValue(new Error("no"));
    await show("n_1");
    await press(await makeRow());
    expect(sdk.toastError).toHaveBeenCalledExactlyOnceWith("Could not make an app from this note. Try again.");
  });
  it("takes a team's note, and its way back opens it again", async () => {
    const net = sharedNotes();
    net.portal.set("n_a", note("n_a", "Team plan\nour words"));
    net.portal.set("n_b", note("n_b", "Other"));
    const scope = noteScope("viewer"), device = net.device(scope);
    sdk.collab = {
      scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
      room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
    } as unknown as MiniCollab;
    await show("n_a");
    await press(await makeRow());
    const back = sent().data.back;
    expect(sent().data).toMatchObject({ title: "Team plan", text: "our words", back: { view: "main", params: { noteId: "n_a" } } });
    render(null, host);
    sdk.params = back.params;
    await act(async () => { render(<App />, host); });
    await tick();
    expect(host.querySelector(".editor .panes")?.textContent).toContain("our words");
    await showWords(host);
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value).toBe("Team plan\nour words");
  });
});

describe("its place in the More menu", () => {
  const noop = () => {};
  const mount = async (more: object = {}) => {
    const props = {
      sel: { kind: "note", id: "n_1" }, current: NOTES[0], draft: "# Plan\n\n## One\n\na\n\n## Two\n\nb", readOnly: false, team: false, personalCopy: false, deleting: null, board: true,
      surface: { surf: { on: true }, alsoMenu: null, setAlsoMenu: noop }, copy: async () => true, files: { exportAs: noop, exportSlides: noop, pick: noop },
      onShareBrief: noop, onDelete: noop, changeKind: async () => {}, setAgentAccess: async () => {}, onRunRecipe: noop, onMakeApp: noop, selected: () => "", sendTo: noop, ...more,
    } as unknown as Parameters<typeof EditorMore>[0];
    await act(async () => { render(<EditorMore {...props} />, host); });
    await press(host.querySelector('[aria-label="More"]'));
  };
  it("waits behind More… with the other things a note can become, and the menu stays within ten rows", async () => {
    await mount({ find: noop, onFollowUp: noop });
    expect(rows().length).toBeLessThanOrEqual(10);
    expect(names()).not.toContain(MAKE);
    await press(row("More…"));
    expect(names().indexOf(MAKE)).toBeGreaterThan(names().indexOf(RUN));
  });
  it("is not there without the switch", async () => {
    await mount({ onMakeApp: undefined });
    await press(row("More…"));
    expect(names()).not.toContain(MAKE);
  });
});

describe("one table, from its own menu", () => {
  const TABLE_ROW = "Make an app from this table…";
  const menu = async () => {
    sdk.params = { noteId: "n_3" }; sdk.settings = { labsNoteTables: true };
    await act(async () => { render(<App />, host); }); await tick();
    const ta = host.querySelector("textarea") as HTMLTextAreaElement, at = ta.value.indexOf("Tent");
    await act(async () => { ta.focus(); ta.setSelectionRange(at, at); document.dispatchEvent(new Event("selectionchange")); }); await tick();
    await press(document.querySelector('.table-bar [aria-label="More for this table"]'));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };
  const find = (all: HTMLElement[]) => all.find((b) => b.querySelector(".t")?.textContent === TABLE_ROW);
  it("hands over that table alone, with the way back to the note", async () => {
    await press(find(await menu()));
    expect(sent().data).toMatchObject({ kind: "note", title: "Trip", sheet: { name: "Packing", rows: [["Tent", "[x]"]] }, back: { view: "main", params: { noteId: "n_3" } } });
    expect(sent().data).not.toHaveProperty("text");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("is not there while Mini does not offer it", async () => {
    makeAppSwitch.set(false);
    const all = await menu();
    expect([all.length > 0, find(all)]).toEqual([true, undefined]);
  });
});

describe("Make flashcards", () => {
  const CARDS = "Make flashcards";
  it("waits behind More…, and hands the Agent the note with the way back to it", async () => {
    await show("n_1");
    expect(rows().length).toBeLessThanOrEqual(10);
    if (!row(CARDS)) await press(row("More…"));
    await press(row(CARDS));
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({ intent: "ask.agent", data: { prompt: expect.stringContaining("the note “Plan”"), attachments: [{ kind: "text", title: "Plan", text: "Note id: n_1\n\n# Plan\nfirst words", from: { kind: "note", id: "n_1", title: "Plan" } }] } });
    expect(rows()).toEqual([]);
  });
  it("says so when the Agent did not open", async () => {
    sdk.send.mockResolvedValue({ ok: false, status: "none" });
    await show("n_1");
    if (!row(CARDS)) await press(row("More…"));
    await press(row(CARDS));
    expect(sdk.toastError).toHaveBeenCalledExactlyOnceWith("The Agent makes flashcards, and it is not here. Add it from the Library, then try again.");
  });
});
