// @vitest-environment happy-dom
// "Start a session about this…" in a note's More menu, and the same for picked notes: which words become cards, exactly what
// goes to Creative, and when it is not offered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, text: string, kind = "note") => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^#\s*/, ""), kind, pinned: false, createdAt: 1, updatedAt: 3_000 });
const NOTES = [
  note("n_1", "# Launch #secret-tag\n\nBefore the call.\n\n- [ ] Book the **hall**\n- [x] Print badges\n- [ ] Ask [Sam](https://x.test/private) about lunch\n- A plain item"),
  note("n_2", "Paint\nClay"), note("n_3", "Shelves\nOak"), note("n_4", `# Long\n\n${Array.from({ length: 63 }, (_, i) => `- Thing ${i + 1}`).join("\n")}`),
];
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, apps: [] as unknown, settings: {} as Record<string, unknown>, openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), on: new Map<string, Set<() => void>>() }));
vi.mock("../src/api", () => ({ api: { list: async () => NOTES, search: async () => [], create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: async () => [], restoreRevision: vi.fn(), trash: async () => [], get: vi.fn() }, explain: String }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    kv: { get: async () => null, set: async () => {}, list: async () => [] },
    on: (name: string, fn: () => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => { s.delete(fn); }; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: sdk.openView }, updateSettings: vi.fn(),
    cap: async () => ({ actions: [] }), request: async (_m: string, path: string) => (path === "/api/v1/apps?context=current" ? sdk.apps : null),
  },
}));
import { App } from "../src/App";
import { aboutNotes, pointsOf } from "../src/sessionAbout";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const CREATIVE = { id: "dev.mini.creative", enabled: true };
beforeEach(() => { vi.clearAllMocks(); sdk.on.clear(); sdk.settings = {}; sdk.apps = [CREATIVE]; });
afterEach(() => render(null, host));
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const row = (name: string) => rows().find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const show = async (params: Record<string, unknown>) => { sdk.params = params; await act(async () => { render(<App />, host); }); await tick(); };
const openMore = async () => { await press(host.querySelector('.editor [aria-label="More"]')); expect(rows().length).toBeLessThanOrEqual(10); if (row("More…")) await press(row("More…")); };
const ONE = "Start a session about this…", MANY = "Talk about these in a session";
const card = (id: string, title: string, text: string) => ({ text, from: { kind: "note", id, title } });

describe("what a note's cards are", () => {
  it("takes open to-dos, else the list, else the headings, else the paragraphs, never its title or code", () => {
    expect(pointsOf(NOTES[0]?.text ?? "")).toEqual(["Book the hall", "Ask Sam about lunch"]);
    expect(pointsOf("# Trip\n\nWords\n\n- [x] Done\n* One\n2. Two\n\n```\n- code\n```")).toEqual(["One", "Two"]);
    expect(pointsOf("# Trip\n\nWords\n\n## Where\n\n## When\n")).toEqual(["Where", "When"]);
    expect(pointsOf("# Trip\n\nFirst line\nand its second.\n\n![p](Pictures/a.png)\n\nAnother.")).toEqual(["First line and its second.", "Another."]);
    expect([pointsOf("Move the office?"), pointsOf("Move the office?\n\nYes."), pointsOf(" \n")]).toEqual([["Move the office?"], ["Yes."], []]);
  });
  it("names several notes after the first", () => {
    expect([2, 3].map((n) => aboutNotes(NOTES.slice(1, 1 + n)).title)).toEqual(["Paint and 1 more note", "Paint and 2 more notes"]);
  });
});

describe("Start a session about this…", () => {
  it("opens Creative with the open to-dos, each with its note, and none of the other words", async () => {
    await show({ noteId: "n_1" }); await openMore(); await press(row(ONE));
    const title = "Launch #secret-tag";
    expect(sdk.openView.mock.calls).toEqual([[{ app: "dev.mini.creative", view: "main", params: { handoff: {
      v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: expect.any(Number), from: "notes", title,
      cards: [card("n_1", title, "Book the hall"), card("n_1", title, "Ask Sam about lunch")], back: { view: "main", params: { noteId: "n_1" } },
    } } }]]);
    expect(JSON.stringify(sdk.openView.mock.calls)).not.toMatch(/Before the call|badges|x\.test|plain item/);
    expect(rows()).toEqual([]);
  });
  it("sends the first 40 and says how many there were", async () => {
    await show({ noteId: "n_4" }); await openMore(); await press(row(ONE));
    expect(sdk.openView.mock.calls[0]?.[0].params.handoff.cards).toHaveLength(40);
    expect(sdk.toast).toHaveBeenCalledWith("The first 40 of 63 went to Creative.");
  });
  it("is not there without Creative, and says why when it went away since", async () => {
    for (const apps of [[], [{ ...CREATIVE, enabled: false }], null]) {
      sdk.apps = apps;
      await show({ noteId: "n_1" }); await openMore();
      expect([!!row("Copy as Markdown"), row(ONE)]).toEqual([true, undefined]);
      render(null, host);
    }
    sdk.apps = [CREATIVE];
    await show({ noteId: "n_1" }); await openMore();
    sdk.apps = [{ ...CREATIVE, enabled: false }];
    await press(row(ONE));
    expect(sdk.openView).not.toHaveBeenCalled();
    expect(sdk.toastError).toHaveBeenCalledWith("Creative is turned off. Turn it on in the Library, then try again.");
  });
});

describe("picked notes", () => {
  const pick = async (...ids: string[]) => { for (const id of ids) await press(host.querySelector(`button.item[data-row="${id}"]`), { ctrlKey: true }); await press(host.querySelector('[aria-label="More for picked notes"]')); };
  beforeEach(() => { sdk.settings = { labsPickNotes: true }; });
  it("sends a card for each, its title only", async () => {
    await show({}); await pick("n_2", "n_3"); await press(row(MANY));
    expect(sdk.openView.mock.calls).toEqual([[{ app: "dev.mini.creative", view: "main", params: { handoff: {
      v: 1, id: expect.any(String), at: expect.any(Number), from: "notes", title: "Paint and 1 more note", cards: [card("n_2", "Paint", "Paint"), card("n_3", "Shelves", "Shelves")],
    } } }]]);
  });
  it("sends one picked note as its own menu does", async () => {
    await show({}); await pick("n_1");
    expect(row(MANY)).toBeUndefined();
    await press(row(ONE));
    expect(sdk.openView.mock.calls[0]?.[0].params.handoff.cards.map((c: { text: string }) => c.text)).toEqual(["Book the hall", "Ask Sam about lunch"]);
  });
  it("is not there without Creative", async () => {
    sdk.apps = [];
    await show({}); await pick("n_2", "n_3");
    expect([!!row("Pick all shown"), row(MANY)]).toEqual([true, undefined]);
  });
});
