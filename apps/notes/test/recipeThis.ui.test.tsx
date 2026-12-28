// @vitest-environment happy-dom
// "Run a recipe on this…" in a note's More menu: only while Recipes is here, never on a note that has its own Run, and only the note's id
// and title go with it. The menu itself stays within ten rows: a longer one keeps its last rows behind "More…".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { RUN_ACTIONS } from "@mini/sdk/runs";
import { EditorMore } from "../src/ui/EditorMenus";

const note = (id: string, text: string, kind = "note") => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^#\s*/, ""), kind, pinned: false, createdAt: 1, updatedAt: 3_000 });
const NOTES = [note("n_1", "# Plan\nsecret words"), note("n_5", "# Weekly\n\n1. Say hello", "recipe"), note("n_6", "# Sums\n\n```js\n1\n```", "notebook")];
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, cap: vi.fn(), openView: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: async () => NOTES, search: async () => [], create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: async () => [], restoreRevision: vi.fn(), trash: async () => [], get: vi.fn() }, explain: String }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: sdk.openView },
    cap: sdk.cap, invoke: async () => ({ status: "ok", output: { runs: [] } }), invokeOrWait: vi.fn(),
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => { vi.clearAllMocks(); sdk.params = { noteId: "n_1" }; sdk.cap.mockResolvedValue({ actions: [{ id: RUN_ACTIONS.recipe.run, appId: RUN_ACTIONS.recipe.app }] }); });
afterEach(() => render(null, host));
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const names = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const row = (name: string) => rows()[names().indexOf(name)];
const openMore = () => press(host.querySelector('.editor [aria-label="More"]'));
const show = async (noteId: string) => { sdk.params = { noteId }; await act(async () => { render(<App />, host); }); await tick(); await openMore(); };
const RUN = "Run a recipe on this…";

describe("Run a recipe on this…", () => {
  it("opens Recipes with the note's id and title, and none of its text", async () => {
    await show("n_1");
    expect(rows().length).toBeLessThanOrEqual(10);
    await press(row(RUN));
    expect(sdk.openView).toHaveBeenCalledTimes(1);
    expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", params: { forThing: { kind: "note", id: "n_1", title: "Plan" } } });
    expect(JSON.stringify(sdk.openView.mock.calls)).not.toContain("secret");
    expect(rows()).toEqual([]);
  });
  it("is not there without Recipes, or when Notes cannot tell", async () => {
    sdk.cap.mockResolvedValue({ actions: [] });
    await show("n_1");
    expect(names()).toContain("Copy with formatting");
    expect(names()).not.toContain(RUN);
    render(null, host);
    sdk.cap.mockRejectedValue(new Error("no"));
    await show("n_1");
    expect(names()).not.toContain(RUN);
  });
  it("is not on a recipe or notebook note, which has its own Run", async () => {
    for (const id of ["n_5", "n_6"]) {
      await show(id);
      expect(names()).toContain("Copy with formatting");
      expect(names()).not.toContain(RUN);
      render(null, host);
    }
  });
});

describe("a long More menu", () => {
  const noop = () => {};
  const props = {
    sel: { kind: "note", id: "n_1" }, current: NOTES[0], draft: "# Plan\n\n## One\n\na\n\n## Two\n\nb", readOnly: false, team: false, personalCopy: false, deleting: null, board: true,
    surface: { surf: { on: true }, alsoMenu: null, setAlsoMenu: noop }, copy: async () => true, files: { exportAs: noop, exportSlides: noop, pick: noop }, find: noop,
    onShareBrief: noop, onDelete: noop, changeKind: async () => {}, setAgentAccess: async () => {}, onFollowUp: noop, onRunRecipe: noop, selected: () => "", sendTo: noop,
  } as unknown as Parameters<typeof EditorMore>[0];
  const mount = async () => { await act(async () => { render(<EditorMore {...props} />, host); }); await press(host.querySelector('[aria-label="More"]')); };
  it("keeps to ten rows, and More… brings the rest in place with the keyboard on the first", async () => {
    await mount();
    expect(names()).toEqual(["Find in this note", "Copy with formatting", "Send to…", "Write a follow-up…", RUN, "Also on…", "Open Board", "More…", "Delete note"]);
    await press(row("More…"));
    expect(names()).toEqual(["Find in this note", "Copy with formatting", "Send to…", "Write a follow-up…", RUN, "Also on…", "Open Board", "Change kind…", "Copy as Markdown", "Agents can only read", "Copy a link to this note", "Export as Markdown", "Export as web page", "Export as Word document", "Export as slides", "Export all notes", "Import notes…", "Keyboard shortcuts", "What Notes can do", "Delete note"]);
    expect(document.activeElement).toBe(row("Change kind…"));
    // Opened again, it is short again.
    await press(host.querySelector('[aria-label="More"]'));
    await press(host.querySelector('[aria-label="More"]'));
    expect(names()).toContain("More…");
  });
  it("of a new note with nothing in it yet offers no row that needs words", async () => {
    await act(async () => { render(<EditorMore {...props} current={undefined} draft="" onFollowUp={undefined} onRunRecipe={undefined} />, host); });
    await press(host.querySelector('[aria-label="More"]'));
    expect(names()).toEqual(["Find in this note", "Export all notes", "Import notes…", "Open Board", "Keyboard shortcuts", "What Notes can do"]);
  });
});
