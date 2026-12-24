// @vitest-environment happy-dom
// Kin, a closed note on a pulled thread (src/kinOpen.ts): the shell's "Open" sends `sidebar.activate {id, kin: true}` for a
// note that may have no row now (unpinned, or past the fifty Notes lists). Notes opens it as a row's press would, from the
// live notes of this personal workspace, and writes nothing: it is not pinned again. A note older than the newest Notes lists
// is read by its id from this workspace's storage (round seventy-five) and opens the same way. A note in Trash or gone is
// refused in Notes' own words, and so is any note asked for while a team space is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { KIN_OPEN_WORDS, isNoteId, kinOpenRefusal, kinStoredNote } from "../src/kinOpen";

type NoteRow = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
type Handler = (a: Record<string, unknown>) => unknown;
const PINNED = { id: "n_1", text: "Queue notes\nIntro.", title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 };
// Unpinned some time ago: no row in Mini's sidebar, but still a live note here.
const UNPINNED = { id: "n_old", text: "Ring buffers\nDrops the oldest entry.", title: "Ring buffers", pinned: false, createdAt: 1, updatedAt: 1_000 };
const TRASHED = { id: "n_bin", text: "Old plan\nbody", title: "Old plan", pinned: false, createdAt: 1, updatedAt: 900, trashedAt: 2_000 };
// Older than the newest Notes lists: not in `notes.list.v1`'s answer, only in storage under its own key.
const OLDER = { id: "n_older", text: "Audit queue\nBatch the writes.", pinned: false, createdAt: 1, updatedAt: 10 };
// Older still, and in Trash: past what `notes.trash.list.v1` answers too.
const OLDER_BIN = { id: "n_oldbin", text: "Old draft\nbody", pinned: false, createdAt: 1, updatedAt: 5, trashedAt: 6 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as NoteRow[]),
  search: vi.fn(async () => []),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(async () => true),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as NoteRow[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({
  sidebar: new Map<string, Handler>(),
  upsert: vi.fn(async (_e: unknown[]) => 1),
  set: vi.fn(async (_e: unknown[]) => 1),
  list: vi.fn(async () => [] as NoteRow[]),
  /** This workspace's storage (`mini.kv`), by key. */
  stored: new Map<string, unknown>(),
  kvGet: vi.fn(async (_key: string, _ws?: string): Promise<unknown> => undefined),
  kvSet: vi.fn(async (_key: string, _v: unknown, _ws?: string) => {}),
  kvDelete: vi.fn(async (_key: string, _ws?: string) => {}),
  /** A team space: the scope Notes' collab reports, and a room that is still opening. */
  team: false,
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {},
    sidebar: { on: (c: string, fn: Handler) => { sdk.sidebar.set(c, fn); return () => {}; }, list: sdk.list, upsert: sdk.upsert, set: sdk.set },
    kv: { get: sdk.kvGet, set: sdk.kvSet, delete: sdk.kvDelete },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    get collab() {
      if (!sdk.team) return undefined;
      return {
        scope: () => ({ kind: "workspace", key: "w:a/o/ws_1", workspaceId: "ws_1", label: { workspace: "Platform", org: "Acme" }, role: "member", capabilities: { canWrite: true, canArrange: true, isPersonal: false } }),
        room: () => new Promise(() => {}),
      };
    },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.sidebar.clear(); sdk.team = false;
  sdk.stored = new Map<string, unknown>([[`note:${OLDER.id}`, OLDER], [`note:${OLDER_BIN.id}`, OLDER_BIN], [`note:${UNPINNED.id}`, UNPINNED]]);
  sdk.kvGet.mockImplementation(async (key: string) => sdk.stored.get(key));
  apiMocks.list.mockResolvedValue([PINNED, UNPINNED]);
  apiMocks.trash.mockResolvedValue([TRASHED]);
});
afterEach(() => render(null, host));
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const command = async (c: string, args: Record<string, unknown>) => {
  const fn = sdk.sidebar.get(c);
  if (!fn) throw new Error(`no ${c} handler`);
  const p = fn(args); for (let i = 0; i < 20; i++) await tick(1); const out = await p; await tick(); return out; };
const ta = () => host.querySelector("textarea") as HTMLTextAreaElement | null;
/** Every call that could change a note or Mini's sidebar. */
const writes = () => [apiMocks.update, apiMocks.create, apiMocks.remove, apiMocks.restore, apiMocks.restoreRevision, sdk.upsert, sdk.set, sdk.kvSet, sdk.kvDelete].reduce((n, f) => n + f.mock.calls.length, 0);
/** Reads of a note by its id from storage (`note:<id>`), as opposed to the spots and held edits Notes also keeps there. */
const noteReads = () => sdk.kvGet.mock.calls.filter(([key]) => key.startsWith("note:"));

describe("a closed note opened from a thread (sidebar.activate with kin)", () => {
  it("opens a live note that has no row now, as it is, and writes nothing", async () => {
    await mount();
    expect(await command("activate", { id: "n_old", kin: true })).toEqual({ opened: true });
    expect(ta()?.value).toBe(UNPINNED.text);
    expect(writes()).toBe(0);
    expect(host.textContent).not.toContain(KIN_OPEN_WORDS.gone);
  });

  it("refuses a note in Trash in Notes' own words, without taking it out", async () => {
    await mount();
    expect(await command("activate", { id: "n_bin", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.trash);
    expect(ta()?.value ?? "").not.toBe(TRASHED.text);
    expect(writes()).toBe(0);
  });

  it("refuses a note that is gone, and an id that is not a note's, reading only", async () => {
    await mount();
    expect(await command("activate", { id: "n_gone", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.gone);
    const reads = apiMocks.list.mock.calls.length;
    expect(await command("activate", { id: "../n_1", kin: true })).toEqual({ opened: false });
    expect(apiMocks.list.mock.calls.length).toBe(reads);
    expect(writes()).toBe(0);
  });

  it("a row's own press keeps its words for a note that is gone, and says Trash for one in Trash", async () => {
    await mount();
    expect(await command("activate", { id: "n_gone" })).toEqual({ opened: false });
    expect(host.textContent).toContain("That note no longer exists.");
    expect(await command("activate", { id: "n_bin" })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.trash);
  });

  it("refuses any note while a team space is open, before looking for it", async () => {
    sdk.team = true;
    await mount();
    const reads = apiMocks.list.mock.calls.length;
    expect(await command("activate", { id: "n_old", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.team);
    expect(apiMocks.list.mock.calls.length).toBe(reads);
    expect(writes()).toBe(0);
  });
});

describe("a thread's note older than the newest Notes lists (round seventy-five)", () => {
  it("reads it by its id from this workspace's storage and opens it as it is: not pinned, no sidebar row, nothing written", async () => {
    await mount();
    expect(await command("activate", { id: "n_older", kin: true })).toEqual({ opened: true });
    expect(ta()?.value).toBe(OLDER.text);
    expect(noteReads()).toEqual([["note:n_older", "local:ws_1"]]);
    expect(host.textContent).not.toContain(KIN_OPEN_WORDS.gone);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(sdk.upsert).not.toHaveBeenCalled();
    expect(sdk.set).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it("a listed note is opened from the list, without reading storage for it", async () => {
    await mount();
    expect(await command("activate", { id: "n_old", kin: true })).toEqual({ opened: true });
    expect(noteReads()).toEqual([]);
  });

  it("says the Trash words for an older note in Trash, and does not open it", async () => {
    await mount();
    expect(await command("activate", { id: "n_oldbin", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.trash);
    expect(ta()?.value ?? "").not.toBe(OLDER_BIN.text);
    expect(writes()).toBe(0);
  });

  it("still says gone for an id storage does not hold, or holds as something else", async () => {
    await mount();
    expect(await command("activate", { id: "n_nowhere", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.gone);
    sdk.stored.set("note:n_odd", { ...OLDER, id: "n_other" });
    expect(await command("activate", { id: "n_odd", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.gone);
    expect(writes()).toBe(0);
  });

  it("does not report an older note gone when its storage read fails", async () => {
    await mount();
    await command("activate", { id: "n_old", kin: true });
    sdk.kvGet.mockRejectedValueOnce(new Error("Synthetic saved-note read failed"));
    expect(await command("activate", { id: "n_older", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain("Notes could not check this saved note. Try opening the link again.");
    expect(host.textContent).not.toContain(KIN_OPEN_WORDS.gone);
    expect(ta()?.value).toBe(UNPINNED.text);
    expect(await command("activate", { id: "n_older", kin: true })).toEqual({ opened: true });
    expect(ta()?.value).toBe(OLDER.text);
    expect(noteReads()).toEqual([["note:n_older", "local:ws_1"], ["note:n_older", "local:ws_1"]]);
    expect(writes()).toBe(0);
  });

  it("is refused in a team space without reading storage", async () => {
    sdk.team = true;
    await mount();
    expect(await command("activate", { id: "n_older", kin: true })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.team);
    expect(noteReads()).toEqual([]);
    expect(writes()).toBe(0);
  });

  it("a row's own press opens an older note too, and says when one is in Trash or gone", async () => {
    await mount();
    expect(await command("activate", { id: "n_older" })).toEqual({ opened: true });
    expect(ta()?.value).toBe(OLDER.text);
    expect(await command("activate", { id: "n_oldbin" })).toEqual({ opened: false });
    expect(host.textContent).toContain(KIN_OPEN_WORDS.trash);
    expect(await command("activate", { id: "n_nowhere" })).toEqual({ opened: false });
    expect(host.textContent).toContain("That note no longer exists.");
    expect(writes()).toBe(0);
  });
});

describe("kinStoredNote", () => {
  it("answers the note, Trash, or nothing, from what storage holds", () => {
    expect(kinStoredNote(OLDER, "n_older")).toEqual({ ...OLDER, title: "Audit queue", kind: "note" });
    expect(kinStoredNote(OLDER_BIN, "n_oldbin")).toBe("trash");
    expect(kinStoredNote(OLDER, "n_x")).toBeNull();
    expect(kinStoredNote(undefined, "n_older")).toBeNull();
    expect(kinStoredNote({ id: "n_older", text: 5, createdAt: 1, updatedAt: 1 }, "n_older")).toBeNull();
    expect(kinStoredNote("n_older", "n_older")).toBeNull();
  });
});

describe("kinOpenRefusal", () => {
  it("lets a note id through only in a personal workspace", () => {
    expect(kinOpenRefusal({ id: "n_abc123", personal: true })).toBeNull();
    expect(kinOpenRefusal({ id: "n_abc123", personal: false })).toBe("team");
    expect(kinOpenRefusal({ id: "t_abc", personal: true })).toBe("gone");
    expect(kinOpenRefusal({ id: 5, personal: true })).toBe("gone");
    expect(isNoteId(`n_${"a".repeat(41)}`)).toBe(false);
    expect(isNoteId("n_A1")).toBe(false);
  });
});
