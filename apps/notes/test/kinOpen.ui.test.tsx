// @vitest-environment happy-dom
// Kin, a closed note on a pulled thread (src/kinOpen.ts): the shell's "Open" sends `sidebar.activate {id, kin: true}` for a
// note that may have no row now (unpinned, or past the fifty Notes lists). Notes opens it as a row's press would, from the
// live notes of this personal workspace, and writes nothing: it is not pinned again. A note in Trash or gone is refused in
// Notes' own words, and so is any note asked for while a team space is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { KIN_OPEN_WORDS, isNoteId, kinOpenRefusal } from "../src/kinOpen";

type NoteRow = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
type Handler = (a: Record<string, unknown>) => unknown;
const PINNED = { id: "n_1", text: "Queue notes\nIntro.", title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 };
// Unpinned some time ago: no row in Mini's sidebar, but still a live note here.
const UNPINNED = { id: "n_old", text: "Ring buffers\nDrops the oldest entry.", title: "Ring buffers", pinned: false, createdAt: 1, updatedAt: 1_000 };
const TRASHED = { id: "n_bin", text: "Old plan\nbody", title: "Old plan", pinned: false, createdAt: 1, updatedAt: 900, trashedAt: 2_000 };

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
  /** A team space: the scope Notes' collab reports, and a room that is still opening. */
  team: false,
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {},
    sidebar: { on: (c: string, fn: Handler) => { sdk.sidebar.set(c, fn); return () => {}; }, list: sdk.list, upsert: sdk.upsert, set: sdk.set },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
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
const writes = () => [apiMocks.update, apiMocks.create, apiMocks.remove, apiMocks.restore, apiMocks.restoreRevision, sdk.upsert, sdk.set].reduce((n, f) => n + f.mock.calls.length, 0);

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
