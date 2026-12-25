// @vitest-environment happy-dom
// The strip over Notes when they are opened beside a page or PDF (src/beside/BesideView.tsx): the note that is made, the ones
// that are offered, a team's note, what is never made again after a restart, and Stop. Notes itself is a stand-in here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), view: { id: "beside", params: {} as Record<string, unknown> }, about: [] as unknown[],
  listeners: new Set<(c: { name: string; args?: unknown }) => void>(),
  ui: { toast: vi.fn(), openView: vi.fn(), close: vi.fn(), setTitle: vi.fn() },
}));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "w" }, view: sdk.view, ui: sdk.ui, kv: { get: async (k: string) => sdk.kv.get(k) ?? null, set: async (k: string, v: unknown) => { sdk.kv.set(k, structuredClone(v)); } },
    call: async (a: string) => { if (a !== "notes.about.v1") throw new Error(a); return { sections: sdk.about }; },
    on: (_t: string, fn: (c: { name: string; args?: unknown }) => void) => { sdk.listeners.add(fn); return () => sdk.listeners.delete(fn); },
  },
}));
vi.mock("../src/App", () => ({ App: () => <div class="app" /> }));
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
import { BesideView, UNDO_ADD, askedOf } from "../src/beside/BesideView";
import { BESIDE_KEY, type Notebook } from "../src/beside/model";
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
const kept = () => (sdk.kv.get(BESIDE_KEY) ?? []) as Notebook[];
const PAGE = { url: "https://example.org/tides", title: "Tides" }, PDF = { path: "papers/tides.pdf", page: 2, title: "Tides and harbours" };
const now = () => ({ at: Date.now() });

beforeEach(() => { vi.clearAllMocks(); sdk.kv.clear(); sdk.about = []; notes = [{ id: "n0", text: "Harbour\n\nold", updatedAt: 5 }]; open = null; home = { room: false, readOnly: false }; });
afterEach(() => { act(() => render(null, host)); setPort(null); });

describe("the first time", () => {
  it("makes a note named after the page, opens it and keeps the choice", async () => {
    await mount({ ...PAGE, ...now() });
    expect(notes[1]).toMatchObject({ id: "n2", text: "Tides\n\n" });
    expect(open).toBe("n2");
    expect(kept()).toMatchObject([{ key: "page:example.org/tides", noteId: "n2", title: "Tides" }]);
    expect(host.querySelector(".beside-strip")?.textContent).toContain("right-click to add them here");
  });
  it("offers the notes that quote it first, and makes none until one is chosen", async () => {
    sdk.about = [{ id: "site", notes: [{ id: "x", title: "Same site", updatedAt: 9 }] }, { id: "cites", notes: [{ id: "n0", title: "Harbour", updatedAt: 5 }] }];
    await mount({ ...PDF, ...now() });
    expect(notes).toHaveLength(1);
    expect(host.querySelector(".beside-rows")?.textContent).toContain("Harbour");
    expect(host.textContent).not.toContain("Same site");
    await press("Harbour");
    expect(kept()).toMatchObject([{ key: "document:papers/tides.pdf", noteId: "n0" }]);
    expect(host.querySelector(".beside-strip")?.textContent).toContain("Select words in the PDF");
  });
  it("makes nothing when the pane's old params come back after a restart, and nothing for what is no place", async () => {
    await mount({ ...PAGE, at: Date.now() - 3_600_000 });
    expect(notes).toHaveLength(1);
    expect(host.textContent).toContain("Take notes beside this page");
    expect(askedOf({ url: "javascript:1", at: Date.now() })).toBeNull();
    expect(askedOf({ ...PAGE, add: "words", at: 1 })).toEqual({ reading: expect.any(Object), fresh: false });
  });
});

it("choices that cannot be read are left alone, no stray note is made, and one odd choice stays with the rest", async () => {
  const newer = { v: 2, byKey: { "page:example.org/tides": ["n0"] } }, odd = { key: "video:b", notes: ["n2"] };
  sdk.kv.set(BESIDE_KEY, newer);
  await mount({ ...PAGE, ...now() });
  expect(sdk.kv.get(BESIDE_KEY)).toEqual(newer);
  expect(notes).toHaveLength(1);
  expect(host.textContent).toContain("could not be read. Nothing was changed");
  sdk.kv.set(BESIDE_KEY, [odd]);
  await tell("view.params", { ...PAGE, ...now() });
  expect(sdk.kv.get(BESIDE_KEY)).toMatchObject([{ key: "page:example.org/tides", noteId: "n2" }, odd]);
});

describe("once chosen", () => {
  const chosen = (more: Partial<Notebook> = {}) => sdk.kv.set(BESIDE_KEY, [{ key: "document:papers/tides.pdf", noteId: "n0", title: "Harbour", at: 1, ...more }]);
  it("opens the same note after a restart, and asks again when it is gone", async () => {
    chosen();
    await mount({ ...PDF, at: 1 });
    expect(open).toBe("n0");
    expect(host.querySelector(".beside-strip")).not.toBeNull();
    notes = [];
    await tell("view.params", { ...PDF, ...now() });
    expect(host.textContent).toContain("Take notes beside this PDF");
    expect(notes).toHaveLength(0);
  });
  it("changes to a new note, and the empty one made before goes", async () => {
    await mount({ ...PAGE, ...now() });
    await press("Change note"); await press("Harbour");
    expect(kept()).toMatchObject([{ noteId: "n0" }]);
    expect(notes.map((n) => n.id)).toEqual(["n0"]);
  });
  it("stops: the choice is forgotten, the note stays, and the pane is the note's", async () => {
    chosen();
    await mount({ ...PDF, at: 1 });
    await press("Stop");
    expect(kept()).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(host.querySelector(".beside-strip")).toBeNull();
    expect(sdk.ui.toast).toHaveBeenCalledWith("Stopped. Words from this PDF are no longer added to “Harbour”.");
    expect(sdk.ui.openView).toHaveBeenCalledWith({ view: "beside", params: { noteId: "n0" } });
  });
});

describe("a team's notes", () => {
  beforeEach(() => { home = { room: true, team: "Design", readOnly: false }; });
  it("says they are shared before anything is added, and never writes a PDF's path", async () => {
    await mount({ ...PDF, ...now() });
    expect(host.querySelector(".beside-strip")?.textContent).toContain("Shared with everyone in Design");
    expect(kept()).toMatchObject([{ room: true, team: "Design" }]);
    await tell("view.params", { ...PDF, ...now(), add: "6.4 metres" });
    const text = notes[1]?.text ?? "";
    expect(text).toContain("> 6.4 metres\n\n> — Source: Tides and harbours, page 2 · via Reader");
    expect(text).not.toContain("papers/");
    expect(sdk.ui.toast).toHaveBeenLastCalledWith("Added to “Tides and harbours”", UNDO_ADD);
    await tell("toast.action", { action: UNDO_ADD });
    expect(notes[1]?.text).toBe("Tides and harbours\n\n");
    expect(sdk.ui.toast).toHaveBeenLastCalledWith("Taken back out of “Tides and harbours”");
  });
  it("does not take a choice made in one's own notes for the team's", async () => {
    sdk.kv.set(BESIDE_KEY, [{ key: "document:papers/tides.pdf", noteId: "n0", title: "Mine", at: 1 }]);
    await mount({ ...PDF, at: 1 });
    expect(open).toBeNull();
    expect(host.textContent).toContain("Notes here are shared with everyone in Design.");
  });
  it("makes and offers nothing to someone who may only read", async () => {
    home = { ...home, readOnly: true };
    await mount({ ...PAGE, ...now() });
    expect(notes).toHaveLength(1);
    expect(host.textContent).toContain("You can only view the notes of Design");
    expect(host.querySelector(".beside-choose button")).toBeNull();
  });
});
