// @vitest-environment happy-dom
// Kin, round two hundred and eighty-two (src/kinOpen.ts `kinThere`, App.tsx's `sidebar.action` listener): the shell's quiet
// "still there?" question, `sidebar.action {id, action: "kin:there", ids}`, asked as its palette opens, before it offers
// "Open … in Notes" for a thread's closed notes. Notes answers with the asked ids a press of Open would still find (the same
// lookup `sidebar.activate {kin: true}` makes), ids only, reading only; it refuses with `conflict` (never `not_found`, which the
// shell takes for "no handler here") whenever "not there" would not be true: a team space, a read that failed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { KIN_THERE_ACTION, KIN_THERE_MAX, KIN_THERE_WORDS, KinThereRefusal, kinThere, kinThereAsked } from "../src/kinOpen";

type NoteRow = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
type Handler = (a: Record<string, unknown>) => unknown;
const PINNED = { id: "n_1", text: "Queue notes\nIntro.", title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 };
const UNPINNED = { id: "n_old", text: "Ring buffers\nDrops the oldest entry.", title: "Ring buffers", pinned: false, createdAt: 1, updatedAt: 1_000 };
const TRASHED = { id: "n_bin", text: "Old plan\nbody", title: "Old plan", pinned: false, createdAt: 1, updatedAt: 900, trashedAt: 2_000 };
// Older than the newest Notes lists: only in storage under its own key.
const OLDER = { id: "n_older", text: "Audit queue\nBatch the writes.", pinned: false, createdAt: 1, updatedAt: 10 };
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
  stored: new Map<string, unknown>(),
  kvGet: vi.fn(async (_key: string, _ws?: string): Promise<unknown> => undefined),
  kvSet: vi.fn(async (_key: string, _v: unknown, _ws?: string) => {}),
  kvDelete: vi.fn(async (_key: string, _ws?: string) => {}),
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
  sdk.stored = new Map<string, unknown>([[`note:${OLDER.id}`, OLDER], [`note:${OLDER_BIN.id}`, OLDER_BIN], [`note:${UNPINNED.id}`, UNPINNED], [`note:${TRASHED.id}`, TRASHED]]);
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
  const p = Promise.resolve(fn(args));
  p.catch(() => {});
  for (let i = 0; i < 20; i++) await tick(1);
  const out = await p; await tick(); return out;
};
/** The question as the shell asks it: the first id as `id`, all of them in `ids`. */
const ask = (ids: unknown[]) => command("action", { id: typeof ids[0] === "string" ? ids[0] : "n_x", action: KIN_THERE_ACTION, ids });
const ta = () => host.querySelector("textarea") as HTMLTextAreaElement | null;
const writes = () => [apiMocks.update, apiMocks.create, apiMocks.remove, apiMocks.restore, apiMocks.restoreRevision, sdk.upsert, sdk.set, sdk.kvSet, sdk.kvDelete].reduce((n, f) => n + f.mock.calls.length, 0);
const noteReads = () => sdk.kvGet.mock.calls.filter(([key]) => key.startsWith("note:"));

describe("Notes answers the shell's kin:there question", () => {
  it("names the asked notes a press of Open would still find, in the order asked, ids only, opening and writing nothing", async () => {
    await mount();
    const listed = apiMocks.list.mock.calls.length;
    const out = await ask(["n_older", "n_bin", "n_old", "n_gone", "n_oldbin", "n_1"]);
    // A live note, a live pinned one, and one older than the newest listed read from storage; not Trash, not gone. Round two
    // hundred and eighty-eight: the answer also names those of the rest that are in Trash (n_gone was deleted for good).
    expect(out).toEqual({ done: true, there: ["n_older", "n_old", "n_1"], trash: ["n_bin", "n_oldbin"] });
    // One list read, and storage read only for the notes the list did not hold.
    expect(apiMocks.list.mock.calls.length).toBe(listed + 1);
    expect(noteReads().map(([k]) => k).sort()).toEqual(["note:n_bin", "note:n_gone", "note:n_oldbin", "note:n_older"]);
    expect(noteReads().every(([, ws]) => ws === "local:ws_1")).toBe(true);
    expect(writes()).toBe(0);
    expect(ta()).toBeNull();
    expect(host.textContent).not.toMatch(/Trash\. Restore|can't find/);
  });

  it("names as in Trash only notes in Trash, and none a press of Open would find (round two hundred and eighty-eight)", async () => {
    await mount();
    const out = (await ask(["n_bin", "n_old", "n_gone", "n_oldbin"])) as { there: string[]; trash: string[] };
    expect(out.trash).toEqual(["n_bin", "n_oldbin"]);
    expect(out.trash.some((id) => out.there.includes(id))).toBe(false);
    // What a press of Open then does for a note named in Trash: it is not opened.
    for (const id of out.trash) expect(((await command("activate", { id, kin: true })) as { opened: boolean }).opened).toBe(false);
    expect(writes()).toBe(0);
  });

  it("agrees with what a press of Open then does", async () => {
    await mount();
    const ids = ["n_older", "n_bin", "n_old", "n_gone", "n_oldbin"];
    const out = (await ask(ids)) as { there: string[] };
    for (const id of ids) {
      const opened = (await command("activate", { id, kin: true })) as { opened: boolean };
      expect([id, opened.opened]).toEqual([id, out.there.includes(id)]);
    }
  });

  it("drops what is not a note id, counts repeats once and looks at no more than forty", async () => {
    await mount();
    expect(await ask(["../n_1", 5, null, "n_1", "n_1", "t_abc"])).toEqual({ done: true, there: ["n_1"], trash: [] });
    const many = Array.from({ length: 60 }, (_, i) => `n_x${i}`);
    sdk.kvGet.mockClear();
    expect(await ask(many)).toEqual({ done: true, there: [], trash: [] });
    expect(noteReads().length).toBe(KIN_THERE_MAX);
    expect(await ask([])).toEqual({ done: true, there: [], trash: [] });
    expect(await command("action", { id: "n_1", action: KIN_THERE_ACTION })).toEqual({ done: true, there: [], trash: [] });
  });

  it("refuses with conflict, never not_found, in a team space, reading nothing", async () => {
    sdk.team = true;
    await mount();
    const listed = apiMocks.list.mock.calls.length;
    await expect(ask(["n_old"])).rejects.toMatchObject({ code: "conflict", message: KIN_THERE_WORDS.team });
    expect(apiMocks.list.mock.calls.length).toBe(listed);
    expect(noteReads()).toEqual([]);
    expect(writes()).toBe(0);
  });

  it("refuses with conflict when the list or a saved note cannot be read, rather than calling a note gone", async () => {
    await mount();
    apiMocks.list.mockRejectedValueOnce(new Error("Synthetic list failure"));
    await expect(ask(["n_old"])).rejects.toMatchObject({ code: "conflict", message: KIN_THERE_WORDS.failed });
    sdk.kvGet.mockRejectedValueOnce(new Error("Synthetic saved-note read failure"));
    await expect(ask(["n_old", "n_older"])).rejects.toMatchObject({ code: "conflict" });
    // Nothing said to the person: the question is the shell's, not theirs.
    expect(host.textContent).not.toContain("Synthetic");
    expect(await ask(["n_old", "n_older"])).toEqual({ done: true, there: ["n_old", "n_older"], trash: [] });
    expect(writes()).toBe(0);
  });

  it("leaves the other sidebar actions as they were", async () => {
    await mount();
    expect(await command("action", { id: "n_1", action: "kin:other" })).toEqual({ done: false });
  });
});

describe("kinThere", () => {
  const reads = (over: Partial<Parameters<typeof kinThere>[1]> = {}) => ({
    live: async () => [{ id: "n_a" }], stored: async (id: string) => (id === "n_b" ? { id: "n_b", text: "B", createdAt: 1, updatedAt: 2 } : undefined), current: () => true, ...over,
  });

  it("reads storage only for notes the list does not hold, and keeps the asked order", async () => {
    const stored = vi.fn(reads().stored);
    expect(await kinThere(["n_b", "n_c", "n_a"], reads({ stored }))).toEqual(["n_b", "n_a"]);
    expect(stored.mock.calls.map(([id]) => id)).toEqual(["n_b", "n_c"]);
  });

  it("asks nothing for no note ids", async () => {
    const live = vi.fn(async () => []);
    expect(await kinThere("n_a", reads({ live }))).toEqual([]);
    expect(await kinThere(["x"], reads({ live }))).toEqual([]);
    expect(live).not.toHaveBeenCalled();
    expect(kinThereAsked(["n_a", "n_a", "N_A", "n_b"])).toEqual(["n_a", "n_b"]);
  });

  it("refuses once the workspace changed while it read", async () => {
    let now = true;
    const r = reads({ live: async () => { now = false; return [{ id: "n_a" }]; }, current: () => now });
    await expect(kinThere(["n_a"], r)).rejects.toBeInstanceOf(KinThereRefusal);
    now = true;
    const r2 = reads({ stored: async () => { now = false; return undefined; }, current: () => now });
    await expect(kinThere(["n_z"], r2)).rejects.toMatchObject({ code: "conflict", detail: { reason: "failed" } });
  });
});
